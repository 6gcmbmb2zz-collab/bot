#!/bin/bash
# トラッカー / Yay / Discord通話 bot を一括起動する
# 使い方: bash start-all.sh [YayルームURL] [DiscordユーザーID]
# 引数を省略すると、前回使ったルームURL / ユーザーID を再利用する
cd ~/bot || exit 1

git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null

# 引数があれば保存、なければ前回のを読み込む
if [ -n "$1" ]; then echo "$1" > .yay-room; fi
if [ -n "$2" ]; then echo "$2" > .discord-target; fi
YAY_ROOM=$(cat .yay-room 2>/dev/null)
DISCORD_ID=$(cat .discord-target 2>/dev/null)

# 既存プロセスを止める（YayはChromiumも）
pkill -f lol-presence.js 2>/dev/null
pkill -f yay-join.js 2>/dev/null
pkill -f discord-call.js 2>/dev/null
pkill -f chromium 2>/dev/null
sleep 2

# LoLトラッカー
nohup node --experimental-websocket lol-presence.js > presence.log 2>&1 &
echo "トラッカー起動"

# Yay bot（無音・ミュートなし）
if [ -n "$YAY_ROOM" ]; then
  nohup xvfb-run -a node yay-join.js "$YAY_ROOM" --music /home/iphone/silent.wav > yay-join.log 2>&1 &
  echo "Yay bot起動: $YAY_ROOM"
else
  echo "Yay botスキップ（ルームURL未指定）"
fi

# Discord通話 bot
if [ -n "$DISCORD_ID" ]; then
  nohup node discord-call.js "$DISCORD_ID" > discord-call.log 2>&1 &
  echo "Discord bot起動: $DISCORD_ID"
else
  echo "Discord botスキップ（ユーザーID未指定）"
fi

sleep 4
echo "--- presence.log ---"
tail -n 3 presence.log 2>/dev/null
echo "--- yay-join.log ---"
tail -n 3 yay-join.log 2>/dev/null
echo "--- discord-call.log ---"
tail -n 3 discord-call.log 2>/dev/null
echo "全部起動したよ"
