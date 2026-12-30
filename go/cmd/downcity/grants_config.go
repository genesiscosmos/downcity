// 收集完整 Token 配置。省略权限保留旧值，显式 none 才清空。
package main

import (
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"
)

var grant_permissions = strings.Fields("agents.create blocks.list workspaces.list groups.list town.services.catalog")

func grant_csv(raw string) ([]string, error) {
	values := []string{}
	if strings.TrimSpace(raw) == "none" {
		return values, nil
	}
	for _, part := range strings.Split(raw, ",") {
		v := strings.TrimSpace(part)
		if v == "" || v == "none" || v == "*" {
			return nil, errors.New("Expected comma-separated IDs or none")
		}
		if !slices.Contains(values, v) {
			values = append(values, v)
		}
	}
	return values, nil
}
func grant_scopes(opts, previous map[string]any) (map[string]any, error) {
	prior, _ := previous["grants"].(map[string]any)
	out := map[string]any{}
	changed := false
	for _, k := range strings.Fields("workspaces files records_write actions records") {
		option := k
		if k == "records_write" {
			option = "recordsWrite"
		}
		raw, ok := opts[option].(string)
		if !ok {
			out[k] = []string{}
			if prior[k] != nil {
				out[k] = prior[k]
			}
			continue
		}
		changed = true
		values, err := grant_csv(raw)
		if err != nil {
			return nil, err
		}
		out[k] = values
		if k == "actions" {
			pairs := []map[string]string{}
			for _, v := range values {
				block, action, _ := strings.Cut(v, ":")
				if block == "" || action == "" || strings.ContainsAny(block+action, "*: \t\r\n") {
					return nil, errors.New("Expected block:action")
				}
				pairs = append(pairs, map[string]string{"block": block, "action": action})
			}
			out[k] = pairs
		}
	}
	if !changed && previous != nil {
		return nil, nil
	}
	return out, nil
}
func grant_ids(value any) []string {
	ids := []string{}
	items, _ := value.([]any)
	for _, v := range items {
		if id, ok := v.(string); ok {
			ids = append(ids, id)
		}
	}
	return ids
}
func (s grant_session) agents(opts, prev map[string]any, interactive bool) (bool, []string, error) {
	if opts["allAgents"] == true {
		return true, []string{}, nil
	}
	raw, given := opts["agents"].(string)
	prior := grant_ids(prev["agent_ids"])
	if !given && !interactive {
		if prev["all_agents"] == true {
			return true, []string{}, nil
		}
		raw = strings.Join(prior, ",")
	}
	if !given && interactive {
		choice, err := s.ask("授权范围：1 指定 Agents  2 全部现有和未来 Agents", "1")
		if err != nil {
			return false, nil, err
		}
		if choice == "2" {
			return true, []string{}, nil
		}
		if choice != "1" {
			return false, nil, errors.New("Invalid Agent scope")
		}
	}
	// 只读取 items，忽略列表附带的其他统计字段。
	var data map[string]any
	if err := s.call("agent.list", map[string]any{}, &data); err != nil {
		return false, nil, err
	}
	items, _ := data["items"].([]any)
	known := map[string]bool{}
	for _, item := range items {
		row, _ := item.(map[string]any)
		id, _ := row["agent_id"].(string)
		known[id] = true
		if !given && interactive {
			fmt.Fprintf(os.Stderr, "%q · %q\n", id, row["name"])
		}
	}
	if !given && interactive {
		for _, id := range prior {
			if !known[id] {
				fmt.Fprintf(os.Stderr, "%q（已不存在）\n", id)
			}
		}
		var err error
		raw, err = s.ask("Agent IDs（逗号分隔）", strings.Join(prior, ","))
		if err != nil {
			return false, nil, err
		}
	}
	ids := []string{}
	for _, part := range strings.Split(raw, ",") {
		id := strings.TrimSpace(part)
		if id == "" {
			continue
		}
		if !known[id] && !slices.Contains(prior, id) {
			return false, nil, fmt.Errorf("Agent not found: %q", id)
		}
		if !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return false, nil, errors.New("必须至少选择一个 Agent")
	}
	return false, ids, nil
}
func (s grant_session) expiry(opts, prev map[string]any, interactive bool) (any, error) {
	if opts["neverExpires"] == true {
		return nil, nil
	}
	raw, ok := opts["expiresAt"].(string)
	if !ok && !interactive {
		if v, exists := prev["expires_at"]; exists && v == nil {
			return nil, nil
		}
		raw, _ = prev["expires_at"].(string)
	}
	if !ok && interactive {
		choice, err := s.ask("有效期：1 30 天  2 90 天  3 永不过期  4 自定义", "1")
		if err != nil {
			return nil, err
		}
		switch choice {
		case "1", "2":
			days := 30
			if choice == "2" {
				days = 90
			}
			raw = time.Now().UTC().Add(time.Duration(days) * 24 * time.Hour).Format("2006-01-02T15:04:05.000Z")
		case "3":
			return nil, nil
		case "4":
			raw, err = s.ask("过期时间（ISO8601 含时区）", "")
			if err != nil {
				return nil, err
			}
		default:
			return nil, errors.New("Invalid expiry selection")
		}
	}
	t, err := time.Parse(time.RFC3339, raw)
	if err != nil || !t.After(time.Now()) {
		return nil, errors.New("Expiry must be a future ISO8601 date")
	}
	return raw, nil
}

