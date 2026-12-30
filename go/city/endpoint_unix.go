//go:build unix

// Unix 管理连接只使用当前用户专属目录中的套接字。
package city

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

func verify_endpoint(h *host, _ string) error {
	dir := filepath.Join(os.TempDir(), fmt.Sprintf("downcity-management-%d", os.Getuid()))
	if h.Endpoint != filepath.Join(dir, h.Root[:16]+"-"+h.Instance[:8]+".sock") || filepath.Dir(h.Endpoint) != dir {
		return errors.New("unexpected management socket")
	}
	for _, path := range []string{dir, h.Endpoint} {
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		stat, ok := info.Sys().(*syscall.Stat_t)
		if !ok || int(stat.Uid) != os.Getuid() || (path == dir && (!info.IsDir() || info.Mode().Perm()&0077 != 0)) || (path != dir && info.Mode()&os.ModeSocket == 0) {
			return errors.New("invalid management socket owner or mode")
		}
	}
	return nil
}

func (h *host) dial_endpoint(ctx context.Context) (net.Conn, error) {
	return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, "unix", h.Endpoint)
}
