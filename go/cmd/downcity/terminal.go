// Downtown 交互协议。请求与回答使用独立私有通道；标准输出留给命令结果，终端不会解释业务方提供的控制序列。
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"unicode/utf8"

	"golang.org/x/term"
)

var err_interrupted = errors.New("terminal interrupted")

// screen_item 不携带业务对象，返回值只是当前页面中的下标。
type screen_item struct {
	// Label 为导航显示名称。
	Label string `json:"label"`
	// Hint 是选中后显示的说明，可包含多行。
	Hint string `json:"hint"`
	// Disabled 表示不可选的分组标题或暂不可用的动作。
	Disabled bool `json:"disabled"`
}

// terminal_screen 是一个不可执行的展示请求，输入模式由固定枚举决定。
type terminal_screen struct {
	// Servers 只在 Downtown 首页帧中提供本次选择所用的登记快照。
	Servers []downtown_entry `json:"servers"`
	// ID 在本次连接内逐一递增，避免回答串到下一页。
	ID int `json:"id"`
	// Locale 是当前操作选择的语言，可在管理界面中途切换。
	Locale string `json:"locale"`
	// Kind 指定选择、文本、密码、阅读、表格或等待状态。
	Kind string `json:"kind"`
	// Title 是页面标题或输入提示。
	Title string `json:"title"`
	// Items 保留原顺序和不可选项。
	Items []screen_item `json:"items"`
	// Initial 是优先聚焦的选项，不能直接作为返回值。
	Initial int `json:"initial"`
	// Placeholder 仅供空文本框提示，绝不用于默认提交。
	Placeholder string `json:"placeholder"`
	// Content 是阅读页的纯文本或已格式化 JSON。
	Content string `json:"content"`
	// Columns 为表头，宽度不足时转为逐行标签。
	Columns []string `json:"columns"`
	// Rows 为可见单元格，不传递原始业务记录。
	Rows [][]string `json:"rows"`
}

func serve_terminal(channel io.ReadWriter, body []byte) error {
	if _, err := channel.Write(append(body, '\n')); err != nil {
		return err
	}
	frames := bufio.NewScanner(channel)
	frames.Buffer(nil, 16<<20)
	encoder := json.NewEncoder(channel)
	loading := false
	clear_loading := func() {
		if loading {
			fmt.Print("\r\x1b[2K")
			loading = false
		}
	}
	defer clear_loading()
	id := 0
	focus := ""
	for frames.Scan() {
		id++
		var screen terminal_screen
		if json.Unmarshal(frames.Bytes(), &screen) != nil || screen.ID != id || !term_input() {
			return errors.New("invalid terminal request")
		}
		cli_language = screen.Locale
		clear_loading()
		var answer any
		if screen.Kind == "dashboard" {
			value, err := dashboard(screen.Servers, &focus)
			if err != nil {
				return err
			}
			answer = value
		} else if screen.Kind == "loading" {
			if screen.Title != "" {
				fmt.Print(line_text(screen.Title), " …")
				loading = true
			}
		} else {
			value, err := screen.interact()
			if err != nil {
				return err
			}
			answer = value
		}
		if err := encoder.Encode(map[string]any{"id": id, "answer": answer}); err != nil {
			return err
		}
	}
	return frames.Err()
}

// 每页单独接管终端。原始模式下 Ctrl+C 作为按键处理，先恢复回显再关闭操作管道。
func (screen *terminal_screen) interact() (any, error) {
	fd := int(os.Stdin.Fd())
	state, err := term.MakeRaw(fd)
	if err != nil {
		return nil, err
	}
	defer term.Restore(fd, state)
	reset, err := enable_terminal_output()
	if err != nil {
		return nil, err
	}
	defer reset()
	fmt.Print("\x1b[?1049h\x1b[?25l\x1b[?2004h")
	defer fmt.Print("\x1b[?2004l\x1b[?25h\x1b[?1049l")
	var value []byte
	defer func() { clear(value) }()
	selected, offset := 0, 0
	switch screen.Kind {
	case "select":
		selected = screen.next_item(screen.Initial-1, 1)
		if selected < 0 {
			return nil, nil
		}
	case "text", "password", "page", "table":
	default:
		return nil, errors.New("unknown terminal page")
	}
	var buffer [4096]byte
	defer clear(buffer[:])
	paste := false
	previous_width := 0
	var lines []string
	for {
		width, height, err := term.GetSize(int(os.Stdout.Fd()))
		if err != nil || width < 1 || height < 1 {
			width, height = 80, 24
		}
		width = max(1, width-1)
		if previous_width != width {
			lines = screen.page_lines(width)
			previous_width = width
		}
		limit := screen.draw(width, height, selected, offset, value, lines)
		offset = min(offset, limit)
		n, err := os.Stdin.Read(buffer[:])
		if err != nil {
			return nil, err
		}
		for input := buffer[:n]; len(input) > 0; {
			key := input[0]
			input = input[1:]
			if key == 3 {
				return nil, err_interrupted
			}
			if key == 27 {
				if len(input) == 0 {
					return nil, nil
				}
				if input[0] != '[' && input[0] != 'O' {
					continue
				}
				input = input[1:]
				end := 0
				for end < len(input) && input[end] < 64 {
					end++
				}
				if end == len(input) {
					break
				}
				seq := string(input[:end+1])
				input = input[end+1:]
				if seq == "200~" || seq == "201~" {
					paste = seq == "200~"
					continue
				}
				if paste {
					continue
				}
				switch seq {
				case "A":
					key = 16
				case "B":
					key = 14
				case "5~":
					offset = max(0, offset-max(1, height-5))
					continue
				case "6~":
					offset = min(limit, offset+max(1, height-5))
					continue
				case "H", "1~":
					offset = 0
					continue
				case "F", "4~":
					offset = limit
					continue
				default:
					continue
				}
			}
			if screen.Kind == "text" || screen.Kind == "password" {
				switch {
				case !paste && (key == '\r' || key == '\n'):
					if utf8.Valid(value) {
						return string(value), nil
					}
				case !paste && (key == 127 || key == 8):
					_, size := utf8.DecodeLastRune(value)
					clear(value[len(value)-size:])
					value = value[:len(value)-size]
				case !paste && key == 21:
					clear(value)
					value = value[:0]
				case key >= 32 && key != 127:
					if len(value) >= 1<<20 {
						return nil, errors.New("terminal input too large")
					}
					value = append(value, key)
				}
				continue
			}
			if paste {
				continue
			}
			switch key {
			case 'q', 'Q', 4:
				return nil, nil
			case '\r', '\n':
				if screen.Kind == "select" {
					return selected, nil
				}
				return true, nil
			case 16, 14, 'k', 'j':
				step := 1
				if key == 16 || key == 'k' {
					step = -1
				}
				if screen.Kind == "select" {
					selected = screen.next_item(selected, step)
					offset = 0
				} else {
					offset = min(limit, max(0, offset+step))
				}
			case ' ':
				offset = min(limit, offset+max(1, height-5))
			}
		}
	}
}

func (screen *terminal_screen) next_item(current, step int) int {
	count := len(screen.Items)
	if current < -1 || current >= count {
		current = -1
	}
	for range count {
		current = (current + step + count) % count
		if !screen.Items[current].Disabled {
			return current
		}
	}
	return -1
}

func line_text(text string) string { return strings.Join(strings.Fields(terminal_text(text)), " ") }
