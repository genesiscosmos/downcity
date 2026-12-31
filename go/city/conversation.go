// 本机对话执行只使用已握手的管理端点。会话地址、幂等编号与等待时间随每次提交一起发送。
package city

import (
	"context"
	"encoding/json"
	"errors"
	"time"
)

// ManagementError 保留管理协议定义的失败类别和退出码，不透传可能携带凭据的宿主诊断。
type ManagementError struct {
	// Code 是宿主发回的稳定错误类别。
	Code string `json:"code"`
	// ExitCode 是命令进程使用的业务退出码。
	ExitCode int `json:"exit_code"`
	// Retryable 供调用者决定下一步，不触发自动重试。
	Retryable bool `json:"retryable"`
}

func (e *ManagementError) Error() string { return "City: " + e.Code }

// Conversation 固定一次命令所选择的执行上下文；宿主在写入前再次核验归属。
type Conversation struct {
	// Ref 包含 Agent、会话类型和会话 ID。
	Ref SessionRef
	// Workspace 为登记的工作区标识，不能使用路径代替。
	Workspace string
	// Kind 为创建时确认的用途，不随单次消息而修改。
	Kind string
}

// SubmitLocal 发送一条文本消息。wait=0 仅等待接收回执，正值等待最终结果。
func (c *Client) SubmitLocal(ctx context.Context, target Conversation, message, request_id string, wait time.Duration) (json.RawMessage, error) {
	if c.local == nil || target.Workspace == "" || target.Kind == "" || target.Ref.ID == "" || request_id == "" || wait < 0 {
		return nil, errors.New("incomplete local conversation")
	}
	input := target.Ref.address()
	input["expected_kind"] = target.Kind
	input["expected_workspace_id"] = target.Workspace
	input["message"] = message
	input["request_id"] = request_id
	if wait == 0 {
		input["no_wait"] = true
	} else {
		input["wait_timeout_ms"] = wait.Milliseconds()
	}
	ctx, cancel := context.WithTimeout(ctx, wait+15*time.Second)
	defer cancel()
	return c.submit_message(ctx, input)
}

// 普通命令与交互聊天共用同一条提交路径；回执查询只携带会话地址和本次请求号。
func (c *Client) submit_message(ctx context.Context, input map[string]any) (json.RawMessage, error) {
	request_id, _ := input["request_id"].(string)
	if request_id == "" {
		return nil, errors.New("request ID required")
	}
	result, err := c.local.request(ctx, "session.send", input, nil)
	if err == nil {
		return result, nil
	}
	return recover_submission(ctx, request_id, err, func(check context.Context) (json.RawMessage, error) {
		address := map[string]any{"request_id": request_id}
		for _, key := range []string{"agent", "type", "session_id"} {
			if value, ok := input[key]; ok {
				address[key] = value
			}
		}
		return c.local.request(check, "session.receipt", address, nil)
	})
}

// 提交超时后最多只读核对一次，不重发正文或附件。主动取消时立即把控制权交回调用者。
func recover_submission(ctx context.Context, request_id string, cause error, lookup func(context.Context) (json.RawMessage, error)) (json.RawMessage, error) {
	if request_id == "" || errors.Is(ctx.Err(), context.Canceled) {
		return nil, cause
	}
	var failure *ManagementError
	if errors.As(cause, &failure) && failure.ExitCode != 5 && failure.ExitCode != 7 {
		return nil, cause
	}
	check, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	raw, err := lookup(check)
	var receipt struct {
		// Request 必须精确对应刚提交的一次请求。
		Request string `json:"request_id"`
		// Accepted 表示宿主已经接收请求。
		Accepted bool `json:"accepted"`
		// Completed 仅在本次执行已有最终结果时为真。
		Completed bool `json:"completed"`
		// Result 是执行终态，缺少成功标记不能推断成功。
		Result struct {
			// Success 区分执行成功、失败与未提供状态。
			Success *bool `json:"success"`
		} `json:"result"`
	}
	if err != nil || json.Unmarshal(raw, &receipt) != nil || receipt.Request != request_id || !receipt.Accepted || !receipt.Completed || receipt.Result.Success == nil {
		return nil, cause
	}
	if !*receipt.Result.Success {
		return nil, &ManagementError{Code: "turn_failed", ExitCode: 8}
	}
	return raw, nil
}