// 创建时补齐缺项；更新只在没有任何编辑参数时进入完整问答。
func (s grant_session) collect(opts, prev map[string]any) (map[string]any, bool, error) {
	if opts["allAgents"] == true && opts["agents"] != nil {
		return nil, false, errors.New("--all-agents and --agents are mutually exclusive")
	}
	if opts["neverExpires"] == true && opts["expiresAt"] != nil {
		return nil, false, errors.New("--never-expires and --expires-at are mutually exclusive")
	}
	scopes, err := grant_scopes(opts, prev)
	if err != nil {
		return nil, false, err
	}
	name, provided := opts["name"].(string)
	scope := opts["allAgents"] == true || opts["agents"] != nil
	expires := opts["neverExpires"] == true || opts["expiresAt"] != nil
	interactive := !provided || !scope || !expires
	if prev != nil {
		interactive = !provided && !scope && !expires && opts["permissions"] == nil && scopes == nil
	}
	if !provided {
		name, _ = prev["name"].(string)
		if interactive {
			name, err = s.ask("Token 名称", name)
			if err != nil {
				return nil, false, err
			}
		}
	}
	if strings.TrimSpace(name) == "" {
		return nil, false, errors.New("名称不能为空")
	}
	config := map[string]any{"name": name}
	if scopes != nil {
		config["grants"] = scopes
	}
	all, ids, err := s.agents(opts, prev, interactive)
	if err != nil {
		return nil, false, err
	}
	config["all_agents"] = all
	config["agent_ids"] = ids
	raw, given := opts["permissions"].(string)
	if !given && interactive {
		initial := strings.Join(grant_ids(prev["permissions"]), ",")
		if initial == "" {
			initial = "none"
		}
		raw, err = s.ask("City 权限（逗号分隔，none 清空）："+strings.Join(grant_permissions, ","), initial)
		if err != nil {
			return nil, false, err
		}
	}
	if given || interactive {
		values, err := grant_csv(raw)
		if err != nil {
			return nil, false, err
		}
		permissions := []string{}
		for _, p := range grant_permissions {
			if slices.Contains(values, p) {
				permissions = append(permissions, p)
			}
		}
		if len(values) != len(permissions) {
			return nil, false, errors.New("Expected --permissions " + strings.Join(grant_permissions, ",") + " or none")
		}
		config["permissions"] = permissions
	}
	config["expires_at"], err = s.expiry(opts, prev, interactive)
	return config, interactive, err
}
