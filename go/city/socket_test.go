// 在内存管道中执行真实 HTTP Upgrade 与 WebSocket 帧交换。测试不打开端口或访问用户 City。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// 每次拨号交给标准库 HTTP 服务；连接计数以完成升级为准。
type pipe_listener struct {
	// next 在 HTTP 客户端和测试服务间交接内存连接。
	next chan net.Conn
	// ctx 在测试结束时唤醒被阻塞的 Accept。
	ctx context.Context
	// cancel 由 Close 调用，重复关闭安全。
	cancel context.CancelFunc
}

func (l pipe_listener) Accept() (net.Conn, error) {
	select {
	case c := <-l.next:
		return c, nil
	case <-l.ctx.Done():
		return nil, net.ErrClosed
	}
}
func (l pipe_listener) Close() error   { l.cancel(); return nil }
func (l pipe_listener) Addr() net.Addr { return &net.TCPAddr{} }
func (l pipe_listener) dial(ctx context.Context, _, _ string) (net.Conn, error) {
	a, b := net.Pipe()
	select {
	case l.next <- a:
		return b, nil
	case <-ctx.Done():
		a.Close()
		b.Close()
		return nil, ctx.Err()
	}
}

type test_request struct {
	// Seq 用于人工构造逆序响应。
	Seq uint64 `json:"seq"`
	// Input 保留公开方法和实际发送的字段。
	Input struct {
		// Method 用来确认断线后没有重放写请求。
		Method string `json:"method"`
		// Args 携带测试用的请求标识。
		Args map[string]any `json:"args"`
	} `json:"input"`
}

func socket_fixture(t testing.TB, serve func(context.Context, *websocket.Conn, int32)) (func() *Client, *atomic.Int32) {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	listener := pipe_listener{make(chan net.Conn), ctx, cancel}
	var count atomic.Int32
	versions, _ := json.Marshal(contract_versions)
	server := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set(protocol_header, string(versions))
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.CloseNow()
		serve(ctx, conn, count.Add(1))
	})}
	go server.Serve(listener)
	tr := &http.Transport{DialContext: listener.dial}
	t.Cleanup(func() { cancel(); server.Close(); tr.CloseIdleConnections() })
	return func() *Client {
		c, err := New("http://localhost", "")
		if err != nil {
			t.Fatal(err)
		}
		c.http_client.Transport = tr
		return c
	}, &count
}
func reply_value(ctx context.Context, conn *websocket.Conn, seq uint64, value any) error {
	return wsjson.Write(ctx, conn, map[string]any{"seq": seq, "result": map[string]any{"value": value}})
}

func TestSharedSocket(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	full := make(chan struct{})
	release := make(chan struct{})
	make_client, count := socket_fixture(t, func(ctx context.Context, conn *websocket.Conn, n int32) {
		if n != 1 {
			return
		}
		batch := make([]test_request, max_pending)
		for i := range batch {
			if wsjson.Read(ctx, conn, &batch[i]) != nil {
				return
			}
		}
		close(full)
		select {
		case <-release:
		case <-ctx.Done():
			return
		}
		for i := len(batch) - 1; i >= 0; i-- {
			r := batch[i]
			reply_value(ctx, conn, r.Seq, r.Input.Args["relative_path"])
		}
		var next test_request
		if wsjson.Read(ctx, conn, &next) == nil {
			reply_value(ctx, conn, next.Seq, "last")
		}
	})
	c := make_client()
	defer c.Close()
	var group sync.WaitGroup
	first, stop := context.WithCancel(ctx)
	defer stop()
	cancelled := make(chan error, 1)
	for i := range max_pending {
		group.Add(1)
		go func() {
			defer group.Done()
			value := fmt.Sprint(i)
			call_ctx := ctx
			if i == 0 {
				call_ctx = first
			}
			got, err := c.ProjectReadFile(call_ctx, "project", value)
			if i == 0 {
				cancelled <- err
				return
			}
			if err != nil || got != value {
				t.Errorf("%s: got %q, %v", value, got, err)
			}
		}()
	}
	select {
	case <-full:
	case <-ctx.Done():
		t.Fatal("concurrent handshake did not converge")
	}
	_, err := c.Agents(ctx)
	var failure *ManagementError
	if !errors.As(err, &failure) || failure.Code != "resource_busy" {
		t.Fatal(err)
	}
	stop()
	if !errors.Is(<-cancelled, context.Canceled) {
		t.Fatal("cancellation lost")
	}
	if _, err = c.Agents(ctx); !errors.As(err, &failure) || failure.Code != "resource_busy" {
		t.Fatal("released server slot before late response", err)
	}
	close(release)
	group.Wait()
	got, err := c.ProjectReadFile(ctx, "project", "last")
	if err != nil || got != "last" || count.Load() != 1 {
		t.Fatal(got, err, count.Load())
	}
	c.Close()
	if _, err := c.Agents(ctx); !errors.Is(err, ErrClientClosed) {
		t.Fatal(err)
	}
}

