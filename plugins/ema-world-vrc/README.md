# EMA World · VRChat

这是可选的本机插件，不含 VRChat 客户端或第三方素材。安装插件不会启动客户端、登录账号或进入房间。

- **打开桌面窗口**：在装有 VRChat 的 Windows 电脑上启用插件，从本机 EMA 工坊确认打开 Profile 1。登录和进房由本人在客户端完成。桌面操作走 Penguin 的用户认证路由 `POST /api/plugins/@penguinharness/ema-world-vrc/desktop/vrc`，要求本机同源请求和启动前的单次确认。
- **关联一个伙伴**：在运行 EMA 服务的进程中设置 `EMA_VRC_AGENT_ID` 为该伙伴的 ID。插件启用且 ID 非空时才注册 `vrc` 世界。未设置时，其他世界照常运行。

`GET /world/vrc/status` 只读，不返回账号或位置，也不能启动客户端。
