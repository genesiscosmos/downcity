// 会话命令的本地边界：验证文件、处理请求标识，只向 City 传输公开参数。
package main

import (
	"context"
	"crypto/rand"
	"downcity.local/go/city"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

const file_limit = 180 * 1024

// 删除操作和请求回执统一使用 SDK 接受的 UUID v4，禁止使用无分隔符的随机串。
func new_id() string {
	var id [16]byte
	rand.Read(id[:])
	id[6] = id[6]&15 | 64
	id[8] = id[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:])
}

func session(ctx context.Context, c *city.Client, o options) (any, error) {
	v := o.values
	r := city.SessionRef{Agent: v["agent"], ID: o.id, Type: v["type"]}
	method := strings.ReplaceAll(strings.TrimPrefix(o.name, "session "), "-", "_")
	switch method {
	case "get":
		return c.Session(ctx, r)
	case "list", "history":
		q := url.Values{}
		for _, k := range []string{"kind", "limit", "query", "cursor", "before-sequence"} {
			if s := v[k]; s != "" {
				q.Set(strings.ReplaceAll(k, "-", "_"), s)
			}
		}
		return c.SessionPage(ctx, r, v["archived"] != "", q)
	case "create":
		if (r.Type == "work") != (v["workspace"] != "") {
			return nil, errors.New("only work sessions require --workspace")
		}
		return c.CreateSession(ctx, r, v["workspace"])
	case "archive":
		return c.Archive(ctx, r)
	case "restore":
		return c.Restore(ctx, r, v["archived-at"])
	case "stop":
		return c.SessionStop(ctx, r, v["turn-id"])
	case "retry":
		return c.SessionRetry(ctx, r, v["message-id"], v["error-part-id"])
	case "fork":
		var title *string
		if name := v["title"]; name != "" {
			title = &name
		}
		return c.SessionFork(ctx, r, v["message-id"], title)
	case "read_file":
		file, err := c.SessionReadFile(ctx, r, v["message-id"], v["part-id"])
		if err != nil {
			return nil, err
		}
		return save_file(v["output"], file.ContentBase64)
	case "receipt":
		receipt, err := c.SessionReceipt(ctx, r, v["request-id"])
		if err != nil {
			return nil, err
		}
		return struct {
			// SessionReceiptResult 保留服务端公开的受理状态和地址。
			city.SessionReceiptResult
			// Result 与 CityAPI 一致，回执不得携带会话正文。
			Result json.RawMessage `json:"result"`
		}{SessionReceiptResult: receipt}, nil
	case "send":
		request_id := v["request-id"]
		if request_id == "" {
			request_id = new_id()
		}
		var value any
		var err error
		if len(o.files) > 0 {
			files, read_err := attachments(o.files)
			if read_err != nil {
				return nil, read_err
			}
			value, err = c.SessionSendFiles(ctx, r, v["message"], files, request_id)
		} else {
			value, err = c.SessionSend(ctx, r, v["message"], request_id)
		}
		if err != nil {
			var failure *city.ManagementError
			if errors.As(err, &failure) && failure.ExitCode == 8 {
				return nil, err
			}
			return nil, fmt.Errorf("submission unconfirmed; check session receipt with --request-id %q before retrying: %w", request_id, err)
		}
		return value, nil
	default:
		return nil, errors.New("unknown session command")
	}
}

func attachments(paths []string) ([]city.SessionSendFilesFilesItem, error) {
	if len(paths) > 8 {
		return nil, errors.New("maximum 8 attachments")
	}
	remaining := file_limit
	var result []city.SessionSendFilesFilesItem
	for _, path := range paths {
		info, err := os.Lstat(path)
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > int64(remaining) {
			return nil, errors.New("expected nonempty regular files, maximum total 180 KiB")
		}
		file, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		data, err := io.ReadAll(io.LimitReader(file, int64(remaining+1)))
		file.Close()
		if err != nil {
			return nil, err
		}
		if len(data) != int(info.Size()) {
			return nil, errors.New("attachment size changed")
		}
		remaining -= len(data)
		result = append(result, city.SessionSendFilesFilesItem{Name: filepath.Base(path), ContentBase64: base64.StdEncoding.EncodeToString(data)})
	}
	return result, nil
}

// 目标必须由用户明确指定；绝不使用响应中的路径或覆盖已有文件。
func save_file(path, content string) (any, error) {
	data, err := base64.StdEncoding.Strict().DecodeString(content)
	if err != nil || len(data) == 0 || len(data) > file_limit {
		return nil, errors.New("invalid attachment")
	}
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	_, write_err := out.Write(data)
	if err := errors.Join(write_err, out.Close()); err != nil {
		os.Remove(path)
		return nil, err
	}
	return map[string]any{"path": path, "bytes": len(data)}, nil
}
