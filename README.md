# bot

iPhone（Swipterm）で動かすbot置き場。端末側は `~/bot` に置く前提で、
メインのbotと起動スクリプトは直下に置いたままにしてある（パスを変えると端末側が壊れるため）。

## メイン（直下）

| ファイル | 役割 |
|---|---|
| `official-bot.js` | ショップ鯖の公式bot。スラッシュコマンド全19個 |
| `yay-join.js` / `yay-login.js` / `yay-light.js` | Yay無音入室botと自動再ログイン。映像・画像・フォント・通知・計測系を止め、通話維持に必要な通信と無音マイクだけ残す軽量設定 |
| `yay-agent.js` | Discordの `/yay` からYay botを制御するiPhone側agent |
| `update-yay-password.sh` | Yayパスワードだけを非表示入力で更新する |
| `lol-presence.js` | LoLプレイ中表示トラッカー |
| `discord-call.js` | Discord通話居座りbot（1垢目・2垢目共通） |
| `start-*.sh` | 各botの個別起動（git pull と caffeinate 込み） |
| `setup-aliases.sh` | 短いコマンド登録（初回だけ） |

## 短いコマンド

初回だけ登録する。

    bash ~/bot/setup-aliases.sh
    source ~/.bashrc

あとは個別に起動・停止する。一括起動はしない。
`tracker` / `yay` / `yayagent` / `call` / `call2` で起動、止める時は後ろに `stop`。
Yayのパスワードを変えた時は `yaypass` を実行する。入力は画面に出ず、確認入力後に `~/yay-login.txt` の1行目メールを残して2行目だけを差し替え、権限を600にする。
新しいYayルームは `yay` の後ろにルームURL、新しい通話相手は `call` / `call2` の後ろにユーザーIDを付ける。
Discordから制御する時は、先にiPhoneで `yayagent` を起動しておき、本店で管理者が `/yay` を使うとボタン付きパネルを設置できる。パネルでは「1 ログイン」でYayへログインし、完了後に「2 起動」からルームへ入る（起動はURL入力モーダル付き、空なら前回のルーム）。直接実行する `/yay action:login`・`/yay action:start`・`/yay action:stop`・`/yay action:status` も使える。LoLトラッカーも同じ制御チャンネル経由で `tracker-start`・`tracker-stop`・`tracker-status` を受け付ける（Museから起動・停止できる）。

## 公式botの再起動

    cd ~/bot && git pull
    pkill -f official-bot.js
    nohup node --experimental-websocket official-bot.js --register-guild=1543966492549320707 > official-bot.log 2>&1 &

## その他フォルダ

| フォルダ | 中身 |
|---|---|
| `tools/` | 単発ツール（メッセージ削除、Valorant表示） |
| `archive/` | テスト・調査用（aaaa、yay-recon） |
| `roblox/` | Roblox用Lua |
| `memopad/` | MemoPadアプリ（GitHub Actionsでビルド） |

## ルール

- トークンは端末のファイル（権限600）だけに置く。リポジトリに絶対入れない。
  `token*.txt`、ログ、状態ファイルは `.gitignore` で除外済み。
- 「push済み」「端末で実行済み」「実動作確認済み」は分けて扱う。
- 破壊的操作（削除・権限変更）は dry_run か確認ボタンで先に中身を見る。

