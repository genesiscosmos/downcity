//go:build !windows

// Unix 子进程继承独立的只读参数管道，终端输入保留给用户。
package main

import (
	"golang.org/x/sys/unix"
	"net"
	"os"
	"os/exec"
)

func start_operation(cmd *exec.Cmd, body []byte) error {
	r, w, err := os.Pipe()
	if err != nil {
		return err
	}
	defer w.Close()
	cmd.ExtraFiles = []*os.File{r}
	err = cmd.Start()
	r.Close()
	if err != nil {
		return err
	}
	_, err = w.Write(body)
	return err
}

// 交互进程通过独立双向通道传递屏幕和回答，标准输出仍供原始响应、日志和子进程使用。
func start_channel(cmd *exec.Cmd) (net.Conn, error) {
	pair, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	if err != nil {
		return nil, err
	}
	unix.CloseOnExec(pair[0])
	unix.CloseOnExec(pair[1])
	parent := os.NewFile(uintptr(pair[0]), "terminal-parent")
	defer parent.Close()
	child := os.NewFile(uintptr(pair[1]), "terminal-child")
	defer child.Close()
	channel, err := net.FileConn(parent)
	if err != nil {
		return nil, err
	}
	cmd.ExtraFiles = []*os.File{child}
	if err = cmd.Start(); err != nil {
		channel.Close()
		return nil, err
	}
	return channel, nil
}

// Unix 的按键与光标模式由 term.MakeRaw 和页面恢复逻辑持有。
func enable_terminal_output() (func(), error) { return func() {}, nil }
