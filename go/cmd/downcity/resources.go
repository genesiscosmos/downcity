// 本机管理参数只映射到明确注册的资源方法；确认和操作编号在提交前确定。
package main

import (
	"context"
	"downcity.local/go/city"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func flag_option(k string) bool {
	switch k {
	case "all", "archived", "yes", "include-instruction", "initialize-dependencies", "unset-manager":
		return true
	}
	return false
}
func argument(name string) string {
	switch name {
	case "workspace register":
		return "path"
	case "block install":
		return "source"
	case "block operation":
		return "operation_id"
	}
	if strings.HasPrefix(name, "imports ") {
		return "url"
	}
	group, _, _ := strings.Cut(name, " ")
	return group + "_id"
}
func management_method(name string) (string, bool) {
	switch name {
	case "agent inspect-delete":
		return "agent.deletion.inspect", true
	case "agent deletion-result":
		return "agent.deletion.result", true
	case "token list":
		return "config.token.list", true
	case "block install":
		return "block.add", true
	case "block uninstall":
		return "block.remove", true
	case "agent get", "agent update", "agent delete", "workspace register", "workspace initialize", "workspace get", "workspace update", "workspace remove", "block definitions", "block connections", "block update", "block reload", "block operation":
		return strings.ReplaceAll(name, " ", "."), true
	}
	return "", false
}
func manage_resource(parent context.Context, c *city.Client, method string, o options) (any, error) {
	input := map[string]any{}
	for k, v := range o.values {
		key := strings.ReplaceAll(k, "-", "_")
		if flag_option(k) {
			input[key] = true
		} else {
			input[key] = v
		}
	}
	timeout := 30 * time.Second
	if o.id != "" {
		input["id"] = o.id
	}
	if method == "agent.delete" || method == "workspace.remove" {
		if input["yes"] != true {
			return nil, errors.New("deletion requires explicit --yes")
		}
		delete(input, "yes")
	}
	switch method {
	case "workspace.register":
		delete(input, "id")
		if ssh := o.values["ssh"]; ssh != "" {
			delete(input, "ssh")
			input["source"] = map[string]string{"kind": "ssh", "host": ssh}
			input["path"] = o.id
		} else {
			if input["initialize_dependencies"] == true {
				return nil, errors.New("--initialize-dependencies requires --ssh")
			}
			path, err := filepath.Abs(o.id)
			if err != nil {
				return nil, err
			}
			input["path"] = path
		}
		timeout = 6 * time.Minute
	case "workspace.initialize":
		timeout = 6 * time.Minute
	case "workspace.update":
		if input["unset_manager"] == true {
			if input["manager_agent_id"] != nil {
				return nil, errors.New("conflicting manager options")
			}
			delete(input, "unset_manager")
			input["manager_agent_id"] = nil
		}
	case "block.operation":
		delete(input, "id")
		input["operation_id"] = o.id
	case "block.add", "block.update", "block.reload", "block.remove":
		delete(input, "id")
		if method == "block.add" {
			cwd, err := os.Getwd()
			if err != nil {
				return nil, err
			}
			input["source"] = o.id
			input["cwd"] = cwd
		} else {
			input["block_id"] = o.id
		}
		timeout = 6 * time.Minute
	}
	switch method {
	case "agent.delete", "block.add", "block.update", "block.reload", "block.remove":
		if input["operation_id"] == nil {
			input["operation_id"] = new_id()
		}
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	result, err := c.Manage(ctx, method, input)
	if err != nil && input["operation_id"] != nil {
		return nil, fmt.Errorf("%w (operation_id: %s)", err, input["operation_id"])
	}
	return result, err
}
