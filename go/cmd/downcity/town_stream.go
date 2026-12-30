// 离线 Town 的响应只能在持有租约的 SDK 进程中读取。Go 逐帧验证并写入用户指定的输出。
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"time"
)

func stream_town(ctx context.Context, root, address, service, action string, raw *string, out io.Writer) (int, error) {
	entry, err := runtime_entry("NativeTownStream.js")
	if err != nil {
		return 0, err
	}
	root, err = data_root(root)
	if err != nil {
		return 0, err
	}
	input := map[string]any{"address": address, "service_id": service, "action_id": action}
	if raw != nil {
		input["raw_input"] = *raw
	}
	body, err := json.Marshal(input)
	if err != nil {
		return 0, err
	}
	lifetime, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(lifetime, "node", entry)
	cmd.Stdin = bytes.NewReader(body)
	cmd.Env = append(os.Environ(), "DC_PLATFORM_ROOT="+root, "DOWNCITY_URL=", "DOWNCITY_TOKEN=")
	cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
	cmd.WaitDelay = 5 * time.Second
	pipe, err := cmd.StdoutPipe()
	if err != nil {
		return 0, err
	}
	if err = cmd.Start(); err != nil {
		return 0, err
	}
	status, err := read_stream(pipe, out)
	if err != nil {
		pipe.Close()
		cancel()
	}
	wait := cmd.Wait()
	if err != nil {
		return 0, err
	}
	return status, wait
}
func read_stream(pipe io.Reader, out io.Writer) (int, error) {
	frames := bufio.NewScanner(pipe)
	frames.Buffer(nil, 96<<10)
	status := 0
	done := false
	invalid := errors.New("invalid Town stream")
	for frames.Scan() {
		var frame struct {
			// Status 为首帧 HTTP 状态码。
			Status int `json:"status"`
			// Data 是不超过 64 KiB 的响应块。
			Data *string `json:"data"`
			// Done 在 SDK 释放租约后置位。
			Done bool `json:"done"`
		}
		if done || json.Unmarshal(frames.Bytes(), &frame) != nil {
			return 0, invalid
		}
		switch {
		case status == 0:
			if frame.Status < 100 || frame.Status > 599 || frame.Done || frame.Data != nil {
				return 0, invalid
			}
			status = frame.Status
		case frame.Status != 0:
			return 0, invalid
		case frame.Done && frame.Data == nil:
			done = true
		case !frame.Done && frame.Data != nil:
			data, err := base64.StdEncoding.DecodeString(*frame.Data)
			if err != nil || len(data) > 64<<10 {
				return 0, invalid
			}
			n, err := out.Write(data)
			if err != nil {
				return 0, err
			}
			if n != len(data) {
				return 0, io.ErrShortWrite
			}
		default:
			return 0, invalid
		}
	}
	if !done || frames.Err() != nil {
		return 0, invalid
	}
	return status, nil
}
