// Downtown 地址以已登记 URL 为准，ID 由 City 确定，避免两种 URL 实现选中不同服务。
package main

import (
	"context"
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
)

func town(ctx context.Context, c *city.Client, o options) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	method := "model_imports.connections." + strings.TrimPrefix(o.name, "imports ")
	input := map[string]any{}
	address := o.id
	switch o.name {
	case "imports add":
		input["url"] = address
		address = ""
	case "imports list":
		input["include_removed"] = o.values["all"] == "true"
	case "downtown models", "downtown services":
		address = ""
		method = strings.Replace(o.name, " ", ".", 1)
	}
	if name := o.values["name"]; name != "" {
		input["name"] = name
	}
	if address != "" {
		raw, err := c.Manage(ctx, "model_imports.connections.list", map[string]any{"include_removed": true})
		if err != nil {
			return nil, err
		}
		var page struct {
			// Items 含已移除的连接，供 restore 定位。
			Items []struct {
				// URL 是已规范化的服务根地址。
				URL string `json:"url"`
				// ID 是宿主分配的稳定连接标识。
				ID string `json:"downtown_id"`
			} `json:"items"`
		}
		if json.Unmarshal(raw, &page) != nil {
			return nil, errors.New("invalid connection list")
		}
		for _, item := range page.Items {
			if item.URL == strings.TrimRight(address, "/") && item.ID != "" {
				if input["downtown_id"] != nil {
					return nil, errors.New("ambiguous connection")
				}
				input["downtown_id"] = item.ID
			}
		}
		if input["downtown_id"] == nil {
			return nil, errors.New("use an exact registered Downtown URL")
		}
	}
	raw, err := c.Manage(ctx, method, input)
	if err != nil || o.envelope {
		return raw, err
	}
	var data any
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.UseNumber()
	if err := decoder.Decode(&data); err != nil {
		return nil, err
	}
	hide_references(data)
	return data, nil
}
func hide_references(data any) {
	switch x := data.(type) {
	case []any:
		for _, entry := range x {
			hide_references(entry)
		}
	case map[string]any:
		for k, v := range x {
			if slices.Contains([]string{"downtown_id", "source_id", "auth_scope_id", "binding_id", "account_id", "session_id", "revision", "model"}, k) {
				delete(x, k)
			} else {
				hide_references(v)
			}
		}
	}
}
