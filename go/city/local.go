// 本机 City 的管理帧。仅暴露固定的 SDK 操作，始终绑定已握手的实例，不重试或自动启动宿主。
package city

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// ErrNoHost 只表示未发现管理登记，不代表已取得离线访问权限。
var ErrNoHost = errors.New("City host not registered")

// ErrPlatform 表示当前平台需要 Runtime 的专用认证通道。
var ErrPlatform = errors.New("native management transport unavailable on this platform")

// host 是本机发现与身份握手共同使用的字段集。
type host struct {
	// registry 是握手所用的规范化登记文件路径，只在本机使用。
	registry string
	// key 仅用于 Windows 管道认证，不参与 JSON 序列化。
	key []byte
	// Owner 区分 City、Desktop 与 CLI 宿主。
	Owner string `json:"owner"`
	// PID 仅作身份比对，绝不凭 PID 终止进程。
	PID int `json:"pid"`
	// Instance 为每次启动独立分配的身份。
	Instance string `json:"instance_id"`
	// Started 是宿主记录的启动时间。
	Started string `json:"started_at"`
	// Root 是规范化数据根的指纹。
	Root string `json:"root_identity"`
	// RPCHost 为可展示的业务监听地址，与私有管理端点分开。
	RPCHost string `json:"rpc_host"`
	// RPCPort 缺失或为零时表示没有可展示的业务监听端口。
	RPCPort int `json:"rpc_port"`
	// Endpoint 只在本机读取，不向客户端界面公开。
	Endpoint string `json:"management_endpoint"`
	// Version 为本机协议版本，与业务契约分离。
	Version int `json:"management_version"`
	// State 只有 ready 允许接收新请求。
	State string `json:"state"`
	// Methods 是握手得到的可用方法。
	Methods []string `json:"available_methods"`
	// Runtime 是握手返回的构建和契约信息。
	Runtime json.RawMessage `json:"runtime"`
}

// DataRoot 按显式目录、DC_PLATFORM_ROOT、用户主目录的顺序解析本机数据根。
// CLI 与 Desktop 共用相同的查找规则；此处不创建目录或启动宿主。
func DataRoot(root string) (string, error) {
	if root == "" {
		root = strings.TrimSpace(os.Getenv("DC_PLATFORM_ROOT"))
	}
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		root = filepath.Join(home, ".downcity")
	}
	return filepath.Abs(root)
}

// Local 只读取指定根的宿主登记，握手前检查端点归属。
func Local(ctx context.Context, root string) (*Client, error) {
	base, err := filepath.EvalSymlinks(root)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNoHost
	}
	if err != nil {
		return nil, err
	}
	base, err = filepath.Abs(base)
	if err != nil {
		return nil, err
	}
	file := filepath.Join(base, "runtimes", "city", "host.json")
	data, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNoHost
	}
	if err != nil {
		return nil, err
	}
	var h host
	if json.Unmarshal(data, &h) != nil || h.Version != 1 || h.PID < 1 || len(h.Instance) < 8 || h.Started == "" || !slices.Contains([]string{"cli", "city", "desktop"}, h.Owner) || h.Root != fmt.Sprintf("%x", sha256.Sum256([]byte(base))) {
		return nil, errors.New("invalid or unavailable City host")
	}
	if h.State == "stopping" {
		return nil, &ManagementError{Code: "runtime_closing", ExitCode: 5, Retryable: true}
	}
	if h.State != "ready" {
		return nil, errors.New("invalid or unavailable City host")
	}
	if err := verify_endpoint(&h, base); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, &ManagementError{Code: "host_unreachable", ExitCode: 5, Retryable: true}
		}
		return nil, err
	}
	raw, err := h.request(ctx, "handshake", map[string]any{}, nil)
	if err != nil {
		return nil, err
	}
	var live host
	if json.Unmarshal(raw, &live) != nil || live.Instance != h.Instance || live.Owner != h.Owner || live.PID != h.PID || live.Started != h.Started || live.Root != h.Root || live.Version != 1 || !compatible(live.Runtime) {
		return nil, errors.New("City handshake mismatch")
	}
	h.registry = file
	h.Methods = live.Methods
	h.Runtime = live.Runtime
	return &Client{local: &h}, nil
}

// Status 仅返回已核实的身份，不公开管理地址。
func (c *Client) Status() (map[string]any, error) {
	h := c.local
	if h == nil {
		return nil, errors.New("status requires local City")
	}
	var rpc any
	if h.RPCHost != "" && h.RPCPort > 0 && h.RPCPort <= 65535 {
		rpc = map[string]any{"host": h.RPCHost, "port": h.RPCPort}
	}
	return map[string]any{"rpc": rpc, "owner": h.Owner, "state": h.State, "instance_id": h.Instance, "pid": h.PID, "started_at": h.Started, "runtime": h.Runtime, "capabilities": h.Methods}, nil
}

