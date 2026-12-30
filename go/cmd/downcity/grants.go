// City Token 的本机管理流程。只有签发结果允许展示一次明文，写操作不重试。
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
)

// 每条命令使用独立的数据根、终端和输出格式。
type grant_session struct {
	// 当前命令的本地 City 根，空字符串使用默认根。
	root string
	// 仅在输入和输出都是终端时读取。
	reader *bufio.Reader
	// 脚本要求单行 JSON。
	compact bool
}

func grant_operation(name string, pos []string, opts map[string]any) int {
	root, _ := opts["root"].(string)
	s := grant_session{root, bufio.NewReader(os.Stdin), opts["json"] == true}
	if err := s.run(name, pos, opts); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}
func (s grant_session) ask(prompt, initial string) (string, error) {
	if !term_input() {
		return "", errors.New("Missing arguments: use an interactive terminal or provide complete options")
	}
	fmt.Fprint(os.Stderr, prompt)
	if initial != "" {
		fmt.Fprintf(os.Stderr, " [%q]", initial)
	}
	fmt.Fprint(os.Stderr, ": ")
	line, err := s.reader.ReadString('\n')
	if err != nil || strings.ContainsRune(line, '\x1b') {
		return "", errors.New("Token operation cancelled")
	}
	line = strings.TrimSpace(line)
	if line == "" {
		line = initial
	}
	return line, nil
}
func (s grant_session) confirm(prompt string) (bool, error) {
	line, err := s.ask(prompt+" [y/N]", "")
	return strings.EqualFold(line, "y") || strings.EqualFold(line, "yes"), err
}
func (s grant_session) display(data any) error {
	enc := json.NewEncoder(os.Stdout)
	if !s.compact {
		enc.SetIndent("", "  ")
	}
	return enc.Encode(data)
}

// 白名单过滤，列表、更新、连接码不含凭据字段。
func grant_summary(row map[string]any) map[string]any {
	out := map[string]any{}
	for _, k := range strings.Fields("token_id name all_agents agent_ids permissions grants expires_at last_used_at created_at updated_at") {
		if v, ok := row[k]; ok {
			out[k] = v
		}
	}
	return out
}
func (s grant_session) list() ([]map[string]any, error) {
	var rows []map[string]any
	if err := s.call("config.token.list", map[string]any{}, &rows); err != nil {
		return nil, err
	}
	for i, row := range rows {
		rows[i] = grant_summary(row)
	}
	return rows, nil
}
func (s grant_session) select_token(id string) (map[string]any, error) {
	if id != "" {
		var row map[string]any
		if err := s.call("config.token.get", map[string]any{"token_id": id}, &row); err != nil {
			return nil, err
		}
		if row["token_id"] != id {
			return nil, errors.New("Invalid City Token summary")
		}
		return grant_summary(row), nil
	}
	if !term_input() {
		return nil, errors.New("Missing token_id: use an interactive terminal or provide a token_id")
	}
	rows, err := s.list()
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, errors.New("No City Tokens; run city token create")
	}
	for i, row := range rows {
		b, _ := json.Marshal(row)
		fmt.Fprintf(os.Stderr, "%d  %s\n", i+1, b)
	}
	line, err := s.ask("选择 City Token 序号", "")
	if err != nil {
		return nil, err
	}
	n, err := strconv.Atoi(line)
	if err != nil || n < 1 || n > len(rows) {
		return nil, errors.New("Invalid Token selection")
	}
	return rows[n-1], nil
}
func (s grant_session) run(name string, pos []string, opts map[string]any) error {
	if name == "token" {
		answer, err := s.ask("City Token 管理：1 创建  2 查看  3 修改  4 撤销  5 返回", "5")
		if err != nil {
			return err
		}
		switch answer {
		case "1":
			name = "token create"
		case "2":
			name = "token list"
		case "3":
			name = "token update"
		case "4":
			name = "token delete"
		case "5":
			return nil
		default:
			return errors.New("Invalid Token operation")
		}
	}
	var previous map[string]any
	var id, address string
	var err error
	switch name {
	case "remote show", "remote configure":
		return s.remote(name, opts)
	case "remote code":
		address, err = s.address(opts)
		if err != nil {
			return err
		}
	case "token list":
		rows, err := s.list()
		if err != nil {
			return err
		}
		return s.display(rows)
	case "token update", "token delete":
		if len(pos) > 0 {
			id = pos[0]
			if strings.TrimSpace(id) == "" {
				return errors.New("Missing token_id")
			}
		}
		previous, err = s.select_token(id)
		if err != nil {
			return err
		}
		selected, _ := previous["token_id"].(string)
		if selected == "" {
			return errors.New("Invalid City Token summary")
		}
		if name == "token delete" {
			if id == "" {
				yes, err := s.confirm(fmt.Sprintf("撤销 %q (%q)？连接将失去授权。", previous["name"], selected))
				if err != nil || !yes {
					return err
				}
			}
			if err := s.call("config.token.remove", map[string]any{"token_id": selected}, nil); err != nil {
				return err
			}
			return s.display(map[string]string{"deleted": selected})
		}
	case "token create":
	default:
		return errors.New("Unknown grant operation")
	}
	config, interactive, err := s.collect(opts, previous)
	if err != nil {
		return err
	}
	if interactive || (previous != nil && id == "") {
		preview := grant_summary(previous)
		for k, v := range config {
			preview[k] = v
		}
		b, _ := json.MarshalIndent(preview, "", "  ")
		fmt.Fprintln(os.Stderr, string(b))
		if config["all_agents"] == true {
			fmt.Fprintln(os.Stderr, "授权全部现有和未来 Agents")
		}
		yes, err := s.confirm("确认以上授权？")
		if err != nil {
			return err
		}
		if !yes {
			return errors.New("Token operation cancelled")
		}
	}
	method := "config.token.create"
	input := map[string]any{"config": config}
	if previous != nil {
		method = "config.token.update"
		input["token_id"] = previous["token_id"]
	}
	var row map[string]any
	if err := s.call(method, input, &row); err != nil {
		return err
	}
	summary := grant_summary(row)
	if previous != nil {
		return s.display(summary)
	}
	token, _ := row["token"].(string)
	if token == "" {
		return errors.New("Missing issued credential; verify City Token list before proceeding")
	}
	if name == "remote code" {
		return s.code(address, token, summary)
	}
	summary["token"] = token
	if err := s.display(summary); err != nil {
		return err
	}
	if !s.compact {
		fmt.Println("Bearer Token 只显示这一次，请立即安全保存。")
	}
	return nil
}
