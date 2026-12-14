/**
 * dsh-typing-fx — typing feel for DSH web.
 *
 * Effects
 *   - the caret's text line bounces vertically (never the whole card)
 *   - a soft water ripple spreads outward from the composer border
 *   - one pixel particle per typed character, beside the caret
 *   - a combo badge ("x3") is flung up from the caret and falls back
 *   - chiptune key / erase / send / line-break sounds
 *
 * Everything is drawn on one transparent canvas that covers the window, so
 * the ripple is not clipped by the composer card. Nothing is drawn inside
 * the card's own area except particles and the combo badge.
 */

window.__ModuleLoader__.load({
  id: 'dsh-typing-fx',
  factory: (require) => {
    const React = require('react');
    const { useEffect, useRef, useState } = React;

    /* ------------------------------------------------------------------ */
    /* Settings                                                            */
    /* ------------------------------------------------------------------ */

    const STORE_KEY = 'dsh-typing-fx.settings.v1';
    const DEFAULTS = {
      enabled: true,
      shake: 1,
      showCombo: true,
      sound: true,
      volume: 0.7,
      glowColor: '#7bdcff',
      glowAlpha: 0.42,
      particles: true,
      globalShake: true,
    };
    const LIMITS = {
      shake: [0, 2],
      volume: [0, 1],
      glowAlpha: [0, 1],
    };

    function clamp(value, min, max) {
      if (typeof value !== 'number' || Number.isFinite(value) === false) return min;
      if (value < min) return min;
      if (value > max) return max;
      return value;
    }

    function loadSettings() {
      const merged = { ...DEFAULTS };
      try {
        const raw = window.localStorage.getItem(STORE_KEY);
        if (raw !== null) {
          const saved = JSON.parse(raw);
          if (saved !== null && typeof saved === 'object') {
            for (const key of Object.keys(DEFAULTS)) {
              if (saved[key] !== undefined) merged[key] = saved[key];
            }
          }
        }
      } catch {
        /* first run, private mode, corrupt JSON: defaults are fine */
      }
      merged.enabled = merged.enabled === true;
      merged.showCombo = merged.showCombo === true;
      merged.sound = merged.sound === true;
      merged.particles = merged.particles !== false;
      merged.globalShake = merged.globalShake !== false;
      merged.shake = clamp(Number(merged.shake), ...LIMITS.shake);
      merged.volume = clamp(Number(merged.volume), ...LIMITS.volume);
      merged.glowAlpha = clamp(Number(merged.glowAlpha), ...LIMITS.glowAlpha);
      if (typeof merged.glowColor !== 'string' || /^#?[0-9a-f]{6}$/i.test(merged.glowColor) === false) {
        merged.glowColor = DEFAULTS.glowColor;
      }
      return merged;
    }

    const settings = loadSettings();
    const listeners = new Set();

    function saveSettings(patch) {
      Object.assign(settings, patch);
      try {
        window.localStorage.setItem(STORE_KEY, JSON.stringify(settings));
      } catch {
        /* storage unavailable: keep the in-memory value */
      }
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          /* a broken listener must not break typing */
        }
      }
    }

    /* ------------------------------------------------------------------ */
    /* Colour helpers                                                      */
    /* ------------------------------------------------------------------ */

    function hexToRgb(hex) {
      const match = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
      if (match === null) return [123, 220, 255];
      const value = match[1];
      return [
        parseInt(value.slice(0, 2), 16),
        parseInt(value.slice(2, 4), 16),
        parseInt(value.slice(4, 6), 16),
      ];
    }

    function rgbToHsl(rgb) {
      const r = rgb[0] / 255;
      const g = rgb[1] / 255;
      const b = rgb[2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const light = (max + min) / 2;
      if (max === min) return [0, 0, light * 100];
      const delta = max - min;
      const sat = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
      let hue;
      if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
      else if (max === g) hue = (b - r) / delta + 2;
      else hue = (r - g) / delta + 4;
      return [hue * 60, sat * 100, light * 100];
    }

    function hslCss(hsl, hueJitter, lightLift, alpha) {
      const hue = (hsl[0] + (hueJitter || 0) + 720) % 360;
      const sat = clamp(hsl[1], 0, 100);
      const light = clamp(hsl[2] + (lightLift || 0), 0, 100);
      const a = alpha === undefined ? 1 : clamp(alpha, 0, 1);
      return 'hsla(' + hue.toFixed(1) + ', ' + sat.toFixed(1) + '%, ' + light.toFixed(1) + '%, ' + a.toFixed(3) + ')';
    }

    function palette() {
      return rgbToHsl(hexToRgb(settings.glowColor));
    }

    /* ------------------------------------------------------------------ */
    /* Soft chiptune audio                                                 */
    /* ------------------------------------------------------------------ */

    const audio = {
      ctx: null,
      master: null,
      toneFilter: null,
      muted: false,
      combo: 1,

      ensure() {
        if (this.ctx !== null) return this.ctx;
        try {
          if (this.muted) return null;
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (typeof Ctx !== 'function') {
            this.muted = true;
            return null;
          }
          const ctx = new Ctx();
          const master = ctx.createGain();
          master.gain.value = clamp(settings.volume, 0, 1) * 0.42;
          const toneFilter = ctx.createBiquadFilter();
          toneFilter.type = 'lowpass';
          toneFilter.frequency.value = 950;
          toneFilter.Q.value = 0.4;
          const reverb = ctx.createConvolver();
          const length = Math.floor(ctx.sampleRate * 0.18);
          const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
          for (let channel = 0; channel < 2; channel += 1) {
            const data = impulse.getChannelData(channel);
            for (let index = 0; index < length; index += 1) {
              data[index] = (Math.random() * 2 - 1) * Math.pow(1 - index / length, 3.2);
            }
          }
          reverb.buffer = impulse;
          const wet = ctx.createGain();
          wet.gain.value = 0.2;
          toneFilter.connect(master);
          toneFilter.connect(reverb);
          reverb.connect(wet);
          wet.connect(master);
          const shaper = ctx.createWaveShaper();
          const curve = new Float32Array(1024);
          for (let index = 0; index < curve.length; index += 1) {
            const x = (index / (curve.length - 1)) * 2 - 1;
            curve[index] = Math.tanh(x * 1.05) * 0.9;
          }
          shaper.curve = curve;
          shaper.oversample = '2x';
          master.connect(shaper);
          shaper.connect(ctx.destination);
          if (ctx.state === 'suspended') ctx.resume();
          this.ctx = ctx;
          this.master = master;
          this.toneFilter = toneFilter;
          this.reverb = reverb;
          return ctx;
        } catch {
          this.muted = true;
          return null;
        }
      },

      tone({ from, to, dur, type, vol, delay }) {
        const ctx = this.ensure();
        if (ctx === null) return;
        try {
          const at = ctx.currentTime + (delay || 0);
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(Math.max(20, from), at);
          if (to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + dur);
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at + 0.006);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
          osc.connect(gain);
          gain.connect(this.toneFilter);
          osc.start(at);
          osc.stop(at + dur + 0.03);
        } catch {
          /* audio failures are cosmetic */
        }
      },

      noise({ dur, freq, vol, delay }) {
        const ctx = this.ensure();
        if (ctx === null) return;
        try {
          const at = ctx.currentTime + (delay || 0);
          const rate = ctx.sampleRate;
          const length = Math.max(1, Math.round(rate * dur));
          const data = new Float32Array(length);
          for (let index = 0; index < length; index += 1) {
            data[index] = (Math.random() * 2 - 1) * (1 - index / length);
          }
          const buffer = ctx.createBuffer(1, length, rate);
          buffer.copyToChannel(data, 0);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = freq;
          filter.Q.value = 0.9;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(vol, at);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
          source.connect(filter);
          filter.connect(gain);
          gain.connect(this.master || ctx.destination);
          source.start(at);
          source.stop(at + dur + 0.02);
        } catch {
          /* audio failures are cosmetic */
        }
      },

      key() {
        if (settings.sound !== true) return;
        /* fixed pitch: no pentatonic climb as the combo grows */
        const base = 196 * (0.99 + Math.random() * 0.02);
        this.tone({ from: base, to: base * 0.78, dur: 0.04, type: 'sine', vol: 0.85 });
        this.tone({ from: base * 2, to: base * 1.4, dur: 0.018, type: 'triangle', vol: 0.18 });
        if (combo < 5) this.noise({ dur: 0.006, freq: 1500, vol: 0.08 });
      },

      erase() {
        if (settings.sound !== true) return;
        this.tone({ from: 420, to: 170, dur: 0.08, type: 'sine', vol: 0.3 });
        this.noise({ dur: 0.03, freq: 1800, vol: 0.08 });
      },

      send() {
        if (settings.sound !== true) return;
        this.tone({ from: 176, to: 128, dur: 0.09, type: 'sine', vol: 1 });
        this.tone({ from: 88, to: 76, dur: 0.12, type: 'sine', vol: 0.45 });
        this.tone({ from: 352, to: 280, dur: 0.04, type: 'triangle', vol: 0.2 });
        this.tone({ from: 118, to: 96, dur: 0.55, type: 'sine', vol: 0.4 });
        this.tone({ from: 176, to: 144, dur: 0.32, type: 'sine', vol: 0.22, delay: 0.16 });
        this.tone({ from: 176, to: 160, dur: 0.36, type: 'sine', vol: 0.11, delay: 0.34 });
        this.noise({ dur: 0.012, freq: 1200, vol: 0.08 });
      },

      preview() {
        if (!settings.sound) return;
        this.key();
        window.setTimeout(() => this.key(), 140);
        window.setTimeout(() => this.erase(), 280);
        window.setTimeout(() => this.send(), 460);
      },

      lineBreak() {
        if (settings.sound !== true) return;
        this.tone({ from: 150, to: 80, dur: 0.12, type: 'sine', vol: 0.42 });
      },
    };

    /* ------------------------------------------------------------------ */
    /* Combo state                                                         */
    /* ------------------------------------------------------------------ */

    let combo = 0;
    let lastHitAt = 0;
    let lastInputData = '';
    let lastInputAt = 0;
    let pendingCard = null;
    let pendingData = '';
    let flushQueued = false;

    function flushInput() {
      flushQueued = false;
      const card = pendingCard;
      pendingCard = null;
      if (card === null || settings.enabled !== true) return;
      const data = pendingData;
      typedHit(card, data.length);
    }

    function bumpCombo(count) {
      const now = performance.now();
      if (now - lastHitAt > 2100) combo = 0;
      combo = Math.min(999, combo + Math.max(1, count));
      lastHitAt = now;
      return combo;
    }

    function resetCombo() {
      combo = 0;
    }

    /* ------------------------------------------------------------------ */
    /* Sprites                                                             */
    /* ------------------------------------------------------------------ */

    const spriteCache = new Map();

    const bloomSpriteCache = new Map();

    /** Pre-baked elliptical halo used for the card glow (one drawImage per frame). */
    function bloomSpriteFor(hsl) {
      const key = hsl[0].toFixed(1) + ':' + hsl[1].toFixed(1) + ':' + hsl[2].toFixed(1);
      const cached = bloomSpriteCache.get(key);
      if (cached !== undefined) return cached;
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (context !== null) {
        const gradient = context.createRadialGradient(64, 64, 18, 64, 64, 64);
        gradient.addColorStop(0, hslCss(hsl, 0, 42, 0.34));
        gradient.addColorStop(0.35, hslCss(hsl, 0, 38, 0.2));
        gradient.addColorStop(0.68, hslCss(hsl, 0, 34, 0.09));
        gradient.addColorStop(1, hslCss(hsl, 0, 30, 0));
        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);
      }
      if (bloomSpriteCache.size > 16) bloomSpriteCache.clear();
      bloomSpriteCache.set(key, canvas);
      return canvas;
    }

    function spriteFor(hsl) {
      const key = hsl[0].toFixed(1) + ':' + hsl[1].toFixed(1) + ':' + hsl[2].toFixed(1);
      const cached = spriteCache.get(key);
      if (cached !== undefined) return cached;
      const size = 32;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (context !== null) {
        const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
        gradient.addColorStop(0, hslCss(hsl, 0, 30));
        gradient.addColorStop(0.45, hslCss(hsl, 0, 8, 0.85));
        gradient.addColorStop(1, hslCss(hsl, 0, 0, 0));
        context.fillStyle = gradient;
        context.fillRect(0, 0, size, size);
      }
      if (spriteCache.size > 24) spriteCache.clear();
      spriteCache.set(key, canvas);
      return canvas;
    }

    /* ------------------------------------------------------------------ */
    /* Canvas effect surface                                               */
    /* ------------------------------------------------------------------ */

    const MAX_PARTICLES = 140;

    function composerCard(target) {
      if (target === null || target === undefined) return null;
      const card = target.closest ? target.closest('[data-composer-card]') : null;
      if (card !== null) return card;
      const any = document.querySelector('[data-composer-card]');
      return any === null ? null : any;
    }

    function composerRect(card) {
      const rect = card.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
      };
    }

    const fx = {
      canvas: null,
      context: null,
      ratio: 1,
      factor: 1,
      scale: 1,
      canvasRect: { left: 0, top: 0, width: 0, height: 0 },
      particles: [],
      badges: [],
      blooms: [],
      clipRect: { left: 0, top: 0, width: 0, height: 0 },
      frame: 0,
      previousTime: 0,
      caret: null,
      cardRect: null,

      attach(canvas) {
        this.canvas = canvas;
        this.context = canvas.getContext('2d');
        this.resize();
      },

      detach() {
        if (this.frame !== 0) window.cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.canvas = null;
        this.context = null;
        this.particles = [];
        this.badges = [];
        this.blooms = [];
        this.caret = null;
        this.previousTime = 0;
      },

      /** Canvas sits inside the scaled shell, so compensate for that scale. */
      syncMetrics() {
        if (this.canvas === null) return;
        const rect = this.canvas.getBoundingClientRect();
        this.canvasRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        this.factor = rect.width > 0 ? this.canvas.width / rect.width : this.ratio;
        const shell = appRoot();
        const scratch = shell === null ? 1 : Number.parseFloat(String(shell.style.scale));
        this.scale = Number.isFinite(scratch) && scratch > 0 ? scratch : 1;
      },
      resize() {
        if (this.canvas === null) return;
        this.ratio = Math.min(1, window.devicePixelRatio || 1);
        this.canvas.width = Math.max(1, Math.round(window.innerWidth * this.ratio));
        this.canvas.height = Math.max(1, Math.round(window.innerHeight * this.ratio));
        this.canvas.style.width = '100%';
        this.canvas.style.height = '100%';
        this.syncMetrics();
      },

      start() {
        if (this.frame !== 0) return;
        this.previousTime = 0;
        this.frame = window.requestAnimationFrame((time) => this.tick(time));
      },

      stop() {
        if (this.frame !== 0) window.cancelAnimationFrame(this.frame);
        this.frame = 0;
        this.blooms.length = 0;
        this.clear();
      },

      clear() {
        const context = this.context;
        if (context === null) return;
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, this.canvas === null ? 0 : this.canvas.width, this.canvas === null ? 0 : this.canvas.height);
      },

      busy() {
        return this.particles.length > 0 || this.badges.length > 0 || this.blooms.length > 0;
      },

      tick(time) {
        this.frame = 0;
        if (this.context === null) return;
        const delta = this.previousTime === 0 ? 0.016 : Math.min(0.05, (time - this.previousTime) / 1000);
        this.previousTime = time;
        this.draw(delta);
        if (this.busy()) this.frame = window.requestAnimationFrame((next) => this.tick(next));
      },

      clearBox() {
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        const add = (x, y, pad) => {
          if (Number.isFinite(x) === false || Number.isFinite(y) === false) return;
          left = Math.min(left, x - pad);
          top = Math.min(top, y - pad);
          right = Math.max(right, x + pad);
          bottom = Math.max(bottom, y + pad);
        };
        for (const bloom of this.blooms) {
          const rect = bloom.rect;
          const padX = bloom.reachX + 18;
          const padY = bloom.reachY + 18;
          add(rect.left + rect.width / 2 - padX, rect.top + rect.height / 2 - padY, 0);
          add(rect.left + rect.width / 2 + padX, rect.top + rect.height / 2 + padY, 0);
        }
        for (const particle of this.particles) add(particle.x, particle.y, 48);
        for (const badge of this.badges) add(badge.x, badge.y, 140);
        if (left === Infinity) return null;
        return {
          left: clamp(left, 0, window.innerWidth),
          top: clamp(top, 0, window.innerHeight),
          width: Math.max(0, Math.min(right, window.innerWidth) - Math.max(left, 0)),
          height: Math.max(0, Math.min(bottom, window.innerHeight) - Math.max(top, 0)),
        };
      },

      draw(delta) {
        const context = this.context;
        if (context === null) return;
        const factor = this.factor > 0 ? this.factor : this.ratio;
        context.setTransform(factor, 0, 0, factor, -this.canvasRect.left * factor, -this.canvasRect.top * factor);
        const box = this.clearBox();
        if (box === null) return;
        context.clearRect(box.left, box.top, box.width, box.height);

        /* Card glow: a soft halo that breathes outward, punched out inside. */
        if (this.blooms.length > 0) {
          context.globalCompositeOperation = 'lighter';
          for (let index = this.blooms.length - 1; index >= 0; index -= 1) {
            const bloom = this.blooms[index];
            bloom.life += delta;
            if (bloom.life >= bloom.ttl) {
              this.blooms.splice(index, 1);
              continue;
            }
            const phase = bloom.life / bloom.ttl;
            const fade = (1 - phase) * (1 - phase) * bloom.strength;
            const rect = bloom.rect;
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const radiusX = rect.width / 2 + 64 + phase * 104;
            const radiusY = rect.height / 2 + 50 + phase * 82;
            const outer = Math.max(radiusX, radiusY);
            const sprite = bloomSpriteFor(bloom.hsl);
            context.save();
            context.translate(centerX, centerY);
            context.scale(radiusX / outer, radiusY / outer);
            context.globalAlpha = fade;
            context.drawImage(sprite, -outer, -outer, outer * 2, outer * 2);
            context.restore();
          }
          context.globalCompositeOperation = 'source-over';
          /* Keep the inside of the composer clean: erase what bled inward. */
          context.save();
          context.globalCompositeOperation = 'destination-out';
          const clip = this.clipRect;
          context.beginPath();
          if (typeof context.roundRect === 'function') {
            context.roundRect(clip.left, clip.top, clip.width, clip.height, 22);
          } else {
            context.rect(clip.left, clip.top, clip.width, clip.height);
          }
          context.fill();
          context.restore();
          context.globalAlpha = 1;
        }

        /* Particles: soft glow sprite plus a crisp pixel core. */
        if (this.particles.length > 0) {
          context.globalCompositeOperation = 'lighter';
          for (let index = this.particles.length - 1; index >= 0; index -= 1) {
            const particle = this.particles[index];
            particle.life += delta;
            if (particle.life >= particle.ttl) {
              this.particles.splice(index, 1);
              continue;
            }
            particle.vy += particle.gravity * delta;
            particle.x += particle.vx * delta;
            particle.y += particle.vy * delta;
            const remain = 1 - particle.life / particle.ttl;
            const radius = particle.glow * (0.7 + remain * 0.5);
            context.globalAlpha = Math.min(1, remain * 1.7) * (0.3 + settings.glowAlpha);
            context.drawImage(
              particle.sprite,
              particle.x - radius,
              particle.y - radius,
              radius * 2,
              radius * 2,
            );
          }
          context.globalAlpha = 1;
          context.globalCompositeOperation = 'source-over';
          for (let index = this.particles.length - 1; index >= 0; index -= 1) {
            const particle = this.particles[index];
            const remain = 1 - particle.life / particle.ttl;
            const size = Math.max(1, Math.round(particle.size * (0.55 + remain * 0.45)));
            context.globalAlpha = Math.min(1, remain * 1.8);
            context.fillStyle = particle.color;
            context.fillRect(Math.round(particle.x), Math.round(particle.y), size, size);
          }
          context.globalAlpha = 1;
        }

        /* Combo badges. */
        if (this.badges.length > 0) {
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.font = '800 12px ui-monospace, SFMono-Regular, Consolas, monospace';
          for (let index = this.badges.length - 1; index >= 0; index -= 1) {
            const badge = this.badges[index];
            badge.life += delta;
            if (badge.life >= badge.ttl) {
              this.badges.splice(index, 1);
              continue;
            }
            badge.vy += badge.gravity * delta;
            badge.x += badge.vx * delta;
            badge.y += badge.vy * delta;
            const remain = 1 - badge.life / badge.ttl;
            const radius = badge.size * 1.45 * (0.7 + remain * 0.5);
            context.globalAlpha = Math.min(0.5, remain * 0.6) * settings.glowAlpha * 0.6;
            context.drawImage(badge.sprite, badge.x - radius, badge.y - radius, radius * 2, radius * 2);
            context.globalAlpha = Math.min(1, remain * 1.8);
            context.fillStyle = badge.color;
            context.fillText(badge.text, badge.x, badge.y);
          }
          context.globalAlpha = 1;
        }

        /* The newest glyph, redrawn in the effect colour on top of itself.
         * Drawn last on purpose: the bloom pass erases the composer interior
         * with destination-out, which would wipe a glyph drawn before it. */
      },

      caretPoint(card) {
        const now = performance.now();
        if (this.caret !== null && now - this.caret.at < 120) return this.caret.point;
        let point = null;
        try {
          const selection = window.getSelection();
          if (selection !== null && selection.rangeCount > 0) {
            const range = selection.getRangeAt(0).cloneRange();
            range.collapse(false);
            const rect = range.getBoundingClientRect();
            if (rect.width > 0 || rect.height > 0) {
              point = { x: rect.left, y: rect.top + rect.height / 2 };
            }
          }
        } catch {
          point = null;
        }
        if (point === null) {
          const rect = composerRect(card);
          point = { x: rect.left + 80, y: rect.top + rect.height * 0.42 };
        }
        this.caret = { at: now, point };
        return point;
      },

      pushPixel(card) {
        if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
        const hsl = palette();
        const point = this.caretPoint(card);
        const rect = composerRect(card);
        const x = clamp(point.x + (Math.random() - 0.5) * 26, rect.left + 6, rect.right - 6);
        const y = clamp(point.y - 9 + (Math.random() - 0.5) * 12, rect.top + 6, rect.bottom - 6);
        this.particles.push({
          x,
          y,
          vx: (Math.random() - 0.5) * 90,
          vy: -40 - Math.random() * 110,
          gravity: 420,
          life: 0,
          ttl: 0.42 + Math.random() * 0.26,
          size: 2 + Math.round(Math.random() * 2),
          glow: 7 + Math.random() * 7,
          sprite: spriteFor(hsl),
          color: hslCss(hsl, 0, 24),
        });
      },

      pushBloom(card, strength) {
        if (this.blooms.length >= 4) this.blooms.shift();
        this.clipRect = composerRect(card);
        this.blooms.push({
          rect: this.clipRect,
          reachX: this.clipRect.width / 2 + 64 + 104,
          reachY: this.clipRect.height / 2 + 50 + 82,
          hsl: palette(),
          life: 0,
          ttl: 0.66,
          strength: Math.min(1, settings.glowAlpha * (0.42 + strength * 0.13)),
        });
      },

      pushBadge(card, value) {
        if (this.badges.length >= 10) this.badges.shift();
        const hsl = palette();
        const point = this.caretPoint(card);
        this.badges.push({
          text: 'x' + value,
          x: point.x + 4 + Math.random() * 12,
          y: point.y - 13,
          vx: (Math.random() - 0.5) * 60,
          vy: -280 - Math.random() * 60,
          gravity: 780,
          life: 0,
          ttl: 1.0,
          size: value >= 10 ? 14 : 12,
          sprite: spriteFor(hsl),
          color: hslCss(hsl, 4, 32),
        });
      },

      spawnKey(card, currentCombo, count) {
        if (this.context === null) return;
        if (settings.particles !== false) {
          for (let index = 0; index < count; index += 1) this.pushPixel(card);
        }
        if (settings.showCombo && currentCombo >= 2) {
          if (this.badges.length >= 3) this.badges.splice(0, this.badges.length - 2);
          this.pushBadge(card, currentCombo);
        }
        this.pushBloom(card, Math.min(4, 1.6 + count * 0.6 + (currentCombo >= 2 ? 0.8 : 0)));
        this.start();
      },


    };

    /* ------------------------------------------------------------------ */
    /* Text-line bounce                                                    */
    /* ------------------------------------------------------------------ */

    let lastShakeAt = 0;
    function rand(min, max) {
      return min + Math.random() * (max - min);
    }

    function editorOf(card) {
      if (card === null) return null;
      return card.querySelector('[data-composer-input]') || card;
    }

    function cancelShakes(card) {
      const editor = editorOf(card);
      if (editor === null) return;
      const running = editor.__typingFxShake;
      if (running !== undefined) {
        try {
          running.cancel();
        } catch {
          /* already gone */
        }
        editor.__typingFxShake = undefined;
      }
    }

    function appRoot() {
      return document.getElementById('root') || document.body.firstElementChild || document.body;
    }

    /**
     * Picks the largest column that still excludes the sidebar. Moving the app
     * root would drag the sidebar's backdrop blur along and force Chromium to
     * re-filter it on every frame, which is what dropped frames; the middle
     * column has no backdrop-filter surfaces, so its composited shift is cheap.
     */
    function shakeTarget(card) {
      const root = appRoot();
      if (card === null || card === undefined || typeof card.closest !== 'function') return root;
      const minWidth = window.innerWidth * 0.45;
      const minHeight = window.innerHeight * 0.5;
      let node = card.parentElement;
      let best = root;
      while (node !== null && node !== root) {
        const rect = node.getBoundingClientRect();
        if (rect.width >= minWidth && rect.height >= minHeight) {
          best = node;
          break;
        }
        node = node.parentElement;
      }
      return best;
    }

    /**
     * Vertical jitter on the conversation column. Only `translate` runs, so no
     * scale is ever applied while idling and nothing repaints between keys.
     */
    let lastGlobalShakeAt = 0;

    function globalShake(card, strength) {
      if (settings.globalShake !== true) return;
      const now = performance.now();
      if (now - lastGlobalShakeAt < 90) return;
      lastGlobalShakeAt = now;
      const root = shakeTarget(card);
      if (root === null || typeof root.animate !== 'function') return;
      const level = clamp(Number(settings.shake), ...LIMITS.shake);
      if (level === 0) return;
      const power = clamp(strength === undefined ? 1 : strength, 0.6, 2) * Math.min(level, 1.4);
      const amplitude = 2.2 + power * 2.4;

      const running = root.__typingFxGlobal;
      if (running !== undefined) {
        try {
          running.cancel();
        } catch {
          /* already gone */
        }
      }
      try {
        const animation = root.animate([
          { transform: 'translate3d(0,0,0)' },
          { offset: 0.3, transform: 'translate3d(0,' + amplitude.toFixed(2) + 'px,0)' },
          { offset: 0.62, transform: 'translate3d(0,' + (-amplitude * 0.3).toFixed(2) + 'px,0)' },
          { transform: 'translate3d(0,0,0)' },
        ], { duration: 128, easing: 'cubic-bezier(.25,.6,.3,1)' });
        root.__typingFxGlobal = animation;
        animation.addEventListener('finish', () => {
          if (root.__typingFxGlobal === animation) root.__typingFxGlobal = undefined;
        });
      } catch {
        /* ignore */
      }
    }

    /**
     * Randomised jitter on the editor element: two axes plus a small rotation,
     * decaying over four keyframes and restarting from zero on every key, so the
     * text never drifts and never piles up into a heap of competing animations.
     */
    function glowPulse(editor, strength, submit) {
      if (editor === null || typeof editor.animate !== 'function') return;
      const level = clamp(Number(settings.shake), ...LIMITS.shake);
      if (level === 0) return;
      const power = clamp(strength === undefined ? 1 : strength, 0.6, 2.3) * Math.min(level, 1.6);
      const hsl = palette();
      const reach = (submit === true ? 6 : 3.5) * power;
      const duration = submit === true ? 240 : 110 + Math.min(combo, 30) * 3;
      const running = editor.__typingFxGlow;
      if (running !== undefined) {
        try {
          running.cancel();
        } catch {
          /* already gone */
        }
      }
      try {
        const animation = editor.animate([
          { textShadow: '0 0 0 transparent' },
          {
            textShadow: '0 0 ' + (reach * 0.6).toFixed(2) + 'px ' + hslCss(hsl, 0, 44, 0.75)
              + ', 0 0 ' + reach.toFixed(2) + 'px ' + hslCss(hsl, 0, 20, 0.45),
            offset: 0.2,
          },
          { textShadow: '0 0 0 transparent' },
        ], { duration, easing: 'cubic-bezier(.2, .85, .25, 1)' });
        editor.__typingFxGlow = animation;
        animation.addEventListener('finish', () => {
          if (editor.__typingFxGlow === animation) editor.__typingFxGlow = undefined;
        });
      } catch {
        /* ignore */
      }
    }

    function cancelGlow(editor) {
      if (editor === null) return;
      const running = editor.__typingFxGlow;
      if (running === undefined) return;
      try {
        running.cancel();
      } catch {
        /* already gone */
      }
      editor.__typingFxGlow = undefined;
    }

    /* ------------------------------------------------------------------ */
    /* Event wiring                                                        */
    /* ------------------------------------------------------------------ */

    function isComposerTarget(target) {
      if (target === null || target === undefined) return false;
      if (typeof target.closest !== 'function') return false;
      return target.closest('[data-composer-card]') !== null;
    }

    function typedHit(card, weight) {
      if (settings.enabled !== true) return;
      const count = weight === undefined ? 1 : Math.max(1, Math.min(4, weight));
      const current = bumpCombo(count);
      audio.combo = current;
      audio.key();
      const strength = clamp(0.7 + current * 0.012, 0.7, 1.5);
      glowPulse(card.querySelector('[data-composer-input]'), strength, false);
      globalShake(card, strength);
      fx.spawnKey(card, current, count);
    }

    function recordInput(event) {
      const card = composerCard(event.target);
      if (card === null) return;
      if (settings.enabled !== true) return;
      if (event.isComposing === true) return;
      const type = event.inputType || '';
      if (type === 'insertCompositionText') return;
      if (type.startsWith('insert') === false) return;
      const data = typeof event.data === 'string' ? event.data : '';
      if (data.length === 0) return;
      const now = performance.now();
      const repeated = data === lastInputData && now - lastInputAt < 160;
      if (repeated === false) lastInputData = data;
      if (event.type === 'input') {
        lastInputAt = now;
        pendingCard = card;
        pendingData = data;
        if (flushQueued === false) {
          flushQueued = true;
          window.requestAnimationFrame(flushInput);
        }
      }
    }

    function onCompositionEnd(event) {
      const card = composerCard(event.target);
      if (card === null || settings.enabled !== true) return;
      if (performance.now() - lastHitAt < 300) return;
      typedHit(card, 1);
    }

    function handleKeyDown(event) {
      const card = composerCard(event.target);
      if (card === null || settings.enabled !== true) return;
      const key = event.key;

      if (key === 'Enter') {
        if (event.shiftKey === true) {
          audio.lineBreak();
          return;
        }
        cancelGlow(card.querySelector('[data-composer-input]'));
        resetCombo();
        cancelShakes(card);
        fx.stop();
        window.setTimeout(() => {
          if (settings.enabled !== true) return;
          audio.send();
        }, 0);
        return;
      }

      if (key === 'Backspace' || key === 'Delete') {
        if (event.repeat) return;
        resetCombo();
        audio.erase();
        glowPulse(card.querySelector('[data-composer-input]'), 1.05, false);
      }
    }

    /* ------------------------------------------------------------------ */
    /* Overlay                                                             */
    /* ------------------------------------------------------------------ */

    const OVERLAY_STYLE = {
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: '100%',
      height: '100%',
      display: 'block',
      pointerEvents: 'none',
      zIndex: 40,
    };

    const CANVAS_STYLE = {
      position: 'absolute',
      top: 0,
      left: 0,
      width: '100%',
      height: '100%',
      display: 'block',
      pointerEvents: 'none',
    };

    const ROW_STYLE = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '18px',
      padding: '10px 0',
      borderBottom: '1px solid rgba(255,255,255,0.06)',
    };
    const LABEL_STYLE = { fontSize: '13px', color: 'inherit', lineHeight: 1.4 };
    const HINT_STYLE = { fontSize: '11.5px', opacity: 0.62, marginTop: '2px' };
    const NUMBER_STYLE = {
      fontSize: '12px',
      fontVariantNumeric: 'tabular-nums',
      opacity: 0.72,
      minWidth: '42px',
      textAlign: 'right',
    };
    const RANGE_STYLE = { width: '196px', accentColor: 'currentColor' };

    function toggleStyle(on) {
      return {
        appearance: 'none',
        width: '38px',
        height: '21px',
        borderRadius: '11px',
        border: '1px solid rgba(255,255,255,0.22)',
        background: on ? 'rgba(122, 220, 255, 0.75)' : 'rgba(255,255,255,0.14)',
        position: 'relative',
        cursor: 'pointer',
        transition: 'background 120ms ease',
        flex: '0 0 auto',
      };
    }

    function toggleKnobStyle(on) {
      return {
        position: 'absolute',
        top: '2px',
        left: on ? '19px' : '2px',
        width: '15px',
        height: '15px',
        borderRadius: '50%',
        background: '#ffffff',
        transition: 'left 120ms ease',
        boxShadow: '0 1px 2px rgba(0,0,0,0.45)',
      };
    }

    function TypingFxSettings() {
      const [state, setState] = useState(() => ({ ...settings }));
      useEffect(() => {
        const listener = () => setState({ ...settings });
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }, []);
      const patch = (value) => saveSettings(value);

      const row = (key, label, hint, control) => React.createElement(
        'div',
        { key, style: ROW_STYLE },
        React.createElement(
          'div',
          null,
          React.createElement('div', { style: LABEL_STYLE }, label),
          hint === null ? null : React.createElement('div', { style: HINT_STYLE }, hint),
        ),
        control,
      );

      const toggle = (key) => React.createElement(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': state[key] === true,
          style: toggleStyle(state[key] === true),
          onClick: () => patch({ [key]: state[key] !== true }),
        },
        React.createElement('span', { style: toggleKnobStyle(state[key] === true) }),
      );

      const slider = (key, min, max, step) => React.createElement(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
        React.createElement('input', {
          type: 'range',
          min,
          max,
          step,
          value: state[key],
          style: RANGE_STYLE,
          onChange: (event) => patch({ [key]: Number(event.target.value) }),
        }),
        React.createElement('div', { style: NUMBER_STYLE }, String(Number(state[key]).toFixed(2))),
      );

      return React.createElement(
        'div',
        { style: { display: 'flex', flexDirection: 'column', maxWidth: '620px' } },
        React.createElement('h2', { style: { fontSize: '15px', fontWeight: 600, margin: '0 0 2px' } }, '打字特效'),
        React.createElement(
          'p',
          { style: { fontSize: '12px', opacity: 0.62, margin: '0 0 6px' } },
          '输入框的柔光、轻微颤动、像素粒子、连击角标与复古键音。改动即时生效并保存在本机。',
        ),
        row('enabled', '启用打字特效', '总开关，关闭后所有效果与音效停止', toggle('enabled')),
        row('shake', '颤动强度', '输入框上下点动的幅度', slider('shake', 0, 2, 0.05)),
        row('globalShake', '全局颤抖', '中间的对话区跟随按键上下轻压一下', toggle('globalShake')),
        row(
          'glowColor',
          '光效颜色',
          '柔光与粒子的主色',
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
            React.createElement('input', {
              type: 'color',
              value: state.glowColor,
              onChange: (event) => patch({ glowColor: event.target.value }),
              style: { width: '34px', height: '26px', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' },
            }),
            React.createElement('div', { style: NUMBER_STYLE }, String(state.glowColor).toUpperCase()),
          ),
        ),
        row('glowAlpha', '光晕透明度', '框外柔光的浓淡', slider('glowAlpha', 0, 1, 0.01)),
        row('particles', '像素粒子', '每打一个字在字行上方冒出的光点', toggle('particles')),
        row('showCombo', '连击角标', '连击达到 2 时在上方抛出的 ×N 计数', toggle('showCombo')),
        row(
          'sound',
          '键音',
          '三角波复古键音，回车与撤回各有独立音色',
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
            React.createElement('button', {
              type: 'button',
              onClick: () => audio.preview(),
              style: {
                fontSize: '12px',
                padding: '4px 12px',
                borderRadius: '999px',
                border: '1px solid rgba(255,255,255,0.22)',
                background: 'rgba(255,255,255,0.08)',
                color: 'inherit',
                cursor: 'pointer',
              },
            }, '试听'),
            toggle('sound'),
          ),
        ),
        row('volume', '音量', '键音与其它音效的总音量', slider('volume', 0, 1, 0.01)),
      );
    }

    function TypingFxOverlay() {
      const canvasRef = useRef(null);
      useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas === null) return undefined;
        /* Remove canvases orphaned by earlier builds. */
        document.querySelectorAll('canvas[data-typing-fx]').forEach((node) => {
          if (node !== canvas) node.remove();
        });
        /* Undo any overscale left behind by older builds. */
        const staleRoot = appRoot();
        if (staleRoot !== null && staleRoot.style !== undefined) {
          const stale = staleRoot.style.transform;
          if (typeof stale === 'string' && stale.indexOf('scale(') === 0) staleRoot.style.transform = '';
          if (staleRoot.style.scale !== '') staleRoot.style.scale = '';
        }
        fx.attach(canvas);
        const onResize = () => fx.resize();
        const onVisibility = () => {
          if (document.hidden === true) fx.stop();
        };
        document.addEventListener('keydown', handleKeyDown, true);
        document.addEventListener('compositionend', onCompositionEnd, true);
        document.addEventListener('beforeinput', recordInput, true);
        document.addEventListener('input', recordInput, true);
        window.addEventListener('resize', onResize);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
          document.removeEventListener('keydown', handleKeyDown, true);
          document.removeEventListener('compositionend', onCompositionEnd, true);
          document.removeEventListener('beforeinput', recordInput, true);
          document.removeEventListener('input', recordInput, true);
          window.removeEventListener('resize', onResize);
          document.removeEventListener('visibilitychange', onVisibility);
          fx.detach();
          resetCombo();
        };
      }, []);
      return React.createElement('div', { style: OVERLAY_STYLE }, [
        React.createElement('canvas', {
          key: 'canvas',
          ref: canvasRef,
          'aria-hidden': 'true',
          style: CANVAS_STYLE,
        }),
      ]);
    }

    /* ------------------------------------------------------------------ */
    /* Plugin entry                                                        */
    /* ------------------------------------------------------------------ */

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'typing-fx',
          order: 52,
          inject: () => ({}),
        }, TypingFxOverlay));
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'typing-fx',
          order: 22,
          label: '打字特效',
        }, TypingFxSettings));
      },
    };
  },
});

