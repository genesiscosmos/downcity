// 终端选择和目标解析的边界测试：分组不能被确认，本地路径不能误选远程记录。
package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestSelectionSkipsDisabled(t *testing.T) {
	screen := terminal_screen{Items: []screen_item{{Disabled: true}, {Label: "A"}, {Disabled: true}, {Label: "B"}}}
	if screen.next_item(-1, 1) != 1 || screen.next_item(1, -1) != 3 || screen.next_item(3, 1) != 1 {
		t.Fatal("selection did not wrap across headings")
	}
	screen.Items[1].Disabled = true
	screen.Items[3].Disabled = true
	if screen.next_item(-1, 1) != -1 {
		t.Fatal("disabled list returned a selection")
	}
}

func TestNarrowTablePreservesContent(t *testing.T) {
	screen := terminal_screen{Kind: "table", Columns: []string{"名称", "值"}, Rows: [][]string{{"北区", "line1\nline2\x1b[2J"}}}
	lines := screen.page_lines(8)
	content := strings.Join(lines, "")
	if strings.Contains(content, "\x1b") || !strings.Contains(content, "北区") || !strings.Contains(content, "line1line2") {
		t.Fatal(lines)
	}
	for _, line := range lines {
		if clipped(line, 8) != line {
			t.Fatal(line)
		}
	}
}

func TestLocalWorkspaceIdentity(t *testing.T) {
	var page workspace_page
	if err := json.Unmarshal([]byte(`{"items":[{"workspace_id":"removed","workspace_path":"/demo"},{"workspace_id":"remote","workspace_path":"/demo","registered":true,"source":{"kind":"ssh"}},{"workspace_id":"local","workspace_path":"/demo","registered":true}]}`), &page); err != nil {
		t.Fatal(err)
	}
	if id, err := page.local_id("/demo"); err != nil || id != "local" {
		t.Fatal(id, err)
	}
	page.Items[0].Registered = true
	if _, err := page.local_id("/demo"); err == nil {
		t.Fatal("ambiguous path chose an arbitrary workspace")
	}
}
