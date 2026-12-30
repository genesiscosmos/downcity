// 交互目录在当前终端运行。只通过本程序的固定参数执行查询，避免将输入解释为 shell。
package main

import (
	"bufio"
	"fmt"
	"golang.org/x/term"
	"os"

	"strings"
)

func term_input() bool {
	return term.IsTerminal(int(os.Stdin.Fd())) && term.IsTerminal(int(os.Stdout.Fd()))
}
func menu() int {
	reader := bufio.NewReader(os.Stdin)
	ask := func(prompt string) string {
		fmt.Print(prompt)
		line, err := reader.ReadString('\n')
		if err != nil {
			return ""
		}
		return strings.TrimSpace(line)
	}
	for {
		fmt.Println(localize("\nDowncity    1 Agent    2 工作区    3 会话    4 群组    5 模块    6 目标    7 管理    q 退出", "\nDowncity    1 Agent    2 Workspace    3 Session    4 Group    5 Block    6 Target    7 Manage    q Quit"))
		var args []string
		switch ask("> ") {
		case "", "q", "Q":
			return 0
		case "1":
			args = []string{"agent", "list"}
		case "2":
			args = []string{"workspace", "list"}
		case "3":
			agent := ask("Agent ID: ")
			if agent == "" {
				continue
			}
			kind := ask("chat / work [chat]: ")
			if kind == "" {
				kind = "chat"
			}
			id := ask("Session ID（留空列出会话）: ")
			args = []string{"session", "list"}
			if id != "" {
				args = []string{"session", "history", id}
			}
			args = append(args, "--agent", agent, "--type", kind)
		case "4":
			args = []string{"group", "list"}
		case "5":
			args = []string{"block", "list"}
		case "6":
			args = []string{"target", "list"}
		case "7":
			args = []string{"agent"}
		default:
			continue
		}
		if err := menu_command(args...); err != nil {
			fmt.Fprintln(os.Stderr, err)
		}
	}
}
