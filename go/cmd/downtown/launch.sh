#!/bin/sh
# npm 可能使用相对符号链接，pnpm 也可能直接执行本文件。只解析启动器本身，原样转交参数。
set -eu
entry=$0
case $entry in /*) ;; *) entry=$PWD/$entry ;; esac
while [ -L "$entry" ]; do
  target=$(command -p readlink "$entry")
  case $target in /*) entry=$target ;; *) entry=${entry%/*}/$target ;; esac
done
exec "${entry%/*}/@binary@" __downtown_server "$@"
