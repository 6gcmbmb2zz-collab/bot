#!/bin/bash
# tracker / yay / yayagent / yaypass / call / call2 の短いコマンドを ~/.bashrc に登録する
# 旧バージョンが登録済みでも、新しい定義に置き換える（何回実行してもOK）
if grep -q "bot-shortcuts-v4" ~/.bashrc 2>/dev/null; then
  echo "登録済みだよ"
  exit 0
fi
if grep -q "bot-shortcuts-v3" ~/.bashrc 2>/dev/null; then
  cat >> ~/.bashrc <<'BASHRC'

# bot-shortcuts-v4
yaypass() { if [ "$#" -ne 0 ]; then echo "使い方は yaypass だけだよ（パスワードは引数に入れないでね）" >&2; return 2; fi; bash ~/bot/update-yay-password.sh; }
BASHRC
  echo "yaypassを追加したよ。ターミナルを開き直すか source ~/.bashrc してね"
  exit 0
fi
if grep -q "bot-shortcuts-v2" ~/.bashrc 2>/dev/null; then
  cat >> ~/.bashrc <<'BASHRC'

# bot-shortcuts-v4
yayagent() { if [ "$1" = stop ]; then pkill -f yay-agent.js && echo "Yay agent停止"; else bash ~/bot/start-yay-agent.sh; fi; }
yaypass() { if [ "$#" -ne 0 ]; then echo "使い方は yaypass だけだよ（パスワードは引数に入れないでね）" >&2; return 2; fi; bash ~/bot/update-yay-password.sh; }
BASHRC
  echo "yayagentとyaypassを追加したよ。ターミナルを開き直すか source ~/.bashrc してね"
  exit 0
fi
# 旧 bot-shortcuts ブロック（見出し〜call()の行）を削除
if grep -q "bot-shortcuts" ~/.bashrc 2>/dev/null; then
  awk '/^# bot-shortcuts$/{skip=1} skip && /^call\(\)/{skip=0; next} !skip' ~/.bashrc > ~/.bashrc.tmp && mv ~/.bashrc.tmp ~/.bashrc
fi
cat >> ~/.bashrc <<'BASHRC'

# bot-shortcuts-v4
tracker() { if [ "$1" = stop ]; then pkill -f lol-presence.js && echo "トラッカー停止"; else bash ~/bot/start-tracker.sh; fi; }
yay() { if [ "$1" = stop ]; then pkill -f yay-join.js; pkill -f chromium; echo "Yay bot停止"; else bash ~/bot/start-yay.sh "$@"; fi; }
yayagent() { if [ "$1" = stop ]; then pkill -f yay-agent.js && echo "Yay agent停止"; else bash ~/bot/start-yay-agent.sh; fi; }
yaypass() { if [ "$#" -ne 0 ]; then echo "使い方は yaypass だけだよ（パスワードは引数に入れないでね）" >&2; return 2; fi; bash ~/bot/update-yay-password.sh; }
call() { if [ "$1" = stop ]; then for pid in $(pgrep -f discord-call.js 2>/dev/null); do tr '\0' ' ' < /proc/$pid/cmdline 2>/dev/null | grep -q token-call2 || kill $pid 2>/dev/null; done; echo "Discord bot停止(1垢目)"; else bash ~/bot/start-call.sh "$@"; fi; }
call2() { if [ "$1" = stop ]; then pkill -f token-call2 && echo "Discord bot停止(2垢目)"; else bash ~/bot/start-call2.sh "$@"; fi; }
BASHRC
echo "登録したよ。ターミナルを開き直すか source ~/.bashrc してね"
