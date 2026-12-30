// 本机管理传输：复用 ResourceClient 的在线/离线选择和设置仓库的原子更新。
// stdin 为单独的 JSON 管道，stdout 不直连终端，避免签发结果意外泄漏。
package main

import "errors"

func (s grant_session) call(method string, input map[string]any, out any) error {
	switch method {
	case "agent.list", "config.token.list", "config.token.get", "config.token.create", "config.token.update", "config.token.remove", "remote.read", "remote.update", "remote.url":
	default:
		return errors.New("Unsupported City grant request")
	}
	return local_resource(s.root, method, input, out)
}
