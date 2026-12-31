// 本机生命周期。只有明确缺少宿主登记时，on 才请求 Node 运行时协调启动。
package main

import (
	"context"
	"downcity.local/go/city"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"time"
)

// 仅解释已知生命周期错误，未知错误保留调用方原有的安全提示。
func lifecycle_message(code string) string {
	switch code {
	case "resource_busy":
		return localize("City 仍有请求在处理，未关闭。请稍后重试", "City still has active requests and remains running. Retry shortly.")
	case "runtime_closing":
		return localize("City 正在关闭，请稍后重试", "City is stopping. Retry shortly.")
	case "host_unreachable":
		return localize("无法连接已登记的 City 管理通道，尚未确认进程退出", "City management channel unavailable. Host exit is unconfirmed.")
	case "operation_timeout":
		return localize("等待 City 完成操作超时，请运行 city status", "City operation timed out. Run city status.")
	}
	return ""
}

func lifecycle_error(err error) string {
	var problem *city.ManagementError
	if errors.As(err, &problem) {
		if message := lifecycle_message(problem.Code); message != "" {
			return message
		}
	}
	return err.Error()
}

func lifecycle(name string, opts map[string]any) int {
	path, _ := opts["root"].(string)
	root, err := data_root(path)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	client, err := city.Local(ctx, root)
	cancel()
	if errors.Is(err, city.ErrNoHost) {
		if name == "on" {
			opts["root"] = root
			return invoke_owner(name, []string{}, opts)
		}
		// 没有登记不代表没有启动中的写租约；只查询，不允许停止随后出现的实例。
		opts["root"] = root
		return invoke_owner("confirm_offline", []string{}, opts)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, lifecycle_error(err))
		return 5
	}
	if name == "on" {
		status, _ := client.Status()
		fmt.Printf("City is already running (PID: %v)\n", status["pid"])
		return 0
	}
	stop_ctx, release := signal.NotifyContext(context.Background(), os.Interrupt)
	defer release()
	if err := client.StopLocal(stop_ctx); err != nil {
		fmt.Fprintln(os.Stderr, "Could not confirm City shutdown:", lifecycle_error(err))
		return 5
	}
	fmt.Println("City stopped")
	return 0
}

// 明确确认 SDK 解析的数据库路径，执行时再核对同一路径，避免重置其他数据根。
func reset_database(yes bool) int {
	if !yes && (!term_input() || !extension_terminal(os.Stdout)) {
		fmt.Fprintln(os.Stderr, "reset requires --yes or a terminal")
		return 2
	}
	var path string
	if err := local_resource("", "database.path", map[string]any{}, &path); err != nil || path == "" {
		fmt.Fprintln(os.Stderr, "Cannot resolve City database")
		return 1
	}
	if !yes && env_ask(localize("重置全部数据库配置？ ", "Reset all City database configuration? ")+terminal_text(path)+" [y/N] ") != "y" {
		return 130
	}
	var result struct {
		// Stopped 表示本次操作是否停止了该根目录的后台进程。
		Stopped bool `json:"stopped"`
		// Files 为运行时实际移除的数据库文件数量。
		Files int `json:"files"`
	}
	if err := local_resource("", "database.reset", map[string]string{"confirmed_path": path}, &result); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	fmt.Printf("City database reset: %q (files: %d, daemon stopped: %t)\n", path, result.Files, result.Stopped)
	return 0
}
