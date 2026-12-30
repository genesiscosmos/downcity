// 本机对话：只继续明确选中的会话，提交时重新核验工作区、用途和请求编号。
package main

import (
	"bufio"
	"context"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// chat_view 为管理协议返回的会话目录投影。
type chat_view struct {
	// Agent 为宿主确认的会话所有者。
	Agent string `json:"agent_id"`
	// ID 为 Agent 内完整会话标识。
	ID string `json:"id"`
	// Type 为 chat 或 work。
	Type string `json:"type"`
	// Workspace 为持久化的工作区标识。
	Workspace string `json:"workspace_id"`
	// Kind 是执行前需要核对的用途。
	Kind string `json:"kind"`
	// Archived 排除已经归档的只读历史。
	Archived bool `json:"archived"`
	// Title 仅用于交互展示。
	Title string `json:"title"`
}

func terminal_text(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsControl(r) && r != '\n' && r != '\t' {
			return -1
		}
		return r
	}, s)
}
func chat_message(opts map[string]any) (string, error) {
	message, _ := opts["message"].(string)
	path, _ := opts["messageFile"].(string)
	if path == "" {
		return message, nil
	}
	if message != "" {
		return "", errors.New("choose --message or --message-file")
	}
	var input io.Reader = os.Stdin
	if path != "-" {
		f, err := os.Open(path)
		if err != nil {
			return "", err
		}
		defer f.Close()
		input = f
	}
	data, err := io.ReadAll(io.LimitReader(input, 16<<20))
	if err != nil {
		return "", err
	}
	if len(data) >= 16<<20 || !utf8.Valid(data) || strings.TrimSpace(string(data)) == "" {
		return "", errors.New("expected a nonempty UTF-8 message under 16 MiB")
	}
	return string(data), nil
}
func select_chat(ctx context.Context, c *city.Client, r city.SessionRef, kind, workspace string, reader *bufio.Reader) (string, error) {
	raw, err := c.SessionPage(ctx, r, false, url.Values{"limit": {"30"}})
	if err != nil {
		return "", err
	}
	var page struct {
		// Items 为目标 Agent 最近的活动会话。
		Items []chat_view `json:"items"`
	}
	if err = json.Unmarshal(raw, &page); err != nil {
		return "", err
	}
	var ids []string
	for _, v := range page.Items {
		if v.Archived || v.Agent != r.Agent || v.Type != r.Type || v.ID == "" || kind != "" && v.Kind != kind || workspace != "" && v.Workspace != workspace {
			continue
		}
		ids = append(ids, v.ID)
		fmt.Printf("%d  %s  %s\n", len(ids), terminal_text(v.Title), terminal_text(v.ID))
	}
	fmt.Print("n  New session    q  Back\n> ")
	line, err := reader.ReadString('\n')
	if err != nil {
		return "", err
	}
	line = strings.TrimSpace(line)
	switch line {
	case "n":
		return "", nil
	case "q", "":
		return "", io.EOF
	}
	i, err := strconv.Atoi(line)
	if err != nil || i < 1 || i > len(ids) {
		return "", errors.New("invalid session selection")
	}
	return ids[i-1], nil
}
func chat_target(ctx context.Context, c *city.Client, agent string, opts map[string]any, tty bool, reader *bufio.Reader) (city.Conversation, error) {
	var empty city.Conversation
	text := func(k string) string { s, _ := opts[k].(string); return strings.TrimSpace(s) }
	r := city.SessionRef{Agent: agent, ID: text("sessionId"), Type: text("type")}
	workspace, path, kind := text("workspace"), text("workspacePath"), text("kind")
	if r.ID != "" && opts["newSession"] == true || workspace != "" && path != "" {
		return empty, errors.New("conflicting session or workspace options")
	}
	if r.Type == "" {
		r.Type = "chat"
		if workspace != "" || path != "" {
			r.Type = "work"
		}
	}
	registered := map[string]bool{}
	switch r.Type {
	case "chat":
		if workspace != "" || path != "" {
			return empty, errors.New("Chat requires the Agent private workspace")
		}
		workspace = "agent-main:" + agent
	case "work":
		raw, err := c.Manage(ctx, "workspace.list", map[string]any{})
		if err != nil {
			return empty, err
		}
		var page workspace_page
		if err = json.Unmarshal(raw, &page); err != nil {
			return empty, err
		}
		if path != "" {
			path, err = filepath.Abs(path)
			if err != nil {
				return empty, err
			}
			path, err = filepath.EvalSymlinks(path)
			if err != nil {
				return empty, err
			}
		}
		for _, w := range page.Items {
			if w.Registered && w.ID != "" {
				registered[w.ID] = true

			}
		}
		if path != "" {
			workspace, err = page.local_id(path)
			if err != nil {
				return empty, err
			}
		}
		if path != "" && workspace == "" || workspace != "" && !registered[workspace] {
			return empty, errors.New("workspace not registered")
		}
	default:
		return empty, errors.New("--type must be chat or work")
	}
	if r.ID == "" && opts["newSession"] != true {
		if !tty {
			return empty, errors.New("use --session-id or --new-session")
		}
		id, err := select_chat(ctx, c, r, kind, workspace, reader)
		if err != nil {
			return empty, err
		}
		r.ID = id
	}
	var raw json.RawMessage
	var err error
	if r.ID == "" {
		selected := workspace
		if r.Type == "chat" {
			selected = ""
			if kind == "" {
				kind = "cli"
			}
		} else if workspace == "" {
			return empty, errors.New("new work requires --workspace")
		} else if kind == "" {
			kind = "work"
		}
		raw, err = c.CreateTypedSession(ctx, r, selected, kind)
	} else {
		raw, err = c.Session(ctx, r)
	}
	if err != nil {
		return empty, err
	}
	var v chat_view
	if json.Unmarshal(raw, &v) != nil || v.Archived || v.ID == "" || v.Agent != agent || v.Type != r.Type || v.Kind == "" || r.ID != "" && r.ID != v.ID || workspace != "" && workspace != v.Workspace || kind != "" && kind != v.Kind || r.Type == "work" && !registered[v.Workspace] {
		return empty, errors.New("session address mismatch")
	}
	r.ID = v.ID
	return city.Conversation{Ref: r, Workspace: v.Workspace, Kind: v.Kind}, nil
}

