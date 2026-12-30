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
