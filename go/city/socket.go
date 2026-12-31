// 一个远程 Client 持有一条 WebSocket。每代连接独占队列和待处理表，断线时不迁移、不重发。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// remote_socket 的锁只保护状态转换，不在持锁时执行网络操作。
type remote_socket struct {
	// mu 保护连接、序号和待处理表。
	mu sync.Mutex
	// lifetime 约束握手、读写与 HTTP 订阅。
	lifetime context.Context
	// cancel 在 Client.Close 中触发。
	cancel context.CancelFunc
	// current 非空表示正在握手或已经连接。
	current *socket_peer
	// workers 用于等待网络循环释放连接。
	workers sync.WaitGroup
}

type socket_peer struct {
	// ctx 在本代断线或客户端关闭时取消。
	ctx context.Context
	// cancel 中断尚未结束的网络操作。
	cancel context.CancelFunc
	// queue 仅保存本代请求，未发送的取消请求会被跳过。
	queue chan socket_request
	// pending 将序号映射到单次结果通道。
	pending map[uint64]chan socket_result
	// seq 单调递增，不复用已经取消的编号。
	seq uint64
}

type socket_request struct {
	// seq 标识在队列中取消的请求，以便释放尚未使用的服务端名额。
	seq uint64
	// payload 是已经检查大小的完整文本帧。
	payload []byte
	// ctx 仅用于发送前确认调用仍有效，不能用于共享连接的读写。
	ctx context.Context
}

type socket_result struct {
	// value 区分 JSON null 与不存在的字段。
	value json.RawMessage
	// err 表示传输失败或服务端拒绝，不代表可以重发。
	err error
}

type socket_reply struct {
	// Seq 是服务端原样返回的请求编号。
	Seq uint64 `json:"seq"`
	// Error 表示服务端拒绝，不透传原文。
	Error *string `json:"error"`
	// Result 成功时必须存在，内部 value 可以缺省。
	Result *struct {
		// Value 是内核已经投影的公开值。
		Value json.RawMessage `json:"value"`
	} `json:"result"`
}

// ErrClientClosed 表示远程连接已主动释放，不会再次发起握手。
var ErrClientClosed = errors.New("City client closed")

// Close 终止远程调用并释放连接，重复调用安全。本机 IPC 由每次操作独立持有。
func (c *Client) Close() error {
	s := c.remote
	if s == nil {
		return nil
	}
	s.mu.Lock()
	s.cancel()
	if s.current != nil {
		s.finish(s.current, ErrClientClosed)
	}
	s.mu.Unlock()
	s.workers.Wait()
	return nil
}

// 持锁调用。读写循环可能同时失败，只有第一次能结束这一代连接。
func (s *remote_socket) finish(p *socket_peer, err error) {
	if s.current != p {
		return
	}
	s.current = nil
	p.cancel()
	for seq, ch := range p.pending {
		delete(p.pending, seq)
		if ch != nil {
			ch <- socket_result{err: err}
		}
	}
}

func (c *Client) exchange(ctx context.Context, input json.RawMessage) (json.RawMessage, error) {
	s := c.remote
	s.mu.Lock()
	if s.lifetime.Err() != nil {
		s.mu.Unlock()
		return nil, ErrClientClosed
	}
	if err := ctx.Err(); err != nil {
		s.mu.Unlock()
		return nil, err
	}
	p := s.current
	if p != nil && (len(p.pending) >= max_pending || len(p.queue) >= max_pending) {
		s.mu.Unlock()
		return nil, &ManagementError{Code: "resource_busy", ExitCode: 4, Retryable: true}
	}
	seq := uint64(1)
	if p != nil {
		seq = p.seq + 1
	}
	frame := append([]byte(`{"seq":`), strconv.FormatUint(seq, 10)...)
	frame = append(frame, `,"input":`...)
	frame = append(append(frame, input...), '}')
	if len(frame) > max_bytes {
		s.mu.Unlock()
		return nil, &ManagementError{Code: "frame_too_large", ExitCode: 2}
	}
	if p == nil {
		lifetime, cancel := context.WithCancel(s.lifetime)
		p = &socket_peer{ctx: lifetime, cancel: cancel, queue: make(chan socket_request, max_pending), pending: make(map[uint64]chan socket_result)}
		s.current = p
		s.workers.Add(1)
		go c.connect_socket(p)
	}
	result := make(chan socket_result, 1)
	p.seq = seq
	p.pending[seq] = result
	p.queue <- socket_request{seq, frame, ctx}
	s.mu.Unlock()
	select {
	case reply := <-result:
		return reply.value, reply.err
	case <-ctx.Done():
		s.mu.Lock()
		// 已发出的调用在服务器上仍占一个名额，必须等迟到回包或断线才能释放。
		if _, ok := p.pending[seq]; ok {
			p.pending[seq] = nil
			active := false
			for _, ch := range p.pending {
				if ch != nil {
					active = true
					break
				}
			}
			if !active {
				s.finish(p, ctx.Err())
			}
		}
		s.mu.Unlock()
		return nil, ctx.Err()
	}
}

// 握手只绑定 Client，避免首次调用提前取消时影响其余并发请求。
func (c *Client) connect_socket(p *socket_peer) {
	s := c.remote
	defer s.workers.Done()
	fail := func(err error) { s.mu.Lock(); defer s.mu.Unlock(); s.finish(p, err) }
	ctx, cancel := context.WithTimeout(p.ctx, 30*time.Second)
	conn, res, err := websocket.Dial(ctx, c.endpoint, &websocket.DialOptions{HTTPClient: c.http_client, HTTPHeader: c.headers()})
	cancel()
	if err != nil {
		fail(err)
		return
	}
	defer conn.CloseNow()
	if !compatible([]byte(res.Header.Get(protocol_header))) {
		fail(&ManagementError{Code: "protocol_incompatible", ExitCode: 5})
		return
	}
	conn.SetReadLimit(max_bytes + 1024)
	s.workers.Add(1)
	go func() {
		defer s.workers.Done()
		for {
			select {
			case <-p.ctx.Done():
				return
			case request := <-p.queue:
				if p.ctx.Err() != nil {
					return
				}
				if request.ctx.Err() != nil {
					s.mu.Lock()
					delete(p.pending, request.seq)
					s.mu.Unlock()
					continue
				}
				// 共享写操作单独限制阻塞时间，单个调用超时不能关闭其他调用的连接。
				write_ctx, stop := context.WithTimeout(p.ctx, 30*time.Second)
				err := conn.Write(write_ctx, websocket.MessageText, request.payload)
				stop()
				if err != nil {
					fail(err)
					return
				}
			}
		}
	}()
	for {
		kind, data, err := conn.Read(p.ctx)
		if err != nil {
			fail(err)
			return
		}
		var reply socket_reply
		if kind != websocket.MessageText || json.Unmarshal(data, &reply) != nil || reply.Seq == 0 || (reply.Error == nil) == (reply.Result == nil) {
			fail(errors.New("invalid City RPC response"))
			return
		}
		s.mu.Lock()
		if reply.Seq > p.seq {
			s.mu.Unlock()
			fail(errors.New("unknown City RPC sequence"))
			return
		}
		result := p.pending[reply.Seq]
		delete(p.pending, reply.Seq)
		if result != nil {
			if reply.Error != nil {
				result <- socket_result{err: &ManagementError{Code: "resource_unavailable", ExitCode: 5}}
			} else {
				result <- socket_result{value: reply.Result.Value}
			}
		}
		s.mu.Unlock()
	}
}
