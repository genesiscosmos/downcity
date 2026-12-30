// Target 目录与 TypeScript 客户端共享 cli-targets.json。只保存别名与指纹，连接码仅本次使用。
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"downcity.local/go/city"
	"golang.org/x/term"
)

// targets 是一次读取的完整配置快照。
type targets struct {
	// Current 为 local 或已登记的远程别名。
	Current string `json:"current"`
	// Targets 映射别名到规范连接对象的 SHA-256 十六进制摘要。
	Targets map[string]string `json:"targets"`
}

var target_name = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$`)
var digest = regexp.MustCompile(`^[a-f0-9]{64}$`)

func valid_name(s string) bool { return target_name.MatchString(s) && !strings.EqualFold(s, "local") }
func data_root(root string) (string, error) {
	if root == "" {
		root = strings.TrimSpace(os.Getenv("DC_PLATFORM_ROOT"))
	}
	if root == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		root = filepath.Join(home, ".downcity")
	}
	return filepath.Abs(root)
}
func read_targets(path string) (targets, error) {
	var t targets
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return targets{"local", map[string]string{}}, nil
	}
	if err != nil {
		return t, err
	}
	invalid := errors.New("invalid City target settings")
	if json.Unmarshal(raw, &t) != nil || t.Targets == nil {
		return t, invalid
	}
	for name, hash := range t.Targets {
		if !valid_name(name) || !digest.MatchString(hash) {
			return t, invalid
		}
	}
	if t.Current != "local" && t.Targets[t.Current] == "" {
		return t, invalid
	}
	return t, nil
}

// 保存前重新核对版本；网络验证不能占用跨进程锁。
func save_targets(path string, old, next targets) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	lock, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer os.Remove(lock.Name())
	defer lock.Close()
	current, err := read_targets(path)
	if err != nil {
		return err
	}
	if old.Current != current.Current || !maps.Equal(old.Targets, current.Targets) {
		return errors.New("City targets changed; retry")
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".targets-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	err = json.NewEncoder(tmp).Encode(next)
	if err = errors.Join(err, tmp.Sync(), tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// 终端隐藏输入，管道输入有长度上限。错误不回显用户输入。
func connect_target(expected string) (*city.Client, string, error) {
	var raw []byte
	var err error
	fd := int(os.Stdin.Fd())
	if term.IsTerminal(fd) {
		fmt.Fprint(os.Stderr, "City connection code: ")
		raw, err = term.ReadPassword(fd)
		fmt.Fprintln(os.Stderr)
	} else {
		raw, err = io.ReadAll(io.LimitReader(os.Stdin, 32771))
	}
	invalid := errors.New("invalid City connection code")
	code := strings.TrimSpace(string(raw))
	if err != nil || len(raw) > 32770 || len(code) > 32768 || !strings.HasPrefix(code, "citycode:") {
		return nil, "", invalid
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(code[9:])
	if err != nil || !utf8.Valid(data) {
		return nil, "", invalid
	}
	var input struct {
		// URL 是 City 发布的规范服务地址。
		URL string `json:"url"`
		// Token 只经授权头传给选中的服务。
		Token string `json:"token"`
	}
	if json.Unmarshal(data, &input) != nil {
		return nil, "", invalid
	}
	input.Token = strings.TrimSpace(input.Token)
	input.URL = strings.TrimRight(strings.TrimSpace(input.URL), "/")
	if input.Token == "" || len(input.Token) > 8192 || strings.IndexFunc(input.Token, unicode.IsSpace) >= 0 || len(input.URL) > 8192 || !(strings.HasPrefix(input.URL, "https://") || strings.HasPrefix(input.URL, "http://")) {
		return nil, "", invalid
	}
	var canonical bytes.Buffer
	enc := json.NewEncoder(&canonical)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(input); err != nil {
		return nil, "", invalid
	}
	hash := fmt.Sprintf("%x", sha256.Sum256(bytes.TrimSuffix(canonical.Bytes(), []byte("\n"))))
	if expected != "" && expected != hash {
		return nil, "", errors.New("connection does not match selected City")
	}
	c, err := city.New(input.URL, input.Token)
	if err != nil {
		return nil, "", err
	}
	return c, hash, nil
}

func target_command(path string, t targets, o options) (any, error) {
	if o.name == "target list" {
		names := []string{"local"}
		for k := range t.Targets {
			names = append(names, k)
		}
		sort.Strings(names[1:])
		return map[string]any{"current": t.Current, "targets": names}, nil
	}
	name := o.id
	next := targets{t.Current, maps.Clone(t.Targets)}
	if name == "local" && o.name == "target use" {
		next.Current = "local"
	} else {
		if !valid_name(name) {
			return nil, errors.New("invalid or reserved target name")
		}
		hash, exists := t.Targets[name]
		if exists == (o.name == "target add") {
			return nil, errors.New("target already exists or is unknown")
		}
		switch o.name {
		case "target remove":
			if name == t.Current {
				return nil, errors.New("switch away from this target before removing it")
			}
			delete(next.Targets, name)
		case "target add", "target use":
			client, actual, err := connect_target(hash)
			if err != nil {
				return nil, err
			}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if _, err := client.Agents(ctx); err != nil {
				return nil, err
			}
			next.Targets[name] = actual
			if o.name == "target use" {
				next.Current = name
			}
		default:
			return nil, errors.New("unknown target command")
		}
	}
	if err := save_targets(path, t, next); err != nil {
		return nil, err
	}
	return map[string]string{"current": next.Current, "name": name}, nil
}
