// 与 TypeScript 客户端共享目录授权与回执样本，按 JSON 语义比较，不依赖字段顺序。
package city

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestClientProtocol(t *testing.T) {
	raw, err := os.ReadFile("../../packages/client/protocol.samples.json")
	if err != nil {
		t.Fatal(err)
	}
	var samples []struct {
		// Kind selects the public projection to test.
		Kind string
		// Input is the wire reply, before SDK-level normalization.
		Input json.RawMessage
		// Expected is the complete user-visible JSON value.
		Expected any
	}
	if err := json.Unmarshal(raw, &samples); err != nil {
		t.Fatal(err)
	}
	for _, sample := range samples {
		var out json.RawMessage
		switch sample.Kind {
		case "receipt":
			out, err = public_receipt(sample.Input)
		case "capabilities":
			out, err = capability_snapshot(sample.Input, false)
		default:
			t.Fatal("unknown fixture kind")
		}
		if err != nil {
			t.Fatal(err)
		}
		var actual any
		if json.Unmarshal(out, &actual) != nil || !reflect.DeepEqual(actual, sample.Expected) {
			t.Fatalf("%s projection mismatch: %s", sample.Kind, out)
		}
	}
}

// 与 TypeScript 真实代理共用样本，检验必填、可选、JSON 空值、附件和枚举语义。
func TestGeneratedContracts(t *testing.T) {
	data, err := os.ReadFile("../../packages/client/rpc.samples.json")
	if err != nil {
		t.Fatal(err)
	}
	var calls []struct {
		// Key 是注册表中的资源与方法组合。
		Key string `json:"key"`
		// Args 是客户端发出的参数对象。
		Args map[string]any `json:"args"`
		// Value 是响应信封内的字段；nil 表示字段未返回。
		Value json.RawMessage `json:"value"`
		// InvalidInput 预期在访问宿主前拒绝。
		InvalidInput bool `json:"invalid_input"`
		// InvalidOutput 预期不能解码为有效的业务结果。
		InvalidOutput bool `json:"invalid_output"`
	}
	if err := json.Unmarshal(data, &calls); err != nil {
		t.Fatal(err)
	}
	for _, call := range calls {
		if _, ok := rpc_contract[call.Key]; !ok {
			t.Fatal(call.Key)
		}
		if err := check_args(call.Key, call.Args); (err != nil) != call.InvalidInput {
			t.Errorf("%s: unexpected input validation: %v", call.Key, err)
		}
		if !call.InvalidInput && rpc_contract[call.Key].Output.valid(call.Value) == call.InvalidOutput {
			t.Errorf("%s: unexpected output validation", call.Key)
		}
	}
}
