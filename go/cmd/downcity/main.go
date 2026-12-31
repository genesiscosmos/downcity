// Command downcity 是直连 City 的命令入口。参数错误在连接前返回，写请求不重试。
package main

import (
	"context"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

// 语法同时驱动帮助和校验。大写 ID 是唯一位置参数，! 表示必选项。
var version = "dev"
var agent_version = "dev"
var syntax = map[string]string{
	"status": "", "target list": "", "target add": "ID", "target remove": "ID", "target use": "ID",
	"agent list": "", "workspace list": "", "group list": "", "target capabilities": "", "downtown services": "", "downtown models": "", "imports list": "all", "imports add": "ID name", "imports whoami": "ID", "imports logout": "ID", "imports remove": "ID", "imports restore": "ID", "imports accounts": "ID", "imports rename": "ID NAME", "block list": "",
	"agent create": "!name id description",
	"agent get":    "ID include-instruction", "agent update": "ID name description if-revision", "agent delete": "ID yes if-revision if-incarnation operation-id", "agent inspect-delete": "ID", "agent deletion-result": "ID OP",
	"workspace get": "ID", "workspace register": "ID name ssh initialize-dependencies", "workspace initialize": "ID", "workspace update": "ID name manager-agent-id unset-manager if-revision", "workspace remove": "ID yes if-revision",
	"block definitions": "", "block connections": "", "block install": "ID ref operation-id", "block reload": "ID operation-id", "block update": "ID operation-id", "block uninstall": "ID operation-id", "block operation": "ID", "token list": "", "session get": "ID",
	"session list": "kind query cursor limit archived", "session history": "ID limit before-sequence archived",
	"session watch": "ID", "session create": "workspace", "session archive": "ID", "session restore": "ID !archived-at",
	"session fork": "ID !message-id title", "session stop": "ID !turn-id", "session retry": "ID !message-id !error-part-id",
	"session send": "ID !message file request-id", "session receipt": "ID !request-id", "session read-file": "ID !message-id !part-id !output",
}

func usage(command string) { fmt.Print(help_text(command)) }
func help_text(command string) string {
	var out strings.Builder
	fmt.Fprintln(&out, "downcity <command> [--json]")
	if command == "" {
		fmt.Fprintln(&out, localize("本机或远程 City。启动本机 City 和离线访问需要 Node.js。", "Local City or DOWNCITY_URL. Starting a local City and offline access require Node.js."))
		fmt.Fprintln(&out, "  --lang zh|en    -q, --quiet    --verbose    -v, --version")
	}
	names := []string{}
	for k := range syntax {
		if command == "" || k == command || strings.HasPrefix(k, command+" ") {
			names = append(names, k)
		}
	}
	for k := range operations {
		if command == "" || k == command || strings.HasPrefix(k, command+" ") {
			names = append(names, k)
		}
	}
	sort.Strings(names)
	for _, name := range names {
		if _, ok := operations[name]; ok {
			fmt.Fprintln(&out, " ", operation_usage(name))
			continue
		}
		line := name
		for _, key := range fields(name) {
			if key == "NAME" {
				line += " <name>"
				continue
			}
			if key == "OP" {
				line += " <operation_id>"
				continue
			}
			if key == "ID" {
				if strings.HasPrefix(name, "target ") {
					line += " <name>"
				} else {
					line += " <" + argument(name) + ">"
				}
				continue
			}
			option := "--" + strings.TrimPrefix(key, "!")
			if !flag_option(key) {
				option += " <value>"
			}
			if key[0] != '!' {
				option = "[" + option + "]"
			}
			line += " " + option
		}
		if spec, ok := owner_specs[name]; ok {
			for _, field := range strings.Fields(spec + " root timeout") {
				key := strings.TrimLeft(field, "+!")
				if strings.HasPrefix(key, "<") || slices.Contains(fields(name), key) || slices.Contains(fields(name), "!"+key) {
					continue
				}
				line += " [--" + key
				if field[0] != '+' {
					line += " <value>"
				}
				line += "]"
			}
		}
		fmt.Fprintln(&out, " ", line)
	}
	return out.String()
}
func fields(name string) []string {
	spec := syntax[name]
	if strings.HasPrefix(name, "session ") {
		spec += " !agent"
		if name == "session list" || name == "session history" {
			spec += " type"
		} else {
			spec += " !type"
		}
	}
	return strings.Fields(spec)
}

// options 保存通过对应命令白名单的参数，文件名允许重复选项。
type options struct {
	// name 是固定的两级命令名。
	name string
	// id 是需要精确寻址的会话 ID。
	id string
	// values 保存各个单值参数；输出文件路径仅供本地写入。
	values map[string]string
	// files 是发送时用户明确提供的本机文件。
	files []string
	// envelope 控制是否输出带状态的 JSON 信封。
	envelope bool
}

func parse(args []string) (options, error) {
	o := options{values: map[string]string{}}
	if len(args) > 0 && args[0] == "status" {
		args = append([]string{"status", ""}, args[1:]...)
	}
	if len(args) < 2 {
		return o, errors.New("expected a command; see --help")
	}
	o.name = strings.TrimSpace(strings.Join(args[:2], " "))
	if _, ok := syntax[o.name]; !ok {
		return o, errors.New("unknown command; see --help")
	}
	allowed := map[string]bool{}
	for _, k := range fields(o.name) {
		allowed[strings.TrimPrefix(k, "!")] = true
	}
	for i := 2; i < len(args); i++ {
		arg := args[i]
		if arg == "--json" {
			o.envelope = true
			continue
		}
		if !strings.HasPrefix(arg, "-") && allowed["ID"] && o.id == "" {
			o.id = arg
			continue
		}
		if allowed["NAME"] && !strings.HasPrefix(arg, "-") && o.values["name"] == "" {
			o.values["name"] = arg
			continue
		}
		if allowed["OP"] && !strings.HasPrefix(arg, "-") && o.values["operation-id"] == "" {
			o.values["operation-id"] = arg
			continue
		}
		k, v, assigned := strings.Cut(strings.TrimPrefix(arg, "--"), "=")
		if !strings.HasPrefix(arg, "--") || k == "ID" || k == "OP" || k == "NAME" || !allowed[k] {
			return o, errors.New("unexpected argument; see --help")
		}
		if _, ok := o.values[k]; ok {
			return o, fmt.Errorf("duplicate --%s", k)
		}
		if flag_option(k) {
			if assigned {
				return o, fmt.Errorf("--%s takes no value", k)
			}
			o.values[k] = "true"
			continue
		}
		if !assigned {
			i++
			if i >= len(args) || strings.HasPrefix(args[i], "--") {
				return o, fmt.Errorf("missing value for --%s", k)
			}
			v = args[i]
		}
		if strings.TrimSpace(v) == "" {
			return o, fmt.Errorf("empty --%s", k)
		}
		if k == "file" {
			o.files = append(o.files, v)
			continue
		}
		o.values[k] = v
	}
	if allowed["NAME"] && o.values["name"] == "" {
		return o, errors.New("name required")
	}
	if allowed["OP"] && o.values["operation-id"] == "" {
		return o, errors.New("missing operation id")
	}
	if allowed["ID"] && strings.TrimSpace(o.id) == "" {
		return o, errors.New("missing command argument")
	}
	for _, k := range fields(o.name) {
		if k[0] == '!' && o.values[k[1:]] == "" {
			return o, fmt.Errorf("--%s required", k[1:])
		}
	}
	if allowed["type"] {
		switch o.values["type"] {
		case "":
			o.values["type"] = "chat"
		case "chat", "work":
		default:
			return o, errors.New("--type must be chat or work")
		}
	}
	for _, k := range []string{"limit", "before-sequence", "archived-at"} {
		if s := o.values[k]; s != "" {
			n, e := strconv.ParseUint(s, 10, 53)
			if e != nil || (k != "archived-at" && n == 0) || (k == "limit" && n > 200) {
				return o, fmt.Errorf("invalid --%s", k)
			}
		}
	}
	return o, nil
}
func main() {
	args, parse_err := global_args(os.Args[1:])
	if parse_err != nil {
		fmt.Fprintln(os.Stderr, parse_err)
		os.Exit(2)
	}
	for _, arg := range args {
		if strings.Contains(arg, "citycode:") {
			fmt.Fprintln(os.Stderr, "supply City codes only via stdin")
			os.Exit(2)
		}
	}
	// 独立 Server 入口由 npm 启动器指定；city downtown 只访问绑定的实例。
	if len(args) > 0 && args[0] == "__downtown_server" {
		os.Exit(downtown(args[1:]))
	}
	if len(args) == 2 && args[0] == "agent" && (args[1] == "-v" || args[1] == "--version") {
		fmt.Printf("downcity %s (agent %s)\n", version, agent_version)
		return
	}
	if len(args) == 1 && (args[0] == "--version" || args[0] == "-v") {
		fmt.Println(version)
		return
	}
	if (len(args) == 0 || len(args) == 1 && args[0] == "--json") && os.Getenv("DOWNCITY_URL") == "" && os.Getenv("DOWNCITY_TOKEN") == "" {
		if code := check_layout(len(args) > 0); code != 0 {
			os.Exit(code)
		}
	}
	if len(args) == 0 {
		if term_input() {
			os.Exit(menu())
		}
		usage("")
		return
	}
	if len(args) == 1 && (args[0] == "-h" || args[0] == "--help") {
		usage("")
		return
	}
	if args[0] == "start" {
		args[0] = "on"
	}
	if args[0] == "stop" {
		args[0] = "off"
	}
	for i, arg := range args {
		if (arg == "--help" || arg == "-h") && i <= 2 {
			usage(strings.Join(args[:i], " "))
			return
		}
	}
	url := os.Getenv("DOWNCITY_URL")
	token := os.Getenv("DOWNCITY_TOKEN")
	direct := url != "" || token != ""
	root, err := data_root("")
	path := filepath.Join(root, "cli-targets.json")
	var t targets
	if !direct && err == nil {
		t, err = read_targets(path)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	is_target := len(args) > 1 && args[0] == "target" && slices.Contains([]string{"add", "use", "remove", "list"}, args[1])
	name := strings.Join(args[:min(len(args), 2)], " ")
	if args[0] == "status" {
		name = "status"
	}
	_, native := syntax[name]
	local := !direct && t.Current == "local" && !is_target
	if _, ok := operations[args[0]]; ok {
		name = args[0]
	}
	if _, ok := operations[name]; ok {
		if !local {
			fmt.Fprintln(os.Stderr, "operation requires a local City target")
			os.Exit(2)
		}
		os.Exit(operation(name, args))
	}
	// 本机目录在在线、离线与带筛选参数时必须使用同一管理投影。
	if local && slices.Contains([]string{"status", "agent list", "workspace list"}, name) {
		os.Exit(owner_operation(name, args))
	}
	if local && !native && len(args) == 1 && term_input() {
		switch name {
		case "agent":
			os.Exit(agent_menu())
		case "env":
			os.Exit(environment(name, nil, map[string]any{}))
		case "token":
			os.Exit(grant_operation(name, nil, map[string]any{}))
		}
	}
	if len(args) == 1 && !native && slices.Contains([]string{"agent", "workspace", "block", "session", "imports", "downtown", "target", "env", "token", "remote", "group"}, name) {
		usage(name)
		return
	}
	o, err := parse(args)
	o.envelope = slices.Contains(args, "--json")
	code := 2
	var data any
	if err != nil && local && (has_management_options(args) || strings.HasPrefix(name, "session ") && owner_specs[name] != "") {
		os.Exit(owner_operation(name, args))
	}
	if local && err == nil && (name == "agent delete" || name == "workspace remove") && o.values["yes"] != "true" {
		os.Exit(owner_operation(name, args))
	}
	if err == nil && is_target {
		if direct {
			err = errors.New("unset DOWNCITY_URL and DOWNCITY_TOKEN before managing targets")
		} else {
			data, err = target_command(path, t, o)
		}
	} else if err == nil {
		var c *city.Client
		switch {
		case direct:
			c, err = city.New(url, token)
		case local:
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			c, err = city.Local(ctx, root)
			cancel()
			if errors.Is(err, city.ErrNoHost) || errors.Is(err, city.ErrPlatform) {
				os.Exit(owner_operation(name, args))
			}
		default:
			c, _, err = connect_target(t.Targets[t.Current])
		}
		if err == nil {
			code = 1
			data, err = run(c, o)
			c.Close()
		}
	}
	var managed_error *city.ManagementError
	if errors.As(err, &managed_error) && managed_error.ExitCode >= 1 && managed_error.ExitCode <= 8 {
		code = managed_error.ExitCode
	}
	if !o.envelope && err == nil && verbosity == "quiet" && slices.Contains([]string{"status", "agent list", "workspace list"}, name) {
		return
	}
	if o.envelope {
		var failure any
		if err != nil {
			failure = map[string]string{"message": err.Error()}
			if managed_error != nil {
				failure = map[string]any{"code": managed_error.Code, "message": err.Error(), "retryable": managed_error.Retryable}
			} else if code == 2 {
				failure = map[string]string{"code": "usage_error", "message": err.Error()}
			}
			data = nil
		}
		data = map[string]any{"schema_version": 1, "success": err == nil, "command": strings.ReplaceAll(o.name, " ", "."), "data": data, "error": failure}
	}
	if err == nil && o.name == "session watch" {
		return
	}
	if err == nil || o.envelope {
		if e := json.NewEncoder(os.Stdout).Encode(data); e != nil {
			fmt.Fprintln(os.Stderr, e)
			os.Exit(1)
		}
	} else {
		fmt.Fprintln(os.Stderr, err)
	}
	if err != nil {
		os.Exit(code)
	}
}
func run(c *city.Client, o options) (any, error) {
	parent, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if o.name == "session watch" {
		encoder := json.NewEncoder(os.Stdout)
		err := c.WatchSession(parent, city.SessionRef{Agent: o.values["agent"], ID: o.id, Type: o.values["type"]}, func(frame json.RawMessage) error { return encoder.Encode(frame) })
		if parent.Err() != nil {
			return nil, nil
		}
		return nil, err
	}
	if strings.HasPrefix(o.name, "imports ") || o.name == "downtown models" || (o.name == "downtown services" && c.IsLocal()) {
		return town(parent, c, o)
	}
	if method, ok := management_method(o.name); ok {
		return manage_resource(parent, c, method, o)
	}
	ctx, cancel := context.WithTimeout(parent, 30*time.Second)
	defer cancel()
	switch o.name {
	case "status":
		return c.Status()
	case "agent list":
		return c.Agents(ctx)
	case "workspace list":
		return c.Workspaces(ctx)
	case "agent create":
		id := o.values["id"]
		if id == "" {
			id = new_id()
		}
		return c.CreateAgent(ctx, id, o.values["name"], o.values["description"])
	}
	if strings.HasPrefix(o.name, "session ") {
		return session(ctx, c, o)
	}
	return c.Catalog(ctx, o.name)
}
