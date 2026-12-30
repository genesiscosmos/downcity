// 验证路由边界：破坏性请求须明确确认，过期快照不能覆盖目标选择。
package main

import (
	"context"
	"downcity.local/go/city"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeletionGate(t *testing.T) {
	for _, name := range []string{"agent delete", "workspace remove"} {
		o, err := parse(strings.Fields(name + " demo --json"))
		if err != nil {
			t.Fatal(err)
		}
		method, ok := management_method(o.name)
		if !ok {
			t.Fatal(name)
		}
		_, err = manage_resource(context.Background(), nil, method, o)
		if err == nil || !strings.Contains(err.Error(), "--yes") {
			t.Fatal(err)
		}
		remote, err := city.New("https://example.invalid", "")
		if err != nil {
			t.Fatal(err)
		}
		o.values["yes"] = "true"
		_, err = manage_resource(context.Background(), remote, method, o)
		if err == nil || !strings.Contains(err.Error(), "local City") {
			t.Fatal(err)
		}
	}
}
func TestConcurrentTargetSelection(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cli-targets.json")
	base, err := read_targets(path)
	if err != nil {
		t.Fatal(err)
	}
	next := targets{"demo", map[string]string{"demo": strings.Repeat("a", 64)}}
	if err := save_targets(path, base, next); err != nil {
		t.Fatal(err)
	}
	if save_targets(path, base, base) == nil {
		t.Fatal("stale update succeeded")
	}
	current, err := read_targets(path)
	if err != nil || current.Current != "demo" {
		t.Fatal(current, err)
	}
}
