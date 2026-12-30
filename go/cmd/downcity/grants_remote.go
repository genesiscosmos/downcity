// 远程发布设置仅修改保存值。连接码只封装本次新签发的凭据。
package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"
)

func (s grant_session) address(opts map[string]any) (string, error) {
	raw, ok := opts["public_url"].(string)
	if !ok {
		var saved map[string]any
		if err := s.call("remote.read", map[string]any{}, &saved); err != nil {
			return "", err
		}
		raw, _ = saved["public_url"].(string)
	}
	if raw == "" {
		return "", errors.New("Configure city remote configure --public-url <url> or provide city remote code --public-url <url>; no active binding is assumed")
	}
	var url string
	if err := s.call("remote.url", map[string]any{"url": raw}, &url); err != nil || url == "" {
		return "", errors.New("Invalid City connection address or unavailable runtime")
	}
	return url, nil
}
func (s grant_session) remote(name string, opts map[string]any) error {
	if opts["public_url"] != nil && opts["clear_public_url"] == true {
		return errors.New("--public-url and --clear-public-url are mutually exclusive")
	}
	if opts["allowed_origins"] != nil && opts["clear_allowed_origins"] == true {
		return errors.New("--allowed-origins and --clear-allowed-origins are mutually exclusive")
	}
	update := map[string]any{}
	if opts["public_url"] != nil || opts["clear_public_url"] == true {
		update["public_url"] = opts["public_url"]
	}
	if opts["clear_allowed_origins"] == true {
		update["allowed_origins"] = []string{}
	}
	if raw, ok := opts["allowed_origins"].(string); ok {
		values := strings.Split(raw, ",")
		for _, v := range values {
			if strings.TrimSpace(v) == "" {
				return errors.New("Use --clear-allowed-origins to clear origins")
			}
		}
		update["allowed_origins"] = values
	}
	var saved map[string]any
	if len(update) == 0 {
		if name != "remote show" && !term_input() {
			return errors.New("Missing arguments: use an interactive terminal or provide complete options")
		}
		if err := s.call("remote.read", map[string]any{}, &saved); err != nil {
			return err
		}
		if name == "remote show" {
			return s.display(saved)
		}
		old, _ := saved["public_url"].(string)
		url, err := s.ask("City 公开 URL（- 清空）", old)
		if err != nil {
			return err
		}
		origins, err := s.ask("允许的浏览器 Origins（逗号分隔，- 清空）", strings.Join(grant_ids(saved["allowed_origins"]), ","))
		if err != nil {
			return err
		}
		update["public_url"] = nil
		if url != "" && url != "-" {
			update["public_url"] = url
		}
		update["allowed_origins"] = []string{}
		if origins != "" && origins != "-" {
			update["allowed_origins"] = strings.Split(origins, ",")
		}
	}
	// 仓库在同一事务内规范化 URL、校验所有来源并合并指定字段。
	if err := s.call("remote.update", update, &saved); err != nil {
		return err
	}
	saved["restart_required"] = true
	if err := s.display(saved); err != nil {
		return err
	}
	if !s.compact {
		fmt.Println("配置已保存；需显式重启 CLI City 后生效（city off，然后 city on，重新提供所需的监听参数）。")
	}
	return nil
}
func (s grant_session) code(address, token string, summary map[string]any) error {
	if len(token) > 8192 || strings.IndexFunc(token, unicode.IsSpace) >= 0 {
		return errors.New("Invalid City connection credential")
	}
	body, err := json.Marshal(struct {
		// 经过 City URL 规范化的目标地址。
		URL string `json:"url"`
		// 本次签发的一次性明文，仅用于生成连接码。
		Token string `json:"token"`
	}{address, token})
	if err != nil {
		return err
	}
	code := "citycode:" + base64.RawURLEncoding.EncodeToString(body)
	if len(code) > 32768 {
		return errors.New("City connection information is too long")
	}
	if s.compact {
		summary["url"] = address
		summary["code"] = code
		return s.display(summary)
	}
	_, err = fmt.Printf("%s\n连接码包含访问凭据，只显示这一次；请安全保存。撤销：city token delete %s\n", code, summary["token_id"])
	return err
}
