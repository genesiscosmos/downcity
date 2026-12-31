// Package city 通过公开 RPC 操作目录、项目、记录和会话。远程调用复用连接，失败不重放。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
)

// Client 固定连接一个目标，远程调用结束后应调用 Close。
type Client struct {
	// remote 按需共享一条经过协议校验的连接，不跨客户端复用身份。
	remote *remote_socket
	// http_client 在握手与流式 API 间共用禁止重定向的传输策略。
	http_client *http.Client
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
	lifetime, cancel := context.WithCancel(context.Background())
	return &Client{endpoint: u.String(), token: token, http_client: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, remote: &remote_socket{lifetime: lifetime, cancel: cancel}}, nil
}

func (c *Client) headers() http.Header {
	h := http.Header{}
	if c.token != "" {
		h.Set("Authorization", "Bearer "+c.token)
	}
	return h
}

// call 只负责统一信封，具体资源的地址和方法由生成的绑定决定。
func (c *Client) call(ctx context.Context, resource, id, method string, args map[string]any) (json.RawMessage, error) {
	key := resource + "." + method
	if err := check_args(key, args); err != nil {
		return nil, err
	}
	value, err := c.request_value(ctx, resource, id, method, args)
	if err == nil && !rpc_contract[key].Output.valid(value) {
		return nil, errors.New("invalid City RPC result: " + key)
	}
	return value, err
}

func (c *Client) request_value(ctx context.Context, resource, id, method string, args map[string]any) (json.RawMessage, error) {
	input := map[string]any{"resource": resource, "id": id, "method": method, "args": args}
	if c.local != nil {
		raw, err := c.local.request(ctx, rpc_operation, input, nil)
		if err != nil {
			return nil, err
		}
		var envelope map[string]json.RawMessage
		if json.Unmarshal(raw, &envelope) != nil || envelope == nil {
			return nil, errors.New("invalid City RPC response")
		}
		return envelope["value"], nil
	}
	data, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	return c.exchange(ctx, data)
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
