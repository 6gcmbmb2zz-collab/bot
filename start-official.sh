#!/bin/bash
# 公式botを更新して再起動する（git pull → 旧プロセス停止 → 自動再起動付きで起動 → ログ確認）
cd ~/bot || exit 1
git pull || echo "git pullに失敗したよ。今あるコードのまま起動するね"
swipterm caffeinate 2>/dev/null
pkill -f official-watchdog.sh 2>/dev/null
pkill -f official-bot.js 2>/dev/null
sleep 2
pkill -9 -f official-watchdog.sh 2>/dev/null
pkill -9 -f official-bot.js 2>/dev/null
sleep 1
nohup bash ~/bot/official-watchdog.sh > /dev/null 2>&1 &
echo $! > .official-bot.pid
echo "公式bot起動（自動再起動付き）: PID $(cat .official-bot.pid)"
sleep 3
tail -n 20 official-bot.log
