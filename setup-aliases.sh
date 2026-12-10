#!/bin/bash
# tracker / yay / call の短いコマンドを ~/.bashrc に登録する（1回だけ実行）
if grep -q "bot-shortcuts" ~/.bashrc 2>/dev/null; then
  echo "登録済みだよ"
  exit 0
fi
cat >> ~/.bashrc <<'BASHRC'

# bot-shortcuts
tracker() { if [ "$1" = stop ]; then pkill -f lol-presence.js && echo "トラッカー停止"; else bash ~/bot/start-tracker.sh; fi; }
yay() { if [ "$1" = stop ]; then pkill -f yay-join.js; pkill -f chromium; echo "Yay bot停止"; else bash ~/bot/start-yay.sh "$@"; fi; }
call() { if [ "$1" = stop ]; then pkill -f discord-call.js && echo "Discord bot停止"; else bash ~/bot/start-call.sh "$@"; fi; }
BASHRC
echo "登録したよ。ターミナルを開き直すか source ~/.bashrc してね"
