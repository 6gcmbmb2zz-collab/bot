#!/bin/bash
# Discord通話 bot（2垢目）だけ起動。1垢目とは同時起動できる
# 使い方: bash start-call2.sh [ユーザーID]（省略時は前回の相手）
# 事前に token-call2.txt へ2垢目のトークンを保存しておくこと
# 相手はユーザーID推奨（DMチャンネルIDは垢ごとに違うため）
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
if [ ! -f token-call2.txt ]; then
  echo "token-call2.txt がないよ。先に2垢目のトークンを保存してね"
  exit 1
fi
if [ -n "$1" ]; then echo "$1" > .discord-target2; fi
DISCORD_ID=$(cat .discord-target2 2>/dev/null)
if [ -z "$DISCORD_ID" ]; then echo "ユーザーIDを指定してね"; exit 1; fi
# 2垢目のプロセスだけ止める（1垢目は残す）
pkill -f token-call2 2>/dev/null
sleep 1
nohup node discord-call.js "$DISCORD_ID" token-call2.txt > discord-call2.log 2>&1 &
echo $! > .discord-call2.pid
echo "Discord bot起動(2垢目): $DISCORD_ID"
sleep 3
tail -n 3 discord-call2.log
