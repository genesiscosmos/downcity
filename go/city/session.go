// 会话元数据使用 HTTP SDK 接口，执行命令使用经过契约校验的 WebSocket。
package city

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// SessionRef 是会话的公开地址，列表和创建操作省略 ID。
type SessionRef struct {
	// Agent 是会话的所属 Agent。
	Agent string
	// ID 在所属 Agent 内唯一。
	ID string
	// Type 仅允许 chat 或 work。
	Type string
}

// open_session 对应 SdkTransport.ts。固定方法和地址，不拼接业务路径。
func (c *Client) open_session(ctx context.Context, r SessionRef, resource, method string, q url.Values, body any) (io.ReadCloser, error) {
	params := map[string]string{}
	if r.ID != "" {
		params["session_id"] = r.ID
	}
	search := ""
	if len(q) > 0 {
		search = "?" + q.Encode()
	}
	address, err := json.Marshal(map[string]any{"resource": resource, "method": method, "id": r.Agent, "args": map[string]any{"params": params, "query": search}})
	if err != nil {
		return nil, err
	}
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, "POST", "http"+strings.TrimPrefix(c.endpoint, "ws"), reader)
	if err != nil {
		return nil, err
	}
	req.Header = c.headers()
	req.Header.Set("X-Downcity-Rpc", strings.ReplaceAll(url.QueryEscape(string(address)), "+", "%20"))
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.remote.lifetime.Err() != nil {
		return nil, ErrClientClosed
	}
	request_ctx, cancel := context.WithCancel(ctx)
	stop := context.AfterFunc(c.remote.lifetime, cancel)
	release := func() { stop(); cancel() }
	res, err := c.http_client.Do(req.WithContext(request_ctx))
	if err != nil {
		release()
		return nil, err
	}
	if res.StatusCode/100 != 2 {
		res.Body.Close()
		release()
		return nil, fmt.Errorf("City RPC HTTP %d", res.StatusCode)
	}
	return &session_stream{res.Body, release}, nil
}

// 在读取结束后解除与客户端生命周期的关联，避免累积订阅回调。
type session_stream struct {
	// ReadCloser 是最终交给调用者的 HTTP 响应流。
	io.ReadCloser
	// release 解除客户端关闭监听并取消请求。
	release func()
}

func (stream *session_stream) Close() error { defer stream.release(); return stream.ReadCloser.Close() }

