// Downtown 首页：菜单、焦点、语言与升级选择由 Go 持有。业务端只传递可展示的登记快照，按本次索引找回实例。
package main

import (
	"fmt"
	"strings"
)

// downtown_entry 仅包含首页的可见信息，不能用于建立管理员会话。
type downtown_entry struct {
	// Name 是保存时设置的显示名，不作为操作目标。
	Name string `json:"name"`
	// URL 是已剔除凭据、查询和锚点的可见地址。
	URL string `json:"url"`
	// Status 是登记时的状态，不表示实时探测结果。
	Status string `json:"status"`
	// Target 是项目部署方式，手工登记时可为空。
	Target string `json:"target"`
	// Project 是最近部署的源目录，用于追溯。
	Project string `json:"project_dir"`
	// Log 是管理实例保存的日志位置。
	Log string `json:"log_path"`
	// Admin 是可见的管理员 ID，不含登录令牌。
	Admin string `json:"admin_id"`
	// Port 为受管实例的实际监听端口。
	Port int `json:"port"`
}

func (entry downtown_entry) item() screen_item {
	target := entry.Target
	if target == "" {
		target = localize("手动连接", "Manual")
	}
	status := entry.Status
	if status == "" {
		status = "unknown"
	}
	summary := target + " · " + status
	if entry.Port > 0 {
		summary += fmt.Sprintf(" · :%d", entry.Port)
	}
	details := []string{summary, entry.URL}
	if entry.Project != "" {
		details = append(details, localize("源码：", "Source: ")+entry.Project)
	}
	if entry.Log != "" {
		details = append(details, localize("日志：", "Log: ")+entry.Log)
	}
	admin := entry.Admin
	if admin == "" {
		admin = localize("需要登录", "Sign in required")
	}
	details = append(details, localize("管理员：", "Administrator: ")+admin)
	return screen_item{Label: entry.Name, Hint: strings.Join(details, "\n")}
}

// 对页面取消和 I/O 中断分别处理；取消子菜单会回到首页，不执行任何业务动作。
func select_entry(title string, items []screen_item, initial int) (int, error) {
	screen := terminal_screen{Kind: "select", Title: title, Items: items, Initial: initial}
	answer, err := screen.interact()
	if err != nil || answer == nil {
		return -1, err
	}
	return answer.(int), nil
}

func dashboard_options() (string, error) {
	current := "English"
	if cli_language == "zh" {
		current = "中文"
	}
	choice, err := select_entry(localize("更多", "More"), []screen_item{
		{Label: localize("切换语言", "Language"), Hint: localize("当前语言：", "Current language: ") + current},
		{Label: localize("升级 CLI", "Upgrade CLI"), Hint: localize("更新全局 downcity 命令", "Update the global downcity command")},
		{Label: localize("返回", "Back")},
	}, 0)
	if err != nil {
		return "", err
	}
	switch choice {
	case 0:
		initial := 0
		if cli_language == "zh" {
			initial = 1
		}
		index, err := select_entry(localize("选择 CLI 语言", "Choose the CLI language"), []screen_item{{Label: "English"}, {Label: "中文"}}, initial)
		if err != nil || index < 0 {
			return "", err
		}
		return []string{"en", "zh"}[index], nil
	case 1:
		return "update", nil
	default:
		return "", nil
	}
}

// 返回固定操作或当前快照下标。仅保留显示焦点，列表变化时永远需要用户重新确认。
func dashboard(servers []downtown_entry, focus *string) (any, error) {
	title := "Downcity Downtown v" + version + "\n"
	add := localize("添加 Downtown", "Add Downtown")
	if len(servers) == 0 {
		title += localize("添加已部署的 Downtown，或创建新项目", "Add a deployed Downtown or create a project")
		add = localize("添加第一个 Downtown", "Add First Downtown")
	} else {
		title += localize("选择一个 Downtown 进入管理", "Choose a Downtown to manage")
	}
	var items []screen_item
	initial := 0
	for i, server := range servers {
		items = append(items, server.item())
		if *focus == "server:"+server.URL {
			initial = i
		}
	}
	actions := []string{"add", "create", "deploy", "more", "quit"}
	items = append(items,
		screen_item{Label: add, Hint: localize("配置已部署 Downtown 的地址", "Configure a deployed Downtown URL")},
		screen_item{Label: localize("创建 Downtown", "Create Downtown"), Hint: localize("在当前目录创建 Downtown 项目", "Create a Downtown project in this directory")},
		screen_item{Label: localize("部署 Downtown", "Deploy Downtown"), Hint: localize("按当前目录的 downtown.toml 部署项目", "Deploy using downtown.toml in this directory")},
		screen_item{Label: localize("更多", "More"), Hint: localize("切换语言或升级 CLI", "Language and CLI updates")},
		screen_item{Label: localize("退出", "Exit")})
	for i, action := range actions {
		if action == *focus {
			initial = len(servers) + i
		}
	}
	for {
		index, err := select_entry(title, items, initial)
		if err != nil || index < 0 {
			return "quit", err
		}
		if index < len(servers) {
			*focus = "server:" + servers[index].URL
			return index, nil
		}
		initial = index
		*focus = actions[index-len(servers)]
		if *focus != "more" {
			return *focus, nil
		}
		action, err := dashboard_options()
		if err != nil || action != "" {
			return action, err
		}
	}
}
