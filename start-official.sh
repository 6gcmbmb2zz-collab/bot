#!/bin/bash
# 公式botを更新して再起動する（git pull → 旧プロセス停止 → 起動 → ログ確認まで一発）
# 使い方: bash ~/bot/start-official.sh
cd ~/bot || exit 1
git pull || echo "git pullに失敗したよ。今あるコードのまま起動するね"
swipterm caffeinate 2>/dev/null
for pid in $(pgrep -f official-bot.js 2>/dev/null); do
  kill $pid 2>/dev/null
done
sleep 1
nohup node --experimental-websocket official-bot.js --register-guild=1543966492549320707 > official-bot.log 2>&1 &
echo $! > .official-bot.pid
echo "公式bot起動: PID $(cat .official-bot.pid)"
sleep 3
if kill -0 "$(cat .official-bot.pid)" 2>/dev/null; then
  echo "プロセス生きてるよ。Discordで /ping を試してね"
else
  echo "プロセスが落ちてるよ。下のログを見てね"
fi
tail -n 20 official-bot.log
