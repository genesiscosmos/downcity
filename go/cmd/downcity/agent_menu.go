// 本机 Agent 管理器。目录只读选择和变更分离；进入操作后由对应命令再次验证目标和授权。
package main

import (
	"bufio"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

func menu_command(args ...string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, append([]string{"--lang", cli_language}, args...)...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}
func menu_ask(reader *bufio.Reader, prompt string) string {
	fmt.Print(prompt)
	line, err := reader.ReadString('\n')
	if err != nil {
		return ""
	}
	return strings.TrimSpace(line)
}
func menu_agents() ([]city.Agent, error) {
	reply, err := directory_resource("", "agent.list", map[string]any{}, 15000)
	if err != nil {
		return nil, err
	}
	var result struct {
		// Items 是本机目录的 Agent 概览，未加载也可查看和管理。
		Items []struct {
			// ID 为配置标识，不使用名称代替。
			ID string `json:"agent_id"`
			// Name 是 Agent 的展示名。
			Name string `json:"name"`
		} `json:"items"`
	}
	if err := json.Unmarshal(reply.Data, &result); err != nil {
		return nil, err
	}
	agents := make([]city.Agent, 0, len(result.Items))
	for _, row := range result.Items {
		if row.ID == "" {
			return nil, errors.New("invalid agent identity")
		}
		agents = append(agents, city.Agent{ID: row.ID, Name: row.Name})
	}
	return agents, nil
}
func agent_menu() int {
	reader := bufio.NewReader(os.Stdin)
	for {
		agents, err := menu_agents()
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		fmt.Print("\nAgents\n")
		for i, a := range agents {
			fmt.Printf("%d  %s · %s\n", i+1, terminal_text(a.Name), terminal_text(a.ID))
		}
		choice := menu_ask(reader, localize("n 新建   b 模块   e 环境变量   t 令牌   h 帮助   q 返回\n> ", "n New   b Blocks   e Env   t Tokens   h Help   q Back\n> "))
		switch choice {
		case "", "q":
			return 0
		case "h":
			usage("")
		case "b":
			menu_command("block", "list")
		case "e":
			menu_command("env")
		case "t":
			menu_command("token")
		case "n":
			if name := menu_ask(reader, localize("名称: ", "Name: ")); name != "" && !strings.HasPrefix(name, "-") {
				menu_command("agent", "create", "--name", name)
			}
		default:
			i, err := strconv.Atoi(choice)
			if err != nil || i < 1 || i > len(agents) {
				continue
			}
			id := agents[i-1].ID
			if strings.HasPrefix(id, "-") {
				continue
			}
			switch menu_ask(reader, localize("1 聊天   2 工作   3 详情   4 修改名称   5 删除   q 返回\n> ", "1 Chat   2 Work   3 Details   4 Rename   5 Delete   q Back\n> ")) {
			case "1":
				menu_command("agent", "chat", id, "--type", "chat")
			case "2":
				menu_command("workspace", "list")
				if workspace := menu_ask(reader, "Workspace ID: "); workspace != "" && !strings.HasPrefix(workspace, "-") {
					menu_command("agent", "chat", id, "--type", "work", "--workspace", workspace)
				}
			case "3":
				menu_command("agent", "get", id)
			case "4":
				if name := menu_ask(reader, localize("名称: ", "Name: ")); name != "" && !strings.HasPrefix(name, "-") {
					menu_command("agent", "update", id, "--name", name)
				}
			case "5":
				menu_command("agent", "delete", id)
			}
		}
	}
}
