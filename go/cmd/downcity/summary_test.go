// 将原终端摘要的显示约定直接验证在用户实际调用的 Go 输出路径上。
package main

import (
	"strings"
	"testing"
)

func TestDirectorySummary(t *testing.T) {
	lang, level := cli_language, verbosity
	defer func() { cli_language, verbosity = lang, level }()
	cli_language, verbosity = "zh", "normal"
	var out strings.Builder
	write_summary(&out, "agent.list", []byte(`{"items":[{"name":"中文","agent_id":"a","runtime_state":"loaded","model":{"id":"demo"}},{"agent_id":"b","data_missing":true}]}`), nil)
	if out.String() != "中文 · a   已加载 · demo\nb          数据缺失\n" {
		t.Fatalf("unexpected agent columns: %q", out.String())
	}
	out.Reset()
	write_summary(&out, "workspace.list", []byte(`{"items":[{"name":"项目\n标题","workspace_id":"proj","runtime_state":"blocked","source":{"kind":"ssh","host":"dev"},"workspace_path":"/work/项目"}]}`), nil)
	if out.String() != "项目 标题 · proj · 已阻塞   SSH · dev:/work/项目\n" {
		t.Fatalf("unexpected workspace: %q", out.String())
	}
	out.Reset()
	cli_language = "en"
	status := []byte(`{"state":"ready","owner":"desktop","pid":123,"rpc":{"host":"::1","port":15314},"capabilities":["agent.list"]}`)
	write_summary(&out, "status", status, nil)
	if out.String() != "Desktop  ready  PID 123\nrpc://[::1]:15314\n" {
		t.Fatalf("unexpected host status: %q", out.String())
	}
	verbosity = "verbose"
	if write_summary(&out, "status", status, nil) {
		t.Fatal("verbose output should preserve the full public status")
	}
}
