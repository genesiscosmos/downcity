// 公开 RPC 的动态入口与类型化入口共享同一份生成契约。结构检查在发送前及解码前执行，
// 避免缺失字段被 Go 静默转换为零值；授权与业务约束仍由 City 在调用时判断。
package city

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
)

//go:embed rpc_contract.json
var contract_json []byte

type rpc_schema struct {
	// Type 是可跨语言表达的 JSON 类型，json 表示任意合法 JSON。
	Type string
	// Fields 对象的公开字段，键是线上的实际名称。
	Fields map[string]rpc_schema
	// Items 是数组中每个元素的递归约束。
	Items *rpc_schema
	// Values 为非空时仅允许列表中的字符串字面量。
	Values []string
	// Optional 表示对象字段或整个返回值允许缺失。
	Optional bool
	// Nullable 表示允许显式 JSON null。
	Nullable bool
}

type rpc_signature struct {
	// Input 对应资源方法的参数对象。
	Input rpc_schema
	// Output 对应已由宿主裁剪的公开返回值。
	Output rpc_schema
}

var rpc_contract = func() map[string]rpc_signature {
	var signatures map[string]rpc_signature
	if err := json.Unmarshal(contract_json, &signatures); err != nil {
		panic(err)
	}
	return signatures
}()

func (s rpc_schema) accepts(value any) bool {
	if s.Type == "json" {
		return true
	}
	if value == nil {
		return s.Nullable
	}
	switch v := value.(type) {
	case string:
		return s.Type == "string" && (len(s.Values) == 0 || slices.Contains(s.Values, v))
	case bool:
		return s.Type == "boolean"
	case float64:
		return s.Type == "number"
	case []any:
		if s.Type != "array" {
			return false
		}
		for _, item := range v {
			if !s.Items.accepts(item) {
				return false
			}
		}
		return true
	case map[string]any:
		if s.Type != "object" {
			return false
		}
		for key, field := range s.Fields {
			item, ok := v[key]
			if !ok && !field.Optional || ok && !field.accepts(item) {
				return false
			}
		}
		for key := range v {
			if _, ok := s.Fields[key]; !ok {
				return false
			}
		}
		return true
	}
	return false
}

func (s rpc_schema) valid(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return s.Optional
	}
	var value any
	return json.Unmarshal(raw, &value) == nil && s.accepts(value)
}

func check_args(key string, args map[string]any) error {
	spec, ok := rpc_contract[key]
	if !ok {
		return errors.New("unknown City RPC method")
	}
	raw, err := json.Marshal(args)
	if err != nil || !spec.Input.valid(raw) {
		return fmt.Errorf("invalid City RPC arguments: %s", key)
	}
	return nil
}

func decode_rpc[T any](raw json.RawMessage, err error) (T, error) {
	var result T
	if err == nil && raw != nil {
		err = json.Unmarshal(raw, &result)
	}
	return result, err
}

// 将生成方法的类型化结果传回仍然组合 JSON 的命令层。
func rpc_json[T any](result T, err error) (json.RawMessage, error) {
	if err != nil {
		return nil, err
	}
	return json.Marshal(result)
}
