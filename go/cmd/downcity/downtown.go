// Downtown 独立于 City 目标。只向本包部署运行时发送已验证的操作，保留其项目锁、确认与备份流程。
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strings"
)

const server_filters = "id name"

var downtown_specs = map[string]string{
	"manage": server_filters, "server": server_filters, "server manage": server_filters, "server add": "",
	"create": "[directory] path name target +force template",
	"deploy": "path +dry-run +verify +verify-only +skip-build +skip-typecheck account-id +admin-reset +yes",
	"query":  "<method> <path> id name +raw header data file",
	"backup": server_filters, "restore": "id name !path +dry-run +yes", "clean": "id name +dry-run +yes",
	"status": server_filters, "logs": server_filters, "stop": server_filters, "restart": server_filters,
}

func downtown_help(name string) {
	fmt.Println(localize("用法：downtown <命令> [--lang zh|en] [-q|--verbose]", "Usage: downtown <command> [--lang zh|en] [-q|--verbose]"))
	for _, command := range []string{"manage", "server", "server manage", "server add", "create", "deploy", "backup", "restore", "clean", "status", "logs", "stop", "restart", "query"} {
		if name == "" || name == command || strings.HasPrefix(command, name+" ") {
			fmt.Println("  " + format_usage(command, downtown_specs[command]))
		}
	}
	if name == "query" {
		fmt.Println(localize("--header 可重复；-d 等同 --data。", "Repeat --header for multiple headers. -d is short for --data."))
	}
	if name == "create" {
		fmt.Println(localize("--target 选择 local 或 cloudflare-workers。", "Use --target local or cloudflare-workers."))
	}
}
func downtown(args []string) int {
	if len(args) == 1 && (args[0] == "-v" || args[0] == "--version") {
		fmt.Println(version)
		return 0
	}
	if len(args) > 0 && args[0] == "help" {
		args = append(args[1:], "--help")
	}
	help := slices.Contains(args, "--help") || slices.Contains(args, "-h")
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" {
		if help {
			downtown_help("")
			return 0
		}
		if !term_input() {
			fmt.Fprintln(os.Stderr, "Interactive Downtown management requires a terminal. Use downtown --help.")
			return 2
		}
		return downtown_runtime("dashboard", nil, map[string]any{})
	}
	name, args := args[0], args[1:]
	if name == "server" {
		// --id 和 --name 可以位于 manage 前后，参数值不能被当成子命令。
		for i := 0; i < len(args); i++ {
			switch args[i] {
			case "--id", "--name":
				i++
			case "manage", "add":
				name += " " + args[i]
				args = slices.Delete(args, i, i+1)
				i = len(args)
			}
		}
	}
	spec, ok := downtown_specs[name]
	if !ok {
		fmt.Fprintln(os.Stderr, "Unknown Downtown command. Use downtown --help")
		return 2
	}
	if help {
		downtown_help(name)
		return 0
	}
	for i, arg := range args {
		if name == "create" && arg == "-f" {
			args[i] = "--force"
		}
		if name == "query" && arg == "-d" {
			args[i] = "--data"
		}
	}
	pos, opts, err := parse_operation("downtown "+name, args, spec)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	if opts["id"] != nil && opts["name"] != nil || opts["data"] != nil && opts["file"] != nil || opts["target"] != nil && opts["template"] != nil || name == "create" && len(pos) > 0 && opts["path"] != nil {
		fmt.Fprintln(os.Stderr, localize("选项冲突", "Conflicting options"))
		return 2
	}
	if name == "create" {
		if target := opts["target"]; target != nil && target != "local" && target != "cloudflare-workers" {
			fmt.Fprintln(os.Stderr, "Expected --target local or cloudflare-workers")
			return 2
		}
		if len(pos) > 0 {
			opts["path"] = pos[0]
		}

	}
	if name == "deploy" && opts["path"] == nil {
		opts["path"] = "."
	}
	if name == "server" || name == "server manage" {
		name = "manage"
	}
	return downtown_runtime(name, pos, opts)
}
func downtown_runtime(name string, pos []string, options map[string]any) int {
	entry, err := package_entry("downtown", "index.js")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	body, err := json.Marshal(map[string]any{"operation": name, "args": pos, "options": options, "locale": explicit_language, "verbosity": verbosity})
	if err != nil {
		return 2
	}
	cmd := exec.Command("node", entry)
	cmd.Env = append(os.Environ(), "DOWNCITY_TOKEN=", "DOWNCITY_URL=")
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	channel, err := start_channel(cmd)
	if err != nil {
		if cmd.Process != nil {
			cmd.Wait()
		}
		fmt.Fprintln(os.Stderr, "Cannot start Downtown runtime")
		return 1
	}
	terminal_err := serve_terminal(channel, body)
	channel.Close()
	wait_err := cmd.Wait()
	if terminal_err != nil {
		if terminal_err == err_interrupted {
			return 130
		}
		fmt.Fprintln(os.Stderr, localize("终端交互中断，请核对操作状态", "Terminal disconnected; check the operation status"))
		return 1
	}
	if wait_err != nil {
		if status := cmd.ProcessState.ExitCode(); status > 0 {
			return status
		}
		return 130
	}
	return 0
}
