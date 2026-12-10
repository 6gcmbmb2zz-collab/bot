#!/bin/bash
# トラッカー / Yay / Discord通話 bot を一括停止する
pkill -f lol-presence.js 2>/dev/null && echo "トラッカー停止"
pkill -f yay-join.js 2>/dev/null && echo "Yay bot停止"
pkill -f discord-call.js 2>/dev/null && echo "Discord bot停止"
pkill -f chromium 2>/dev/null
echo "全部止めたよ"
