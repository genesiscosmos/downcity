// 终端布局：按显示列折行，窄屏表格逐条展示。正文和选择提示都可以分页，消息不能注入终端控制指令。
package main

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

func rune_columns(r rune) int {
	switch {
	case unicode.Is(unicode.Mn, r) || unicode.Is(unicode.Cf, r):
		return 0
	case r >= 0x1100 && (r <= 0x115f || r >= 0x2e80 && r < 0xa500 || r >= 0xac00 && r <= 0xd7a3 || r >= 0xf900 && r <= 0xfaff || r >= 0xfe10 && r <= 0xfe6f || r >= 0xff01 && r <= 0xff60 || r >= 0x1f300 && r <= 0x1faff || r >= 0x20000):
		return 2
	default:
		return 1
	}
}
func clipped(text string, width int) string {
	for index, r := range text {
		width -= rune_columns(r)
		if width < 0 {
			return text[:index]
		}
	}
	return text
}
func wrapped(text string, width int) []string {
	text = strings.ReplaceAll(terminal_text(text), "\t", "    ")
	lines := []string{}
	start, used := 0, 0
	for i, r := range text {
		if r == '\n' {
			lines = append(lines, text[start:i])
			start = i + 1
			used = 0
			continue
		}
		size := rune_columns(r)
		if used+size > width && used > 0 {
			lines = append(lines, text[start:i])
			start = i
			used = 0
		}
		used += size
	}
	return append(lines, text[start:])
}
func (screen *terminal_screen) page_lines(width int) []string {
	if screen.Kind == "page" {
		return wrapped(screen.Content, width)
	}
	if screen.Kind != "table" {
		return nil
	}
	widths := make([]int, len(screen.Columns))
	wide := false
	for _, row := range append([][]string{screen.Columns}, screen.Rows...) {
		if len(row) != len(widths) {
			wide = true
			break
		}
		for i, cell := range row {
			size := 0
			for _, r := range line_text(cell) {
				size += rune_columns(r)
			}
			widths[i] = max(widths[i], size)
			if strings.Contains(cell, "\n") {
				wide = true
			}
		}
	}
	total := 0
	for _, size := range widths {
		total += size + 2
	}
	var lines []string
	if wide || total > width {
		for _, row := range screen.Rows {
			for i, cell := range row {
				label := ""
				if i < len(screen.Columns) {
					label = line_text(screen.Columns[i]) + ": "
				}
				lines = append(lines, wrapped(label+cell, width)...)
			}
			lines = append(lines, "")
		}
		return lines
	}
	for _, row := range append([][]string{screen.Columns}, screen.Rows...) {
		var line strings.Builder
		for i, cell := range row {
			text := line_text(cell)
			line.WriteString(text)
			pad := widths[i] + 2
			for _, r := range text {
				pad -= rune_columns(r)
			}
			line.WriteString(strings.Repeat(" ", pad))
		}
		lines = append(lines, line.String())
	}
	return lines
}

// 返回最后一个有效滚动位置，避免页面缩放后滚出内容范围。
func (screen *terminal_screen) draw(width, height, selected, offset int, value []byte, lines []string) int {
	var out strings.Builder
	out.WriteString("\x1b[H\x1b[2J")
	row := func(text string) { out.WriteString(clipped(text, width)); out.WriteString("\r\n") }
	title := wrapped(screen.Title, width)
	title = title[:min(len(title), max(1, height/3))]
	for _, line := range title {
		row(line)
	}
	room := max(1, height-len(title)-3)
	row("")
	footer := localize("↑↓ 滚动 · Enter / Esc 返回", "↑↓ Scroll · Enter / Esc Back")
	switch screen.Kind {
	case "select":
		hint := wrapped(screen.Items[selected].Hint, width)
		count := min(len(screen.Items), max(1, room-min(len(hint)+1, room/2)))
		start := min(len(screen.Items)-count, max(0, selected-count/2))
		for i := start; i < start+count; i++ {
			item := screen.Items[i]
			prefix := "  "
			if i == selected {
				prefix = "❯ "
			} else if item.Disabled {
				prefix = "· "
			}
			row(prefix + line_text(item.Label))
		}
		room -= count
		lines = nil
		if room > 1 {
			row("")
			room--
			lines = hint
		}
		footer = localize("↑↓ 选择 · Enter 确认 · Esc 返回", "↑↓ Select · Enter Choose · Esc Back")
	case "text", "password":
		text := ""
		if screen.Kind == "password" {
			text = strings.Repeat("•", min(utf8.RuneCount(value), max(1, width-3)))
		} else if len(value) == 0 {
			text = line_text(screen.Placeholder)
		} else {
			text = terminal_text(string(value))
			parts := wrapped(text, max(1, width-3))
			text = parts[len(parts)-1]
		}
		row("> " + text + "▏")
		room--
		footer = localize("Enter 提交 · Esc 取消", "Enter Submit · Esc Cancel")
	}
	limit := max(0, len(lines)-room)
	offset = min(offset, limit)
	for _, line := range lines[offset:min(offset+room, len(lines))] {
		row(line)
	}
	if limit > 0 {
		footer = fmt.Sprintf("%d/%d · PgUp/PgDn · %s", offset+room, len(lines), footer)
	}
	fmt.Fprintf(&out, "\x1b[%d;1H%s", height, clipped(footer, width))
	fmt.Print(out.String())
	return limit
}
