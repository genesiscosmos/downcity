// Env 命令和输出。只有本机 copy 可以输出明文，所有修改交给 City。
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const env_scope_error = "Env scope is required: use --global or --agent <agent_id>"

// 固定交互期间的目标，避免修改时再次选择 Workspace。
type env_target struct {
	// 平台数据根，用于连接本机 City。
	root string
	// 选择的 Agent；全局环境为空。
	agent string
	// 已登记的工作区 ID，唯有全局环境允许为空。
	workspace string
	// 展示与读取路径，不作为写入请求参数。
	path string
}

func environment(name string, pos []string, opts map[string]any) int {
	if err := run_env(name, pos, opts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

func run_env(name string, pos []string, opts map[string]any) error {
	root, _ := opts["root"].(string)
	root, err := data_root(root)
	if err != nil {
		return err
	}
	target := env_target{root: root, path: filepath.Join(root, ".env")}
	if name == "env" {
		if !term_input() {
			return errors.New(env_scope_error)
		}
		return target.menu()
	}
	global := opts["global"] == true
	agent, _ := opts["agent"].(string)
	agent = strings.TrimSpace(agent)
	if global && agent != "" {
		return errors.New("Use either --global or --agent, not both")
	}
	if !global && agent == "" {
		return errors.New(env_scope_error)
	}
	if name == "env copy" && (strings.TrimSpace(os.Getenv("DC_AGENT_PATH")) != "" || strings.TrimSpace(os.Getenv("DC_AGENT_ID")) != "") {
		return errors.New("city env copy can only be run from the local CLI, not from an agent shell")
	}
	if !global {
		if err := target.resolve_agent(agent); err != nil {
			return err
		}
	}
	as_json := opts["json"] == true
	switch name {
	case "env set", "env delete":
		return target.update(name, pos, as_json)
	case "env list", "env copy":
		values, err := target.read()
		if err != nil {
			return err
		}
		keys := slices.Sorted(maps.Keys(values))
		if name == "env copy" {
			for _, key := range keys {
				if _, err := fmt.Fprintf(os.Stdout, "%s=%s\n", key, format_env_value(values[key])); err != nil {
					return err
				}
			}
			return nil
		}
		if as_json {
			if keys == nil {
				keys = []string{}
			}
			return target.report("env list", true, map[string]any{"count": len(keys), "keys": keys})
		}
		fmt.Printf("Env · %d configured\n", len(keys))
		if len(keys) == 0 {
			fmt.Println("File:", target.path)
		}
		for _, key := range keys {
			fmt.Printf("%s   Scope: %s\n", key, target.scope())
		}
		return nil
	default:
		return errors.New("Unknown env command")
	}
}

func (t env_target) scope() string {
	if t.agent != "" {
		return "workspace"
	}
	return "global"
}

func (t env_target) report(title string, success bool, data map[string]any) error {
	data["scope"] = t.scope()
	data["file_path"] = t.path
	if t.agent != "" {
		data["agent_id"] = t.agent
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	return encoder.Encode(map[string]any{"success": success, "title": title, "data": data})
}

// 对齐 dotenv 的 export、冒号、跨行引号、行尾注释和重复声明规则。
var env_line = regexp.MustCompile("(?m)^[ \\t]*(?:export[ \\t]+)?([\\w.-]+)(?:[ \\t]*=[ \\t]*|:[ \\t]+)('(?:\\\\'|[^'])*'|\"(?:\\\\\"|[^\"])*\"|`(?:\\\\`|[^`])*`|[^#\\n]*)[ \\t]*(?:#.*)?$")
var env_plain = regexp.MustCompile(`^[a-zA-Z0-9_./:@+\-]*$`)
var env_key = regexp.MustCompile(`^[A-Z_][A-Z0-9_]*$`)
var env_escapes = strings.NewReplacer(`\`, `\\`, "\n", `\n`, "\r", `\r`, "\t", `\t`, `"`, `\"`)

func format_env_value(value string) string {
	if env_plain.MatchString(value) {
		return value
	}
	return `"` + env_escapes.Replace(value) + `"`
}

func (t env_target) read() (map[string]string, error) {
	raw, err := os.ReadFile(t.path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	text := strings.TrimPrefix(string(raw), "\ufeff")
	text = strings.NewReplacer("\r\n", "\n", "\r", "\n").Replace(text)
	values := map[string]string{}
	for _, line := range env_line.FindAllStringSubmatch(text, -1) {
		if line[1] == "__proto__" {
			continue
		}
		v := strings.TrimSpace(line[2])
		if len(v) >= 2 && v[0] == v[len(v)-1] && strings.ContainsRune("'\"`", rune(v[0])) {
			quote := v[0]
			v = v[1 : len(v)-1]
			if quote == '"' {
				v = strings.NewReplacer(`\n`, "\n", `\r`, "\r").Replace(v)
			}
		}
		values[line[1]] = v
	}
	return values, nil
}
