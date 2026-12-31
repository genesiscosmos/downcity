// Windows 的 npm 命令包装器不保留原始别名。固定启动同目录的 Go CLI，参数不经过 shell 拼接。
package main

import (
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
)

func main() {
	self, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	arch := runtime.GOARCH
	if arch == "amd64" {
		arch = "x64"
	}
	binary := filepath.Join(filepath.Dir(self), "downcity-win32-"+arch+".exe")
	cmd := exec.Command(binary, append([]string{"__downtown_server"}, os.Args[1:]...)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	// 控制台同时派发中断，留给真正的 CLI 恢复终端并决定退出码。
	interrupts := make(chan os.Signal, 1)
	signal.Notify(interrupts, os.Interrupt)
	if err := cmd.Run(); err != nil {
		if cmd.ProcessState != nil {
			os.Exit(cmd.ProcessState.ExitCode())
		}
		os.Stderr.WriteString("Cannot start Downtown CLI\n")
		os.Exit(1)
	}
}
