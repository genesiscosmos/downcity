// 资源命令的文件输入、授权确认、回执与输出。宿主只接收已解析的业务参数。
package main

import (
	"bufio"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

func resource_parameters(method string, opts map[string]any) (map[string]any, int64, error) {
	input := map[string]any{}
	var timeout int64
	for key, value := range opts {
		switch key {
		case "json", "root", "yes", "messageFile", "instructionFile", "details":
			continue
		case "timeout":
			seconds, err := strconv.ParseFloat(fmt.Sprint(value), 64)
			if err != nil || math.IsNaN(seconds) || seconds < 0.001 || seconds > 2147483 {
				return nil, 0, errors.New("invalid timeout in seconds")
			}
			timeout = int64(seconds * 1000)
		default:
			var name strings.Builder
			for _, ch := range key {
				if unicode.IsUpper(ch) {
					name.WriteByte('_')
				}
				name.WriteRune(unicode.ToLower(ch))
			}
			input[name.String()] = value
		}
	}
	if file, ok := opts["instructionFile"].(string); ok {
		data, err := os.ReadFile(file)
		if err != nil || !utf8.Valid(data) {
			return nil, 0, errors.New("cannot read UTF-8 instruction file")
		}
		input["instruction"] = string(data)
	}
	if method == "session.send" {
		message, err := chat_message(opts)
		if err != nil || strings.TrimSpace(message) == "" {
			return nil, 0, errors.New("expected one nonempty message or message file")
		}
		input["message"] = message
		if input["request_id"] == nil {
			input["request_id"] = new_id()
		}
		if timeout > 0 {
			input["wait_timeout_ms"] = timeout
		}
	}
	if method == "agent.delete" && input["operation_id"] == nil {
		input["operation_id"] = new_id()
	}
	if (method == "agent.delete" || method == "workspace.remove") && opts["yes"] != true {
		if opts["json"] == true || !term_input() || !extension_terminal(os.Stdout) {
			return nil, 0, errors.New("non-interactive removal requires --yes")
		}
		prompt := localize("移除工作区登记，保留项目文件和历史", "Remove Workspace registration, keeping files and history")
		if method == "agent.delete" {
			prompt = localize("停止全部会话并永久删除 Agent 及其私有文件，保留 Block 数据", "Stop all sessions and permanently delete Agent and private files, retaining Block data")
		}
		fmt.Fprintf(os.Stderr, "%s %q? [y/N] ", prompt, input["id"])
		answer, err := bufio.NewReader(os.Stdin).ReadString('\n')
		if err != nil || !strings.EqualFold(strings.TrimSpace(answer), "y") {
			return nil, 0, &city.ManagementError{Code: "cancelled", ExitCode: 130}
		}
	}
	return input, timeout, nil
}
func resource_command(method string, opts map[string]any) int {
	root, _ := opts["root"].(string)
	input, timeout, err := resource_parameters(method, opts)
	var result resource_reply
	code := 2
	category := "usage_error"
	retry := false
	if err == nil {
		code = 1
		category = "transport_error"
		switch method {
		case "agent.list", "workspace.list", "status":
			result, err = directory_resource(root, method, input, timeout)
		default:
			result, err = call_resource(root, method, input, timeout)
		}
	}
	var failure any
	if err != nil {
		var problem *city.ManagementError
		if errors.As(err, &problem) {
			category = problem.Code
			retry = problem.Retryable
			if problem.ExitCode > 0 && problem.ExitCode <= 130 {
				code = problem.ExitCode
			}
		}
		details := map[string]any{}
		for _, key := range []string{"operation_id", "request_id"} {
			if value := input[key]; value != nil {
				details[key] = value
			}
		}
		failure = map[string]any{"code": category, "message": err.Error(), "retryable": retry, "details": details}
		if opts["json"] != true {
			fmt.Fprint(os.Stderr, err)
			for key, value := range details {
				fmt.Fprintf(os.Stderr, " (%s: %q)", key, value)
			}
			fmt.Fprintln(os.Stderr)
			return code
		}
	} else {
		code = 0
	}
	if opts["json"] == true {
		json.NewEncoder(os.Stdout).Encode(map[string]any{"schema_version": 1, "command": method, "success": err == nil, "data": result.Data, "meta": result.Meta, "error": failure})
		return code
	}
	if verbosity == "quiet" && (method == "status" || method == "agent.list" || method == "workspace.list") {
		return 0
	}
	if opts["details"] != true && summary(method, result.Data, input) {
		return 0
	}
	out, _ := json.MarshalIndent(result.Data, "", "  ")
	fmt.Println(string(out))
	return 0
}
