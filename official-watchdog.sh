#!/bin/bash
cd ~/bot || exit 1
while true; do
  node --experimental-websocket official-bot.js --register-guild=1543966492549320707 >> official-bot.log 2>&1
  echo "[watchdog] botが落ちたので5秒後に再起動するよ" >> official-bot.log
  sleep 5
done
