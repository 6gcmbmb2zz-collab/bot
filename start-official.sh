#!/bin/bash
# 公式botを更新して再起動する（git pull → 旧プロセス停止 → 自動再起動付きで起動 → ログ確認）
# 使い方: bash ~/bot/start-official.sh
cd ~/bot || exit 1
git pull || echo "git pullに失敗したよ。今あるコードのまま起動するね"
swipterm caffeinate 2>/dev/null
for pid in $(pgrep -f official-bot.js 2>/dev/null); do
  kill $pid 2>/dev/null
done
for pid in $(pgrep -f official-watchdog 2>/dev/null); do
  kill $pid 2>/dev/null
done
sleep 1
nohup bash -c 'exec -a official-watchdog bash -c "
while true; do
  node --experimental-websocket official-bot.js --register-guild=1543966492549320707 >> official-bot.log 2>&1
  echo \"[watchdog] botが落ちたので5秒後に再起動するよ\" >> official-bot.log
  sleep 5
done
"' > /dev/null 2>&1 &
echo $! > .official-bot.pid
echo "公式bot起動（自動再起動付き）: PID $(cat .official-bot.pid)"
sleep 3
tail -n 20 official-bot.log
