// Town 目录与响应流绑定同一个已握手的本机 owner，认证与请求路由由宿主负责。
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
	"strings"
	"time"
)

// TownID 只接受唯一登记地址，不推导账号或连接身份。
func (c *Client) TownID(ctx context.Context, address string) (string, error) {
	raw, err := c.Manage(ctx, "town.connection.list", map[string]any{})
	if err != nil {
		return "", err
	}
	var page struct {
		// Items 为未移除的连接。
		Items []struct {
			// URL 为已规范化的地址。
			URL string `json:"url"`
			// ID 为宿主分配的连接身份。
			ID string `json:"downtown_id"`
		} `json:"items"`
	}
	if json.Unmarshal(raw, &page) != nil {
		return "", errors.New("invalid Town connection list")
	}
	id := ""
	for _, item := range page.Items {
		if item.URL != "" && item.URL == strings.TrimRight(address, "/") {
			if id != "" || item.ID == "" {
				return "", errors.New("ambiguous Town connection")
			}
			id = item.ID
		}
	}
	if id == "" {
		return "", errors.New("use an exact registered Downtown URL")
	}
	return id, nil
}

// TownDocument 查询服务详情，service_id 为空时返回整个 OpenAPI 文档。
func (c *Client) TownDocument(ctx context.Context, downtown_id, service_id string) (json.RawMessage, error) {
	if c.local == nil || downtown_id == "" {
		return nil, errors.New("local Town connection required")
	}
	method := "town.openapi"
	input := map[string]any{"downtown_id": downtown_id}
	if service_id != "" {
		method = "town.service"
		input["service_id"] = service_id
	}
	return c.local.request(ctx, method, input, nil)
}

// CallTown 只提交一次。EOF 前失败时即使 open 没有回复，也以原请求 ID 取消。
func (c *Client) CallTown(ctx context.Context, downtown_id, service_id, action_id string, raw_input *string, out io.Writer) (int, error) {
	if c.local == nil || downtown_id == "" || service_id == "" || action_id == "" || out == nil {
		return 0, errors.New("invalid Town call")
	}
	for _, method := range []string{"town.call.open", "town.call.next", "town.call.cancel"} {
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
	input := map[string]any{"request_id": request_id, "downtown_id": downtown_id, "service_id": service_id, "action_id": action_id}
	if raw_input != nil {
		input["raw_input"] = *raw_input
	}
	lease := map[string]any{"request_id": request_id, "downtown_id": downtown_id}
	complete := false
	defer func() {
		if !complete {
			cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, _ = c.local.request(cleanup, "town.call.cancel", lease, nil)
		}
	}()
	open_ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	raw, err := c.local.request(open_ctx, "town.call.open", input, nil)
	cancel()
	if err != nil {
		return 0, err
	}
	var response struct {
		// Request 必须匹配本次提交。
		Request string `json:"request_id"`
		// Town 必须匹配选定连接。
		Town string `json:"downtown_id"`
		// Handle 只供后续读取与取消。
		Handle string `json:"handle"`
		// Status 是远端 HTTP 状态码，非 2xx 也应读完正文。
		Status int `json:"status"`
	}
	if json.Unmarshal(raw, &response) != nil || response.Request != request_id || response.Town != downtown_id || response.Handle == "" || response.Status < 100 || response.Status > 599 {
		return 0, errors.New("invalid Town response lease")
	}
	lease["handle"] = response.Handle
	for {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		raw, err := c.local.request(ctx, "town.call.next", lease, nil)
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
