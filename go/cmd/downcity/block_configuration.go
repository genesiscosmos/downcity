// Block 配置只展示字段和版本，明文密钥仅在受控输入与本机 SDK 请求中短暂存在。
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/term"
	"io"
	"os"
	"slices"
	"strings"
)

func block_configuration(root, id string, opts map[string]any) (json.RawMessage, error) {
	var view map[string]json.RawMessage
	if err := local_resource(root, "block.configuration", map[string]string{"block_id": id}, &view); err != nil {
		return nil, err
	}
	var config map[string]json.RawMessage
	var fields []map[string]any
	var configured []string
	if json.Unmarshal(view["config"], &config) != nil || config == nil || json.Unmarshal(view["fields"], &fields) != nil || json.Unmarshal(view["configured_secrets"], &configured) != nil {
		return nil, errors.New("invalid Block configuration")
	}
	secrets := map[string]string{}
	input, writing := opts["set"].(string)
	if writing {
		config = nil
		if json.Unmarshal([]byte(input), &config) != nil || config == nil {
			return nil, errors.New("invalid configuration object")
		}
	}
	if opts["secretsStdin"] == true {
		writing = true
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, 16<<20))
		var object map[string]any
		if err != nil || len(raw) >= 16<<20 || json.Unmarshal(raw, &object) != nil || object == nil {
			return nil, errors.New("expected secret object on stdin")
		}
		for name, value := range object {
			v, ok := value.(string)
			if !ok {
				return nil, errors.New("expected string secret fields")
			}
			secrets[name] = v
		}
	}
	if !writing && opts["json"] != true && term_input() && len(fields) > 0 {
		writing = true
		for _, field := range fields {
			name, ok := field["name"].(string)
			if !ok || name == "" {
				return nil, errors.New("invalid Block field")
			}
			fmt.Fprint(os.Stderr, terminal_text(fmt.Sprint(name, ": ", field["description"])), " ")
			if field["secret"] == true {
				value, err := term.ReadPassword(int(os.Stdin.Fd()))
				fmt.Fprintln(os.Stderr)
				if err != nil {
					return nil, errors.New("secret input cancelled")
				}
				if len(value) > 0 {
					secrets[name] = string(value)
					clear(value)
				}
			} else {
				value, err := bufio.NewReader(os.Stdin).ReadString('\n')
				if err != nil {
					return nil, errors.New("configuration cancelled")
				}
				config[name], _ = json.Marshal(strings.TrimRight(value, "\r\n"))
			}
		}
	}
	operation := opts["operationId"]
	if writing {
		if operation == nil {
			operation = new_id()
		}
		var data json.RawMessage
		err := local_resource(root, "block.configure", map[string]any{"block_id": id, "operation_id": operation, "configuration": config, "secrets": secrets}, &data)
		return data, err
	}
	if operation != nil {
		return nil, errors.New("--operation-id requires configuration input")
	}
	keys := []string{}
	for k := range config {
		keys = append(keys, k)
	}
	for _, field := range fields {
		if name, ok := field["name"].(string); ok {
			keys = append(keys, name)
		}
	}
	slices.Sort(keys)
	summary := map[string]any{"block_id": id, "configured": len(config)+len(configured) > 0, "fields": slices.Compact(keys), "requested_fields": view["fields"], "configured_secrets": configured}
	for _, k := range []string{"staged_version", "applied_version"} {
		if v, ok := view[k]; ok {
			summary[k] = v
		}
	}
	return json.Marshal(summary)
}
