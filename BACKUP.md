# 外部バックアップ（公式bot）

`DATA_DIR`（RailwayではVolumeの `/data`）にある永続データを暗号化して、
非公開GitHubリポジトリへ定期的に保存します。
RailwayのVolumeが消えても、ここから復元できます。

- 保存先: バックアップ用リポジトリの `backups/official-bot/latest.json.enc`
- 形式: gzip圧縮したJSONアーカイブを AES-256-GCM で暗号化したJSON封筒
- 対象: `vending.json`（＋直前世代の `vending.json.bak`）、`board.json`、
  `giveaways.json`、`backup-<サーバーID>.json` など、`DATA_DIR` 配下の永続データ
- 除外: コード、`node_modules`、ログ、一時ファイル、古い世代コピー
  （`.bak2` / `.bak3` / `.corrupt-*` / `.before-*`）、32MBを超えるファイル、
  トークン・証明書らしきファイル
- `vending.json` が見つからないときは、正常な前回バックアップを
  空の内容で上書きしないよう送信しません

## 1. バックアップ用リポジトリを用意する

1. GitHubで **Private** リポジトリを1つ作ります（例: `bot-backups-private`）。
   他のBOTと共通で使えます（BOTごとにフォルダが分かれます）。
2. そのリポジトリだけにアクセスできる Fine-grained personal access token を作ります。
   - Repository access: 上で作ったバックアップ用リポジトリだけ
   - Permissions: Contents を **Read and write**
3. 暗号化鍵を1つ作ります。次のどちらかを実行して、出てきた文字列を控えます。

```bash
openssl rand -base64 32
```

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

> 鍵を紛失するとバックアップは復元できません。
> トークンと鍵は、チャットやスクリーンショットに貼らず、
> パスワードマネージャーなど安全な場所に保管してください。
> バックアップ用リポジトリは必ずPrivateにしてください
> （中身は暗号化されていますが、公開する理由はありません）。

## 2. Railwayに設定する

公式botのRailwayサービス → Variables に、次の変数を追加します。
値はここには書きません。手順1で用意したものを入れてください。

| 変数名 | 入れるもの | 必須 |
| --- | --- | --- |
| `BACKUP_GITHUB_TOKEN` | 手順1で作ったトークン | 必須 |
| `BACKUP_REPO` | `owner/bot-backups-private` の形（バックアップ用リポジトリ） | 必須 |
| `BACKUP_ENCRYPTION_KEY` | 手順1で作った鍵（base64の32バイト、または64桁hex） | 必須 |
| `BACKUP_INTERVAL_HOURS` | バックアップ間隔（時間）。省略時は `24` | 任意 |
| `BACKUP_INITIAL_DELAY_MINUTES` | 起動後、初回バックアップまでの待ち（分）。省略時は `5` | 任意 |

設定したら再デプロイ（再起動）します。ログで確認できます。

- 有効なとき: `外部バックアップ有効: 初回は約5分後、以後約24時間ごと`
- 成功したとき: `外部バックアップ完了: Nファイル`
- 未設定・形式不正のとき: `バックアップ無効（未設定: ...）` と一度だけ出て、
  botは通常どおり動きます
- 失敗したとき: `外部バックアップ失敗（次回再試行）: ...` と出て、
  次の間隔で自動的に再試行します

トークン・鍵・データ内容はログに出ません。

初回成功後、バックアップ用リポジトリに
`backups/official-bot/latest.json.enc` ができていることを確認してください。
毎回同じファイルが更新されますが、GitHub側のコミット履歴に前回分が残るので、
古い時点のものが必要なときは履歴から取り出せます。

## 3. 復元する

1. バックアップ用リポジトリから `backups/official-bot/latest.json.enc` を
   ダウンロードします。
2. このリポジトリ（公式bot）がある場所で、鍵を環境変数に入れて実行します。
   `<鍵>` の部分は実際の鍵に置き換えてください（チャットには貼らないこと）。

```bash
BACKUP_ENCRYPTION_KEY='<鍵>' node scripts/restore-backup.js latest.json.enc ./restored-data
```

3. `./restored-data` の中に `vending.json` などが展開されます。
   中身を確認してから、botを止めた状態で `DATA_DIR`
   （RailwayならVolumeの `/data`）へ配置し、botを起動してください。

注意:

- 展開先に同名ファイルがあると上書きされます。まず空のフォルダへ展開して
  確認するのが安全です。
- 復元スクリプトは、展開先の外へ出るパスやシンボリックリンク経由の
  書き込みを拒否します。
- 鍵が違う、ファイルが壊れている、パスが不正な場合は、
  書き込みを始める前の検証でエラーになり、何も展開されません。

## 復号検証

起動約20秒後に、自分の `latest.json.enc` をメモリ上で復号して検証し、ファイル数・合計バイト数・成否だけを `verify.json`（同じフォルダ）へ書きます。鍵・トークン・中身・ファイル名は書きません。本番データは上書きしません。
