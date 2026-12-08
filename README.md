<div align="center">

# FNCinema

**飞牛影视第三方 Windows 桌面客户端**

Tauri 2 · Rust · React · TypeScript · Tailwind CSS · MPV

[![Release](https://img.shields.io/github/v/release/Gpan666/FNCinema?label=release)](https://github.com/Gpan666/FNCinema/releases)
[![License](https://img.shields.io/github/license/Gpan666/FNCinema)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6?logo=windows)](https://github.com/Gpan666/FNCinema/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/Gpan666/FNCinema/release.yml?label=build)](https://github.com/Gpan666/FNCinema/actions)

</div>

## 简介

FNCinema 是面向 [飞牛影视](https://www.fnnas.com/)（fnOS）的第三方 Windows 桌面客户端。在完整保留官方 Web 端登录、媒体库、播放进度等功能的前提下，使用 **Tauri 2 + React** 重建了沉浸式影视界面，并使用 **MPV** 负责本地硬解播放。

> 本项目基于 [QiaoKes/fntv-electron](https://github.com/QiaoKes/fntv-electron) 的 release 分支重构而来，与飞牛官方无关。

## 功能特性

- **沉浸式首页**：全屏横图轮播、艺术字片名 Logo、左右按钮切换影片、同一影片多张背景图随机轮换。
- **影片详情页**：全幅横图 + 艺术字片名、播放/收藏/更多操作、分辨率 / HDR / 杜比视界 / 音频规格、完整简介、演职人员（TMDB 高清头像，默认一行，可展开全部）。
- **详情页管理**：官方同款菜单——管理剧集、手动匹配影片、解除匹配影片、刷新元数据、编辑元数据、删除。
- **TMDB 整合**：高清背景图、海报、艺术字 Logo、演职人员；支持 v3 API Key / v4 Bearer Token 与 HTTP 代理。
- **本地播放**：内置 MPV，支持 H264 / HEVC / VP9 / AV1 硬解、代理直链、播放进度回传。
- **媒体库与设置**：连接服务器、创建媒体库、扫描媒体、外观设置（深色 / 浅色、卡片评分 / 已看 / 分辨率角标）。
- **桌面体验**：无边框窗口、Mica 材质、托盘、单实例、随时切换深浅色（圆形揭示动画）。

## 下载安装

前往 [Releases](https://github.com/Gpan666/FNCinema/releases) 下载最新版本的安装包：

- `FNCinema_*_x64-setup.exe`：NSIS 安装包，双击安装即可。

系统要求：

- Windows 10 / 11 x64
- WebView2 Runtime（Windows 11 已内置，Windows 10 如缺失会自动提示安装）
- 可访问的飞牛影视（fnOS）服务器地址

## 开发构建

### 前置依赖

- Node.js 20+
- Rust stable（含 `cargo`）
- Visual Studio 2022 Build Tools（C++ 桌面开发）
- WebView2 Runtime

### 本地调试

```bash
# 1. 安装前端依赖
npm --prefix web install

# 2. 启动前端开发服务器
npm --prefix web run dev

# 3. 另开终端启动 Tauri（Rust 侧）
cd src-tauri
cargo tauri dev
```

### 打包

```bash
cd src-tauri
cargo tauri build
```

产物位于 `src-tauri/target/release/bundle/nsis/`。

> 构建依赖以下二进制资源：
>
> - `src-tauri/binaries/proxy-x86_64-pc-windows-msvc.exe`：Go 代理 sidecar（已入库）。
> - `src-tauri/resources/fntv-mpv/`：MPV 及配置，其中 `mpv.exe` 通过 **Git LFS** 管理，克隆时请确保已安装 Git LFS 并执行 `git lfs pull`。

## TMDB 配置

进入「设置 → TMDB 高清图」，填入 TMDB API Key（v3 Key 或 v4 Token），如服务器无法直连 TMDB，可同时填写 HTTP 代理地址。配置后详情页与首页会自动获取高清剧照、Logo 和演职人员。

## 目录结构

```
.
├── web/                     # React + Vite 前端
│   ├── src/components/      # 首页 / 详情页 / 媒体库 / 设置等页面
│   ├── src/lib/             # Tauri IPC 封装、主题、工具函数
│   └── public/fonts/        # MiSans 字体
├── src-tauri/               # Rust 后端（Tauri 2）
│   ├── src/commands/        # 前后端命令边界
│   ├── src/fapi/            # 飞牛 API 客户端与签名
│   ├── src/tmdb.rs          # TMDB 元数据与演职人员
│   ├── src/mpv/             # MPV 进程与 IPC
│   ├── binaries/            # Go 代理 sidecar
│   └── resources/fntv-mpv/  # 内置 MPV 与配置
└── .github/workflows/       # GitHub Actions 自动构建安装包
```

## 持续集成

推送形如 `v1.0.0` 的 tag 会触发 [Release 工作流](./.github/workflows/release.yml)：在 `windows-latest` 上构建前端与 Rust 后端，使用 Tauri 打包 NSIS 安装包，并自动发布到 GitHub Releases。

## 致谢

- [QiaoKes/fntv-electron](https://github.com/QiaoKes/fntv-electron)：本项目的上游原型与 Go 代理实现。
- [Tauri](https://tauri.app/)、[React](https://react.dev/)、[MPV](https://mpv.io/)、[uosc](https://github.com/tomasklaen/uosc)。
- [TMDB](https://www.themoviedb.org/)：本产品使用 TMDB API，但未经 TMDB 认可或认证。
- MiSans 字体由小米提供。

## 免责声明

本项目仅供学习与个人自建媒体库使用，与飞牛（fnOS）官方无任何关联。请勿将本项目用于商业用途或任何侵犯版权的行为。使用本软件产生的任何后果由使用者自行承担。

## License

[GPL-3.0](./LICENSE)