// WatchSession 逐行传递已就绪的事件流，调用方取消上下文时关闭连接。
func (c *Client) WatchSession(ctx context.Context, r SessionRef, emit func(json.RawMessage) error) error {
	if c.local != nil {
		_, err := c.local.request(ctx, "session.watch", r.address(), emit)
		return err
	}
	stream, err := c.open_session(ctx, r, "sessions", "events", url.Values{"type": {r.Type}}, nil)
	if err != nil {
		return err
	}
	defer stream.Close()
	scanner := bufio.NewScanner(stream)
	scanner.Buffer(nil, 16<<20)
	ready := false
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var frame struct {
			// Type 为握手标志或宿主提供的事件类型。
			Type string `json:"type"`
		}
		if err := json.Unmarshal(line, &frame); err != nil {
			return err
		}
		if !ready && frame.Type != "sdk-events-ready" {
			return errors.New("missing event stream handshake")
		}
		ready = true
		if err := emit(bytes.Clone(line)); err != nil {
			return err
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	if !ready {
		return io.ErrUnexpectedEOF
	}
	return nil
}

// session_http 对应 SdkTransport.ts。固定方法和地址，不拼接业务路径。
func (c *Client) session_http(ctx context.Context, r SessionRef, resource, method, field string, q url.Values, body any) (json.RawMessage, error) {
	stream, err := c.open_session(ctx, r, resource, method, q, body)
	if err != nil {
		return nil, err
	}
	defer stream.Close()
	const limit = 16 << 20
	data, err := io.ReadAll(io.LimitReader(stream, limit+1))
	if err != nil {
		return nil, err
	}
	var payload map[string]json.RawMessage
	if len(data) > limit || json.Unmarshal(data, &payload) != nil || string(payload["success"]) != "true" {
		return nil, errors.New("invalid or unsuccessful City response")
	}
	if field == "" {
		return data, nil
	}
	if len(payload[field]) == 0 || string(payload[field]) == "null" {
		return nil, errors.New("missing response field")
	}
	return payload[field], nil
}

// SessionPage 读取会话列表或消息历史，保留页面中的游标。
func (c *Client) SessionPage(ctx context.Context, r SessionRef, archived bool, q url.Values) (json.RawMessage, error) {
	if c.local != nil {
		input := r.address()
		input["archived"] = archived
		method := "session.list"
		if r.ID != "" {
			method = "session.history"
		}
		input["limit"] = 50
		for _, k := range []string{"limit", "before_sequence", "kind", "query", "cursor"} {
			if !q.Has(k) {
				continue
			}
			if k == "limit" || k == "before_sequence" {
				n, err := strconv.Atoi(q.Get(k))
				if err != nil {
					return nil, err
				}
				input[k] = n
			} else {
				input[k] = q.Get(k)
			}
		}
		return c.local.request(ctx, method, input, nil)
	}
	resource, method, field := "sessions", "list", "page"
	if archived {
		resource = "archives"
	}
	if r.ID != "" {
		method, field = "messages", "messages"
		if archived {
			field = "data"
		}
	}
	query := url.Values{"type": {r.Type}}
	for _, k := range []string{"kind", "limit", "query", "cursor", "before_sequence"} {
		if q.Has(k) {
			query.Set(k, q.Get(k))
		}
	}
	return c.session_http(ctx, r, resource, method, field, query, nil)
}

// CreateSession 指定工作区时走 Project 的创建入口。
func (c *Client) CreateSession(ctx context.Context, r SessionRef, workspace string) (json.RawMessage, error) {
	return c.CreateTypedSession(ctx, r, workspace, r.Type)
}

// CreateTypedSession 将用途与会话类型分开传递，避免客户端把 CLI 对话写成普通聊天。
func (c *Client) CreateTypedSession(ctx context.Context, r SessionRef, workspace, kind string) (json.RawMessage, error) {
	if c.local != nil {
		input := r.address()
		input["kind"] = kind
		if workspace != "" {
			input["workspace"] = workspace
		}
		raw, err := c.local.request(ctx, "session.create", input, nil)
		if err != nil {
			return nil, err
		}
		return extract(raw, "session")
	}
	if workspace != "" {
		if r.Type != "work" {
			return nil, errors.New("--workspace requires --type work")
		}
		return rpc_json(c.ProjectCreateWork(ctx, workspace, r.Agent, kind))
	}
	return c.session_http(ctx, r, "sessions", "create", "session", nil, map[string]string{"type": r.Type, "kind": kind})
}

// Archive 归档指定类型的活动会话。
func (c *Client) Archive(ctx context.Context, r SessionRef) (json.RawMessage, error) {
	if c.local != nil {
		raw, err := c.local.request(ctx, "session.archive", r.address(), nil)
		if err != nil {
			return nil, err
		}
		return extract(raw, "root_result")
	}
	return c.session_http(ctx, r, "sessions", "archive", "", url.Values{"type": {r.Type}}, struct{}{})
}

// Restore 仅恢复精确归档版本。
func (c *Client) Restore(ctx context.Context, r SessionRef, version string) (json.RawMessage, error) {
	if c.local != nil {
		at, err := strconv.ParseUint(version, 10, 53)
		if err != nil {
			return nil, err
		}
		return c.local.request(ctx, "session.restore_archive", map[string]any{"entry": map[string]any{"owner_type": "agent", "owner_id": r.Agent, "type": r.Type, "session_id": r.ID, "archived_at": at}}, nil)
	}
	return c.session_http(ctx, r, "archives", "restore", "data", url.Values{"type": {r.Type}, "archived_at": {version}}, nil)
}

// SessionCommand 重新绑定当前工作区和用途，不信任调用者提供的执行地址。
func (c *Client) SessionCommand(ctx context.Context, r SessionRef, method string, args map[string]any) (json.RawMessage, error) {
	if err := check_args("session."+method, args); err != nil {
		return nil, err
	}
	raw, err := c.Session(ctx, r)
	if err != nil {
		return nil, err
	}
	var view struct {
		// Archived 标记已归档、禁止执行的会话。
		Archived bool `json:"archived"`
		// ID 是宿主解析出的会话标识。
		ID string `json:"id"`
		// Type 必须与选中的会话类型一致。
		Type string `json:"type"`
		// Kind 是执行前需要复核的会话用途。
		Kind string `json:"kind"`
		// Workspace 标识宿主确认的当前工作区。
		Workspace string `json:"workspace_id"`
	}
	if json.Unmarshal(raw, &view) != nil || view.Archived || view.ID != r.ID || view.Type != r.Type || view.Kind == "" || view.Workspace == "" {
		return nil, errors.New("session identity unavailable")
	}
	id, err := json.Marshal(map[string]string{"agent": r.Agent, "session_id": r.ID, "type": r.Type, "expected_kind": view.Kind, "expected_workspace_id": view.Workspace})
	if err != nil {
		return nil, err
	}
	result, err := c.call(ctx, "session", string(id), method, args)
	// 公开回执只确认受理状态，与 CityAPI 一样保留空结果位。
	if err == nil && method == "receipt" {
		return public_receipt(result)
	}
	if err == nil || method != "send" && method != "send_files" {
		return result, err
	}
	request_id, _ := args["request_id"].(string)
	return recover_submission(ctx, request_id, err, func(check context.Context) (json.RawMessage, error) {
		return c.call(check, "session", string(id), "receipt", map[string]any{"request_id": request_id})
	})
}

func (r SessionRef) address() map[string]any {
	a := map[string]any{"agent": r.Agent, "type": r.Type}
	if r.ID != "" {
		a["session_id"] = r.ID
	}
	return a
}
func (c *Client) Session(ctx context.Context, r SessionRef) (json.RawMessage, error) {
	if c.local != nil {
		raw, err := c.local.request(ctx, "session.get", r.address(), nil)
		if err != nil {
			return nil, err
		}
		return extract(raw, "session")
	}
	return c.session_http(ctx, r, "sessions", "get", "session", url.Values{"type": {r.Type}}, nil)
}

// 公开回执只保留协议中的状态和地址；完成内容需单独读取会话。
func public_receipt(raw json.RawMessage) (json.RawMessage, error) {
	var receipt map[string]json.RawMessage
	if json.Unmarshal(raw, &receipt) != nil {
		return nil, errors.New("invalid session receipt")
	}
	var address map[string]json.RawMessage
	if json.Unmarshal(receipt["session_address"], &address) != nil {
		return nil, errors.New("invalid session receipt address")
	}
	projected := map[string]string{}
	for _, field := range address_fields {
		var value string
		if json.Unmarshal(address[field], &value) != nil || value == "" {
			return nil, errors.New("invalid session address field")
		}
		projected[field] = value
	}
	out := map[string]any{"result": nil, "session_address": projected}
	for _, field := range receipt_fields {
		var value any
		if json.Unmarshal(receipt[field], &value) != nil {
			return nil, errors.New("missing session receipt field")
		}
		switch value.(type) {
		case bool, string, nil:
			out[field] = value
		default:
			return nil, errors.New("invalid session receipt field")
		}
	}
	return json.Marshal(out)
}
