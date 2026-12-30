// 管理协议 v1：Unix 使用本机受限套接字；Windows 与 City 的 WindowsManagementAuth 保持相同帧布局。
package city

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
)

// sealed_frame 仅传输认证后的密文，不包含连接凭据。
type sealed_frame struct {
	// Payload 按 nonce、GCM 标签、密文的顺序拼接后进行标准 Base64 编码。
	Payload string `json:"payload"`
	// MAC 是对编码后的 Payload 计算的十六进制 HMAC-SHA256。
	MAC string `json:"mac"`
}

var invalid_frame = errors.New("management frame authentication failed")

func frame_cipher(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, invalid_frame
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
func frame_mac(key []byte, payload string) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(payload))
	return m.Sum(nil)
}
func encode_frame(request any, key []byte) ([]byte, error) {
	body, err := json.Marshal(request)
	if err != nil || key == nil {
		return body, err
	}
	gcm, err := frame_cipher(key)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	rand.Read(nonce)
	sealed := gcm.Seal(nil, nonce, body, nil)
	split := len(sealed) - gcm.Overhead()
	packed := append(nonce, sealed[split:]...)
	packed = append(packed, sealed[:split]...)
	payload := base64.StdEncoding.EncodeToString(packed)
	return json.Marshal(sealed_frame{payload, hex.EncodeToString(frame_mac(key, payload))})
}
func decode_frame(raw, key []byte) ([]byte, error) {
	if key == nil {
		return raw, nil
	}
	gcm, err := frame_cipher(key)
	if err != nil {
		return nil, err
	}
	var f sealed_frame
	if json.Unmarshal(raw, &f) != nil || len(f.MAC) != 64 {
		return nil, invalid_frame
	}
	mac, err := hex.DecodeString(f.MAC)
	if err != nil || !hmac.Equal(mac, frame_mac(key, f.Payload)) {
		return nil, invalid_frame
	}
	packed, err := base64.StdEncoding.Strict().DecodeString(f.Payload)
	n := gcm.NonceSize()
	start := n + gcm.Overhead()
	if err != nil || len(packed) < start {
		return nil, invalid_frame
	}
	sealed := append(packed[start:], packed[n:start]...)
	return gcm.Open(nil, packed[:n], sealed, nil)
}
