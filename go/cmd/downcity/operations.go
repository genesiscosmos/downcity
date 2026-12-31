// 依赖本机 TypeScript 服务的操作。Go 解析命令与参数，独立管道只发送单次请求；
// 宿主负责生命周期、数据库租约、授权和交互。禁止在失败后重放。
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"slices"
	"strconv"
	"strings"
)

const grants = "name agents +all-agents permissions workspaces files records-write actions records expires-at +never-expires"

// <...> 必填位置参数，[...] 可选位置参数，+ 代表开关，! 代表必填选项。
var operations = map[string]string{
	"on": "host port rpc-port +foreground root", "off": "root", "restart": "host port rpc-port root", "reset": "+yes",
	"agent chat": "<agent_id> message session-id +new-session workspace workspace-path type kind message-file request-id +wait +no-wait root timeout +json",
	"env list":   "+global agent root +json", "env set": "<key> <value> +global agent root +json", "env delete": "<key> +global agent root +json", "env copy": "+global agent root",
	"downtown service": "<service_id> root +json", "downtown openapi": "output root +json", "downtown call": "<service_id> <action_id> input output root +json", "imports login": "<url> root +json",
	"block inspect": "<block_id> root +json", "block config": "<block_id> set configuration-file +secrets-stdin operation-id root +json", "block action": "<block_id> <action_name> [agent_id] entry input host port workspace token +json",
	"token create": grants + " +json", "token update": "[token_id] " + grants + " +json", "token delete": "[token_id] +json",
	"remote show": "root +json", "remote configure": "public-url allowed-origins +clear-public-url +clear-allowed-origins root +json", "remote code": grants + " public-url root +json",
}

func operation_usage(name string) string {
	return format_usage(name, operations[name])
}

func format_usage(name, definition string) string {
	line := name
	for _, word := range strings.Fields(definition) {
		switch word[0] {
		case '<', '[':
			line += " " + word
		case '+':
			line += " [--" + word[1:] + "]"
		case '!':
			line += " --" + word[1:] + " <value>"
		default:
			line += " [--" + word + " <value>]"
		}
	}
	return line
}
func operation_input(name string, args []string) ([]string, map[string]any, error) {
	return parse_operation(name, args, operations[name])
}
func parse_operation(name string, args []string, definition string) ([]string, map[string]any, error) {
	spec := strings.Fields(definition)
	pos := []string{}
	opts := map[string]any{}
	min_args, max_args := 0, 0
	for _, key := range spec {
		if key[0] == '<' {
			min_args++
			max_args++
		} else if key[0] == '[' {
			max_args++
		}
	}
	seen := map[string]bool{}
	invalid := errors.New("invalid arguments: " + format_usage(name, definition))
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "-y" {
			arg = "--yes"
		}
		if arg == "-m" {
			arg = "--message"
		}
		if !strings.HasPrefix(arg, "-") {
			pos = append(pos, arg)
			continue
		}
		if !strings.HasPrefix(arg, "--") {
			return nil, nil, invalid
		}
		key, value, assigned := strings.Cut(arg[2:], "=")
		if seen[key] && key != "header" || key == "wait" && seen["no-wait"] || key == "no-wait" && seen["wait"] {
			return nil, nil, invalid
		}
		seen[key] = true
		var v any
		if slices.Contains(spec, "+"+key) {
			if assigned {
				return nil, nil, invalid
			}
			v = true
			if key == "foreground" && i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
				i++
				b, e := strconv.ParseBool(args[i])
				if e != nil {
					return nil, nil, invalid
				}
				v = b
			}
		} else {
			if key == "" || strings.ContainsAny(key, "!+<>[]") || !slices.Contains(spec, key) && !slices.Contains(spec, "!"+key) {
				return nil, nil, invalid
			}
			if !assigned {
				i++
				if i == len(args) || strings.HasPrefix(args[i], "--") {
					return nil, nil, invalid
				}
				value = args[i]
			}
			if strings.TrimSpace(value) == "" {
				return nil, nil, invalid
			}
			v = value
			if key == "port" || key == "rpc-port" {
				n, e := strconv.ParseUint(value, 10, 16)
				if e != nil || n == 0 {
					return nil, nil, invalid
				}
				v = n
			}
		}
		switch key {
		case "public-url", "allowed-origins", "clear-public-url", "clear-allowed-origins", "rpc-port":
			key = strings.ReplaceAll(key, "-", "_")
		case "no-wait":
			key = "wait"
			v = false
		default:
			parts := strings.Split(key, "-")
			key = parts[0]
			for _, part := range parts[1:] {
				key += strings.ToUpper(part[:1]) + part[1:]
			}
		}
		if key == "header" {
			headers, _ := opts[key].([]string)
			v = append(headers, value)
		}
		if key == "role" {
			roles := []string{value}
			for i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
				i++
				roles = append(roles, args[i])
			}
			v = roles
		}
		opts[key] = v
	}
	if len(pos) < min_args || len(pos) > max_args {
		return nil, nil, invalid
	}
	for _, key := range spec {
		if key[0] == '!' && !seen[key[1:]] {
			return nil, nil, invalid
		}
	}
	if name == "on" || name == "restart" {
		if !seen["host"] {
			opts["host"] = "127.0.0.1"
		}
		opts["http_port"] = opts["port"]
		delete(opts, "port")
		if !seen["port"] {
			opts["http_port"] = uint64(5314)
		}
		if !seen["rpc-port"] {
			opts["rpc_port"] = uint64(15314)
		}
		if opts["http_port"] == opts["rpc_port"] {
			return nil, nil, errors.New("City HTTP and RPC ports must be different")
		}
	}
	return pos, opts, nil
}

