#!/bin/bash
# LoLトラッカーだけ起動
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
pkill -f lol-presence.js 2>/dev/null
sleep 1
nohup node --experimental-websocket lol-presence.js > presence.log 2>&1 &
sleep 3
tail -n 3 presence.log
