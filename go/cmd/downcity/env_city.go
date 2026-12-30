// 本机 City 的 Env 资源访问。沿用宿主 SDK 的校验、租约、原子替换和广播；
// 响应失败时不切换传输或重发。子进程的参数与错误输出均不携带配置值。
package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func (t env_target) resource(method string, input map[string]string, out any) error {
	switch method {
	case "agent.get", "agent.list", "workspace.list", "config.env.set", "config.env.delete":
	default:
		return errors.New("Unsupported Env resource")
	}
	return local_resource(t.root, method, input, out)
}

// 只接受已登记的本机 Workspace，绝不将 SSH 路径当成本机文件。
func (t *env_target) resolve_agent(agent string) error {
	if err := t.resource("agent.get", map[string]string{"id": agent}, nil); err != nil {
		return err
	}
	var list struct {
		// City 返回的工作区目录。
		Items []struct {
			// 工作区稳定 ID。
			ID string `json:"workspace_id"`
			// 本机工作区绝对路径。
			Path string `json:"workspace_path"`
			// 是否仍在注册表中。
			Registered bool
			// 工作区来源，排除远程地址。
			Source struct {
				// local 或 ssh。
				Kind string
			}
		}
	}
	if err := t.resource("workspace.list", map[string]string{}, &list); err != nil {
		return err
	}
	cwd, err := os.Getwd()
	if err != nil {
		return err
	}
	if real, e := filepath.EvalSymlinks(cwd); e == nil {
		cwd = real
	}
	var ids, paths []string
	selected := -1
	for _, item := range list.Items {
		if !item.Registered || item.Source.Kind == "ssh" || item.ID == "" || !filepath.IsAbs(item.Path) {
			continue
		}
		if item.Path == cwd {
			selected = len(ids)
		}
		ids = append(ids, item.ID)
		paths = append(paths, item.Path)
	}
	if selected < 0 && term_input() && len(paths) > 1 {
		selected = env_choose("Workspace", paths)
	}
	if selected < 0 {
		return errors.New("Workspace is required: run from a registered local Workspace")
	}
	t.agent = agent
	t.workspace = ids[selected]
	t.path = filepath.Join(paths[selected], ".env")
	return nil
}

func (t env_target) update(name string, pos []string, as_json bool) error {
	if len(pos) == 0 || name == "env set" && len(pos) != 2 {
		return errors.New("Missing Env arguments")
	}
	key := strings.ToUpper(strings.TrimSpace(pos[0]))
	if !env_key.MatchString(key) {
		return errors.New("Invalid env key")
	}
	input := map[string]string{"key": key}
	if t.agent != "" {
		if t.workspace == "" {
			return errors.New("Env Workspace is no longer registered")
		}
		input["workspace_id"] = t.workspace
	}
	method := "config.env.delete"
	if name == "env set" {
		method = "config.env.set"
		input["value"] = pos[1]
	}
	var result struct {
		// 是否修改了文件，指针用于拒绝缺失字段。
		Changed *bool
		// City 刷新结果；不包含写入值。
		Broadcast struct {
			// 刷新成功的 Agent。
			Updated []string `json:"updated_agent_ids"`
			// 刷新失败的 Agent 和错误信息。
			Failed []struct {
				// Agent 稳定标识。
				ID string `json:"agent_id"`
				// City 返回的同步错误。
				Error string `json:"error"`
			} `json:"failed_agents"`
		}
	}
	if err := t.resource(method, input, &result); err != nil {
		return err
	}
	b := result.Broadcast
	if result.Changed == nil || b.Updated == nil || b.Failed == nil {
		return errors.New("Invalid Env update response")
	}
	if as_json {
		return t.report("env update", len(b.Failed) == 0, map[string]any{"key": key, "changed": *result.Changed, "broadcast": b})
	}
	title := "Env unchanged"
	if *result.Changed {
		title = "Env saved"
	}
	fmt.Printf("%s · %s\nFile: %s\nAgents updated: %d\nSync failures: %d\n", title, key, t.path, len(b.Updated), len(b.Failed))
	for _, failure := range b.Failed {
		fmt.Printf("%s: %s\n", failure.ID, failure.Error)
	}
	return nil
}
