// 离线 Town 与 Block 目录使用和在线路径一致的展示规则；SDK 持有连接、配置和安装事务。
package main

import (
	"downcity.local/go/city"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
)

func catalog_request(name string, pos []string, opts map[string]any) (string, map[string]any) {
	input := map[string]any{}
	method := strings.ReplaceAll(name, " ", ".")
	switch name {
	case "towns add":
		input["url"] = pos[0]
		if opts["name"] != nil {
			input["name"] = opts["name"]
		}
	case "towns list":
		input["include_removed"] = opts["all"] == true
	case "towns services", "towns models":
		if opts["downtown"] != nil {
			input["address"] = opts["downtown"]
		}
		return strings.Replace(method, "towns.", "town.", 1), input
	case "block list":
		return method, input
	case "block operation":
		input["operation_id"] = pos[0]
		return method, input
	case "block inspect":
		input["block_id"] = pos[0]
		return method, input
	case "block install", "block update", "block reload", "block uninstall":
		if name == "block install" {
			input["source"] = pos[0]
			if opts["ref"] != nil {
				input["ref"] = opts["ref"]
			}
		} else {
			input["block_id"] = pos[0]
		}
		input["operation_id"] = opts["operationId"]
		if input["operation_id"] == nil {
			input["operation_id"] = new_id()
		}
		return method, input
	default:
		input["address"] = pos[0]
		if name == "towns rename" {
			input["name"] = pos[1]
		}
	}
	return strings.Replace(method, "towns.", "town.connection.", 1), input
}
func catalog_command(name string, pos []string, opts map[string]any) int {
	root, _ := opts["root"].(string)
	as_json := opts["json"] == true
	var data json.RawMessage
	var err error
	if name == "block config" {
		data, err = block_configuration(root, pos[0], opts)
	} else {
		method, input := catalog_request(name, pos, opts)
		err = local_resource(root, method, input, &data)
	}
	if err != nil {
		code := 1
		category := "block_failed"
		var failure *city.ManagementError
		if errors.As(err, &failure) {
			category = failure.Code
			if failure.ExitCode > 0 && failure.ExitCode <= 130 {
				code = failure.ExitCode
			}
		}
		if as_json {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"success": false, "error": map[string]string{"code": category, "message": err.Error()}})
		} else {
			fmt.Fprintln(os.Stderr, err)
		}
		return code
	}
	var decoded any
	reader := json.NewDecoder(strings.NewReader(string(data)))
	reader.UseNumber()
	if reader.Decode(&decoded) != nil {
		return 1
	}
	result, _ := decoded.(map[string]any)
	item, _ := result["block"].(map[string]any)
	details, _ := item["details"].(map[string]any)
	failure, _ := details["error"].(map[string]any)
	if as_json {
		fmt.Println(string(data))
	} else if rows, ok := result["blocks"].([]any); ok && strings.HasPrefix(name, "block ") {
		if len(rows) == 0 {
			fmt.Println(localize("暂无模块", "No Blocks"))
		}
		for _, entry := range rows {
			row, _ := entry.(map[string]any)
			show_block(row)
		}
	} else if item != nil && name != "block inspect" {
		show_block(item)
	} else {
		if strings.HasPrefix(name, "towns ") {
			hide_references(decoded)
		}
		out, _ := json.MarshalIndent(decoded, "", "  ")
		fmt.Println(string(out))
	}
	if failure != nil {
		switch failure["code"] {
		case "configuration_required":
			return 3
		case "block_busy":
			return 4
		}
		if failure["stage"] == "source" {
			for _, key := range []string{"invalid", "missing", "conflict"} {
				if strings.Contains(fmt.Sprint(failure["code"]), key) {
					return 2
				}
			}
		}
		return 1
	}
	return 0
}
func show_block(row map[string]any) {
	for _, key := range []string{"block_id", "title", "kind", "status", "source", "ref"} {
		if value, ok := row[key].(string); ok && value != "" {
			fmt.Print(terminal_text(value), "  ")
		}
	}
	fmt.Println()
	details, _ := row["details"].(map[string]any)
	for _, value := range []any{details["error"], details["warnings"], row["entries"]} {
		if value != nil {
			out, _ := json.MarshalIndent(value, "", "  ")
			fmt.Println(string(out))
		}
	}
}
