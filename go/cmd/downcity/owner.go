// 需要本机协调或离线租约的资源参数。只在请求发出前选择此路径。
package main

import (
	"fmt"
	"os"

	"strings"
)

var owner_specs = map[string]string{
	"status": "", "group list": "+details", "agent list": "+details query +loaded +unloaded", "agent create": "id !name description +details role model approval-mode definition-id instruction-file",
	"agent get": "<id> +include-instruction", "agent update": "<id> name role description model approval-mode +unset-model instruction-file if-revision", "agent delete": "<id> if-revision if-incarnation operation-id +yes", "agent inspect-delete": "<id>", "agent deletion-result": "<id> <operation_id>",
	"workspace list": "+details query +include-internal", "workspace register": "<path> name ssh +initialize-dependencies", "workspace initialize": "<id>", "workspace get": "<id>", "workspace update": "<id> name manager-agent-id +unset-manager if-revision", "workspace remove": "<id> +yes if-revision",
	"session get": "<id> agent type +archived", "session list": "agent type +archived limit kind query cursor +details workspace", "session history": "<id> agent type +archived limit before-sequence +details +include-internal", "session create": "agent type workspace +details kind workspace-path", "session archive": "<id> agent type +details operation-id root-session-id", "session stop": "<id> agent type turn-id +details", "session send": "<id> agent type message request-id message-file +wait +no-wait workspace workspace-path", "session receipt": "<id> agent type !request-id",
}

func owner_operation(name string, args []string) int {
	spec, ok := owner_specs[name]
	if !ok {
		return catalog_owner(name, args)
	}
	pos, opts, err := parse_operation(name, args[len(strings.Fields(name)):], spec+" root +json timeout")
	if err != nil {
		return usage_failure(name, args, err)
	}
	if len(pos) > 0 {
		switch {
		case name == "workspace register":
			opts["path"] = pos[0]
			if host, ok := opts["ssh"]; ok {
				opts["source"] = map[string]any{"kind": "ssh", "host": host}
				delete(opts, "ssh")
			}
		case strings.HasPrefix(name, "session "):
			opts["session_id"] = pos[0]
		default:
			opts["id"] = pos[0]
		}
	}
	if len(pos) == 2 {
		opts["operation_id"] = pos[1]
	}
	if name == "session send" {
		opts["no_wait"] = opts["wait"] == false
		delete(opts, "wait")
	}
	if name == "session list" || name == "session create" {
		if opts["kind"] == nil {
			opts["kind"] = "work"
		}
	}
	method := strings.ReplaceAll(name, " ", ".")
	if m, ok := management_method(name); ok {
		method = m
	}
	return resource_command(method, opts)
}

// 本机管理参数在任何业务调用之前判定，避免在写操作失败后切换实现。
func has_management_options(args []string) bool {
	for _, arg := range args {
		key, _, _ := strings.Cut(arg, "=")
		switch key {
		case "--timeout", "--unset-model", "--root", "--details", "--timeout-ms", "--query", "--loaded", "--unloaded", "--include-internal", "--model", "--role", "--approval-mode", "--definition-id", "--instruction-file", "--workspace-path", "--workspace", "--message-file", "--wait", "--no-wait", "--operation-id", "--root-session-id", "--kind", "--lang", "--quiet", "-q", "--verbose":
			return true
		}
	}
	return false
}

// 离线目录复用宿主的租约实现。未声明的操作必须显式失败。
func catalog_owner(name string, args []string) int {
	specs := map[string]string{"imports add": "<url> name", "imports list": "+all", "imports rename": "<url> <name>", "downtown models": "", "downtown services": "+details", "imports remove": "<url>", "imports restore": "<url>", "imports whoami": "<url>", "imports logout": "<url>", "imports accounts": "<url>", "block list": "+details", "block install": "<source> ref operation-id", "block operation": "<operation_id>", "block update": "<id> operation-id", "block reload": "<id> operation-id", "block uninstall": "<id> operation-id", "token list": ""}
	spec, ok := specs[name]
	if !ok {
		fmt.Fprintln(os.Stderr, "unsupported command or running City required")
		return 2
	}
	pos, opts, err := parse_operation(name, args[2:], spec+" root +json")
	if err != nil {
		fmt.Fprintln(os.Stderr, "invalid management arguments")
		return 2
	}
	delete(opts, "details")
	if name == "token list" {
		return grant_operation(name, pos, opts)
	}
	return catalog_command(name, pos, opts)
}