// chat 在首条消息提交后固定会话地址；每条新输入使用独立请求编号。
func chat(agent string, opts map[string]any) int {
	json_mode := opts["json"] == true
	tty := term_input() && !json_mode
	reader := bufio.NewReader(os.Stdin)
	request, _ := opts["requestId"].(string)
	var target city.Conversation
	fail := func(err error, code int) int {
		category := "usage_error"
		if code != 2 {
			category = "host_unreachable"
		}
		var failure *city.ManagementError
		if errors.As(err, &failure) {
			category = failure.Code
			if failure.ExitCode >= 1 && failure.ExitCode <= 8 {
				code = failure.ExitCode
			}
		}
		if json_mode {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"schema_version": 1, "command": "agent.chat", "success": false, "data": nil, "error": map[string]any{"code": category, "message": err.Error(), "details": map[string]string{"session_id": target.Ref.ID, "request_id": request}}})
		} else {
			fmt.Fprintln(os.Stderr, terminal_text(err.Error()))
			if request != "" && target.Ref.ID != "" {
				fmt.Fprintf(os.Stderr, "Check session receipt before retrying: session %q, request %q\n", target.Ref.ID, request)
			}
		}
		return code
	}
	message, err := chat_message(opts)
	if err != nil {
		return fail(err, 2)
	}
	if agent == "" || message == "" && !tty || !tty && opts["sessionId"] == nil && opts["newSession"] != true {
		return fail(errors.New("one-shot chat requires a message and --session-id or --new-session"), 2)
	}
	if message == "" && request != "" {
		return fail(errors.New("--request-id requires a one-shot message"), 2)
	}
	wait := 300 * time.Second
	if s, ok := opts["timeout"].(string); ok {
		n, err := strconv.ParseUint(s, 10, 31)
		if err != nil || n == 0 || n > 2147483 {
			return fail(errors.New("invalid --timeout in seconds"), 2)
		}
		wait = time.Duration(n) * time.Second
	}
	if opts["wait"] == false {
		wait = 0
	}
	root_path, _ := opts["root"].(string)
	root, err := data_root(root_path)
	if err != nil {
		return fail(err, 2)
	}
	ctx := context.Background()
	client, err := city.Local(ctx, root)
	if err != nil {
		return fail(err, 5)
	}
	target, err = chat_target(ctx, client, agent, opts, tty, reader)
	if errors.Is(err, io.EOF) {
		return 0
	}
	if err != nil {
		return fail(err, 2)
	}
	loop := message == ""
	if loop {
		fmt.Printf("%s · %s   /exit\n", terminal_text(agent), terminal_text(target.Ref.ID))
	}
	for {
		if loop {
			fmt.Print("> ")
			line, err := reader.ReadString('\n')
			if err != nil {
				return 0
			}
			message = strings.TrimSpace(line)
			if message == "/exit" || message == "/quit" {
				return 0
			}
			if message == "" {
				continue
			}
		}
		if request == "" {
			request = new_id()
		}
		send_ctx, release := signal.NotifyContext(ctx, os.Interrupt)
		raw, err := client.SubmitLocal(send_ctx, target, message, request, wait)
		interrupted := send_ctx.Err() != nil
		release()
		if interrupted {
			return fail(errors.New("wait cancelled; check receipt"), 130)
		}
		if err != nil {
			return fail(err, 1)
		}
		var ack struct {
			// ID 必须与此次提交的请求标识相同。
			ID string `json:"request_id"`
			// Accepted 表示宿主已接收消息。
			Accepted bool `json:"accepted"`
			// Result 仅在等待完成时含有最终回复。
			Result struct {
				// Text 为助手正文。
				Text string `json:"text"`
			} `json:"result"`
		}
		if json.Unmarshal(raw, &ack) != nil || ack.ID != request || !ack.Accepted {
			return fail(errors.New("unconfirmed submission"), 1)
		}
		if json_mode {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"schema_version": 1, "command": "session.send", "success": true, "data": raw, "error": nil})
		} else if ack.Result.Text != "" {
			fmt.Println(terminal_text(ack.Result.Text))
		} else {
			fmt.Println(string(raw))
		}
		if !loop {
			return 0
		}
		request = ""
	}
}
