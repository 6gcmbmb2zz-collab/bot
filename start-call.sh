#!/bin/bash
# Discord通話 bot（1垢目）だけ起動。2垢目（token-call2）は止めない
# 使い方: bash start-call.sh [ユーザーID]（省略時は前回の相手）
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
if [ -n "$1" ]; then echo "$1" > .discord-target; fi
DISCORD_ID=$(cat .discord-target 2>/dev/null)
if [ -z "$DISCORD_ID" ]; then echo "ユーザーIDを指定してね"; exit 1; fi
# 1垢目のプロセスだけ止める（コマンドラインに token-call2 を含む2垢目は残す）
for pid in $(pgrep -f discord-call.js 2>/dev/null); do
  if ! tr '\0' ' ' < /proc/$pid/cmdline 2>/dev/null | grep -q token-call2; then
    kill $pid 2>/dev/null
  fi
done
sleep 1
nohup node discord-call.js "$DISCORD_ID" > discord-call.log 2>&1 &
echo $! > .discord-call.pid
echo "Discord bot起動(1垢目): $DISCORD_ID"
sleep 3
tail -n 3 discord-call.log
