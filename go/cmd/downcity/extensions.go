// 扩展命令的输入、输出和本机路由。仅在握手前确认没有宿主时转给离线 owner；
// 已发送的调用无论是否收到回执都不能重新提交。
package main

import (
	"bytes"
	"context"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

// 远端失败时保留状态码，正文仍是独立的原始字节流。
type extension_http_error int

func (status extension_http_error) Error() string {
	return fmt.Sprintf("Downtown request failed (HTTP %d)", status)
}

func extension_operation(name string, pos []string, opts map[string]any) int {
	json_mode := opts["json"] == true
	switch name {
	case "block inspect", "block action", "block config":
		return extension_block(name, pos, opts)
	case "towns login":
		// Go 终端隐藏输入；SDK 管理登录状态并在提交时核对连接 revision。
		if !extension_terminal(os.Stdin) || !extension_terminal(os.Stdout) {
			return extension_error(json_mode, "Interactive sign in requires a terminal", 0)
		}
		return invoke_owner(name, pos, opts)
	case "towns service", "towns openapi", "towns call":
	default:
		return 2
	}
	if pos == nil {
		pos = []string{}
	}
	root, _ := opts["root"].(string)
	base, err := data_root(root)
	if err != nil {
		return extension_error(json_mode, "Invalid City root", 0)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGPIPE)
	defer stop()
	client, err := city.Local(ctx, base)
	if errors.Is(err, city.ErrNoHost) && ctx.Err() == nil {
		// 离线 owner 必须持有根租约，整个流由一次调用完成，stdin 尚未消费。
		err = nil
	}
	if err == nil {
		err = extension_service(ctx, client, name, pos, opts)
	}
	if ctx.Err() != nil {
		extension_error(json_mode, "Service call cancelled", 0)
		return 130
	}
	if err != nil {
		status, _ := err.(extension_http_error)
		return extension_error(json_mode, err.Error(), int(status))
	}
	return 0
}

func extension_terminal(f *os.File) bool {
	info, err := f.Stat()
	if err != nil || info.Mode()&os.ModeCharDevice == 0 {
		return false
	}
	null, err := os.Stat(os.DevNull)
	return err != nil || !os.SameFile(info, null)
}

func extension_error(as_json bool, message string, status int) int {
	if as_json {
		detail := map[string]any{"message": message}
		if status != 0 {
			detail["status"] = status
		}
		_ = json.NewEncoder(os.Stderr).Encode(map[string]any{"success": false, "error": detail})
	} else {
		fmt.Fprintln(os.Stderr, message)
	}
	return 1
}

// 只把普通配置交给私有操作管道；秘密字段和交互输入由 owner 从 stdin 直接读取。
func extension_block(name string, pos []string, opts map[string]any) int {
	fail := func(message string) int {
		if opts["json"] == true {
			_ = json.NewEncoder(os.Stdout).Encode(map[string]any{"error": map[string]string{"code": "block_failed", "message": message}})
		} else {
			fmt.Fprintln(os.Stderr, message)
		}
		return 1
	}
	switch name {
	case "block action":
		if input, ok := opts["input"].(string); ok && !json.Valid([]byte(input)) {
			return fail("Action input must contain valid JSON")
		}
	case "block config":
		text, provided := opts["set"].(string)
		if path, ok := opts["configurationFile"].(string); ok {
			if provided {
				return fail("Choose --set or --configuration-file")
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return fail("Cannot read configuration file")
			}
			text = string(data)
			provided = true
			delete(opts, "configurationFile")
		}
		if provided {
			var object map[string]json.RawMessage
			if json.Unmarshal([]byte(text), &object) != nil || object == nil {
				return fail("Configuration must be a JSON object")
			}
			opts["set"] = text
		}
		if opts["secretsStdin"] == true {
			if extension_terminal(os.Stdin) {
				return fail("--secrets-stdin requires piped JSON input")
			}
		} else if !provided && opts["operationId"] != nil && (opts["json"] == true || !extension_terminal(os.Stdin)) {
			return fail("--operation-id requires configuration input")
		}
	}
	if name != "block action" {
		return catalog_command(name, pos, opts)
	}
	return block_action(pos, opts)
}

// 保留原始文本，包括空输入和尾部空白。独立限制文件大小和编码后的管理帧。
func extension_input(ctx context.Context, path string) (*string, error) {
	if path == "" {
		return nil, nil
	}
	file := os.Stdin
	if path != "-" {
		var err error
		file, err = os.Open(path)
		if err != nil {
			return nil, errors.New("Cannot open service input")
		}
		defer file.Close()
	}
	stop := context.AfterFunc(ctx, func() { file.Close() })
	defer stop()
	const limit = 8 << 20
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, errors.New("Cannot read service input")
	}
	if len(data) > limit {
		return nil, errors.New("Service input exceeds 8 MiB")
	}
	text := string(data)
	encoded, err := json.Marshal(text)
	if err != nil || len(encoded) > 12<<20 {
		return nil, errors.New("Encoded service input exceeds the management frame limit")
	}
	return &text, nil
}

