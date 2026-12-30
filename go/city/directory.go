// 目录只投影公开字段，不包含 Agent 指令、内部状态或宿主路径。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
)

// Agent 是授权范围内的公开身份。
type Agent struct {
	// ID 是 City 内的稳定标识。
	ID string `json:"id"`
	// Name 是展示名称。
	Name string `json:"name"`
	// Role 是可选的角色标签。
	Role []string `json:"role,omitempty"`
	// Description 是面向用户的公开说明。
	Description string `json:"description"`
}

// Agents 返回当前调用者可见的 Agent 列表。
func (c *Client) Agents(ctx context.Context) ([]Agent, error) {
	items, err := list[Agent](ctx, c, "list_agents")
	for _, item := range items {
		if item.ID == "" {
			return nil, errors.New("invalid agent identity")
		}
	}
	return items, err
}

// Workspace 仅表示远端公开目录，不公开主机路径。
type Workspace struct {
	// ID 是工作区在当前 City 内的唯一标识。
	ID string `json:"id"`
	// Name 为可选展示名，缺失时由调用方展示 ID。
	Name string `json:"name,omitempty"`
}

// Workspaces 返回可见工作区。未提供目录的 City 与空目录有不同含义。
func (c *Client) Workspaces(ctx context.Context) ([]Workspace, error) {
	items, err := list[Workspace](ctx, c, "list_workspaces")
	for _, item := range items {
		if item.ID == "" {
			return nil, errors.New("invalid workspace identity")
		}
	}
	return items, err
}

// Catalog 只公开 SDK 的目录白名单，不接受动态的宿主方法名。
func (c *Client) Catalog(ctx context.Context, name string) (json.RawMessage, error) {
	method := map[string]string{"group list": "list_groups", "downtown services": "list_services", "block list": "list_blocks", "target capabilities": "capabilities"}[name]
	if method == "" {
		return nil, errors.New("unsupported catalog")
	}
	value, err := c.call(ctx, "directory", "city", method, map[string]any{})
	if err == nil && string(value) == "null" {
		return nil, errors.New("City directory unavailable")
	}
	if err == nil && method == "capabilities" {
		return capability_snapshot(value, c.IsLocal())
	}
	return value, err
}

// 与 CityAPI 一致：管理权来自连接，目录能力取已安装方法与当前授权的交集。
func capability_snapshot(value json.RawMessage, local bool) (json.RawMessage, error) {
	var grants map[string]json.RawMessage
	if err := json.Unmarshal(value, &grants); err != nil || grants == nil {
		return nil, errors.New("invalid City capabilities")
	}
	var available, permissions, sessions []string
	if json.Unmarshal(grants["permissions"], &permissions) != nil ||
		(grants["available_methods"] != nil && json.Unmarshal(grants["available_methods"], &available) != nil) ||
		(grants["session_methods"] != nil && json.Unmarshal(grants["session_methods"], &sessions) != nil) {
		return nil, errors.New("invalid City method catalog")
	}
	enabled := []string{}
	for _, method := range directory_permissions {
		if slices.Contains(available, method) && slices.Contains(permissions, method) {
			enabled = append(enabled, method)
		}
	}
	result := map[string]any{"management": local, "enabled_methods": enabled, "session_methods": append([]string{}, sessions...), "grants": grants}
	if available != nil {
		result["available_methods"] = available
	}
	for key, raw := range grants {
		switch key {
		case "permissions", "workspaces", "records", "records_write", "files", "actions":
			result[key] = raw
		default:
			delete(grants, key)
		}
	}
	return json.Marshal(result)
}

// CreateAgent 只允许提交公开身份字段。
func (c *Client) CreateAgent(ctx context.Context, id, name, description string) (json.RawMessage, error) {
	return c.call(ctx, "directory", "city", "create_agent", map[string]any{"id": id, "name": name, "description": description})
}
