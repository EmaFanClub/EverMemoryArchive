# EMA World · VRChat

这是可选的本机插件，不含 VRChat 客户端或第三方素材。安装插件不会启动客户端、登录账号或进入房间。

- **打开桌面窗口**：在装有 VRChat 的 Windows 电脑上启用插件，从本机 EMA 工坊确认打开 Profile 1。登录和进房由本人在客户端完成。桌面操作走 Penguin 的用户认证路由 `POST /api/plugins/@penguinharness/ema-world-vrc/desktop/vrc`，要求本机同源请求和启动前的单次确认。
- **关联一个伙伴**：在 Penguin「设置 → 插件 → EMA · VRChat」中填写该伙伴的 Agent ID，保存后重启服务。只有指定的伙伴才能请求回家，不能代替本人启动客户端。留空不注册 `vrc` 世界，本人的桌面入口仍可用。

`GET /world/vrc/status` 只读，不返回账号或位置，也不能启动客户端。
