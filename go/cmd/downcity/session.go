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
	}
	args := map[string]any{}
	for _, k := range []string{"message-id", "turn-id", "error-part-id", "request-id", "part-id", "title"} {
		if s := v[k]; s != "" {
			args[strings.ReplaceAll(k, "-", "_")] = s
		}
	}
	if method == "send" {
		if len(o.files) > 0 {
			files, err := attachments(o.files)
			if err != nil {
				return nil, err
			}
			args["files"] = files
			args["text"] = v["message"]
			method = "send_files"
		} else {
			args["message"] = v["message"]
		}
		if args["request_id"] == nil {
			args["request_id"] = new_id()
		}
	}
	value, err := c.SessionCommand(ctx, r, method, args)
	if err != nil && o.name == "session send" {
		var failure *city.ManagementError
		if errors.As(err, &failure) && failure.ExitCode == 8 {
			return nil, err
		}
		return nil, fmt.Errorf("submission unconfirmed; check session receipt with --request-id %q before retrying: %w", args["request_id"], err)
	}
	if err != nil || method != "read_file" {
		return value, err
	}
	return save_file(v["output"], value)
}

func attachments(paths []string) ([]map[string]string, error) {
	if len(paths) > 8 {
		return nil, errors.New("maximum 8 attachments")
	}
	remaining := file_limit
	var result []map[string]string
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
		result = append(result, map[string]string{"name": filepath.Base(path), "content_base64": base64.StdEncoding.EncodeToString(data)})
	}
	return result, nil
}

// 目标必须由用户明确指定；绝不使用响应中的路径或覆盖已有文件。
func save_file(path string, value json.RawMessage) (any, error) {
	var file map[string]string
	if err := json.Unmarshal(value, &file); err != nil {
		return nil, err
	}
	data, err := base64.StdEncoding.Strict().DecodeString(file["content_base64"])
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
