# B 版（2026-12-12，当前生效）

插件现在跑的就是这一版：全局颤抖只动中间对话区，避开侧栏 backdrop-filter 的每帧重算，
时长 150ms → 128ms，缓动 cubic-bezier(.25,.6,.3,1)。

- 切回方法：把本目录 client.js 覆盖到 `dsh-typing-fx/client.js`，浏览器 Ctrl+R。
