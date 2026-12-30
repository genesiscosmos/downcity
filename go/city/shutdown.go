// 本机停止协议：只请求已握手的实例退出，后继实例即使复用相同目录也不接收停止请求。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"time"
)

// StopLocal 发送一次请求，等待该实例注销。连接中断或响应异常时不重试。
func (c *Client) StopLocal(ctx context.Context) error {
	h := c.local
	if h == nil || h.registry == "" {
		return errors.New("stop requires a verified local City")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	raw, err := h.request(ctx, "city.stop", map[string]any{}, nil)
	if err != nil {
		return err
	}
	var reply struct {
		// Accepted 表示宿主已同意退出，仍需确认实例注销。
		Accepted bool `json:"accepted"`
	}
	if json.Unmarshal(raw, &reply) != nil || !reply.Accepted {
		return errors.New("City did not confirm shutdown")
	}
	wait, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	tick := time.NewTicker(50 * time.Millisecond)
	defer tick.Stop()
	for {
		data, err := os.ReadFile(h.registry)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		var current host
		if json.Unmarshal(data, &current) != nil || current.Root != h.Root || current.Instance == "" {
			return errors.New("cannot confirm City shutdown")
		}
		if current.Instance != h.Instance {
			return nil
		}
		select {
		case <-wait.Done():
			return wait.Err()
		case <-tick.C:
		}
	}
}
