#!/usr/bin/env bash
# Tauri 2 构建脚本：先编译 Go 代理为 sidecar，再构建前端与 Tauri。
# 前置：Go 1.24+、Rust 1.77+、Node 22+
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN_DIR="$ROOT/src-tauri/binaries"
TARGET_TRIPLE="${TARGET_TRIPLE:-x86_64-pc-windows-msvc}"

echo "==> 1/3 编译 Go 代理 sidecar"
cd "$ROOT/src/modules/proxy"
GOOS=windows GOARCH=amd64 go build -o "$BIN_DIR/proxy-${TARGET_TRIPLE}.exe" .
echo "    -> $BIN_DIR/proxy-${TARGET_TRIPLE}.exe"

echo "==> 2/3 安装前端依赖并构建"
cd "$ROOT/web"
npm install
npm run build

echo "==> 3/3 构建 Tauri 应用"
cd "$ROOT/src-tauri"
cargo tauri build

echo "完成。产物在 $ROOT/src-tauri/target/release/bundle/"
