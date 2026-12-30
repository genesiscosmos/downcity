// Downtown 目录与响应流绑定同一个已握手的本机 owner，认证与请求路由由宿主负责。
package city

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"time"
)

// DowntownDocument 查询服务详情，service_id 为空时返回整个 OpenAPI 文档。
func (c *Client) DowntownDocument(ctx context.Context, service_id string) (json.RawMessage, error) {
	if c.local == nil {
		return nil, errors.New("local Town connection required")
	}
	method := "downtown.openapi"
	input := map[string]any{}
	if service_id != "" {
		method = "downtown.service"
		input["service_id"] = service_id
	}
	return c.local.request(ctx, method, input, nil)
}

// CallDowntown 只提交一次。EOF 前失败时即使 open 没有回复，也以原请求 ID 取消。
func (c *Client) CallDowntown(ctx context.Context, service_id, action_id string, raw_input *string, out io.Writer) (int, error) {
	if c.local == nil || service_id == "" || action_id == "" || out == nil {
		return 0, errors.New("invalid Town call")
	}
	for _, method := range []string{"downtown.call.open", "downtown.call.next", "downtown.call.cancel"} {
		if !slices.Contains(c.local.Methods, method) {
			return 0, errors.New("missing Town lease capabilities")
		}
	}
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return 0, err
	}
	nonce[6] = nonce[6]&15 | 64
	nonce[8] = nonce[8]&63 | 128
	request_id := fmt.Sprintf("%x-%x-%x-%x-%x", nonce[:4], nonce[4:6], nonce[6:8], nonce[8:10], nonce[10:])
	input := map[string]any{"request_id": request_id, "service_id": service_id, "action_id": action_id}
	if raw_input != nil {
		input["raw_input"] = *raw_input
	}
	lease := map[string]any{"request_id": request_id}
	complete := false
	defer func() {
		if !complete {
			cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, _ = c.local.request(cleanup, "downtown.call.cancel", lease, nil)
		}
	}()
	open_ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	raw, err := c.local.request(open_ctx, "downtown.call.open", input, nil)
	cancel()
	if err != nil {
		return 0, err
	}
	var response struct {
		// Request 必须匹配本次提交。
		Request string `json:"request_id"`
		// Town 是本次调用固定的宿主目标。
		Town string `json:"downtown_id"`
		// Handle 只供后续读取与取消。
		Handle string `json:"handle"`
		// Status 是远端 HTTP 状态码，非 2xx 也应读完正文。
		Status int `json:"status"`
	}
	if json.Unmarshal(raw, &response) != nil || response.Request != request_id || response.Town == "" || response.Handle == "" || response.Status < 100 || response.Status > 599 {
		return 0, errors.New("invalid Town response lease")
	}
	lease["downtown_id"] = response.Town
	lease["handle"] = response.Handle
	for {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		raw, err := c.local.request(ctx, "downtown.call.next", lease, nil)
		if err != nil {
			return 0, err
		}
		var chunk struct {
			// Done 为真表示租约已经释放。
			Done *bool `json:"done"`
			// Pending 表示等待上游数据。
			Pending bool `json:"pending"`
			// Data 是原始字节块的 base64 表示。
			Data *string `json:"data"`
		}
		if json.Unmarshal(raw, &chunk) != nil || chunk.Done == nil {
			return 0, errors.New("invalid Town response chunk")
		}
		if *chunk.Done {
			complete = true
			return response.Status, nil
		}
		if chunk.Pending && chunk.Data == nil {
			continue
		}
		const limit = 64 << 10
		if chunk.Pending || chunk.Data == nil || len(*chunk.Data) > base64.StdEncoding.EncodedLen(limit) {
			return 0, errors.New("invalid Town response chunk")
		}
		data, err := base64.StdEncoding.DecodeString(*chunk.Data)
		if err != nil || len(data) > limit {
			return 0, errors.New("invalid Town response data")
		}
		n, err := out.Write(data)
		if err != nil {
			return 0, err
		}
		if n != len(data) {
			return 0, io.ErrShortWrite
		}
	}
}
