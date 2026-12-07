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

已实现（全部 7 项待办已补齐）：
- Tauri 2 骨架、Mica 材质、单实例、无边框自定义标题栏
- Go 代理 sidecar 启动/健康检查/有限重启、stdin 传 secret
- 登录、媒体库列表、播放信息、MPV 起播、进度事件与回传
- **MPV IPC request_id 分发表**：`oneshot` 路由主动查询响应，`property-change` 走属性缓存，进度节流 15s
- **自动登录 / 访问码会话**：配置持久化到 `~/.fntv/config.json`，token 存 keyring；
  访问码验证含 5 次重定向上限、跨主机/降级拒绝、Cookie 注入
- **FN Connect 登录**：FN ID 检测、OAuth URL 构造、回调 code 提取、授权码换 token
- **字幕与智能跳过**：外置字幕列表/下载到本地、`get_skip_info` / `set_skip_info` 命令
- **系统托盘与退出模式**：左键显示/隐藏、右键菜单、minimize/direct 退出模式
- **凭据持久化**：proxy secret / token 存系统凭据管理器，64 位 hex 与 Go 侧对齐
- **MPV 配置随包**：`resources/fntv-mpv/portable_config`（mpv.conf / input.conf / 弹幕配置）

## 验证状态

| 项 | 结果 |
|---|---|
| `cargo check` | 通过 |
| `cargo test --lib` | 8/8 通过（访问码重定向、origin 规范化、FN ID 规则等） |
| `npm run build`（tsc + vite） | 通过 |
| Go 代理 sidecar 编译 | 通过（Go 1.24.11，14 MB 二进制） |
| 代理鉴权协议 | 通过（无 secret → 401，带 secret → 200） |
| mpv.exe | v0.41.0，官方 fntv-mpv 整合包 |
| 安装包 | 通过：`FNTV_0.1.0_x64-setup.exe`（46.85 MiB，含代理/mpv/着色器） |
| 启动冒烟测试 | 通过：应用启动、代理监听 22345、keyring 使用 WinCredential 真实后端 |
| 真实 NAS 播放 | 未验证（需用户提供 NAS 地址与账号） |

## 已知限制

- FN Connect OAuth 采用"浏览器授权 + 手动粘贴授权码"流程，未重构原版的 Webview XHR 注入方案
  （WebView2 无 `webRequest.onBeforeSendHeaders` 等价 API，注入方案脆弱）。
- 构建前先运行 `scripts/build-tauri.sh`（自动编译 Go 代理 + 下载 mpv 整合包 + 构建）。
- 仅打包 NSIS：WiX(MSI) 的 codepage 1252 不支持中文产品名，故改用 NSIS（Unicode 支持）。
- Windows 凭据管理器依赖 keyring 的 `windows-native` feature；缺失时会静默降级为 mock，
  导致 token 无法持久化——已在 Cargo.toml 中显式开启。
- **飞牛 API 签名（Authx）**：所有请求必须带 `Authx` 头，算法为
  `MD5(api_key_url_nonce_timestamp_MD5(bodyJson)_api_secret)`；GET 用空串 MD5，
  POST body 需注入 `nonce` 并对**实际发送的 body 字符串**签名。原版常量在
  `src/modules/fn_api/request.ts`，Rust 实现在 `fapi/mod.rs::gen_authx`。
- **响应格式**：服务器返回 `{code, msg, data}`（code==0 成功），原版包装成
  `{success, data}`。Rust 的 `ApiResponse` 自定义 Deserialize 同时兼容两种。
- **默认端口**：飞牛影视 5666，登录框未填端口时自动补 `:5666`。

> 注：原 Electron 源码保留在 `src/` 作为契约参考，确认功能对齐后可删除。
