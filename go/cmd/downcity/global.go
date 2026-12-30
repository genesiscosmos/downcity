// 全局选项由入口解析一次，子命令与宿主展示使用同一语言和详细度。
package main

import (
	"errors"
	"os"
	"strings"
)

var cli_language, verbosity string
var explicit_language string

func localize(zh, en string) string {
	if cli_language == "zh" {
		return zh
	}
	return en
}
func global_args(args []string) ([]string, error) {
	result := make([]string, 0, len(args))
	locale := ""
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--lang" || strings.HasPrefix(arg, "--lang="):
			if locale != "" {
				return nil, errors.New("duplicate --lang")
			}
			if arg == "--lang" {
				i++
				if i >= len(args) {
					return nil, errors.New("--lang requires zh or en")
				}
				locale = args[i]
			} else {
				locale = strings.TrimPrefix(arg, "--lang=")
			}
			if locale != "zh" && locale != "en" {
				return nil, errors.New("--lang requires zh or en")
			}
		case arg == "--verbose":
			if verbosity == "" {
				verbosity = "verbose"
			}
		case arg == "--quiet" || arg == "-q":
			verbosity = "quiet"
		default:
			result = append(result, arg)
		}
	}
	explicit_language = locale
	if locale == "" {
		for _, key := range []string{"DC_CLI_LANG", "LC_ALL", "LC_MESSAGES", "LANG"} {
			if value := os.Getenv(key); value != "" {
				locale = "en"
				if strings.HasPrefix(strings.ToLower(value), "zh") {
					locale = "zh"
				}
				break
			}
		}
	}
	if locale == "" {
		locale = "en"
	}
	cli_language = locale
	return result, nil
}
