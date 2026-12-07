# fntv-tauri — 飞牛影视 Windows 客户端（Tauri 2 重构）

基于 `QiaoKes/fntv-electron` 的 release 分支重构，用 **Tauri 2 (Rust) + React** 替换 Electron，
保留全部核心功能：原生媒体库管理、MPV 硬解播放、直链/代理、进度回传、Mica 材质。

## 目录结构

```
fntv-electron/
├── src/                      # 原 Electron 源码（保留作功能契约参考，不参与构建）
│   ├── main/                 # 原 Node 主进程逻辑
│   ├── modules/
│   │   ├── proxy/            # Go 代理源码 —— 直接复用，编译为 sidecar
│   │   ├── players/          # MPV 播放器抽象（契约来源）
│   │   └── fn_api/           # 飞牛 API 端点定义（契约来源）
│   └── preload/              # DOM 劫持逻辑（已废弃，不再套壳网页）
├── src-tauri/                # 新增：Rust 后端
│   ├── src/
│   │   ├── lib.rs            # 入口、插件、Mica、命令注册
│   │   ├── proxy/mod.rs      # Go 代理 sidecar 管理（stdin secret + 健康巡检 + 重启）
│   │   ├── mpv/mod.rs        # MPV 进程 + Windows named pipe IPC + 进度节流
│   │   ├── fapi/mod.rs       # 飞牛 API 客户端
│   │   ├── commands/mod.rs   # Tauri commands（前后端边界）
│   │   └── state/mod.rs      # 全局状态
│   ├── capabilities/         # 权限配置
│   ├── binaries/             # 编译后的 proxy-*.exe 与 mpv.exe（不入库）
│   └── tauri.conf.json
├── web/                      # 新增：React + Tailwind 原生界面
│   └── src/
│       ├── components/       # Titlebar / LoginPage / LibraryPage
│       └── lib/ipc.ts        # Tauri invoke 封装
└── scripts/build-tauri.sh    # 一键构建
```

## 架构决策

| 组件 | 处理方式 | 原因 |
|---|---|---|
| Go 代理 | **原样复用**，编译为 sidecar | 已实现网盘切片/鉴权/限流脏活，重写风险高 |
| MPV | Rust 侧 spawn + named pipe IPC | 替代 node-mpv-2，保留硬解/进度/弹幕 |
| Web UI 套壳 | **废弃**，改为 React 原生界面 | WebView2 无 webRequest 拦截，DOM 劫持脆弱 |
| Node 主进程 | 逻辑迁移到 Rust | 单实例、托盘、进程守护、自动登录 |

## 构建

前置工具链：Go 1.24+、Rust 1.77+、Node 22+、Windows 11 SDK。

```bash
bash scripts/build-tauri.sh
```

产物：`src-tauri/target/release/bundle/`

## 迁移进度与已知缺口

已实现：
- Tauri 2 骨架、Mica 材质、单实例、无边框自定义标题栏
- Go 代理 sidecar 启动/健康检查/有限重启、stdin 传 secret
- 登录、媒体库列表、播放信息、MPV 起播、进度事件与回传

待补齐（按优先级）：
1. **MPV IPC request_id 分发表完整实现**：当前时间查询依赖 `property-change` 缓存，
   `get_property` 类主动查询需扩展 pending 表订阅（框架已就位，见 `mpv/mod.rs`）。
2. **自动登录 / Cookie 恢复**：`accessGrant`、`cookie.ts` 的逻辑尚未迁到 Rust。
3. **FN Connect（FN ID OAuth）登录**：`fnConnect.ts` / `fnid_login.ts` 未迁移。
4. **字幕下载与智能跳过**：`skipinfo` 代理接口已在 Go 侧，Rust 命令层待接。
5. **托盘图标与退出模式**：Tauri tray 插件未启用。
6. **凭据持久化**：当前 secret 用 UUID 临时值，需接入 keyring 与 Go 侧对齐。
7. **弹幕 / anime4K 着色器**：依赖 MPV portable_config，需随包分发。

> 注：原 Electron 源码保留在 `src/` 作为契约参考，确认功能对齐后可删除。
