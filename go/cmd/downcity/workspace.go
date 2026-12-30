// 工作区选择与业务调用分离。显式 ID 优先；本地路径只能匹配本机记录，绝不把 SSH 目录当作当前目录。
package main

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
)

// workspace_page 是管理目录中选择目标所需的最小投影。
type workspace_page struct {
	// Items 包含注册状态和来源，显示前过滤无效或已移除记录。
	Items []struct {
		// ID 是传给运行时复核的稳定标识。
		ID string `json:"workspace_id"`
		// Name 仅用于选择，不作为匹配依据。
		Name string `json:"name"`
		// Path 为本机绝对路径或远程主机上的工作区路径。
		Path string `json:"workspace_path"`
		// Registered 排除已移除和内部目录。
		Registered bool `json:"registered"`
		// Source 标明路径所属主机，缺省为本机。
		Source struct {
			// Kind 为 ssh 时只能按 ID 或用户明确选择解析。
			Kind string `json:"kind"`
		} `json:"source"`
	} `json:"items"`
}

func (page workspace_page) local_id(path string) (string, error) {
	id := ""
	for _, w := range page.Items {
		if !w.Registered || w.ID == "" || w.Source.Kind == "ssh" || w.Path != path {
			continue
		}
		if id != "" && w.ID != id {
			return "", errors.New("ambiguous workspace path; use a workspace ID")
		}
		id = w.ID
	}
	return id, nil
}

func block_workspace(target string, interactive bool) (string, error) {
	reply, err := directory_resource("", "workspace.list", map[string]any{}, 0)
	if err != nil {
		return "", err
	}
	var page workspace_page
	if err = json.Unmarshal(reply.Data, &page); err != nil {
		return "", err
	}
	target = strings.TrimSpace(target)
	var ids, names []string
	for _, w := range page.Items {
		if !w.Registered || w.ID == "" || w.Path == "" {
			continue
		}
		if w.ID == target {
			return w.ID, nil
		}
		ids = append(ids, w.ID)
		names = append(names, line_text(w.Name+" · "+w.ID+" · "+w.Path))
	}
	path, err := filepath.Abs(target)
	if err != nil {
		return "", err
	}
	if id, err := page.local_id(path); err != nil || id != "" {
		return id, err
	}
	if target != "" {
		return "", errors.New("workspace not registered")
	}
	if !interactive || len(ids) == 0 {
		return "", errors.New("run in a registered workspace or pass --workspace")
	}
	i := env_choose("Workspace", names)
	if i < 0 || i >= len(ids) {
		return "", err_interrupted
	}
	return ids[i], nil
}
