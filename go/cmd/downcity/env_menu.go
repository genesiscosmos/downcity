// Env 终端交互。菜单只展示键名，读取值时关闭回显；不将密码传递给命令行参数。
package main

import (
	"bufio"
	"errors"
	"fmt"
	"golang.org/x/term"
	"maps"
	"os"
	"slices"
	"strconv"
	"strings"
)

func env_ask(prompt string) string {
	fmt.Print(prompt)
	line, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil {
		return ""
	}
	return strings.TrimSpace(line)
}

func env_choose(title string, choices []string) int {
	fmt.Println(title)
	for i, label := range choices {
		fmt.Printf("%d  %s\n", i+1, label)
	}
	for {
		text := env_ask("q Back > ")
		if text == "" || strings.EqualFold(text, "q") {
			return -1
		}
		if n, err := strconv.Atoi(text); err == nil && n > 0 && n <= len(choices) {
			return n - 1
		}
	}
}

func (t env_target) menu() error {
	switch env_choose("Select Env scope", []string{"Global", "Agent Workspace"}) {
	case -1:
		return nil
	case 1:
		var list struct {
			// Agent 目录，菜单仅使用身份和加载状态。
			Items []struct {
				// 稳定 Agent ID，选中后重新验证。
				ID string `json:"agent_id"`
				// 用户配置的显示名称。
				Name string
				// 已加载的 Agent 排在前面。
				State string `json:"runtime_state"`
			}
		}
		if err := t.resource("agent.list", map[string]string{}, &list); err != nil {
			return err
		}
		if len(list.Items) == 0 {
			return errors.New("No registered agents")
		}
		var labels, ids []string
		for _, loaded := range []bool{true, false} {
			for _, item := range list.Items {
				if (item.State == "loaded") != loaded {
					continue
				}
				label := item.ID
				if item.Name != "" && item.Name != item.ID {
					label = item.Name + " · " + item.ID
				}
				labels = append(labels, label)
				ids = append(ids, item.ID)
			}
		}
		n := env_choose("Agent", labels)
		if n < 0 {
			return nil
		}
		if err := t.resolve_agent(ids[n]); err != nil {
			return err
		}
	}
	for {
		values, err := t.read()
		if err != nil {
			return err
		}
		keys := slices.Sorted(maps.Keys(values))
		fmt.Printf("\n%s Env %s · %d configured\n%s\n", t.scope(), t.agent, len(keys), strings.Join(keys, ", "))
		actions := []string{"Add or update"}
		if len(keys) > 0 {
			actions = append(actions, "Delete")
		}
		switch env_choose(t.path, actions) {
		case -1:
			return nil
		case 0:
			key := env_ask("Env key: ")
			if key == "" {
				continue
			}
			fmt.Print("Env value: ")
			value, read_err := term.ReadPassword(int(os.Stdin.Fd()))
			fmt.Println()
			if read_err != nil {
				return read_err
			}
			err = t.update("env set", []string{key, string(value)}, false)
			clear(value)
		case 1:
			n := env_choose("Select a key to delete", keys)
			if n < 0 {
				continue
			}
			err = t.update("env delete", []string{keys[n]}, false)
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
		}
	}
}
