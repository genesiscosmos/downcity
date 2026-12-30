//go:build !unix && !windows

// 非 Unix 平台交由 Runtime 的认证管理通道处理。
package city

import (
	"context"
	"net"
	"time"
)

func verify_endpoint(*host, string) error { return ErrPlatform }

func (h *host) dial_endpoint(ctx context.Context) (net.Conn, error) {
	return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, "unix", h.Endpoint)
}
