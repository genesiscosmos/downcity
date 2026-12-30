// Block Action 只提交一次。Go 负责选择 Agent 和结果，运行时复核工作区及网关授权。
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

func block_action(pos []string, opts map[string]any) int {
	as_json := opts["json"] == true
	fail := func(message string) int {
		if as_json {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"success": false, "error": map[string]string{"message": message}})
		} else {
			fmt.Fprintln(os.Stderr, message)
		}
		return 1
	}
	agent := ""
	if len(pos) > 2 {
		agent = strings.TrimSpace(pos[2])
	}
	if agent == "" {
		if as_json || !term_input() {
			return fail("Agent ID required")
		}
		agents, err := menu_agents()
		if err != nil || len(agents) == 0 {
			return fail("No registered Agent")
		}
		names := []string{}
		for _, a := range agents {
			names = append(names, terminal_text(a.Name+" · "+a.ID))
		}
		i := env_choose("Agent", names)
		if i < 0 || i >= len(agents) {
			return 130
		}
		agent = agents[i].ID
	}
	target, _ := opts["workspace"].(string)
	workspace, err := block_workspace(target, !as_json && term_input())
	if err == err_interrupted {
		return 130
	}
	if err != nil {
		return fail(err.Error())
	}
	input := map[string]any{"workspace_id": workspace, "agent_id": agent, "block_id": pos[0], "action_name": pos[1]}
	for _, key := range []string{"entry", "host", "port", "token"} {
		if value, ok := opts[key]; ok {
			input[key] = value
		}
	}
	if raw, ok := opts["input"].(string); ok {
		input["payload"] = json.RawMessage(raw)
	}
	var response struct {
		// OK 为网关确认状态，不等同于业务已成功。
		OK bool `json:"ok"`
		// ID 是网关实际调用的入口。
		ID string `json:"entry_id"`
		// Workspace 是经登记核验的工作区 ID。
		Workspace string `json:"workspace_id"`
		// Result 为网关返回的结构化业务响应。
		Result map[string]json.RawMessage `json:"result"`
	}
	if err := local_resource("", "block.action", input, &response); err != nil {
		return fail(err.Error())
	}
	success := response.OK && string(response.Result["success"]) == "true"
	title := "block action ok"
	if !success {
		title = "block action failed"
	}
	data := map[string]any{"agent_id": agent, "workspace_id": response.Workspace, "block_id": pos[0], "entry_id": response.ID, "action_name": pos[1]}
	for _, key := range []string{"data", "message", "error"} {
		if value, ok := response.Result[key]; ok {
			data[key] = value
		}
	}
	out := json.NewEncoder(os.Stdout)
	if !as_json {
		out.SetIndent("", "  ")
	}
	out.Encode(map[string]any{"type": "block", "success": success, "title": title, "data": data})
	if !success {
		return 1
	}
	return 0
}
