#!/usr/bin/env bash
# Tauri 2 一键构建脚本
# 前置工具链：Go 1.24+、Rust 1.77+ + cargo-tauri 2、Node 22+、VS C++ Build Tools
# 网络：GitHub 下载走代理时设置 HTTPS_PROXY=http://192.168.5.219:7890
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN_DIR="$ROOT/src-tauri/binaries"
RES_DIR="$ROOT/src-tauri/resources/fntv-mpv"
TARGET_TRIPLE="${TARGET_TRIPLE:-x86_64-pc-windows-msvc}"
MPV_TAG="${MPV_TAG:-fntv-mpv-v20260826_013404}"
MPV_ZIP="${MPV_ZIP:-mpv-package-20260825_173358.zip}"

export GOPROXY="${GOPROXY:-https://goproxy.cn,direct}"

echo "==> 1/4 编译 Go 代理 sidecar"
cd "$ROOT/src/modules/proxy"
rm -f "$BIN_DIR/proxy-${TARGET_TRIPLE}.exe"
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o "$BIN_DIR/proxy-${TARGET_TRIPLE}.exe" .
echo "    -> $BIN_DIR/proxy-${TARGET_TRIPLE}.exe"

echo "==> 2/4 准备 MPV 与 portable_config"
if [ ! -f "$RES_DIR/mpv.exe" ]; then
    curl -sSL --retry 2 -o "$HOME/${MPV_ZIP}" \
        "https://github.com/QiaoKes/fntv-mpv-config/releases/download/${MPV_TAG}/${MPV_ZIP}"
    mkdir -p "$RES_DIR"
    cd "$RES_DIR"
    unzip -qo "$HOME/${MPV_ZIP}"
    # unzip 在 Windows 上对 mpv/ 目录名碰撞处理有 bug，用 python 兜底提取
    python -c "
import zipfile, os
z = zipfile.ZipFile(os.path.expanduser('~/${MPV_ZIP}'))
for n in z.namelist():
    if n.startswith('mpv/'):
        d = z.read(n); t = n.replace('/', os.sep)
        if os.path.dirname(t): os.makedirs(os.path.dirname(t), exist_ok=True)
        open(t, 'wb').write(d)
"
fi
echo "    -> $RES_DIR/mpv.exe"

echo "==> 3/4 安装前端依赖并构建"
cd "$ROOT/web"
npm install
npm run build

echo "==> 4/4 构建 Tauri 安装包（NSIS）"
cd "$ROOT/src-tauri"
cargo tauri build

echo "完成。安装包在 $ROOT/src-tauri/target/release/bundle/nsis/"
