#!/bin/bash
# Yay botだけ起動（無音・ミュートなし）
# 使い方: bash start-yay.sh [ルームURL]（省略時は前回のルーム）
cd ~/bot || exit 1
git pull -q 2>/dev/null
swipterm caffeinate 2>/dev/null
if [ -n "$1" ]; then echo "$1" > .yay-room; fi
YAY_ROOM=$(cat .yay-room 2>/dev/null)
if [ -z "$YAY_ROOM" ]; then echo "ルームURLを指定してね"; exit 1; fi
if [ ! -d node_modules/puppeteer-core ]; then
  echo "puppeteer-core が無いので入れ直します"
  npm install puppeteer-core || { echo "npm install 失敗"; exit 1; }
fi
if [ ! -f /home/iphone/silent.wav ]; then echo "silent.wav がありません"; exit 1; fi
if [ ! -f /home/iphone/yay-login.txt ]; then echo "yay-login.txt がありません"; exit 1; fi
chmod 600 /home/iphone/yay-login.txt 2>/dev/null
if [ ! -x /usr/bin/chromium ]; then echo "chromium がありません"; exit 1; fi
if ! command -v xvfb-run >/dev/null 2>&1; then echo "xvfb-run がありません"; exit 1; fi
pkill -f yay-join.js 2>/dev/null
pkill -f chromium 2>/dev/null
sleep 2
rm -f /home/iphone/yay-profile/SingletonLock /home/iphone/yay-profile/SingletonCookie /home/iphone/yay-profile/SingletonSocket 2>/dev/null
if [ -f yay-join.log ] && [ "$(wc -c < yay-join.log)" -gt 5242880 ]; then mv yay-join.log yay-join.log.old; fi
nohup xvfb-run -a -s "-screen 0 800x600x24" node --max-old-space-size=64 yay-join.js "$YAY_ROOM" --music /home/iphone/silent.wav > yay-join.log 2>&1 &
echo "Yay bot起動: $YAY_ROOM"
sleep 6
if pgrep -f yay-join.js >/dev/null; then
  echo "起動確認 OK"
  tail -n 5 yay-join.log
else
  echo "起動直後に落ちました。ログ:"
  tail -n 5 yay-join.log
  exit 1
fi
