// 使用编译后的 City 实现和临时测试材料双向验证 Windows 管理帧格式。
package city

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"testing"
)

func TestManagementFrameInterop(t *testing.T) {
	const module = "../../packages/city/bin/local/resources/WindowsManagementAuth.js"
	if _, err := os.Stat(module); os.IsNotExist(err) {
		t.Skip("build the City package for interoperability tests")
	}
	key := bytes.Repeat([]byte{31}, 32)
	request := map[string]string{"id": "test", "message": "你好"}
	frame, err := encode_frame(request, key)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("node", "--input-type=module", "-e", `import {decode_management_frame,encode_management_frame} from './`+module+`';import {readFileSync} from 'node:fs';const key=Buffer.alloc(32,31);const value=decode_management_frame(readFileSync(0,'utf8'),key);if(value.message!=='你好')throw Error();process.stdout.write(encode_management_frame({id:value.id,success:true},key))`)
	cmd.Stdin = bytes.NewReader(frame)
	reply, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := decode_frame(reply, key)
	if err != nil {
		t.Fatal(err)
	}
	var response map[string]any
	if json.Unmarshal(raw, &response) != nil || response["id"] != "test" || response["success"] != true {
		t.Fatal("response mismatch")
	}
}
