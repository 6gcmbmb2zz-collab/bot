#!/bin/bash
# Discord通話 botだけ起動
# 使い方: bash start-call.sh [ユーザーID]（省略時は前回の相手）
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
if [ -n "$1" ]; then echo "$1" > .discord-target; fi
DISCORD_ID=$(cat .discord-target 2>/dev/null)
if [ -z "$DISCORD_ID" ]; then echo "ユーザーIDを指定してね"; exit 1; fi
pkill -f discord-call.js 2>/dev/null
sleep 1
nohup node discord-call.js "$DISCORD_ID" > discord-call.log 2>&1 &
echo "Discord bot起動: $DISCORD_ID"
sleep 3
tail -n 3 discord-call.log
