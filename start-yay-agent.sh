#!/bin/bash
# DiscordコマンドでYay botを制御するiPhone側agentを起動する
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
if [ ! -f token-official.txt ]; then
  echo "token-official.txt がありません"
  exit 1
fi
chmod 600 token-official.txt 2>/dev/null
pkill -f yay-agent.js 2>/dev/null
sleep 1
if [ -f yay-agent.log ] && [ "$(wc -c < yay-agent.log)" -gt 5242880 ]; then
  mv yay-agent.log yay-agent.log.old
fi
CONTROL_SCOPE=tracker nohup node yay-agent.js > yay-agent.log 2>&1 &
sleep 2
if pgrep -f yay-agent.js >/dev/null; then
  echo "Yay agent起動確認 OK"
else
  echo "Yay agentが起動直後に落ちました。ログ:"
  tail -n 10 yay-agent.log
  exit 1
fi