// 本机服务操作不会继承直连目标。交互输入由子进程直接读取。
func operation(name string, args []string) int {
	tail := args[len(strings.Fields(name)):]
	if slices.Contains(tail, "--help") || slices.Contains(tail, "-h") {
		fmt.Println(operation_usage(name))
		return 0
	}
	pos, opts, err := operation_input(name, tail)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	switch {
	case strings.HasPrefix(name, "env "):
		return environment(name, pos, opts)
	case strings.HasPrefix(name, "remote "), strings.HasPrefix(name, "token "):
		return grant_operation(name, pos, opts)
	case strings.HasPrefix(name, "block "), strings.HasPrefix(name, "imports "), strings.HasPrefix(name, "downtown "):
		return extension_operation(name, pos, opts)
	}
	if name == "reset" {
		return reset_database(opts["yes"] == true)
	}
	if name == "agent chat" {
		return chat(pos[0], opts)
	}
	if name == "off" || name == "on" {
		return lifecycle(name, opts)
	}
	return invoke_owner(name, pos, opts)
}
func invoke_owner(name string, pos []string, opts map[string]any) int {
	entry, err := runtime_entry("NativeOperations.js")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	cmd := exec.Command("node", entry)
	cmd.Env = append(os.Environ(), "DOWNCITY_TOKEN=", "DOWNCITY_URL=")
	cmd.Stderr = os.Stderr
	if path, ok := opts["root"].(string); ok {
		abs, e := filepath.Abs(path)
		if e != nil {
			return 2
		}
		cmd.Env = append(cmd.Env, "DC_PLATFORM_ROOT="+abs)
		delete(opts, "root")
	}
	body, err := json.Marshal(map[string]any{"operation": name, "args": pos, "options": opts, "locale": cli_language, "verbosity": verbosity})
	if err != nil {
		return 2
	}
	if name == "imports login" {
		return login_operation(cmd, append(body, 10), opts["json"] == true)
	}
	var response bytes.Buffer
	cmd.Stdout = &response
	if opts["foreground"] == true {
		cmd.Stdin = os.Stdin
		cmd.Stdout = os.Stdout
	}
	err = start_operation(cmd, append(body, 10))
	if err != nil {
		fmt.Fprintln(os.Stderr, "cannot deliver local operation:", err)
		if cmd.Process != nil {
			cmd.Wait()
		}
		return 1
	}
	wait := cmd.Wait()
	if wait != nil {
		if opts["foreground"] != true {
			var failure struct {
				// Code 只用于查找固定文案，不直接展示子进程输出。
				Code string `json:"error"`
			}
			message := localize("无法确认 City 状态，请运行 city status", "Could not confirm City state; run city status")
			if json.Unmarshal(response.Bytes(), &failure) == nil && lifecycle_message(failure.Code) != "" {
				message = lifecycle_message(failure.Code)
			}
			fmt.Fprintln(os.Stderr, message)
		}
		if code := cmd.ProcessState.ExitCode(); code > 0 {
			return code
		}
		return 130
	}
	if opts["foreground"] == true {
		return 0
	}
	return gateway_result(name, response.Bytes())
}

func runtime_entry(module string) (string, error) { return package_entry("city", module) }

func package_entry(component, module string) (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	// 直接安装的 .bin 可能是符号链接，先定位实际安装目录。
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		return "", err
	}
	dir := filepath.Dir(exe)
	// npm 可将平台依赖提升到任意层级；由主包告知运行时目录，拒绝跨版本调用。
	if bin := os.Getenv("DOWNCITY_CLI_RUNTIME_BIN"); bin != "" {
		var manifest struct {
			// Name 仅接受提供本机服务的 downcity 主包。
			Name string `json:"name"`
			// Version 须与编译进当前程序的 CLI 版本一致。
			Version string `json:"version"`
		}
		raw, read_err := os.ReadFile(filepath.Join(bin, "..", "package.json"))
		if !filepath.IsAbs(bin) || filepath.Base(bin) != "bin" || read_err != nil || json.Unmarshal(raw, &manifest) != nil || manifest.Name != "downcity" || manifest.Version != version {
			return "", errors.New("Downcity runtime package does not match the CLI")
		}
		dir = bin
	}
	// 安装包的原生入口与 city/ 同处 bin；源码构建在 go/dist。
	entry := filepath.Join(dir, component, module)
	if filepath.Base(dir) == "dist" && filepath.Base(filepath.Dir(dir)) == "go" {
		entry = filepath.Join(filepath.Dir(filepath.Dir(dir)), "packages", "cli", "bin", component, module)
	}
	if info, err := os.Stat(entry); err != nil || !info.Mode().IsRegular() {
		return "", errors.New("local operation requires the Downcity runtime package")
	}
	return entry, nil
}
