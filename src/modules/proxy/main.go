package main

import (
	"bufio"
	"io"
	"os"
	"proxy/internal/logic"
	"proxy/pkg/logger"
	"strings"
)

func main() {
	logger.SetLevel(logger.INFO)
	logger.SetColor(false)

	reader := bufio.NewReader(os.Stdin)
	secret, readErr := reader.ReadString('\n')
	secret = strings.TrimSpace(secret)
	if readErr != nil {
		panic("启动服务器失败: 无法读取代理认证密钥")
	}
	if secret == "" {
		panic("启动服务器失败: 缺少代理认证密钥")
	}

	// 主程序退出后 stdin 管道会被关闭，这里读到 EOF 就自行退出，
	// 避免代理残留成孤儿进程继续占用 22345 端口。
	go func() {
		_, _ = io.Copy(io.Discard, reader)
		logger.Info("检测到主程序退出，代理停止")
		os.Exit(0)
	}()

	err := logic.RunApiServer("127.0.0.1:22345", secret)
	if err != nil {
		panic("启动服务器失败: " + err.Error())
	}
}