func (h *host) request(ctx context.Context, method string, input any, emit func(json.RawMessage) error) (json.RawMessage, error) {
	if method != "handshake" && !slices.Contains(h.Methods, method) {
		return nil, fmt.Errorf("host does not provide %s", method)
	}
	conn, err := h.dial_endpoint(ctx)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, &ManagementError{Code: "host_unreachable", ExitCode: 5, Retryable: true}
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	deadline, ok := ctx.Deadline()
	if !ok {
		deadline = time.Now().Add(15 * time.Second)
	}
	if err := conn.SetDeadline(deadline); err != nil {
		return nil, err
	}
	var nonce [16]byte
	rand.Read(nonce[:])
	id := fmt.Sprintf("%x", nonce)
	req := map[string]any{"id": id, "issued_at": time.Now().UnixMilli(), "version": 1, "instance_id": h.Instance, "root_identity": h.Root, "method": method, "input": input}
	body, err := encode_frame(req, h.key)
	if err != nil {
		return nil, err
	}
	if len(body) >= 16<<20 {
		return nil, errors.New("management request too large")
	}
	if n, err := conn.Write(append(body, 10)); err != nil || n != len(body)+1 {
		if err == nil {
			err = io.ErrShortWrite
		}
		return nil, err
	}
	scan := bufio.NewScanner(conn)
	scan.Buffer(nil, 16<<20)
	for seq := 0; scan.Scan(); seq++ {
		var frame struct {
			// ID 与本次请求的随机标识严格匹配。
			ID string `json:"id"`
			// Failure 为宿主返回的结构化失败，只有校验请求 ID 后才使用。
			Failure *ManagementError `json:"error"`
			// Success 为宿主确认的执行状态。
			Success bool `json:"success"`
			// Data 为单次响应或订阅中的事件。
			Data json.RawMessage `json:"data"`
			// Sequence 在订阅中从 0 开始连续递增。
			Sequence *int `json:"sequence"`
		}
		plain, err := decode_frame(scan.Bytes(), h.key)
		if err != nil {
			return nil, err
		}
		if json.Unmarshal(plain, &frame) != nil || frame.ID != id {
			return nil, fmt.Errorf("invalid or unsuccessful City response for %s", method)
		}
		if !frame.Success {
			if frame.Failure == nil || frame.Failure.Code == "" {
				return nil, errors.New("missing City failure details")
			}
			return nil, frame.Failure
		}
		if emit == nil {
			if len(frame.Data) == 0 {
				return nil, errors.New("missing management result")
			}
			return frame.Data, nil
		}
		if frame.Sequence == nil || *frame.Sequence != seq {
			return nil, errors.New("event stream sequence mismatch")
		}
		if seq == 0 {
			if len(frame.Data) != 0 {
				return nil, errors.New("invalid watch handshake")
			}
			conn.SetDeadline(time.Time{})
			frame.Data = json.RawMessage(`{"type":"sdk-events-ready"}`)
		}
		if err := emit(frame.Data); err != nil {
			return nil, err
		}
	}
	if err := scan.Err(); err != nil {
		return nil, err
	}
	return nil, errors.New("City connection closed")
}

// Manage 限定为本机管理 API；远程客户端不能调用本机方法。
func (c *Client) Manage(ctx context.Context, method string, input map[string]any) (json.RawMessage, error) {
	if c.local == nil {
		return nil, errors.New("local management requires a local City")
	}
	switch method {
	case "session.send":
		return c.submit_message(ctx, input)
	case "group.list", "agent.list", "agent.get", "agent.create", "agent.update", "agent.delete", "agent.deletion.inspect", "agent.deletion.result",
		"workspace.list", "workspace.get", "workspace.update", "workspace.remove", "workspace.register", "workspace.initialize",
		"session.list", "session.history", "session.get", "session.receipt", "session.create", "session.archive", "session.stop",
		"model_imports.connections.add", "model_imports.connections.list", "model_imports.connections.whoami", "model_imports.connections.logout", "model_imports.connections.remove", "model_imports.connections.restore", "model_imports.connections.accounts", "model_imports.connections.rename", "downtown.models", "downtown.services",
		"block.definitions", "block.connections", "block.operation", "block.add", "block.update", "block.reload", "block.remove", "config.token.list":
		return c.local.request(ctx, method, input, nil)
	}
	return nil, errors.New("unsupported management method")
}

// IsLocal 表示已完成本机握手。
func (c *Client) IsLocal() bool { return c.local != nil }
