// Windows 通过私有命名管道提交一次参数，核对连接进程后才发送。
package main

import (
	"errors"
	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
	"net"
	"os"
	"os/exec"
	"strings"
	"time"
)

func start_operation(cmd *exec.Cmd, body []byte) error {
	conn, err := start_channel(cmd)
	if err != nil {
		return err
	}
	defer conn.Close()
	conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	_, err = conn.Write(body)
	return err
}

// 单次请求和持续终端复用相同的 SID 限制与子进程身份核验。
func start_channel(cmd *exec.Cmd) (net.Conn, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	address := `\\.\pipe\downcity-command-` + strings.ReplaceAll(new_id(), "-", "")
	listener, err := winio.ListenPipe(address, &winio.PipeConfig{SecurityDescriptor: "D:P(A;;GA;;;" + user.User.Sid.String() + ")"})
	if err != nil {
		return nil, err
	}
	defer listener.Close()
	cmd.Args = append(cmd.Args, address)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	timeout := time.AfterFunc(30*time.Second, func() { listener.Close() })
	defer timeout.Stop()
	conn, err := listener.Accept()
	if err != nil {
		return nil, err
	}

	file, ok := conn.(interface{ Fd() uintptr })
	var pid uint32
	if !ok || windows.GetNamedPipeClientProcessId(windows.Handle(file.Fd()), &pid) != nil || int(pid) != cmd.Process.Pid {
		conn.Close()
		return nil, errors.New("unexpected local reader")
	}
	return conn, nil
}

// Windows 终端仅在交互期间启用 VT 模式。输入模式由外层 term.Restore 统一恢复。
func enable_terminal_output() (func(), error) {
	in, out := windows.Handle(os.Stdin.Fd()), windows.Handle(os.Stdout.Fd())
	var mode uint32
	if err := windows.GetConsoleMode(in, &mode); err != nil {
		return nil, err
	}
	if err := windows.SetConsoleMode(in, mode|windows.ENABLE_VIRTUAL_TERMINAL_INPUT); err != nil {
		return nil, err
	}
	if err := windows.GetConsoleMode(out, &mode); err != nil {
		return nil, err
	}
	if err := windows.SetConsoleMode(out, mode|windows.ENABLE_VIRTUAL_TERMINAL_PROCESSING); err != nil {
		return nil, err
	}
	return func() { windows.SetConsoleMode(out, mode) }, nil
}