func TestDisconnectNoReplay(t *testing.T) {
	var writes atomic.Int32
	make_client, count := socket_fixture(t, func(ctx context.Context, conn *websocket.Conn, n int32) {
		var req test_request
		for wsjson.Read(ctx, conn, &req) == nil {
			if req.Input.Method == "set" {
				writes.Add(1)
				return
			}
			if n == 1 {
				return
			}
			if req.Input.Args["id"] == "missing" {
				wsjson.Write(ctx, conn, map[string]any{"seq": req.Seq, "result": struct{}{}})
			} else {
				reply_value(ctx, conn, req.Seq, nil)
			}
		}
	})
	c := make_client()
	defer c.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	if _, err := c.RecordsSet(ctx, "app", "items", "x", json.RawMessage(`true`)); err == nil {
		t.Fatal("lost response counted as success")
	}
	v, err := c.RecordsGet(ctx, "app", "items", "missing")
	if err != nil || v != nil {
		t.Fatal(v, err)
	}
	v, err = c.RecordsGet(ctx, "app", "items", "present")
	if err != nil || string(v) != "null" {
		t.Fatal(v, err)
	}
	if count.Load() != 2 || writes.Load() != 1 {
		t.Fatal(count.Load(), writes.Load())
	}
}

// 保持负载、协议和内存传输一致，仅改变客户端是否跨调用复用；不模拟公网延迟。
func BenchmarkDirectoryRPC(b *testing.B) {
	for _, reuse := range []bool{false, true} {
		name := "NewClient"
		if reuse {
			name = "SharedClient"
		}
		b.Run(name, func(b *testing.B) {
			make_client, count := socket_fixture(b, func(ctx context.Context, conn *websocket.Conn, _ int32) {
				var req test_request
				for wsjson.Read(ctx, conn, &req) == nil {
					if reply_value(ctx, conn, req.Seq, []any{}) != nil {
						return
					}
				}
			})
			b.ReportAllocs()
			var c *Client
			for b.Loop() {
				if c == nil {
					c = make_client()
				}
				if _, err := c.Agents(b.Context()); err != nil {
					b.Fatal(err)
				}
				if !reuse {
					c.Close()
					c = nil
				}
			}
			if c != nil {
				c.Close()
			}
			b.ReportMetric(float64(count.Load()), "upgrades")
		})
	}
}

func TestCloseDuringRPC(t *testing.T) {
	ready := make(chan struct{})
	make_client, _ := socket_fixture(t, func(ctx context.Context, conn *websocket.Conn, _ int32) {
		var req test_request
		if wsjson.Read(ctx, conn, &req) == nil {
			close(ready)
			conn.Read(ctx)
		}
	})
	c := make_client()
	defer c.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := c.Agents(ctx); done <- err }()
	select {
	case <-ready:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	c.Close()
	if !errors.Is(<-done, ErrClientClosed) {
		t.Fatal("close did not abort pending RPC")
	}
}
