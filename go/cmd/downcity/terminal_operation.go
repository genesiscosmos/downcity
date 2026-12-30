// 登录终端与宿主生命周期的结构化结果。登录只响应固定字段，绝不执行服务端提供的命令或链接。
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/term"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

func gateway_result(name string, data []byte) int {
	var status struct {
		// PID 仅在确认宿主 ready 后有效。
		PID int `json:"pid"`
		// Started 表示 SDK 实际创建了进程。
		Started bool `json:"started"`
		// Offline 表示 SDK 已复核根租约与宿主登记。
		Offline bool `json:"offline"`
		// Endpoint 只在本次创建网关时返回。
		Endpoint *struct {
			// Host 为 HTTP 监听地址。
			Host string `json:"host"`
			// HTTP 是管理网关端口。
			HTTP int `json:"http_port"`
			// RPC 是客户端调用端口。
			RPC int `json:"rpc_port"`
		} `json:"endpoint"`
	}
	if json.Unmarshal(data, &status) != nil || name == "confirm_offline" && !status.Offline || name != "confirm_offline" && status.PID < 1 {
		fmt.Fprintln(os.Stderr, "Cannot confirm City state; check city status")
		return 5
	}
	if verbosity == "quiet" {
		return 0
	}
	if status.Offline {
		fmt.Println(localize("City 未运行", "City is not running"))
		return 0
	}
	title := localize("City 已在运行", "City is already running")
	if status.Started {
		title = localize("City 已启动", "City started")
		if name == "restart" {
			title = localize("City 已重启", "City restarted")
		}
	}
	fmt.Printf("%s (PID: %d)\n", title, status.PID)
	if endpoint := status.Endpoint; endpoint != nil {
		fmt.Printf("HTTP http://%s:%d\nRPC rpc://127.0.0.1:%d/<agent_id>\n", terminal_text(endpoint.Host), endpoint.HTTP, endpoint.RPC)
	}
	return 0
}
func login_operation(cmd *exec.Cmd, body []byte, as_json bool) int {
	fail := func() int { return extension_error(as_json, "Town sign-in failed", 0) }
	input, err := cmd.StdinPipe()
	if err != nil {
		return fail()
	}
	defer input.Close()
	output, err := cmd.StdoutPipe()
	if err != nil {
		return fail()
	}
	defer output.Close()
	if err = start_operation(cmd, body); err != nil {
		input.Close()
		if cmd.Process != nil {
			cmd.Wait()
		}
		return fail()
	}
	result, err := login_dialog(output, input)
	input.Close()
	output.Close()
	wait := cmd.Wait()
	if err != nil || wait != nil {
		return fail()
	}
	if !as_json {
		hide_references(result)
	}
	encoder := json.NewEncoder(os.Stdout)
	if !as_json {
		encoder.SetIndent("", "  ")
	}
	if encoder.Encode(result) != nil {
		return 1
	}
	return 0
}
func login_dialog(output io.Reader, input io.Writer) (any, error) {
	frames := bufio.NewScanner(output)
	frames.Buffer(nil, 1<<20)
	write := json.NewEncoder(input)
	invalid := errors.New("unexpected sign-in step")
	for frames.Scan() {
		var step struct {
			// Field 为 SDK 请求的交互步骤。
			Field string `json:"field"`
			// Options 为可选登录方式的标题，索引仅在当前登录中使用。
			Options []string `json:"options"`
			// Result 只含连接摘要，不含登录过程中获取的凭据。
			Result json.RawMessage `json:"result"`
		}
		if json.Unmarshal(frames.Bytes(), &step) != nil {
			return nil, invalid
		}
		var answer string
		switch step.Field {
		case "method":
			if len(step.Options) == 0 {
				return nil, invalid
			}
			for i, label := range step.Options {
				fmt.Fprintf(os.Stderr, "%d  %s\n", i+1, terminal_text(label))
			}
			fmt.Fprint(os.Stderr, localize("登录方式 (q 返回): ", "Sign in (q back): "))
			choice, _ := bufio.NewReader(os.Stdin).ReadString('\n')
			i, err := strconv.Atoi(strings.TrimSpace(choice))
			if err != nil || i < 1 || i > len(step.Options) {
				i = 0
			}
			answer = strconv.Itoa(i - 1)
		case "email":
			fmt.Fprint(os.Stderr, "Email: ")
			text, err := bufio.NewReader(os.Stdin).ReadString('\n')
			if err != nil {
				return nil, err
			}
			answer = strings.TrimSpace(text)
		case "password", "verification":
			prompt := localize("密码", "Password")
			if step.Field == "verification" {
				prompt = localize("邮件验证码", "Email verification code")
			}
			fmt.Fprint(os.Stderr, prompt, ": ")
			secret, err := term.ReadPassword(int(os.Stdin.Fd()))
			fmt.Fprintln(os.Stderr)
			if err != nil {
				return nil, err
			}
			answer = string(secret)
			clear(secret)
		case "browser":
			fmt.Fprintln(os.Stderr, localize("请在浏览器完成登录", "Complete sign-in in your browser"))
			continue
		case "result":
			var result any
			decoder := json.NewDecoder(bytes.NewReader(step.Result))
			decoder.UseNumber()
			err := decoder.Decode(&result)
			return result, err
		default:
			return nil, invalid
		}
		if err := write.Encode(answer); err != nil {
			return nil, err
		}
	}
	return nil, invalid
}
