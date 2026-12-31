// 终端只显示能帮助用户识别资源的信息；详细输出与 JSON 保留完整字段。
package main

import (
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"time"
)

func summary(method string, data json.RawMessage, input map[string]any) bool {
	return write_summary(os.Stdout, method, data, input)
}

func write_summary(out io.Writer, method string, data json.RawMessage, input map[string]any) bool {
	if verbosity == "verbose" {
		return false
	}
	var page map[string]any
	if json.Unmarshal(data, &page) != nil {
		return false
	}
	if method == "status" && page["state"] == "offline" {
		fmt.Fprintln(out, localize("City 离线 · city on", "City offline · city on"))
		return true
	}
	if method == "status" && page["state"] == "starting" {
		fmt.Fprintln(out, localize("City 正在启动或数据目录被占用，请稍后重试", "City starting or data directory busy. Retry shortly."))
		return true
	}
	if method == "status" && page["state"] == "stopping" {
		fmt.Fprintln(out, localize("City 正在关闭", "City stopping"))
		return true
	}
	if method == "status" && page["state"] == "ready" {
		owner := map[string]string{"cli": "CLI", "desktop": "Desktop", "city": "City"}[fmt.Sprint(page["owner"])]
		fmt.Fprintf(out, "%s  %s  PID %v\n", owner, localize("已就绪", "ready"), page["pid"])
		if rpc, ok := page["rpc"].(map[string]any); ok {
			fmt.Fprintln(out, "rpc://"+net.JoinHostPort(terminal_text(fmt.Sprint(rpc["host"])), fmt.Sprint(rpc["port"])))
		}
		return true
	}
	if method != "agent.list" && method != "workspace.list" {
		return false
	}
	rows, ok := page["items"].([]any)
	if !ok {
		return false
	}
	agent := method == "agent.list"
	if len(rows) == 0 {
		filtered := input["query"] != nil || input["loaded"] == true || input["unloaded"] == true
		switch {
		case agent && filtered:
			fmt.Fprintln(out, localize("没有匹配的 Agent", "No matching agents"))
		case filtered:
			fmt.Fprintln(out, localize("没有匹配的工作区", "No matching workspaces"))
		case agent:
			fmt.Fprintln(out, localize("暂无 Agent", "No agents"), "· city agent create --help")
		default:
			fmt.Fprintln(out, localize("暂无工作区", "No workspaces"), "· city workspace register --help")
		}
		return true
	}
	// 名称可能包含换行和宽字符；列表中每个对象只占一行，按显示列对齐。
	labels := make([]string, len(rows))
	widths := make([]int, len(rows))
	widest := 0
	for i, row := range rows {
		item, _ := row.(map[string]any)
		text := func(key string) string { v, _ := item[key].(string); return terminal_text(v) }
		id := text("agent_id")
		if !agent {
			id = text("workspace_id")
		}
		name := strings.Join(strings.Fields(text("name")), " ")
		if name != "" && name != id {
			id = name + " · " + id
		}
		labels[i] = id
		for _, r := range id {
			widths[i] += rune_columns(r)
		}
		if widths[i] <= 48 {
			widest = max(widest, widths[i])
		}
	}
	for i, row := range rows {
		item, _ := row.(map[string]any)
		id := labels[i]
		text := func(key string) string { v, _ := item[key].(string); return terminal_text(v) }
		if !agent {
			if item["runtime_state"] == "blocked" {
				id += " · " + localize("已阻塞", "Blocked")
			}
			if item["path_state"] == "missing" {
				id += " · " + localize("路径不存在", "Path missing")
			}
			path := text("workspace_path")
			if source, ok := item["source"].(map[string]any); ok && source["kind"] == "ssh" {
				path = "SSH · " + terminal_text(fmt.Sprint(source["host"])) + ":" + path
			}
			fmt.Fprintln(out, id, " ", path)
			continue
		}
		state := text("runtime_state")
		switch state {
		case "", "unknown":
			state = localize("运行状态未知", "Runtime unknown")
		case "loaded":
			state = localize("已加载", "Loaded")
		case "unloaded":
			state = localize("未加载", "Unloaded")
		}
		model, _ := item["model"].(map[string]any)
		if item["data_missing"] == true {
			state = localize("数据缺失", "Missing data")
		} else if model["id"] != nil {
			state += " · " + terminal_text(fmt.Sprint(model["id"]))
		} else {
			state += " · " + localize("未设置模型", "No model set")
		}
		fmt.Fprintln(out, id+strings.Repeat(" ", max(0, widest-widths[i])), " ", state)
	}
	return true
}
func usage_failure(name string, args []string, err error) int {
	root := ""
	json_mode := false
	for i, arg := range args {
		if arg == "--json" {
			json_mode = true
		}
		if arg == "--root" && i+1 < len(args) {
			root = args[i+1]
		}
		if strings.HasPrefix(arg, "--root=") {
			root = strings.TrimPrefix(arg, "--root=")
		}
	}
	if !json_mode {
		fmt.Fprintln(os.Stderr, err)
		return 2
	}
	root, _ = data_root(root)
	json.NewEncoder(os.Stdout).Encode(map[string]any{"schema_version": 1, "command": strings.ReplaceAll(name, " ", "."), "success": false, "data": nil, "meta": map[string]any{"root_path": root, "host": nil, "source": "local", "observed_at": time.Now().UTC()}, "error": map[string]any{"code": "usage_error", "message": err.Error(), "retryable": false}})
	return 2
}

// 裸启动先调用 SDK 的只读布局检查；帮助和版本查询不打开本机数据。
func check_layout(as_json bool) int {
	root, err := data_root("")
	if err != nil {
		return 2
	}
	if _, err := os.Stat(root); os.IsNotExist(err) {
		return 0
	}
	err = local_resource(root, "layout.check", map[string]string{}, nil)
	if err == nil {
		return 0
	}
	var problem *city.ManagementError
	code := "coordination_required"
	if errors.As(err, &problem) {
		code = problem.Code
	}
	message := err.Error()
	if code == "data_layout_migration_required" {
		message = localize("本地数据需要离线迁移", "Local data requires offline migration") + " https://downcity.ai/docs/data-layout-migration"
	}
	if as_json {
		json.NewEncoder(os.Stdout).Encode(map[string]any{"success": false, "error": map[string]any{"code": code, "message": message, "details": map[string]string{"root_path": root}}})
	} else {
		fmt.Fprintf(os.Stderr, "%s: %s (%q)\n", code, message, root)
	}
	return 5
}
