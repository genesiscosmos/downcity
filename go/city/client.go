// Package city 通过 City 公开 RPC 操作目录和会话。每次查询独占连接，
// 调用方用 context 控制握手和读写期限，失败后不自动重试。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"net/http"
	"net/url"
)

// Client 只保存连接配置，不持有后台资源。
type Client struct {
	// local 非空时固定为本机管理连接，不使用网络地址。
	local *host
	// endpoint 是校验后的完整 RPC 地址。
	endpoint string
	// token 只通过握手请求头传输。
	token string
}

// New 创建远程客户端。明文连接仅允许本机回环地址。
func New(endpoint, token string) (*Client, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return nil, errors.New("expected City origin without credentials, path, query or fragment")
	}
	switch u.Scheme {
	case "https", "wss":
		u.Scheme = "wss"
	case "http", "ws":
		if h := u.Hostname(); h != "localhost" && h != "127.0.0.1" && h != "::1" {
			return nil, errors.New("remote City requires TLS")
		}
		u.Scheme = "ws"
	default:
		return nil, errors.New("unsupported City URL scheme")
	}
	u.Path = "/rpc"
	return &Client{endpoint: u.String(), token: token}, nil
}

// HTTP 与 WebSocket 均禁止重定向，防止目标身份改变。
var transport = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (c *Client) headers() http.Header {
	h := http.Header{}
	if c.token != "" {
		h.Set("Authorization", "Bearer "+c.token)
	}
	return h
}

// call 对应 Socket.ts 的单次请求。任何错误均交给调用方处理。
func (c *Client) call(ctx context.Context, resource, id, method string, args map[string]any) (json.RawMessage, error) {
	input := map[string]any{"resource": resource, "id": id, "method": method, "args": args}
	if c.local != nil {
		raw, err := c.local.request(ctx, rpc_operation, input, nil)
		if err != nil {
			return nil, err
		}
		return extract(raw, "value")
	}
	conn, res, err := websocket.Dial(ctx, c.endpoint, &websocket.DialOptions{HTTPClient: transport, HTTPHeader: c.headers()})
	if err != nil {
		return nil, err
	}
	defer conn.CloseNow()
	conn.SetReadLimit(max_bytes + 1024)
	if !compatible([]byte(res.Header.Get(protocol_header))) {
		return nil, &ManagementError{Code: "protocol_incompatible", ExitCode: 5}
	}
	frame, err := json.Marshal(map[string]any{"seq": 1, "input": input})
	if err != nil {
		return nil, err
	}
	if len(frame) > max_bytes {
		return nil, &ManagementError{Code: "frame_too_large", ExitCode: 2}
	}
	if err := conn.Write(ctx, websocket.MessageText, frame); err != nil {
		return nil, err
	}
	var reply struct {
		// Seq 必须与本次唯一请求匹配。
		Seq int `json:"seq"`
		// Error 表示服务端拒绝请求，不回显未经信任的错误原文。
		Error *string `json:"error"`
		// Result 是内核校验后的返回信封。
		Result struct {
			// Value 是业务结果，允许为空值。
			Value json.RawMessage `json:"value"`
		} `json:"result"`
	}
	if err := wsjson.Read(ctx, conn, &reply); err != nil {
		return nil, err
	}
	if reply.Error != nil {
		return nil, &ManagementError{Code: "resource_unavailable", ExitCode: 5}
	}
	if reply.Seq != 1 || reply.Result.Value == nil {
		return nil, errors.New("invalid City RPC response")
	}
	return reply.Result.Value, nil
}

func list[T any](ctx context.Context, c *Client, method string) ([]T, error) {
	value, err := c.call(ctx, "directory", "city", method, map[string]any{})
	if err != nil {
		return nil, err
	}
	if string(value) == "null" {
		return nil, errors.New("City directory unavailable")
	}
	var items []T
	if err := json.Unmarshal(value, &items); err != nil {
		return nil, err
	}
	return items, nil
}

// 本机握手与远程升级响应共享业务兼容规则。
func compatible(raw []byte) bool {
	var versions map[string]json.RawMessage
	if json.Unmarshal(raw, &versions) != nil {
		return false
	}
	for key, expected := range contract_versions {
		var version float64
		if json.Unmarshal(versions[key], &version) != nil || version != float64(expected) {
			return false
		}
	}
	return true
}
func extract(raw json.RawMessage, field string) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil || len(fields[field]) == 0 {
		return nil, errors.New("missing City response field")
	}
	return fields[field], nil
}
