// 本机 SDK 请求的传输与结果校验。凭据只通过标准输入发送；禁止将子进程诊断直接展示或失败后重放。
package main

import (
	"bytes"
	"context"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"time"
)

type resource_reply struct {
	// Data 为资源持有者返回的原始 JSON，数字及空值不经类型转换。
	Data json.RawMessage `json:"data"`
	// Meta 表示本次读取所见的根目录、宿主与来源。
	Meta json.RawMessage `json:"meta"`
	// Failure 只保留稳定错误类别与重试提示，不含服务端正文。
	Failure *city.ManagementError `json:"error"`
}

func call_resource(root, method string, input any, timeout_ms int64) (resource_reply, error) {
	var reply resource_reply
	entry, err := runtime_entry("NativeResources.js")
	if err != nil {
		return reply, err
	}
	root, err = data_root(root)
	if err != nil {
		return reply, err
	}
	request := map[string]any{"method": method, "input": input}
	if timeout_ms > 0 {
		request["timeout_ms"] = timeout_ms
	}
	body, err := json.Marshal(request)
	if err != nil {
		return reply, err
	}
	cmd := exec.Command("node", entry)
	cmd.Stdin = bytes.NewReader(body)
	cmd.Env = append(os.Environ(), "DC_PLATFORM_ROOT="+root, "DOWNCITY_URL=", "DOWNCITY_TOKEN=")
	data, err := cmd.Output()
	if err != nil {
		return reply, errors.New("City request unconfirmed: " + method)
	}
	if json.Unmarshal(data, &reply) != nil || reply.Failure == nil && len(reply.Data) == 0 {
		return resource_reply{}, errors.New("Invalid City response: " + method)
	}
	if reply.Failure != nil {
		return reply, reply.Failure
	}
	return reply, nil
}
func local_resource(root, method string, input, out any) error {
	reply, err := call_resource(root, method, input, 0)
	if err != nil {
		return err
	}
	if out != nil && json.Unmarshal(reply.Data, out) != nil {
		return errors.New("Invalid City response: " + method)
	}
	return nil
}

// 只在发现阶段确认没有本机宿主时才让 SDK 获取离线租约。握手后固定实例，任何错误都不切换数据来源。
func directory_resource(root, method string, input map[string]any, timeout_ms int64) (resource_reply, error) {
	var reply resource_reply
	root, err := data_root(root)
	if err != nil {
		return reply, err
	}
	if timeout_ms == 0 {
		timeout_ms = 30000
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeout_ms)*time.Millisecond)
	defer cancel()
	discovery, stop := context.WithTimeout(ctx, 5*time.Second)
	client, err := city.Local(discovery, root)
	stop()
	if errors.Is(err, city.ErrNoHost) || errors.Is(err, city.ErrPlatform) {
		return call_resource(root, method, input, timeout_ms)
	}
	if err != nil {
		return reply, err
	}
	status, err := client.Status()
	if err != nil {
		return reply, err
	}
	if method == "status" {
		reply.Data, err = json.Marshal(status)
	} else {
		reply.Data, err = client.Manage(ctx, method, input)
	}
	reply.Meta, _ = json.Marshal(map[string]any{"root_path": root, "source": "host", "host": map[string]any{"owner": status["owner"], "instance_id": status["instance_id"]}, "observed_at": time.Now().UTC()})
	return reply, err
}
