#!/bin/zsh
cd "$(dirname "$0")" || exit 1
node scripts/service-macos.mjs install
task_exit=$?
echo
read -k 1 "?按任意键关闭此窗口。"
echo
exit "$task_exit"
