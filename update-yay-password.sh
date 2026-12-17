#!/bin/bash
# Yayのパスワードだけを更新する。
# パスワードは画面・引数・ログ・履歴に出さず、~/yay-login.txt の2行目だけを差し替える。

umask 077

LOGIN_FILE="$HOME/yay-login.txt"
TMP_FILE=""
PASSWORD=""
PASSWORD_CONFIRM=""

cleanup() {
  PASSWORD=""
  PASSWORD_CONFIRM=""
  unset PASSWORD PASSWORD_CONFIRM
  if [ -n "$TMP_FILE" ] && [ -e "$TMP_FILE" ]; then
    rm -f -- "$TMP_FILE"
  fi
}
trap cleanup EXIT
trap 'printf "\n中止したよ\n" >&2; exit 130' INT TERM

if [ "$#" -ne 0 ]; then
  echo "使い方は yaypass だけだよ（パスワードは引数に入れないでね）" >&2
  exit 2
fi

if [ -L "$LOGIN_FILE" ] || [ ! -f "$LOGIN_FILE" ]; then
  echo "~/yay-login.txt がないよ。先に1行目メール・2行目パスワードで作ってね" >&2
  exit 1
fi

IFS= read -r EMAIL < "$LOGIN_FILE" || true
EMAIL=${EMAIL%$'\r'}
if [ -z "$EMAIL" ]; then
  echo "~/yay-login.txt の1行目（メール）が空だよ" >&2
  exit 1
fi

printf '新しいYayパスワードを入力してね（画面には出ないよ）\n' >&2
IFS= read -r -s -p '新しいパスワード: ' PASSWORD
printf '\n' >&2
if [ -z "$PASSWORD" ]; then
  echo "パスワードが空だよ" >&2
  exit 1
fi

IFS= read -r -s -p 'もう一度入力: ' PASSWORD_CONFIRM
printf '\n' >&2
if [ "$PASSWORD" != "$PASSWORD_CONFIRM" ]; then
  echo "パスワードが一致しなかったよ。変更していないよ" >&2
  exit 1
fi
PASSWORD_CONFIRM=""
unset PASSWORD_CONFIRM

TMP_FILE=$(mktemp "$HOME/.yay-login.txt.tmp.XXXXXX") || {
  echo "一時ファイルを作れなかったよ" >&2
  exit 1
}
chmod 600 "$TMP_FILE"

{
  printf '%s\n' "$EMAIL"
  printf '%s\n' "$PASSWORD"
  tail -n +3 -- "$LOGIN_FILE"
} > "$TMP_FILE" || {
  echo "書き込みに失敗したよ。変更していないよ" >&2
  exit 1
}

PASSWORD=""
unset PASSWORD
chmod 600 "$TMP_FILE"
mv -f -- "$TMP_FILE" "$LOGIN_FILE" || {
  echo "置き換えに失敗したよ" >&2
  exit 1
}
TMP_FILE=""
chmod 600 "$LOGIN_FILE"

echo "Yayパスワードを更新したよ"
