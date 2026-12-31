// 目录只投影公开字段，不包含 Agent 指令、内部状态或宿主路径。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
)

// Agent 是授权范围内的公开身份。
type Agent = DirectoryListAgentsResultItem

// Agents 返回当前调用者可见的 Agent 列表。
func (c *Client) Agents(ctx context.Context) ([]Agent, error) {
	items, err := c.DirectoryListAgents(ctx)
	if err == nil && items == nil {
		return nil, errors.New("City directory unavailable")
	}
	for _, item := range items {
		if item.ID == "" {
			return nil, errors.New("invalid agent identity")
		}
	}
	return items, err
}

// Workspace 仅表示远端公开目录，不公开主机路径。
type Workspace = DirectoryListWorkspacesResultItem

// Workspaces 返回可见工作区。未提供目录的 City 与空目录有不同含义。
func (c *Client) Workspaces(ctx context.Context) ([]Workspace, error) {
	items, err := c.DirectoryListWorkspaces(ctx)
	if err == nil && items == nil {
		return nil, errors.New("City directory unavailable")
	}
	for _, item := range items {
		if item.ID == "" {
			return nil, errors.New("invalid workspace identity")
		}
	}
	return items, err
}

// Catalog 只公开 SDK 的目录白名单，不接受动态的宿主方法名。
func (c *Client) Catalog(ctx context.Context, name string) (json.RawMessage, error) {
	switch name {
	case "group list":
		return rpc_json(c.DirectoryListGroups(ctx))
	case "downtown services":
		return rpc_json(c.DirectoryListServices(ctx))
	case "block list":
		items, err := c.DirectoryListBlocks(ctx)
		if err == nil && items == nil {
			return nil, errors.New("City directory unavailable")
		}
		return rpc_json(items, err)
	case "target capabilities":
		value, err := rpc_json(c.DirectoryCapabilities(ctx))
		if err != nil {
			return nil, err
		}
		return capability_snapshot(value, c.IsLocal())
	default:
		return nil, errors.New("unsupported catalog")
	}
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
	return rpc_json(c.DirectoryCreateAgent(ctx, id, name, description))
}