func extension_service(ctx context.Context, c *city.Client, name string, pos []string, opts map[string]any) (failure error) {
	address, _ := opts["downtown"].(string)
	output, _ := opts["output"].(string)
	lookup, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	var id string
	var err error
	if c != nil {
		id, err = c.TownID(lookup, address)
	}
	if err != nil {
		return errors.New("Use an active registered Downtown URL")
	}
	var raw *string
	var document []byte
	if name == "towns call" {
		input, _ := opts["input"].(string)
		raw, err = extension_input(ctx, input)
		if err != nil {
			return err
		}
	} else {
		service := ""
		if name == "towns service" {
			service = pos[0]
		}
		var data json.RawMessage
		if c != nil {
			data, err = c.TownDocument(lookup, id, service)
		} else {
			root, _ := opts["root"].(string)
			method := "town.openapi"
			input := map[string]any{"address": address}
			if service != "" {
				method = "town.service"
				input["service_id"] = service
			}
			err = local_resource(root, method, input, &data)
		}
		if err != nil {
			return errors.New("Cannot read Town service document")
		}
		if name == "towns service" && opts["json"] != true {
			document, err = extension_detail(data)
			if err != nil {
				return err
			}
		} else {
			var formatted bytes.Buffer
			if json.Indent(&formatted, data, "", "  ") != nil {
				return errors.New("Invalid service document")
			}
			formatted.WriteByte('\n')
			document = formatted.Bytes()
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	out := os.Stdout
	if output != "" {
		out, err = os.OpenFile(output, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
		if err != nil {
			return errors.New("Cannot open service output")
		}
		defer func() {
			if out.Close() != nil && failure == nil {
				failure = errors.New("Cannot close service output")
			}
		}()
	}
	if name != "towns call" {
		_, err = out.Write(document)
		return err
	}
	var status int
	if c == nil {
		root, _ := opts["root"].(string)
		status, err = stream_town(ctx, root, address, pos[0], pos[1], raw, out)
	} else {
		status, err = c.CallTown(ctx, id, pos[0], pos[1], raw, out)
	}
	if err != nil {
		return errors.New("Downtown service call failed")
	}
	if status < 200 || status >= 300 {
		return extension_http_error(status)
	}
	return nil
}

// 人类可读的服务说明保留路由、授权、协议和未文档化标记。
func extension_detail(raw []byte) ([]byte, error) {
	type availability struct {
		// Status 指明当前连接上的可用状态。
		Status string
		// Reason 解释不可用的原因。
		Reason string
	}
	type endpoint struct {
		// Method 为 HTTP 方法。
		Method string
		// Path 为服务内的路径。
		Path string
		// Kind 区分动作和路由。
		Kind string
		// Availability 是该端点独立的可用性。
		Availability availability
		// Auth 是允许的认证方式，空列表表示公开访问。
		Auth []string
		// Body 表示非 GET 的请求体格式。
		Body string
		// Aliases 为可用于调用的别名。
		Aliases []string
		// Documentation 保留完整请求与响应示例。
		Documentation json.RawMessage
		// Request 表示是否提供请求模式。
		Request bool `json:"request_documented"`
		// Response 表示是否提供响应模式。
		Response bool `json:"response_documented"`
	}
	var result struct {
		// Detail 为公开服务详情，不包含连接凭据。
		Detail struct {
			// ID 为调用时使用的服务标识。
			ID string
			// Name 为展示名称。
			Name string
			// Description 为服务简介。
			Description string
			// Availability 为整个服务的可用性。
			Availability availability
			// Requirements 是使用前提。
			Requirements []string
			// Env 仅描述配置要求。
			Env []struct {
				// Key 为变量名称。
				Key string
				// Required 指示是否必填。
				Required bool
				// Description 为配置说明。
				Description string
			}
			// Instruction 是服务作者的使用说明。
			Instruction string
			// Actions 为可调用动作。
			Actions []endpoint
			// Routes 为附加 HTTP 路由。
			Routes []endpoint
		}
	}
	if json.Unmarshal(raw, &result) != nil || result.Detail.ID == "" {
		return nil, errors.New("Invalid service detail")
	}
	d := result.Detail
	var out bytes.Buffer
	line := func(value string) {
		if value != "" {
			fmt.Fprintln(&out, value)
		}
	}
	fmt.Fprintf(&out, "%s (%s)  %s\n", d.ID, d.Name, d.Availability.Status)
	line(d.Description)
	line(d.Availability.Reason)
	if len(d.Requirements) > 0 {
		line("Requirements: " + strings.Join(d.Requirements, "; "))
	}
	for _, env := range d.Env {
		required := "optional"
		if env.Required {
			required = "required"
		}
		fmt.Fprintf(&out, "Env: %s (%s) — %s\n", env.Key, required, env.Description)
	}
	if d.Instruction != "" {
		line("\n" + d.Instruction)
	}
	for _, entry := range append(d.Actions, d.Routes...) {
		fmt.Fprintf(&out, "\n%s %s [%s, %s]\n", entry.Method, entry.Path, entry.Kind, entry.Availability.Status)
		auth := strings.Join(entry.Auth, ", ")
		if auth == "" {
			auth = "public"
		}
		line("Auth: " + auth)
		if entry.Method == "GET" {
			entry.Body = "query"
		}
		line("Body: " + entry.Body)
		line(entry.Availability.Reason)
		if len(entry.Aliases) > 0 {
			line("Aliases: " + strings.Join(entry.Aliases, ", "))
		}
		if len(entry.Documentation) > 0 && string(entry.Documentation) != "null" {
			if err := json.Indent(&out, entry.Documentation, "", "  "); err != nil {
				return nil, err
			}
			out.WriteByte('\n')
		}
		if !entry.Request {
			line("Request schema: undocumented")
		}
		if !entry.Response {
			line("Response schema: undocumented")
		}
	}
	return out.Bytes(), nil
}
