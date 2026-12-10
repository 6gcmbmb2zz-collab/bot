#!/bin/bash
# Yay botだけ起動（無音・ミュートなし）
# 使い方: bash start-yay.sh [ルームURL]（省略時は前回のルーム）
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
if [ -n "$1" ]; then echo "$1" > .yay-room; fi
YAY_ROOM=$(cat .yay-room 2>/dev/null)
if [ -z "$YAY_ROOM" ]; then echo "ルームURLを指定してね"; exit 1; fi
pkill -f yay-join.js 2>/dev/null
pkill -f chromium 2>/dev/null
sleep 2
nohup xvfb-run -a node yay-join.js "$YAY_ROOM" --music /home/iphone/silent.wav > yay-join.log 2>&1 &
echo "Yay bot起動: $YAY_ROOM"
sleep 4
tail -n 3 yay-join.log
