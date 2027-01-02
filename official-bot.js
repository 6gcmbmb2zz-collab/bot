// official-bot.js — Discord公式Botアカウント用の最小スターター（依存パッケージなし）
// /ping に Pong! と返すだけ。SwiptermのNode 20で動く想定。
// トークンは同じフォルダの token-official.txt に入れる（チャットやスクショに貼らない）。
// 初回だけコマンド登録つきで起動: node --experimental-websocket official-bot.js --register
// 2回目以降: node --experimental-websocket official-bot.js
// サーバー限定で即反映させたい時: node --experimental-websocket official-bot.js --register-guild=<サーバーID>
// 止め方: pkill -f official-bot.js
const BOT_BUILD = "2027-01-02-giveaway-admin-panel-v2-v4"; // healthで再デプロイ反映を確認するための印
const fs = require("fs");
const path = require("path");
const http = require("http");
const { startExternalBackup, parseEncryptionKey, createBackupEnvelope, decryptBackupEnvelope } = require("./external-backup");
const { createHealthLog, sanitizeHealthText } = require("./health-log");
const healthLog = createHealthLog({ dataDir: process.env.DATA_DIR || __dirname, selfTest: process.argv.includes("--self-test") });
if (!process.argv.includes("--self-test")) healthLog.install();
// 起動時処理・未入金24時間キャンセルの件数をhealthで読み取れる形で残す（件数と時刻だけ）。
const maintenanceStats={startupExpireOrders:null,lastExpireOrders:null,totalExpireOrders:0,
  devAccessRole:{startupScan:null,totalGranted:0,joinGranted:0,startupGranted:0,lastGrantedAt:null}};
function recordExpireOrdersRun(count,cancelled,reverted){
  const run={at:new Date().toISOString(),count,cancelled,reverted};
  if(!maintenanceStats.startupExpireOrders) maintenanceStats.startupExpireOrders=run;
  maintenanceStats.lastExpireOrders=run;
  maintenanceStats.totalExpireOrders+=count;
  return run;
}
// ntfy通知（補助経路）の設定。MUSE_NOTIFY_TOPIC をRailwayに設定すると有効になる。
function museNotifyTopic() { return String(process.env.MUSE_NOTIFY_TOPIC || "").trim(); }
let museNotifyDisabledLogged = false;
let museNotifyLastErrorAt = 0;
// 多重起動防止：古いbotが残ってたら止めてから起動する
try {
  if (!process.argv.includes("--self-test")) {
  const pidFile = path.join(__dirname, ".official-bot-node.pid");
  const oldPid = Number(fs.readFileSync(pidFile, "utf8").trim());
  if (oldPid && oldPid !== process.pid) { try { process.kill(oldPid, "SIGKILL"); } catch (e) {} }
  fs.writeFileSync(pidFile, String(process.pid));
  }
} catch (e) {}

const COMMANDS = [
  { name: "ping", description: "Botが生きてるか確認する", type: 1 },
  {
    name: "delete-all-channels",
    description: "このサーバーのチャンネルを全部消す（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8", // Administrator
    options: [
      { name: "exclude", description: "残すチャンネルID（カンマ区切り）", type: 3, required: false },
      { name: "dry_run", description: "trueなら消さずに一覧だけ表示", type: 5, required: false },
    ],
  },
  {
    name: "nuke",
    description: "このチャンネルのメッセージを全部消す（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "clone-category",
    description: "カテゴリの権限設定をそのままコピーして新しいカテゴリを作る（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8", // Administrator
    options: [
      { name: "category_id", description: "複製元カテゴリID", type: 3, required: true },
      { name: "name", description: "新しいカテゴリ名", type: 3, required: true, max_length: 100 },
    ],
  },
  {
    name: "vending-setup",
    description: "自販機（半自動）の支払い案内と注文カテゴリを設定する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
    options: [
      { name: "payment_text", description: "支払い案内（省略で本店の設定を引き継ぐ）", type: 3, required: false, max_length: 500 },
      { name: "category_id", description: "注文チケットカテゴリID（このサーバーのもの。既存鯖だけ省略可）", type: 3, required: false },
      { name: "log_channel_id", description: "売上ログ投稿先チャンネルID（省略で前回設定を保持）", type: 3, required: false },
      { name: "notify_user_id", description: "注文が入ったらメンションする運営のユーザーID（省略で前回設定を保持）", type: 3, required: false },
      { name: "buyer_category_id", description: "購入者専用カテゴリID（省略で前回設定を保持）", type: 3, required: false },
      { name: "product_category_id", description: "商品チャンネル用カテゴリID（省略で前回設定を保持）", type: 3, required: false },
    ],
  },
  {
    name: "vending-panel",
    description: "このチャンネルに自販機パネルを投稿する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "vending-seed-renewal",
    description: "リニューアル商品をカテゴリごとに自販機へ登録する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "vending-clear-products",
    description: "自販機の商品を全部削除する（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "vending-permanent-excluded",
    description: "永久更新の対象外商品一覧を見る（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "vending-import",
    description: "vending.jsonを添付して自販機データを引き継ぐ（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
    options: [
      { name: "file", description: "vending.json", type: 11, required: true },
    ],
  },
  {
    name: "setup-buyer-channels",
    description: "購入者専用カテゴリ・チャンネル・ロールを作る（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "admin-panel",
    description: "運営ボタン（対応状況・お知らせ）を投稿する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "jisseki-panel",
    description: "実績報告フォームのボタンを投稿する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "panel",
    description: "チケットのボタン全部を自分だけに表示する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "kousin",
    description: "このチケットの最初のボタンに返信・定型文ボタンを追加する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "purge-word",
    description: "サーバー内の指定ワードを含むメッセージを全部消す（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
    options: [
      { name: "word", description: "消すワード（例: 詐欺）", type: 3, required: true, max_length: 100 },
      { name: "dry_run", description: "trueなら消さずに件数だけ表示", type: 5, required: false },
    ],
  },
  {
    name: "saku",
    description: "このチャンネルを消す（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "smm-panel",
    description: "このチャンネルにSNS拡散（フォロ爆）パネルを投稿する（管理者のみ）",
    type: 1, default_member_permissions: "8",
  },
  {
    name: "smm-add",
    description: "SNS拡散の商品を手動登録する（管理者のみ）",
    type: 1, default_member_permissions: "8",
    options: [
      { name: "service_id", description: "業者側の商品ID", type: 3, required: true, max_length: 50 },
      { name: "name", description: "商品名（客向け表示）", type: 3, required: true, max_length: 100 },
      { name: "cost_rate", description: "1000件あたり仕入れ値（円）", type: 10, required: true, min_value: 0 },
      { name: "category", description: "カテゴリ", type: 3, required: false, choices: ["Instagram","TikTok","X","Threads","YouTube","Facebook","Telegram","Discord","その他"].map(c=>({name:c,value:c})) },
      { name: "min", description: "最小数量（省略で100）", type: 4, required: false, min_value: 1 },
      { name: "max", description: "最大数量（省略で100000）", type: 4, required: false, min_value: 1 },
      { name: "guaranteed", description: "減少保証ありならtrue", type: 5, required: false },
    ],
  },
  {
    name: "smm-import",
    description: "業者からSNS拡散の商品を読み込んで自動登録する（管理者のみ・APIキー必要）",
    type: 1, default_member_permissions: "8",
    options: [
      { name: "category", description: "カテゴリで絞る", type: 3, required: false, choices: ["Instagram","TikTok","X","Threads","YouTube","Facebook","Telegram","Discord","その他"].map(c=>({name:c,value:c})) },
      { name: "keyword", description: "商品名・カテゴリの検索ワード", type: 3, required: false, max_length: 100 },
      { name: "limit", description: "取り込む上限（1〜50、省略で20）", type: 4, required: false, min_value: 1, max_value: 50 },
    ],
  },
  {
    name: "smm-list",
    description: "SNS拡散の登録商品を見る（管理者のみ）",
    type: 1, default_member_permissions: "8",
  },
  {
    name: "smm-delete",
    description: "SNS拡散の商品を削除する（管理者のみ）",
    type: 1, default_member_permissions: "8",
    options: [{ name: "service_id", description: "業者側の商品ID", type: 3, required: true, max_length: 50 }],
  },
  {
    name: "verify-panel",
    description: "このチャンネルに認証パネルを投稿する（管理者のみ）",
    type: 1, default_member_permissions: "8",
  },
  {
    name: "ticket-panel",
    description: "このチャンネルにチケット作成パネルを投稿する（管理者のみ）",
    type: 1, default_member_permissions: "8",
  },
  {
    name: "invites",
    description: "招待数を確認する",
    type: 1,
    options: [{ name: "user", description: "確認するユーザー（省略で自分）", type: 6, required: false }],
  },
  {
    name: "invite-ranking",
    description: "招待数ランキングを更新する（管理者のみ）",
    type: 1, default_member_permissions: "8",
  },
  {
    name: "giveaway-cancel",
    description: "抽選を取り消す（管理者のみ・確認ボタン付き。当選処理・クーポンDMは行わない）",
    type: 1,
    default_member_permissions: "8",
    options: [{ name: "message_id", description: "抽選投稿のメッセージID（両店抽選はどちらか一方）", type: 3, required: true, max_length: 30 }],
  },
  {
    name: "ticket-delete",
    description: "このチャンネル（チケット）を消す（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
  },
];

const pendingDeletes = new Map(); // key -> { guildId, channelIds, userId, expires }

// 複数鯖対応: 既存鯖の固定IDはデフォルト値としてだけ残し、他guildでは使わない
const MAIN_GUILD_ID = "1543966492549320707";
const SECOND_GUILD_ID_EARLY = "1582929983246967015";
const SHOP_GUILD_IDS = [MAIN_GUILD_ID, SECOND_GUILD_ID_EARLY];
const OWN_SHOP_GUILD_IDS = [MAIN_GUILD_ID, SECOND_GUILD_ID_EARLY];
function isOwnShopGuild(guildId){ return OWN_SHOP_GUILD_IDS.includes(String(guildId||"")); }
function isShopGuild(guildId){ return SHOP_GUILD_IDS.includes(String(guildId||"")); }
// 運営操作（入金確認・クーポン・お知らせ・対応状況・自販機設定など）は本人だけ。
// Administrator権限だけでは実行できない。OWNER_ID環境変数があればそれも本人として扱う。
const OWNER_USER_IDS = new Set(["1539610672558510241",
  ...String(process.env.OWNER_ID||"").split(",").map(x=>x.trim()).filter(x=>/^\d{15,20}$/.test(x))]);
function isOwnerUserId(userId){ return OWNER_USER_IDS.has(String(userId||"")); }
function interactionUserId(d){ return d&&d.member&&d.member.user?String(d.member.user.id||""):(d&&d.user?String(d.user.id||""):""); }
// チケットが見えるのは本人・客・botだけ（名前ロールへは許可しない）。
// 管理者権限持ちと鯖主はDiscord仕様上、権限上書きに関係なく見える分が残る。
function ticketOverwrites(guildId,userId,botId,notifyUserId){
  const ow=[{id:String(guildId),type:0,allow:"0",deny:"1024"},{id:String(userId),type:1,allow:"3072",deny:"0"}];
  for(const id of OWNER_USER_IDS) if(id!==String(userId)) ow.push({id,type:1,allow:"3072",deny:"0"});
  if(notifyUserId&&isOwnerUserId(notifyUserId)&&String(notifyUserId)!==String(userId)
      &&!ow.some(o=>o.id===String(notifyUserId))) ow.push({id:String(notifyUserId),type:1,allow:"3072",deny:"0"});
  return withBotChannelOverwrite(ow,botId);
}
// Server Stats（メンバー数等をチャンネル名で表示）。本店・2号店のみ。
// dev鯖分はdev-botへ移管したため公式botでは更新しない（既存チャンネルは消さない）。
const DEV_GUILD_ID = "1586260844306628692";
// dev鯖の利用条件: 本店・2号店の両方に参加していれば「ゲーム代行利用可」ロールを自動付与する。
// 既にロールを持っている人はそのまま使える。退室してもロールは剥奪しない。
const DEV_ACCESS_ROLE_ID = "1586883150884118639";
const DEV_ACCESS_GUILD_IDS = [MAIN_GUILD_ID, SECOND_GUILD_ID_EARLY, DEV_GUILD_ID];
function devAccessShouldGrant(state){
  const s = state || {};
  return !s.isBot && !!s.inMain && !!s.inSecond && !!s.inDev && !s.hasRole;
}
// 両店参加判定API（GET /api/shop-member）用。参加可否だけを返し、メンバー情報は出さない。
function isValidShopMemberUserId(userId){ return /^\d{15,20}$/.test(String(userId || "")); }
function shopMemberStatus(inMain, inSecond){
  return { inMain: !!inMain, inSecond: !!inSecond, both: !!inMain && !!inSecond };
}
// 両店参加済み（both=true）は60秒キャッシュ、未参加（both=false）は参加直後にすぐ反映できるよう10秒だけキャッシュする。
function shopMemberCacheTtlMs(body){ return body && body.both ? 60000 : 10000; }
// devメンバー一覧から、両店参加済み・ロールなし・botでない人のユーザーIDを拾う（起動時走査用）。
function devAccessCandidateUserIds(devMembers, mainUserIds, secondUserIds){
  const out = [];
  for (const m of devMembers || []) {
    const user = m && m.user;
    if (!user || !user.id) continue;
    const userId = String(user.id);
    if (devAccessShouldGrant({ isBot: !!user.bot, inMain: mainUserIds.has(userId),
      inSecond: secondUserIds.has(userId), inDev: true,
      hasRole: Array.isArray(m.roles) && m.roles.map(String).includes(DEV_ACCESS_ROLE_ID) })) out.push(userId);
  }
  return out;
}
function recordDevAccessGrant(source){
  const st = maintenanceStats.devAccessRole;
  st.totalGranted++;
  if (source === "startup") st.startupGranted++; else st.joinGranted++;
  st.lastGrantedAt = new Date().toISOString();
}
const SERVER_STATS_GUILD_IDS = [MAIN_GUILD_ID, SECOND_GUILD_ID_EARLY];
const SERVER_STATS_CATEGORY_NAME = "📊 Server Stats 📊";
const SERVER_STATS_DEFS = [
  { key: "member", label: "Member Count" },
  { key: "bot", label: "Bot Count" },
  { key: "channel", label: "Channel Count" },
  { key: "role", label: "Role Count" },
  { key: "user", label: "User Count" },
];
// チャンネル名変更は1チャンネルにつき10分2回まで。更新は10分間隔に抑える。
const SERVER_STATS_UPDATE_MS = 10 * 60 * 1000;
function serverStatsChannelName(key, value){
  const def = SERVER_STATS_DEFS.find(d => d.key === key);
  if(!def) return null;
  const n = Math.max(0, Math.floor(Number(value) || 0));
  return def.label + ": " + n;
}
// 鍵アイコン表示にするための上書き。接続拒否だけではスピーカー表示のままなので、
// @everyoneは閲覧も拒否し、認証済みロールだけ閲覧許可・接続拒否にする
// （他チャンネルと同じ「@everyone閲覧拒否／認証済み閲覧許可」の形）。
// 認証済みロールが見つからない時は、誰にも見えなくならないよう閲覧許可に戻す。
const PERM_VIEW_CHANNEL = 1024n;
const PERM_CONNECT = 1048576n;
function serverStatsOverwrites(guildId, verifiedRoleId, botId){
  const gid = String(guildId);
  const base = verifiedRoleId
    ? [
        { id: gid, type: 0, allow: "0", deny: String(PERM_VIEW_CHANNEL | PERM_CONNECT) },
        { id: String(verifiedRoleId), type: 0, allow: String(PERM_VIEW_CHANNEL), deny: String(PERM_CONNECT) },
      ]
    : [{ id: gid, type: 0, allow: String(PERM_VIEW_CHANNEL), deny: String(PERM_CONNECT) }];
  return withBotChannelOverwrite(base, botId);
}
function serverStatsOverwritesMatch(existing, desired){
  const norm = (list) => (Array.isArray(list) ? list : [])
    .map(o => String(o.id) + ":" + o.type + ":" + String(BigInt(o.allow || "0")) + ":" + String(BigInt(o.deny || "0")))
    .sort().join(",");
  return norm(existing) === norm(desired);
}
function serverStatsCounts(input){
  const members = Array.isArray(input && input.members) ? input.members : [];
  const bot = members.filter(m => m && m.user && m.user.bot).length;
  const listed = members.length;
  const approx = Number(input && input.approximateMemberCount) || 0;
  return {
    member: approx > 0 ? approx : listed,
    bot,
    channel: Math.max(0, Math.floor(Number(input && input.channelCount) || 0)),
    role: Math.max(0, Math.floor(Number(input && input.roleCount) || 0)),
    user: Math.max(0, listed - bot),
  };
}
// 入室したら即永久BANするユーザーID。環境変数 BANNED_USER_IDS（カンマ区切り）で上書き可。
const BANNED_USER_IDS = new Set(
  String(process.env.BANNED_USER_IDS || "1290960165016961057")
    .split(",").map(s => s.trim()).filter(s => /^\d{15,20}$/.test(s))
);
// 管理者権限なしで公式botが各チャンネルで作業するための上書き許可。
// チャンネル側で@everyoneが閲覧・発言拒否になっているため、bot本人への
// 上書きが無いと自販機パネル・お知らせ・注文チケット等が壊れる。
const BOT_CHANNEL_ALLOW = 16n|64n|1024n|2048n|8192n|16384n|32768n|65536n|131072n|262144n|17179869184n|34359738368n|68719476736n|274877906944n;
const BOT_OVERWRITE_SKIP_CATEGORY_IDS = new Set(["1581570613988818984", "1581252779140325427"]);
function withBotChannelOverwrite(overwrites, botId){
  const ow=(overwrites||[]).map(o=>({id:String(o.id),type:o.type,allow:String(o.allow||"0"),deny:String(o.deny||"0")}));
  if(!botId) return ow;
  let mine=ow.find(o=>o.id===String(botId)&&o.type===1);
  if(!mine){ mine={id:String(botId),type:1,allow:"0",deny:"0"}; ow.push(mine); }
  mine.allow=String(BigInt(mine.allow)|BOT_CHANNEL_ALLOW);
  mine.deny=String(BigInt(mine.deny)&~BOT_CHANNEL_ALLOW);
  return ow;
}
const DANGEROUS_ROLE_PERMS = 8n|2n|4n|16n|32n|8192n|131072n|268435456n|536870912n|1099511627776n;
const MAIN_GUILD_DEFAULTS = {
  categoryId: "1581252779140325427",
  logChannelId: "1581248595582124046",
  buyerCategoryId: "1581570613988818984",
  productCategoryId: "1581248619426750495",
};

const ANNOUNCEMENT_TARGETS = [
  { guildId: MAIN_GUILD_ID, storeName: "本店", channelId: "1582933557461127171" },
  { guildId: "1582929983246967015", storeName: "2号店", channelId: "1582970826947567616" },
];
const ANNOUNCEMENT_MAX_LENGTH = 2000;
// clone map の「対応状況-support-status」: 本店 1581248534336774214 → 2号店 1582970814406463488
const SUPPORT_STATUS_TARGETS = [
  { guildId: MAIN_GUILD_ID, storeName: "本店", channelId: "1581248534336774214" },
  { guildId: "1582929983246967015", storeName: "2号店", channelId: "1582970814406463488" },
];
// dev鯖の対応状況はdev-bot名義で出すため、制御チャンネル経由で中継する
const DEV_SUPPORT_STATUS = { controlChannelId: "1586354538422603818", devBotId: "1586261543820070985", channelId: "1587749645449306253", eggChannelId: "1586016037382656051" };
const SUPPORT_STATUS_MESSAGES = {
  available: "# 🟢 対応できます\n\n> 現在、対応できます。\n> お気軽にお問い合わせください。",
  unavailable: "# 🔴 対応できません\n\n> 現在、対応できません。\n> ご購入は自販機と公式サイトをご利用ください。\n> 対応できるようになりましたら、こちらでお知らせします。",
  bath: "# 🛁 お風呂に入ります\n\n> お風呂に入るため、しばらく対応できません。\n> ご購入は自販機と公式サイトをご利用ください。\n> 戻りましたら、こちらでお知らせします。",
  errand: "# 📌 用事があります\n\n> 用事があるため、しばらく対応できません。\n> ご購入は自販機と公式サイトをご利用ください。\n> 戻りましたら、こちらでお知らせします。",
  sleep: "# 🌙 寝ます\n\n> 寝るため、しばらく対応できません。\n> ご購入は自販機と公式サイトをご利用ください。\n> 起きましたら、こちらでお知らせします。",
  school: "# 🏫 学校に行きます\n\n> 学校に行くため、しばらく対応できません。\n> ご購入は自販機と公式サイトをご利用ください。\n> 戻りましたら、こちらでお知らせします。",
};
const SUPPORT_STATUS_LABELS = {
  available: "🟢 対応できます",
  unavailable: "🔴 対応できません",
  bath: "🛁 お風呂に入ります",
  errand: "📌 用事があります",
  sleep: "🌙 寝ます",
  school: "🏫 学校に行きます",
};
// 対応状況の文は、内容・文字装飾そのままで枠入りパネルで出す。
// 切り替えのたびに新しいパネルを投稿し、既存の通常投稿も起動時・
// panel-refresh時に同じ投稿のままパネルへ編集する（並び・履歴を変えない）。
const SUPPORT_STATUS_HEADINGS = Object.values(SUPPORT_STATUS_MESSAGES).map(t => t.split("\n")[0]);
function supportStatusPanelBody(content) {
  return panelContainerBody(String(content || ""), []);
}
function supportStatusMessageText(m) {
  return String((m && m.content) || "") || panelBodyText(m);
}
function isSupportStatusMessage(m) {
  if (!m || !m.author || !m.author.bot) return false;
  if (Array.isArray(m.attachments) && m.attachments.length) return false;
  if (panelBodyCustomIds(m).length) return false;
  const text = supportStatusMessageText(m);
  if (!text || text.length > 500) return false;
  return SUPPORT_STATUS_HEADINGS.some(h => text === h || text.startsWith(h + "\n"));
}
async function relayEggSupportStatus(content) {
  await api("POST", "/channels/" + DEV_SUPPORT_STATUS.controlChannelId + "/messages", {
    content: "<@" + DEV_SUPPORT_STATUS.devBotId + "> DEV_CONTROL_V1 " + JSON.stringify({ action: "egg-support-status-panel", channelId: DEV_SUPPORT_STATUS.eggChannelId, content }),
    allowed_mentions: { users: [DEV_SUPPORT_STATUS.devBotId], parse: [] },
  });
}
function currentSupportStatus() {
  const st = (typeof vending !== "undefined" && vending.config && vending.config.supportStatus) || null;
  const key = st && SUPPORT_STATUS_MESSAGES[st.key] ? st.key : "available";
  return { key, label: SUPPORT_STATUS_LABELS[key], message: SUPPORT_STATUS_MESSAGES[key], updatedAt: (st && st.updatedAt) || null };
}
const PROTECTED_CHANNEL_IDS = new Set([
  ...ANNOUNCEMENT_TARGETS.map(t=>t.channelId), ...SUPPORT_STATUS_TARGETS.map(t=>t.channelId),
  MAIN_GUILD_DEFAULTS.logChannelId]);
function protectedCategoryIds(guildId){
  const cfg=(typeof vending!=="undefined"&&vending.guilds&&vending.guilds[String(guildId)])||{};
  return new Set([cfg.categoryId,cfg.buyerCategoryId,MAIN_GUILD_DEFAULTS.categoryId,MAIN_GUILD_DEFAULTS.buyerCategoryId].filter(Boolean).map(String));
}
function isProtectedChannel(ch, guildId){
  if(!ch) return true;
  if(PROTECTED_CHANNEL_IDS.has(String(ch.id))||PROTECTED_CHANNEL_IDS.has(String(ch.parent_id||""))) return true;
  const cats=protectedCategoryIds(guildId||ch.guild_id);
  if(cats.has(String(ch.id))||cats.has(String(ch.parent_id||""))) return true;
  try{ const cfg=vending.guilds[String(guildId||ch.guild_id)]||{};
    if([cfg.logChannelId,cfg.panelChannelId].filter(Boolean).map(String).includes(String(ch.id))) return true;
  }catch(e){}
  return false;
}
// 常設パネル共通builder。Components V2 Container（枠）の中に本文とボタン／セレクトを入れる。
// 初回投稿・再投稿・自動更新は必ずこのbuilderを通し、自動更新でボタンが消えないようにする。
// 本文は装飾なしの plain text（見出し記号・太字・引用・小文字記号を使わない）。価格は本文の下側に置く。
// V2では content / embeds を使えないため、本文は TextDisplay（type 10）で出す。
const COMPONENTS_V2_FLAG=32768; // IS_COMPONENTS_V2 (1 << 15)
const PANEL_ACCENT_COLOR=0x8F8CC3; // 従来パネルembedと同じ色
const COUPON_PANEL_MARKER="クーポン・抽選パネル（運営のみ）";
function panelContainerBody(text,rows,opts){
  // textの要素に {separator:true} を混ぜると、その位置に区切り線（type 14）を入れる。
  // dev-botの自販機パネルと同じく、見出し・案内・商品一覧を区切り線で分けるために使う。
  // {section:"本文",thumbnailUrl:"..."} はSection（type 9）+Thumbnail（type 11）で
  // 本文の横に画像を出す（実績報告フォームのアバター保持用）。
  // opts.accentColor を渡すと枠色を変えられる（省略時は従来のPANEL_ACCENT_COLOR）。
  const inner=[];
  for(const t of (Array.isArray(text)?text:[text])){
    if(t&&typeof t==="object"&&t.separator){ inner.push({type:14,divider:true,spacing:1}); continue; }
    if(t&&typeof t==="object"&&typeof t.section==="string"){
      if(t.section.length>0) inner.push(t.thumbnailUrl
        ? {type:9,components:[{type:10,content:t.section}],accessory:{type:11,media:{url:String(t.thumbnailUrl)}}}
        : {type:10,content:t.section});
      continue;
    }
    const s=String(t==null?"":t);
    if(s.length>0) inner.push({type:10,content:s});
  }
  // rowsの要素に {text:"-# 見出し"} / {separator:true} を混ぜると、
  // ボタンの種類ごとに小見出しと区切り線で分けて出せる（/panel用）。
  const rowItems=(rows||[]).filter(r=>r&&((Array.isArray(r.components)&&r.components.length>0)||r.separator||(typeof r.text==="string"&&r.text.length>0)));
  if(inner.length&&rowItems.length) inner.push({type:14,divider:true,spacing:1});
  for(const r of rowItems){
    if(r.separator){ inner.push({type:14,divider:true,spacing:1}); continue; }
    if(typeof r.text==="string"){ inner.push({type:10,content:r.text}); continue; }
    inner.push(r);
  }
  const accent=(opts&&(opts.accentColor!=null?opts.accentColor:opts.accent_color));
  return {flags:COMPONENTS_V2_FLAG|((opts&&opts.flags)||0),
    components:[{type:17,accent_color:(Number.isInteger(accent)&&accent>=0&&accent<=0xFFFFFF)?accent:PANEL_ACCENT_COLOR,components:inner}],
    allowed_mentions:(opts&&opts.allowed_mentions)||{parse:[]}};
}
// パネル本文（TextDisplay）の取り出し。旧形式メッセージでも空文字を返して落ちない。
function panelBodyText(body){
  const out=[];
  const walk=(list)=>{ for(const c of list||[]){ if(!c) continue;
    if(c.type===10&&c.content) out.push(String(c.content));
    if(Array.isArray(c.components)) walk(c.components); } };
  walk(body&&body.components);
  return out.join("\n");
}
// 枠の中まで含めた custom_id 一覧（Container配下のボタン／セレクトも拾う）。
function panelBodyCustomIds(body){
  const out=[];
  const walk=(list)=>{ for(const c of list||[]){ if(!c) continue;
    if(c.custom_id) out.push(String(c.custom_id));
    if(Array.isArray(c.components)) walk(c.components); } };
  walk(body&&body.components);
  return out;
}

// 注文チケット・入金確認後・商品ごとのお渡し文など、チケット内投稿を
// 内容・文字装飾そのままで枠入りパネルにする。ボタンは枠の中。
// メンションは本文中に入れたまま allowed_mentions で通知する。
function ticketPanelBody(text,rows,allowed){
  const chunks=[]; let chunk="";
  for(const line of String(text==null?"":text).split("\n")){
    if(chunk&&chunk.length+1+line.length>3500){ chunks.push(chunk); chunk=line; }
    else chunk=chunk?chunk+"\n"+line:line;
  }
  if(chunk||!chunks.length) chunks.push(chunk);
  return panelContainerBody(chunks,rows||[],{allowed_mentions:allowed||{parse:[]}});
}
// 投稿済みメッセージ（通常投稿・枠入りパネル両対応）から本文を取り出す。
function messageText(m){ return String((m&&m.content)||"")||panelBodyText(m); }
// 枠の中まで含めたボタン行（type 1）の一覧。/kousin でパネルのボタンを直す時に使う。
function panelActionRows(msg){
  const rows=[];
  const walk=(list)=>{ for(const c of list||[]){ if(!c) continue;
    if(c.type===1&&Array.isArray(c.components)) rows.push(JSON.parse(JSON.stringify(c)));
    else if(Array.isArray(c.components)) walk(c.components); } };
  walk(msg&&msg.components);
  return rows;
}

// ---- 高速化（2027-01-01）: 処理を分けて並行にし、客のボタンを詰まらせない ----
// 運用: 小さい変更はためて1回でpushする（pushのたびに再デプロイ＋起動時更新が走るため）。
// コード側の準備として、(a) パネル本文が変わっていない時は編集APIを打たない、
// (b) 起動時・定期のパネル/統計更新は注文処理と別レーンで並行に走らせる、
// (c) 同じ定期処理が重なったら1件にまとめる、を入れている。
// stateレーン（同時1件）: 注文・クーポン・チケット・招待集計など、状態の読み書きが競合する処理。
//   客・運営の操作（interactive）は、まだ始まっていない定期処理（background）より先に実行する。
// panelレーン（同時3件）: パネル編集・Server Statsなど、注文状態と競合しないAPI処理。
//   こちらが長引いてもstateレーンのボタン処理は待たされない。
function createWorkQueue(concurrency){
  const limit=Math.max(1,concurrency||1);
  const interactive=[], background=[], queuedByKey=new Map();
  let running=0;
  function pump(){
    while(running<limit){
      const job=interactive.shift()||background.shift();
      if(!job) return;
      if(job.key&&queuedByKey.get(job.key)===job) queuedByKey.delete(job.key);
      running++;
      (async()=>{
        try{ job.resolve(await job.fn()); }
        catch(e){ job.reject(e); }
        finally{ running--; pump(); }
      })();
    }
  }
  function enqueue(fn,opts){
    const o=opts||{};
    const key=o.key?String(o.key):null;
    // 同じ定期処理が「待ち」にある間は1件にまとめる。実行中に来た分は、
    // 最新の状態で1回だけ再実行する（実行中の古い内容で終わらせないため）。
    if(key&&queuedByKey.has(key)) return queuedByKey.get(key).promise;
    let resolve,reject;
    const promise=new Promise((res,rej)=>{ resolve=res; reject=rej; });
    const job={fn,key,promise,resolve,reject};
    if(key) queuedByKey.set(key,job);
    (o.background?background:interactive).push(job);
    pump();
    return promise;
  }
  return { enqueue,
    stats:()=>({running,interactive:interactive.length,background:background.length}) };
}
const stateWorkQueue=createWorkQueue(1);
const panelWorkQueue=createWorkQueue(3);
function withVendingLock(fn){ return stateWorkQueue.enqueue(fn); }
function withBackgroundLock(key,fn){ return stateWorkQueue.enqueue(fn,{background:true,key}); }
function withPanelWork(key,fn){ return panelWorkQueue.enqueue(fn,{key}); }
function workQueueStats(){ return {state:stateWorkQueue.stats(),panel:panelWorkQueue.stats()}; }
// 独立したAPI処理を上限付きで並行実行する（結果は入力順を保つ）。
async function mapWithConcurrency(items,limit,fn){
  const list=Array.isArray(items)?items:[];
  const out=new Array(list.length);
  let next=0;
  async function worker(){
    while(next<list.length){
      const i=next++;
      out[i]=await fn(list[i],i);
    }
  }
  await Promise.all(Array.from({length:Math.min(Math.max(1,limit||1),list.length)},worker));
  return out;
}
// パネル本文のハッシュ。変わっていないパネルは編集APIを打たず、存在確認だけにする。
// これで「まとめて1回push」した後の再起動でも、全パネル編集の待ちが発生しない。
function panelBodyHash(body){
  const text=JSON.stringify(body||{});
  let h1=0x811c9dc5, h2=0x01000193;
  for(let i=0;i<text.length;i++){
    const c=text.charCodeAt(i);
    h1=Math.imul(h1^c,0x01000193)>>>0;
    h2=Math.imul(h2^(c+ i),0x85ebca6b)>>>0;
  }
  return text.length+":"+h1.toString(16)+":"+h2.toString(16);
}
let panelHashesDirty=false;
function panelHashStore(){
  try{
    if(!vending||typeof vending!=="object") return null;
    if(!vending.config||typeof vending.config!=="object"||Array.isArray(vending.config)) vending.config={};
    if(!vending.config.panelBodyHashes||typeof vending.config.panelBodyHashes!=="object"||Array.isArray(vending.config.panelBodyHashes))
      vending.config.panelBodyHashes={};
    return vending.config.panelBodyHashes;
  }catch(e){ return null; }
}
function rememberPanelHash(messageId,body){
  const store=panelHashStore();
  if(!store||!messageId) return;
  const hash=panelBodyHash(body);
  if(store[String(messageId)]!==hash){ store[String(messageId)]=hash; panelHashesDirty=true; }
  const keys=Object.keys(store);
  if(keys.length>600) for(const k of keys.slice(0,keys.length-600)) delete store[k];
}

// ---- 再デプロイなしで文面を替える仕組み（2027-01-01 高速化v2）----
// パネル本文の上書きは DATA_DIR の vending.json（config.panelTextOverrides）に置く。
// 変更は既存の制御経路（制御チャンネルへ公式bot自身が投稿した OFFICIAL_CONTROL_V1）
// からだけ受け付ける。客・運営の通常投稿では変えられない（なりすまし防止は既存判定）。
// 壊れた・長すぎる・目印（マーカー）が無い上書きは無視して、元の本文のまま出す。
const PANEL_TEXT_CATS=["sns・サブスク","アプリ","ゲーム","エミュレータ","サービス","課金・サブスク代行-sns・サブスク","課金・サブスク代行-ゲーム","Discord系"];
const PANEL_TEXT_MAX=3500;
function panelTextMarkerFor(key){
  const markers={"admin":"運営パネル","coupon":COUPON_PANEL_MARKER,
    "verify":(typeof VERIFY_PANEL_MARKER!=="undefined"?VERIFY_PANEL_MARKER:"認証パネル"),
    "support-ticket":(typeof SUPPORT_TICKET_PANEL_MARKER!=="undefined"?SUPPORT_TICKET_PANEL_MARKER:"チケット作成パネル")};
  return markers[key]||null;
}
function isPanelTextKey(key){
  const k=String(key||"");
  if(["admin","coupon","verify","support-ticket","vending-flow"].includes(k)) return true;
  return k.startsWith("vending-desc:")&&PANEL_TEXT_CATS.includes(k.slice("vending-desc:".length));
}
function validatePanelTextOverride(key,text){
  if(!isPanelTextKey(key)) return {ok:false,error:"unknown panel text key"};
  const t=typeof text==="string"?text:"";
  if(!t.trim()||t.length>PANEL_TEXT_MAX) return {ok:false,error:"panel text length"};
  if(/@everyone|@here/.test(t)) return {ok:false,error:"panel text mention"};
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) return {ok:false,error:"panel text control char"};
  const marker=panelTextMarkerFor(key);
  if(marker&&!t.includes(marker)) return {ok:false,error:"panel text marker missing"};
  return {ok:true,text:t};
}
function panelTextOverrideFrom(data,key){
  try{
    const store=data&&data.config&&data.config.panelTextOverrides;
    if(!store||typeof store!=="object"||Array.isArray(store)) return null;
    const v=validatePanelTextOverride(key,store[key]);
    return v.ok?v.text:null; // 壊れたデータは旧表示（元の本文）維持
  }catch(e){ return null; }
}
function panelTextOverride(key){
  try{ return panelTextOverrideFrom(vending,key); }catch(e){ return null; }
}
function panelTextOverrideKeys(){
  try{
    const store=vending&&vending.config&&vending.config.panelTextOverrides;
    if(!store||typeof store!=="object"||Array.isArray(store)) return [];
    return Object.keys(store).filter(k=>validatePanelTextOverride(k,store[k]).ok);
  }catch(e){ return []; }
}
// ---- 死んだパネル設定の掃除（404確定分だけ）----
// チャンネルが鯖のチャンネル一覧に無い、または鯖自体にアクセスできない（bot退出・鯖削除）
// 場合だけ「死んだ」と確定する。一覧に在る（生きている）チャンネルは絶対に外さない。
// 触らない指定カテゴリ自体のIDも外さない。外すのは設定の参照だけで、Discord側は消さない。
function isApiNotFound(e){ return /-> 404/.test(String(e&&e.message||e||"")); }
function shouldPruneDeadPanel(channelId,guildChannelIds,guildAccessible){
  const cid=String(channelId||"");
  if(!/^\d{15,20}$/.test(cid)) return false;
  if(BOT_OVERWRITE_SKIP_CATEGORY_IDS.has(cid)) return false;
  if(guildAccessible===false) return true;
  if(!guildChannelIds) return false; // 確認できていない分は外さない
  return !guildChannelIds.has(cid);
}
function deadPanelChannelStoreFrom(data){
  if(!data||typeof data!=="object") return {};
  if(!data.config||typeof data.config!=="object"||Array.isArray(data.config)) data.config={};
  if(!data.config.deadPanelChannels||typeof data.config.deadPanelChannels!=="object"||Array.isArray(data.config.deadPanelChannels))
    data.config.deadPanelChannels={};
  return data.config.deadPanelChannels;
}
function isDeadPanelChannel(channelId){
  try{ return !!deadPanelChannelStoreFrom(vending)[String(channelId||"")]; }catch(e){ return false; }
}
function pruneDeadPanelRefs(data,deadIds){
  const dead=new Set([...(deadIds||[])].map(String).filter(id=>!BOT_OVERWRITE_SKIP_CATEGORY_IDS.has(id)));
  if(!data||typeof data!=="object"||!dead.size) return 0;
  let pruned=0;
  for(const cfg of Object.values(data.guilds||{})){
    if(!cfg||typeof cfg!=="object") continue;
    if(cfg.panelChannelId&&dead.has(String(cfg.panelChannelId))){
      cfg.panelChannelId=null; cfg.panelMessageId=null; cfg.panelMessageIds=[]; pruned++;
    }
    if(cfg.panelChannels&&typeof cfg.panelChannels==="object"){
      for(const [cat,pc] of Object.entries(cfg.panelChannels)){
        if(pc&&pc.channelId&&dead.has(String(pc.channelId))){ delete cfg.panelChannels[cat]; pruned++; }
      }
    }
  }
  const config=(data.config&&typeof data.config==="object")?data.config:{};
  const smm=(config.smm&&typeof config.smm==="object")?config.smm:null;
  if(smm){
    for(const [gid,panel] of Object.entries(smm.panels||{})){
      if(panel&&panel.channelId&&dead.has(String(panel.channelId))){ delete smm.panels[gid]; pruned++; }
    }
    for(const [gid,sc] of Object.entries(smm.shopChannels||{})){
      if(!sc||typeof sc!=="object") continue;
      if(sc.descriptionChannelId&&dead.has(String(sc.descriptionChannelId))){ sc.descriptionChannelId=null; sc.descriptionMessageId=null; pruned++; }
      if(sc.vendingChannelId&&dead.has(String(sc.vendingChannelId))){ sc.vendingChannelId=null; pruned++; }
    }
  }
  for(const [gid,saved] of Object.entries(config.verifyTicketPanels||{})){
    if(!saved||typeof saved!=="object") continue;
    if(saved.verifyChannelId&&dead.has(String(saved.verifyChannelId))){ saved.verifyChannelId=null; saved.verifyMessageId=null; pruned++; }
    if(saved.inquiryChannelId&&dead.has(String(saved.inquiryChannelId))){ saved.inquiryChannelId=null; saved.ticketMessageId=null; pruned++; }
  }
  for(const [gid,saved] of Object.entries(config.jissekiPanels||{})){
    if(!saved||typeof saved!=="object") continue;
    if(saved.jissekiChannelId&&dead.has(String(saved.jissekiChannelId))){ saved.jissekiChannelId=null; saved.jissekiMessageId=null; pruned++; }
  }
  return pruned;
}
// 404が出たチャンネルが本当に消えているか、鯖のチャンネル一覧で確認してから掃除する。
// 確認結果は呼び出し側のMapに鯖ごとにキャッシュし、同じ鯖で何度も一覧を取らない。
async function verifyAndPruneDeadPanelChannel(guildId,channelId,cache){
  const cid=String(channelId||"");
  if(!/^\d{15,20}$/.test(cid)||BOT_OVERWRITE_SKIP_CATEGORY_IDS.has(cid)) return false;
  if(isDeadPanelChannel(cid)){ pruneDeadPanelRefs(vending,new Set([cid])); return true; }
  const gid=String(guildId||"");
  let check=cache&&cache.get(gid);
  if(!check){
    check=(async()=>{
      try{
        const channels=await api("GET","/guilds/"+gid+"/channels");
        return {accessible:true,ids:new Set((Array.isArray(channels)?channels:[]).map(c=>String(c.id)))};
      }catch(e){
        if(/-> (403|404)/.test(String(e.message||""))) return {accessible:false,ids:null};
        return {accessible:null,ids:null}; // 一時的な失敗では外さない
      }
    })();
    if(cache) cache.set(gid,check);
  }
  const r=await check;
  if(!shouldPruneDeadPanel(cid,r.ids,r.accessible)) return false;
  deadPanelChannelStoreFrom(vending)[cid]={guildId:gid,at:Date.now()};
  const pruned=pruneDeadPanelRefs(vending,new Set([cid]));
  console.log("死んだパネル設定を掃除: guild="+gid+" channel="+cid+" refs="+pruned);
  return true;
}
// ---- 定期処理の分散・忙しい時の見送り ----
function periodicDelayMs(baseMs,jitterMs,rand){
  const r=typeof rand==="number"?rand:Math.random();
  return Math.max(1000,Math.floor(baseMs+Math.max(0,jitterMs||0)*Math.min(1,Math.max(0,r))));
}
// setIntervalの代わり。毎回ジッターを足して集中をずらし、客の操作が溜まっている時は
// 少し後へずらす（上限回数まで。無限に先送りはしない）。
function schedulePeriodic(fn,baseMs,jitterMs,opts){
  const o=opts||{};
  let defers=0,stopped=false;
  const run=async()=>{
    if(stopped) return;
    if(o.busyCheck&&defers<(o.maxDefers==null?5:o.maxDefers)){
      let busy=false; try{ busy=!!o.busyCheck(); }catch(e){}
      if(busy){ defers++; const t=setTimeout(run,o.deferMs||60000); if(t.unref)t.unref(); return; }
    }
    defers=0;
    try{ await fn(); }catch(e){ try{console.error("定期処理に失敗:",e.message);}catch(_){} }
    if(stopped) return;
    const t=setTimeout(run,periodicDelayMs(baseMs,jitterMs));
    if(t.unref)t.unref();
  };
  const first=setTimeout(run,periodicDelayMs(baseMs,jitterMs));
  if(first.unref)first.unref();
  return {stop:()=>{stopped=true;}};
}
function customerBusy(){
  try{ const q=workQueueStats(); return q.state.interactive>0; }catch(e){ return false; }
}
// 429の待ち時間。Retry-After（本文・ヘッダの大きい方）を尊重し、上限30秒＋少しのジッター。
function retryWaitMs(bodySec,headerSec,jitterMs){
  const sec=Math.max(Number(bodySec)||0,Number(headerSec)||0,0.25);
  const jitter=typeof jitterMs==="number"?jitterMs:Math.floor(Math.random()*250);
  return Math.min(30000,Math.max(250,Math.ceil(sec*1000)))+Math.max(0,jitter);
}
// 先に defer した interaction へ、通常の返信内容を編集で出すための本文。
// flags（本人だけに見える等）は defer 時に決まるため、編集では送らない。
function interactionEditBody(data){
  const body=Object.assign({},data||{});
  // 本人だけ表示（64）はdefer時に決まるが、Components V2の印は編集でも付け直す
  // （付けないと枠入りパネルへの編集が弾かれる）。
  if(Number(body.flags)&COMPONENTS_V2_FLAG) body.flags=COMPONENTS_V2_FLAG;
  else delete body.flags;
  if(typeof body.content!=="string") body.content="";
  if(body.content.length>2000) body.content=body.content.slice(0,1990)+"…";
  if(!Array.isArray(body.embeds)) body.embeds=[];
  if(!Array.isArray(body.components)) body.components=[];
  if(!body.allowed_mentions) body.allowed_mentions={parse:[]};
  return body;
}
// 既存パネルの自動更新。旧形式（content/embeds）からV2へ変える編集は、
// content/embedsを同じ編集で空にしないと弾かれる場合があるため、失敗したら空にして再試行する。
async function patchPanelMessage(channelId,messageId,body,opts){
  const o=opts||{};
  if(o.skipIfUnchanged){
    const store=panelHashStore();
    if(store&&store[String(messageId)]===panelBodyHash(body)){
      // 本文は同じ。消えていないことだけ確認して、編集APIは打たない。
      if(o.existing) return {id:messageId,skipped:true};
      try{ const cur=await api("GET","/channels/"+channelId+"/messages/"+messageId);
        if(cur&&cur.id) return {id:messageId,skipped:true};
      }catch(e){ if(!/-> 404/.test(e.message)) throw e; }
      // 404なら下の編集へ進み、呼び出し側の再投稿に任せる。
    }
  }
  try{ const r=await api("PATCH","/channels/"+channelId+"/messages/"+messageId,body);
    rememberPanelHash(messageId,body); return r; }
  catch(e){
    if(/-> 404/.test(e.message)) throw e;
    const r=await api("PATCH","/channels/"+channelId+"/messages/"+messageId,{...body,content:"",embeds:[]});
    rememberPanelHash(messageId,body); return r;
  }
}
// 自販機パネルのボタン。dev-botの自販機と同じ「購入する／商品説明／使い方」の並び。
// 永久更新対象外一覧は運営パネルへ移動したため、ここには置かない。
// 旧「更新」ボタンのハンドラは古いパネル用に残す。
function vendingPanelButtonComponents(hasItems){return [{type:1,components:[
  {type:2,style:1,label:"購入する",custom_id:"vending-open",disabled:!hasItems},
  {type:2,style:2,label:"商品説明",custom_id:"vending-desc-open"},
  {type:2,style:2,label:"使い方",custom_id:"vending-help"},
]}];}
// 自販機パネルの表記はdev-bot（卵の卵・ぷにぷにのdev自販機）とまったく同じ形にする。
// 見出しは自販機チャンネル名と同じ、案内はカテゴリごとの説明＋購入方法4手順、
// 商品は「**商品名**／> 説明／**価格：○○円**／-# オプション：名前（+○○円） / …」で、
// カテゴリ見出し行（○○（N個））や末尾の「全N商品」行は付けない。
const VENDING_PANEL_FLOW=[
  "**購入方法**",
  "1. 下の **「購入する」** を押す",
  "2. 商品とオプションを選ぶ（オプションは複数選択できます）",
  "3. 合計を確認してPayPayで入金し、**「支払い完了」** を押す",
  "4. 注文チケットが開くので、PayPayの表示名を書いてください",
  "",
  "マネーライトは＋20%です。入金確認後に商品をお渡しします。",
].join("\n");
const VENDING_PANEL_TITLES={
  "sns・サブスク":"sns・サブスク改造自販機",
  "アプリ":"アプリ自販機",
  "ゲーム":"ゲーム格安・改造自販機",
  "エミュレータ":"エミュレータ自販機",
  "サービス":"サービス自販機",
  "課金・サブスク代行-sns・サブスク":"課金・サブスク代行-sns・サブスク自販機",
  "課金・サブスク代行-ゲーム":"課金・サブスク代行-ゲーム自販機",
  "Discord系":"discord系自販機",
};
const VENDING_PANEL_IPA_DESC=[
  "iPhoneだけで完結します。導入・署名サポート付き、動作保証あり。",
  "**IPAを入れたことがない方は、導入サポートを必ずご購入ください。**",
  "永久更新は商品価格の250%です。",
  "",
  VENDING_PANEL_FLOW,
].join("\n");
const VENDING_PANEL_DESCS={
  "sns・サブスク":VENDING_PANEL_IPA_DESC,
  "アプリ":VENDING_PANEL_IPA_DESC,
  "ゲーム":VENDING_PANEL_IPA_DESC,
  "エミュレータ":VENDING_PANEL_IPA_DESC,
  "サービス":["導入サポート・完全サポートは、各商品のオプションからも付けられます。","",VENDING_PANEL_FLOW].join("\n"),
  "課金・サブスク代行-sns・サブスク":["課金・サブスク代行です。IPAではありません。手数料込みの価格です。","期間の変更はオプション（差額）で選んでください。","",VENDING_PANEL_FLOW].join("\n"),
  "課金・サブスク代行-ゲーム":["課金・サブスク代行です。IPAではありません。手数料込みの価格です。","個数・期間の変更はオプション（差額）で選んでください。","",VENDING_PANEL_FLOW].join("\n"),
  "Discord系":["BOTの貸出とソスコの自販機です。ソスコはオプションで付けられます。手数料込みの価格です。","自販機BOT貸出は無料です。","",VENDING_PANEL_FLOW].join("\n"),
};
function vendingPanelTitle(catFilter){ return VENDING_PANEL_TITLES[catFilter]||(catFilter?catFilter+"自販機":"自販機"); }
function vendingPanelDescText(catFilter){
  const descOverride=catFilter?panelTextOverride("vending-desc:"+catFilter):null;
  if(descOverride) return descOverride;
  const base=VENDING_PANEL_DESCS[catFilter]||VENDING_PANEL_FLOW;
  const flowOverride=panelTextOverride("vending-flow");
  if(flowOverride&&base.includes(VENDING_PANEL_FLOW)) return base.replace(VENDING_PANEL_FLOW,flowOverride);
  return flowOverride&&base===VENDING_PANEL_FLOW?flowOverride:base;
}
// 金額はdev-botと同じ「○○円」表記。0円だけ「¥0」にする。
function vendingPanelPriceText(price){ const n=Number(price)||0; return n===0?"¥0":n.toLocaleString("ja-JP")+"円"; }
function vendingPanelProductLine(x,descText,optionLabels){
  let line="**"+x.name+"**"+(x.stock===0?"（売り切れ）":"");
  if(descText) line+="\n> "+descText;
  line+="\n**価格："+vendingPanelPriceText(x.price)+"**"+(x.stock>0?"｜在庫 "+x.stock:"");
  if(optionLabels&&optionLabels.length) line+="\n-# オプション："+optionLabels.join(" / ");
  return line;
}
// 商品説明ボタンもdev-bot（卵の卵・ぷにぷにのdev自販機）とまったく同じ表示にする。
// 押すと「説明を見たい商品を選んでください。」＋商品メニュー（価格・売り切れ付き）が出て、
// 商品を選ぶと同じメッセージが説明Embed（見出し・説明・オプション・在庫・価格の順で価格は一番下）に
// 更新され、メニューも残るので続けて別の商品も見られる。
function vendingDescTrunc(s,n){ s=String(s||""); return s.length>n?s.slice(0,n-1)+"…":s; }
function vendingDescMenuComponents(items){
  return selectRows("vending-desc-select",items.map(p=>({label:String(p.name).slice(0,100),value:p.id,description:vendingDescTrunc(vendingPanelPriceText(p.price)+(p.stock===0?"｜売り切れ":""),100)})),"説明を見たい商品を選んでください",1,true);
}
// 紹介チャンネルの紹介文から、dev-botの長い説明と同じく見出し・オプション一覧・価格表記を外す。
// オプションと価格は説明Embedの下の欄で出す（紹介文側と実際の価格がずれる商品があるため）。
// 課金代行の「料金」表はdev-botでも説明文に残っているので外さない。
function vendingDescCleanText(text,productName){
  const lines=String(text||"").replace(/\r\n?/g,"\n").split("\n");
  const out=[]; let skipLevel=0;
  for(const line of lines){
    const h=line.match(/^(#{1,3})\s*(.*)$/);
    if(h){
      const level=h[1].length, head=h[2].replace(/^[^\p{L}\p{N}]+/u,"").trim();
      if(skipLevel&&level>skipLevel) continue;
      skipLevel=0;
      if(/^(価格|オプション)/.test(head)){ skipLevel=level; continue; }
      // 先頭の商品名見出しはEmbedのタイトルと重なるので出さない
      if(!out.some(x=>x.trim())&&(level===1||(productName&&head.includes(productName)))) continue;
    }else if(skipLevel) continue;
    out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}
function vendingProductDescText(product,longText,shortText){
  const long=vendingDescCleanText(longText,product&&product.name);
  if(long) return long;
  if(String(shortText||"").trim()) return String(shortText).trim();
  const cat=String((product&&product.category)||"");
  if(cat.startsWith("課金・サブスク代行")) return "課金・サブスク代行です。IPAではありません。手数料込みの価格です。";
  if(["sns・サブスク","アプリ","ゲーム","エミュレータ"].includes(cat)) return "iPhoneだけで完結します。導入・署名サポート付き、動作保証あり。";
  return "詳しい説明は注文チケットでお問い合わせください。";
}
function vendingProductDescEmbed(product,descText,optionLabels,machineTitle){
  const free=Number(product.price)===0;
  const fields=[{name:"オプション",value:vendingDescTrunc(optionLabels&&optionLabels.length?optionLabels.map(x=>"・"+x).join("\n"):"なし",1024)}];
  if(product.stock===0) fields.push({name:"在庫",value:"売り切れ",inline:true});
  else if(product.stock>0) fields.push({name:"在庫",value:product.stock+"個",inline:true});
  fields.push({name:"価格",value:"**"+vendingPanelPriceText(product.price)+"**",inline:true});
  return {
    author:{name:free?"無料貸出":"自販機"},
    title:vendingDescTrunc("商品説明："+product.name,256),
    description:vendingDescTrunc(descText,2000),
    color:0x8F8CC3,
    fields,
    footer:{text:vendingDescTrunc(machineTitle||"自販機",200)},
    timestamp:new Date().toISOString(),
  };
}
// 購入の流れ（支払い方法→カテゴリ→商品→オプション→カート→合計確認）は、
// dev-botの購入画面と同じ見た目にする。小さい「自販機」→見出し→案内→
// 区切り線→欄（商品・価格・オプション・合計・PayPayリンク）→区切り線→
// メニュー／ボタン、を1枚の枠入りパネルに入れる。ボタンとメニューは枠の中。
// 本人だけに見える返信（flags 64）で出す。custom_idと処理は今まで通り。
function vendingFlowBody(opts){
  const o=opts||{};
  const header="-# "+(o.author||"自販機")+"\n## "+String(o.title||"自販機")+(o.desc?"\n"+o.desc:"");
  let sections=(o.sections||[]).filter(s=>s&&String(s.value||"").length)
    .map(s=>"**"+s.name+"**\n"+s.value);
  const footer=o.footer?"-# "+o.footer:"";
  // Components V2のテキスト合計上限（4000字）に収める。最後の欄
  // （合計確認ではPayPayのお支払い案内）は削らず、前の欄から詰める。
  const LIMIT=3700;
  let total=header.length+footer.length+sections.reduce((a,s)=>a+s.length,0);
  for(let i=0;i<sections.length-1&&total>LIMIT;i++){
    const cut=Math.min(sections[i].length-40,total-LIMIT);
    if(cut<=0) continue;
    sections[i]=sections[i].slice(0,sections[i].length-cut-14)+"\n…（ほかはメニューで選べます）";
    total-=cut;
  }
  if(total>LIMIT&&sections.length){
    const last=sections.length-1;
    sections[last]=sections[last].slice(0,Math.max(0,sections[last].length-(total-LIMIT)-1))+"…";
  }
  const texts=[header];
  if(sections.length) texts.push({separator:true},sections.join("\n\n"));
  if(footer) texts.push(footer);
  return panelContainerBody(texts,o.rows||[],{flags:64});
}
// 商品選択の1行。dev-botと同じ「1. **商品名** — **300円**｜説明｜オプション：…」。
function vendingFlowProductLine(index,product,descText,optionLabels,available){
  let line=(index+1)+". **"+product.name+"** — **"+vendingPanelPriceText(product.price)+"**";
  if(descText) line+="｜"+descText;
  if(typeof available==="number"&&available>=0) line+="｜残り"+available;
  if(optionLabels&&optionLabels.length) line+="｜オプション："+optionLabels.join(" / ");
  return vendingDescTrunc(line,260);
}
function vendingFlowProductSection(items,descOf,optionsOf,availableOf,offset){
  const lines=items.map((p,i)=>vendingFlowProductLine((offset||0)+i,p,descOf?descOf(p):"",optionsOf?optionsOf(p):[],availableOf?availableOf(p):null));
  let text="",shown=0;
  for(const line of lines){
    if(text&&text.length+line.length+1>2400) break;
    text+=(text?"\n":"")+line; shown++;
  }
  if(shown<lines.length) text+="\nほか "+(lines.length-shown)+" 件（メニューから選べます）";
  return text;
}
// PayPayリンクは分かりやすく：見出しリンク＋URLそのまま＋リンクボタンの3点で出す。
function paypayUrlFromText(text){
  const m=String(text||"").match(/https?:\/\/[^\s<>\]]+/);
  return m?m[0].replace(/[)）」』。、]+$/,""):"";
}
function vendingPaypayLinkButton(url){
  return {type:2,style:5,label:"💳 PayPayで支払う",url:String(url)};
}
function vendingPaymentSectionText(opts){
  const o=opts||{};
  const total=Number(o.total)||0;
  if(total===0){
    return "### 合計：0円\n\n"+(o.zeroNote||zeroTotalPaymentNote(o.couponDiscount));
  }
  const url=paypayUrlFromText(o.paymentText);
  const extra=String(o.paymentText||"").replace(url,"").trim();
  return "### 合計：**"+total.toLocaleString("ja-JP")+"円**"+(o.payType==="lite"?"（PayPayマネーライト＋20%）":"（PayPayマネー）")
    +(extra?"\n"+extra:"")
    +"\n\n**1. 下の「PayPayで支払う」ボタン、またはリンクをタップしてください**"
    +(url?"\n### 👉 [PayPayで支払う]("+url+")\n"+url:"")
    +"\n\n**2. 金額に「"+total+"」と入力して送金してください**"
    +"\n※金額を間違えると確認に時間がかかります。"
    +"\n\n**3. 送金できたら、下の「支払い完了」ボタンを押してください**"
    +"\n\n金額は確認できるので、不正があった場合、BAN等の対応をします。";
}
function adminPanelComponents(){return [
{text:"-# 🟢 対応状況"},
{type:1,components:[{type:2,style:3,label:"〇 対応できます",custom_id:"admin-support-status:available"},{type:2,style:4,label:"✕ 対応できません",custom_id:"admin-support-status:unavailable"}]},
{text:"-# 💤 対応できない理由"},
{type:1,components:[{type:2,style:2,label:"学校",custom_id:"admin-support-status:school"},{type:2,style:2,label:"お風呂",custom_id:"admin-support-status:bath"},{type:2,style:2,label:"用事",custom_id:"admin-support-status:errand"},{type:2,style:2,label:"寝ます",custom_id:"admin-support-status:sleep"}]},
{text:"-# 📢 お知らせ・一覧"},
{type:1,components:[{type:2,style:1,label:"お知らせ",custom_id:"admin-announcement"},{type:2,style:2,label:"永久更新対象外一覧",custom_id:"vending-permex-list"}]},
{text:"-# 🔧 パネル更新"},
{type:1,components:[{type:2,style:2,label:"運営パネル更新",custom_id:"admin-panel-update"}]}];}
// 導入①②・PC・VPNはボタンが多すぎるためチケット内パネルからは削除済み（2026-12-31）。
// リンクは /panel の単独パネルに加え、自販機注文・チケット開設時のパネルにも戻す（2026-12-31）。
// 旧リンクボタンと custom_id を分けるので、/kousin で古いリンクだけ外して新しいリンクに替える。
// ガイドファイル自体と押下ハンドラは残すので、古いパネルから押されても動く。
const REMOVED_GUIDE_BUTTON_IDS=new Set(["guide-file:01_SideInstaller.html","guide-file:02_LiveContainer.html","guide-file:03_iLoader.html","guide-file:04_VPN.html","paypay-link-post"]);
function guidePanelComponents(){return [{type:1,components:[{type:2,style:1,label:"新導入",custom_id:"guide-file:05_Zeus.html"},{type:2,style:2,label:"SideStore修正版ガイド",custom_id:"guide-file:06_SideStoreFix.html"},{type:2,style:2,label:"Feather導入ガイド",custom_id:"guide-file:07_Feather.html"}]}];}
function ticketReplyButton(){return {type:2,style:1,label:"返信（運営のみ）",custom_id:"ticket-reply"};}
function paypayLinkButton(){return {type:2,style:2,label:"リンク（運営のみ）",custom_id:"panel-paypay-link-post"};}
// 問い合わせチケット用入金確認。注文データがあれば既存の入金確認処理へつなぎ、
// 注文データがない手動購入チケットでは入金確認文を送って二重送信を防ぐ（2026-12-31）。
// チケット開設時・/kousin で出す分はこのボタンで、商品のお渡し案内まで送る従来文のまま。
function panelPaymentConfirmButton(){return {type:2,style:3,label:"入金確認（運営のみ）",custom_id:"panel-payment-confirm"};}
// /panel で出す分だけ別ボタンにする。入金確認文は短文にし、商品のお渡し案内を一文だけ足す（2027-01-01）。
// 開設時パネルや注文チケットの入金確認と混ざらないよう custom_id を分ける。
function panelCommandPaymentConfirmButton(){return {type:2,style:3,label:"入金確認（運営のみ）",custom_id:"panel-command-payment-confirm"};}
function panelCommandPaymentConfirmText(){return "ご連絡ありがとうございます。入金を確認いたしました。\n商品のお渡しはこのチケットで案内します。";}
// /panel 専用のサポートボタン。月が変わってサポートが切れた相手へ、新しいサポートの購入を案内する（2027-01-01）。
// チケット開設時パネルには出さず、/panel で出した分だけ定型文の行に足す。
function panelSupportButton(){return {type:2,style:2,label:"サポート",custom_id:"panel-support-expired"};}
function panelSupportExpiredText(){
  return "ご連絡ありがとうございます。月が変わりましたので、ご購入いただいていたサポート期間は終了いたしました。\n\n"
    +"引き続きサポートをご希望の場合は、新しいサポートをご購入ください。\n\n"
    +"導入サポート：500円\n完全サポート：300円\n\n"
    +"ご購入後、こちらのチケットでお知らせください。確認でき次第、サポートを再開いたします。";
}
// /panel の単独パネル。注文分は入金確認・チケット削除・返信・定型文・リンク・サポート・ガイドを出す。
// キャンセルと追加注文は注文チケット側のパネルだけに出し、/panelからは出さない（2027-01-02）。
// /panel の問い合わせ分では入金確認・チケットを閉じる・返信・定型文・リンク・サポート・ガイドを出す。
// チケット開設時のパネルはチケットを閉じると追加注文だけ（2027-01-02）。
// 運営のみのボタンは、既存ハンドラ側の運営チェックをそのまま使う。
function panelCommandOrderFirstRow(order){
  const pending=order.pendingAmount!=null?order.pendingAmount:Math.max(0,(order.price||0)-(order.paidAmount||0));
  return [
    {type:2,style:3,label:"入金確認（運営のみ）",custom_id:"vending-confirm:"+order.id+":"+pending},
    {type:2,style:4,label:"チケット削除（運営のみ）",custom_id:"ticket-delete-ask"},ticketReplyButton()];
}
// 注文チケットに投稿するパネルはキャンセルと追加注文だけ（2027-01-02）。
// 入金確認などの運営用ボタンは /panel 側に残す（キャンセル・追加注文は /panel には出さない）。
function orderTicketPanelComponents(order){
  return [{type:1,components:[
    {type:2,style:4,label:"キャンセル",custom_id:"vending-cancel:"+order.id},
    {type:2,style:1,label:"追加注文",custom_id:"vending-open"}]}];
}
function supportTicketPanelFirstRow(){
  return [panelPaymentConfirmButton(),{type:2,style:4,label:"チケットを閉じる",custom_id:"support-ticket-close"},ticketReplyButton()];
}
// 問い合わせチケット開設時のパネルはチケットを閉じると追加注文だけ（2027-01-02）。
// 入金確認・返信・定型文・リンク・ガイドなどの運営用ボタンは /panel 側に残す。
function supportTicketPanelComponents(){
  return [{type:1,components:[
    {type:2,style:4,label:"チケットを閉じる",custom_id:"support-ticket-close"},
    {type:2,style:1,label:"追加注文",custom_id:"vending-open"}]}];
}
function panelCommandComponents(order,isSupportTicket){
  // ボタンは種類ごとに段を分け、小見出しと区切り線で見やすくする（2027-01-02）。
  // 対応（入金確認・閉じる／削除）／返信・定型文／案内（リンク・サポート）／ガイド。
  // ボタンの種類・custom_id・ハンドラは従来どおりで、並びも変えない。
  const firstRow=order?panelCommandOrderFirstRow(order)
    :[panelCommandPaymentConfirmButton(),{type:2,style:4,label:"チケットを閉じる",custom_id:"support-ticket-close"},ticketReplyButton()];
  const replyButton=firstRow.find(b=>b.custom_id==="ticket-reply");
  const actionButtons=firstRow.filter(b=>b!==replyButton);
  if(order&&isSupportTicket)
    actionButtons.push(supportTicketPanelFirstRow().find(b=>b.custom_id==="support-ticket-close"));
  if(order&&(order.status==="paid"||order.everPaid)&&(order.paidPermanentIds||order.permanentIds||[]).length)
    actionButtons.push({type:2,style:1,label:"ロール付与を再試行（運営のみ）",custom_id:"vending-role-retry:"+order.id});
  // SNS拡散の未発注分は、客に見えるチケット内ではなく /panel（本人だけ表示）から再発注・手動発注済みにできる（2027-01-02）。
  if(order) actionButtons.push(...smmPanelButtons(order));
  const groups=[
    {label:"-# 対応",buttons:actionButtons},
    {label:"-# 返信・定型文",buttons:[replyButton,...ticketTemplateButtons(),panelAchievementButton()]},
    {label:"-# 案内",buttons:[paypayLinkButton(),panelSupportButton()]},
    {label:"-# ガイド",buttons:guidePanelComponents()[0].components},
  ];
  const rows=[];
  groups.forEach((g,i)=>{
    if(i>0) rows.push({separator:true});
    rows.push({text:g.label});
    rows.push({type:1,components:g.buttons});
  });
  return rows;
}
// /panel はチャンネルへ投稿せず、実行した本人にだけ見える ephemeral 返信で出す（2027-01-01）。
// flags 64 = EPHEMERAL。ボタン押下時のハンドラ・custom_id は従来どおり。
function panelCommandReplyData(order,isSupportTicket){
  return panelContainerBody("チケットパネル",panelCommandComponents(order,isSupportTicket),{flags:64});
}
// 定型文ボタン。入金確認の文は緑の「入金確認（運営のみ）」ボタン側へ移し、
// 定型文・入金確認ボタンは削除済み（2026-12-31）。導入サポート案内も
// ガイド3件（新導入・SideStore修正版・Feather）と被るため削除済み。
// 古いパネルに残っていたら /kousin で外す。
// 定型文ボタンは押してもお渡しの処理自体は行わない。
const REMOVED_TEMPLATE_BUTTON_IDS=new Set(["ticket-template:payment","ticket-template:intro-support"]);
// 実績を書いてもらうチャンネル（実績-記入）。店ごとに違うためguildで引く。
const ACHIEVEMENT_WRITE_CHANNEL_IDS={
  "1543966492549320707":"1581256624901853256",
  "1582929983246967015":"1582970839094272131",
};
const TICKET_TEMPLATES=[
  {kind:"delivery",label:"定型文・受け渡し"},
  {kind:"night",label:"定型文・夜対応の断り"},
];
function ticketTemplateButtons(){
  return TICKET_TEMPLATES.map(t=>({type:2,style:2,label:t.label,custom_id:"ticket-template:"+t.kind}));
}
// /panel 専用の実績催促ボタン。チケット開設時パネルには出さず、/panel の定型文の行に足す（2027-01-02）。
function panelAchievementButton(){return {type:2,style:2,label:"定型文・実績",custom_id:"panel-achievement-request"};}
function panelAchievementRequestText(guildId){
  const achievementChannelId=ACHIEVEMENT_WRITE_CHANNEL_IDS[String(guildId||"")]||"";
  return "実績のご記入をお願いいたします。\n\n"
    +"実績の記入は必須です。実績チャンネル"+(achievementChannelId?"（<#"+achievementChannelId+">）":"")+"へ、購入した商品名と感想を必ず書いてください。\n\n"
    +"実績を書いていただけない場合、サポートを終了させていただくことがあり、BANの対象となりますので、あらかじめご了承ください。";
}
function ticketTemplateRow(){return {type:1,components:[...ticketTemplateButtons(),paypayLinkButton()]};}
// チケットを開いた直後のパネル。1行目（閉じる／入金確認など＋返信）の次に定型文＋リンク、その下に導入ガイド。
function ticketPanelComponents(firstRow){
  return [{type:1,components:firstRow},ticketTemplateRow(),guidePanelComponents()[0]];
}
// 変数差し込み式の定型文。注文がある場合は注文番号・商品名・合計を入れ、
// 問い合わせチケット（注文なし）ではその部分を省いた文にする。
function ticketTemplateText(kind,order,_introPrice,guildId){
  const orderId=order?String(order.id||"").replace(/[^\w-]/g,""):"";
  const productName=order?ticketReplyClean(order.productName||"").slice(0,300):"";
  const price=order&&Number.isFinite(Number(order.price))?Number(order.price).toLocaleString("ja-JP")+"円":"";
  const orderLabel=orderId?"ご注文（注文番号"+orderId+(price?"、合計"+price:"")+"）":"";
  if(kind==="payment"){
    return "ご連絡ありがとうございます。"+(orderLabel?orderLabel+"の":"")+"入金を確認いたしました。\n\n"
      +(productName?"商品「"+productName+"」の":"商品の")+"お渡しまで少しお待ちください。お渡しが完了しましたら、こちらのチケットでご案内いたします。";
  }
  if(kind==="delivery"){
    const achievementChannelId=ACHIEVEMENT_WRITE_CHANNEL_IDS[String(guildId||"")]||"";
    return "お待たせいたしました。"+(orderLabel?orderLabel+"の":"")+(productName?"商品「"+productName+"」の":"商品の")+"お渡しが完了いたしました。\n\n"
      +"内容をご確認ください。ご不明な点や、導入でお困りの点がありましたら、こちらのチケットでお知らせください。\n\n"
      +"実績の記入は必須です。実績チャンネル"+(achievementChannelId?"（<#"+achievementChannelId+">）":"")+"へ、購入した商品名と感想を必ず書いてください。実績を書いていただけない場合、サポートを終了させていただくことがあり、BANの対象となりますので、あらかじめご了承ください。\n\n"
      +"このたびはご購入ありがとうございました。";
  }
  if(kind==="night"){
    return "ご連絡ありがとうございます。"+(orderLabel?orderLabel+"について、":"")+"夜間のため、対応は明日以降となります。\n\n"
      +"内容は確認しておりますので、追加でお伝えしたいことがありましたら、こちらのチケットに書いておいてください。対応できる時間になりましたら、順番にご案内いたします。お待たせして申し訳ございません。";
  }
  return null;
}
// 緑の「入金確認（運営のみ）」ボタンを押した時に最初に送る文。
// 商品ごとのお渡し文は出さない（2027-01-02）。入金確認文と質問・サポート案内だけ送る。
function paymentConfirmMessage(order){
  const text=ticketTemplateText("payment",order,null,order&&order.guildId);
  return "<@"+order.userId+"> "+text;
}
const PAYMENT_CONFIRM_SUPPORT_TEXT="# ❓ 質問・サポートについて\n\n> 何か分からないことがあれば、**なんでも聞いてください**。\n> **スクショ付き**だと、対応がスムーズです。\n\n-# 大体の不具合の対処方法は、説明書に書いてあります。まず説明書を確認してみてください。";
function paymentConfirmMessages(order){
  return [paymentConfirmMessage(order),PAYMENT_CONFIRM_SUPPORT_TEXT];
}
// チケットの会話を読み取り、客向けの返信文を作る。
// 直近の未返信メッセージをまとめて読み、話題・意図に合わせて返す。
// 商品説明・機能・価格の範囲で答え、導入手順の詳細は案内しない
// （導入サポート購入後の案内と、このチケットでの状況確認だけ）。
function ticketReplyClean(text){
  return String(text||"")
    .replace(/<@[!&]?\d+>/g,"").replace(/<#\d+>/g,"")
    .replace(/https?:\/\/\S+/g,"（リンク）")
    .replace(/詐欺/g,"詐＃")
    .replace(/\s+/g," ").trim();
}
function ticketReplyQuote(text){
  const t=ticketReplyClean(text);
  return t.length>140?t.slice(0,140)+"…":t;
}
const TICKET_REPLY_ALIASES=[
  [/スポティファイ|spotify/i,"spotify"],[/ネットフリックス|netflix/i,"netflix"],
  [/マイクラ|minecraft/i,"minecraft"],[/ブロスタ/,"ブロスタ"],
  [/ポケモン\s*go|ポケgo/i,"ポケモンgo"],[/妖怪ウォッチ/,"妖怪ウォッチ"],
  [/有料証明書|証明書/,"有料証明書"],[/導入サポート/,"導入サポート"],
  [/完全サポート/,"完全サポート"],[/アプリ複製|複製/,"アプリ複製"],
  [/脱獄プロンプト/,"脱獄プロンプト"],[/仕入れ先/,"仕入れ先"],
  [/ブイバックス|v-?bucks/i,"v-bucks"],[/フォートナイト.*クルー|crew|クルー/i,"crew"],
  [/ポケコイン/,"ポケコイン"],[/スイッチオンライン|switch\s*online/i,"switchonline"],
  [/プライムビデオ|prime\s*video/i,"primevideo"],[/ロブロックス|roblox/i,"roblox"],
  [/エーペックス|apex/i,"apex"],[/ユーチューブミュージック|youtube\s*music/i,"youtubemusic"],
  [/ユーチューブ|youtube/i,"youtube"],[/インスタ|instagram/i,"instagram"],
  [/ティックトック|tiktok/i,"tiktok"],[/テレグラム|telegram/i,"telegram"],
  [/ツイッチ|twitch/i,"twitch"],[/ツイッター|twitter/i,"twitter"],
  [/ディスコード垢|discord垢/i,"discord垢"],[/フォロ爆|sns拡散/i,"sns拡散"],
];
const TICKET_REPLY_TOPICS=[
  [/feather|\bfe\b/i,"Feather"],[/udidsign|udid/i,"UDIDSign"],
  [/sidestore/i,"SideStore"],[/livecontainer/i,"LiveContainer"],
  [/stikdebug/i,"StikDebug"],[/wireguard|loopback|vpn/i,"VPN"],
  [/証明書/,"証明書"],[/署名/,"署名"],[/\bipa\b/i,"IPA"],
  [/ログイン|サインイン|apple\s*id/i,"ログイン"],[/インストール|入れる|入れ方/,"インストール"],
  [/\bjit\b/i,"JIT"],[/エミュレータ|エミュ/,"エミュレータ"],
  [/ペアリング/,"ペアリング"],[/更新|アップデート/,"更新"],
];
function ticketReplyText(messages,customerId,order,products){
  const all=(Array.isArray(messages)?messages:[]).filter(m=>m&&m.author);
  const mine=all.filter(m=>String(m.author.id)===String(customerId));
  const mineText=mine.filter(m=>String(m.content||"").trim());
  if(!mine.length) return "ご連絡ありがとうございます。購入希望・ご質問の内容をこちらに書いてください。運営が確認して対応いたします。";
  // 最後の客以外（bot・運営）の発言より後が、まだ返していない分
  let lastOther=-1;
  all.forEach((m,i)=>{ if(String(m.author.id)!==String(customerId)) lastOther=i; });
  const pending=all.slice(lastOther+1).filter(m=>String(m.author.id)===String(customerId));
  const pendingText=pending.map(m=>String(m.content||"")).join("\n").trim();
  const recentText=mineText.slice(-4).map(m=>String(m.content)).join("\n");
  const text=pendingText||recentText;
  const lastPending=[...pending].reverse().find(m=>String(m.content||"").trim());
  const last=mineText.length?String(mineText[mineText.length-1].content):"";
  const quoteSource=pendingText?pending.filter(m=>String(m.content||"").trim()).map(m=>String(m.content).trim()).join(" "):last;
  const quote=ticketReplyQuote(quoteSource);
  const hasAttachment=pending.some(m=>(m.attachments||[]).length||(m.embeds||[]).length);
  const norm=x=>String(x||"").toLowerCase().replace(/[^a-z0-9぀-ヿ一-鿿]/g,"");
  const textNorm=norm(text), recentNorm=norm(recentText);
  // 商品の特定（正式名・別名・部分一致。直近の未返信分を優先）
  const list=(Array.isArray(products)?products:Object.values(products||{})).filter(x=>x&&x.name);
  const scored=list.map(x=>{
    const nameNorm=norm(x.name); let score=0;
    if(nameNorm&&textNorm.includes(nameNorm)) score=100+nameNorm.length;
    else if(nameNorm&&recentNorm.includes(nameNorm)) score=45+nameNorm.length;
    for(const [re,key] of TICKET_REPLY_ALIASES){
      if(re.test(text)&&nameNorm.includes(norm(key))) score=Math.max(score,85);
      else if(re.test(recentText)&&nameNorm.includes(norm(key))) score=Math.max(score,40);
    }
    if(!score){
      const tokens=String(x.name).split(/[^A-Za-z0-9぀-ヿ一-鿿]+/).filter(t=>norm(t).length>=4);
      if(tokens.some(t=>textNorm.includes(norm(t)))) score=60;
    }
    return {x,score};
  }).filter(o=>o.score>=40).sort((a,b)=>b.score-a.score||String(b.x.name).length-String(a.x.name).length);
  const hit=scored.length?scored[0].x:null;
  const topics=TICKET_REPLY_TOPICS.filter(([re])=>re.test(text)).map(([,label])=>label);
  const toolTopic=topics.find(t=>["Feather","UDIDSign","SideStore","LiveContainer","StikDebug","VPN","エミュレータ"].includes(t));
  const actionTopic=topics.find(t=>["署名","ログイン","インストール","ペアリング","更新","証明書","JIT","IPA"].includes(t));
  const topicLabel=(toolTopic&&actionTopic)?toolTopic+"の"+actionTopic:(topics[0]||"");
  const priceOf=x=>Number(x.price).toLocaleString("ja-JP")+"円";
  const productBlock=x=>{
    const desc=String(x.description||x.desc||"").trim();
    const opts=Array.isArray(x.options)?x.options.filter(Boolean):[];
    return "**"+x.name+"**\n価格："+priceOf(x)+(desc?"\n"+desc.slice(0,600):"")+(opts.length?"\nオプション："+opts.join("・"):"");
  };
  const introNote="導入の流れや設定の詳細は、導入サポートをご購入いただいた方へ順番にご案内しております。";
  const screenshotAsk=hasAttachment
    ? "送っていただいた画面をもとに、こちらのチケットで現在の状況を確認いたします。"
    : "こちらのチケットで現在の状況を確認いたしますので、止まっている画面や、表示されている文言が分かるスクリーンショットを送ってください。";
  // 客の新しい発言が無い（運営・botの返信が最後）場合は、状況確認の声かけにする
  if(!pending.length){
    const about=hit?hit.name:(topicLabel||"");
    return "ご連絡ありがとうございます。その後、"+(about?"「"+about+"」の件は":"")+"いかがでしょうか。\n\n解決していない場合や、追加で確認したいことがありましたら、現在の画面のスクリーンショットと一緒にこちらへ書いてください。引き続き確認いたしますので、ご安心ください。";
  }
  const isQuestion=/[?？]|ですか|ますか|でしょうか|よね|合って|あって|いいですか|大丈夫/.test(text);
  // 解決・お礼（質問が一緒でない時だけ締める）
  if(/ありがとう|助かり|解決|できました|いけました|完了しました|大丈夫です|okです/i.test(text)&&!isQuestion&&!/できない|開かない|エラー|失敗/.test(text)){
    return "ご連絡ありがとうございます。"+(/解決|できました|いけました|完了/.test(text)?"無事に進んだようでよかったです。":"こちらこそありがとうございます。")+"\n\n他にも気になる商品やご質問がありましたら、こちらのチケットでお気軽にお知らせください。";
  }
  // 返金・キャンセル（約束はせず、注文と理由を確認する）
  if(/返金|キャンセル|取り消し|取消/.test(text)){
    return "ご連絡ありがとうございます。「"+quote+"」の件ですね。\n\n"+(order?"ご注文（注文番号"+order.id+"）について、":"")+"運営が状況を確認いたします。理由と、対象の商品名をこちらに書いてください。確認のうえ、こちらのチケットでご案内いたします。";
  }
  // 支払い・入金・お渡し・ロール
  if(/支払|入金|paypay|マネーライト|振込|お金|払い/i.test(text)){
    if(/払いました|支払いました|入金しました|送金しました|払った|支払い完了/.test(text)){
      if(order&&(order.status==="paid"||order.everPaid)) return "ご連絡ありがとうございます。ご注文（注文番号"+order.id+"）は入金確認済みです。\n\n商品のお渡しや購入者ロールの付与でお困りの場合は、現在の画面のスクリーンショットをこちらへ送ってください。運営が確認して対応いたしますので、ご安心ください。";
      const hasId=/id|名前|アカウント/i.test(text);
      return "ご連絡ありがとうございます。お支払いのご連絡として受け付けました。"+(order?"ご注文（注文番号"+order.id+"、合計"+Number(order.price).toLocaleString("ja-JP")+"円）について、":"")+"運営が入金を確認いたします。\n\n"+(hasId?"確認でき次第、こちらのチケットでご案内いたします。少しお待ちください。":"確認のため、PayPayのIDまたは名前をこちらに書いてください。");
    }
    if(/方法|どうやって|どこ|リンク|コード/.test(text)){
      return "ご連絡ありがとうございます。お支払い方法についてのご質問ですね。\n\n"+(order?"この注文チケットの案内に沿ってお支払いください。マネーライトでお支払いの場合は、合計に20%が加算されます。お支払いがお済みでしたら、PayPayのIDまたは名前をこちらに書いてください。":"ご購入希望の商品名を教えていただけましたら、注文の流れをご案内いたします。マネーライトでお支払いの場合は、合計に20%が加算されます。");
    }
  }
  if(/届かない|届いてない|お渡し|渡されて|もらえてない|ロール.*(付かない|つかない|ない)|見えない|見れません|見られません/.test(text)){
    return "ご連絡ありがとうございます。「"+quote+"」の件ですね。\n\n"+(order?"ご注文（注文番号"+order.id+"）の状況を運営が確認いたします。":"運営が状況を確認いたします。")+(hasAttachment?"送っていただいた画面もあわせて確認いたします。":"現在の画面のスクリーンショットをこちらへ送ってください。")+"確認してご案内いたしますので、ご安心ください。";
  }
  if(/クーポン/.test(text)){
    return "ご連絡ありがとうございます。クーポンについてのご質問ですね。\n\nクーポンは自販機の注文でご利用いただけます（1回使い切り、有効期限は発行から30日です）。SNS拡散・フォロ爆ではご利用いただけません。\n\nご利用をご希望の商品名を教えていただけましたら、注文の流れをご案内いたします。";
  }
  // 導入・設定・エラー等の相談（手順の詳細は出さず、話題に触れて状況確認へ）
  const introTrouble=/導入|入れ方|やり方|手順|設定|エラー|できない|開かない|開け|ログイン|サインイン|詰ま|止ま|進ま|失敗|ペアリング|vpn|wireguard|feather|sidestore|livecontainer|stikdebug|udid|署名(する|して|の仕方|のやり方)|証明書(を取り込|を入れ|の設定|のエラー)/i.test(text);
  if(introTrouble){
    const head="ご連絡ありがとうございます。「"+quote+"」ですね。\n\n"+(topicLabel?topicLabel+"についての"+(isQuestion?"ご確認":"ご相談")+"として受け付けました。":"現在の状況を確認いたしました。");
    const productPart=(hit&&/価格|値段|いくら|説明|機能/.test(text))?"\n\n"+productBlock(hit):"";
    return head+productPart+"\n\n"+introNote+"\n\n"+screenshotAsk+"確認してご案内いたしますので、ご安心ください。";
  }
  // 商品の価格・機能・在庫・購入希望
  if(hit){
    if(/在庫|売り切れ|まだありますか|ありますか/.test(text)){
      const stock=Number(hit.stock);
      const stockText=!Number.isFinite(stock)||stock<0||stock>0?"ご購入いただける在庫があります。":"現在、ご案内できる在庫がありません。";
      return "ご連絡ありがとうございます。**"+hit.name+"**についてのご質問ですね。\n\n"+stockText+"\n価格："+priceOf(hit)+"\n\nご購入をご希望の場合は、こちらのチケットでお知らせください。";
    }
    const multi=/比較|違い|どっち|両方/.test(text)?scored.slice(0,3).map(o=>o.x):[hit];
    const buy=/ほしい|欲しい|買いたい|購入|ください|お願いします/.test(text);
    return "ご連絡ありがとうございます。"+(buy?"ご購入のご希望":"**"+hit.name+"**についてのご質問")+"ですね。\n\n"+multi.map(productBlock).join("\n\n")+"\n\n"+(buy?"この内容で進めてよろしければ、希望のオプションがあるかどうかもあわせてこちらに書いてください。運営が確認して対応いたします。":"ご購入をご希望の場合は、こちらのチケットでお知らせください。他にも気になる点がありましたら、あわせて書いてください。");
  }
  if(/ほしい|欲しい|買いたい|購入したい|購入希望/.test(text)){
    return "ご連絡ありがとうございます。ご購入のご希望ですね。\n\n希望の商品名と、オプションをご希望の場合はその内容をこちらに書いてください。価格と注文の流れをご案内いたします。";
  }
  if(/価格|値段|いくら/.test(text)){
    return "ご連絡ありがとうございます。価格についてのご質問ですね。\n\n気になっている商品名を教えていただけましたら、価格と商品の説明をご案内いたします。";
  }
  if(/在庫|売り切れ/.test(text)){
    return "ご連絡ありがとうございます。在庫についてのご質問ですね。\n\n気になっている商品名を教えていただけましたら、在庫と価格を確認してご案内いたします。";
  }
  if(/^(こんにちは|こんばんは|おはよう|はじめまして|よろしく)/.test(ticketReplyClean(text))&&text.length<=30){
    return "ご連絡ありがとうございます。購入希望の商品名や、気になっている商品・ご質問の内容をこちらに書いてください。価格や商品の説明をご案内いたします。";
  }
  if(/まだ|待って|返事|返信.*ない|いつ/.test(text)){
    return "お待たせして申し訳ございません。「"+quote+"」の件、運営が確認しております。\n\n追加でお伝えしたいことがありましたら、こちらに書いてください。確認でき次第、こちらのチケットでご案内いたします。";
  }
  if(hasAttachment&&!pendingText){
    return "ご連絡ありがとうございます。画面の共有ありがとうございます。\n\nこの画面で止まっている点や、確認したい内容を一言添えていただけますか。内容に合わせて、こちらのチケットでご案内いたします。";
  }
  // どれにも当てはまらない場合は、内容を引用して確認したい点を絞る
  return "ご連絡ありがとうございます。「"+quote+"」ですね。\n\n正確にご案内するため、購入希望・価格や機能のご質問・導入でお困りの点・お支払いやお渡しの件のうち、どれに近いかと、対象の商品名を教えていただけますか。内容に合わせて、こちらのチケットでご案内いたします。";
}
const VERIFY_TICKET_TARGETS={
  "1543966492549320707":{verifyChannelId:"1581253433296425102",verifyTextMessageId:"1587433835392405589",inquiryChannelId:"1581248530805297162",inquiryTextMessageId:"1585665806916657194",aiChannelId:"1587473169239773286"},
  "1582929983246967015":{verifyChannelId:"1582970783137792020",verifyTextMessageId:"1587433890006704182",inquiryChannelId:"1582970789320327169",inquiryTextMessageId:"1585665812604387380",aiChannelId:"1587473181378355370"},
};
const SUPPORT_TICKET_IDLE_MS=3*24*60*60*1000;
const VERIFY_PANEL_MARKER="認証パネル";
// 認証チャンネルは案内文と認証手順を1枚の枠入りパネルにまとめ、文字装飾を付けて出す。
// 認証手順側の文面（内容は従来の認証パネルと同じで、装飾だけ付けたもの）。
const VERIFY_PANEL_TEXT=[
"## ✅ 認証パネル",
"",
"> **下のボタンを押すと認証が完了し、サーバーのチャンネルが見えるようになります。**",
"",
"**手順**",
"1. 利用規約をご確認ください",
"2. **「認証する」**を押してください",
"3. チャンネルが表示されたら完了です",
"",
"> 認証は**1回だけ**です。押しても変わらない場合は、少し待ってからもう一度お試しください。"
].join("\n");
// 認証チャンネルの案内文。内容・文字装飾は元の投稿そのまま。
const VERIFY_GUIDE_MARKER="# 🔐 認証について";
const VERIFY_GUIDE_TEXT=[
"# 🔐 認証について",
"",
"> **認証を完了すると、サーバーのチャンネルが見えるようになります。**",
"> まずは下のボタンから認証を済ませてください。",
"",
"## 🛠 完全サポートについて",
"",
"> 導入から設定、使い方まで、完全サポートいたします。",
"> 分からないことがあれば、最後まで丁寧に対応いたしますのでご安心ください。",
"",
"## 🎁 配布について",
"",
"不定期で無料配布も行っております。",
"",
"> ⚠️ 参加後すぐに退出されますと、配布の対象外となりますのでご注意ください。",
"",
"## ⚠️ 即抜けについて",
"",
"> **即抜け禁止：入室してすぐに退出する行為はBAN対象です。今後このサーバーに入れなくなります。**"
].join("\n");
// 利用規約チャンネルは、元の投稿の内容・文字装飾そのままで枠入りパネルにする。
// 商品説明パネルの対象カテゴリ（素の名前）。自販機・購入者専用・チケット・運営は含めない。
const PRODUCT_DESC_CATEGORY_BARE_NAMES=new Set([
  "sns・サブスク","アプリ","ゲーム","エミュレータ","サービス",
  "課金・サブスク代行-sns・サブスク※ipaではありません",
  "課金・サブスク代行-ゲーム※ipaではありません",
  "Discord系※ipaではありません",
]);
const TERMS_TARGETS={
  "1543966492549320707":{termsChannelId:"1581248508361445426"},
  "1582929983246967015":{termsChannelId:"1582970793132822648"},
};
const TERMS_MARKER="# 📜 利用規約";
const TERMS_TEXT=[
"# 📜 利用規約",
"",
"> 本サーバーをご利用いただいた時点で、**本規約に同意したもの**とみなします。",
"> 取引の前に、必ず最後までお読みください。",
"",
"━━━━━━━━━━━━━━",
"",
"## 📱 ご利用について",
"> **PCは不要で、iPhoneだけで完結します。**",
"> 販売しているIPAは、**運営も実際に使用している便利なもの**です。",
"> 動作保証もいたしますので、安心してお買い求めください。",
"",
"## 🚫 禁止事項",
"- **詐＃行為**・なりすまし・虚偽の実績報告",
"- 発覚した場合は__即BAN__し、実績は取り消します",
"- 荒らし・スパム・宣伝・他サーバーへの勧誘",
"- 個人情報（住所・電話番号・本名など）の公開",
"- **即抜け禁止**：入室してすぐに退出する行為はBAN対象です",
"",
"## 🛒 取引について",
"- 取引は**チケット内**で行ってください",
"- チケット外での取引トラブルについて、運営は責任を負いません",
"- 商品・価格・納期は、取引前にチケット内でご確認ください",
"- お支払い後のキャンセル・返金は、商品の性質上お受けできない場合があります",
"- アカウント販売・買取は規約違反となる場合があり、購入後のBAN・凍結について運営は責任を負いません",
"- チケットで**3日以上ご返信がない場合**は、チケットを閉じさせていただきます",
"",
"## ⚠️ その他",
"- 運営の指示に従わない場合、警告なしにキック・BANする場合があります",
"- 本規約は予告なく変更する場合があります",
"- 変更後もご利用を続けた場合は、変更後の規約に同意したものとみなします",
"",
"━━━━━━━━━━━━━━",
"### ✅ 同意できる方は、認証チャンネルで認証を完了してください",
].join("\n");
const SUPPORT_TICKET_PANEL_MARKER="チケット作成パネル";
// 購入お問い合わせチャンネルは案内文とチケット作成パネルを1枚の枠入りパネルにまとめ、
// 文字装飾を付けて出す。案内文の内容・装飾は元の投稿そのまま（AI質問チャンネルだけ店ごとに違う）。
const INQUIRY_GUIDE_MARKER="## ❓ 購入・お問い合わせ";
function inquiryGuideText(aiChannelId){
  return [
  "## ❓ 購入・お問い合わせ",
  "> わからないことがあれば、**チケットを作成**して気軽に聞いてください。",
  "> 購入希望の方も、こちらからチケットを作成してください。",
  "",
  "## 🛒 商品について",
  "> 各商品の説明は、**それぞれの商品チャンネル**に書いてあります。",
  "> 気になる商品のチャンネルをご覧ください。",
  "",
  "> **チケットを開けなかったら、雑談チャンネルで声をかけてください。**",
  "> チケ開いたらメンションお願いします",
  "",
  "## 💰 お支払いについて",
  "> PayPayマネーライトでお支払いの場合は、**手数料として合計金額に＋20%**いただきます。",
  "",
  "# 自販機の方がスムーズです",
  "",
  "## 🤖 AI質問について",
  "> 鯖主が対応できない時は、<#"+aiChannelId+"> をご利用ください。",
  "> 商品の説明・機能・価格について、鯖主のAIがお答えいたします。"
  ].join("\n");
}
// チケット作成パネル側の文面（内容は従来のパネルと同じで、装飾だけ付けたもの）。
// 文面の再デプロイなし差し替え（panelTextOverride "support-ticket"）はパネル側だけに効く。
const SUPPORT_TICKET_PANEL_TEXT=[
"## 🎫 "+SUPPORT_TICKET_PANEL_MARKER,
"",
"> **購入・お問い合わせ用のチケットを作成します。**",
"> 運営とあなただけが見える専用チャンネルが開きます。",
"",
"**ご相談できること**",
"- 商品の購入・機能のご質問",
"- 導入や支払いに関するご相談",
"",
"**ご注意**",
"- **1人1件まで**作成できます",
"- **3日間返信がない場合**は自動で閉じます",
"",
"> 商品の説明や機能についてのご質問も、こちらからお気軽にどうぞ。"
].join("\n");
// 実績-記入チャンネルも、案内文と実績報告パネルを1枚の枠入りパネルにまとめて装飾する。
const JISSEKI_TARGETS={
  "1543966492549320707":{jissekiChannelId:"1581256624901853256",jissekiTextMessageId:"1585611728769650870"},
  "1582929983246967015":{jissekiChannelId:"1582970839094272131",jissekiTextMessageId:"1585611745500856491"},
};
const JISSEKI_GUIDE_MARKER="## 📝 実績報告のお願い";
// 案内文の内容・文字装飾は元の投稿そのまま。
const JISSEKI_GUIDE_TEXT=[
"## 📝 実績報告のお願い",
"> 取引が完了しましたら、**実績報告チャンネルへのご記入**をお願いいたします。",
"> ご記入いただけない場合、今後のサポートをお受けできかねる場合がございます。",
"> ご理解とご協力のほど、よろしくお願いいたします。"
].join("\n");
// 実績報告パネル側の文面（内容は従来のパネルと同じで、装飾だけ付けたもの）。
const JISSEKI_PANEL_TEXT=[
"## ✍️ 実績報告フォーム",
"",
"> **購入した商品の実績を報告してください。**",
"",
"**入力内容**",
"- 商品名",
"- 個数",
"- 感想",
"- 評価（1〜5）",
"",
"**ご注意**",
"- 報告は**10分に1回まで**です",
"",
"> **ご報告ありがとうございます。**"
].join("\n");
// 総合（本店・2号店）のAI商品質問案内。内容は従来のパネルと同じで、
// 見出し・引用・太字・小文字表示だけ付けて枠入りパネルで出す。
const AI_QUESTION_MARKER="AI商品質問";
const AI_QUESTION_TEXT=[
"## 〔🤖〕┊AI商品質問",
"",
"> 商品についての質問は、こちらで受け付けています。",
"> こちらでは、**鯖主のAI**がお答えいたします。",
"",
"### 質問できる内容",
"- 商品の説明や機能について",
"- 価格について",
"",
"ご質問の際は、**商品名**を書いていただけるとスムーズにご案内できます。",
"順番にお答えいたしますので、少しお待ちください。",
"回答まで**最大1分ほど**かかる場合があります。",
"",
"### ご利用にあたって",
"- 質問は**1日に1人5回まで**です。同じ内容の繰り返しも回数に含まれます。",
"- 商品と関係のない内容にはお答えできません。",
"",
"-# ※ご注文・お支払い・返金に関するご相談は、購入お問い合わせのチケットからお願いいたします。"
].join("\n");
function aiQuestionPanelBody(){
  return panelContainerBody(AI_QUESTION_TEXT,[]);
}
// AI質問は1日1人5回まで（本店・2号店分）。bot側で永続化して数え、
// 6回目以降は投稿を消して上限案内を出す（中継側が拾う前に止める）。
// dev・卵・ぷにぷに分はdev-bot側の担当で、合計5回の厳密な共有はできない。
const AI_QUESTION_DAILY_LIMIT=5;
const AI_QUESTION_CHANNEL_IDS=new Set(Object.values(VERIFY_TICKET_TARGETS).map(t=>String(t.aiChannelId||"")).filter(Boolean));
function aiQuestionDayKey(now){
  const jst=new Date((Number(now)||Date.now())+9*60*60*1000);
  return jst.getUTCFullYear()+"-"+String(jst.getUTCMonth()+1).padStart(2,"0")+"-"+String(jst.getUTCDate()).padStart(2,"0");
}
function aiQuestionCountNext(store,userId,now){
  const day=aiQuestionDayKey(now);
  if(!store||typeof store!=="object") store={};
  for(const k of Object.keys(store)) if(k!==day) delete store[k];
  if(!store[day]||typeof store[day]!=="object") store[day]={};
  const uid=String(userId||"");
  store[day][uid]=(Number(store[day][uid])||0)+1;
  return {store,count:store[day][uid],day,over:store[day][uid]>AI_QUESTION_DAILY_LIMIT};
}
async function handleAiQuestionLimit(d){
  if(!d||!isShopGuild(d.guild_id)||!AI_QUESTION_CHANNEL_IDS.has(String(d.channel_id||""))) return false;
  const author=d.author||{};
  if(author.bot||!author.id||isOwnerUserId(author.id)) return false;
  const cfg=guildVendingConfig(d.guild_id);
  if(cfg&&cfg.notifyUserId&&String(cfg.notifyUserId)===String(author.id)) return false;
  normalizeVending();
  if(!isPlainObject(vending.config.aiQuestionCounts)) vending.config.aiQuestionCounts={};
  const r=aiQuestionCountNext(vending.config.aiQuestionCounts,author.id,Date.now());
  vending.config.aiQuestionCounts=r.store;
  mirrorMainGuildConfig(); saveVending();
  if(!r.over) return false;
  try{ await api("DELETE","/channels/"+d.channel_id+"/messages/"+d.id); }catch(e){}
  await api("POST","/channels/"+d.channel_id+"/messages",{content:"<@"+author.id+"> 質問は1日に1人5回までです。本日の上限に達したため、明日またご質問ください。商品の購入・お問い合わせはチケットからお願いいたします。",allowed_mentions:{users:[String(author.id)],parse:[]}}).catch(()=>{});
  return true;
}
const PANEL_EMBED_COLOR=0x8F8CC3; // 自販機パネルと同じ背景色
const SMM_DESCRIPTION_MARKER="SNS拡散・フォロ爆について";
// 禁止ワード自動モデレーション＋招待トラッカー＋入退室ログ（R.BOT / Invite Tracker / Unify の置き換え）
const BANNED_WORDS=["詐欺"]; // 対応はメッセージ削除だけ（タイムアウトなし）
const INVITE_RANKING_MARKER="招待数ランキング";
const MOD_TARGETS={
  "1543966492549320707":{inviteChannelId:"1581258422781874186",joinChannelId:"1581328529956675767",leaveChannelId:"1585667244786978856",opsCategoryId:"1581248683574304808"},
  "1582929983246967015":{inviteChannelId:"1582970808987418704",joinChannelId:"1583067708600356874",leaveChannelId:"1585667251074498630",opsCategoryId:"1582970760689885224"},
};
function containsBannedWord(content){
  const text=String(content||"");
  return BANNED_WORDS.some(w=>text.includes(w));
}
// 禁止ワードの対象外は実績チャンネルだけ。名前ではなくチャンネルIDで判定する
// （改名で判定が変わらず、類似名チャンネルは対象外にならない。スレッドは親IDで判定）。
// 実IDは2026-12-30に両店のチャンネル一覧で確認（実績数・実績-記入）。
const ACHIEVEMENT_CHANNEL_IDS={
  "1543966492549320707":new Set(["1581248595582124046","1581256624901853256"]),
  "1582929983246967015":new Set(["1582970847658909876","1582970839094272131"]),
};
const MOD_LOG_CHANNEL_IDS={
  "1543966492549320707":"1587526586461065313",
  "1582929983246967015":"1587526597160865893",
};
function isAchievementChannelId(guildId,channelId){
  const set=ACHIEVEMENT_CHANNEL_IDS[String(guildId||"")];
  return !!(set&&set.has(String(channelId||"")));
}
function isModLogChannelId(guildId,channelId){
  return MOD_LOG_CHANNEL_IDS[String(guildId||"")]===String(channelId||"");
}
function inviteNetCount(c){
  if(!c) return 0;
  return (Number(c.regular)||0)-(Number(c.left)||0)-(Number(c.fake)||0)+(Number(c.bonus)||0);
}
// 招待集計の増減判定。自己招待とbot入室は入退室とも数えない。
// fake（作成7日未満・再入室）は入室時にregularとfakeを付けてnetを増やさず、
// 退室時にleftを付けない（付けるとnetが-1になるため）。
function inviteJoinCountDelta(inviterId,userId,isBot,fake){
  const counted=!!inviterId&&String(inviterId)!==String(userId)&&!isBot;
  return {counted,regular:counted?1:0,left:0,fake:counted&&fake?1:0};
}
function inviteLeaveCountDelta(rec,userId,isBot){
  const none={regular:0,left:0,fake:0};
  if(!rec||typeof rec!=="object"||!rec.inviterId||rec.leftAt) return none;
  if(String(rec.inviterId)===String(userId)) return none; // 自己招待は退室でも数えない
  if(rec.counted===false) return none; // bot入室など、入室時に数えていない分
  if(isBot){
    // counted記録が無い旧記録ではbotも数えられていたため、退室時にその分を戻す。
    if(rec.counted===undefined) return {regular:-1,left:0,fake:rec.fake?-1:0};
    return none;
  }
  if(rec.fake) return none; // fakeは入室時にnetへ入れていないためleftを付けない
  return {regular:0,left:1,fake:0};
}
function applyInviteCountDelta(c,delta){
  c.regular=(Number(c.regular)||0)+(Number(delta.regular)||0);
  c.left=(Number(c.left)||0)+(Number(delta.left)||0);
  c.fake=(Number(c.fake)||0)+(Number(delta.fake)||0);
  return c;
}
function parseInviteLeaderboard(text){
  const out={};
  const re=/<@!?(\d{15,20})>[^\n]*?\*\*(\d+)\*\*\s*invites\.\s*\(\*\*(\d+)\*\*\s*regular,\s*\*\*(\d+)\*\*\s*left,\s*\*\*(\d+)\*\*\s*fake,\s*\*\*(\d+)\*\*\s*bonus\)/g;
  let m;
  while((m=re.exec(String(text||"")))){
    out[m[1]]={regular:Number(m[3]),left:Number(m[4]),fake:Number(m[5]),bonus:Number(m[6])};
  }
  return out;
}
function formatDurationJa(ms){
  const sec=Math.max(0,Math.floor(Number(ms||0)/1000));
  const d=Math.floor(sec/86400),h=Math.floor(sec%86400/3600),min=Math.floor(sec%3600/60);
  if(d>0) return d+"日 "+h+"時間 "+min+"分";
  if(h>0) return h+"時間 "+min+"分";
  return min+"分";
}
function validateAnnouncementText(raw){
  const text=String(raw||"");
  if(!text.trim()) return {ok:false,error:"お知らせ文を入れてね。"};
  if(text.length>ANNOUNCEMENT_MAX_LENGTH) return {ok:false,error:"お知らせ文は"+ANNOUNCEMENT_MAX_LENGTH+"文字以内にしてね。"};
  return {ok:true,text};
}
// お知らせは文字装飾そのままで枠入りパネル（Components V2 Container）で出し、
// @everyoneが無ければ先頭へ付けて必ず通知する。客向け返信・チケット連絡には使わない。
function announcementPanelBody(raw){
  let text=String(raw||"");
  if(!text.includes("@everyone")) text="@everyone\n"+text;
  return ticketPanelBody(text,[],{parse:["everyone","users","roles"]});
}


// ---- 公開読み取り専用API（ショップサイトの商品・価格同期用）----
// 公開するのは商品名・カテゴリ・価格・在庫・永久更新対象外フラグだけ。
// deliveryText / roleId / paymentText / 注文 / ランキング / guild設定は絶対に含めない。
// 実績数（公式サイトの「取引実績 ○件+」表示用）。数えた時点の件数だけを公開する。
function publicJissekiCount(data) {
  const j = data && data.config && data.config.jissekiCount;
  if (!j || !Number.isFinite(Number(j.count)) || Number(j.count) < 0) return null;
  return { count: Math.floor(Number(j.count)), updatedAt: j.updatedAt || null };
}
function publicProductsPayload(data, categories) {
  const cats = Array.isArray(categories) && categories.length ? [...categories] : ["サービス", "ゲーム", "アプリ", "SNS", "その他"];
  const excluded = new Set((data && data.config && Array.isArray(data.config.permanentExcludedIds)) ? data.config.permanentExcludedIds : []);
  const rank = (c) => { const i = cats.indexOf(c); return i < 0 ? 99 : i; };
  const products = Object.values((data && data.products) || {})
    .filter((x) => x && typeof x === "object" && x.name)
    .sort((a, b) => (rank(a.category || "その他") - rank(b.category || "その他"))
      || String(a.name).localeCompare(String(b.name), "ja", { numeric: true, sensitivity: "base" }))
    .map((x) => ({
      id: String(x.id || ""),
      name: String(x.name),
      category: String(x.category || "その他"),
      price: Number.isFinite(Number(x.price)) ? Number(x.price) : 0,
      stock: Number.isFinite(Number(x.stock)) ? Number(x.stock) : -1,
      permanentExcluded: excluded.has(x.id),
    }));
  // 対応状況は公開APIへ出さない（実績数だけサイト表示用に残す）。
  return { updatedAt: new Date().toISOString(), categories: cats, products, jisseki: publicJissekiCount(data) };
}

// ---- 公式サイト注文（Discord OAuth2 identify → 本店／2号店チケット）----
// client secretはRailway環境変数 DISCORD_CLIENT_SECRET のみに置く。
// サイトからは商品ID・数量・クーポンコードだけを受け取り、価格・在庫は商品マスタで再計算する。
const WEB_ORDER_STORES={
  main:{key:"main",name:"本店",guildId:MAIN_GUILD_ID,inviteUrl:"https://discord.gg/ACbM5s4Ags"},
  second:{key:"second",name:"2号店",guildId:SECOND_GUILD_ID_EARLY,inviteUrl:"https://discord.gg/rqDAhK6TSB"},
};
function webOrderStore(raw){
  if(raw==null||raw==="") return WEB_ORDER_STORES.main;
  return WEB_ORDER_STORES[String(raw)]||null;
}
function webOrderStoreForSession(session){
  return (session&&WEB_ORDER_STORES[session.store])||WEB_ORDER_STORES.main;
}
const WEB_ORDER_SITE_ORIGIN="https://ipahanbai.dpdns.org";
const webOrderSessions=new Map(); // sessionId -> session
const webOrderByIdempotency=new Map(); // idempotencyKey -> sessionId
function webOrderConfig(){
  return {
    clientId:String(process.env.DISCORD_CLIENT_ID||"1581236853061980183").trim(),
    clientSecret:String(process.env.DISCORD_CLIENT_SECRET||"").trim(),
    redirectUri:String(process.env.DISCORD_OAUTH_REDIRECT_URI||"https://bot-production-ef67d1d6.up.railway.app/oauth/callback").trim(),
  };
}
// サイト手書き商品（課金代行・貸出・SNS拡散・要相談）も公式bot側で価格再計算する。
// 課金代行・貸出は自販機商品（基本＋差額オプション）の組み合わせで表す。
const WEB_SUBSCRIPTION_MAP={
  "sub-0-0":{name:"Spotify Premium（3ヶ月）",parts:["spotify-premium-3ヶ月"]},
  "sub-0-1":{name:"Spotify Premium（6ヶ月）",parts:["spotify-premium-3ヶ月","spotify-premium-6ヶ月"]},
  "sub-0-2":{name:"Spotify Premium（12ヶ月）",parts:["spotify-premium-3ヶ月","spotify-premium-12ヶ月"]},
  "sub-1-0":{name:"Prime Video（12ヶ月）",parts:["prime-video-12ヶ月"]},
  "sub-2-0":{name:"Nintendo Switch Online 個人（12ヶ月）",parts:["nintendo-switch-online-個人-12ヶ月"]},
  "sub-2-1":{name:"Nintendo Switch Online 個人（12ヶ月（追加パック付き））",parts:["nintendo-switch-online-個人-12ヶ月","nintendo-switch-online-個人＋追加パック-12ヶ月"]},
  "sub-3-0":{name:"Nintendo Switch Online ファミリー（12ヶ月）",parts:["nintendo-switch-online-ファミリー-12ヶ月"]},
  "sub-3-1":{name:"Nintendo Switch Online ファミリー（12ヶ月（追加パック付き））",parts:["nintendo-switch-online-ファミリー-12ヶ月","nintendo-switch-online-ファミリー＋追加パック-12ヶ月"]},
  "sub-4-0":{name:"Fortnite Crew（3ヶ月）",parts:["fortnite-crew-3ヶ月"]},
  "sub-4-1":{name:"Fortnite Crew（6ヶ月）",parts:["fortnite-crew-3ヶ月","fortnite-crew-6ヶ月"]},
  "sub-5-0":{name:"フォートナイト V-Bucks（9,000個）",parts:["フォートナイト-v-bucks-9,000個"]},
  "sub-5-1":{name:"フォートナイト V-Bucks（12,500個）",parts:["フォートナイト-v-bucks-9,000個","フォートナイト-v-bucks-12,500個"]},
  "sub-5-2":{name:"フォートナイト V-Bucks（25,000個）",parts:["フォートナイト-v-bucks-9,000個","フォートナイト-v-bucks-25,000個"]},
  "sub-5-3":{name:"フォートナイト V-Bucks（50,000個）",parts:["フォートナイト-v-bucks-9,000個","フォートナイト-v-bucks-50,000個"]},
  "sub-5-4":{name:"フォートナイト V-Bucks（62,500個）",parts:["フォートナイト-v-bucks-9,000個","フォートナイト-v-bucks-62,500個"]},
  "sub-5-5":{name:"フォートナイト V-Bucks（125,000個）",parts:["フォートナイト-v-bucks-9,000個","フォートナイト-v-bucks-125,000個"]},
  "sub-6-0":{name:"ポケモンGO ポケコイン（2,500個）",parts:["ポケモンgo-ポケコイン-2,500個"]},
  "sub-6-1":{name:"ポケモンGO ポケコイン（5,600個）",parts:["ポケモンgo-ポケコイン-2,500個","ポケモンgo-ポケコイン-5,600個"]},
  "sub-6-2":{name:"ポケモンGO ポケコイン（15,500個）",parts:["ポケモンgo-ポケコイン-2,500個","ポケモンgo-ポケコイン-15,500個"]},
  "sub-6-3":{name:"ポケモンGO ポケコイン（31,000個）",parts:["ポケモンgo-ポケコイン-2,500個","ポケモンgo-ポケコイン-31,000個"]},
  "sub-6-4":{name:"ポケモンGO ポケコイン（46,500個）",parts:["ポケモンgo-ポケコイン-2,500個","ポケモンgo-ポケコイン-46,500個"]},
  "sub-6-5":{name:"ポケモンGO ポケコイン（62,000個）",parts:["ポケモンgo-ポケコイン-2,500個","ポケモンgo-ポケコイン-62,000個"]},
};
const WEB_RENTAL_MAP={
  "rental-tsumutsumu":{name:"ツムツムBOT貸出",parts:["ツムツム貸出"],sosco:"ツムツムソスコ"},
  "rental-punipuni":{name:"ぷにぷにBOT貸出",parts:["ぷにぷに貸出"],sosco:"ぷにぷにソスコ"},
  "rental-prospi":{name:"プロスピBOT貸出",parts:["プロスピ貸出"],sosco:"プロスピソスコ"},
  "rental-nyanko":{name:"にゃんこBOT貸出",parts:["にゃんこ貸出"],sosco:"にゃんこソスコ"},
  "rental-vending-bot":{name:"自販機BOT貸出",parts:["自販機bot貸出"],sosco:"自販機botソスコ"},
};
// サイトのSNS拡散18件と一致させる（価格は1,000件あたり、希望数量で目安金額を再計算）
const WEB_SMM_PRODUCTS=[
  {cat:"Instagram",name:"Instagram LQいいね",price:400,min:100,max:100000,guaranteed:false},
  {cat:"Instagram",name:"Instagram HQいいね",price:400,min:10,max:100000,guaranteed:true},
  {cat:"Instagram",name:"Instagram HQフォロワー（インド人）",price:800,min:10,max:100000,guaranteed:true},
  {cat:"Instagram",name:"Instagramフォロワー",price:800,min:100,max:100000,guaranteed:true},
  {cat:"TikTok",name:"TikTok再生回数",price:400,min:100,max:100000,guaranteed:false},
  {cat:"TikTok",name:"TikTokいいね",price:400,min:50,max:100000,guaranteed:false},
  {cat:"TikTok",name:"TikTokいいね（減少保証）",price:500,min:10,max:100000,guaranteed:true},
  {cat:"TikTok",name:"TikTok HQフォロワー（7日間保証）",price:700,min:15,max:100000,guaranteed:true},
  {cat:"TikTok",name:"TikTok HQフォロワー（15日間保証）",price:700,min:15,max:100000,guaranteed:true},
  {cat:"X",name:"Xインプレッション",price:400,min:100,max:100000,guaranteed:false},
  {cat:"X",name:"Xいいね",price:700,min:10,max:100000,guaranteed:false},
  {cat:"X",name:"Xフォロワー（7日間保証）",price:1400,min:100,max:100000,guaranteed:true},
  {cat:"X",name:"Xフォロワー（15日間保証）",price:1500,min:100,max:100000,guaranteed:true},
  {cat:"YouTube",name:"YouTubeチャンネル登録者（高速）",price:400,min:100,max:100000,guaranteed:false},
  {cat:"YouTube",name:"YouTubeチャンネル登録者",price:400,min:100,max:100000,guaranteed:false},
  {cat:"YouTube",name:"YouTube高評価",price:400,min:50,max:100000,guaranteed:false},
  {cat:"YouTube",name:"YouTube再生回数",price:600,min:200,max:100000,guaranteed:false},
  {cat:"YouTube",name:"YouTube再生回数（日本人・1分〜2分視聴）",price:600,min:1000,max:100000,guaranteed:false},
];
const WEB_CONSULT_MAP={
  "ipa-consult":{name:"IPA作成（要相談）",detail:"価格・機能ともに要相談です。ご希望の内容をこのチケットに書いてください。"},
  "discordbot-consult":{name:"Discord bot作成・起動（要相談）",detail:"価格・機能ともに要相談です。ご希望の内容をこのチケットに書いてください。"},
};
function webSmmEstimate(unitPrice,desiredQty){
  const variable=Math.max(0,Number(unitPrice)-300);
  return Math.ceil((variable*desiredQty/1000+300)/100)*100;
}
// SNS拡散の対象URLは必ずURLとして正規化して保存する。
// 生文字列のままだと全角スラッシュ等で明細の区切りを偽装でき、
// 実績ログの除去をすり抜けて一部が漏れるため。チケット内表示も正規化後を使う。
function normalizeSmmLink(raw){
  const text=String(raw||"").trim();
  if(!text||/\s/.test(text)||text.length>500) return null;
  let u;
  try{ u=new URL(/^https?:\/\//i.test(text)?text:"https://"+text); }catch(e){ return null; }
  if(!["http:","https:"].includes(u.protocol)||u.username||u.password) return null;
  if(!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return null;
  return u.toString();
}
function resolveWebProduct(id,products){
  const list=Object.values(products||{});
  return (products||{})[id]
    ||list.find(x=>String(x.id).toLowerCase()===String(id).toLowerCase())
    ||list.find(x=>x.name===id)
    ||null;
}
function webEntryFromProduct(product,qty){
  return {id:product.id,name:product.name,price:Number(product.price)||0,qty,kind:"vending",
    deliveryText:product.deliveryText||"運営が入金を確認でき次第、商品をお渡しします。少しお待ちください。",
    roleId:product.roleId||null,roleIdsByGuild:product.roleIdsByGuild||{},components:[{id:product.id,qty}]};
}
function webCompositeEntry(cartId,spec,qty,products,extraParts){
  const partIds=[...(spec.parts||[]),...(extraParts||[])];
  const parts=partIds.map(id=>resolveWebProduct(id,products));
  if(parts.some(x=>!x)) return null;
  const delivery=parts.map(x=>x.deliveryText).filter(Boolean).join("\n\n");
  return {id:cartId,name:spec.name+(extraParts&&extraParts.length?"（+ソスコ）":""),
    price:parts.reduce((sum,x)=>sum+(Number(x.price)||0),0),qty,kind:"composite",
    deliveryText:delivery||"運営が入金を確認でき次第、ご案内いたします。少しお待ちください。",
    roleId:null,roleIdsByGuild:{},components:parts.map(x=>({id:x.id,qty}))};
}
// Discord垢一覧は公式サイトが正。注文時にサイトから読み、ID・販売価格・作成年を再計算する。
let webDiscordAccountsCache={at:0,list:null};
async function fetchWebDiscordAccounts(){
  if(webDiscordAccountsCache.list&&Date.now()-webDiscordAccountsCache.at<5*60*1000) return webDiscordAccountsCache.list;
  const res=await fetch(WEB_ORDER_SITE_ORIGIN+"/",{signal:AbortSignal.timeout(15000)});
  if(!res.ok) throw new Error("Discord垢一覧を取得できませんでした");
  const html=await res.text();
  const m=html.match(/var DISCORD_ACCOUNTS=(\[.*?\]);/s);
  if(!m) throw new Error("Discord垢一覧を取得できませんでした");
  const list=JSON.parse(m[1]).filter(a=>a&&typeof a.id==="string"&&Number(a.sell)>0);
  if(!list.length) throw new Error("Discord垢一覧を取得できませんでした");
  webDiscordAccountsCache={at:Date.now(),list};
  return list;
}
function normalizeWebOrderItems(raw,products,accounts){
  if(!Array.isArray(raw)||!raw.length||raw.length>30) return {error:"カートが空です。"};
  const agg=new Map();
  const add=(entry)=>{
    const key=entry.id+"|"+(entry.detail||"");
    const prev=agg.get(key);
    if(prev){prev.qty+=entry.qty; for(const c of entry.components||[]){const pc=(prev.components||[]).find(x=>x.id===c.id); if(pc)pc.qty+=c.qty;}}
    else agg.set(key,entry);
    if(agg.get(key).qty>99) return false;
    return true;
  };
  for(const row of raw){
    if(!row||typeof row!=="object") return {error:"カート内容が不正です。"};
    const qty=Number(row.qty);
    if(!Number.isInteger(qty)||qty<1||qty>99) return {error:"個数は1〜99で入力してください。"};
    const cartId=String(row.id||"").trim();
    if(!cartId||cartId.length>200) return {error:"商品IDが不正です。"};
    // SNS拡散：希望数量・対象URL必須、目安金額を再計算
    const smmMatch=cartId.match(/^smm-(\d+)$/);
    if(smmMatch){
      const item=WEB_SMM_PRODUCTS[Number(smmMatch[1])];
      if(!item) return {error:"この商品はDiscord注文に対応していません。注文内容をコピーして運営にDMで送ってください。"};
      if(qty!==1) return {error:"SNS拡散は1商品につき1件で注文してください。希望数量で件数を指定してください。"};
      const desiredQty=Number(row.smmQty);
      const link=normalizeSmmLink(row.smmUrl);
      if(!Number.isInteger(desiredQty)||desiredQty<item.min||desiredQty>item.max)
        return {error:"SNS拡散「"+item.name+"」の希望数量は"+item.min.toLocaleString()+"〜"+item.max.toLocaleString()+"件で入力してください。"};
      if(!link)
        return {error:"SNS拡散「"+item.name+"」の対象URLを入力してください。"};
      const price=webSmmEstimate(item.price,desiredQty);
      if(!add({id:cartId,name:"SNS拡散："+item.name+" ×"+desiredQty.toLocaleString()+"件",price,qty:1,kind:"smm",
        detail:"希望数量："+desiredQty.toLocaleString()+"件／対象URL："+link+"／区分："+(item.guaranteed?"減少保証あり":"減少保証なし")+"／目安金額です。最終金額はチケットで確認いたします。",
        deliveryText:"入金確認後に発注いたします。完了までしばらくお待ちください。",
        roleId:null,roleIdsByGuild:{},components:[],
        smm:{name:item.name,category:item.cat,guaranteed:item.guaranteed,qty:desiredQty,link,unitPrice:item.price}}))
        return {error:"個数は1〜99で入力してください。"};
      continue;
    }
    // Discord垢：ID指定（旧形式 discord-account-<番号> も一覧の並びで解決）
    if(cartId.startsWith("discord-account:")||/^discord-account-\d+$/.test(cartId)){
      if(qty!==1) return {error:"Discord垢は1点もののため、1個で注文してください。"};
      const list=Array.isArray(accounts)?accounts:[];
      const account=cartId.startsWith("discord-account:")
        ?list.find(a=>a.id===cartId.slice("discord-account:".length))
        :list[Number(cartId.slice("discord-account-".length))];
      if(!account) return {error:"そのDiscord垢は現在の一覧にありません。サイトで選び直すか、注文内容をコピーして運営にDMで送ってください。"};
      if(agg.has("discord-account:"+account.id+"|")) return {error:"同じDiscord垢が重複しています。"};
      if(!add({id:"discord-account:"+account.id,name:"Discord垢「"+account.id+"」（作成年："+account.year+"）",
        price:Number(account.sell),qty:1,kind:"discord-account",
        detail:"Discord垢ID："+account.id+"／作成年："+account.year+"／手数料込みの価格です。在庫はチケットで確認いたします。",
        deliveryText:"運営が在庫を確認でき次第、垢情報をお渡しします。少しお待ちください。",
        roleId:null,roleIdsByGuild:{},components:[]}))
        return {error:"個数は1〜99で入力してください。"};
      continue;
    }
    // 要相談（0円でチケット作成し、内容はチケットで確認）
    if(WEB_CONSULT_MAP[cartId]){
      const spec=WEB_CONSULT_MAP[cartId];
      if(!add({id:cartId,name:spec.name,price:0,qty,kind:"consult",detail:spec.detail,
        deliveryText:spec.detail,roleId:null,roleIdsByGuild:{},components:[]}))
        return {error:"個数は1〜99で入力してください。"};
      continue;
    }
    // 課金・サブスク代行（自販機の基本＋差額で再計算）
    if(WEB_SUBSCRIPTION_MAP[cartId]){
      const entry=webCompositeEntry(cartId,WEB_SUBSCRIPTION_MAP[cartId],qty,products);
      if(!entry) return {error:"この商品はDiscord注文に対応していません。注文内容をコピーして運営にDMで送ってください。"};
      entry.detail="課金・サブスク代行です。手数料込みの価格です。お客様のアカウントをそのままお使いいただけます。";
      if(!add(entry)) return {error:"個数は1〜99で入力してください。"};
      continue;
    }
    // Discord系貸出・ソスコ（|sosco オプション付きも可）
    const rentalParts=cartId.split("|").map(x=>x.trim()).filter(Boolean);
    if(WEB_RENTAL_MAP[rentalParts[0]]){
      const spec=WEB_RENTAL_MAP[rentalParts[0]];
      const opts=rentalParts.slice(1);
      if(opts.some(o=>o!=="sosco")||opts.length>1) return {error:"オプションが不正です。"};
      const entry=webCompositeEntry(cartId,spec,qty,products,opts.length?[spec.sosco]:[]);
      if(!entry) return {error:"この商品はDiscord注文に対応していません。注文内容をコピーして運営にDMで送ってください。"};
      if(!add(entry)) return {error:"個数は1〜99で入力してください。"};
      continue;
    }
    // IPA等：自販機商品＋オプション（永久更新・サポート・ROM等）を展開
    const parts=cartId.split("|").map(x=>x.trim()).filter(Boolean);
    if(!parts.length||parts.length>10) return {error:"商品IDが不正です。"};
    for(const id of parts){
      if(id.startsWith("permanent-")){
        const base=resolveWebProduct(id.slice("permanent-".length),products);
        if(!base||!(Number(base.price)>0)) return {error:"この商品はDiscord注文に対応していません。注文内容をコピーして運営にDMで送ってください。"};
        if(!add({id:"permanent-"+base.id,name:base.name+" 永久更新",price:Math.round(Number(base.price)*2.5),qty,
          kind:"permanent",permanentForId:base.id,
          deliveryText:"永久更新の対象として登録いたします。購入者専用チャンネルで更新をお知らせします。",
          roleId:base.roleId||null,roleIdsByGuild:base.roleIdsByGuild||{},components:[]}))
          return {error:"個数は1〜99で入力してください。"};
        continue;
      }
      const product=resolveWebProduct(id,products);
      if(!product||!(Number(product.price)>=0)) return {error:"この商品（"+id+"）はDiscord注文に対応していません。注文内容をコピーして運営にDMで送ってください。"};
      if(!add(webEntryFromProduct(product,qty))) return {error:"個数は1〜99で入力してください。"};
    }
  }
  if(agg.size>20) return {error:"商品の種類が多すぎます。"};
  return {items:[...agg.values()]};
}
function priceWebOrder(items,coupon){
  const entries=items;
  const grossTotal=entries.reduce((sum,e)=>sum+e.price*e.qty,0);
  const couponDiscount=couponDiscountAmount(grossTotal,coupon);
  return {entries,grossTotal,couponDiscount,total:grossTotal-couponDiscount};
}
function escapeHtmlWeb(x){return String(x||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
function webOrderPage(title,bodyHtml){
  return "<!doctype html><html lang=\"ja\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>"+escapeHtmlWeb(title)+"</title>"
    +"<style>body{font-family:system-ui,-apple-system,sans-serif;margin:0;background:#f6f7fb;color:#171923}main{max-width:560px;margin:48px auto;padding:28px;background:#fff;border:1px solid #ddd;border-radius:16px}h1{font-size:24px}p{line-height:1.8}a.btn{display:inline-block;background:#5865f2;color:#fff;text-decoration:none;font-weight:700;padding:14px 20px;border-radius:10px;margin:8px 8px 8px 0}a.sub{background:#eef0ff;color:#26308f}</style></head><body><main><h1>"+escapeHtmlWeb(title)+"</h1>"+bodyHtml+"</main></body></html>";
}
function cleanupWebOrderSessions(now){
  for(const [id,s] of webOrderSessions){
    if(s.expiresAt<now&&!s.completedAt){webOrderSessions.delete(id);if(webOrderByIdempotency.get(s.idempotencyKey)===id)webOrderByIdempotency.delete(s.idempotencyKey);}
    else if(s.completedAt&&now-s.completedAt>60*60*1000){webOrderSessions.delete(id);if(webOrderByIdempotency.get(s.idempotencyKey)===id)webOrderByIdempotency.delete(s.idempotencyKey);}
  }
}
async function createWebOrderTicket(session,user){
  normalizeVending(); await expireWaitingOrders();
  const userId=String(user.id);
  const store=webOrderStoreForSession(session);
  const guildId=store.guildId;
  const existingWeb=Object.values(vending.orders).find(o=>o.source==="web"&&String(o.userId)===userId&&[WEB_ORDER_STORES.main.guildId,WEB_ORDER_STORES.second.guildId].includes(String(o.guildId))&&(o.status==="waiting"||o.status==="confirming"));
  if(existingWeb) return {order:existingWeb,existing:true,guildId:String(existingWeb.guildId),storeName:existingWeb.guildId===WEB_ORDER_STORES.main.guildId?"本店":"2号店"};
  const cfg=guildVendingConfig(guildId)||{};
  if(!cfg.categoryId) throw new Error(store.name+"の注文チケット設定が未完了です。");
  const paymentText=cfg.paymentText&&/https?:\/\//.test(cfg.paymentText)?cfg.paymentText:"";
  const couponCode=session.couponCode?normalizeCouponCode(session.couponCode):null;
  const coupon=couponCode?usableCoupon(couponCode):null;
  if(couponCode&&!coupon) throw new Error("クーポンが使えなくなりました。サイトに戻って、もう一度お試しください。");
  if(couponCode&&session.items.some(e=>e.kind==="smm")) throw new Error("SNS拡散・フォロ爆ではクーポンは使えません。クーポン欄を空にして、もう一度お試しください。");
  const priced=priceWebOrder(session.items,coupon);
  if(priced.total>0&&!paymentText) throw new Error("支払いリンクが未設定です。運営にご連絡ください。");
  const counts=vendingWaitingCounts(session.idempotencyKey);
  const stockShort=priced.entries.some(e=>(e.components||[]).some(c=>{
    const prod=vending.products[c.id];
    return prod&&Number(prod.stock)>=0&&vendingAvailable(prod,counts)<c.qty;
  }));
  if(stockShort) throw new Error("売り切れた商品が含まれています。サイトに戻って選び直してください。");
  const permanentEntries=priced.entries.filter(e=>e.kind==="permanent");
  const smmEntries=priced.entries.filter(e=>e.kind==="smm");
  const matchSmmService=(entry)=>{
    const services=Object.values(smmStore().services||{});
    const norm=(x)=>String(x||"").toLowerCase().replace(/[\s　（）()・]/g,"");
    return services.find(sv=>norm(sv.name)===norm(entry.smm.name))
      ||services.find(sv=>sv.category===entry.smm.category&&sv.guaranteed===entry.smm.guaranteed
        &&(norm(sv.name).includes(norm(entry.smm.name))||norm(entry.smm.name).includes(norm(sv.name))))
      ||null;
  };
  const smmOrders=smmEntries.map(e=>{
    const sv=matchSmmService(e);
    return {serviceId:sv?sv.serviceId:null,name:e.smm.name,category:e.smm.category,guaranteed:e.smm.guaranteed,
      qty:e.smm.qty,link:e.smm.link,costRate:sv?sv.costRate:null,unitPrice:e.smm.unitPrice,
      dispatchedAt:null,smmOrderId:null,manual:false,dispatchError:null};
  });
  vending.seq+=1; const orderId=String(vending.seq); let ch;
  try{
    const overwrites=ticketOverwrites(guildId,userId,botUserId,cfg.notifyUserId);
    ch=await api("POST","/guilds/"+guildId+"/channels",{name:"order-"+orderId,type:0,parent_id:cfg.categoryId,permission_overwrites:overwrites});
  }catch(e){vending.seq-=1;throw e;}
  vending.orders[orderId]={id:orderId,guildId,channelId:ch.id,userId,source:"web",
    productIds:priced.entries.map(e=>e.id),productName:priced.entries.map(e=>e.name+"×"+e.qty).join("、"),
    permanentIds:permanentEntries.map(e=>e.permanentForId),
    permanentFee:permanentEntries.reduce((sum,e)=>sum+e.price*e.qty,0),
    quantities:priced.entries.map(e=>e.qty),isTest:false,price:priced.total,
    ...(smmOrders.length?{smm:smmOrders[0],smmOrders}:{}),
    pendingAmount:priced.total,pendingSince:Date.now(),paidAmount:0,everPaid:false,paymentType:"money",paypayLink:"",
    status:"waiting",createdAt:Date.now(),processedCheckoutIds:[session.idempotencyKey],
    couponCode:coupon?couponCode:null,couponDiscount:priced.couponDiscount,
    itemSnapshots:priced.entries.map(e=>({id:e.kind==="permanent"?e.permanentForId:e.id,name:e.name,price:e.price,qty:e.qty,
      deliveryText:e.deliveryText,roleId:e.roleId||null,roleIdsByGuild:e.roleIdsByGuild||{}}))};
  if(coupon){coupon.reservedOrderId=orderId;coupon.reservedBy=userId;}
  if(!saveVending()){delete vending.orders[orderId];if(coupon){coupon.reservedOrderId=null;coupon.reservedBy=null;}await api("DELETE","/channels/"+ch.id).catch(()=>{});throw new Error("保存に失敗しました。もう一度お試しください。");}
  const itemLines=[...priced.entries.flatMap(e=>["- **"+e.name+"** ×"+e.qty+"："+(e.price*e.qty)+"円（単価"+e.price+"円）",...(e.detail?["　"+e.detail]:[])]),...(coupon?["- **クーポン（"+couponLabel(coupon)+"）**：-"+priced.couponDiscount+"円"]:[])];
  const payGuide=priced.total>0
    ? "\n\n**お支払い**\n1. 下のリンクをタップしてください\n"+paymentText+"\n2. 金額に「"+priced.total+"」と入力して送金してください\n3. 送金できたら、あなたのPayPayのIDまたは名前をこのチケットに書いてください\n\nマネーライトでお支払いの場合は、合計に20%が加算されます。その場合は送金前にこのチケットでお知らせください。"
    : "\n\nお支払いはありません。運営が確認してご案内いたします。";
  const content="<@"+userId+">"+(cfg.notifyUserId?" <@"+cfg.notifyUserId+">":"")+" 公式サイトからのご注文ありがとうございます。\n\n"+itemLines.join("\n")
    +"\n\n**合計**："+priced.total+"円（PayPayマネー）\n**注文番号**："+orderId+payGuide+"\n\n運営が入金を確認でき次第、商品をお渡しします。少しお待ちください。";
  const buttons=orderTicketPanelComponents({id:orderId});
  const allowed={users:[...new Set([userId,cfg.notifyUserId].filter(Boolean).map(String))],parse:[]};
  try{await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody(content,buttons,allowed));}
  catch(e){console.error("Web注文文投稿失敗",e.message);await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody("注文を受け付けました。合計"+priced.total+"円／注文番号"+orderId,buttons,allowed)).catch(()=>{});}
  const logItemLines=itemLines.map(line=>sanitizeVendingLogText(line));
  await postVendingLogAll({embeds:[{title:"自販機ログ（公式サイト・"+store.name+"）",color:0x8F8CC3,fields:[
    {name:"注文番号",value:String(orderId),inline:true},{name:"購入者",value:"<@"+userId+">",inline:true},
    {name:"商品",value:logItemLines.join("\n").slice(0,1024)},{name:"合計",value:priced.total+"円（PayPayマネー）",inline:true}],timestamp:new Date().toISOString()}]},guildId);
  return {order:vending.orders[orderId],existing:false,guildId,storeName:store.name};
}
function startPublicProductsServer() {
  let healthCache={at:0,body:""};
  if (process.argv.includes("--self-test")) return null;
  const port = Number(process.env.PORT) || 3000;
  const hits = new Map(); // ip -> {count, resetAt} 簡易レート制限（120回/分）
  const webOrderStartHits=new Map();
  const shopMemberCache=new Map(); // userId -> {at, body} 両店参加判定キャッシュ（both=trueは60秒、both=falseは10秒）
  const server = http.createServer(async (req, res) => {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "public, max-age=30",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    };
    const send = (status, obj, extra) => {
      const body = JSON.stringify(obj);
      res.writeHead(status, Object.assign({}, headers, extra||{}, { "Content-Length": Buffer.byteLength(body) }));
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const sendHtml=(status,html)=>{
      res.writeHead(status,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Length":Buffer.byteLength(html)});
      res.end(html);
    };
    try {
      let url; try { url = new URL(req.url || "/", "http://localhost"); } catch (e) { url=new URL("/","http://localhost"); }
      const pathname=url.pathname;
      if ((pathname==="/health.json"||pathname==="/api/health")&&(req.method==="GET"||req.method==="HEAD")) {
        // healthは最速で返す。集計や掃除の走査を通さず、1秒キャッシュした本文を返す。
        const nowMs=Date.now();
        if(!healthCache.body||nowMs-healthCache.at>=1000){
          let overrides=[],deadCount=0;
          try{ overrides=panelTextOverrideKeys(); deadCount=Object.keys(deadPanelChannelStoreFrom(vending)).length; }catch(e){}
          healthCache={at:nowMs,body:JSON.stringify({...healthLog.payload(),build:BOT_BUILD,queues:workQueueStats(),
            panelTextOverrides:overrides,deadPanelChannels:deadCount,maintenance:maintenanceStats,jisseki:jissekiHealthInfo()})};
        }
        res.writeHead(200,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
          "X-Content-Type-Options":"nosniff","Content-Length":Buffer.byteLength(healthCache.body)});
        res.end(req.method==="HEAD"?undefined:healthCache.body);
        return;
      }
      const origin=String(req.headers.origin||"");
      const isWebOrder=pathname.startsWith("/api/web-order/")||pathname==="/oauth/callback";
      if (req.method === "OPTIONS") {
        const cors=isWebOrder?{"Access-Control-Allow-Origin":origin===WEB_ORDER_SITE_ORIGIN?origin:"null","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Vary":"Origin"}:headers;
        res.writeHead(204,cors); res.end(); return;
      }
      const now = Date.now();
      const ip = String((req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown");
      let hit = hits.get(ip);
      if (!hit || hit.resetAt <= now) { hit = { count: 0, resetAt: now + 60000 }; hits.set(ip, hit); }
      if (++hit.count > 120) { send(429, { error: "too many requests" }); return; }
      if (hits.size > 10000) { for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k); }
      cleanupWebOrderSessions(now);

      if(pathname==="/api/shop-member"){
        // 卵の卵代行の両店参加判定用。本店・2号店の参加可否だけを返す（既存レート制限内）。
        const noStore={"Cache-Control":"no-store"};
        if(req.method!=="GET"&&req.method!=="HEAD"){send(405,{error:"method not allowed"},noStore);return;}
        const userId=String(url.searchParams.get("user_id")||"");
        if(!isValidShopMemberUserId(userId)){send(400,{error:"invalid user_id"},noStore);return;}
        const cached=shopMemberCache.get(userId);
        if(cached&&now-cached.at<shopMemberCacheTtlMs(cached.body)){send(200,cached.body,noStore);return;}
        const [mainMember,secondMember]=await Promise.all([
          fetchGuildMemberOrNull(MAIN_GUILD_ID,userId),
          fetchGuildMemberOrNull(SECOND_GUILD_ID_EARLY,userId),
        ]);
        const body=shopMemberStatus(!!mainMember,!!secondMember);
        shopMemberCache.set(userId,{at:now,body});
        if(shopMemberCache.size>10000){for(const [k,v] of shopMemberCache) if(now-v.at>=shopMemberCacheTtlMs(v.body)) shopMemberCache.delete(k);}
        send(200,body,noStore); return;
      }
      if(pathname==="/api/web-order/start"){
        const cors={"Access-Control-Allow-Origin":origin===WEB_ORDER_SITE_ORIGIN?origin:"null","Vary":"Origin","Cache-Control":"no-store"};
        if(req.method!=="POST"){send(405,{error:"method not allowed"},cors);return;}
        if(origin!==WEB_ORDER_SITE_ORIGIN){send(403,{error:"origin not allowed"},cors);return;}
        let startHit=webOrderStartHits.get(ip);
        if(!startHit||startHit.resetAt<=now){startHit={count:0,resetAt:now+10*60*1000};webOrderStartHits.set(ip,startHit);}
        if(++startHit.count>10){send(429,{error:"注文の開始が多すぎます。少し待ってからお試しください。"},cors);return;}
        const cfg=webOrderConfig();
        if(!cfg.clientSecret){send(503,{error:"Discord注文は準備中です。注文内容をコピーして運営にDMで送ってください。"},cors);return;}
        let raw=""; let tooLarge=false;
        for await(const chunk of req){raw+=chunk;if(raw.length>16384){tooLarge=true;break;}}
        if(tooLarge){send(413,{error:"カート内容が大きすぎます。"},cors);return;}
        let body; try{body=JSON.parse(raw||"{}");}catch(e){send(400,{error:"カート内容が不正です。"},cors);return;}
        const idempotencyKey=String(body.idempotencyKey||"");
        if(!/^[A-Za-z0-9_-]{16,80}$/.test(idempotencyKey)){send(400,{error:"注文キーが不正です。"},cors);return;}
        normalizeVending();
        let accounts=null;
        if(Array.isArray(body.items)&&body.items.some(x=>x&&String(x.id||"").startsWith("discord-account"))){
          try{accounts=await fetchWebDiscordAccounts();}
          catch(e){send(503,{error:"Discord垢一覧を確認できませんでした。少し待ってからお試しいただくか、注文内容をコピーして運営にDMで送ってください。"},cors);return;}
        }
        const normalized=normalizeWebOrderItems(body.items,vending.products,accounts);
        if(normalized.error){send(400,{error:normalized.error},cors);return;}
        if(body.couponCode&&normalized.items.some(e=>e.kind==="smm")){send(400,{error:"SNS拡散・フォロ爆ではクーポンは使えません。クーポン欄を空にして、もう一度お試しください。"},cors);return;}
        const couponCode=body.couponCode?normalizeCouponCode(body.couponCode):null;
        if(couponCode&&!usableCoupon(couponCode)){send(400,{error:couponUnavailableMessage(couponCode)},cors);return;}
        const store=webOrderStore(body.store);
        if(!store){send(400,{error:"注文する店の選択が不正です。サイトに戻って選び直してください。"},cors);return;}
        const cartHash=require("crypto").createHash("sha256").update(JSON.stringify({items:normalized.items,couponCode,store:store.key})).digest("hex");
        const existingId=webOrderByIdempotency.get(idempotencyKey);
        const existing=existingId?webOrderSessions.get(existingId):null;
        if(existing&&existing.cartHash===cartHash){
          if(existing.completedAt&&existing.ticketUrl){send(200,{ticketUrl:existing.ticketUrl,existing:true},cors);return;}
          if(existing.expiresAt>now){send(200,{oauthUrl:"/api/web-order/oauth?session="+encodeURIComponent(existing.id)},cors);return;}
        }
        if(existing&&existing.cartHash!==cartHash){send(409,{error:"同じ注文キーで内容が変わっています。ページを再読み込みしてください。"},cors);return;}
        const session={id:require("crypto").randomBytes(24).toString("base64url"),state:require("crypto").randomBytes(32).toString("base64url"),
          items:normalized.items,couponCode,store:store.key,idempotencyKey,cartHash,createdAt:now,expiresAt:now+15*60*1000,completedAt:null,ticketUrl:null,orderId:null};
        webOrderSessions.set(session.id,session); webOrderByIdempotency.set(idempotencyKey,session.id);
        send(200,{oauthUrl:"/api/web-order/oauth?session="+encodeURIComponent(session.id)},cors); return;
      }
      if(pathname==="/api/web-order/oauth"){
        if(req.method!=="GET"){send(405,{error:"method not allowed"});return;}
        const session=webOrderSessions.get(String(url.searchParams.get("session")||""));
        if(!session||session.expiresAt<=now){sendHtml(410,webOrderPage("注文の有効期限が切れました","<p>公式サイトに戻って、もう一度「Discordで注文する」を押してください。</p><p><a class=\"btn\" href=\""+WEB_ORDER_SITE_ORIGIN+"\">公式サイトに戻る</a></p>"));return;}
        if(session.completedAt&&session.ticketUrl){sendHtml(200,webOrderPage("注文を受け付けました","<p>チケットを作成済みです。</p><p><a class=\"btn\" href=\""+escapeHtmlWeb(session.ticketUrl)+"\">チケットを開く</a></p>"));return;}
        const cfg=webOrderConfig();
        if(!cfg.clientSecret){sendHtml(503,webOrderPage("Discord注文は準備中です","<p>注文内容をコピーして運営にDMで送ってください。</p>"));return;}
        const auth=new URL("https://discord.com/oauth2/authorize");
        auth.searchParams.set("client_id",cfg.clientId); auth.searchParams.set("redirect_uri",cfg.redirectUri);
        auth.searchParams.set("response_type","code"); auth.searchParams.set("scope","identify"); auth.searchParams.set("state",session.state);
        res.writeHead(302,{Location:auth.toString(),"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}); res.end(); return;
      }
      if(pathname==="/oauth/callback"){
        if(req.method!=="GET"){send(405,{error:"method not allowed"});return;}
        const state=String(url.searchParams.get("state")||"");
        const session=[...webOrderSessions.values()].find(s=>s.state===state);
        if(!session){sendHtml(400,webOrderPage("注文を確認できませんでした","<p>公式サイトに戻って、もう一度お試しください。</p><p><a class=\"btn\" href=\""+WEB_ORDER_SITE_ORIGIN+"\">公式サイトに戻る</a></p>"));return;}
        if(session.completedAt&&session.ticketUrl){sendHtml(200,webOrderPage("注文を受け付けました","<p>チケットを作成済みです。</p><p><a class=\"btn\" href=\""+escapeHtmlWeb(session.ticketUrl)+"\">チケットを開く</a></p>"));return;}
        if(session.expiresAt<=now){sendHtml(410,webOrderPage("注文の有効期限が切れました","<p>公式サイトに戻って、もう一度お試しください。</p>"));return;}
        const code=String(url.searchParams.get("code")||"");
        if(!code){sendHtml(400,webOrderPage("Discord認証が完了しませんでした","<p>公式サイトに戻って、もう一度お試しください。</p>"));return;}
        const cfg=webOrderConfig();
        const tokenRes=await fetch("https://discord.com/api/v10/oauth2/token",{method:"POST",
          headers:{"Content-Type":"application/x-www-form-urlencoded"},
          body:new URLSearchParams({client_id:cfg.clientId,client_secret:cfg.clientSecret,grant_type:"authorization_code",code,redirect_uri:cfg.redirectUri}),
          signal:AbortSignal.timeout(15000)});
        const tokenData=await tokenRes.json().catch(()=>null);
        if(!tokenRes.ok||!tokenData||!tokenData.access_token) throw new Error("Discord OAuth token exchange failed: "+tokenRes.status);
        const userRes=await fetch("https://discord.com/api/v10/users/@me",{headers:{Authorization:"Bearer "+tokenData.access_token},signal:AbortSignal.timeout(15000)});
        const user=await userRes.json().catch(()=>null);
        if(!userRes.ok||!user||!/^\d{15,20}$/.test(String(user.id||""))) throw new Error("Discord user fetch failed: "+userRes.status);
        const store=webOrderStoreForSession(session);
        let member=null;
        try{member=await api("GET","/guilds/"+store.guildId+"/members/"+user.id);}
        catch(e){
          if(!String(e.message).includes("404")) throw e;
          session.state=require("crypto").randomBytes(32).toString("base64url"); session.expiresAt=Date.now()+15*60*1000;
          sendHtml(200,webOrderPage("先に"+store.name+"へ参加してください",
            "<p>注文チケットを作るには、dev総合ショップ"+store.name+"への参加が必要です。</p>"
            +"<p><a class=\"btn\" href=\""+store.inviteUrl+"\">"+store.name+"に参加する</a>"
            +"<a class=\"btn sub\" href=\"/api/web-order/oauth?session="+encodeURIComponent(session.id)+"\">参加後に注文を続ける</a></p>"
            +"<p>参加できたら、このページに戻って「参加後に注文を続ける」を押してください。</p>")); return;
        }
        if(!member) throw new Error("member check failed");
        const result=await createWebOrderTicket(session,user);
        const ticketUrl="https://discord.com/channels/"+result.guildId+"/"+result.order.channelId;
        session.completedAt=Date.now(); session.ticketUrl=ticketUrl; session.orderId=result.order.id;
        sendHtml(200,webOrderPage(result.existing?"開いている注文チケットがあります":"注文を受け付けました",
          "<p>"+(result.existing?"すでに開いている注文チケットがあります。そちらで対応いたします。":result.storeName+"に注文チケットを作成しました。お支払いの案内をチケットに投稿しています。")+"</p>"
          +"<p><a class=\"btn\" href=\""+escapeHtmlWeb(ticketUrl)+"\">チケットを開く</a></p>")); return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") { send(405, { error: "method not allowed" }); return; }
      if (pathname === "/status.json" || pathname === "/api/status") { send(200, { jisseki: publicJissekiCount(vending) }); return; }
      if (pathname === "/health.json" || pathname === "/api/health") { headers["Cache-Control"] = "no-store"; send(200, {...healthLog.payload(), build: BOT_BUILD, queues: workQueueStats(), maintenance: maintenanceStats, jisseki: jissekiHealthInfo()}); return; }
      if (pathname !== "/products.json" && pathname !== "/api/products") { send(404, { error: "not found" }); return; }
      send(200, publicProductsPayload(vending, VENDING_CAT_ORDER));
    } catch (e) {
      console.error("公開API処理に失敗:", e.message);
      try {
        if(String(req.url||"").includes("/oauth/callback")||String(req.url||"").includes("/api/web-order/oauth"))
          sendHtml(500,webOrderPage("注文を作成できませんでした","<p>"+escapeHtmlWeb(e.message)+"</p><p>注文内容をコピーして運営にDMで送る方法もご利用いただけます。</p><p><a class=\"btn\" href=\""+WEB_ORDER_SITE_ORIGIN+"\">公式サイトに戻る</a></p>"));
        else send(500, { error: "internal error" });
      } catch (e2) {}
    }
  });
  server.on("error", (e) => console.error("公開APIサーバー起動失敗（botは続行）:", e.message));
  try {
    server.listen(port, "0.0.0.0", () => console.log("公開API起動: /products.json (port " + port + ")"));
  } catch (e) {
    console.error("公開APIサーバー起動失敗（botは続行）:", e.message);
  }
  return server;
}


// ---- 手動パネルコマンドで古いパネルを残さないための共通処理 ----
// spec: {customIds:[完全一致], customIdPrefixes:[前方一致], markers:[本文/埋め込みに含む], exactContent:"本文完全一致"}
// bot自身の投稿だけを対象にする（客・運営の投稿は消さない）。
function panelMessageCustomIds(m){
  return panelBodyCustomIds(m);
}
function isPanelMessage(m,spec){
  if(!m||!m.author||!m.author.bot||!spec) return false;
  if(spec.exactContent!=null&&String(m.content||"")!==spec.exactContent) return false;
  if(Array.isArray(spec.exactContents)&&!spec.exactContents.includes(String(m.content||""))) return false;
  const ids=panelMessageCustomIds(m);
  if((spec.customIds||[]).some(id=>ids.includes(id))) return true;
  if((spec.customIdPrefixes||[]).some(pre=>ids.some(id=>id.startsWith(pre)))) return true;
  const texts=[String(m.content||""),panelBodyText(m),...(m.embeds||[]).flatMap(e=>[e.title||"",e.description||"",((e.footer||{}).text)||""])];
  if((spec.markers||[]).some(x=>texts.some(t=>t.includes(x)))) return true;
  return false;
}
// keepIds 以外の古い同種パネルを消す。savedRefs は別チャンネルに残った旧パネル用。
async function deleteOldPanels(channelId,keepIds,spec,savedRefs){
  const keep=new Set((keepIds||[]).map(String));
  let deleted=0;
  const tryDelete=async(cid,mid)=>{ if(!cid||!mid||keep.has(String(mid))) return;
    try{ await api("DELETE","/channels/"+cid+"/messages/"+mid); deleted++; }catch(e){} };
  try{
    const msgs=await api("GET","/channels/"+channelId+"/messages?limit=100");
    const olds=(Array.isArray(msgs)?msgs:[]).filter(m=>isPanelMessage(m,spec));
    await mapWithConcurrency(olds,3,(m)=>tryDelete(channelId,m.id));
  }catch(e){ if(!isApiNotFound(e)) console.error("古いパネルの確認に失敗:",e.message); }
  for(const ref of savedRefs||[]){
    if(!ref||!ref.channelId||!ref.messageId||keep.has(String(ref.messageId))) continue;
    if(String(ref.channelId)===String(channelId)) continue; // 上で確認済み
    // 保存ID先は、bot投稿で同種パネルだと確認できた時だけ消す
    try{ const m=await api("GET","/channels/"+ref.channelId+"/messages/"+ref.messageId);
      if(isPanelMessage(m,spec)) await tryDelete(ref.channelId,ref.messageId);
    }catch(e){}
  }
  return deleted;
}
// 新パネルを投稿してから古い同種パネルを消す（投稿失敗時にパネル無しにならない順序）
async function postPanelReplacing(channelId,body,spec,savedRefs){
  const msg=await api("POST","/channels/"+channelId+"/messages",body);
  rememberPanelHash(msg.id,body);
  await deleteOldPanels(channelId,[msg.id],spec,savedRefs);
  return msg;
}
const PANEL_SPECS={
  verify:{customIds:["verify"]},
  verifyGuide:{markers:[VERIFY_GUIDE_MARKER]},
  terms:{markers:[TERMS_MARKER]},
  ticket:{customIds:["support-ticket-open"]},
  inquiryGuide:{markers:[INQUIRY_GUIDE_MARKER]},
  jissekiGuide:{markers:[JISSEKI_GUIDE_MARKER]},
  smm:{customIds:["smm-open"]},
  admin:{customIds:["admin-announcement","admin-panel-update"]},
  guide:{customIdPrefixes:["guide-file:"],exactContents:["ガイドパネル","チケットパネル"]},
  jisseki:{customIds:["jisseki-open"]},
  aiQuestion:{markers:[AI_QUESTION_MARKER]},
  vending:{customIds:["vending-help","vending-panel-update"]},
  coupon:{customIds:["coupon-create","coupon-lottery-create","coupon-lottery-both-create","coupon-winners-check"]},
};
// 合計0円の案内。クーポン割引で0円になった時だけ「全額割引」と書く。
// 無料商品などクーポン未使用で0円の時は割引表示をしない。
function zeroTotalPaymentNote(couponDiscount){
  return (Number(couponDiscount)||0)>0
    ? "クーポンで全額割引のため、お支払いはありません。下の「支払い完了」ボタンを押してください。"
    : "お支払いはありません。下の「支払い完了」ボタンを押してください。";
}
// 古い入金確認ボタンを押した時の案内（追加注文・再抽選どちらでも誤解しない文面）
function staleConfirmButtonMessage(pendingNow){
  return "この入金確認ボタンは古いものです。追加注文や再抽選などで、確認する金額が変わっています。\n今回確認する金額は"+pendingNow+"円です。最新の投稿にある入金確認ボタンを押してください。";
}
// ガイドボタンは客にも見えるが、投稿は運営のみ（客が押しても案内だけ返す）
// 投稿先は本店・2号店のみ。dev鯖等に残った古いパネルから押されても公式bot名義で投稿しない。
const GUIDE_BUTTON_CUSTOMER_MESSAGE="このボタンは、運営が導入ガイドを投稿するためのものです。\nガイドをご希望の場合は、このチケットで運営へお声がけください。運営が確認してガイドをお送りします。";
const GUIDE_BUTTON_SHOP_ONLY_MESSAGE="このガイドボタンは、本店・2号店でのみ使えます。";
function guideGuildAllowed(guildId){ return isOwnShopGuild(guildId); }

if (process.argv.includes("--self-test")) {
  const buttons=adminPanelComponents().flatMap(row=>row.components||[]);
  if (sanitizeHealthText("err https://paypay.ne.jp/x a@b.com 123456789012345678 token=abc").includes("paypay")) throw new Error("health伏せ処理が不正");
  const hp = healthLog.payload();
  if (!hp.ok || typeof hp.restartCount !== "number" || !Array.isArray(hp.recentErrors)) throw new Error("health payloadが不正");
  const maintRun=recordExpireOrdersRun(2,1,1);
  if(maintenanceStats.startupExpireOrders!==maintRun||maintenanceStats.lastExpireOrders!==maintRun||maintenanceStats.totalExpireOrders!==2||maintRun.count!==2) throw new Error("maintenance件数記録が不正");
  // dev鯖利用条件（本店・2号店両方参加で自動付与）の判定。
  if(DEV_ACCESS_ROLE_ID!=="1586883150884118639"||DEV_ACCESS_GUILD_IDS.join(",")!==[MAIN_GUILD_ID,SECOND_GUILD_ID_EARLY,DEV_GUILD_ID].join(",")) throw new Error("dev利用ロールの対象IDが不正");
  if(!devAccessShouldGrant({isBot:false,inMain:true,inSecond:true,inDev:true,hasRole:false})) throw new Error("dev利用ロール付与判定（両店参加）が不正");
  if(devAccessShouldGrant({isBot:true,inMain:true,inSecond:true,inDev:true,hasRole:false})) throw new Error("dev利用ロール付与判定（bot除外）が不正");
  if(devAccessShouldGrant({isBot:false,inMain:true,inSecond:false,inDev:true,hasRole:false})) throw new Error("dev利用ロール付与判定（2号店未参加）が不正");
  if(devAccessShouldGrant({isBot:false,inMain:false,inSecond:true,inDev:true,hasRole:false})) throw new Error("dev利用ロール付与判定（本店未参加）が不正");
  if(devAccessShouldGrant({isBot:false,inMain:true,inSecond:true,inDev:false,hasRole:false})) throw new Error("dev利用ロール付与判定（dev未参加）が不正");
  if(devAccessShouldGrant({isBot:false,inMain:true,inSecond:true,inDev:true,hasRole:true})) throw new Error("dev利用ロール付与判定（既存ロール保持）が不正");
  const devAccessTestMembers=[
    {user:{id:"111"},roles:[]},
    {user:{id:"222",bot:true},roles:[]},
    {user:{id:"333"},roles:[DEV_ACCESS_ROLE_ID]},
    {user:{id:"444"},roles:[]},
    {user:{id:"555"},roles:[]},
    {roles:[]}];
  const devAccessTestCandidates=devAccessCandidateUserIds(devAccessTestMembers,new Set(["111","222","333","444"]),new Set(["111","222","333","555"]));
  if(devAccessTestCandidates.join(",")!=="111") throw new Error("dev利用ロール起動時走査の候補抽出が不正: "+devAccessTestCandidates.join(","));
  // 両店参加判定APIの入力検証と返却形。
  if(!isValidShopMemberUserId("1539610672558510241")||!isValidShopMemberUserId("123456789012345")||!isValidShopMemberUserId("12345678901234567890")) throw new Error("shop-member user_id検証（正常系）が不正");
  if(isValidShopMemberUserId("")||isValidShopMemberUserId("12345678901234")||isValidShopMemberUserId("123456789012345678901")||isValidShopMemberUserId("153961067255851024a")||isValidShopMemberUserId(null)||isValidShopMemberUserId(undefined)) throw new Error("shop-member user_id検証（異常系）が不正");
  if(JSON.stringify(shopMemberStatus(true,true))!==JSON.stringify({inMain:true,inSecond:true,both:true})) throw new Error("shop-member 両店参加の返却形が不正");
  if(JSON.stringify(shopMemberStatus(true,false))!==JSON.stringify({inMain:true,inSecond:false,both:false})) throw new Error("shop-member 本店のみの返却形が不正");
  if(JSON.stringify(shopMemberStatus(false,true))!==JSON.stringify({inMain:false,inSecond:true,both:false})) throw new Error("shop-member 2号店のみの返却形が不正");
  if(JSON.stringify(shopMemberStatus(false,false))!==JSON.stringify({inMain:false,inSecond:false,both:false})) throw new Error("shop-member 両店未参加の返却形が不正");
  if(shopMemberCacheTtlMs(shopMemberStatus(true,true))!==60000) throw new Error("shop-member 両店参加のキャッシュ期間が不正");
  if(shopMemberCacheTtlMs(shopMemberStatus(true,false))!==10000||shopMemberCacheTtlMs(shopMemberStatus(false,true))!==10000||shopMemberCacheTtlMs(shopMemberStatus(false,false))!==10000) throw new Error("shop-member 未参加のキャッシュ期間が不正");
  if(buttons.some(b=>b.label==="自販機パネル更新")) throw new Error("運営パネルに自販機パネル更新ボタンが残っている");
  if(!buttons.some(b=>b.custom_id==="admin-announcement"&&b.label==="お知らせ")) throw new Error("運営パネルにお知らせボタンがない");
  if(buttons.filter(b=>b.custom_id==="vending-permex-list"&&b.label==="永久更新対象外一覧").length!==1) throw new Error("運営パネルに永久更新対象外一覧ボタンが1つない");
  const vendingBtns=vendingPanelButtonComponents(true).flatMap(row=>row.components);
  if(vendingBtns.map(b=>b.custom_id).join(",")!=="vending-open,vending-desc-open,vending-help") throw new Error("自販機パネルのボタンが不正（永久更新対象外一覧が残っている可能性）");
  if(vendingBtns.map(b=>b.label).join(",")!=="購入する,商品説明,使い方") throw new Error("自販機パネルのボタン表記がdev-botと違う");
  if(vendingBtns.some(b=>b.custom_id==="vending-permex-list"||b.label==="永久更新対象外一覧")) throw new Error("自販機パネルに永久更新対象外一覧が残っている");
  if(!vendingPanelButtonComponents(false)[0].components[0].disabled) throw new Error("自販機パネルの購入ボタン無効化が不正");
  // 自販機パネル表記はdev-botのサービス自販機（スクショ）と同じ形にする。
  if(vendingPanelTitle("サービス")!=="サービス自販機"||vendingPanelTitle("sns・サブスク")!=="sns・サブスク改造自販機"||vendingPanelTitle("ゲーム")!=="ゲーム格安・改造自販機"||vendingPanelTitle("Discord系")!=="discord系自販機") throw new Error("自販機パネルの見出しがdev-botと違う");
  const serviceDesc=vendingPanelDescText("サービス");
  if(!serviceDesc.startsWith("導入サポート・完全サポートは、各商品のオプションからも付けられます。\n\n**購入方法**\n1. 下の **「購入する」** を押す\n2. 商品とオプションを選ぶ（オプションは複数選択できます）\n3. 合計を確認してPayPayで入金し、**「支払い完了」** を押す\n4. 注文チケットが開くので、PayPayの表示名を書いてください\n\nマネーライトは＋20%です。入金確認後に商品をお渡しします。")) throw new Error("自販機パネルの購入方法がdev-botと違う");
  if(vendingPanelProductLine({name:"3アプリ制限突破",price:200,stock:-1},"3アプリ制限を突破できます。",[])!=="**3アプリ制限突破**\n> 3アプリ制限を突破できます。\n**価格：200円**") throw new Error("自販機パネルの商品表記（説明・価格）がdev-botと違う");
  if(vendingPanelProductLine({name:"アプリ複製（1種類）",price:100,stock:-1},"同じアプリを2つ以上入れて別アカウントで使えます。",["導入サポート（+500円）","完全サポート（+300円）","永久更新（+250円）"])!=="**アプリ複製（1種類）**\n> 同じアプリを2つ以上入れて別アカウントで使えます。\n**価格：100円**\n-# オプション：導入サポート（+500円） / 完全サポート（+300円） / 永久更新（+250円）") throw new Error("自販機パネルのオプション表記がdev-botと違う");
  if(vendingPanelProductLine({name:"有料証明書",price:1500,stock:-1},"署名が安定する有料証明書です。手数料込みの価格です。",["1年保証（+2,500円）"])!=="**有料証明書**\n> 署名が安定する有料証明書です。手数料込みの価格です。\n**価格：1,500円**\n-# オプション：1年保証（+2,500円）") throw new Error("自販機パネルの価格表記（円・カンマ）がdev-botと違う");
  if(vendingPanelPriceText(0)!=="¥0"||vendingPanelPriceText(300)!=="300円") throw new Error("自販機パネルの金額表記がdev-botと違う");
  // 商品説明ボタンもdev-botと同じ表示にする（メニュー→説明Embed＋メニュー残し、価格は一番下）。
  const descMenu=vendingDescMenuComponents([{id:"a",name:"Discord改造版",price:300,stock:0},{id:"b",name:"自販機BOT貸出",price:0,stock:-1}]);
  const descSelect=descMenu[0].components[0];
  if(descSelect.custom_id!=="vending-desc-select"||descSelect.placeholder!=="説明を見たい商品を選んでください"||descSelect.options[0].label!=="Discord改造版"||descSelect.options[0].description!=="300円｜売り切れ"||descSelect.options[1].description!=="¥0") throw new Error("商品説明メニューがdev-botと違う");
  const descEmbed=vendingProductDescEmbed({name:"Discord改造版",price:300,stock:-1},"プラグイン追加ができます。",["導入サポート（+500円）","完全サポート（+300円）","永久更新（+750円）"],"sns・サブスク改造自販機");
  if(descEmbed.author.name!=="自販機"||descEmbed.title!=="商品説明：Discord改造版"||descEmbed.description!=="プラグイン追加ができます。"||descEmbed.color!==0x8F8CC3||descEmbed.footer.text!=="sns・サブスク改造自販機"||!descEmbed.timestamp) throw new Error("商品説明Embedの見出しがdev-botと違う");
  if(descEmbed.fields.map(f=>f.name).join(",")!=="オプション,価格"||descEmbed.fields[0].value!=="・導入サポート（+500円）\n・完全サポート（+300円）\n・永久更新（+750円）"||descEmbed.fields[1].value!=="**300円**"||descEmbed.fields[1].inline!==true) throw new Error("商品説明Embedの欄（価格は一番下）がdev-botと違う");
  const descSoldOut=vendingProductDescEmbed({name:"有料証明書",price:1500,stock:0},"説明",[],"サービス自販機");
  if(descSoldOut.fields.map(f=>f.name).join(",")!=="オプション,在庫,価格"||descSoldOut.fields[0].value!=="なし"||descSoldOut.fields[1].value!=="売り切れ"||descSoldOut.fields[2].value!=="**1,500円**") throw new Error("商品説明Embedの売り切れ表示がdev-botと違う");
  const descStock=vendingProductDescEmbed({name:"x",price:100,stock:3},"説明",[],"自販機");
  if(descStock.fields[1].value!=="3個") throw new Error("商品説明Embedの在庫表示がdev-botと違う");
  const descFree=vendingProductDescEmbed({name:"自販機BOT貸出",price:0,stock:-1},"説明",["ソスコ付き（+2,000円）"],"discord系自販機");
  if(descFree.author.name!=="無料貸出"||descFree.fields[descFree.fields.length-1].value!=="**¥0**") throw new Error("商品説明Embedの無料表示がdev-botと違う");
  const descClean=vendingDescCleanText("# Discord改造版\n## ✨ 便利な機能\n> **Phoenix解放**：使えます。\n\n## 📱 ご利用について\n> iPhoneだけで完結します。\n\n### 💰 価格\n> **300円**\n## オプション\n> 導入サポート（+500円）");
  if(!descClean.startsWith("## ✨ 便利な機能")||descClean.includes("価格")||descClean.includes("オプション")||!descClean.includes("ご利用について")) throw new Error("商品説明文の見出し・価格・オプション除去がdev-botと違う: "+descClean);
  if(vendingDescCleanText("## Discord改造版\n## ✨ 便利な機能\n> x","Discord改造版")!=="## ✨ 便利な機能\n> x") throw new Error("商品説明文の商品名見出し除去がdev-botと違う");
  if(vendingProductDescText({name:"x",category:"サービス"},"","短い説明")!=="短い説明") throw new Error("商品説明の短い説明への寄せ方がdev-botと違う");
  if(vendingProductDescText({name:"x",category:"課金・サブスク代行-ゲーム"},"","")!=="課金・サブスク代行です。IPAではありません。手数料込みの価格です。") throw new Error("商品説明の課金代行定型文がdev-botと違う");
  if(vendingProductDescText({name:"x",category:"アプリ"},"","")!=="iPhoneだけで完結します。導入・署名サポート付き、動作保証あり。") throw new Error("商品説明のIPA定型文がdev-botと違う");
  if(vendingProductDescText({name:"x",category:"Discord系"},"","")!=="詳しい説明は注文チケットでお問い合わせください。") throw new Error("商品説明の定型文がdev-botと違う");
  const vendingBodyTypes=panelContainerBody(["## サービス自販機",serviceDesc,{separator:true},"**3アプリ制限突破**"],vendingPanelButtonComponents(true)).components[0].components.map(c=>c.type).join(",");
  if(vendingBodyTypes!=="10,10,14,10,14,1") throw new Error("自販機パネルの区切り線の位置がdev-botと違う: "+vendingBodyTypes);
  // 購入の流れはdev-botと同じ枠入りパネルで、メニュー／ボタンは枠の中。
  const flowBody=vendingFlowBody({title:"商品を選んでください",desc:"購入したい商品を選んでください。複数選択できます。",
    sections:[{name:"商品（全2件）",value:"1. **Apexモバイル** — **300円**｜iPhoneで遊べます。\n2. **Minecraft** — **500円**｜App Storeより安く買えます。"}],
    footer:"ゲーム格安・改造自販機",
    rows:[{type:1,components:[{type:3,custom_id:"vending-select",placeholder:"商品を選択",min_values:1,max_values:2,options:[{label:"Apexモバイル",value:"a"}]}]}]});
  if(flowBody.flags!==(64|COMPONENTS_V2_FLAG)||"content" in flowBody||"embeds" in flowBody) throw new Error("購入画面が本人だけに見えるV2枠入り形になっていない");
  if(flowBody.components.length!==1||flowBody.components[0].type!==17||flowBody.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("購入画面に枠がない");
  if(flowBody.components[0].components.map(c=>c.type).join(",")!=="10,14,10,10,14,1") throw new Error("購入画面の構造（見出し・区切り・欄・メニュー）がdev-botと違う: "+flowBody.components[0].components.map(c=>c.type).join(","));
  if(!panelBodyText(flowBody).startsWith("-# 自販機\n## 商品を選んでください\n購入したい商品を選んでください。")) throw new Error("購入画面の見出しがdev-botと違う");
  if(!panelBodyText(flowBody).includes("**商品（全2件）**\n1. **Apexモバイル** — **300円**")) throw new Error("購入画面の商品欄がdev-botと違う");
  if(panelBodyCustomIds(flowBody).join(",")!=="vending-select") throw new Error("購入画面のメニューが枠の中にない");
  if(vendingFlowProductLine(0,{name:"Apexモバイル",price:300},"iPhoneで遊べます。",["導入サポート（+500円）","完全サポート（+300円）","永久更新（+750円）"],null)!=="1. **Apexモバイル** — **300円**｜iPhoneで遊べます。｜オプション：導入サポート（+500円） / 完全サポート（+300円） / 永久更新（+750円）") throw new Error("商品選択の1行がdev-botと違う");
  if(vendingFlowProductLine(1,{name:"x",price:100},"",[],3)!=="2. **x** — **100円**｜残り3") throw new Error("商品選択の残り表示が不正");
  // PayPayリンクは見出しリンク＋URLそのまま＋リンクボタンで分かりやすく。
  const payUrl="https://qr.paypay.ne.jp/example";
  if(paypayUrlFromText("こちら "+payUrl+" です")!==payUrl||paypayUrlFromText("リンクなし")!=="") throw new Error("PayPayリンクの取り出しが不正");
  const paySection=vendingPaymentSectionText({total:300,payType:"money",paymentText:payUrl});
  if(!paySection.includes("### 合計：**300円**（PayPayマネー）")||!paySection.includes("### 👉 [PayPayで支払う]("+payUrl+")\n"+payUrl)||!paySection.includes("金額に「300」と入力")||!paySection.includes("「支払い完了」ボタンを押してください")) throw new Error("合計確認のPayPay案内が不正: "+paySection);
  if(!vendingPaymentSectionText({total:360,payType:"lite",paymentText:payUrl}).includes("合計：**360円**（PayPayマネーライト＋20%）")) throw new Error("合計確認のマネーライト表示が不正");
  if(!vendingPaymentSectionText({total:0,couponDiscount:300}).includes("合計：0円")||!vendingPaymentSectionText({total:0,couponDiscount:300}).includes("全額割引")) throw new Error("合計0円の案内が不正");
  const payBtn=vendingPaypayLinkButton(payUrl);
  if(payBtn.type!==2||payBtn.style!==5||payBtn.url!==payUrl||payBtn.custom_id) throw new Error("PayPayリンクボタンが不正");
  if(interactionEditBody(flowBody).flags!==COMPONENTS_V2_FLAG) throw new Error("defer後の編集でV2の印が消えている");
  if("flags" in interactionEditBody({flags:64,content:"x"})) throw new Error("defer後の編集で本人だけ表示の印が残っている");
  if(buttons.some(b=>["admin-post-product","admin-create-product","admin-sort-channels","admin-sort-ticket","admin-delete-channels"].includes(b.custom_id))) throw new Error("運営パネルに削除済みボタンが残っている");
  if(COMMANDS.some(c=>["sort-channels","sort-ticket-channels","delete-channels-form","post-product-messages","create-product-channel"].includes(c.name))) throw new Error("削除済みコマンドが残っている");
  const guideButtons=guidePanelComponents().flatMap(row=>row.components);
  if(guideButtons.map(b=>b.label).join(",")!=="新導入,SideStore修正版ガイド,Feather導入ガイド") throw new Error("ガイドパネルのボタンが不正");
  if(guideButtons.some(b=>REMOVED_GUIDE_BUTTON_IDS.has(b.custom_id))) throw new Error("削除済みガイドボタンが残っている");
  const panelOrderRows=panelCommandComponents({id:99,pendingAmount:850,price:850,paidAmount:0,status:"waiting"});
  const panelCmdButtons=panelOrderRows.filter(r=>r.type===1).flatMap(row=>row.components);
  if(panelOrderRows.filter(r=>r.type===1).length!==4||panelOrderRows.some(r=>r.type===1&&r.components.length>5)) throw new Error("/panel注文パネルの段・ボタン数が不正");
  if(panelOrderRows.filter(r=>r.text).map(r=>r.text).join(",")!=="-# 対応,-# 返信・定型文,-# 案内,-# ガイド"||panelOrderRows.filter(r=>r.separator).length!==3) throw new Error("/panel注文パネルの種類分け（小見出し・区切り線）が不正");
  if(panelOrderRows.filter(r=>r.type===1).map(r=>r.components.map(b=>b.label).join("/")).join("|")!=="入金確認（運営のみ）/チケット削除（運営のみ）|返信（運営のみ）/定型文・受け渡し/定型文・夜対応の断り/定型文・実績|リンク（運営のみ）/サポート|新導入/SideStore修正版ガイド/Feather導入ガイド") throw new Error("/panel注文パネルの段ごとのボタンが不正");
  if(panelCmdButtons.map(b=>b.label).join(",")!=="入金確認（運営のみ）,チケット削除（運営のみ）,返信（運営のみ）,定型文・受け渡し,定型文・夜対応の断り,定型文・実績,リンク（運営のみ）,サポート,新導入,SideStore修正版ガイド,Feather導入ガイド") throw new Error("/panel注文パネルのボタンが不正");
  if(panelCmdButtons.map(b=>b.custom_id).join(",")!=="vending-confirm:99:850,ticket-delete-ask,ticket-reply,ticket-template:delivery,ticket-template:night,panel-achievement-request,panel-paypay-link-post,panel-support-expired,guide-file:05_Zeus.html,guide-file:06_SideStoreFix.html,guide-file:07_Feather.html") throw new Error("/panel注文パネルのcustom_idが不正");
  const panelSupportButtons=panelCommandComponents().filter(r=>r.type===1).flatMap(row=>row.components);
  if(panelSupportButtons.map(b=>b.label).join(",")!=="入金確認（運営のみ）,チケットを閉じる,返信（運営のみ）,定型文・受け渡し,定型文・夜対応の断り,定型文・実績,リンク（運営のみ）,サポート,新導入,SideStore修正版ガイド,Feather導入ガイド") throw new Error("/panel問い合わせパネルのボタンが不正");
  if(panelSupportButtons.map(b=>b.custom_id).join(",")!=="panel-command-payment-confirm,support-ticket-close,ticket-reply,ticket-template:delivery,ticket-template:night,panel-achievement-request,panel-paypay-link-post,panel-support-expired,guide-file:05_Zeus.html,guide-file:06_SideStoreFix.html,guide-file:07_Feather.html") throw new Error("/panel問い合わせパネルのcustom_idが不正");
  if(panelSupportButtons.filter(b=>b.custom_id==="panel-command-payment-confirm").length!==1||panelCommandPaymentConfirmButton().style!==3) throw new Error("/panel問い合わせパネルの入金確認ボタンが不正");
  if(panelCmdButtons.some(b=>["panel-payment-confirm","panel-command-payment-confirm"].includes(b.custom_id))) throw new Error("/panel注文パネルに入金確認ボタンが重複している");
  if(panelCmdButtons.some(b=>b.label==="キャンセル"||b.label==="追加注文"||b.custom_id.startsWith("vending-cancel:")||b.custom_id==="vending-open")) throw new Error("/panel注文パネルにキャンセル・追加注文が残っている");
  // チケット開設時パネルはチケットを閉じると追加注文だけ。運営用ボタンは/panel側に残す。
  const supportOpenButtons=supportTicketPanelComponents().flatMap(row=>row.components);
  if(supportTicketPanelComponents().length!==1||supportOpenButtons.map(b=>b.label).join(",")!=="チケットを閉じる,追加注文") throw new Error("チケット開設時パネルのボタンが閉じると追加注文だけになっていない");
  if(supportOpenButtons.map(b=>b.custom_id).join(",")!=="support-ticket-close,vending-open") throw new Error("チケット開設時パネルのcustom_idが不正");
  if(panelCommandPaymentConfirmText()!=="ご連絡ありがとうございます。入金を確認いたしました。\n商品のお渡しはこのチケットで案内します。") throw new Error("/panel入金確認文が不正");
  if(panelSupportButton().label!=="サポート"||panelSupportButton().custom_id!=="panel-support-expired") throw new Error("/panelサポートボタンが不正");
  if(!panelSupportExpiredText().includes("月が変わりましたので")||!panelSupportExpiredText().includes("サポート期間は終了")||!panelSupportExpiredText().includes("新しいサポートをご購入ください")||!panelSupportExpiredText().includes("導入サポート：500円")||!panelSupportExpiredText().includes("完全サポート：300円")||panelSupportExpiredText().includes("だよ")) throw new Error("/panelサポート文が不正");
  if(ticketPanelComponents([ticketReplyButton()]).flatMap(r=>r.components).some(b=>b.custom_id==="panel-support-expired")) throw new Error("チケット開設時パネルにサポートボタンが混ざっている");
  if(panelAchievementButton().label!=="定型文・実績"||panelAchievementButton().custom_id!=="panel-achievement-request") throw new Error("/panel実績ボタンが不正");
  if(!panelAchievementRequestText("1543966492549320707").includes("実績のご記入をお願いいたします")||!panelAchievementRequestText("1543966492549320707").includes("<#1581256624901853256>")||!panelAchievementRequestText("1582929983246967015").includes("<#1582970839094272131>")||!panelAchievementRequestText("1543966492549320707").includes("サポートを終了させていただくことがあり、BANの対象となります")||panelAchievementRequestText("1543966492549320707").includes("だよ")) throw new Error("/panel実績催促文が不正");
  if(ticketPanelComponents([ticketReplyButton()]).flatMap(r=>r.components).some(b=>b.custom_id==="panel-achievement-request")) throw new Error("チケット開設時パネルに実績ボタンが混ざっている");
  const panelPaidButtons=panelCommandComponents({id:99,pendingAmount:0,price:850,paidAmount:850,status:"paid",everPaid:true,permanentIds:["x"]},true).filter(r=>r.type===1).flatMap(row=>row.components);
  if(!panelPaidButtons.some(b=>b.custom_id==="support-ticket-close")||!panelPaidButtons.some(b=>b.custom_id==="vending-role-retry:99")) throw new Error("/panel入金済みパネルの追加ボタンが不正");
  if(guideButtons.some(b=>["panel-paypay-link-post","ticket-reply"].includes(b.custom_id))) throw new Error("チケット内ガイド行にリンク・返信が混ざっている");
  if(!REMOVED_GUIDE_BUTTON_IDS.has("paypay-link-post")||REMOVED_GUIDE_BUTTON_IDS.has("panel-paypay-link-post")) throw new Error("旧リンクボタンの削除対象が不正");
  if(!COMMANDS.some(c=>c.name==="panel"&&c.default_member_permissions==="8")) throw new Error("/panelコマンドがない");
  const panelReply=panelCommandReplyData({id:99,pendingAmount:850,price:850,paidAmount:0,status:"waiting"});
  if(panelReply.flags!==(64|COMPONENTS_V2_FLAG)||"content" in panelReply||"embeds" in panelReply||panelBodyText(panelReply)!=="チケットパネル\n-# 対応\n-# 返信・定型文\n-# 案内\n-# ガイド"||panelBodyCustomIds(panelReply).join(",")!==panelCmdButtons.map(b=>b.custom_id).join(",")) throw new Error("/panelが本人だけに見えるV2枠入り形になっていない");
  if(panelReply.components[0].components.map(c=>c.type).join(",")!=="10,14,10,1,14,10,1,14,10,1,14,10,1") throw new Error("/panelの種類分け構造（小見出し・区切り線・段）が不正: "+panelReply.components[0].components.map(c=>c.type).join(","));
  if(!COMMANDS.some(c=>c.name==="vending-clear-products"&&c.default_member_permissions==="8")) throw new Error("/vending-clear-productsコマンドがない");
  if(ANNOUNCEMENT_TARGETS.length!==2||ANNOUNCEMENT_TARGETS.some(t=>!/^\d+$/.test(t.guildId)||!/^\d+$/.test(t.channelId))) throw new Error("お知らせ投稿先が不正");
  if(validateAnnouncementText("  ").ok||validateAnnouncementText("x".repeat(ANNOUNCEMENT_MAX_LENGTH+1)).ok||!validateAnnouncementText("@everyone お知らせ").ok) throw new Error("お知らせ文の検証が不正");
  const announcementBody=announcementPanelBody("# 📢 お知らせ\n\n> 本文");
  if(announcementBody.flags!==COMPONENTS_V2_FLAG||"content" in announcementBody||"embeds" in announcementBody) throw new Error("お知らせパネルがV2形式になっていない");
  if(announcementBody.components[0].type!==17||panelBodyText(announcementBody)!=="@everyone\n# 📢 お知らせ\n\n> 本文") throw new Error("お知らせパネルの枠・文面が不正");
  if(!announcementBody.allowed_mentions.parse.includes("everyone")) throw new Error("お知らせパネルの@everyone通知が無効");
  if(panelBodyText(announcementPanelBody("@everyone\n# 📢 お知らせ"))!=="@everyone\n# 📢 お知らせ") throw new Error("お知らせパネルで@everyoneが重複する");
  const statusButtons=["available","unavailable","bath","errand","sleep"];
  if(!statusButtons.every(k=>buttons.some(b=>b.custom_id==="admin-support-status:"+k))) throw new Error("運営パネルに対応状況ボタンがない");
  if(SUPPORT_STATUS_TARGETS.length!==2||SUPPORT_STATUS_TARGETS.some(t=>!/^\d+$/.test(t.guildId)||!/^\d+$/.test(t.channelId))) throw new Error("対応状況の投稿先が不正");
  if(!SUPPORT_STATUS_MESSAGES.available.includes("対応できます")||!SUPPORT_STATUS_MESSAGES.unavailable.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.bath.includes("お風呂に入ります")||!SUPPORT_STATUS_MESSAGES.bath.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.errand.includes("用事があります")||!SUPPORT_STATUS_MESSAGES.errand.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.sleep.includes("寝ます")||!SUPPORT_STATUS_MESSAGES.sleep.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.school.includes("学校に行きます")||!SUPPORT_STATUS_MESSAGES.school.includes("対応できません")) throw new Error("対応状況の文面が不正");
  if(Object.keys(SUPPORT_STATUS_LABELS).join(",")!=="available,unavailable,bath,errand,sleep,school") throw new Error("対応状況ラベルが不正");
  // 対応状況は全種類、内容・装飾そのままでボタンなしの枠入りパネル。
  for(const msg of Object.values(SUPPORT_STATUS_MESSAGES)){
    const b=supportStatusPanelBody(msg);
    if(b.flags!==COMPONENTS_V2_FLAG||"content" in b||"embeds" in b) throw new Error("対応状況パネルがV2形式になっていない");
    if(!Array.isArray(b.components)||b.components.length!==1||b.components[0].type!==17||b.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("対応状況パネルに枠がない");
    if(b.components[0].components.map(c=>c.type).join(",")!=="10") throw new Error("対応状況パネルの構造が不正");
    if(panelBodyText(b)!==msg||panelBodyCustomIds(b).length!==0) throw new Error("対応状況パネルの文面・ボタンが不正");
    if(!isSupportStatusMessage({author:{bot:true},content:msg,attachments:[],components:[]})) throw new Error("対応状況投稿の判定が不正");
  }
  // 旧文面（公式サイト表記なし）もそのまま対象。人の投稿・無関係なbot投稿は対象外。
  if(!isSupportStatusMessage({author:{bot:true},content:"# 🌙 寝ます\n\n> 寝るため、しばらく対応できません。\n> ご購入は自販機をご利用ください。",attachments:[],components:[]})) throw new Error("旧対応状況文面の判定が不正");
  if(isSupportStatusMessage({author:{bot:false},content:SUPPORT_STATUS_MESSAGES.sleep,attachments:[],components:[]})) throw new Error("人の投稿を対応状況と誤判定");
  if(isSupportStatusMessage({author:{bot:true},content:"お知らせです",attachments:[],components:[]})) throw new Error("無関係な投稿を対応状況と誤判定");
  if(!buyerRoleNameCandidates("Roblox 2.747.1486").includes("roblox-購入者専用購入者")) throw new Error("Roblox購入者ロール名の候補が不正");
  if(!buyerRoleNameCandidates("ポケモンGO 0.441.0").includes("pokemogo-購入者専用購入者")) throw new Error("ポケモンGO購入者ロール名の候補が不正");
  if(!buyerRoleNameCandidates("Messenger Plus").includes("messenger-plus-購入者専用購入者")||!buyerRoleNameCandidates("ReGram").includes("regram-購入者専用購入者")||!buyerRoleNameCandidates("Spotify").includes("spotify-購入者専用購入者")||!buyerRoleNameCandidates("Discord Phoenix").includes("discordphoenix-購入者専用購入者")) throw new Error("購入者ロール名の候補が不正");
  if(!buyerRoleNameCandidates("PSVitaエミュレータ").includes("psvitaエミュレータ購入者")||!buyerRoleNameCandidates("3DSエミュレータ").includes("3dsエミュレータ購入者")) throw new Error("PSVita/3DS購入者ロール名の候補が不正");
  if(!memberHasBuyerRole(["role-1"],[{id:"role-1",name:"roblox-購入者専用購入者"}],buyerRoleNameCandidates("Roblox"),[])||memberHasBuyerRole(["role-2"],[{id:"role-1",name:"roblox-購入者専用購入者"}],buyerRoleNameCandidates("Roblox"),[])) throw new Error("購入者ロール付与済み判定が不正");
  const buyerChTest=[
    {id:"cat",type:4,name:"購入者専用",permission_overwrites:[{id:"role-1",type:0,allow:"1024",deny:"0"}]},
    {id:"other",type:0,name:"雑談",parent_id:"cat2",position:0,permission_overwrites:[{id:"role-1",type:0,allow:"1024",deny:"0"}]},
    {id:"buyer",type:0,name:"〔🎵〕┊spotify-購入者専用",parent_id:"cat",position:1,permission_overwrites:[{id:"role-1",type:0,allow:"1024",deny:"2048"},{id:"role-2",type:0,allow:"1024",deny:"0"}]},
    {id:"deny",type:0,name:"x-購入者専用",parent_id:"cat",position:2,permission_overwrites:[{id:"role-3",type:0,allow:"0",deny:"1024"}]},
  ];
  if(!findBuyerChannelForRole(buyerChTest,"role-1","cat")||findBuyerChannelForRole(buyerChTest,"role-1","cat").id!=="buyer") throw new Error("購入者専用チャンネル特定（カテゴリ優先）が不正");
  if(!findBuyerChannelForRole(buyerChTest,"role-2",null)||findBuyerChannelForRole(buyerChTest,"role-2",null).id!=="buyer") throw new Error("購入者専用チャンネル特定（名前）が不正");
  if(findBuyerChannelForRole(buyerChTest,"role-3","cat")!==null||findBuyerChannelForRole(buyerChTest,"role-9","cat")!==null) throw new Error("購入者専用チャンネル特定（対象なし）が不正");
  if(!isShopGuild(MAIN_GUILD_ID)||isShopGuild("123")) throw new Error("guild許可リストが不正");
  if(smmPriceFor(100,1000)!==400||smmPriceFor(0,100)!==300||smmPriceFor(250,2000)!==800||smmCategoryOf("Instagram Followers")!=="Instagram") throw new Error("SNS拡散の価格計算が不正");
  const smmCouponTest=smmTotal({payType:"money",qty:1000,couponCode:"DEV-TEST"},{costRate:100});
  const smmCouponLiteTest=smmTotal({payType:"lite",qty:1000,couponCode:"DEV-TEST"},{costRate:100});
  if(smmCouponTest.coupon!==null||smmCouponTest.discount!==0||smmCouponTest.total!==400||smmCouponLiteTest.total!==480) throw new Error("SNS拡散でクーポンが使えてしまう");
  if(JSON.stringify(smmOrderModalComponents({min:100,max:100000})).includes("coupon")) throw new Error("SNS拡散モーダルにクーポン欄が残っている");
  if(!COMMANDS.some(c=>c.name==="verify-panel"&&c.default_member_permissions==="8")||!COMMANDS.some(c=>c.name==="ticket-panel"&&c.default_member_permissions==="8")) throw new Error("認証・チケットパネルコマンドがない");
  if(Object.keys(VERIFY_TICKET_TARGETS).length!==2||Object.values(VERIFY_TICKET_TARGETS).some(t=>!t.verifyChannelId||!t.inquiryChannelId||!t.aiChannelId)) throw new Error("認証・チケット設置先が不正");
  if(panelBodyCustomIds(verifyPanelBody())[0]!=="verify") throw new Error("認証パネルのボタンが不正");
  // 認証案内と認証手順・ボタンは1枚のパネル。案内文は元の投稿そのまま、手順側も装飾あり。
  const verifyMergedBodyTest=verifyPanelBody();
  if(verifyMergedBodyTest.flags!==COMPONENTS_V2_FLAG||"content" in verifyMergedBodyTest||"embeds" in verifyMergedBodyTest) throw new Error("認証1枚パネルがV2形式になっていない");
  if(!Array.isArray(verifyMergedBodyTest.components)||verifyMergedBodyTest.components.length!==1||verifyMergedBodyTest.components[0].type!==17||verifyMergedBodyTest.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("認証1枚パネルに枠がない");
  if(verifyMergedBodyTest.components[0].components.map(c=>c.type).join(",")!=="10,14,10,14,1") throw new Error("認証1枚パネルの構造（案内・区切り線・手順・区切り線・ボタン）が不正");
  if(panelBodyText(verifyMergedBodyTest)!==VERIFY_GUIDE_TEXT+"\n"+VERIFY_PANEL_TEXT) throw new Error("認証1枚パネルの文面が案内＋手順になっていない");
  if(!VERIFY_GUIDE_TEXT.startsWith("# 🔐 認証について\n\n> **認証を完了すると")||!VERIFY_GUIDE_TEXT.includes("## 🛠 完全サポートについて")||!VERIFY_GUIDE_TEXT.includes("## 🎁 配布について")||!VERIFY_GUIDE_TEXT.endsWith("今後このサーバーに入れなくなります。**")) throw new Error("認証案内文の装飾・内容が変わっている");
  if(!VERIFY_PANEL_TEXT.startsWith("## ✅ 認証パネル\n\n> **下のボタンを押すと")||!VERIFY_PANEL_TEXT.includes("**手順**\n1. 利用規約をご確認ください\n2. **「認証する」**を押してください")||!VERIFY_PANEL_TEXT.endsWith("もう一度お試しください。")) throw new Error("認証手順文の装飾・内容が変わっている");
  if(panelBodyCustomIds(verifyMergedBodyTest).join(",")!=="verify") throw new Error("認証1枚パネルのボタンが枠の中に1つだけになっていない");
  // 利用規約は元の投稿の内容・装飾そのままで、ボタンなしの枠入りパネル。
  const termsBodyTest=termsPanelBody();
  if(termsBodyTest.flags!==COMPONENTS_V2_FLAG||"content" in termsBodyTest||"embeds" in termsBodyTest) throw new Error("利用規約パネルがV2形式になっていない");
  if(!Array.isArray(termsBodyTest.components)||termsBodyTest.components.length!==1||termsBodyTest.components[0].type!==17||termsBodyTest.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("利用規約パネルに枠がない");
  if(termsBodyTest.components[0].components.map(c=>c.type).join(",")!=="10") throw new Error("利用規約パネルの構造が不正");
  if(panelBodyText(termsBodyTest)!==TERMS_TEXT) throw new Error("利用規約パネルの文面が元の投稿と一致していない");
  if(!TERMS_TEXT.startsWith("# 📜 利用規約\n\n> 本サーバーをご利用いただいた時点で、**本規約に同意したもの**とみなします。")||!TERMS_TEXT.includes("## 🚫 禁止事項\n- **詐＃行為**")||!TERMS_TEXT.includes("## 🛒 取引について")||!TERMS_TEXT.endsWith("### ✅ 同意できる方は、認証チャンネルで認証を完了してください")) throw new Error("利用規約の装飾・内容が変わっている");
  if(panelBodyCustomIds(termsBodyTest).length!==0) throw new Error("利用規約パネルにボタンが付いている");
  const aiBodyTest=aiQuestionPanelBody();
  if(aiBodyTest.flags!==COMPONENTS_V2_FLAG||aiBodyTest.components[0].type!==17||panelBodyText(aiBodyTest)!==AI_QUESTION_TEXT||panelBodyCustomIds(aiBodyTest).length!==0) throw new Error("AI商品質問パネルの枠・文面が不正");
  if(!AI_QUESTION_TEXT.startsWith("## 〔🤖〕┊AI商品質問\n\n> 商品についての質問は、こちらで受け付けています。\n> こちらでは、**鯖主のAI**がお答えいたします。")||!AI_QUESTION_TEXT.includes("### 質問できる内容\n- 商品の説明や機能について\n- 価格について")||AI_QUESTION_TEXT.includes("導入方法")||!AI_QUESTION_TEXT.includes("- 質問は**1日に1人5回まで**です")) throw new Error("AI商品質問パネル文の装飾・内容が変わっている");
  if(Object.keys(TERMS_TARGETS).length!==2||Object.values(TERMS_TARGETS).some(t=>!t.termsChannelId)) throw new Error("利用規約の設置先が不正");
  // 商品チャンネルの商品説明は、元の投稿そのままでボタンなしの枠入りパネル。
  const productDescSample="# ⭐ 商品\n\n> **説明**です。\n\n### 💰 価格：300円";
  const productDescBodyTest=productDescPanelBody(productDescSample);
  if(productDescBodyTest.flags!==COMPONENTS_V2_FLAG||"content" in productDescBodyTest||"embeds" in productDescBodyTest) throw new Error("商品説明パネルがV2形式になっていない");
  if(!Array.isArray(productDescBodyTest.components)||productDescBodyTest.components.length!==1||productDescBodyTest.components[0].type!==17||productDescBodyTest.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("商品説明パネルに枠がない");
  if(panelBodyText(productDescBodyTest)!==productDescSample||panelBodyCustomIds(productDescBodyTest).length!==0) throw new Error("商品説明パネルの文面・ボタンが不正");
  const productDescLong=Array.from({length:200},(_,i)=>"説明行"+i+" "+"あ".repeat(30)).join("\n");
  if(panelBodyText(productDescPanelBody(productDescLong))!==productDescLong) throw new Error("長い商品説明パネルの文面が一致していない");
  if(!isProductDescMessage({author:{bot:true},content:productDescSample+"あ".repeat(60),attachments:[],components:[]})) throw new Error("商品説明投稿の判定が不正");
  if(isProductDescMessage({author:{bot:true},content:"https://example.com/"+ "a".repeat(80),attachments:[],components:[]})) throw new Error("URLだけの投稿を商品説明と誤判定");
  if(isProductDescMessage({author:{bot:true},content:"## 機能一覧",attachments:[{id:"1"}],components:[]})) throw new Error("添付付き投稿を商品説明と誤判定");
  if(isProductDescMessage({author:{bot:false},content:"あ".repeat(100),attachments:[],components:[]})) throw new Error("客の投稿を商品説明と誤判定");
  if(PRODUCT_DESC_CATEGORY_BARE_NAMES.size!==8||!PRODUCT_DESC_CATEGORY_BARE_NAMES.has("サービス")||!PRODUCT_DESC_CATEGORY_BARE_NAMES.has("Discord系※ipaではありません")) throw new Error("商品説明カテゴリ一覧が不正");
  if(panelBodyCustomIds(supportTicketPanelBody())[0]!=="support-ticket-open") throw new Error("チケットパネルのボタンが不正");
  // 購入お問い合わせは案内文とチケット作成パネル・ボタンが1枚のパネル。
  // 案内文は元の投稿そのまま（AI質問チャンネルだけ店ごと）、パネル側も装飾あり。
  for(const [gid,target] of Object.entries(VERIFY_TICKET_TARGETS)){
    const inquiryBodyTest=supportTicketPanelBody(gid);
    if(inquiryBodyTest.flags!==COMPONENTS_V2_FLAG||"content" in inquiryBodyTest||"embeds" in inquiryBodyTest) throw new Error("購入お問い合わせ1枚パネルがV2形式になっていない");
    if(!Array.isArray(inquiryBodyTest.components)||inquiryBodyTest.components.length!==1||inquiryBodyTest.components[0].type!==17||inquiryBodyTest.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("購入お問い合わせ1枚パネルに枠がない");
    if(inquiryBodyTest.components[0].components.map(c=>c.type).join(",")!=="10,14,10,14,1") throw new Error("購入お問い合わせ1枚パネルの構造（案内・区切り線・パネル・区切り線・ボタン）が不正");
    if(panelBodyText(inquiryBodyTest)!==inquiryGuideText(target.aiChannelId)+"\n"+SUPPORT_TICKET_PANEL_TEXT) throw new Error("購入お問い合わせ1枚パネルの文面が案内＋パネルになっていない");
    if(panelBodyCustomIds(inquiryBodyTest).join(",")!=="support-ticket-open") throw new Error("購入お問い合わせ1枚パネルのボタンが枠の中に1つだけになっていない");
  }
  if(!inquiryGuideText("1587473169239773286").startsWith("## ❓ 購入・お問い合わせ\n> わからないことがあれば、**チケットを作成**")||!inquiryGuideText("1587473169239773286").includes("# 自販機の方がスムーズです")||!inquiryGuideText("1587473169239773286").includes("<#1587473169239773286>")||!inquiryGuideText("1587473181378355370").endsWith("鯖主のAIがお答えいたします。")) throw new Error("購入お問い合わせ案内文の装飾・内容が変わっている");
  if(!SUPPORT_TICKET_PANEL_TEXT.startsWith("## 🎫 チケット作成パネル\n\n> **購入・お問い合わせ用のチケットを作成します。**")||!SUPPORT_TICKET_PANEL_TEXT.includes("**ご注意**\n- **1人1件まで**作成できます\n- **3日間返信がない場合**は自動で閉じます")||!SUPPORT_TICKET_PANEL_TEXT.endsWith("こちらからお気軽にどうぞ。")) throw new Error("チケット作成パネル文の装飾・内容が変わっている");
  // 実績報告も案内文と実績報告パネル・ボタンが1枚のパネル。
  const jissekiBodyTest=jissekiPanelBody();
  if(jissekiBodyTest.flags!==COMPONENTS_V2_FLAG||"content" in jissekiBodyTest||"embeds" in jissekiBodyTest) throw new Error("実績報告1枚パネルがV2形式になっていない");
  if(!Array.isArray(jissekiBodyTest.components)||jissekiBodyTest.components.length!==1||jissekiBodyTest.components[0].type!==17||jissekiBodyTest.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("実績報告1枚パネルに枠がない");
  if(jissekiBodyTest.components[0].components.map(c=>c.type).join(",")!=="10,14,10,14,1") throw new Error("実績報告1枚パネルの構造（案内・区切り線・パネル・区切り線・ボタン）が不正");
  if(panelBodyText(jissekiBodyTest)!==JISSEKI_GUIDE_TEXT+"\n"+JISSEKI_PANEL_TEXT) throw new Error("実績報告1枚パネルの文面が案内＋パネルになっていない");
  if(!JISSEKI_GUIDE_TEXT.startsWith("## 📝 実績報告のお願い\n> 取引が完了しましたら、**実績報告チャンネルへのご記入**")||!JISSEKI_GUIDE_TEXT.endsWith("よろしくお願いいたします。")) throw new Error("実績報告案内文の装飾・内容が変わっている");
  if(!JISSEKI_PANEL_TEXT.startsWith("## ✍️ 実績報告フォーム\n\n> **購入した商品の実績を報告してください。**")||!JISSEKI_PANEL_TEXT.includes("**入力内容**\n- 商品名\n- 個数\n- 感想\n- 評価（1〜5）")||!JISSEKI_PANEL_TEXT.includes("- 報告は**10分に1回まで**です")) throw new Error("実績報告パネル文の装飾・内容が変わっている");
  if(panelBodyCustomIds(jissekiBodyTest).join(",")!=="jisseki-open") throw new Error("実績報告1枚パネルのボタンが枠の中に1つだけになっていない");
  if(Object.keys(JISSEKI_TARGETS).length!==2||Object.values(JISSEKI_TARGETS).some(t=>!t.jissekiChannelId)) throw new Error("実績報告の設置先が不正");
  if(ticketReplyButton().custom_id!=="ticket-reply"||ticketReplyButton().label!=="返信（運営のみ）") throw new Error("返信ボタンが不正");
  const templateBtns=ticketTemplateButtons();
  if(templateBtns.length!==2||templateBtns.map(b=>b.custom_id).join(",")!=="ticket-template:delivery,ticket-template:night") throw new Error("定型文ボタンが不正");
  if(templateBtns.some(b=>REMOVED_TEMPLATE_BUTTON_IDS.has(b.custom_id))) throw new Error("削除済み定型文ボタンが残っている");
  if(templateBtns.some(b=>b.label==="入金確認（運営のみ）"||!b.label.startsWith("定型文・"))) throw new Error("定型文ボタンが入金確定ボタンと見分けられない");
  const templateOrder={id:99,productName:"Spotify改造版×1",price:300};
  const templatePayment=ticketTemplateText("payment",templateOrder,500);
  const templateDelivery=ticketTemplateText("delivery",templateOrder,500,"1543966492549320707");
  const templateNight=ticketTemplateText("night",templateOrder,500);
  if(!templatePayment.includes("注文番号99")||!templatePayment.includes("合計300円")||!templatePayment.includes("Spotify改造版")||!templatePayment.includes("入金を確認いたしました")) throw new Error("入金確認文の変数差し込みが不正");
  const confirmMsg=paymentConfirmMessage({...templateOrder,userId:"111",guildId:"1543966492549320707"});
  if(!confirmMsg.startsWith("<@111> ")||!confirmMsg.includes("入金を確認いたしました")||confirmMsg.includes("## 商品のお渡し")) throw new Error("緑の入金確認ボタンの文が不正");
  // 入金確認後は入金確認文と質問・サポート案内だけ。商品ごとのお渡し文は出さない（2027-01-02）。
  const confirmMessages=paymentConfirmMessages({...templateOrder,userId:"111",guildId:"1543966492549320707"});
  if(confirmMessages.length!==2||confirmMessages[0]!==confirmMsg||!confirmMessages[1].startsWith("# ❓ 質問・サポートについて")) throw new Error("入金確認後の投稿が入金確認文＋質問・サポート案内だけになっていない");
  if(confirmMessages.some(t=>t.includes("ご購入ありがとうございます！")||t.includes("### "))) throw new Error("入金確認後に商品ごとのお渡し文が残っている");
  // 注文チケット・入金確認後は、内容・装飾そのままで枠入りパネル。ボタンは枠の中。
  const orderPanelSample="<@111> <@222> ご注文ありがとうございます。\n\n- **アプリ複製（1種類）** ×1：100円（単価100円）\n\n**合計**：600円（PayPayマネー）\n**注文番号**：109\n\n運営が入金を確認でき次第、商品をお渡しします。少しお待ちください。";
  const orderPanelTest=ticketPanelBody(orderPanelSample,orderTicketPanelComponents({id:109}),{users:["111","222"],parse:[]});
  if(orderPanelTest.flags!==COMPONENTS_V2_FLAG||"content" in orderPanelTest||"embeds" in orderPanelTest) throw new Error("注文チケットパネルがV2形式になっていない");
  if(orderPanelTest.components.length!==1||orderPanelTest.components[0].type!==17||orderPanelTest.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("注文チケットパネルに枠がない");
  if(panelBodyText(orderPanelTest)!==orderPanelSample) throw new Error("注文チケットパネルの文面が元の文と一致していない");
  if(JSON.stringify(orderPanelTest.allowed_mentions)!==JSON.stringify({users:["111","222"],parse:[]})) throw new Error("注文チケットパネルのメンションが不正");
  if(panelBodyCustomIds(orderPanelTest).join(",")!=="vending-cancel:109,vending-open") throw new Error("注文チケットパネルのボタンがキャンセルと追加注文だけになっていない");
  if(orderPanelTest.components[0].components.map(c=>c.type).join(",")!=="10,14,1") throw new Error("注文チケットパネルの構造（本文・区切り線・ボタン行）が不正");
  const confirmPanelTest=ticketPanelBody(confirmMsg,[],{users:["111"],parse:[]});
  if(panelBodyText(confirmPanelTest)!==confirmMsg||confirmPanelTest.flags!==COMPONENTS_V2_FLAG) throw new Error("入金確認後パネルの文面が元の文と一致していない");
  const ticketLong=Array.from({length:200},(_,i)=>"行"+i+" "+"あ".repeat(30)).join("\n");
  if(panelBodyText(ticketPanelBody(ticketLong))!==ticketLong) throw new Error("長いチケット文パネルの文面が一致していない");
  if(messageText({content:"",components:orderPanelTest.components})!==orderPanelSample||messageText({content:"通常文"})!=="通常文") throw new Error("投稿本文の取り出し（パネル／通常）が不正");
  if(panelActionRows({components:orderPanelTest.components}).length!==1) throw new Error("枠の中のボタン行の取り出しが不正");
  // 注文・チケット開設時側の入金確認文はお渡し案内まで残す（/panel分だけ短くする）。
  if(!ticketTemplateText("payment",null,null).includes("商品のお渡しまで少しお待ちください")) throw new Error("従来の入金確認文からお渡し案内が消えている");
  if(!templateDelivery.includes("注文番号99")||!templateDelivery.includes("お渡しが完了いたしました")||!templateDelivery.includes("実績チャンネル（<#1581256624901853256>）")||!templateDelivery.includes("実績の記入は必須です")||!templateDelivery.includes("必ず書いてください")||!templateDelivery.includes("サポートを終了させていただくことがあり、BANの対象となります")) throw new Error("定型文・受け渡しの変数差し込みが不正");
  if(!ticketTemplateText("delivery",templateOrder,500,"1582929983246967015").includes("<#1582970839094272131>")) throw new Error("定型文・受け渡しの2号店実績チャンネルが不正");
  if(ticketTemplateText("intro-support",null,500)!==null) throw new Error("削除済み定型文・導入サポート案内が残っている");
  if(!templateNight.includes("注文番号99")||!templateNight.includes("対応は明日以降")) throw new Error("定型文・夜対応の断りが不正");
  if(ticketTemplateText("unknown",templateOrder,500)!==null) throw new Error("定型文の不明種別が不正");
  if([templatePayment,templateDelivery,templateNight,ticketTemplateText("payment",null,null)].some(t=>!t||t.includes("だよ"))) throw new Error("定型文に客向けでない表現が含まれている");
  const templatePanel=ticketPanelComponents([{type:2,style:4,label:"チケットを閉じる",custom_id:"support-ticket-close"},ticketReplyButton()]);
  if(templatePanel.length>5||templatePanel.some(r=>r.components.length>5)) throw new Error("チケットパネルの行・ボタン数が上限を超えている");
  if(templatePanel[1].components.map(b=>b.custom_id).join(",")!==[...templateBtns.map(b=>b.custom_id),"panel-paypay-link-post"].join(",")) throw new Error("チケットパネルに定型文＋リンクの行がない");
  if(templatePanel.flatMap(r=>r.components).filter(b=>b.custom_id==="panel-paypay-link-post").length!==1) throw new Error("チケットパネルのリンクボタンが不正");
  if(templatePanel.length!==3||templatePanel[2].components.map(b=>b.label).join(",")!=="新導入,SideStore修正版ガイド,Feather導入ガイド") throw new Error("チケットパネルのガイド行が不正");
  if(templatePanel.flatMap(r=>r.components).some(b=>REMOVED_GUIDE_BUTTON_IDS.has(b.custom_id))) throw new Error("チケットパネルに削除済みボタンが残っている");
  const replyTestMsgs=[{author:{id:"111"},content:"Spotifyの価格はいくらですか"}];
  if(!ticketReplyText(replyTestMsgs,"111",null,[{name:"Spotify",price:300,description:"説明文"}]).includes("300円")) throw new Error("返信文の価格回答が不正");
  const replyIntro=ticketReplyText([{author:{id:"111"},content:"導入の手順を教えてください"}],"111",null,[]);
  if(!replyIntro.includes("導入サポート")||replyIntro.includes("手順1")) throw new Error("返信文の導入案内が不正");
  if(!ticketReplyText([],"111",null,[]).includes("購入希望")) throw new Error("返信文の初期案内が不正");
  const replyFeather=ticketReplyText([{author:{id:"999"},content:"ガイド"},{author:{id:"111"},content:"feの署名はUDIDの後にも、fe自身で署名するんですか？"},{author:{id:"111"},content:"ipaとりこんで"}],"111",null,[]);
  if(!replyFeather.includes("Feather")||!replyFeather.includes("署名")||!replyFeather.includes("導入サポート")||replyFeather.includes("少々お待ちください。追加で")) throw new Error("返信文のFeather相談が定型文になっている");
  if(!ticketReplyText([{author:{id:"111"},content:"スポティファイはいくらですか"}],"111",null,[{name:"Spotify改造版",price:300,description:"説明文"}]).includes("300円")) throw new Error("返信文の別名価格回答が不正");
  const pendingTest=ticketPendingMessages([{author:{id:"999"},content:"案内"},{author:{id:"111"},content:"質問1"},{author:{id:"111"},content:"質問2",attachments:[{id:"1"}]}],"111");
  if(pendingTest.length!==2||pendingTest[0].content!=="質問1") throw new Error("未返信メッセージ抽出が不正");
  const notifyTest=ticketReplyNotifyText({channelId:"123",guildId:"456",customerId:"111",orderId:"7"},pendingTest);
  if(!notifyTest.includes("ticketId=123")||!notifyTest.includes("channelId=123")||!notifyTest.includes("質問2")||!notifyTest.includes("ticket-reply-send")) throw new Error("返信依頼通知文が不正");
  // MUSE_NOTIFY_TOPIC未設定時はntfy通知を無効として扱い、healthエラーへ記録しない。
  // 設定すれば有効になる経路は残す（前後空白は除去）。
  const savedNotifyTopic=process.env.MUSE_NOTIFY_TOPIC;
  delete process.env.MUSE_NOTIFY_TOPIC;
  let notifyErrorCount=0, notifyLogCount=0;
  const origConsoleError=console.error, origConsoleLog=console.log;
  console.error=()=>{notifyErrorCount++;}; console.log=()=>{notifyLogCount++;};
  notifyTicketOwner("self-test"); notifyTicketOwner("self-test");
  console.error=origConsoleError; console.log=origConsoleLog;
  if(museNotifyTopic()!==""||notifyErrorCount!==0||notifyLogCount!==1) throw new Error("MUSE_NOTIFY_TOPIC未設定時の通知無効化が不正");
  process.env.MUSE_NOTIFY_TOPIC="  topic-test  ";
  if(museNotifyTopic()!=="topic-test") throw new Error("MUSE_NOTIFY_TOPICの読み取りが不正");
  if(savedNotifyTopic===undefined) delete process.env.MUSE_NOTIFY_TOPIC; else process.env.MUSE_NOTIFY_TOPIC=savedNotifyTopic;
  const reqContentTest=ticketReplyRequestContent({channelId:"123",guildId:"456",customerId:"111",orderId:"7",requestedAt:1},pendingTest);
  const reqPayloadTest=JSON.parse(reqContentTest.slice("TICKET_REPLY_V1 ".length));
  if(!reqContentTest.startsWith("TICKET_REPLY_V1 ")||reqPayloadTest.channelId!=="123"||reqPayloadTest.guildId!=="456"||reqPayloadTest.customerId!=="111"||reqPayloadTest.pending.length!==2||reqPayloadTest.pending[1].attachments!==1||reqContentTest.length>2000) throw new Error("返信依頼の制御チャンネル投稿が不正");
  if(!ticketReplyText([{author:{id:"111"},content:"PayPayで支払いました"}],"111",{id:7,price:300,status:"waiting"},[]).includes("PayPayのID")) throw new Error("返信文の支払い確認が不正");
  if(!ticketReplyText([{author:{id:"111"},content:"できました、ありがとうございます"}],"111",null,[]).includes("よかった")) throw new Error("返信文の解決お礼が不正");
  const replyUnknown=ticketReplyText([{author:{id:"111"},content:"これってどうなりますか"}],"111",null,[]);
  if(!replyUnknown.includes("これってどうなりますか")||replyUnknown.includes("内容を確認いたしました")) throw new Error("返信文の不明時が定型文になっている");
  const replyShot=ticketReplyText([{author:{id:"111"},content:"Featherが開かないです",attachments:[{id:"1"}]}],"111",null,[]);
  if(!replyShot.includes("送っていただいた画面")||replyShot.includes("スクリーンショットを送ってください")) throw new Error("返信文のスクショ済み判定が不正");
  if(supportTicketIdleExpired({lastCustomerAt:1000},1000+SUPPORT_TICKET_IDLE_MS)!==true||supportTicketIdleExpired({lastCustomerAt:1000},1000+SUPPORT_TICKET_IDLE_MS-1)!==false) throw new Error("チケット3日判定が不正");
  // 常設パネルはComponents V2 Container形式。ボタンは枠の中、content/embedsなし。
  // 本文は装飾なしが原則で、案内文と統合した1枚パネル（認証・購入お問い合わせ・実績報告）とSNS拡散商品説明だけ装飾を残す。
  const v2Panels=[["認証",verifyPanelBody(),"verify"],["チケット作成",supportTicketPanelBody(),"support-ticket-open"],["運営",adminPanelBody(),"admin-support-status:available"],["クーポン・抽選",couponPanelBody(),"coupon-lottery-create"],["実績報告",jissekiPanelBody(),"jisseki-open"],["SNS拡散説明",smmDescriptionBody([]),null]];
  for(const [panelName,panelBody,firstId] of v2Panels){
    if(panelBody.flags!==COMPONENTS_V2_FLAG||"content" in panelBody||"embeds" in panelBody) throw new Error(panelName+"パネルがV2形式になっていない");
    if(!Array.isArray(panelBody.components)||panelBody.components.length!==1||panelBody.components[0].type!==17) throw new Error(panelName+"パネルにContainerがない");
    if(panelBody.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error(panelName+"パネルの枠色が自販機パネルと不一致");
    const innerTypes=panelBody.components[0].components.map(c=>c.type);
    if(innerTypes[0]!==10) throw new Error(panelName+"パネルの本文が枠の中にない");
    if(firstId&&panelBodyCustomIds(panelBody)[0]!==firstId) throw new Error(panelName+"パネルのボタンcustom_idが変わっている");
    const panelText=panelBodyText(panelBody);
    if(!panelText||(!["認証","チケット作成","実績報告","SNS拡散説明","運営","クーポン・抽選"].includes(panelName)&&(panelText.includes("**")||panelText.includes("-#")||/(^|\n)#/.test(panelText)||/(^|\n)>/.test(panelText)))) throw new Error(panelName+"パネル本文に装飾記号が残っている");
    if(panelText.length>4000) throw new Error(panelName+"パネル本文が4000字を超えている");
  }
  if(!panelBodyText(smmDescriptionBody([])).includes("準備中")||panelBodyText(smmDescriptionBody([])).includes("手数料込み")) throw new Error("SNS拡散説明に手数料込み表記がある");
  if(panelBodyText(smmDescriptionBody([])).indexOf("価格")<panelBodyText(smmDescriptionBody([])).indexOf("ご注意")) throw new Error("SNS拡散説明の価格が下にない");
  // 旧形式・V2形式どちらのパネル投稿も判定できる（古いパネル削除・自動更新の対象判定）
  const v2Msg={id:"v2",content:"",author:{bot:true},flags:COMPONENTS_V2_FLAG,components:verifyPanelBody().components};
  if(!isPanelMessage(v2Msg,PANEL_SPECS.verify)) throw new Error("V2認証パネル判定が不正");
  if(panelMessageCustomIds(v2Msg).join(",")!=="verify") throw new Error("V2パネルのcustom_id取得が不正");
  if(JSON.stringify([verifyPanelBody(),supportTicketPanelBody()]).includes("公式bot")) throw new Error("パネルに公式bot表記が残っている");
  if(!containsBannedWord("これは詐欺です")||containsBannedWord("詐＃・迷惑報告")||containsBannedWord("普通の文")) throw new Error("禁止ワード判定が不正");
  if(!isAchievementChannelId("1543966492549320707","1581248595582124046")||!isAchievementChannelId("1543966492549320707","1581256624901853256")||!isAchievementChannelId("1582929983246967015","1582970847658909876")||!isAchievementChannelId("1582929983246967015","1582970839094272131")) throw new Error("実績チャンネルID判定が不正");
  if(isAchievementChannelId("1543966492549320707","1582970847658909876")||isAchievementChannelId("1543966492549320707","〔🏆〕┊実績数-115")||isAchievementChannelId("9999999999999999999","1581248595582124046")) throw new Error("実績チャンネルID判定が名前・他店に反応している");
  if(!isModLogChannelId("1543966492549320707","1587526586461065313")||!isModLogChannelId("1582929983246967015","1587526597160865893")||isModLogChannelId("1543966492549320707","1587526597160865893")) throw new Error("モデレーションログID判定が不正");
  const seedTest=parseInviteLeaderboard("`1. ` <@737120908858359848> • **46** invites. (**78** regular, **30** left, **2** fake, **0** bonus)");
  if(!seedTest["737120908858359848"]||inviteNetCount(seedTest["737120908858359848"])!==46) throw new Error("招待ランキング引き継ぎ解析が不正");
  const rankingText=inviteRankingText([{userId:"111",net:3,c:{regular:5,left:1,fake:1,bonus:0}}]);
  if(!rankingText.startsWith("## 👥 "+INVITE_RANKING_MARKER)||!rankingText.includes("> 自分の招待リンクから参加した人数のランキングです。")||!rankingText.includes("1. <@111> — **3件**\n-# regular 5 / left 1 / fake 1 / bonus 0")||!rankingText.includes("`/invites`")) throw new Error("招待数ランキングの文字装飾が不正");
  const inviteSeq=(joinArgs,rec,leaveBot)=>{
    const c={regular:0,left:0,fake:0,bonus:0};
    applyInviteCountDelta(c,inviteJoinCountDelta(...joinArgs));
    applyInviteCountDelta(c,inviteLeaveCountDelta(rec,joinArgs[1],leaveBot));
    return c;
  };
  const selfInviteSeq=inviteSeq(["111","111",false,false],{inviterId:"111",fake:false,counted:false,leftAt:null},false);
  if(inviteNetCount(selfInviteSeq)!==0||selfInviteSeq.left!==0) throw new Error("自己招待の退室で招待数が減っている");
  const legacySelfInviteSeq=inviteSeq(["111","111",false,false],{inviterId:"111",fake:false,leftAt:null},false);
  if(inviteNetCount(legacySelfInviteSeq)!==0||legacySelfInviteSeq.left!==0) throw new Error("旧記録の自己招待の退室で招待数が減っている");
  const fakeInviteSeq=inviteSeq(["222","111",false,true],{inviterId:"222",fake:true,counted:true,leftAt:null},false);
  if(fakeInviteSeq.regular!==1||fakeInviteSeq.fake!==1||fakeInviteSeq.left!==0||inviteNetCount(fakeInviteSeq)!==0) throw new Error("fake招待の退室で招待数が減っている");
  const botInviteSeq=inviteSeq(["222","111",true,false],{inviterId:"222",fake:false,bot:true,counted:false,leftAt:null},true);
  if(botInviteSeq.regular!==0||botInviteSeq.left!==0||inviteNetCount(botInviteSeq)!==0) throw new Error("bot入室が招待数に入っている");
  const legacyBotCounts={regular:1,left:0,fake:1,bonus:0};
  applyInviteCountDelta(legacyBotCounts,inviteLeaveCountDelta({inviterId:"222",fake:true,leftAt:null},"111",true));
  if(legacyBotCounts.regular!==0||legacyBotCounts.fake!==0||legacyBotCounts.left!==0||inviteNetCount(legacyBotCounts)!==0) throw new Error("旧記録のbot招待が退室時に戻っていない");
  const normalInviteSeq=inviteSeq(["222","111",false,false],{inviterId:"222",fake:false,counted:true,leftAt:null},false);
  if(normalInviteSeq.regular!==1||normalInviteSeq.left!==1||inviteNetCount(normalInviteSeq)!==0) throw new Error("通常招待の入退室集計が不正");
  if(!COMMANDS.some(c=>c.name==="invites")||!COMMANDS.some(c=>c.name==="invite-ranking"&&c.default_member_permissions==="8")) throw new Error("招待コマンドがない");
  if(SERVER_STATS_GUILD_IDS.join(",")!=="1543966492549320707,1582929983246967015") throw new Error("Server Stats対象鯖が不正");
  if(SERVER_STATS_DEFS.map(d=>d.label).join(",")!=="Member Count,Bot Count,Channel Count,Role Count,User Count") throw new Error("Server Stats項目が不正");
  if(serverStatsChannelName("member",756)!=="Member Count: 756"||serverStatsChannelName("user",0)!=="User Count: 0"||serverStatsChannelName("unknown",1)!==null) throw new Error("Server Statsチャンネル名が不正");
  const statsTest=serverStatsCounts({approximateMemberCount:756,channelCount:79,roleCount:36,members:[{user:{bot:true}},{user:{bot:false}},{user:{bot:false}}]});
  if(statsTest.member!==756||statsTest.bot!==1||statsTest.channel!==79||statsTest.role!==36||statsTest.user!==2) throw new Error("Server Stats集計が不正");
  if(serverStatsCounts({members:[{user:{bot:true}}]}).member!==1) throw new Error("Server Stats概数なし集計が不正");
  if(SERVER_STATS_UPDATE_MS<10*60*1000) throw new Error("Server Stats更新間隔が短すぎる");
  const statsOw=serverStatsOverwrites("111","222","333");
  const statsEveryone=statsOw.find(o=>o.id==="111"), statsVerified=statsOw.find(o=>o.id==="222"), statsBot=statsOw.find(o=>o.id==="333");
  if(!statsEveryone||statsEveryone.allow!=="0"||statsEveryone.deny!=="1049600") throw new Error("Server Stats鍵表示（@everyone閲覧・接続拒否）が不正");
  if(!statsVerified||statsVerified.allow!=="1024"||statsVerified.deny!=="1048576") throw new Error("Server Stats鍵表示（認証済み閲覧許可・接続拒否）が不正");
  if(!statsBot||statsBot.type!==1) throw new Error("Server Stats bot上書きがない");
  if(!serverStatsOverwritesMatch(statsOw,statsOw)||serverStatsOverwritesMatch([{id:"111",type:0,allow:"1024",deny:"1048576"}],statsOw)) throw new Error("Server Stats上書き比較が不正");
  const statsOwFallback=serverStatsOverwrites("111",null,"333");
  if(statsOwFallback.find(o=>o.id==="111").allow!=="1024") throw new Error("Server Stats認証済み無し時の閲覧許可が不正");
  if("rankingChannelId" in MAIN_GUILD_DEFAULTS||COMMANDS.some(c=>(c.options||[]).some(o=>o.name==="ranking_channel_id"))) throw new Error("購入金額ランキング設定が残っている");
  if(Object.keys(MOD_TARGETS).length!==2||Object.values(MOD_TARGETS).some(t=>!t.inviteChannelId||!t.joinChannelId||!t.leaveChannelId||!t.opsCategoryId)) throw new Error("モデレーション設置先が不正");
  if(formatDurationJa(90061000)!=="1日 1時間 1分"||formatDurationJa(60000)!=="1分") throw new Error("在籍期間表示が不正");
  if(couponDiscountAmount(1000,{type:"yen",value:300})!==300||couponDiscountAmount(200,{type:"yen",value:300})!==200||couponDiscountAmount(1000,{type:"percent",value:10})!==100||couponDiscountAmount(0,{type:"percent",value:100})!==0) throw new Error("クーポン割引計算が不正");
  const couponDayMs=24*60*60*1000;
  if(couponExpiresAt({createdAt:1000})!==1000+30*couponDayMs||couponExpiresAt({createdAt:1000,expiresAt:123})!==123||couponExpiresAt({})!==null) throw new Error("クーポン有効期限の計算が不正");
  if(isCouponExpired({createdAt:1000},1000+30*couponDayMs)!==true||isCouponExpired({createdAt:1000},1000+30*couponDayMs-1)!==false) throw new Error("クーポン期限切れ判定が不正");
  if(couponUnavailableReason({createdAt:1000,usedAt:null,reservedOrderId:null},1000+30*couponDayMs)!=="expired"||couponUnavailableReason({createdAt:1000,usedAt:1},1000)!=="used"||couponUnavailableReason({createdAt:1000,reservedOrderId:"1"},1000)!=="reserved"||couponUnavailableReason({createdAt:1000},1000)!==null) throw new Error("クーポン利用不可理由が不正");
  const expiryStore={"DEV-UNKNOWN":{},"DEV-KNOWN":{createdAt:1000},"DEV-SET":{expiresAt:123}};
  backfillCouponExpiries(expiryStore,5000); backfillCouponExpiries(expiryStore,999999);
  if(expiryStore["DEV-UNKNOWN"].expiresAt!==5000+30*couponDayMs||expiryStore["DEV-KNOWN"].expiresAt!==1000+30*couponDayMs||expiryStore["DEV-SET"].expiresAt!==123) throw new Error("既存クーポンの有効期限移行が不正");
  if(couponExpiryDateLabel(Date.UTC(2026,0,30,15,0))!=="2026年1月31日") throw new Error("クーポン有効期限表示が不正");
  const giveawayTestBody=giveawayBody({prize:"テスト賞品",winners:1,entries:[],endsAt:Date.now()+60000,ended:false,winnerIds:[],coupon:{type:"yen",value:100}},"123456789012345678");
  if(giveawayTestBody.flags!==COMPONENTS_V2_FLAG||"content" in giveawayTestBody||"embeds" in giveawayTestBody||!panelBodyText(giveawayTestBody).startsWith("@everyone")||JSON.stringify(giveawayTestBody.allowed_mentions)!==JSON.stringify({parse:["everyone"]})) throw new Error("抽選投稿の@everyoneメンションが不正");
  if(giveawayTestBody.components.length!==1||giveawayTestBody.components[0].type!==17||!panelBodyCustomIds(giveawayTestBody).includes("giveaway-join:123456789012345678")||!panelBodyCustomIds(giveawayTestBody).includes("giveaway-cancel:123456789012345678")) throw new Error("抽選ボタンが枠の中にない");
  if(!panelBodyText(giveawayTestBody).includes("# 🎉 抽選")||!panelBodyText(giveawayTestBody).includes("**賞品：テスト賞品**")) throw new Error("抽選パネルの文字装飾が不正");
  if(!COMMANDS.some(c=>c.name==="giveaway-cancel"&&c.default_member_permissions==="8")) throw new Error("抽選取消コマンドがない");
  const giveawayCancelComponents=giveawayComponents("123456789012345678",{ended:false,cancelled:false})[0].components;
  if(!giveawayCancelComponents.some(b=>b.custom_id==="giveaway-cancel:123456789012345678")||!giveawayCancelComponents.some(b=>b.custom_id==="giveaway-join:123456789012345678"&&!b.disabled)) throw new Error("抽選取消ボタンがない");
  const giveawayCancelledComponents=giveawayComponents("123456789012345678",{ended:true,cancelled:true})[0].components;
  if(giveawayCancelledComponents.some(b=>b.custom_id.startsWith("giveaway-cancel:"))||!giveawayCancelledComponents[0].disabled||giveawayCancelledComponents[0].label!=="抽選は取り消されました") throw new Error("抽選取消後のボタン表示が不正");
  const giveawayCancelledBody=giveawayBody({prize:"テスト賞品",winners:1,entries:["111"],endsAt:Date.now()+60000,ended:true,cancelled:true,winnerIds:[],coupon:{type:"yen",value:100}},"123456789012345678");
  if(!panelBodyText(giveawayCancelledBody).includes("取り消されました")||panelBodyText(giveawayCancelledBody).includes("<@111>")) throw new Error("抽選取消後の表示が不正");
  if(!couponPanelComponents().flatMap(r=>r.components||[]).some(b=>b.custom_id==="coupon-lottery-both-create"&&b.label==="両店抽選を作成")) throw new Error("両店抽選ボタンがない");
  if(!couponPanelComponents().flatMap(r=>r.components||[]).some(b=>b.custom_id==="coupon-lottery-create")) throw new Error("単店抽選ボタンが消えている");
  if(!couponPanelComponents().flatMap(r=>r.components||[]).some(b=>b.custom_id==="coupon-winners-check"&&b.label==="当選クーポン確認")) throw new Error("当選クーポン確認ボタンがない");
  if(!staleConfirmButtonMessage(1000).includes("再抽選")||!staleConfirmButtonMessage(1000).includes("1000円")||staleConfirmButtonMessage(1000).includes("だよ")) throw new Error("古い入金確認ボタンの案内が不正");
  if(zeroTotalPaymentNote(0).includes("割引")||!zeroTotalPaymentNote(300).includes("クーポンで全額割引")) throw new Error("合計0円の案内が不正");
  if(!GUIDE_BUTTON_CUSTOMER_MESSAGE.includes("運営が導入ガイドを投稿")||!GUIDE_BUTTON_CUSTOMER_MESSAGE.includes("お声がけください")) throw new Error("ガイドボタンの客向け案内が不正");
  if(!guideGuildAllowed(MAIN_GUILD_ID)||!guideGuildAllowed(SECOND_GUILD_ID_EARLY)||guideGuildAllowed(DEV_GUILD_ID)||guideGuildAllowed("")||guideGuildAllowed(null)||guideGuildAllowed(undefined)) throw new Error("ガイドボタンの本店・2号店限定判定が不正");
  const panelBotMsg=(id,content,customIds,embeds)=>({id,content,author:{bot:true},embeds:embeds||[],components:[{type:1,components:(customIds||[]).map(custom_id=>({type:2,custom_id}))}]});
  if(!isPanelMessage(panelBotMsg("1","",["verify"]),PANEL_SPECS.verify)) throw new Error("認証パネル判定が不正");
  if(isPanelMessage({id:"2",content:"",author:{bot:false},components:[{type:1,components:[{custom_id:"verify"}]}]},PANEL_SPECS.verify)) throw new Error("客の投稿をパネルと誤判定");
  if(!isPanelMessage(panelBotMsg("3","ガイドパネル",["guide-file:01_SideInstaller.html"]),PANEL_SPECS.guide)) throw new Error("ガイドパネル判定が不正");
  if(!isPanelMessage(panelBotMsg("3b","チケットパネル",["guide-file:05_Zeus.html","vending-confirm:99:850"]),PANEL_SPECS.guide)) throw new Error("チケットパネル判定が不正");
  if(isPanelMessage(panelBotMsg("4","ご注文ありがとうございます",["guide-file:01_SideInstaller.html","vending-confirm:1:100"]),PANEL_SPECS.guide)) throw new Error("注文チケット投稿をガイドパネルと誤判定");
  if(!isPanelMessage(panelBotMsg("5","",["vending-open","vending-panel-update"]),PANEL_SPECS.vending)) throw new Error("自販機パネル判定が不正");
  if(!isPanelMessage(panelBotMsg("5b","",["vending-open","vending-desc-open","vending-help"]),PANEL_SPECS.vending)) throw new Error("自販機パネル判定（使い方ボタン）が不正");
  if(isPanelMessage(panelBotMsg("6","",["vending-open","vending-confirm:1:100"]),PANEL_SPECS.vending)) throw new Error("注文投稿を自販機パネルと誤判定");
  if(!isPanelMessage(panelBotMsg("7","",["smm-open"]),PANEL_SPECS.smm)||!isPanelMessage(panelBotMsg("8","",["support-ticket-open"]),PANEL_SPECS.ticket)||!isPanelMessage(panelBotMsg("9","",["admin-announcement"]),PANEL_SPECS.admin)||!isPanelMessage(panelBotMsg("10","",["jisseki-open"]),PANEL_SPECS.jisseki)||!isPanelMessage(panelBotMsg("11","# 📋 掲示板",["board_write:anon:123"]),{customIds:["board_write:anon:123"]})) throw new Error("手動パネル判定が不正");
  const checkText=lotteryCouponCheckText({"m1":{ended:true,prize:"テスト賞品",wonAt:2000,winnerIds:["111","222"],coupon:{type:"yen",value:100},couponCodes:["DEV-AAA","DEV-BBB"],couponDmSent:[true,false],couponDmFailed:[false,true]}},{"DEV-AAA":{},"DEV-BBB":{}});
  if(!checkText.includes("DEV-AAA")||!checkText.includes("DM送信済み")||!checkText.includes("DM失敗")||!checkText.includes("<@222>")) throw new Error("当選クーポン確認表示が不正");
  if(lotteryCouponCheckText({},{}).includes("DEV-")) throw new Error("当選クーポン確認の空表示が不正");
  const rerollStore={"DEV-UNUSED":{usedAt:null,reservedOrderId:null},"DEV-RESERVED":{usedAt:null,reservedOrderId:"1"},"DEV-USED":{usedAt:1,reservedOrderId:null},"DEV-KEEP":{usedAt:null,reservedOrderId:null}};
  const rerollOrders={"1":{id:"1",status:"waiting",price:900,pendingAmount:900,couponCode:"DEV-RESERVED",couponDiscount:100},"2":{id:"2",status:"paid",price:900,pendingAmount:0,couponCode:null,couponUsedCode:"DEV-USED",couponDiscount:100}};
  const rerollAffected=invalidateCouponsForReroll(["DEV-UNUSED","DEV-RESERVED","DEV-USED"],rerollStore,rerollOrders);
  if(rerollStore["DEV-UNUSED"]||rerollStore["DEV-RESERVED"]||rerollStore["DEV-USED"]||!rerollStore["DEV-KEEP"]) throw new Error("再抽選クーポン無効化が不正");
  if(rerollOrders["1"].couponCode!==null||rerollOrders["1"].couponDiscount!==0||rerollOrders["1"].price!==1000||rerollOrders["1"].pendingAmount!==1000||rerollAffected.length!==1) throw new Error("再抽選で予約中注文の金額戻しが不正");
  if(rerollOrders["2"].price!==900) throw new Error("再抽選で入金済み注文の金額が変わっている");
  if(isStaffRoleName("運営ファン")||!isStaffRoleName("運営")) throw new Error("スタッフ判定が不正");
  if(bareChannelName("〔🛒〕┊自販機")!=="自販機"||bareChannelName("👑┊運営")!=="運営"||bareChannelName("spotify")!=="spotify"||bareChannelName("〔🎵〕┊spotify-購入者専用")!=="spotify-購入者専用") throw new Error("装飾付きチャンネル名の判定が不正");
  if(!roleHasDangerousPerms({permissions:"8"})||roleHasDangerousPerms({permissions:"1024"})) throw new Error("ロール権限上限が不正");
  if(redactRoute("/interactions/123/SECRET/callback").includes("SECRET")) throw new Error("token伏字が不正");
  const botOwTest=withBotChannelOverwrite([{id:"g",type:0,allow:"0",deny:"3072"}],"bot1");
  const botOwMine=botOwTest.find(o=>o.id==="bot1");
  if(!botOwMine||(BigInt(botOwMine.allow)&3072n)!==3072n||BigInt(botOwMine.deny)!==0n) throw new Error("botチャンネル上書きが不正");
  const pubPayload=publicProductsPayload({config:{permanentExcludedIds:["b"],paymentText:"SECRET-PAY"},products:{a:{id:"a",name:"あ商品",category:"ゲーム",price:100,stock:-1,deliveryText:"SECRET-DELIVERY",roleId:"SECRET-ROLE"},b:{id:"b",name:"い商品",category:"サービス",price:3500,stock:3,deliveryText:"SECRET-DELIVERY2"}},orders:{o1:{paypayId:"SECRET-ORDER"}}},["サービス","ゲーム","アプリ","SNS","その他"]);
  const pubJson=JSON.stringify(pubPayload);
  if(pubJson.includes("SECRET")||pubJson.includes("deliveryText")||pubJson.includes("roleId")||pubJson.includes("paymentText")) throw new Error("公開APIに非公開情報が含まれている");
  if(pubPayload.jisseki!==null) throw new Error("公開APIの実績数が不正（未記録時はnull）");
  const pubJisseki=publicProductsPayload({config:{jissekiCount:{count:115,updatedAt:"2026-12-30T00:00:00.000Z"}},products:{}},["サービス"]);
  if(!pubJisseki.jisseki||pubJisseki.jisseki.count!==115||publicJissekiCount({config:{jissekiCount:{count:-1}}})!==null) throw new Error("公開APIの実績数が不正");
  if(pubPayload.products.map(x=>x.id).join(",")!=="b,a"||pubPayload.products[0].permanentExcluded!==true||pubPayload.products[1].stock!==-1||pubPayload.products[1].permanentExcluded!==false) throw new Error("公開APIの並び・対象外・在庫が不正");
  const backupTestKey=parseEncryptionKey(Buffer.alloc(32,7).toString("base64"));
  if(!backupTestKey||backupTestKey.length!==32||!parseEncryptionKey(Buffer.alloc(32,7).toString("hex")).equals(backupTestKey)||parseEncryptionKey("invalid")!==null) throw new Error("バックアップ鍵の解析が不正");
  const backupTestFiles=[{path:"vending.json",contentBase64:Buffer.from("{}","utf8").toString("base64")}];
  const backupEnvelope=createBackupEnvelope(backupTestFiles,backupTestKey,"2026-01-01T00:00:00.000Z");
  if(backupEnvelope.version!==1||backupEnvelope.bot!=="official-bot"||backupEnvelope.algorithm!=="AES-256-GCM") throw new Error("バックアップ封筒が不正");
  if(JSON.stringify(decryptBackupEnvelope(backupEnvelope,backupTestKey))!==JSON.stringify(backupTestFiles)) throw new Error("バックアップ暗号化・復号の往復が不正");
  const webProducts={a:{id:"a",name:"A",price:300,stock:-1},b:{id:"b",name:"B",price:100,stock:-1},
    "Netflix改造版":{id:"Netflix改造版",name:"Netflix改造版",price:300,stock:-1},
    "spotify-premium-3ヶ月":{id:"spotify-premium-3ヶ月",name:"Spotify Premium 3ヶ月",price:1600,stock:-1},
    "spotify-premium-6ヶ月":{id:"spotify-premium-6ヶ月",name:"Spotify Premium 6ヶ月",price:2500,stock:-1},
    "ツムツム貸出":{id:"ツムツム貸出",name:"ツムツム貸出",price:1000,stock:-1},
    "ツムツムソスコ":{id:"ツムツムソスコ",name:"ツムツムソスコ",price:1000,stock:-1},
    "自販機bot貸出":{id:"自販機bot貸出",name:"自販機BOT貸出",price:0,stock:-1}};
  const webItems=normalizeWebOrderItems([{id:"a|b",qty:2},{id:"a",qty:1}],webProducts);
  if(webItems.error||webItems.items.length!==2||webItems.items.find(x=>x.id==="a").qty!==3) throw new Error("Web注文の商品ID展開が不正");
  if(!normalizeWebOrderItems([{id:"unknown",qty:1}],webProducts).error) throw new Error("Web注文で不明商品を受け付けている");
  const webPriced=priceWebOrder(webItems.items,{type:"yen",value:100});
  if(webPriced.grossTotal!==1100||webPriced.couponDiscount!==100||webPriced.total!==1000) throw new Error("Web注文の価格・クーポン再計算が不正");
  // IPA: 大文字小文字違いID・永久更新・要相談・0円貸出
  const webIpa=normalizeWebOrderItems([{id:"netflix改造版|permanent-netflix改造版|導入サポート",qty:1},{id:"ipa-consult",qty:1}],{...webProducts,"導入サポート":{id:"導入サポート",name:"導入サポート",price:500,stock:-1}});
  if(webIpa.error||priceWebOrder(webIpa.items,null).total!==300+750+500) throw new Error("Web注文IPA（ID揺れ・永久更新・要相談）が不正: "+(webIpa.error||""));
  // 課金代行・貸出+ソスコ・無料貸出
  const webSub=normalizeWebOrderItems([{id:"sub-0-1",qty:1},{id:"rental-tsumutsumu|sosco",qty:1},{id:"rental-vending-bot",qty:1},{id:"discordbot-consult",qty:1}],webProducts);
  if(webSub.error||priceWebOrder(webSub.items,null).total!==4100+2000) throw new Error("Web注文の課金代行・貸出が不正: "+(webSub.error||""));
  // Discord垢ID指定・旧番号形式
  const webAccounts=[{id:"afhb",sell:2100,year:"2026年"},{id:".0vh",sell:3900,year:"2023年"}];
  const webAcc=normalizeWebOrderItems([{id:"discord-account:.0vh",qty:1}],webProducts,webAccounts);
  if(webAcc.error||webAcc.items[0].price!==3900) throw new Error("Web注文Discord垢が不正");
  const webAccOld=normalizeWebOrderItems([{id:"discord-account-0",qty:1}],webProducts,webAccounts);
  if(webAccOld.error||webAccOld.items[0].price!==2100) throw new Error("Web注文Discord垢（旧形式）が不正");
  if(!normalizeWebOrderItems([{id:"discord-account:zzzz",qty:1}],webProducts,webAccounts).error) throw new Error("Web注文で無いDiscord垢を受け付けている");
  // SNS拡散：数量・URL必須と目安金額（サイトと同じ計算）
  const webSmm=normalizeWebOrderItems([{id:"smm-0",qty:1,smmQty:1000,smmUrl:"https://www.instagram.com/example"}],webProducts);
  if(webSmm.error||webSmm.items[0].price!==400||webSmm.items[0].smm.qty!==1000) throw new Error("Web注文SNS拡散が不正: "+(webSmm.error||""));
  if(!normalizeWebOrderItems([{id:"smm-0",qty:1,smmQty:1000}],webProducts).error) throw new Error("Web注文SNS拡散でURLなしを受け付けている");
  if(!normalizeWebOrderItems([{id:"smm-0",qty:1,smmQty:10,smmUrl:"https://example.com/x"}],webProducts).error) throw new Error("Web注文SNS拡散で最小未満を受け付けている");
  if(webSmmEstimate(400,10000)!==1300||webSmmEstimate(1500,1000)!==1500) throw new Error("SNS拡散目安金額が不正");
  // 実績ログには対象URLを出さない／チケット用明細には残す
  if(!webSmm.items[0].detail.includes("https://www.instagram.com/example")) throw new Error("チケット用明細に対象URLが残っていない");
  const logSanitized=sanitizeVendingLogText("希望数量：1,000件／対象URL：https://x.com/example?s=11／区分：減少保証なし");
  if(logSanitized.includes("x.com")||logSanitized.includes("対象URL")||!logSanitized.includes("希望数量：1,000件")||!logSanitized.includes("区分：減少保証なし")) throw new Error("実績ログの対象URL除去（明細形式）が不正: "+logSanitized);
  const logBodySanitized=sanitizeVendingLogBody({content:"対象URL：https://example.com/abc",embeds:[{title:"自販機ログ",fields:[{name:"商品",value:"- 対象URL：https://example.com/abc\n- 区分：減少保証なし"}]}]});
  if(JSON.stringify(logBodySanitized).includes("example.com")) throw new Error("実績ログの対象URL除去（embed形式）が不正");
  // 全角スラッシュ入りURL・ラベルなしURL・author/ボタンURLでもログへ漏れない
  const logSlashSanitized=sanitizeVendingLogText("希望数量：1,000件／対象URL：https://instagram.com/a／secretname／区分：減少保証なし／目安金額です。");
  if(logSlashSanitized.includes("secretname")||logSlashSanitized.includes("instagram")||!logSlashSanitized.includes("区分：減少保証なし")) throw new Error("実績ログの対象URL除去（全角スラッシュ）が不正: "+logSlashSanitized);
  const logBareSanitized=sanitizeVendingLogBody({content:"感想 https://www.tiktok.com/@secretname と instagram.com/secretname",embeds:[{author:{name:"https://x.com/secretname",url:"https://x.com/secretname"},thumbnail:{url:"https://cdn.discordapp.com/avatars/1/a.png"},fields:[{name:"感想",value:"対象URL：https://youtube.com/@secretname です"}]}],components:[{type:1,components:[{type:2,style:5,label:"開く",url:"https://threads.net/@secretname"}]}]});
  if(JSON.stringify(logBareSanitized).includes("secretname")) throw new Error("実績ログの対象URL除去（ラベルなし/author/ボタン）が不正");
  if(!JSON.stringify(logBareSanitized).includes("cdn.discordapp.com")) throw new Error("実績ログのアバター画像まで消えている");
  // 実績ログは枠入りパネル（V2 Container）で出す：見出し・区切り線・fields・合計太字が下・時刻JST
  const logPanel=vendingLogPanelBody({embeds:[{title:"自販機ログ（本店）",color:0x8F8CC3,fields:[
    {name:"注文番号",value:"99",inline:true},{name:"購入者",value:"<@123>",inline:true},
    {name:"商品",value:"- **商品A** ×1：300円\n- 区分：減少保証なし"},{name:"合計",value:"300円（PayPayマネー）",inline:true}],
    timestamp:"2027-01-01T15:30:00.000Z"}]});
  const logPanelText=panelBodyText(logPanel);
  if(logPanel.flags!==32768||"content" in logPanel||"embeds" in logPanel) throw new Error("実績パネルがV2形式になっていない");
  if(!Array.isArray(logPanel.components)||logPanel.components.length!==1||logPanel.components[0].type!==17||logPanel.components[0].accent_color!==PANEL_ACCENT_COLOR) throw new Error("実績パネルに枠がない");
  if(!logPanel.components[0].components.some(c=>c.type===14)) throw new Error("実績パネルに区切り線がない");
  if(!logPanelText.includes("## 🏆 自販機ログ（本店）")||!logPanelText.includes("注文番号：99")||!logPanelText.includes("購入者：<@123>")) throw new Error("実績パネルの見出し/fieldsが不正: "+logPanelText);
  if(!logPanelText.includes("商品：\n- **商品A** ×1：300円")) throw new Error("実績パネルの商品明細が崩れている: "+logPanelText);
  if(!(logPanelText.indexOf("商品：")<logPanelText.indexOf("合計：**300円（PayPayマネー）**"))) throw new Error("実績パネルの合計太字が下にない: "+logPanelText);
  if(!logPanelText.includes("-# 2027/01/02 00:30")) throw new Error("実績パネルの時刻（JST）が残っていない: "+logPanelText);
  if(!logPanel.allowed_mentions||logPanel.allowed_mentions.parse.length!==0) throw new Error("実績パネルで購入者メンションが通知される");
  // キャンセルは🏆なし・赤枠、実績報告は黄枠＋アバターをSection+Thumbnailで保持
  const cancelPanel=vendingLogPanelBody({embeds:[{title:"注文キャンセル（本店）",color:0xED4245,fields:[{name:"注文番号",value:"99"},{name:"購入者",value:"<@123>"}],timestamp:"2027-01-01T15:30:00.000Z"}]});
  if(cancelPanel.components[0].accent_color!==0xED4245||!panelBodyText(cancelPanel).includes("## 注文キャンセル（本店）")||panelBodyText(cancelPanel).includes("🏆")) throw new Error("キャンセル実績パネル（色/見出し）が不正");
  const jissekiLogPanel=vendingLogPanelBody({embeds:[{title:"🎉 実績報告フォーム（本店）",color:0xF1C40F,thumbnail:{url:"https://cdn.discordapp.com/avatars/123/abc.png?size=128"},fields:[
    {name:"🙋 投稿者",value:"<@123>"},{name:"💬 感想",value:"よかった https://instagram.com/secretname"}],timestamp:"2027-01-01T15:30:00.000Z"}]});
  const jissekiSection=jissekiLogPanel.components[0].components.find(c=>c.type===9);
  if(jissekiLogPanel.components[0].accent_color!==0xF1C40F) throw new Error("実績報告パネルの枠色が不正");
  if(!jissekiSection||!jissekiSection.accessory||jissekiSection.accessory.type!==11||jissekiSection.accessory.media.url!=="https://cdn.discordapp.com/avatars/123/abc.png?size=128") throw new Error("実績報告パネルでアバターが保持されていない");
  if(!panelBodyText(jissekiLogPanel).includes("## 🎉 実績報告フォーム（本店）")||!panelBodyText(jissekiLogPanel).includes("🙋 投稿者：<@123>")) throw new Error("実績報告パネルの見出し/投稿者が不正");
  if(JSON.stringify(jissekiLogPanel).includes("secretname")) throw new Error("実績報告パネルに対象URLが残っている");
  // 対象URL・リンクボタンurl・アバター以外の画像urlはパネル本文にも残らない
  const snsLogPanel=vendingLogPanelBody({content:"対象URL：https://instagram.com/secretname",embeds:[{title:"自販機ログ（SNS拡散・本店）",color:0x8F8CC3,
    thumbnail:{url:"https://cdn.discordapp.com/attachments/1/2/secretname.png"},fields:[
    {name:"商品",value:"- **Instagramフォロワー**：400円\n- 対象URL：https://instagram.com/secretname\n- 区分：減少保証なし"},
    {name:"合計",value:"**400円**"}],timestamp:"2027-01-01T15:30:00.000Z"}],
    components:[{type:1,components:[{type:2,style:5,label:"開く",url:"https://instagram.com/secretname"}]}]});
  if(JSON.stringify(snsLogPanel).includes("secretname")||JSON.stringify(snsLogPanel).includes("instagram.com")) throw new Error("SNS実績パネルに対象URLが残っている");
  if(snsLogPanel.components[0].components.some(c=>c.type===9)) throw new Error("アバター以外の画像が実績パネルに残っている");
  if(!panelBodyText(snsLogPanel).includes("合計：**400円**")||panelBodyText(snsLogPanel).includes("****")) throw new Error("実績パネルの合計太字が二重になっている");
  // 既にV2形式のbodyはそのまま通す（アバターThumbnailも消えない。link=nullでボタンなし）
  const v2LogBody=panelContainerBody(["## 🏆 購入実績",{separator:true},{section:"購入者：<@123>",thumbnailUrl:"https://cdn.discordapp.com/embed/avatars/1.png"}],[]);
  if(JSON.stringify(vendingLogPanelBody(v2LogBody,null))!==JSON.stringify(v2LogBody)) throw new Error("V2形式の実績ログがそのまま通っていない");
  // リンクボタンは枠の中、区切り線の後ろに1つだけ（dev-bot「自販機を見る」と同じ形）
  const logLinkBtn=(panel)=>{ const inner=panel.components[0].components; const last=inner[inner.length-1];
    return {inner,last,btn:last&&last.type===1&&Array.isArray(last.components)?last.components[0]:null,
      before:inner[inner.length-2]}; };
  const logPanelLink=logLinkBtn(logPanel);
  if(logPanel.components.length!==1||!logPanelLink.btn||logPanelLink.btn.type!==2||logPanelLink.btn.style!==5
    ||logPanelLink.btn.label!=="公式サイトを見る"||logPanelLink.btn.url!=="https://ipahanbai.dpdns.org/"
    ||!logPanelLink.before||logPanelLink.before.type!==14) throw new Error("実績パネルのリンクボタン（公式サイト・区切り線の後ろ）が不正");
  const machineLogPanel=vendingLogPanelBody({embeds:[{title:"自販機ログ（本店）",color:0x8F8CC3,fields:[
    {name:"注文番号",value:"99"},{name:"合計",value:"300円"}],timestamp:"2027-01-01T15:30:00.000Z"}]},
    {label:"自販機を見る",url:"https://discord.com/channels/1543966492549320707/1587001852271009937"});
  const machineLink=logLinkBtn(machineLogPanel);
  if(!machineLink.btn||machineLink.btn.label!=="自販機を見る"
    ||machineLink.btn.url!=="https://discord.com/channels/1543966492549320707/1587001852271009937"
    ||machineLink.before.type!==14
    ||machineLink.inner.filter(c=>c.type===1).length!==1) throw new Error("実績パネルのリンクボタン（自販機を見る）が不正");
  // 許可外URL（SNS対象URL・他鯖チャンネル・ラベル不一致）はボタンにならない
  for(const badLink of [
    {label:"自販機を見る",url:"https://instagram.com/secretname"},
    {label:"公式サイトを見る",url:"https://instagram.com/secretname"},
    {label:"自販機を見る",url:"https://discord.com/channels/9999999999999999999/1587001852271009937"},
    {label:"開く",url:"https://ipahanbai.dpdns.org/"},
  ]){
    const badPanel=vendingLogPanelBody({embeds:[{title:"自販機ログ（SNS拡散・本店）",fields:[{name:"商品",value:"対象URL：https://instagram.com/secretname"}]}]},badLink);
    if(JSON.stringify(badPanel).includes("secretname")||JSON.stringify(badPanel).includes("instagram.com")
      ||badPanel.components[0].components.some(c=>c.type===1)) throw new Error("実績パネルのボタンURLに対象URL等が入っている: "+badLink.url);
  }
  // リンク先の決め方：公式サイト注文→公式サイト／SNS拡散→その店のSNS自販機／
  // 通常→買われたカテゴリの自販機→全体パネル／特定できない→公式サイト
  const linkCfgMain={logChannelId:"1581248595582124046",panelChannelId:"1587000000000000001",
    panelChannels:{"Discord系":{channelId:"1587001852271009937"},"アプリ":{channelId:"1587000000000000002"}}};
  const linkSmmPanel={channelId:"1587000000000000003"};
  const linkUrl=(x)=>x.label+" "+x.url;
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（公式サイト・本店）",linkCfgMain,linkSmmPanel))
      !=="公式サイトを見る https://ipahanbai.dpdns.org/") throw new Error("実績リンク（公式サイト注文）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（SNS拡散・本店）",linkCfgMain,linkSmmPanel))
      !=="自販機を見る https://discord.com/channels/1543966492549320707/1587000000000000003") throw new Error("実績リンク（SNS拡散）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（SNS拡散・本店）",linkCfgMain,null))
      !=="公式サイトを見る https://ipahanbai.dpdns.org/") throw new Error("実績リンク（SNS拡散・パネル未設定）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（本店）",linkCfgMain,linkSmmPanel,{categories:["Discord系"]}))
      !=="自販機を見る https://discord.com/channels/1543966492549320707/1587001852271009937") throw new Error("実績リンク（カテゴリ自販機）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（本店）",linkCfgMain,linkSmmPanel,{channelId:"1587000000000000002"}))
      !=="自販機を見る https://discord.com/channels/1543966492549320707/1587000000000000002") throw new Error("実績リンク（買われた自販機チャンネル）が不正");
  // 注文チケット等の未知チャンネルは受け付けず、カテゴリ→全体パネルへ落とす
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（追加注文・本店）",linkCfgMain,linkSmmPanel,
      {channelId:"1587000000000000999",categories:["アプリ"]}))
      !=="自販機を見る https://discord.com/channels/1543966492549320707/1587000000000000002") throw new Error("実績リンク（チケットチャンネル除外）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","🎉 実績報告フォーム（本店）",linkCfgMain,linkSmmPanel))
      !=="自販機を見る https://discord.com/channels/1543966492549320707/1587000000000000001") throw new Error("実績リンク（全体パネル）が不正");
  if(linkUrl(vendingLogLinkFor("1582929983246967015","自販機ログ（2号店）",
      {logChannelId:"1582970847658909876",panelChannelId:"1587001857476268114"},null))
      !=="自販機を見る https://discord.com/channels/1582929983246967015/1587001857476268114") throw new Error("実績リンク（2号店）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","注文キャンセル（本店）",{logChannelId:"1581248595582124046"},null))
      !=="公式サイトを見る https://ipahanbai.dpdns.org/") throw new Error("実績リンク（特定できない時）が不正");
  if(linkUrl(vendingLogLinkFor("1543966492549320707","注文キャンセル（本店）",linkCfgMain,linkSmmPanel,{site:true}))
      !=="公式サイトを見る https://ipahanbai.dpdns.org/"
    ||linkUrl(vendingLogLinkFor("1543966492549320707","注文キャンセル（本店）",linkCfgMain,linkSmmPanel,{smm:true}))
      !=="自販機を見る https://discord.com/channels/1543966492549320707/1587000000000000003") throw new Error("実績リンク（キャンセルhint）が不正");
  // 実績チャンネル自身が全体パネル設定になっていても、そこへは飛ばさない
  if(linkUrl(vendingLogLinkFor("1543966492549320707","自販機ログ（本店）",
      {logChannelId:"1581248595582124046",panelChannelId:"1581248595582124046"},null))
      !=="公式サイトを見る https://ipahanbai.dpdns.org/") throw new Error("実績リンク（実績チャンネル自身）が不正");
  // V2形式へもボタンは1つだけ付き、再通過・外部リンクボタンでも対象URLは残らない
  const v2Linked=vendingLogPanelBody(v2LogBody,{label:"自販機を見る",url:"https://discord.com/channels/1543966492549320707/1587001852271009937"});
  const v2Relinked=vendingLogPanelBody(v2Linked,{label:"自販機を見る",url:"https://discord.com/channels/1543966492549320707/1587001852271009937"});
  if(v2Relinked.components[0].components.filter(c=>c.type===1).length!==1
    ||logLinkBtn(v2Relinked).btn.url!=="https://discord.com/channels/1543966492549320707/1587001852271009937"
    ||!panelBodyText(v2Relinked).includes("購入者：<@123>")) throw new Error("V2実績パネルのリンクボタンが重複/欠落している");
  const v2Foreign=panelContainerBody(["## 🏆 購入実績"],
    [{type:1,components:[{type:2,style:5,label:"開く",url:"https://instagram.com/secretname"}]}]);
  const v2Cleaned=vendingLogPanelBody(v2Foreign);
  if(JSON.stringify(v2Cleaned).includes("secretname")||JSON.stringify(v2Cleaned).includes("instagram.com")
    ||v2Cleaned.components[0].components.filter(c=>c.type===1).length!==1
    ||logLinkBtn(v2Cleaned).btn.url!=="https://ipahanbai.dpdns.org/") throw new Error("V2実績パネルに外部リンクボタンが残っている");
  // 実績は買われた鯖だけへ出す（本店の分を2号店へ、2号店の分を本店へ出さない。不明は出さない）
  const logGuilds={"1543966492549320707":{logChannelId:"1581248595582124046"},"1582929983246967015":{logChannelId:"1582970847658909876"}};
  if(JSON.stringify(vendingLogTargetChannelIds("1543966492549320707",logGuilds))!==JSON.stringify(["1581248595582124046"])) throw new Error("実績の出し先（本店）が不正");
  if(JSON.stringify(vendingLogTargetChannelIds("1582929983246967015",logGuilds))!==JSON.stringify(["1582970847658909876"])) throw new Error("実績の出し先（2号店）が不正");
  if(vendingLogTargetChannelIds(null,logGuilds).length||vendingLogTargetChannelIds("9999999999999999999",logGuilds).length) throw new Error("実績の出し先（不明な鯖）が不正");
  // 実績記入フォームだけは、どちらで書いても両店の実績へ出す
  const formTargetsMain=jissekiFormTargets("1543966492549320707",logGuilds);
  const formTargetsSecond=jissekiFormTargets("1582929983246967015",logGuilds);
  if(JSON.stringify(formTargetsMain)!==JSON.stringify(formTargetsSecond)
    ||formTargetsMain.map(t=>t.channelId).join(",")!=="1581248595582124046,1582970847658909876")
    throw new Error("実績フォームの両店出し先が不正");
  if(jissekiFormTargets(null,logGuilds).length||jissekiFormTargets("9999999999999999999",logGuilds).length)
    throw new Error("実績フォームの出し先（不明な鯖）が不正");
  const formTargetsMissing=jissekiFormTargets("1543966492549320707",{"1543966492549320707":{logChannelId:"1581248595582124046"}});
  if(formTargetsMissing.length!==2||formTargetsMissing[1].channelId!==null)
    throw new Error("実績フォームの出し先（片店未設定）が不正");
  // 実績投稿失敗の本人DM通知: 鯖名・商品名・理由が入り、対象URLは出ない。同じ失敗は1時間に1回まで
  const logFailProduct=vendingLogFailureProductName({embeds:[{title:"自販機ログ（SNS拡散・本店）",fields:[
    {name:"商品",value:"- **SNS拡散：Instagramフォロワー ×1,000件**：400円\n- 対象URL：https://instagram.com/secretname／区分：減少保証なし"}]}]});
  if(!logFailProduct.includes("Instagramフォロワー")||logFailProduct.includes("secretname")||logFailProduct.includes("instagram.com"))
    throw new Error("実績投稿失敗通知の商品名（対象URL除去）が不正: "+logFailProduct);
  if(vendingLogFailureProductName({embeds:[{title:"🎉 実績報告フォーム（2号店）",fields:[{name:"🛍️ 商品名",value:"商品A"}]}]})!=="商品A")
    throw new Error("実績投稿失敗通知の商品名（実績報告フォーム）が不正");
  if(vendingLogFailureReason(new Error("POST /channels/1/messages -> 404 Unknown Channel")).key!=="404"
    ||!vendingLogFailureReason(new Error("POST /channels/1/messages -> 404 Unknown Channel")).label.includes("消えている可能性")
    ||vendingLogFailureReason(new Error("POST /channels/1/messages -> 403 Missing Access")).key!=="403"
    ||vendingLogFailureReason(new Error("missing")).key!=="missing")
    throw new Error("実績投稿失敗通知の理由分類が不正");
  const logFailNotice=vendingLogFailureNoticeText({storeName:"本店",productName:logFailProduct,
    channelId:"1581248595582124046",reasonLabel:"固定先チャンネルが見つかりません（消えている可能性があります） https://instagram.com/secretname"});
  if(!logFailNotice.includes("店：本店")||!logFailNotice.includes("Instagramフォロワー")
    ||!logFailNotice.includes("消えている可能性")||logFailNotice.includes("secretname")||logFailNotice.includes("instagram.com"))
    throw new Error("実績投稿失敗の本人DM通知文が不正: "+logFailNotice);
  const logFailStore=new Map(), logFailNow=Date.UTC(2027,0,2,0,0,0);
  if(!vendingLogFailureNotifyDue("1581248595582124046:404",logFailNow,logFailStore)
    ||vendingLogFailureNotifyDue("1581248595582124046:404",logFailNow+59*60*1000,logFailStore)
    ||!vendingLogFailureNotifyDue("1582970847658909876:404",logFailNow+1000,logFailStore)
    ||!vendingLogFailureNotifyDue("1581248595582124046:403",logFailNow+1000,logFailStore)
    ||!vendingLogFailureNotifyDue("1581248595582124046:404",logFailNow+60*60*1000,logFailStore))
    throw new Error("実績投稿失敗通知の抑制（同じチャンネル＋理由で1時間1回）が不正");
  // 実績数の合計は、両店へ出していた頃の重なり分を引く
  if(jissekiTotalFromCounts({a:125,b:125},125)!==125||jissekiTotalFromCounts({a:126,b:127},125)!==128) throw new Error("実績数の合計（重なり除外）が不正");
  // 重なりは投稿内容の署名で実測する（本店132・2号店84・重なり83なら合計133）
  const sigA=jissekiMessageSignature({author:{id:"1"},content:"",embeds:[{title:"自販機ログ（2号店）",fields:[{name:"注文番号",value:"112"}]}]});
  const sigB=jissekiMessageSignature({author:{id:"1"},content:"",embeds:[{title:"自販機ログ（2号店）",fields:[{name:"注文番号",value:"113"}]}]});
  if(sigA===sigB) throw new Error("実績署名が注文番号の違いを区別していない");
  if(jissekiOverlapFromSignatures([[sigA,sigA,sigB],[sigA,sigB]])!=2) throw new Error("実績の重なり（多重集合）が不正");
  if(jissekiTotalFromCounts({a:132,b:84},83)!==133) throw new Error("実績数の合計（132+84-83）が不正");
  // 両店へ出した同じ実績フォームは、リンク先が店ごとに違っても重なりとして1件で数える
  const formMsg=(url)=>({author:{id:"1"},content:"",components:[{type:17,components:[
    {type:10,content:"## 🎉 実績報告フォーム（本店）\n🛍️ 商品名：商品A"},
    {type:1,components:[{type:2,style:5,label:"自販機を見る",url}]}]}]});
  const formSigMain=jissekiMessageSignature(formMsg("https://discord.com/channels/1543966492549320707/1587001852271009937"));
  const formSigSecond=jissekiMessageSignature(formMsg("https://discord.com/channels/1582929983246967015/1587001857476268114"));
  if(formSigMain!==formSigSecond) throw new Error("実績署名がリンク先の違いで分かれている");
  if(jissekiOverlapFromSignatures([[formSigMain],[formSigSecond]])!==1)
    throw new Error("実績フォーム両店分の重なりが不正");
  if(jissekiTotalFromCounts({a:10,b:10},1)!==19) throw new Error("実績数の合計（両店分を1件で数える）が不正");
  // Web注文の対象URLは正規化して保存する（全角スラッシュ・スキームなし・認証情報付きを弾く）
  if(normalizeSmmLink("instagram.com/example")!=="https://instagram.com/example") throw new Error("対象URL正規化（スキームなし）が不正");
  if(!normalizeSmmLink("https://instagram.com/a／b").includes("%EF%BC%8F")) throw new Error("対象URL正規化（全角スラッシュ）が不正");
  if(normalizeSmmLink("https://user:pass@instagram.com/example")||normalizeSmmLink("javascript:alert(1)")||normalizeSmmLink("@example")) throw new Error("対象URL正規化が不正なURLを受け付けている");
  const webSmmBare=normalizeWebOrderItems([{id:"smm-0",qty:1,smmQty:1000,smmUrl:"www.tiktok.com/@example"}],webProducts);
  if(webSmmBare.error||webSmmBare.items[0].smm.link!=="https://www.tiktok.com/@example") throw new Error("Web注文SNS拡散の対象URL正規化が不正");
  // 返信通知（制御チャンネル・ntfy）にも対象URLを出さない
  const notifyPending=[{content:"対象URL：https://instagram.com/secretname です",attachments:[]}];
  if(ticketReplyNotifyText({channelId:"1",guildId:"2",customerId:"3",orderId:"4"},notifyPending).includes("secretname")) throw new Error("返信通知（ntfy）に対象URLが漏れている");
  if(ticketReplyRequestContent({channelId:"1",guildId:"2",customerId:"3",orderId:"4",requestedAt:1},notifyPending).includes("secretname")) throw new Error("返信通知（制御チャンネル）に対象URLが漏れている");
  // SNS拡散の発注失敗・手動発注: 客向け待ち案内と運営通知に対象URL・運営向け文を出さない
  const smmFailOrder={id:"77",guildId:MAIN_GUILD_ID,channelId:"1587000000000000001",status:"paid",everPaid:true,
    smm:{serviceId:"12",name:"Instagramフォロワー",qty:1000,link:"https://instagram.com/secretname",manual:false,dispatchedAt:null,dispatchError:"残高不足 https://instagram.com/secretname"}};
  if(smmCustomerWaitingText().includes("secretname")||smmCustomerWaitingText().includes("運営用")||smmCustomerWaitingText().includes("失敗"))
    throw new Error("SNS拡散の客向け待ち案内に運営向け文が漏れている");
  const smmNotice=smmOperatorNoticeText(smmFailOrder,{...smmFailOrder.smm,dispatchError:"残高不足 [対象URL]"},"error");
  if(smmNotice.includes("secretname")||!smmNotice.includes("残高不足")||!smmNotice.includes("/panel"))
    throw new Error("SNS拡散の運営通知が不正");
  if(!smmIsBalanceError("Insufficient balance")||smmIsBalanceError("invalid link")) throw new Error("SNS拡散の残高不足判定が不正");
  const smmBtns=smmPanelButtons(smmFailOrder);
  if(smmBtns.length!==1||smmBtns[0].custom_id!=="smm-redispatch:77"||JSON.stringify(smmBtns).includes("secretname"))
    throw new Error("SNS拡散の/panel再発注ボタンが不正");
  const smmManualBtns=smmPanelButtons({...smmFailOrder,smm:{...smmFailOrder.smm,manual:true}});
  if(smmManualBtns.map(b=>b.custom_id).join(",")!=="smm-redispatch:77,smm-manual-done:77")
    throw new Error("SNS拡散の/panel手動発注ボタンが不正");
  if(smmPanelButtons({...smmFailOrder,smm:{...smmFailOrder.smm,dispatchedAt:1}}).length)
    throw new Error("発注済みSNS拡散に/panelボタンが残っている");
  const smmPanelRows=panelCommandComponents(smmFailOrder,false);
  if(!JSON.stringify(smmPanelRows).includes("smm-redispatch:77")||JSON.stringify(smmPanelRows).includes("secretname"))
    throw new Error("/panelにSNS拡散再発注ボタンが出ていない／対象URLが漏れている");
  if(WEB_ORDER_STORES.main.guildId!=="1543966492549320707"||WEB_ORDER_STORES.main.inviteUrl!=="https://discord.gg/ACbM5s4Ags"||WEB_ORDER_STORES.second.guildId!=="1582929983246967015"||WEB_ORDER_STORES.second.inviteUrl!=="https://discord.gg/rqDAhK6TSB"||webOrderStore("main")!==WEB_ORDER_STORES.main||webOrderStore("second")!==WEB_ORDER_STORES.second||webOrderStore()!==WEB_ORDER_STORES.main||webOrderStore("dev")!==null||webOrderStoreForSession({store:"second"})!==WEB_ORDER_STORES.second||webOrderStoreForSession({})!==WEB_ORDER_STORES.main||!webOrderConfig().redirectUri.endsWith("/oauth/callback")) throw new Error("Web注文の本店・2号店・コールバック設定が不正");
  // 高速化: パネルハッシュ・defer後の編集本文
  const hashBodyA=panelContainerBody("テスト",vendingPanelButtonComponents(true));
  const hashBodyB=panelContainerBody("テスト2",vendingPanelButtonComponents(true));
  if(panelBodyHash(hashBodyA)!==panelBodyHash(JSON.parse(JSON.stringify(hashBodyA)))) throw new Error("パネルハッシュが安定していない");
  if(panelBodyHash(hashBodyA)===panelBodyHash(hashBodyB)) throw new Error("パネルハッシュが本文の違いを検出できない");
  const editBodyTest=interactionEditBody({flags:64,content:"結果",components:[{type:1,components:[]}]});
  if("flags" in editBodyTest||editBodyTest.content!=="結果"||!Array.isArray(editBodyTest.embeds)||editBodyTest.allowed_mentions.parse.length!==0) throw new Error("defer後の編集本文が不正");
  if(interactionEditBody({embeds:[{title:"x"}]}).content!=="") throw new Error("defer後の編集本文（本文なし）が不正");

  // 高速化v2: 文面上書きの検証（壊れたデータ・目印なし・全体メンションは旧表示維持）
  if(!validatePanelTextOverride("admin","運営パネル\n新しい案内です。").ok) throw new Error("文面上書き（正常）が弾かれている");
  if(validatePanelTextOverride("admin","目印のない文").ok) throw new Error("文面上書き（目印なし）が通っている");
  if(validatePanelTextOverride("vending-flow","@everyone 案内").ok) throw new Error("文面上書き（全体メンション）が通っている");
  if(validatePanelTextOverride("unknown-key","文").ok) throw new Error("文面上書き（未知キー）が通っている");
  if(validatePanelTextOverride("vending-flow","あ".repeat(PANEL_TEXT_MAX+1)).ok) throw new Error("文面上書き（長すぎ）が通っている");
  const overrideData={config:{panelTextOverrides:{admin:"運営パネル\n差し替え済み","vending-flow":123,coupon:"目印なし"}}};
  if(panelTextOverrideFrom(overrideData,"admin")!=="運営パネル\n差し替え済み") throw new Error("文面上書きの読み出しが不正");
  if(panelTextOverrideFrom(overrideData,"vending-flow")!==null||panelTextOverrideFrom(overrideData,"coupon")!==null)
    throw new Error("壊れた文面上書きで旧表示が維持されていない");
  if(panelTextOverrideFrom(null,"admin")!==null||panelTextOverrideFrom({config:"x"},"admin")!==null)
    throw new Error("壊れた設定で文面上書きが落ちる");
  // 高速化v2: 死んだパネル設定の掃除は404確定分だけ（生きている・触らないカテゴリは外さない）
  const aliveId="1586932424615395400",deadId="1586932429875183697",protectedId="1581570613988818984";
  if(shouldPruneDeadPanel(aliveId,new Set([aliveId]),true)) throw new Error("生きているパネルを掃除対象にしている");
  if(!shouldPruneDeadPanel(deadId,new Set([aliveId]),true)) throw new Error("一覧に無いパネルが掃除対象になっていない");
  if(shouldPruneDeadPanel(deadId,null,null)) throw new Error("未確認のパネルを掃除対象にしている");
  if(!shouldPruneDeadPanel(deadId,null,false)) throw new Error("鯖にアクセスできない場合に掃除対象になっていない");
  if(shouldPruneDeadPanel(protectedId,new Set(),false)) throw new Error("触らないカテゴリを掃除対象にしている");
  const pruneData={guilds:{g1:{panelChannelId:deadId,panelMessageId:"1",panelMessageIds:["1"],
      panelChannels:{a:{channelId:deadId,messageIds:["2"]},b:{channelId:aliveId,messageIds:["3"]},
        c:{channelId:protectedId,messageIds:["4"]}}}},
    config:{smm:{panels:{g1:{channelId:deadId,messageId:"5"},g2:{channelId:aliveId,messageId:"6"}},
      shopChannels:{g1:{descriptionChannelId:deadId,descriptionMessageId:"7",vendingChannelId:aliveId}}},
      verifyTicketPanels:{g1:{verifyChannelId:deadId,verifyMessageId:"8",inquiryChannelId:aliveId,ticketMessageId:"9"}}}};
  const prunedCount=pruneDeadPanelRefs(pruneData,new Set([deadId,protectedId]));
  if(prunedCount<4) throw new Error("死んだパネル設定の掃除件数が不正: "+prunedCount);
  if(pruneData.guilds.g1.panelChannelId!==null||pruneData.guilds.g1.panelChannels.a) throw new Error("死んだ自販機パネル設定が残っている");
  if(!pruneData.guilds.g1.panelChannels.b||!pruneData.guilds.g1.panelChannels.c) throw new Error("生きている／触らないパネル設定まで消えている");
  if(pruneData.config.smm.panels.g1||!pruneData.config.smm.panels.g2) throw new Error("SNS拡散パネルの掃除が不正");
  if(pruneData.config.verifyTicketPanels.g1.verifyChannelId!==null||pruneData.config.verifyTicketPanels.g1.inquiryChannelId!==aliveId)
    throw new Error("認証パネルの掃除が不正");
  if(pruneDeadPanelRefs(pruneData,new Set([deadId]))!==0) throw new Error("掃除済み設定を二重に数えている");
  // 2027-01-02点検決定: 運営操作は本人だけ／チケットは本人・客・botだけ／公開APIに対応状況なし
  if(!isAdmin({member:{user:{id:"1539610672558510241"},permissions:"0"}})) throw new Error("本人が運営操作できない");
  if(isAdmin({member:{user:{id:"111111111111111111"},permissions:"8"}})) throw new Error("Administratorだけで運営操作できてしまう");
  const tow=ticketOverwrites(MAIN_GUILD_ID,"222222222222222222","333333333333333333",null);
  if(tow.some(o=>o.type===0&&o.id!==MAIN_GUILD_ID)) throw new Error("チケットに名前ロール許可が残っている");
  if(!tow.some(o=>o.id==="222222222222222222")||!tow.some(o=>o.id==="1539610672558510241")||!tow.some(o=>o.id==="333333333333333333")) throw new Error("チケット上書きに本人・客・botが揃っていない");
  const pubPayloadAudit2=publicProductsPayload({config:{supportStatus:{key:"sleep"},jissekiCount:{count:3}},products:{}},[]);
  if("supportStatus" in pubPayloadAudit2||!pubPayloadAudit2.jisseki||pubPayloadAudit2.jisseki.count!==3) throw new Error("公開APIの対応状況・実績数が不正");
  if(JSON.stringify(smmDescriptionBody([{category:"YouTube",price:400,min:100}])).includes("YouTube")||JSON.stringify(smmDescriptionBody([])).includes("YouTube")||JSON.stringify(smmDescriptionBody([])).includes("再生回数")) throw new Error("SNS拡散説明にYouTube・再生回数表記が残っている");
  if(vendingLogTargetChannelIds("999999999999999999",{"999999999999999999":{logChannelId:"1"}}).length!==0) throw new Error("他guildへ実績が出てしまう");
  if(vendingLogTargetChannelIds(MAIN_GUILD_ID,{[MAIN_GUILD_ID]:{logChannelId:"42"}}).join(",")!=="42") throw new Error("実績固定先が不正");
  const aiStore={}; let aiLast=null;
  for(let i=0;i<6;i++) aiLast=aiQuestionCountNext(aiStore,"444444444444444444",Date.UTC(2027,0,2,1,0,0));
  if(aiLast.count!==6||!aiLast.over) throw new Error("AI質問1日5回制限が不正");
  if(aiQuestionDayKey(Date.UTC(2027,0,2,15,0,0))!=="2027-01-03") throw new Error("AI質問の日付（JST）が不正");
  if(giveawayChannels({guildId:"999999999999999999",channelId:"1"}).length!==0) throw new Error("他guild抽選が対象に残っている");
  // 高速化v2: 429の待ち（Retry-After尊重・上限）と定期処理の分散
  if(retryWaitMs(2,0,0)!==2000||retryWaitMs(0,3,0)!==3000) throw new Error("429待ち時間がRetry-Afterを尊重していない");
  if(retryWaitMs(120,0,0)!==30000) throw new Error("429待ち時間に上限が無い");
  if(retryWaitMs(0,0,0)!==250) throw new Error("429待ち時間の下限が不正");
  if(periodicDelayMs(600000,120000,0)!==600000||periodicDelayMs(600000,120000,1)!==720000)
    throw new Error("定期処理のジッターが不正");
  if(!isApiNotFound(new Error("GET /channels/1 -> 404 Unknown Channel"))||isApiNotFound(new Error("GET /x -> 403")))
    throw new Error("404判定が不正");
  // 高速化: キューの優先順位・まとめ・並行上限を非同期で確かめてから終了する
  (async()=>{
    const order=[];
    let releaseFirst;
    const firstGate=new Promise(r=>{releaseFirst=r;});
    const q=createWorkQueue(1);
    const p1=q.enqueue(async()=>{ order.push("bg1-start"); await firstGate; order.push("bg1-end"); },{background:true,key:"a"});
    const p2=q.enqueue(async()=>{ order.push("bg2"); },{background:true,key:"b"});
    const p2dup=q.enqueue(async()=>{ order.push("bg2-dup"); },{background:true,key:"b"});
    if(p2!==p2dup) throw new Error("待ち中の定期処理が1件にまとまっていない");
    const p3=q.enqueue(async()=>{ order.push("interactive"); });
    const p1rerun=q.enqueue(async()=>{ order.push("bg1-rerun"); },{background:true,key:"a"});
    if(p1rerun===p1) throw new Error("実行中の定期処理の再実行が予約されていない");
    releaseFirst();
    await Promise.all([p1,p2,p3,p1rerun]);
    if(order.join(",")!=="bg1-start,bg1-end,interactive,bg2,bg1-rerun") throw new Error("キューの優先順位が不正: "+order.join(","));
    let active=0,maxActive=0;
    const concResults=await mapWithConcurrency([1,2,3,4,5,6],3,async(n)=>{
      active++; maxActive=Math.max(maxActive,active);
      await new Promise(r=>setTimeout(r,5));
      active--; return n*2;
    });
    if(maxActive>3||maxActive<2||concResults.join(",")!=="2,4,6,8,10,12") throw new Error("並行上限・結果順が不正: max="+maxActive+" "+concResults.join(","));
    const panelQ=createWorkQueue(3);
    let pActive=0,pMax=0;
    await Promise.all([1,2,3,4,5].map(()=>panelQ.enqueue(async()=>{
      pActive++; pMax=Math.max(pMax,pActive);
      await new Promise(r=>setTimeout(r,5));
      pActive--;
    })));
    if(pMax>3||pMax<2) throw new Error("パネルレーンの並行上限が不正: "+pMax);
    console.log(JSON.stringify(COMMANDS));
    process.exit(0);
  })().catch(e=>{ console.error(e); process.exit(1); });
  return; // 非同期テストの完了まで、通常起動へ進まない
}

const DATA_DIR = process.env.DATA_DIR || __dirname;
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
const tokenPath = path.join(__dirname, "token-official.txt");
let token = (process.env.DISCORD_TOKEN || "").trim();
if (!token) {
  try {
    token = fs.readFileSync(tokenPath, "utf8").trim();
  } catch (e) {
    console.error("DISCORD_TOKEN か token-official.txt が必要です。");
    process.exit(1);
  }
}
if (!token || /\s/.test(token)) {
  console.error("token-official.txt の中身がおかしいよ（空白なしのトークン1行だけにしてね）。");
  process.exit(1);
}

const API = "https://discord.com/api/v10";
function redactRoute(route){ return String(route).replace(/\/(interactions|webhooks)\/([^/]+)\/[^/]+/g,"/$1/$2/***"); }
let globalRateLimitUntil=0; // Discord全体の429（global）の解除時刻
async function api(method, route, body) {
  const headers = body === undefined
    ? { Authorization: "Bot " + token }
    : { Authorization: "Bot " + token, "Content-Type": "application/json" };
  const payload = body === undefined ? undefined : JSON.stringify(body);
  for (let attempt = 0; attempt < 4; attempt++) {
    const globalWait=globalRateLimitUntil-Date.now();
    if(globalWait>0) await sleep(Math.min(globalWait,30000));
    let res;
    try {
      res = await fetch(API + route, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      if (attempt < 2 && method === "GET") { await sleep(500 * (attempt + 1)); continue; }
      throw new Error(method + " " + redactRoute(route) + " -> 通信失敗 " + e.message);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
    if (res.status === 429 && attempt < 3) {
      const headerSec=Number(res.headers.get("retry-after"))||0;
      const wait=retryWaitMs(data&&data.retry_after,headerSec);
      if(data&&data.global) globalRateLimitUntil=Date.now()+wait;
      await sleep(wait); continue;
    }
    if (res.status>=502&&res.status<=504&&method==="GET"&&attempt<2) { await sleep(500*(attempt+1)); continue; }
    if (!res.ok) {
      const msg = data && data.message ? data.message : text.slice(0, 200);
      const detail = data && data.errors ? " " + JSON.stringify(data.errors).slice(0, 500) : "";
      throw new Error(method + " " + redactRoute(route) + " -> " + res.status + " " + msg + detail);
    }
    return data;
  }
  throw new Error(method + " " + redactRoute(route) + " -> 429 rate limited");
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function chunkArray(a,n){const o=[];for(let i=0;i<a.length;i+=n)o.push(a.slice(i,i+n));return o;}
function selectRows(customId, options, placeholder, min=1, single=false){
  return chunkArray(options,25).slice(0,5).map((opts,i)=>({type:1,components:[{type:3,custom_id:customId,placeholder:(placeholder+(options.length>25?"（"+(i+1)+"/"+Math.ceil(options.length/25)+"）":"")).slice(0,150),min_values:min,max_values:single?1:opts.length,options:opts}]}));
}
function selectRowsPaged(customId, options, placeholder, page, pagePrefix){
  const perPage=100, pages=Math.max(1,Math.ceil(options.length/perPage));
  page=Math.min(Math.max(page||0,0),pages-1);
  const rows=selectRows(customId,options.slice(page*perPage,page*perPage+perPage),placeholder);
  if(pages>1) rows.push({type:1,components:[
    {type:2,style:2,label:"前へ",custom_id:pagePrefix+(page-1),disabled:page===0},
    {type:2,style:2,label:(page+1)+" / "+pages,custom_id:"noop-page",disabled:true},
    {type:2,style:2,label:"次へ",custom_id:pagePrefix+(page+1),disabled:page>=pages-1}]});
  return rows;
}
function isStaffRoleName(name){return /^(admin|administrator|staff|運営|スタッフ|管理者)$/i.test(String(name||"").trim());}
// 装飾付きチャンネル名「〔🛒〕┊自販機」「👑┊運営」から素の名前を取り出す。名前判定は必ずこれを通す。
function bareChannelName(name){return String(name||"").replace(/^〔[^〕]*〕┊/,"").replace(/^[^┊]{1,4}┊/,"");}
// 並べ替えは五十音（日本語）からアルファベット順。
function roleHasDangerousPerms(role){
  try{ return (BigInt(role&&role.permissions||"0") & DANGEROUS_ROLE_PERMS)!==0n; }catch(e){ return true; }
}
function explicitBuyerOverwrites(guildId, roleId, roles){
  const ow=[{id:guildId,type:0,allow:"0",deny:"1024"},{id:roleId,type:0,allow:"66560",deny:"377957124096"}];
  for(const r of roles||[]) if(r.id!==guildId && r.id!==roleId && isStaffRoleName(r.name)) ow.push({id:r.id,type:0,allow:"68608",deny:"0"});
  return ow;
}
async function requireAdmin(d){ if(isAdmin(d)) return true; await replyInteraction(d,{content:"管理者だけができるよ。"}); return false; }

const registeredGuildIds = new Set();
let cachedAppId = null;
async function registerGuildCommands(guildId) {
  if (!cachedAppId) cachedAppId = (await api("GET", "/oauth2/applications/@me")).id;
  await api("PUT", "/applications/" + cachedAppId + "/guilds/" + guildId + "/commands", COMMANDS);
  registeredGuildIds.add(String(guildId));
}
async function registerCommands() {
  const guildArg = process.argv.find((a) => a.startsWith("--register-guild=")) || (process.env.DATA_DIR ? "--register-guild=1543966492549320707" : null);
  const wantsRegister = process.argv.includes("--register") || guildArg;
  if (!wantsRegister) return;
  const app = await api("GET", "/oauth2/applications/@me");
  cachedAppId = app.id;
  if (guildArg && process.env.DATA_DIR && !process.argv.some((a) => a.startsWith("--register-guild="))) {
    // 2号店など、botが入っている全サーバーにコマンド登録する
    const guilds = (await api("GET", "/users/@me/guilds")).filter(g=>isShopGuild(g.id));
    await Promise.all(guilds.map(async (g) => {
      try { await registerGuildCommands(g.id); }
      catch (e) { console.error("コマンド登録失敗 " + g.id + ": " + e.message); }
    }));
    console.log("コマンド登録OK（" + guilds.length + "サーバー）");
    return;
  }
  const route = guildArg
    ? "/applications/" + app.id + "/guilds/" + guildArg.split("=")[1] + "/commands"
    : "/applications/" + app.id + "/commands";
  await api("PUT", route, COMMANDS);
  console.log(
    guildArg
      ? "コマンド登録OK（そのサーバーですぐ使えるよ）"
      : "コマンド登録OK（全体反映まで最大1時間くらいかかることがあるよ）"
  );
}

async function replyInteraction(d, data) {
  if (d && d.__testControl) { d.__testReply = data; return; }
  const body=Object.assign({ flags: 64, allowed_mentions:{parse:[]} }, data);
  if(typeof body.content==="string"&&body.content.length>2000) body.content=body.content.slice(0,1990)+"…";
  // 先に defer 済み（順番待ちの間に3秒を過ぎないよう先に応答した分）は、
  // callbackをもう一度打たず、元の応答を編集して結果を出す。
  if(d&&(d.__deferred||d.__replied)){
    await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original",
      interactionEditBody(body));
    d.__replied=true;
    return;
  }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 4, data: body });
  if(d) d.__replied=true;
}

async function handleDeleteAllChannels(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const exclude = new Set(
    String(opts.exclude || "").split(",").map((s) => s.trim()).filter(Boolean)
  );
  const dryRun = opts.dry_run === true;
  const guildId = d.guild_id;
  if (!guildId) {
    await replyInteraction(d, { content: "サーバー内で実行してね。" });
    return;
  }
  let channels;
  try {
    channels = await api("GET", "/guilds/" + guildId + "/channels");
  } catch (e) {
    await replyInteraction(d, { content: "チャンネル一覧の取得に失敗: " + e.message });
    return;
  }
  const targets = channels.filter((c) => !exclude.has(c.id) && !isProtectedChannel(c, guildId));
  const list = targets.slice(0, 30).map((c) => "- " + c.name).join("\n");
  const more = targets.length > 30 ? "\n…ほか" + (targets.length - 30) + "個" : "";
  if (dryRun) {
    await replyInteraction(d, {
      content: "dry-run: 対象は" + targets.length + "個だよ（除外" + exclude.size + "件）\n" + list + more,
    });
    return;
  }
  const key = Math.random().toString(36).slice(2, 10);
  pendingDeletes.set(key, {
    guildId,
    channelIds: targets.map((c) => c.id),
    userId: d.member && d.member.user ? d.member.user.id : null,
    expires: Date.now() + 5 * 60 * 1000,
  });
  await replyInteraction(d, {
    content: "本当に" + targets.length + "個のチャンネルを全部消す？ 戻せないよ。\n" + list + more,
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 4, label: "全部消す", custom_id: "delch:" + key },
          { type: 2, style: 2, label: "やめる", custom_id: "delch-cancel:" + key },
        ],
      },
    ],
  });
}

async function handleDeleteConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("delch-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingDeletes.get(key);
  pendingDeletes.delete(key);
  if (isCancel) {
    await replyInteraction(d, { content: "キャンセルしたよ。" });
    return;
  }
  if (!pending || pending.expires < Date.now()) {
    await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" });
    return;
  }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) {
    await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" });
    return;
  }
  await replyInteraction(d, { content: pending.channelIds.length + "個の削除を開始するよ…" });
  let done = 0;
  let failed = 0;
  for (const id of pending.channelIds) {
    try {
      await api("DELETE", "/channels/" + id);
      done++;
    } catch (e) {
      failed++;
      console.error("削除失敗 " + id + ": " + e.message);
      if (String(e.message).includes("429")) await sleep(5000);
    }
    await sleep(800);
  }
  console.log("チャンネル一括削除完了: 成功" + done + " / 失敗" + failed);
}





const BOARD_FILE = path.join(DATA_DIR, "board.json");
let boardState = { counters: {} };
try { const b=JSON.parse(fs.readFileSync(BOARD_FILE, "utf8")); if(b&&typeof b==="object"&&b.counters&&typeof b.counters==="object") boardState=b; } catch (e) { /* 初回 */ }
function saveJsonAtomic(file,obj){ const tmp=file+".tmp-"+process.pid; fs.writeFileSync(tmp,JSON.stringify(obj)); fs.renameSync(tmp,file); }
function saveBoard() { try { saveJsonAtomic(BOARD_FILE,boardState); } catch (e) { console.error("board保存失敗:", e.message); } }
const boardCooldown = new Map();
async function boardTargetOk(d, channelId){
  if(!/^\d+$/.test(String(channelId||""))) return false;
  try{ const ch=await api("GET","/channels/"+channelId);
    return String(ch.guild_id||"")===String(d.guild_id||"") && [0,5].includes(ch.type) && !isProtectedChannel(ch,d.guild_id);
  }catch(e){ return false; }
}
async function handleBoardPanel(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  if(!(await boardTargetOk(d, opts.channel_id))){ await replyInteraction(d,{content:"投稿先はこのサーバーの通常チャンネルだけ指定できるよ（保護チャンネルは不可）。"}); return; }
  try {
    await postPanelReplacing(d.channel_id, panelContainerBody(
      "掲示板\n\n下のボタンから書き込めます。",
      [{ type: 1, components: [{ type: 2, style: 1, label: "匿名", custom_id: "board_write:anon:" + String(opts.channel_id) }, { type: 2, style: 2, label: "非匿名", custom_id: "board_write:named:" + String(opts.channel_id) }] }]
    ), {customIds:["board_write:anon:"+String(opts.channel_id),"board_write:named:"+String(opts.channel_id)]});
    await replyInteraction(d, { content: "掲示板パネルを投稿したよ。" });
  } catch (e) { await replyInteraction(d, { content: "投稿に失敗: " + e.message }); }
}
async function handleBoardWriteButton(d) {
  const parts = String(d.data.custom_id).split(":");
  const mode = parts[1] === "named" ? "named" : "anon";
  const channelId = parts[2] || parts[1];
  const comps = mode === "named"
    ? [{ type: 1, components: [{ type: 4, custom_id: "board_name", label: "名前", style: 1, required: true, max_length: 50 }] }, { type: 1, components: [{ type: 4, custom_id: "board_body", label: "本文", style: 2, required: true, max_length: 1500 }] }, { type: 18, label: "画像（省略可）", component: { type: 19, custom_id: "board_image", required: false, min_values: 0, max_values: 4, file_types: ["image"] } }]
    : [{ type: 1, components: [{ type: 4, custom_id: "board_body", label: "本文", style: 2, required: true, max_length: 1500 }] }, { type: 18, label: "画像（省略可）", component: { type: 19, custom_id: "board_image", required: false, min_values: 0, max_values: 4, file_types: ["image"] } }];
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 9,
    data: {
      custom_id: "board_modal:" + mode + ":" + channelId,
      title: "掲示板に書き込む",
      components: comps,
    },
  });
}
async function handleBoardModal(d) {
  const mparts = String(d.data.custom_id).split(":");
  const mode = mparts[1] === "named" ? "named" : "anon";
  const channelId = mparts[2] || mparts[1];
  const fields = {};
  for (const row of (d.data.components || [])) {
    if (row.component) fields[row.component.custom_id] = row.component.values || row.component.value || "";
    for (const c of (row.components || [])) fields[c.custom_id] = c.values || c.value || "";
  }
  const attachments = (d.data.resolved && d.data.resolved.attachments) || {};
  const imageUrls = (Array.isArray(fields.board_image) ? fields.board_image : []).map((id) => attachments[id] && attachments[id].url).filter(Boolean);
  if(!(await boardTargetOk(d, channelId))){ await replyInteraction(d,{content:"この掲示板の投稿先は使えません。運営にご連絡ください。"}); return; }
  const boardUid=d.member&&d.member.user?d.member.user.id:(d.user&&d.user.id);
  if(boardUid && Date.now()-(boardCooldown.get(boardUid)||0)<30000){ await replyInteraction(d,{content:"掲示板は30秒に1回までです。少しお待ちください。"}); return; }
  if(boardUid) boardCooldown.set(boardUid,Date.now());
  const name = (mode === "named" ? (String(fields.board_name || "").trim() || "名無し") : "名無し").slice(0,50);
  const body = String(fields.board_body || "").trim();
  if (!body) { await replyInteraction(d, { content: "本文が空です。" }); return; }
  boardState.counters[channelId] = (boardState.counters[channelId] || 0) + 1;
  const num = boardState.counters[channelId];
  saveBoard();
  try {
    const prevId = boardState.lastMessage && boardState.lastMessage[channelId];
    const posted = await api("POST", "/channels/" + channelId + "/messages", {
      content: "**" + num + " 名前：" + name + "**\n" + body + (imageUrls.length ? "\n" + imageUrls.join("\n") : ""),
      allowed_mentions: { parse: [] },
      components: [{ type: 1, components: [{ type: 2, style: 1, label: "匿名", custom_id: "board_write:anon:" + channelId }, { type: 2, style: 2, label: "非匿名", custom_id: "board_write:named:" + channelId }] }],
    });
    if (!boardState.lastMessage) boardState.lastMessage = {};
    boardState.lastMessage[channelId] = posted.id;
    saveBoard();
    if (prevId) { try { await api("PATCH", "/channels/" + channelId + "/messages/" + prevId, { components: [] }); } catch (e) { /* ignore */ } }
    await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 6 });
    try { await api("DELETE", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original"); } catch (e) { /* ignore */ }
  } catch (e) { await replyInteraction(d, { content: "投稿に失敗: " + e.message }); }
}


const pendingNukes = new Map();
async function handleNuke(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  try{ const ch=await api("GET","/channels/"+d.channel_id); if(isProtectedChannel(ch,d.guild_id)){ await replyInteraction(d,{content:"このチャンネルは保護対象だからnukeできないよ。"}); return; } }catch(e){}
  const key = Math.random().toString(36).slice(2, 10);
  pendingNukes.set(key, { channelId: d.channel_id, userId: d.member && d.member.user ? d.member.user.id : null, expires: Date.now() + 5 * 60 * 1000 });
  await replyInteraction(d, {
    content: "本当にこのチャンネルのメッセージを全部消す？ 戻せないよ。",
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "全部消す", custom_id: "nuke:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "nuke-cancel:" + key },
    ] }],
  });
}
async function handleNukeConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("nuke-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingNukes.get(key);
  pendingNukes.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!pending || pending.expires < Date.now()) { await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) { await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" }); return; }
  await replyInteraction(d, { content: "削除を開始するよ…" });
  let done = 0;
  for (;;) {
    let msgs;
    try { msgs = await api("GET", "/channels/" + pending.channelId + "/messages?limit=100"); }
    catch (e) { console.error("nuke取得失敗:", e.message); break; }
    if (!msgs.length) break;
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const bulk = msgs.filter((m) => new Date(m.timestamp).getTime() > cutoff);
    const old = msgs.filter((m) => new Date(m.timestamp).getTime() <= cutoff);
    if (bulk.length >= 2) {
      try { await api("POST", "/channels/" + pending.channelId + "/messages/bulk-delete", { messages: bulk.map((m) => m.id) }); done += bulk.length; }
      catch (e) { console.error("bulk-delete失敗:", e.message); break; }
    } else if (bulk.length === 1) {
      try { await api("DELETE", "/channels/" + pending.channelId + "/messages/" + bulk[0].id); done++; } catch (e) { break; }
    }
    for (const m of old) {
      try { await api("DELETE", "/channels/" + pending.channelId + "/messages/" + m.id); done++; } catch (e) { /* ignore */ }
      await sleep(800);
    }
    await sleep(1000);
  }
  console.log("nuke完了: " + done + "件削除");
}


const pendingReplace = new Map();
async function handleReplaceOwnerPosts(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const channelId = String(opts.channel_id || d.channel_id);
  try{ const tch=await api("GET","/channels/"+channelId); if(String(tch.guild_id||"")!==String(d.guild_id)){ await replyInteraction(d,{content:"このサーバーのチャンネルだけ指定できるよ。"}); return; } }
  catch(e){ await replyInteraction(d,{content:"チャンネルが見つからなかったよ。"}); return; }
  let guild;
  try { guild = await api("GET", "/guilds/" + d.guild_id); }
  catch (e) { await replyInteraction(d, { content: "取得に失敗: " + e.message }); return; }
  const key = Math.random().toString(36).slice(2, 10);
  pendingReplace.set(key, { channelId, ownerId: guild.owner_id, userId: d.member && d.member.user ? d.member.user.id : null, expires: Date.now() + 5 * 60 * 1000 });
  await replyInteraction(d, {
    content: "このチャンネルの鯖主の投稿を全部、bot投稿に置き換えて元の投稿を消す？",
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "置き換える", custom_id: "replace:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "replace-cancel:" + key },
    ] }],
  });
}
async function handleReplaceConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("replace-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingReplace.get(key);
  pendingReplace.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!pending || pending.expires < Date.now()) { await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) { await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" }); return; }
  await replyInteraction(d, { content: "置き換えを開始するよ…" });
  const all = [];
  let before = null;
  for (;;) {
    const route = "/channels/" + pending.channelId + "/messages?limit=100" + (before ? "&before=" + before : "");
    let msgs;
    try { msgs = await api("GET", route); } catch (e) { console.error("replace取得失敗:", e.message); break; }
    if (!msgs.length) break;
    all.push(...msgs);
    before = msgs[msgs.length - 1].id;
    if (msgs.length < 100) break;
    await sleep(500);
  }
  const targets = all.filter((m) => m.author && m.author.id === pending.ownerId).reverse();
  let done = 0;
  for (const m of targets) {
    const urls = (m.attachments || []).map((a) => a.url);
    const content = [m.content || "", ...urls].filter(Boolean).join("\n").slice(0, 2000);
    if (!content) continue;
    try {
      await api("POST", "/channels/" + pending.channelId + "/messages", { content, allowed_mentions: { parse: [] } });
      await api("DELETE", "/channels/" + pending.channelId + "/messages/" + m.id);
      done++;
    } catch (e) { console.error("replace失敗:", e.message); }
    await sleep(800);
  }
  console.log("置き換え完了: " + done + "件");
}


async function handleBackupServer(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 5, data: { flags: 64 } });
  try {
    const guild = await api("GET", "/guilds/" + d.guild_id);
    const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
    const roles = await api("GET", "/guilds/" + d.guild_id + "/roles");
    const emojis = await api("GET", "/guilds/" + d.guild_id + "/emojis");
    const backup = {
      backedUpAt: new Date().toISOString(),
      guild: { id: guild.id, name: guild.name, ownerId: guild.owner_id, icon: guild.icon },
      roles: roles.map((r) => ({ id: r.id, name: r.name, color: r.color, position: r.position, permissions: r.permissions, mentionable: r.mentionable, hoist: r.hoist })),
      channels: channels.map((c) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parent_id, position: c.position, topic: c.topic || null, permissionOverwrites: c.permission_overwrites || [] })),
      emojis: emojis.map((e) => ({ id: e.id, name: e.name, animated: !!e.animated })),
    };
    backup.messages = {};
    for (const c of channels.filter((x) => x.type === 0)) {
      const all = [];
      let before = null;
      for (;;) {
        const route = "/channels/" + c.id + "/messages?limit=100" + (before ? "&before=" + before : "");
        let msgs;
        try { msgs = await api("GET", route); } catch (e) { break; }
        if (!msgs.length) break;
        all.push(...msgs);
        before = msgs[msgs.length - 1].id;
        if (msgs.length < 100) break;
        await sleep(500);
      }
      backup.messages[c.id] = all.reverse().map((m) => ({ id: m.id, authorId: m.author ? m.author.id : null, authorName: m.author ? m.author.username : null, content: messageText(m), attachments: (m.attachments || []).map((a) => a.url), timestamp: m.timestamp }));
    }
    const file = path.join(DATA_DIR, "backup-" + d.guild_id + ".json");
    fs.writeFileSync(file, JSON.stringify(backup, null, 2));
    await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", { content: "バックアップを保存したよ: backup-" + d.guild_id + ".json（チャンネル" + channels.length + "個、ロール" + roles.length + "個、絵文字" + emojis.length + "個）" });
  } catch (e) { try { await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", { content: "バックアップに失敗: " + e.message }); } catch (e2) { /* ignore */ } }
}


const pendingRestores = new Map();
async function handleRestoreServer(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const file = path.join(DATA_DIR, "backup-" + d.guild_id + ".json");
  if (!fs.existsSync(file)) { await replyInteraction(d, { content: "バックアップファイルがないよ。先に /backup-server を実行してね。" }); return; }
  const key = Math.random().toString(36).slice(2, 10);
  pendingRestores.set(key, { guildId: d.guild_id, userId: d.member && d.member.user ? d.member.user.id : null, expires: Date.now() + 5 * 60 * 1000 });
  await replyInteraction(d, {
    content: "バックアップから復元する？ 既にあるチャンネルはそのままで、足りない分を作るよ。",
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "復元する", custom_id: "restore:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "restore-cancel:" + key },
    ] }],
  });
}
async function handleRestoreConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("restore-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingRestores.get(key);
  pendingRestores.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!pending || pending.expires < Date.now()) { await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) { await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" }); return; }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 5, data: { flags: 64 } });
  try {
    const backup = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "backup-" + pending.guildId + ".json"), "utf8"));
    const existingRoles = await api("GET", "/guilds/" + pending.guildId + "/roles");
    const roleMap = {};
    for (const r of backup.roles) {
      const found = existingRoles.find((x) => x.name === r.name);
      if (found) { roleMap[r.id] = found.id; continue; }
      if (r.name === "@everyone") { roleMap[r.id] = pending.guildId; continue; }
      try {
        const created = await api("POST", "/guilds/" + pending.guildId + "/roles", { name: r.name, color: r.color, permissions: r.permissions, mentionable: r.mentionable, hoist: r.hoist });
        roleMap[r.id] = created.id;
      } catch (e) { console.error("ロール復元失敗 " + r.name + ": " + e.message); }
      await sleep(500);
    }
    const existing = await api("GET", "/guilds/" + pending.guildId + "/channels");
    const channelMap = {};
    const sorted = [...backup.channels].sort((a, b) => (a.type === 4 ? 0 : 1) - (b.type === 4 ? 0 : 1) || a.position - b.position);
    let made = 0;
    for (const c of sorted) {
      const found = existing.find((x) => bareChannelName(x.name) === bareChannelName(c.name) && x.type === c.type);
      if (found) { channelMap[c.id] = found.id; continue; }
      const overwrites = (c.permissionOverwrites || []).map((o) => ({ id: o.type === 0 ? (roleMap[o.id] || o.id) : o.id, type: o.type, allow: o.allow, deny: o.deny }));
      const body = { name: c.name, type: c.type, permission_overwrites: overwrites };
      if (c.parentId && channelMap[c.parentId]) body.parent_id = channelMap[c.parentId];
      if (c.topic) body.topic = c.topic;
      try {
        const created = await api("POST", "/guilds/" + pending.guildId + "/channels", body);
        channelMap[c.id] = created.id;
        made++;
      } catch (e) { console.error("チャンネル復元失敗 " + c.name + ": " + e.message); }
      await sleep(500);
    }
    let posted = 0;
    if (backup.messages) {
      for (const [oldId, msgs] of Object.entries(backup.messages)) {
        const newId = channelMap[oldId];
        if (!newId) continue;
        const wasExisting = existing.some((x) => x.id === newId);
        if (wasExisting) continue;
        for (const m of msgs) {
          const content = [m.content || "", ...(m.attachments || [])].filter(Boolean).join("\n").slice(0, 2000);
          if (!content) continue;
          try { await api("POST", "/channels/" + newId + "/messages", { content, allowed_mentions: { parse: [] } }); posted++; }
          catch (e) { console.error("メッセージ復元失敗:", e.message); }
          await sleep(800);
        }
      }
    }
    await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", { content: "復元完了: チャンネル" + made + "個作成、メッセージ" + posted + "件投稿したよ。" });
  } catch (e) {
    try { await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", { content: "復元に失敗: " + e.message }); } catch (e2) { /* ignore */ }
  }
}


async function handleJoinLog(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 5, data: { flags: 64 } });
  try {
    const members = [];
    let after = "0";
    for (;;) {
      const page = await api("GET", "/guilds/" + d.guild_id + "/members?limit=1000&after=" + after);
      if (!page.length) break;
      members.push(...page);
      after = page[page.length - 1].user.id;
      if (page.length < 1000) break;
      await sleep(500);
    }
    members.sort((a, b) => new Date(a.joined_at) - new Date(b.joined_at));
    for (let i = 0; i < members.length; i += 10) {
      const embeds = members.slice(i, i + 10).map((m) => ({
        title: "入室ログ",
        description: "メンバー: <@" + m.user.id + ">\nID: " + m.user.id + "\n入室日: " + String(m.joined_at).slice(0, 10),
        color: 0x57f287,
        thumbnail: m.user.avatar ? { url: "https://cdn.discordapp.com/avatars/" + m.user.id + "/" + m.user.avatar + ".png" } : undefined,
      }));
      await api("POST", "/channels/" + d.channel_id + "/messages", { embeds, allowed_mentions: { parse: [] } });
      await sleep(800);
    }
    await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", { content: "入室ログを投稿したよ（" + members.length + "人）。" });
  } catch (e) {
    try { await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", { content: "入室ログに失敗: " + e.message + "（Server Members Intentが要るかも）" }); } catch (e2) { /* ignore */ }
  }
}

async function handleCreateForum(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  try {
    const body = { name: String(opts.name), type: 15 };
    if (opts.category_id) body.parent_id = String(opts.category_id);
    const ch = await api("POST", "/guilds/" + d.guild_id + "/channels", body);
    await replyInteraction(d, { content: "掲示板を作ったよ: <#" + ch.id + ">" });
  } catch (e) {
    await replyInteraction(d, { content: "作成に失敗: " + e.message + "（サーバーがコミュニティ有効化されてるか確認してね）" });
  }
}


function adminPanelBody(){
  return panelContainerBody(
    panelTextOverride("admin")||"# 👑 運営パネル ✨\n\n> 対応状況の切り替えと、お知らせの投稿を行う運営用パネルです。\n\n## 🟢 対応状況\nボタンで現在の対応状況を切り替えます。両店に反映されます。\n\n## 📢 お知らせ\n両店のお知らせチャンネルへ投稿します。\n\n## 📋 永久更新対象外一覧\n永久更新の対象外になっている商品の一覧を表示します。",
    adminPanelComponents());
}
async function handleAdminPanelUpdate(d){if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
  try{ await patchPanelMessage(d.channel_id,d.message.id,adminPanelBody()); }
  catch(e){ await postPanelReplacing(d.channel_id,adminPanelBody(),PANEL_SPECS.admin); }
  await replyInteraction(d,{content:"運営パネルを更新したよ。"});}
async function handleAdminPanel(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  await postPanelReplacing(d.channel_id, adminPanelBody(), PANEL_SPECS.admin);
  await replyInteraction(d, { content: "運営パネルを投稿したよ（古い運営パネルがあれば消したよ）。" });
}
// 起動時に既存の運営パネル（ad-panel内）を最新形へ更新する。無ければ勝手に作らない。
async function ensureAdminPanels(){
  await Promise.all(OWN_SHOP_GUILD_IDS.map((gid)=>withPanelWork("admin-panel:"+gid,async()=>{
    try{
      // 保存済みパネル本文が今の本文と同じなら、チャンネル探索も編集もしない。
      const savedAdminId=vending.config&&vending.config.adminPanels&&vending.config.adminPanels[gid];
      const hashStore=panelHashStore();
      if(savedAdminId&&hashStore&&hashStore[String(savedAdminId)]===panelBodyHash(adminPanelBody())) return;
      const ad=await findShopChannel(gid,"ad-panel");
      if(!ad){ console.error("ad-panelが見つからない: "+gid); return; }
      const msgs=await api("GET","/channels/"+ad.id+"/messages?limit=50");
      const mine=(Array.isArray(msgs)?msgs:[]).find(m=>isPanelMessage(m,PANEL_SPECS.admin));
      if(!mine){ console.error("運営パネルが見つからない: "+gid); return; }
      try{ await patchPanelMessage(ad.id,mine.id,adminPanelBody(),{skipIfUnchanged:true,existing:true}); }
      catch(e){
        const posted=await api("POST","/channels/"+ad.id+"/messages",adminPanelBody());
        await api("DELETE","/channels/"+ad.id+"/messages/"+mine.id).catch(()=>{});
        await deleteOldPanels(ad.id,[posted.id],PANEL_SPECS.admin);
        if(!vending.config.adminPanels||typeof vending.config.adminPanels!=="object") vending.config.adminPanels={};
        vending.config.adminPanels[gid]=posted.id; saveVending();
        console.log("運営パネル再設置: "+gid+" "+ad.id);
        return;
      }
      await deleteOldPanels(ad.id,[mine.id],PANEL_SPECS.admin);
      if(!vending.config.adminPanels||typeof vending.config.adminPanels!=="object") vending.config.adminPanels={};
      vending.config.adminPanels[gid]=mine.id; saveVending();
      console.log("運営パネル更新: "+gid+" "+ad.id);
    }catch(e){ console.error("運営パネル更新失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
async function handlePanel(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const order=Object.values(vending.orders||{}).find(o=>o&&String(o.channelId)===String(d.channel_id)&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id));
  const ticket=supportTicketStore()[d.channel_id];
  const isSupportTicket=!!(ticket&&!ticket.closedAt&&String(ticket.guildId)===String(d.guild_id));
  // 本人にだけ見える形で先に返す。古い公開パネルが残っていれば後から消す。
  await replyInteraction(d, panelCommandReplyData(order,isSupportTicket));
  await deleteOldPanels(d.channel_id, [], PANEL_SPECS.guide);
}
const announcementRecent=new Map();
const supportStatusRecent=new Map();
async function handleAdminAnnouncement(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  if (!ANNOUNCEMENT_TARGETS.some((t) => t.guildId === String(d.guild_id || ""))) {
    await replyInteraction(d, { content: "お知らせは本店か2号店の運営パネルから送ってね。" }); return;
  }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 9, data: {
    custom_id: "admin-announcement-modal", title: "お知らせを送信",
    components: [{ type: 1, components: [{
      type: 4, custom_id: "text", label: "お知らせ文（本店・2号店へ送信）", style: 2,
      required: true, min_length: 1, max_length: ANNOUNCEMENT_MAX_LENGTH,
      placeholder: "文字装飾してお知らせ文を入力（枠入りパネル＋@everyoneで送信）",
    }] }],
  } });
}
async function handleAdminAnnouncementModal(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  if (!ANNOUNCEMENT_TARGETS.some((t) => t.guildId === String(d.guild_id || ""))) {
    await replyInteraction(d, { content: "お知らせは本店か2号店の運営パネルから送ってね。" }); return;
  }
  const values = {};
  for (const row of (d.data.components || [])) {
    if (row.component) values[row.component.custom_id] = row.component.value;
    for (const c of (row.components || [])) values[c.custom_id] = c.value;
  }
  const checked = validateAnnouncementText(values.text);
  if (!checked.ok) { await replyInteraction(d, { content: checked.error }); return; }
  const annUid=d.member&&d.member.user?d.member.user.id:"";
  const annKey=annUid+"|"+checked.text;
  if(Date.now()-(announcementRecent.get(annKey)||0)<60000){ await replyInteraction(d,{content:"同じお知らせを直前に送ったよ。二重送信を防ぐため止めたよ。"}); return; }
  announcementRecent.set(annKey,Date.now());
  for(const [k,t] of announcementRecent) if(Date.now()-t>10*60*1000) announcementRecent.delete(k);
  await deferInteraction(d);
  const results = await Promise.allSettled(ANNOUNCEMENT_TARGETS.map((target) =>
    api("POST", "/channels/" + target.channelId + "/messages", announcementPanelBody(checked.text))
  ));
  const lines = results.map((result, i) => {
    const target = ANNOUNCEMENT_TARGETS[i];
    return result.status === "fulfilled"
      ? "✅ " + target.storeName + "のお知らせチャンネルへ投稿したよ。"
      : "❌ " + target.storeName + "への投稿に失敗したよ: " + String(result.reason && result.reason.message || result.reason || "不明なエラー").slice(0, 300);
  });
  await editDeferred(d, lines.join("\n"));
}
async function handleAdminSupportStatus(d, key) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  if (!SUPPORT_STATUS_TARGETS.some((t) => t.guildId === String(d.guild_id || ""))) {
    await replyInteraction(d, { content: "対応状況は本店か2号店の運営パネルから送ってね。" }); return;
  }
  const content = SUPPORT_STATUS_MESSAGES[key];
  if (!content) { await replyInteraction(d, { content: "対応状況の種類が分からなかったよ。" }); return; }
  const ssUid=d.member&&d.member.user?d.member.user.id:"";
  if(Date.now()-(supportStatusRecent.get(ssUid+"|"+key)||0)<15000){ await replyInteraction(d,{content:"同じ対応状況を直前に送ったよ。少し待ってね。"}); return; }
  supportStatusRecent.set(ssUid+"|"+key,Date.now());
  await deferInteraction(d);
  normalizeVending();
  vending.config.supportStatus = { key, updatedAt: new Date().toISOString() };
  saveVending();
  let panelOk = true;
  try { await vendingRefreshPanel(); } catch (e) { panelOk = false; console.error("対応状況の自販機パネル更新に失敗:", e.message); }
  const results = await Promise.allSettled(SUPPORT_STATUS_TARGETS.map((target) =>
    api("POST", "/channels/" + target.channelId + "/messages", supportStatusPanelBody(content))
  ));
  const lines = results.map((result, i) => {
    const target = SUPPORT_STATUS_TARGETS[i];
    return result.status === "fulfilled"
      ? "✅ " + target.storeName + "の対応状況チャンネルへ投稿したよ。"
      : "❌ " + target.storeName + "への投稿に失敗したよ: " + String(result.reason && result.reason.message || result.reason || "不明なエラー").slice(0, 300);
  });
  try {
    await api("POST", "/channels/" + DEV_SUPPORT_STATUS.controlChannelId + "/messages", {
      content: "<@" + DEV_SUPPORT_STATUS.devBotId + "> DEV_CONTROL_V1 " + JSON.stringify({ action: "support-status-panel", channelId: DEV_SUPPORT_STATUS.channelId, content }),
      allowed_mentions: { users: [DEV_SUPPORT_STATUS.devBotId], parse: [] },
    });
    lines.push("✅ dev鯖の対応状況チャンネルへ投稿したよ。");
  } catch (e) { lines.push("❌ dev鯖への投稿に失敗したよ: " + String(e.message || e).slice(0, 300)); }
  try {
    await relayEggSupportStatus(content);
    lines.push("✅ 卵の対応状況パネルへ反映したよ。");
  } catch (e) { lines.push("❌ 卵への反映に失敗したよ: " + String(e.message || e).slice(0, 300)); }
  lines.push(panelOk ? "✅ 自販機パネルにも反映したよ。" : "⚠️ 自販機パネルの更新に失敗したよ。");
  await editDeferred(d, lines.join("\n"));
}
async function handleListChannels(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  let channels;
  try { channels = await api("GET", "/guilds/" + d.guild_id + "/channels"); }
  catch (e) { await replyInteraction(d, { content: "取得に失敗: " + e.message }); return; }
  const targets = channels.filter((c) => c.parent_id === String(opts.category_id)).sort((a, b) => a.position - b.position);
  if (!targets.length) { await replyInteraction(d, { content: "そのカテゴリにチャンネルはないよ。" }); return; }
  const lines = targets.map((c) => c.name + " " + c.id);
  await replyInteraction(d, { content: "```\n" + lines.join("\n").slice(0, 1800) + "\n```" });
}

const pendingEmojiDeletes = new Map();
async function handleDeleteAllEmojis(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  let emojis;
  try { emojis = await api("GET", "/guilds/" + d.guild_id + "/emojis"); }
  catch (e) { await replyInteraction(d, { content: "絵文字一覧の取得に失敗: " + e.message }); return; }
  if (!emojis.length) { await replyInteraction(d, { content: "カスタム絵文字はないよ。" }); return; }
  const key = Math.random().toString(36).slice(2, 10);
  pendingEmojiDeletes.set(key, { guildId: d.guild_id, emojiIds: emojis.map((e) => e.id), userId: d.member && d.member.user ? d.member.user.id : null, expires: Date.now() + 5 * 60 * 1000 });
  const list = emojis.slice(0, 30).map((e) => "- :" + e.name + ":").join("\n");
  const more = emojis.length > 30 ? "\n…ほか" + (emojis.length - 30) + "個" : "";
  await replyInteraction(d, {
    content: "本当に" + emojis.length + "個のカスタム絵文字を全部消す？ 戻せないよ。\n" + list + more,
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "全部消す", custom_id: "delemoji:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "delemoji-cancel:" + key },
    ] }],
  });
}
async function handleDeleteEmojiConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("delemoji-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingEmojiDeletes.get(key);
  pendingEmojiDeletes.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!pending || pending.expires < Date.now()) { await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) { await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" }); return; }
  await replyInteraction(d, { content: pending.emojiIds.length + "個の削除を開始するよ…" });
  let done = 0, failed = 0;
  for (const id of pending.emojiIds) {
    try { await api("DELETE", "/guilds/" + pending.guildId + "/emojis/" + id); done++; }
    catch (e) { failed++; console.error("絵文字削除失敗 " + id + ": " + e.message); if (String(e.message).includes("429")) await sleep(5000); }
    await sleep(800);
  }
  console.log("絵文字一括削除完了: 成功" + done + " / 失敗" + failed);
}

// ショップ鯖の初期構成。Unify（商品・実績）/ Ticket Tool（チケット）/ Invite Tracker（招待特典）を置く場所を想定。
const SHOP_LAYOUT = [
  { category: "✨welcome✨", channels: ["利用規約", "招待イベント", "詐欺・迷惑報告-scam-report", "出入口-joinlog", "ロール付与-roll", "格安販売-cheap", "購入お問い合わせ-support", "対応状況-support-status", "実績ロール申請", "bot導入-setup", "コミュニティ-community", "仲介ランキング表", "支援", "常設イベント"] },
  { category: "――― Information ―――", channels: ["お知らせ", "商品説明", "実績", "vipロール販売"] },
  { category: "――― free ―――", channels: ["雑談", "詐欺報告"] },
  { category: "🤝Vouch🤝", channels: ["実績review", "自販機実績vd", "換金実績exc", "仲介実績-vouch", "相互実績mutual"] },
  { category: "💰🛒マーケット🛒💰", channels: ["販売ルール-rules", "自由販売-free-market", "ltcその他換金-etc", "アカウント販売-acc"] },
  { category: "運営", private: true, channels: ["運営チャット", "注文ログ", "売上メモ"] },
];

async function deferInteraction(d) {
  if (d && d.__testControl) return;
  if (d && (d.__deferred || d.__replied)) return;
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 5,
    data: { flags: 64 },
  });
  if (d) d.__deferred = true;
}

async function editDeferred(d, content) {
  if (d && d.__testControl) { d.__testReply = { content }; return; }
  if (d && !d.__deferred && !d.__replied) await deferInteraction(d);
  await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", {
    content:String(content).slice(0,2000), allowed_mentions:{parse:[]},
  });
  if (d) d.__replied = true;
}
// 状態レーンで順番待ちする操作は、先に応答（defer）してから並ぶ。
// 待ちが長くても「Unknown interaction」にならず、結果は編集で出る。
async function withDeferredInteraction(d, fn) {
  if (d && !d.__testControl) { try { await deferInteraction(d); } catch (e) {} }
  return withVendingLock(fn);
}

async function handleSetupShop(d) {
  if (!(await requireAdmin(d))) return;
  const guildId = d.guild_id;
  if (!guildId) {
    await replyInteraction(d, { content: "サーバー内で実行してね。" });
    return;
  }
  await deferInteraction(d);
  const existing = await api("GET", "/guilds/" + guildId + "/channels");
  const byName = new Map(existing.map((c) => [c.type + ":" + c.name, c]));
  const privateOverwrites = [{ id: guildId, type: 0, deny: "1024" }]; // @everyone: VIEW_CHANNEL拒否
  let created = 0;
  let skipped = 0;
  const lines = [];
  for (const group of SHOP_LAYOUT) {
    let cat = byName.get("4:" + group.category);
    if (!cat) {
      cat = await api("POST", "/guilds/" + guildId + "/channels", {
        name: group.category,
        type: 4,
        permission_overwrites: group.private ? privateOverwrites : undefined,
      });
      created++;
      await sleep(400);
    } else {
      skipped++;
    }
    lines.push("【" + group.category + "】");
    for (const name of group.channels) {
      const found = existing.find((c) => c.type === 0 && bareChannelName(c.name) === bareChannelName(name));
      if (found) {
        skipped++;
        lines.push("- #" + name + "（既にあるのでスキップ）");
        continue;
      }
      await api("POST", "/guilds/" + guildId + "/channels", {
        name,
        type: 0,
        parent_id: cat.id,
        permission_overwrites: group.private ? privateOverwrites : undefined,
      });
      created++;
      lines.push("- #" + name);
      await sleep(400);
    }
  }
  await editDeferred(
    d,
    "ショップ鯖の初期構成を作ったよ（作成" + created + "個 / スキップ" + skipped + "個）\n" +
      lines.join("\n") +
      "\n\n次は #購入お問い合わせ-support にTicket Toolのパネルを置いてね。"
  );
}

async function getOrCreateVerifyRole(guildId) {
  const roles = await api("GET", "/guilds/" + guildId + "/roles");
  let role = roles.find((r) => r.name === "認証済み") || roles.find((r) => r.name === "客");
  if (!role) {
    role = await api("POST", "/guilds/" + guildId + "/roles", { name: "認証済み", color: 0x7B6DC5, mentionable: false });
  }
  return role;
}

// 権限ビット
const PERM_VIEW = 1024n;
const PERM_SEND = 2048n;
const PERM_SPEAK = 2097152n; // 1<<21
const PERM_CREATE_PUBLIC_THREADS = 34359738368n; // 1<<35
const PERM_CREATE_PRIVATE_THREADS = 68719476736n; // 1<<36
const PERM_SEND_IN_THREADS = 274877906944n; // 1<<38
const PERM_TALK = PERM_SEND | PERM_CREATE_PUBLIC_THREADS | PERM_CREATE_PRIVATE_THREADS | PERM_SEND_IN_THREADS;

// 客ロールに絶対に見せないカテゴリ／チャンネル
const PRIVATE_CATEGORY_NAMES = new Set(["運営", "チケット", "購入者専用"]);
const PRIVATE_CHANNEL_NAMES = new Set(["運営チャット", "注文ログ", "売上メモ", "moderator-only"]);

function cloneOverwrites(ch) {
  return (ch.permission_overwrites || []).map((o) => ({ id: o.id, type: o.type, allow: String(o.allow), deny: String(o.deny) }));
}

// 既存の上書きを消さずに、指定ビットだけ allow/deny に寄せる
function mergeOverwrite(overwrites, id, allowBits, denyBits) {
  let ow = overwrites.find((o) => o.id === id);
  if (!ow) { ow = { id, type: 0, allow: "0", deny: "0" }; overwrites.push(ow); }
  let allow = BigInt(ow.allow), deny = BigInt(ow.deny);
  allow = (allow | allowBits) & ~denyBits;
  deny = (deny | denyBits) & ~allowBits;
  ow.allow = String(allow); ow.deny = String(deny);
  return overwrites;
}

function isPrivateChannel(ch, channels) {
  if (ch.type === 4) return PRIVATE_CATEGORY_NAMES.has(bareChannelName(ch.name));
  if (PRIVATE_CHANNEL_NAMES.has(bareChannelName(ch.name))) return true;
  const parent = channels.find((c) => c.id === ch.parent_id);
  return !!(parent && PRIVATE_CATEGORY_NAMES.has(bareChannelName(parent.name)));
}

// もともと非公開だったチャンネルか（@everyone が見えず、客ロールにも閲覧許可が付いていない）
function wasPrivateBefore(ch, guildId, roleId) {
  const everyone = (ch.permission_overwrites || []).find((o) => o.id === guildId);
  if (!everyone || !(BigInt(everyone.deny) & PERM_VIEW)) return false;
  const roleOw = (ch.permission_overwrites || []).find((o) => o.id === roleId);
  return !(roleOw && (BigInt(roleOw.allow) & PERM_VIEW));
}

async function handleSetupVerify(d) {
  if (!(await requireAdmin(d))) return;
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  if (String(guildId)!==MAIN_GUILD_ID) { await replyInteraction(d, { content: "この設定は本店専用だよ。" }); return; }
  await deferInteraction(d);
  const role = await getOrCreateVerifyRole(guildId);
  let channels = await api("GET", "/guilds/" + guildId + "/channels");
  let verifyCh = channels.find((c) => c.type === 0 && bareChannelName(c.name) === "認証");
  if (!verifyCh) {
    verifyCh = await api("POST", "/guilds/" + guildId + "/channels", { name: "認証", type: 0, position: 0 });
    channels.push(verifyCh);
  }
  let changed = 0;
  let keptPrivate = 0;
  let skipped = 0;
  for (const ch of channels) {
    // /setup-talk と同じく、指定カテゴリとその中は一切触らない。
    if (TALK_SKIP_CATEGORY_IDS.has(ch.id) || TALK_SKIP_CATEGORY_IDS.has(ch.parent_id)) {
      skipped++;
      continue;
    }
    let overwrites = cloneOverwrites(ch);
    if (ch.id === verifyCh.id) {
      // 認証チャンネルだけは未認証でも見える。発言はさせない。
      mergeOverwrite(overwrites, guildId, PERM_VIEW, PERM_TALK);
      mergeOverwrite(overwrites, role.id, PERM_VIEW, PERM_TALK);
    } else if (isPrivateChannel(ch, channels) || wasPrivateBefore(ch, guildId, role.id)) {
      // 運営・チケット・もともと非公開のチャンネルは客ロールに見せない。
      // 旧版で客ロールに閲覧許可が付いてしまっていた場合もここで剥がす。
      overwrites = overwrites.filter((o) => o.id !== role.id);
      mergeOverwrite(overwrites, guildId, 0n, PERM_VIEW);
      keptPrivate++;
    } else {
      // 公開チャンネル: 未認証は見えず、客ロールだけ見える。
      // /setup-talk で付けた発言拒否など、既存の上書きは消さない。
      mergeOverwrite(overwrites, guildId, 0n, PERM_VIEW);
      mergeOverwrite(overwrites, role.id, PERM_VIEW, 0n);
    }
    try {
      await api("PATCH", "/channels/" + ch.id, { permission_overwrites: overwrites });
      changed++;
    } catch (e) { console.error("権限設定失敗 " + ch.name + ": " + e.message); }
    await sleep(400);
  }
  await editDeferred(d, "認証を設定したよ。ロール「" + role.name + "」を使って、未認証は #認証 だけ見えるようにしたよ（" + changed + "個を設定、運営・チケットなど非公開" + keptPrivate + "個は客ロールからも見えないまま、触らないカテゴリ配下" + skipped + "個はそのまま）。\n次は #認証 で Unify の /verify を打ってね。");
}

// 認証案内と認証手順・認証ボタンを1枚の枠入りパネルで出す。
// 案内文の装飾は元の投稿そのまま、手順側も見出し・引用・太字で装飾する。
// 文面の再デプロイなし差し替え（panelTextOverride "verify"）は手順側だけに効く。
function verifyPanelBody(){
  return panelContainerBody(
    [VERIFY_GUIDE_TEXT,{separator:true},panelTextOverride("verify")||VERIFY_PANEL_TEXT],
    [{type:1,components:[{type:2,style:1,label:"認証する",custom_id:"verify"}]}]);
}
// 認証チャンネルに1枚パネルだけを残す。別々だった案内パネル・認証パネルや
// 元の通常投稿が残っていれば、新パネルを投稿してから古い分を消す
// （認証ボタンが無い時間を作らない）。既に1枚化済みなら重複投稿しない。
async function ensureVerifyMergedPanel(target,saved){
  const channelId=target.verifyChannelId;
  const msgs=await api("GET","/channels/"+channelId+"/messages?limit=100");
  const candidates=(Array.isArray(msgs)?msgs:[]).filter(m=>
    isPanelMessage(m,PANEL_SPECS.verify)||isPanelMessage(m,PANEL_SPECS.verifyGuide));
  const body=verifyPanelBody();
  const expectedText=panelBodyText(body);
  const existing=candidates.find(m=>((Number(m.flags)||0)&COMPONENTS_V2_FLAG)
    &&panelBodyText(m)===expectedText&&panelBodyCustomIds(m).join(",")==="verify");
  if(existing){
    for(const m of candidates) if(String(m.id)!==String(existing.id))
      await api("DELETE","/channels/"+channelId+"/messages/"+m.id).catch(()=>{});
    rememberPanelHash(existing.id,body);
    return {msg:existing,created:false};
  }
  const posted=await api("POST","/channels/"+channelId+"/messages",body);
  rememberPanelHash(posted.id,body);
  const oldIds=new Set(candidates.map(m=>String(m.id)));
  if(target.verifyTextMessageId) oldIds.add(String(target.verifyTextMessageId));
  if(saved&&saved.verifyGuideMessageId) oldIds.add(String(saved.verifyGuideMessageId));
  if(saved&&saved.verifyMessageId) oldIds.add(String(saved.verifyMessageId));
  oldIds.delete(String(posted.id));
  for(const id of oldIds)
    await api("DELETE","/channels/"+channelId+"/messages/"+id).catch(()=>{});
  return {msg:posted,created:true};
}
// 利用規約を、元の投稿そのままの文面で枠入りパネル（ボタンなし）で出す。
function termsPanelBody(){
  return panelContainerBody(TERMS_TEXT,[]);
}
// 利用規約チャンネルにパネル1枚だけを残す。元の通常投稿が残っていれば、
// 新パネルを投稿してから古い分を消す（規約が無い時間を作らない）。
// 既にパネル化済みで文面も同じなら重複投稿しない。
async function ensureTermsPanel(target,saved){
  const channelId=target.termsChannelId;
  const msgs=await api("GET","/channels/"+channelId+"/messages?limit=100");
  const candidates=(Array.isArray(msgs)?msgs:[]).filter(m=>isPanelMessage(m,PANEL_SPECS.terms));
  const body=termsPanelBody();
  const existing=candidates.find(m=>((Number(m.flags)||0)&COMPONENTS_V2_FLAG)
    &&panelBodyText(m)===TERMS_TEXT&&panelBodyCustomIds(m).length===0);
  if(existing){
    for(const m of candidates) if(String(m.id)!==String(existing.id))
      await api("DELETE","/channels/"+channelId+"/messages/"+m.id).catch(()=>{});
    rememberPanelHash(existing.id,body);
    return {msg:existing,created:false};
  }
  const posted=await api("POST","/channels/"+channelId+"/messages",body);
  rememberPanelHash(posted.id,body);
  const oldIds=new Set(candidates.map(m=>String(m.id)));
  if(saved&&saved.termsMessageId) oldIds.add(String(saved.termsMessageId));
  oldIds.delete(String(posted.id));
  for(const id of oldIds)
    await api("DELETE","/channels/"+channelId+"/messages/"+id).catch(()=>{});
  return {msg:posted,created:true};
}
async function ensureTermsPanels(){
  await Promise.all(SHOP_GUILD_IDS.map((gid)=>withPanelWork("terms-panel:"+gid,async()=>{
    try{
      const target=TERMS_TARGETS[gid]; if(!target) return;
      if(isDeadPanelChannel(target.termsChannelId)) return;
      if(!vending.config) vending.config={};
      if(!isPlainObject(vending.config.termsPanels)) vending.config.termsPanels={};
      const saved=vending.config.termsPanels[gid]||{};
      const tHash=panelHashStore();
      if(saved.termsMessageId&&tHash
        &&tHash[String(saved.termsMessageId)]===panelBodyHash(termsPanelBody())) return;
      const terms=await ensureTermsPanel(target,saved);
      vending.config.termsPanels[gid]={termsChannelId:target.termsChannelId,termsMessageId:terms.msg.id};
      saveVending();
      console.log("利用規約パネル設置: "+gid+" terms="+terms.msg.id);
    }catch(e){ if(e.deadPanel){ pruneDeadPanelRefs(vending,new Set([TERMS_TARGETS[gid].termsChannelId].filter(id=>isDeadPanelChannel(id)))); saveVending(); }
      else if(isApiNotFound(e)){ const cache=new Map();
        const dead=await verifyAndPruneDeadPanelChannel(gid,TERMS_TARGETS[gid].termsChannelId,cache);
        if(dead) saveVending(); else console.error("利用規約パネル設置失敗 "+gid+":",e.message); }
      else console.error("利用規約パネル設置失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
// 商品チャンネル（本店・2号店の商品カテゴリ配下）に投稿されている商品説明を、
// 内容・文字装飾そのままでボタンなしの枠入りパネルにする。
// 対象カテゴリは自販機・購入者専用・チケット・運営などを除く商品カテゴリ8件だけ。
function productDescMessageText(m){
  return String((m&&m.content)||"")||panelBodyText(m);
}
// 商品説明投稿の判定。動画リンクだけの投稿や添付ファイル付き投稿（機能一覧HTML等）は
// 商品説明文ではないので触らない。ボタン付きの機能パネルも対象外。
function isProductDescMessage(m){
  if(!m||!m.author||!m.author.bot) return false;
  if(Array.isArray(m.attachments)&&m.attachments.length) return false;
  if(panelBodyCustomIds(m).length) return false;
  const text=productDescMessageText(m);
  if(text.length<=50) return false;
  if(/^https?:\/\/\S+$/.test(text.trim())) return false;
  return true;
}
function productDescPanelBody(text){
  // Components V2のTextDisplay合計上限に収まるよう、行の境目で分ける。
  // 分けても panelBodyText で元の文面に完全に戻る。
  const chunks=[]; let chunk="";
  for(const line of String(text||"").split("\n")){
    if(chunk&&chunk.length+1+line.length>3500){ chunks.push(chunk); chunk=line; }
    else chunk=chunk?chunk+"\n"+line:line;
  }
  if(chunk||!chunks.length) chunks.push(chunk);
  return panelContainerBody(chunks,[]);
}
async function convertProductDescMessage(channelId,m){
  const text=productDescMessageText(m);
  const body=productDescPanelBody(text);
  if(((Number(m.flags)||0)&COMPONENTS_V2_FLAG)&&panelBodyText(m)===text){
    rememberPanelHash(m.id,body);
    return {msg:m,converted:false};
  }
  // まず同じ投稿をその場で枠入りに編集する（並び・投稿IDを変えない）。
  try{
    const edited=await patchPanelMessage(channelId,m.id,body);
    if(edited&&((Number(edited.flags)||0)&COMPONENTS_V2_FLAG)&&panelBodyText(edited)===text)
      return {msg:edited,converted:true};
    throw new Error("編集後の商品説明パネル確認に失敗");
  }catch(e){
    // 編集できない場合は、新パネルを投稿してから元の投稿を消す
    // （商品説明が無い時間を作らない）。
    const posted=await api("POST","/channels/"+channelId+"/messages",body);
    rememberPanelHash(posted.id,body);
    if(!((Number(posted.flags)||0)&COMPONENTS_V2_FLAG)||panelBodyText(posted)!==text)
      throw new Error("投稿後の商品説明パネル確認に失敗");
    await api("DELETE","/channels/"+channelId+"/messages/"+m.id);
    return {msg:posted,converted:true};
  }
}
async function ensureProductDescPanels(force){
  await Promise.all(SHOP_GUILD_IDS.map((gid)=>withPanelWork("product-desc-panels:"+gid,async()=>{
    try{
      const channels=await api("GET","/guilds/"+gid+"/channels");
      const cats=new Map((Array.isArray(channels)?channels:[])
        .filter(c=>c.type===4).map(c=>[String(c.id),bareChannelName(c.name)]));
      const targets=(Array.isArray(channels)?channels:[])
        .filter(c=>c.type===0&&PRODUCT_DESC_CATEGORY_BARE_NAMES.has(cats.get(String(c.parent_id||""))))
        .sort((a,b)=>(a.position||0)-(b.position||0)||String(a.id).localeCompare(String(b.id)));
      if(!vending.config) vending.config={};
      if(!isPlainObject(vending.config.productDescPanels)) vending.config.productDescPanels={};
      const saved=vending.config.productDescPanels[gid]||{};
      const targetKey=targets.map(c=>String(c.id)).sort().join(",");
      // 対象チャンネルが前回と同じで全件完了済みなら、起動のたびに全チャンネルを
      // 読みに行かない。panel-refresh（force）の時だけ全件読み直して直す。
      if(!force&&saved.doneAt&&saved.targetKey===targetKey) return;
      let converted=0,already=0,missing=0,failed=0;
      const doneChannels={};
      await mapWithConcurrency(targets,3,async(ch)=>{
        try{
          const msgs=await api("GET","/channels/"+ch.id+"/messages?limit=100");
          const descs=(Array.isArray(msgs)?msgs:[]).filter(isProductDescMessage);
          if(!descs.length){ missing++; console.error("商品説明が見つからない: "+gid+" "+ch.name); return; }
          for(const m of descs){
            const r=await convertProductDescMessage(ch.id,m);
            if(r.converted) converted++; else already++;
            doneChannels[String(ch.id)]=String(r.msg.id);
          }
        }catch(e){ failed++; console.error("商品説明パネル化失敗 "+gid+" "+ch.name+":",e.message); }
      });
      console.log("商品説明パネル: "+gid+" 対象"+targets.length+" 変換"+converted+" 済み"+already+" 不足"+missing+" 失敗"+failed);
      if(!missing&&!failed){
        vending.config.productDescPanels[gid]={targetKey,doneAt:new Date().toISOString(),channels:doneChannels};
        saveVending();
      }
    }catch(e){ console.error("商品説明パネル設置失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
// 対応状況チャンネル（本店・2号店）に残っている通常投稿の対応状況を、
// 内容・装飾そのままで同じ投稿のまま枠入りパネルへ編集する。
// 人の投稿や対応状況以外の投稿は触らない。既にパネルなら何もしない。
async function ensureSupportStatusPanels() {
  // 卵のパネル1件も現在値へそろえる（無ければdev-botが作り、あれば編集）。
  try { await relayEggSupportStatus(currentSupportStatus().message); }
  catch (e) { console.error("卵対応状況パネル同期失敗:", e.message); }
  await Promise.all(SUPPORT_STATUS_TARGETS.map((target) => withPanelWork("support-status-panel:" + target.guildId, async () => {
    try {
      const msgs = await api("GET", "/channels/" + target.channelId + "/messages?limit=100");
      const targets = (Array.isArray(msgs) ? msgs : []).filter(isSupportStatusMessage);
      let converted = 0, already = 0, failed = 0;
      await mapWithConcurrency(targets, 3, async (m) => {
        const text = supportStatusMessageText(m);
        const body = supportStatusPanelBody(text);
        if (((Number(m.flags) || 0) & COMPONENTS_V2_FLAG) && panelBodyText(m) === text) {
          rememberPanelHash(m.id, body); already++; return;
        }
        try {
          const edited = await patchPanelMessage(target.channelId, m.id, body);
          if (!edited || !((Number(edited.flags) || 0) & COMPONENTS_V2_FLAG) || panelBodyText(edited) !== text)
            throw new Error("編集後の対応状況パネル確認に失敗");
          converted++;
        } catch (e) {
          failed++;
          console.error("対応状況パネル化失敗 " + target.storeName + " " + m.id + ":", e.message);
        }
      });
      console.log("対応状況パネル: " + target.storeName + " 対象" + targets.length + " 変換" + converted + " 済み" + already + " 失敗" + failed);
    } catch (e) { console.error("対応状況パネル設置失敗 " + target.storeName + ":", e.message); }
  })));
  if (panelHashesDirty) { panelHashesDirty = false; saveVending(); }
}
// 購入お問い合わせの案内文とチケット作成・ボタンを1枚の枠入りパネルで出す。
// 案内文の装飾は元の投稿そのまま、パネル側も見出し・引用・太字で装飾する。
function supportTicketPanelBody(guildId){
  const target=VERIFY_TICKET_TARGETS[String(guildId||MAIN_GUILD_ID)]||VERIFY_TICKET_TARGETS[MAIN_GUILD_ID];
  return panelContainerBody(
    [inquiryGuideText(target.aiChannelId),{separator:true},panelTextOverride("support-ticket")||SUPPORT_TICKET_PANEL_TEXT],
    [{type:1,components:[{type:2,style:1,label:"チケットを作成",custom_id:"support-ticket-open"}]}]);
}
// 案内文とパネルを1枚にまとめた投稿だけをチャンネルに残す。別々だった案内文・パネルが
// 残っていれば、新パネルを投稿してから古い分を消す（ボタンが無い時間を作らない）。
// 既に1枚化済みで文面も同じなら重複投稿しない。
async function ensureMergedGuidePanel(channelId,body,specs,expectedCustomIds,oldMessageIds){
  if(isDeadPanelChannel(channelId)){ const e=new Error("dead panel channel skipped: "+channelId); e.deadPanel=true; throw e; }
  const msgs=await api("GET","/channels/"+channelId+"/messages?limit=100");
  const candidates=(Array.isArray(msgs)?msgs:[]).filter(m=>specs.some(spec=>isPanelMessage(m,spec)));
  const expectedText=panelBodyText(body);
  const existing=candidates.find(m=>((Number(m.flags)||0)&COMPONENTS_V2_FLAG)
    &&panelBodyText(m)===expectedText&&panelBodyCustomIds(m).join(",")===expectedCustomIds.join(","));
  if(existing){
    for(const m of candidates) if(String(m.id)!==String(existing.id))
      await api("DELETE","/channels/"+channelId+"/messages/"+m.id).catch(()=>{});
    rememberPanelHash(existing.id,body);
    return {msg:existing,created:false};
  }
  const posted=await api("POST","/channels/"+channelId+"/messages",body);
  rememberPanelHash(posted.id,body);
  const oldIds=new Set(candidates.map(m=>String(m.id)));
  for(const id of oldMessageIds||[]) if(id) oldIds.add(String(id));
  oldIds.delete(String(posted.id));
  for(const id of oldIds)
    await api("DELETE","/channels/"+channelId+"/messages/"+id).catch(()=>{});
  return {msg:posted,created:true};
}
function supportTicketStore(){
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.supportTickets)) vending.config.supportTickets={};
  return vending.config.supportTickets;
}
function supportTicketIdleExpired(ticket,now){
  const last=Number(ticket&&(ticket.lastCustomerAt||ticket.createdAt)||0);
  return !!last && Number(now||Date.now())-last>=SUPPORT_TICKET_IDLE_MS;
}
async function ensurePanelMessage(channelId,savedId,marker,body,altMarkers){
  if(isDeadPanelChannel(channelId)){ const e=new Error("dead panel channel skipped: "+channelId); e.deadPanel=true; throw e; }
  const markers=[marker,...(altMarkers||[])]; const hasMarker=m=>{const texts=[String(m.content||""),panelBodyText(m),...(m.embeds||[]).flatMap(e=>[e.title||"",e.description||"",(e.footer&&e.footer.text)||""])]; return markers.some(x=>texts.some(t=>t.includes(x)));};
  let mine=null;
  if(savedId){ try{ mine=await api("GET","/channels/"+channelId+"/messages/"+savedId); }catch(e){ mine=null; } }
  if(mine && !(mine.author&&mine.author.bot&&hasMarker(mine))) mine=null;
  if(!mine){
    const msgs=await api("GET","/channels/"+channelId+"/messages?limit=50");
    mine=msgs.find(m=>m.author&&m.author.bot&&hasMarker(m))||null;
  }
  if(mine){
    try{ await patchPanelMessage(channelId,mine.id,body,{skipIfUnchanged:true,existing:true}); }
    catch(e){
      // 編集でV2化できない場合は、新パネルを投稿してから旧パネルを消す（パネル無しの時間を作らない）
      const posted=await api("POST","/channels/"+channelId+"/messages",body);
      await api("DELETE","/channels/"+channelId+"/messages/"+mine.id).catch(()=>{});
      mine=posted;
    }
  } else mine=await api("POST","/channels/"+channelId+"/messages",body);
  rememberPanelHash(mine.id,body);
  return mine;
}
// AI商品質問チャンネル（本店・2号店）の案内パネルを装飾付きにそろえる。
// 既存パネルは同じ投稿のまま編集し、客の質問・AIの回答は触らない。
async function ensureAiQuestionPanels(){
  await Promise.all(SHOP_GUILD_IDS.map((gid)=>withPanelWork("ai-question-panel:"+gid,async()=>{
    try{
      const target=VERIFY_TICKET_TARGETS[gid]; if(!target||!target.aiChannelId) return;
      if(isDeadPanelChannel(target.aiChannelId)) return;
      if(!vending.config) vending.config={};
      if(!isPlainObject(vending.config.aiQuestionPanels)) vending.config.aiQuestionPanels={};
      const saved=vending.config.aiQuestionPanels[gid]||{};
      const aHash=panelHashStore();
      if(saved.aiMessageId&&aHash&&aHash[String(saved.aiMessageId)]===panelBodyHash(aiQuestionPanelBody())) return;
      const msg=await ensurePanelMessage(target.aiChannelId,saved.aiMessageId,AI_QUESTION_MARKER,aiQuestionPanelBody());
      vending.config.aiQuestionPanels[gid]={aiChannelId:target.aiChannelId,aiMessageId:msg.id};
      saveVending();
      console.log("AI商品質問パネル設置: "+gid+" ai="+msg.id);
    }catch(e){ console.error("AI商品質問パネル設置失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
async function ensureVerifyTicketPanels(){
  await Promise.all(SHOP_GUILD_IDS.map((gid)=>withPanelWork("verify-ticket-panels:"+gid,async()=>{
    try{
      const target=VERIFY_TICKET_TARGETS[gid]; if(!target) return;
      if(isDeadPanelChannel(target.verifyChannelId)&&isDeadPanelChannel(target.inquiryChannelId)) return;
      if(!vending.config) vending.config={};
      if(!isPlainObject(vending.config.verifyTicketPanels)) vending.config.verifyTicketPanels={};
      const saved=vending.config.verifyTicketPanels[gid]||{};
      const vHash=panelHashStore();
      // 1枚化済みで本文も変わっていない時だけ、確認を省略する。
      // 別々の案内パネルが残っている旧状態は verifyGuideMessageId が別IDなのでここで止まらない。
      if(saved.verifyMessageId&&saved.ticketMessageId&&vHash
        &&(!saved.verifyGuideMessageId||String(saved.verifyGuideMessageId)===String(saved.verifyMessageId))
        &&String(saved.inquiryGuideMessageId||"")===String(saved.ticketMessageId)
        &&vHash[String(saved.verifyMessageId)]===panelBodyHash(verifyPanelBody())
        &&vHash[String(saved.ticketMessageId)]===panelBodyHash(supportTicketPanelBody(gid))) return;
      const verify=await ensureVerifyMergedPanel(target,saved);
      const verifyMsg=verify.msg;
      const ticket=await ensureMergedGuidePanel(target.inquiryChannelId,supportTicketPanelBody(gid),
        [PANEL_SPECS.ticket,PANEL_SPECS.inquiryGuide],["support-ticket-open"],
        [target.inquiryTextMessageId,saved.inquiryGuideMessageId,saved.ticketMessageId]);
      const ticketMsg=ticket.msg;
      vending.config.verifyTicketPanels[gid]={verifyChannelId:target.verifyChannelId,verifyMessageId:verifyMsg.id,
        inquiryChannelId:target.inquiryChannelId,ticketMessageId:ticketMsg.id,inquiryGuideMessageId:ticketMsg.id};
      saveVending();
      console.log("認証・チケットパネル設置: "+gid+" verify="+verifyMsg.id+" ticket="+ticketMsg.id);
    }catch(e){ if(e.deadPanel){ pruneDeadPanelRefs(vending,new Set([VERIFY_TICKET_TARGETS[gid].verifyChannelId,VERIFY_TICKET_TARGETS[gid].inquiryChannelId].filter(id=>isDeadPanelChannel(id)))); saveVending(); }
      else if(isApiNotFound(e)){ const cache=new Map();
        const deadV=await verifyAndPruneDeadPanelChannel(gid,VERIFY_TICKET_TARGETS[gid].verifyChannelId,cache);
        const deadT=await verifyAndPruneDeadPanelChannel(gid,VERIFY_TICKET_TARGETS[gid].inquiryChannelId,cache);
        if(deadV||deadT) saveVending(); else console.error("認証・チケットパネル設置失敗 "+gid+":",e.message); }
      else console.error("認証・チケットパネル設置失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
async function handleVerifyPanel(d) {
  if (!(await requireAdmin(d))) return;
  if (!isShopGuild(d.guild_id) || !d.channel_id) { await replyInteraction(d, { content: "本店・2号店のサーバー内で実行してね。" }); return; }
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.verifyTicketPanels)) vending.config.verifyTicketPanels={};
  const saved=vending.config.verifyTicketPanels[d.guild_id]||{};
  const msg=await postPanelReplacing(d.channel_id, verifyPanelBody(), PANEL_SPECS.verify,
    [{channelId:saved.verifyChannelId,messageId:saved.verifyMessageId}]);
  // 1枚パネルに案内も入っているので、別に残った案内パネルは消す（新しい1枚は残す）。
  await deleteOldPanels(d.channel_id,[msg.id],PANEL_SPECS.verifyGuide,[]);
  const nextSaved={...saved,verifyChannelId:d.channel_id,verifyMessageId:msg.id};
  delete nextSaved.verifyGuideMessageId;
  vending.config.verifyTicketPanels[d.guild_id]=nextSaved;
  saveVending();
  await replyInteraction(d, { content: "認証パネルを投稿したよ。" });
}
async function handleTicketPanel(d) {
  if (!(await requireAdmin(d))) return;
  if (!isShopGuild(d.guild_id) || !d.channel_id) { await replyInteraction(d, { content: "本店・2号店のサーバー内で実行してね。" }); return; }
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.verifyTicketPanels)) vending.config.verifyTicketPanels={};
  const saved=vending.config.verifyTicketPanels[d.guild_id]||{};
  const msg=await postPanelReplacing(d.channel_id, supportTicketPanelBody(d.guild_id), PANEL_SPECS.ticket,
    [{channelId:saved.inquiryChannelId,messageId:saved.ticketMessageId}]);
  // 1枚パネルに案内も入っているので、別に残った案内文は消す（新しい1枚は残す）。
  await deleteOldPanels(d.channel_id,[msg.id],PANEL_SPECS.inquiryGuide,[]);
  vending.config.verifyTicketPanels[d.guild_id]={...saved,inquiryChannelId:d.channel_id,ticketMessageId:msg.id,inquiryGuideMessageId:msg.id};
  saveVending();
  await replyInteraction(d, { content: "チケット作成パネルを投稿したよ。" });
}
async function handleVerifyButton(d) {
  const guildId = d.guild_id;
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (!isShopGuild(guildId) || !userId) { await replyInteraction(d, { content: "本店・2号店のサーバー内で押してください。" }); return; }
  if (d.member.user.bot) { await replyInteraction(d, { content: "BOTは認証できません。" }); return; }
  try{
    const role = await getOrCreateVerifyRole(guildId);
    if (roleHasDangerousPerms(role)) { await replyInteraction(d, { content: "認証ロールの権限が強すぎるため止めました。運営にご連絡ください。" }); return; }
    if ((d.member.roles || []).includes(role.id)) {
      await replyInteraction(d, { content: "すでに認証済みです。" });
      return;
    }
    await api("PUT", "/guilds/" + guildId + "/members/" + userId + "/roles/" + role.id);
    await replyInteraction(d, { content: "認証が完了しました。チャンネルが見えるようになりました。" });
  }catch(e){
    console.error("認証ボタン処理失敗:",e.message);
    await replyInteraction(d, { content: "認証に失敗しました。少し待ってからもう一度お試しください。" }).catch(()=>{});
  }
}
const ticketReplyCooldown=new Map();
const ticketTemplateCooldown=new Map();
// 返信・定型文ボタン共通：このチケットの客と注文を特定する。
// 旧チケットは保存データに無い場合があるため、トピック（userId=...）や客の発言から復元する。
async function resolveTicketContext(d){
  const ticket=supportTicketStore()[d.channel_id];
  const order=Object.values(vending.orders||{}).find(o=>o&&String(o.channelId)===String(d.channel_id)&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id));
  let customerId=ticket&&!ticket.closedAt&&String(ticket.guildId)===String(d.guild_id)?ticket.userId:(order?order.userId:null);
  if(!customerId){
    try{
      const ch=await api("GET","/channels/"+d.channel_id);
      const m=String((ch&&ch.topic)||"").match(/userId=(\d{5,})/);
      if(m&&ch&&String(ch.guild_id)===String(d.guild_id)){
        customerId=m[1];
        const store=supportTicketStore();
        store[d.channel_id]={guildId:String(d.guild_id),userId:customerId,channelId:d.channel_id,createdAt:Date.now(),lastCustomerAt:Date.now(),closedAt:null,closeReason:null};
        saveVending();
      }
    }catch(e){}
  }
  if(!customerId){
    try{
      const ch=await api("GET","/channels/"+d.channel_id);
      if(ch&&String(ch.guild_id)===String(d.guild_id)&&/^(ticket|order)-/.test(String(ch.name||""))){
        const msgs=await api("GET","/channels/"+d.channel_id+"/messages?limit=50");
        const cust=(Array.isArray(msgs)?msgs:[]).find(x=>x&&x.author&&!x.author.bot);
        if(cust){ customerId=cust.author.id;
          const store=supportTicketStore();
          store[d.channel_id]={guildId:String(d.guild_id),userId:customerId,channelId:d.channel_id,createdAt:Date.now(),lastCustomerAt:Date.now(),closedAt:null,closeReason:null};
          saveVending();
        }
      }
    }catch(e){}
  }
  return {ticket,order,customerId};
}
// 返信ボタンは1号へ通知し、1号が会話を読んで公式bot名義で直接返信する。
// 通知できない時と、5分以内に対応が無い時はパターン返信へフォールバックする。
const TICKET_REPLY_FALLBACK_MS=5*60*1000;
const ticketReplyFallbackTimers=new Map();
function ticketReplyRequestStore(){
  normalizeVending();
  if(!isPlainObject(vending.config.ticketReplyRequests)) vending.config.ticketReplyRequests={};
  return vending.config.ticketReplyRequests;
}
function ticketPendingMessages(messages,customerId){
  const all=(Array.isArray(messages)?messages:[]).filter(m=>m&&m.author);
  let lastOther=-1;
  all.forEach((m,i)=>{ if(String(m.author.id)!==String(customerId)) lastOther=i; });
  return all.slice(lastOther+1).filter(m=>String(m.author.id)===String(customerId));
}
function ticketReplyNotifyText(req,pending){
  const lines=[
    "返信ボタン：1号が直接返信してね",
    "ticketId="+req.channelId+" channelId="+req.channelId+" guildId="+req.guildId+" customerId="+req.customerId+(req.orderId?" orderId="+req.orderId:""),
    "未返信メッセージ:",
  ];
  if(pending.length){
    for(const m of pending.slice(-10)){
      // 客が対象URLを貼っていても、制御チャンネル・ntfyへは出さない（チケット内だけ）
      const body=sanitizeVendingLogText(String(m.content||"").replace(/\s+/g," ").trim()).slice(0,500);
      const attach=(m.attachments||[]).length?"（添付"+m.attachments.length+"件）":"";
      lines.push("- "+(body||"（本文なし）")+attach);
    }
  }else lines.push("- （新しい客発言なし。状況確認の声かけ）");
  lines.push("返信は制御チャンネルへ公式bot名義で OFFICIAL_CONTROL_V1 {\"action\":\"ticket-reply-send\",\"channelId\":\""+req.channelId+"\",\"guildId\":\""+req.guildId+"\",\"text\":\"返信文\"} を投稿してね。");
  lines.push("5分以内に対応が無ければパターン返信へフォールバックするよ。");
  return lines.join("\n").slice(0,3500);
}
// 1号への返信依頼は制御チャンネルへ TICKET_REPLY_V1 として投稿し、
// 1号側の監視（hook）が拾って会話を読んで直接返信する。
// 以前はntfyだけに頼っていたが、MUSE_NOTIFY_TOPIC が未設定だと即失敗していた。
function ticketReplyRequestContent(req,pending){
  const payload={
    channelId:req.channelId,guildId:req.guildId,customerId:req.customerId,
    orderId:req.orderId||null,requestedAt:req.requestedAt,
    pending:(pending||[]).slice(-5).map(m=>({
      content:sanitizeVendingLogText(String(m.content||"").replace(/\s+/g," ").trim()).slice(0,300),
      attachments:(m.attachments||[]).length,
    })),
  };
  return ("TICKET_REPLY_V1 "+JSON.stringify(payload)).slice(0,2000);
}
async function notifyTicketReplyRequest(req,pending){
  let ok=false;
  try{
    await api("POST","/channels/"+DEV_SUPPORT_STATUS.controlChannelId+"/messages",{
      content:ticketReplyRequestContent(req,pending),allowed_mentions:{parse:[]},
    });
    ok=true;
  }catch(e){ console.error("返信依頼の制御チャンネル投稿に失敗:",e.message); }
  // ntfyが設定されていれば補助として送る（失敗しても制御チャンネル分で成立）
  try{ await notifyTicketOwner(ticketReplyNotifyText(req,pending)); }catch(e){}
  return ok;
}
function ticketReplyProducts(){
  return Object.values(vending.products||{}).map(x=>({...x,
    description:(x.name in VENDING_DESCRIPTIONS)?VENDING_DESCRIPTIONS[x.name]
      :(String(x.category||"").startsWith("課金・サブスク代行")?"課金・サブスク代行です。IPAではありません。手数料込みの価格です。"
      :(["sns・サブスク","アプリ","ゲーム","エミュレータ"].includes(x.category)?"iPhoneだけで完結します。導入・署名サポート付き、動作保証あり。":"")),
    options:VENDING_OPTION_NAMES[x.name]||[]}));
}
async function sendPatternTicketReply(channelId,guildId,customerId,order){
  const msgs=await api("GET","/channels/"+channelId+"/messages?limit=50");
  const sorted=[...(Array.isArray(msgs)?msgs:[])].reverse();
  const text=ticketReplyText(sorted,customerId,order,ticketReplyProducts());
  return api("POST","/channels/"+channelId+"/messages",{content:("<@"+customerId+"> "+text).slice(0,2000),allowed_mentions:{users:[String(customerId)],parse:[]}});
}
function clearTicketReplyRequest(channelId,status){
  const store=ticketReplyRequestStore();
  if(store[channelId]){ delete store[channelId]; saveVending(); }
  const timer=ticketReplyFallbackTimers.get(channelId);
  if(timer){ clearTimeout(timer); ticketReplyFallbackTimers.delete(channelId); }
  return status;
}
async function runTicketReplyFallback(channelId){
  ticketReplyFallbackTimers.delete(channelId);
  const req=ticketReplyRequestStore()[channelId];
  if(!req) return;
  try{
    const msgs=await api("GET","/channels/"+channelId+"/messages?limit=50");
    const sorted=[...(Array.isArray(msgs)?msgs:[])].reverse();
    // 依頼後にbot・運営の発言があれば、対応済みとして何も送らない
    const answered=sorted.some(m=>m&&m.author&&String(m.author.id)!==String(req.customerId)
      && Date.parse(m.timestamp||"")>=Number(req.requestedAt||0));
    if(answered){ clearTicketReplyRequest(channelId,"answered"); return; }
    const {order,customerId}=await resolveTicketContext({channel_id:channelId,guild_id:req.guildId});
    if(!customerId||String(customerId)!==String(req.customerId)){ clearTicketReplyRequest(channelId,"unresolved"); return; }
    await sendPatternTicketReply(channelId,req.guildId,customerId,order);
    clearTicketReplyRequest(channelId,"fallback");
    try{ await notifyTicketOwner("返信ボタンのフォールバック返信を送ったよ：<#"+channelId+"> channelId="+channelId+" guildId="+req.guildId); }catch(e){}
  }catch(e){
    console.error("チケット返信フォールバックに失敗:",e.message);
    // 次回起動時・再押下時に拾えるよう依頼は残し、少し待って再試行する
    if(ticketReplyRequestStore()[channelId]) scheduleTicketReplyFallback(channelId,60000);
  }
}
function scheduleTicketReplyFallback(channelId,delayMs){
  const old=ticketReplyFallbackTimers.get(channelId);
  if(old) clearTimeout(old);
  const timer=setTimeout(()=>{ runTicketReplyFallback(channelId).catch(e=>console.error("チケット返信フォールバックに失敗:",e.message)); },Math.max(0,delayMs));
  if(timer.unref) timer.unref();
  ticketReplyFallbackTimers.set(channelId,timer);
}
function restoreTicketReplyFallbacks(){
  const now=Date.now();
  for(const req of Object.values(ticketReplyRequestStore())){
    if(!req||!req.channelId) continue;
    scheduleTicketReplyFallback(req.channelId,Number(req.requestedAt||now)+TICKET_REPLY_FALLBACK_MS-now);
  }
}
// 1号が制御チャンネル経由で送る直接返信。客は保存データ／注文／トピックから特定する。
async function sendDirectTicketReply(cmd){
  const channelId=String(cmd.channelId||"");
  const guildId=String(cmd.guildId||"");
  const text=String(cmd.text||"").trim();
  if(!/^\d{5,}$/.test(channelId)||!isShopGuild(guildId)) throw new Error("invalid ticket reply target");
  if(!text||text.length>1800) throw new Error("invalid ticket reply text");
  const ch=await api("GET","/channels/"+channelId);
  if(!ch||String(ch.guild_id)!==guildId) throw new Error("ticket channel guild mismatch");
  const {order,customerId}=await resolveTicketContext({channel_id:channelId,guild_id:guildId});
  if(!customerId) throw new Error("ticket customer not found");
  if(cmd.customerId&&String(cmd.customerId)!==String(customerId)) throw new Error("ticket customer mismatch");
  const msg=await api("POST","/channels/"+channelId+"/messages",{
    content:("<@"+customerId+"> "+text).slice(0,2000),
    allowed_mentions:{users:[String(customerId)],parse:[]},
  });
  clearTicketReplyRequest(channelId,"direct");
  return "ticket-reply sent channel="+channelId+" message="+(msg&&msg.id?msg.id:"-");
}
async function handleTicketReply(d){
  if(!isAdmin(d)){ await replyInteraction(d,{content:"このボタンは、運営が返信するためのものです。ご質問はこのチケットに書いてください。運営が確認して対応いたします。"}); return; }
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"本店・2号店のチケット内で押してください。"}); return; }
  const {order,customerId}=await resolveTicketContext(d);
  if(!customerId){ await replyInteraction(d,{content:"このチャンネルは自販機・お問い合わせチケットではありません。"}); return; }
  const now=Date.now();
  if(now-(ticketReplyCooldown.get(d.channel_id)||0)<30000){ await replyInteraction(d,{content:"返信依頼したばかりだよ。30秒待ってね。"}); return; }
  ticketReplyCooldown.set(d.channel_id,now);
  await deferInteraction(d);
  try{
    const msgs=await api("GET","/channels/"+d.channel_id+"/messages?limit=50");
    const sorted=[...(Array.isArray(msgs)?msgs:[])].reverse();
    const pending=ticketPendingMessages(sorted,customerId);
    const req={
      channelId:String(d.channel_id),guildId:String(d.guild_id),customerId:String(customerId),
      orderId:order?String(order.id):null,requestedAt:now,
      lastPendingMessageId:pending.length?String(pending[pending.length-1].id):null,
    };
    ticketReplyRequestStore()[req.channelId]=req;
    saveVending();
    const notified=await notifyTicketReplyRequest(req,pending);
    // フォールバックは、通知の成否にかかわらず5分以内に対応が無い場合のみ
    scheduleTicketReplyFallback(req.channelId,TICKET_REPLY_FALLBACK_MS);
    await editDeferred(d,notified
      ? "1号へ返信依頼を通知したよ。1号が会話を読んで直接返信するね。5分以内に対応が無ければパターン返信へフォールバックするよ。"
      : "1号への通知に失敗したよ。5分以内に対応が無ければパターン返信へフォールバックするよ。");
  }catch(e){
    ticketReplyCooldown.delete(d.channel_id);
    console.error("チケット返信依頼に失敗:",e.message);
    await editDeferred(d,"返信依頼に失敗したよ："+e.message).catch(()=>{});
  }
}
async function handleTicketTemplate(d){
  const isPanelSupport=String(d.data.custom_id||"")==="panel-support-expired";
  const isPanelAchievement=String(d.data.custom_id||"")==="panel-achievement-request";
  const kind=isPanelSupport?"support-expired":isPanelAchievement?"achievement-request":(String(d.data.custom_id||"").split(":")[1]||"");
  const template=isPanelSupport?{kind,label:"サポート"}:isPanelAchievement?{kind,label:"定型文・実績"}:TICKET_TEMPLATES.find(t=>t.kind===kind);
  if(!template){ await replyInteraction(d,{content:"その定型文はないよ。"}); return; }
  if(!isAdmin(d)){ await replyInteraction(d,{content:"このボタンは、運営が定型文を送るためのものです。ご質問はこのチケットに書いてください。運営が確認して対応いたします。"}); return; }
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"本店・2号店のチケット内で押してください。"}); return; }
  const {order,customerId}=await resolveTicketContext(d);
  if(!customerId){ await replyInteraction(d,{content:"このチャンネルは自販機・お問い合わせチケットではありません。"}); return; }
  const cooldownKey=d.channel_id+":"+kind;
  const now=Date.now();
  if(now-(ticketTemplateCooldown.get(cooldownKey)||0)<10000){ await replyInteraction(d,{content:"同じ定型文を送ったばかりだよ。10秒待ってね。"}); return; }
  ticketTemplateCooldown.set(cooldownKey,now);
  await deferInteraction(d);
  try{
    const text=isPanelSupport?panelSupportExpiredText():isPanelAchievement?panelAchievementRequestText(d.guild_id):ticketTemplateText(kind,order,null,d.guild_id);
    if(!text) throw new Error("定型文を作れなかった");
    await api("POST","/channels/"+d.channel_id+"/messages",ticketPanelBody("<@"+customerId+"> "+text,[],{users:[String(customerId)],parse:[]}));
    await editDeferred(d,"定型文を送ったよ。"+(kind==="delivery"?"案内文だけの送信で、お渡しの処理自体はしていないよ。":""));
  }catch(e){
    ticketTemplateCooldown.delete(cooldownKey);
    console.error("チケット定型文に失敗:",e.message);
    await editDeferred(d,"定型文の送信に失敗したよ："+e.message).catch(()=>{});
  }
}
async function handlePanelPaymentConfirm(d,fromPanelCommand){
  if(!isAdmin(d)){ await replyInteraction(d,{content:"入金確認は運営だけができるよ。"}); return; }
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"本店・2号店のチケット内で押してください。"}); return; }
  const {ticket,order,customerId}=await resolveTicketContext(d);
  if(order){
    const pending=order.pendingAmount!=null?order.pendingAmount:Math.max(0,(order.price||0)-(order.paidAmount||0));
    await handleVendingConfirm({...d,data:{...(d.data||{}),custom_id:"vending-confirm:"+order.id+":"+pending}});
    return;
  }
  if(!customerId){ await replyInteraction(d,{content:"このチャンネルは自販機・お問い合わせチケットではありません。"}); return; }
  if(ticket&&ticket.paymentConfirmedAt){ await replyInteraction(d,{content:"このチケットは入金確認済みだよ。"}); return; }
  await deferInteraction(d);
  const store=supportTicketStore();
  const prev=store[d.channel_id];
  if(prev&&String(prev.guildId)!==String(d.guild_id)){ await editDeferred(d,"このチケットの記録が一致しないため入金確認を止めたよ。"); return; }
  const record=prev?prev:{guildId:String(d.guild_id),userId:String(customerId),channelId:d.channel_id,createdAt:Date.now(),lastCustomerAt:Date.now(),closedAt:null,closeReason:null};
  const prevConfirmed=record.paymentConfirmedAt||null;
  record.paymentConfirmedAt=Date.now();
  store[d.channel_id]=record;
  if(!saveVending()){
    if(prev) record.paymentConfirmedAt=prevConfirmed; else delete store[d.channel_id];
    await editDeferred(d,"保存に失敗したため入金確認を止めたよ。もう一度押してね。");
    return;
  }
  try{
    // /panel で出した分だけ短文にする。商品ごとのお渡し文・見出しは出さない（2027-01-02）。
    const text=fromPanelCommand?panelCommandPaymentConfirmText():ticketTemplateText("payment",null,null,d.guild_id);
    if(!text) throw new Error("入金確認文を作れなかった");
    const content="<@"+customerId+"> "+text;
    await api("POST","/channels/"+d.channel_id+"/messages",ticketPanelBody(content,[],{users:[String(customerId)],parse:[]}));
  }catch(e){
    if(prev){ record.paymentConfirmedAt=prevConfirmed; } else { delete store[d.channel_id]; }
    saveVending();
    await editDeferred(d,"入金確認文の投稿に失敗したよ（"+e.message+"）。もう一度押してね。");
    return;
  }
  await editDeferred(d,fromPanelCommand?"入金確認文を送ったよ。":"入金確認文を送ったよ。注文データがないチケットのため、商品のお渡しは運営で対応してね。");
}
async function handleSupportTicketOpen(d){
  const guildId=String(d.guild_id||"");
  const user=d.member&&d.member.user;
  if(!isShopGuild(guildId)||!user){ await replyInteraction(d,{content:"本店・2号店のサーバー内で押してください。"}); return; }
  if(user.bot){ await replyInteraction(d,{content:"BOTはチケットを作成できません。"}); return; }
  const cfg=guildVendingConfig(guildId);
  if(!cfg||!cfg.categoryId){ await replyInteraction(d,{content:"チケットの受け付け設定がまだ完了していません。運営にご連絡ください。"}); return; }
  const store=supportTicketStore();
  const existing=Object.entries(store).find(([,t])=>t&&!t.closedAt&&String(t.guildId)===guildId&&String(t.userId)===String(user.id));
  if(existing){
    // 既存チケットが実在するか確認し、消えていれば閉じた扱いにして作り直す
    try{ await api("GET","/channels/"+existing[0]); await replyInteraction(d,{content:"すでに開いているチケットがあります → <#"+existing[0]+">"}); return; }
    catch(e){ existing[1].closedAt=Date.now(); existing[1].closeReason="channel-missing"; saveVending(); }
  }
  let ch=null;
  try{
    const overwrites=ticketOverwrites(guildId,user.id,botUserId||d.application_id,cfg.notifyUserId);
    const safeName=String(user.username||"user").toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,40)||"user";
    ch=await api("POST","/guilds/"+guildId+"/channels",{name:"ticket-"+safeName,type:0,parent_id:cfg.categoryId,
      topic:"購入・お問い合わせチケット userId="+user.id,permission_overwrites:overwrites});
    const now=Date.now();
    store[ch.id]={guildId,userId:user.id,channelId:ch.id,createdAt:now,lastCustomerAt:now,closedAt:null,closeReason:null};
    if(!saveVending()){ delete store[ch.id]; await api("DELETE","/channels/"+ch.id).catch(()=>{}); await replyInteraction(d,{content:"保存に失敗しました。もう一度お試しください。"}); return; }
    const target=VERIFY_TICKET_TARGETS[guildId]||{};
    const allowed={users:[...new Set([user.id,cfg.notifyUserId].filter(Boolean).map(String))],parse:[]};
    const content="<@"+user.id+">"+(cfg.notifyUserId?" <@"+cfg.notifyUserId+">":"")+" チケットを作成しました。\n\n"+
      "購入希望・ご質問の内容をこちらに書いてください。運営が確認して対応いたします。\n"+
      "お客様から3日以上ご返信がない場合は、チケットを閉じさせていただきます。必要な場合はもう一度作成してください。\n\n"+
      "## リンク\n"+
      "- 公式サイト：https://ipahanbai.dpdns.org/\n"+
      (target.aiChannelId?"- AI商品質問：<#"+target.aiChannelId+">\n":"")+
      "";
    await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody(content,supportTicketPanelComponents(),allowed));
    await replyInteraction(d,{content:"チケットを作成しました → <#"+ch.id+">"});
  }catch(e){
    console.error("チケット作成失敗:",e.message);
    if(ch&&store[ch.id]&&!store[ch.id].closedAt){
      // 初期投稿に失敗しても、開いたチケット自体は使えるよう残す
      await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody("<@"+user.id+"> チケットを作成しました。購入希望・ご質問の内容をこちらに書いてください。",
        supportTicketPanelComponents(),{users:[user.id],parse:[]})).catch(()=>{});
      await replyInteraction(d,{content:"チケットを作成しました → <#"+ch.id+">"}).catch(()=>{});
      return;
    }
    await replyInteraction(d,{content:"チケットを作成できませんでした。少し待ってからもう一度お試しください。"}).catch(()=>{});
  }
}
async function handleSupportTicketCloseAsk(d){
  const ticket=supportTicketStore()[d.channel_id];
  const uid=d.member&&d.member.user?d.member.user.id:null;
  if(!ticket||ticket.closedAt||String(ticket.guildId)!==String(d.guild_id)){ await replyInteraction(d,{content:"このチャンネルはお問い合わせチケットではありません。"}); return; }
  if(String(ticket.userId)!==String(uid)&&!isAdmin(d)){ await replyInteraction(d,{content:"チケットを作成した本人か運営だけが閉じられます。"}); return; }
  await replyInteraction(d,{content:"このチケットを閉じますか？ 元に戻せません。必要な場合はもう一度作成してください。",
    components:[{type:1,components:[{type:2,style:4,label:"閉じる",custom_id:"support-ticket-close-confirm:"+d.channel_id}]}]});
}
async function closeSupportTicket(channelId,reason){
  const store=supportTicketStore();
  const ticket=store[channelId];
  if(!ticket||ticket.closedAt) return false;
  ticket.closedAt=Date.now(); ticket.closeReason=reason||"manual";
  if(!saveVending()){ ticket.closedAt=null; ticket.closeReason=null; return false; }
  await sendTicketScreenshotDM(channelId).catch(()=>{});
  try{ await api("DELETE","/channels/"+channelId); }
  catch(e){
    if(/-> 404/.test(e.message)) return true;
    ticket.closedAt=null; ticket.closeReason=null; saveVending();
    console.error("チケット削除失敗 "+channelId+":",e.message);
    return false;
  }
  return true;
}
async function handleSupportTicketCloseConfirm(d){
  const channelId=String(d.data.custom_id||"").split(":")[1]||"";
  const ticket=supportTicketStore()[channelId];
  const uid=d.member&&d.member.user?d.member.user.id:null;
  if(!ticket||ticket.closedAt||String(ticket.guildId)!==String(d.guild_id)){ await replyInteraction(d,{content:"このチケットはすでに閉じています。"}); return; }
  if(String(ticket.userId)!==String(uid)&&!isAdmin(d)){ await replyInteraction(d,{content:"チケットを作成した本人か運営だけが閉じられます。"}); return; }
  await replyInteraction(d,{content:"チケットを閉じます。ご利用ありがとうございました。"});
  const ok=await closeSupportTicket(channelId,"manual");
  if(!ok) console.error("チケットを閉じられませんでした: "+channelId);
}
async function checkSupportTicketsIdle(){
  const store=supportTicketStore();
  const expired=Object.entries(store).filter(([,ticket])=>ticket&&!ticket.closedAt&&isShopGuild(ticket.guildId)&&supportTicketIdleExpired(ticket,Date.now()));
  // 1件ずつ定期処理として並べる。客の操作が来たら、その合間に先に処理される。
  await Promise.all(expired.map(([channelId])=>withBackgroundLock("support-idle:"+channelId,async()=>{
    const ticket=supportTicketStore()[channelId];
    if(!ticket||ticket.closedAt||!supportTicketIdleExpired(ticket,Date.now())) return;
    console.log("3日返信なしチケットを閉じる: "+channelId);
    await closeSupportTicket(channelId,"idle-3days");
  }).catch(e=>console.error("3日返信なしチケットを閉じるのに失敗 "+channelId+":",e.message))));
}


// ---- 禁止ワード・招待トラッカー・入退室ログ ----
function inviteTrackerStore(){
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.inviteTracker)) vending.config.inviteTracker={};
  if(!isPlainObject(vending.config.inviteTracker.guilds)) vending.config.inviteTracker.guilds={};
  return vending.config.inviteTracker;
}
function inviteGuildStore(guildId){
  const store=inviteTrackerStore();
  const gid=String(guildId);
  if(!isPlainObject(store.guilds[gid])) store.guilds[gid]={invites:{},counts:{},members:{},rankingMessageId:null,seededAt:null};
  const g=store.guilds[gid];
  if(!isPlainObject(g.invites)) g.invites={};
  if(!isPlainObject(g.counts)) g.counts={};
  if(!isPlainObject(g.members)) g.members={};
  return g;
}
function inviteCountOf(g,userId){
  const id=String(userId);
  if(!isPlainObject(g.counts[id])) g.counts[id]={regular:0,left:0,fake:0,bonus:0};
  return g.counts[id];
}
async function fetchGuildInvites(guildId){
  const list=await api("GET","/guilds/"+guildId+"/invites");
  const out={};
  for(const inv of Array.isArray(list)?list:[]){
    if(!inv||!inv.code) continue;
    out[String(inv.code)]={uses:Number(inv.uses)||0,inviterId:inv.inviter?String(inv.inviter.id):null,
      maxUses:Number(inv.max_uses)||0,expiresAt:inv.expires_at||null};
  }
  return out;
}
async function refreshInviteCache(guildId){
  const g=inviteGuildStore(guildId);
  const next=await fetchGuildInvites(guildId);
  if(JSON.stringify(g.invites)!==JSON.stringify(next)){ g.invites=next; saveVending(); }
  return g.invites;
}
function inviteRankingText(rows){
  const lines=rows.length
    ? rows.map((r,i)=>(i+1)+". <@"+r.userId+"> — **"+r.net+"件**\n-# regular "+(Number(r.c.regular)||0)+" / left "+(Number(r.c.left)||0)+" / fake "+(Number(r.c.fake)||0)+" / bonus "+(Number(r.c.bonus)||0))
    : ["> まだ招待の記録がありません。"];
  // 内容は変えず文字装飾だけ付ける（2027-01-02本人の指定）
  return "## 👥 "+INVITE_RANKING_MARKER+"\n\n> 自分の招待リンクから参加した人数のランキングです。\n"+lines.join("\n")+"\n\n> `/invites` で自分の招待数を確認できます。件数は **regular − left − fake + bonus** です。";
}
function inviteRankingBody(guildId){
  const g=inviteGuildStore(guildId);
  const rows=Object.entries(g.counts)
    .map(([userId,c])=>({userId,net:inviteNetCount(c),c}))
    .filter(r=>r.net!==0||(Number(r.c.regular)||0)>0)
    .sort((a,b)=>b.net-a.net||(Number(b.c.regular)||0)-(Number(a.c.regular)||0))
    .slice(0,20);
  return panelContainerBody(inviteRankingText(rows),[]);
}
async function updateInviteRanking(guildId){
  const target=MOD_TARGETS[String(guildId)]; if(!target) return null;
  if(isDeadPanelChannel(target.inviteChannelId)) return null;
  const g=inviteGuildStore(guildId);
  const body=inviteRankingBody(guildId);
  const rHash=panelHashStore();
  if(g.rankingMessageId&&rHash&&rHash[String(g.rankingMessageId)]===panelBodyHash(body)) return {id:g.rankingMessageId,skipped:true};
  const msg=await ensurePanelMessage(target.inviteChannelId,g.rankingMessageId,INVITE_RANKING_MARKER,body);
  g.rankingMessageId=msg.id; saveVending();
  return msg;
}
async function seedInviteCounts(guildId){
  const g=inviteGuildStore(guildId);
  if(g.seededAt) return false;
  const target=MOD_TARGETS[String(guildId)]; if(!target) return false;
  try{
    const msgs=await api("GET","/channels/"+target.inviteChannelId+"/messages?limit=50");
    const old=(Array.isArray(msgs)?msgs:[]).find(m=>m.author&&String(m.author.id)==="720351927581278219"
      &&(m.embeds||[]).some(e=>String(e.description||"").includes("invites.")));
    if(old){
      const text=(old.embeds||[]).map(e=>String(e.description||"")).join("\n");
      const parsed=parseInviteLeaderboard(text);
      for(const [userId,c] of Object.entries(parsed)){
        const cur=inviteCountOf(g,userId);
        cur.regular=Math.max(Number(cur.regular)||0,c.regular);
        cur.left=Math.max(Number(cur.left)||0,c.left);
        cur.fake=Math.max(Number(cur.fake)||0,c.fake);
        cur.bonus=Math.max(Number(cur.bonus)||0,c.bonus);
      }
      g.seededFromMessageId=old.id;
      console.log("招待数引き継ぎ: "+guildId+" "+Object.keys(parsed).length+"人分");
    }
  }catch(e){ console.error("招待数引き継ぎ失敗 "+guildId+":",e.message); }
  g.seededAt=Date.now(); saveVending();
  return true;
}
const verifiedModLogChannels=new Map(); // guildId -> channelId（この起動で存在確認済み）
async function ensureModLogChannel(guildId){
  const gid=String(guildId);
  const target=MOD_TARGETS[gid]; if(!target) return null;
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.modLogChannels)) vending.config.modLogChannels={};
  const saved=vending.config.modLogChannels[gid];
  if(saved&&verifiedModLogChannels.get(gid)===String(saved)) return {id:String(saved),guild_id:gid};
  if(saved&&!isDeadPanelChannel(saved)){ try{ const ch=await api("GET","/channels/"+saved); if(ch&&String(ch.guild_id)===gid){ verifiedModLogChannels.set(gid,String(saved)); return ch; } }catch(e){} }
  const channels=await api("GET","/guilds/"+gid+"/channels");
  const existing=(Array.isArray(channels)?channels:[]).find(c=>c.type===0&&bareChannelName(c.name)==="モデレーションログ");
  if(existing){ vending.config.modLogChannels[gid]=existing.id; verifiedModLogChannels.set(gid,String(existing.id)); saveVending(); return existing; }
  const cat=(Array.isArray(channels)?channels:[]).find(c=>String(c.id)===target.opsCategoryId);
  const overwrites=withBotChannelOverwrite(cat?cloneOverwrites(cat):[{id:gid,type:0,allow:"0",deny:"1024"}],botUserId);
  const ch=await api("POST","/guilds/"+gid+"/channels",{name:"〔🛡️〕┊モデレーションログ",type:0,
    parent_id:target.opsCategoryId,permission_overwrites:overwrites});
  vending.config.modLogChannels[gid]=ch.id; verifiedModLogChannels.set(gid,String(ch.id)); saveVending();
  console.log("モデレーションログ作成: "+gid+" "+ch.id);
  return ch;
}
async function ensureModerationSetup(){
  // 手順ごとに状態レーンへ分けて並べる。客の操作は手順の合間に先に入れる。
  // seed（引き継ぎ）→ランキングだけ順序を守り、招待キャッシュ・モデログは独立に並行。
  await Promise.all(SHOP_GUILD_IDS.map(async(gid)=>{
    try{
      await Promise.all([
        withBackgroundLock("moderation-seed:"+gid,()=>seedInviteCounts(gid)),
        withBackgroundLock("invite-cache:"+gid,()=>refreshInviteCache(gid)),
        withBackgroundLock("mod-log:"+gid,()=>ensureModLogChannel(gid)),
      ]);
      await withBackgroundLock("invite-ranking:"+gid,()=>updateInviteRanking(gid));
      console.log("禁止ワード・招待・入退室ログ準備OK: "+gid);
    }catch(e){ if(!e.deadPanel) console.error("モデレーション準備失敗 "+gid+":",e.message); }
  }));
}
const guildRolesCache=new Map(); // guildId -> {at, roles}
async function guildRoles(guildId){
  const gid=String(guildId);
  const hit=guildRolesCache.get(gid);
  if(hit&&Date.now()-hit.at<10*60*1000) return hit.roles;
  const roles=await api("GET","/guilds/"+gid+"/roles");
  const list=Array.isArray(roles)?roles:[];
  guildRolesCache.set(gid,{at:Date.now(),roles:list});
  return list;
}
async function isModerationExempt(guildId,member,userId){
  const cfg=guildVendingConfig(guildId);
  if(cfg&&cfg.notifyUserId&&String(cfg.notifyUserId)===String(userId)) return true;
  let roleIds=(member&&member.roles)||[];
  if(!roleIds.length){
    try{ const m=await api("GET","/guilds/"+guildId+"/members/"+userId); roleIds=m.roles||[]; }catch(e){}
  }
  if(!roleIds.length) return false;
  try{
    const roles=await guildRoles(guildId);
    for(const role of roles){
      if(!roleIds.includes(role.id)) continue;
      if(isStaffRoleName(role.name)) return true;
      try{ if((BigInt(role.permissions||"0")&8n)===8n) return true; }catch(e){}
    }
  }catch(e){}
  return false;
}
async function handleBannedWordMessage(d){
  try{
    const guildId=String(d.guild_id||"");
    if(!isOwnShopGuild(guildId)||!d.author||d.author.bot) return false;
    if(String(d.author.id)===String(botUserId)) return false;
    if(!containsBannedWord(d.content)) return false;
    // 実績チャンネル以外は全チャンネル対象（チケット・購入者専用・運営カテゴリ内も含む）。
    // 対象外は実績チャンネルとモデレーションログ自身だけ。どちらもIDで判定し、
    // スレッドは親チャンネルIDで判定する（名前は見ない）。
    const cfg=guildVendingConfig(guildId);
    const isExemptChannelId=cid=>{
      if(isAchievementChannelId(guildId,cid)||isModLogChannelId(guildId,cid)) return true;
      if(cfg&&cfg.logChannelId&&String(cfg.logChannelId)===String(cid)) return true;
      if(vending.config&&isPlainObject(vending.config.modLogChannels)
        &&String(vending.config.modLogChannels[guildId]||"")===String(cid)) return true;
      return false;
    };
    if(isExemptChannelId(d.channel_id)) return false;
    try{
      const ch=await api("GET","/channels/"+d.channel_id);
      if(ch&&(ch.type===11||ch.type===12)&&ch.parent_id&&isExemptChannelId(ch.parent_id)) return false;
    }catch(e){ /* チャンネル取得失敗時は削除側に倒す */ }
    if(await isModerationExempt(guildId,d.member,d.author.id)) return false;
    let deleted=false;
    try{ await api("DELETE","/channels/"+d.channel_id+"/messages/"+d.id); deleted=true; }
    catch(e){ console.error("禁止ワード削除失敗:",e.message); }
    try{
      const log=await ensureModLogChannel(guildId);
      if(log) await api("POST","/channels/"+log.id+"/messages",{content:"",embeds:[{
        title:"🛡️ 禁止ワード対応",
        description:"ユーザー: <@"+d.author.id+">（"+(d.author.username||"")+"）\nチャンネル: <#"+d.channel_id+">\n"
          +"対応: "+(deleted?"メッセージ削除":"削除失敗")+"\n"
          // チケット内で対象URLと一緒に書かれてもモデログへ出さない
          +"内容: "+sanitizeVendingLogText(String(d.content||"")).slice(0,500),
        color:0xED4245,timestamp:new Date().toISOString()}],allowed_mentions:{parse:[]}});
    }catch(e){ console.error("禁止ワードログ失敗:",e.message); }
    console.log("禁止ワード対応: guild="+guildId+" user="+d.author.id+" deleted="+deleted);
    return true;
  }catch(e){ console.error("禁止ワード処理失敗:",e.message); return false; }
}
const inviteSurplus=new Map(); // 同時入室で使用回数が複数増えた分の繰り越し
function snowflakeCreatedMs(id){
  try{ return Number((BigInt(String(id))>>22n)+1420070400000n); }catch(e){ return 0; }
}
async function handleMemberJoinLog(d){
  const guildId=String(d.guild_id||"");
  if(!isOwnShopGuild(guildId)||!d.user) return;
  const userId=String(d.user.id);
  const g=inviteGuildStore(guildId);
  let inviterId=null,inviteCode=null;
  const surplus=inviteSurplus.get(guildId);
  if(surplus&&surplus.length){
    const item=surplus[0];
    inviterId=item.inviterId; inviteCode=item.code;
    if(--item.count<=0) surplus.shift();
  }
  try{
    const before=g.invites||{};
    const after=await fetchGuildInvites(guildId);
    if(!inviterId) for(const [code,inv] of Object.entries(after)){
      const prev=before[code];
      if(prev&&inv.uses>prev.uses){
        inviterId=inv.inviterId; inviteCode=code;
        const extra=inv.uses-prev.uses-1;
        if(extra>0){
          if(!inviteSurplus.has(guildId)) inviteSurplus.set(guildId,[]);
          inviteSurplus.get(guildId).push({inviterId:inv.inviterId,code,count:extra});
        }
        break;
      }
    }
    if(!inviterId){
      for(const [code,prev] of Object.entries(before)){
        if(!after[code]&&prev.maxUses>0&&prev.uses+1>=prev.maxUses){ inviterId=prev.inviterId; inviteCode=code; break; }
      }
    }
    g.invites=after;
  }catch(e){ console.error("招待特定失敗 "+guildId+":",e.message); }
  const joinedAt=d.joined_at?Date.parse(d.joined_at):Date.now();
  const accountAgeMs=Date.now()-snowflakeCreatedMs(userId);
  const fake=accountAgeMs<7*24*60*60*1000||!!g.members[userId];
  const joinDelta=inviteJoinCountDelta(inviterId,userId,!!d.user.bot,fake);
  if(joinDelta.counted) applyInviteCountDelta(inviteCountOf(g,inviterId),joinDelta);
  g.members[userId]={inviterId:inviterId||null,inviteCode:inviteCode||null,joinedAt,fake,bot:!!d.user.bot,counted:joinDelta.counted,leftAt:null};
  saveVending();
  const target=MOD_TARGETS[guildId];
  if(target){
    try{
      let memberCount=null;
      try{ const guild=await api("GET","/guilds/"+guildId+"?with_counts=true"); memberCount=guild.approximate_member_count; }catch(e){}
      const createdMs=snowflakeCreatedMs(userId);
      const desc="<@"+userId+"> がサーバーに参加しました\n\n"
        +"👤 **招待者:** "+(inviterId?"<@"+inviterId+">":"不明")+"\n"
        +"🕰️ **アカウント作成からの経過:**\n"+(createdMs?new Date(createdMs).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})+" JST\n経過: "+formatDurationJa(accountAgeMs):"不明")+"\n"
        +(memberCount?"\n👥 **現在のサーバー人数:** "+memberCount:"");
      await api("POST","/channels/"+target.joinChannelId+"/messages",{content:"",embeds:[{
        description:desc,color:0x2ECC71,timestamp:new Date(joinedAt).toISOString(),
        thumbnail:d.user.avatar?{url:"https://cdn.discordapp.com/avatars/"+userId+"/"+d.user.avatar+".png"}:undefined}],
        allowed_mentions:{parse:[]}});
    }catch(e){ console.error("入室ログ投稿失敗 "+guildId+":",e.message); }
  }
  try{ await updateInviteRanking(guildId); }catch(e){ console.error("招待ランキング更新失敗:",e.message); }
}
async function handleMemberLeaveLog(d){
  const guildId=String(d.guild_id||"");
  if(!isOwnShopGuild(guildId)||!d.user) return;
  const userId=String(d.user.id);
  const g=inviteGuildStore(guildId);
  const rec=g.members[userId]||null;
  const now=Date.now();
  const leaveDelta=inviteLeaveCountDelta(rec,userId,!!d.user.bot);
  if(rec&&rec.inviterId&&(leaveDelta.regular||leaveDelta.left||leaveDelta.fake)){
    applyInviteCountDelta(inviteCountOf(g,rec.inviterId),leaveDelta);
  }
  if(rec){ rec.leftAt=now; }
  saveVending();
  const target=MOD_TARGETS[guildId];
  if(target){
    try{
      const desc="<@"+userId+">（"+(d.user.username||"")+"）がサーバーから退出しました\n\n"
        +"👤 **招待者:** "+(rec&&rec.inviterId?"<@"+rec.inviterId+">":"不明")+"\n"
        +"🕰️ **在籍期間:** "+(rec&&rec.joinedAt?formatDurationJa(now-rec.joinedAt):"不明");
      await api("POST","/channels/"+target.leaveChannelId+"/messages",{content:"",embeds:[{
        description:desc,color:0xED4245,timestamp:new Date(now).toISOString(),
        thumbnail:d.user.avatar?{url:"https://cdn.discordapp.com/avatars/"+userId+"/"+d.user.avatar+".png"}:undefined}],
        allowed_mentions:{parse:[]}});
    }catch(e){ console.error("退室ログ投稿失敗 "+guildId+":",e.message); }
  }
  try{ await updateInviteRanking(guildId); }catch(e){ console.error("招待ランキング更新失敗:",e.message); }
}
async function handleInvitesCommand(d){
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"本店・2号店のサーバー内で実行してね。"}); return; }
  const opts=vendingOpts(d);
  const userId=String(opts.user||(d.member&&d.member.user&&d.member.user.id)||"");
  const g=inviteGuildStore(d.guild_id);
  const c=g.counts[userId]||{regular:0,left:0,fake:0,bonus:0};
  await replyInteraction(d,{content:"<@"+userId+"> の招待数: **"+inviteNetCount(c)+"** invites. (**"+(Number(c.regular)||0)+"** regular, **"+(Number(c.left)||0)+"** left, **"+(Number(c.fake)||0)+"** fake, **"+(Number(c.bonus)||0)+"** bonus)"});
}
async function handleInviteRankingCommand(d){
  if(!(await requireAdmin(d))) return;
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"本店・2号店のサーバー内で実行してね。"}); return; }
  await refreshInviteCache(d.guild_id).catch(()=>{});
  await updateInviteRanking(d.guild_id);
  await replyInteraction(d,{content:"招待数ランキングを更新したよ。"});
}
async function moderationStatusText(){
  const parts=[];
  for(const gid of SHOP_GUILD_IDS){
    const g=inviteGuildStore(gid);
    const top=Object.entries(g.counts).map(([u,c])=>[u,inviteNetCount(c)]).sort((a,b)=>b[1]-a[1])[0];
    parts.push(gid+" seeded="+(g.seededAt?"yes":"no")+" counts="+Object.keys(g.counts).length
      +" invitesCache="+Object.keys(g.invites||{}).length
      +" rankingMsg="+(g.rankingMessageId||"-")
      +" modLog="+((vending.config.modLogChannels||{})[gid]||"-")
      +" top="+(top?top[0]+":"+top[1]:"-"));
  }
  return parts.join(" | ");
}

// ---- Server Stats（本店・2号店・dev鯖） ----
// カテゴリ「📊 Server Stats 📊」配下のボイスチャンネル名で数を表示する。
// 鍵アイコン表示のため@everyoneは閲覧・接続拒否、認証済みは閲覧許可・接続拒否。
// 更新は10分間隔（改名制限対策）で、数が変わったチャンネルだけ改名する。
// 既存カテゴリ・チャンネルの権限がずれていたら、更新時にそろえ直す。
function serverStatsStore(){
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.serverStats)) vending.config.serverStats={};
  return vending.config.serverStats;
}
async function fetchAllGuildMembers(guildId){
  const out=[]; let after=null;
  for(let page=0; page<20; page++){
    const list=await api("GET","/guilds/"+guildId+"/members?limit=1000"+(after?"&after="+after:""));
    if(!Array.isArray(list)||!list.length) break;
    out.push(...list);
    if(list.length<1000) break;
    after=list[list.length-1].user&&list[list.length-1].user.id;
    if(!after) break;
  }
  return out;
}
// ---- dev鯖利用ロール（本店・2号店両方参加で自動付与） ----
// 付与だけを行い、剥奪はしない。失敗は呼び出し側でログのみにし、入室ログ等を壊さない。
async function fetchGuildMemberOrNull(guildId, userId){
  try { return await api("GET", "/guilds/" + guildId + "/members/" + userId); }
  catch (e) { if (/-> 404\b/.test(String(e && e.message || ""))) return null; throw e; }
}
const devAccessGrantInFlight = new Set(); // 同じ人への同時付与を防ぐ
async function grantDevAccessRoleIfEligible(userId){
  const uid = String(userId || "");
  if (!uid || devAccessGrantInFlight.has(uid)) return false;
  devAccessGrantInFlight.add(uid);
  try {
    const devMember = await fetchGuildMemberOrNull(DEV_GUILD_ID, uid);
    if (!devMember || !devMember.user || devMember.user.bot) return false;
    if (Array.isArray(devMember.roles) && devMember.roles.map(String).includes(DEV_ACCESS_ROLE_ID)) return false;
    const [mainMember, secondMember] = await Promise.all([
      fetchGuildMemberOrNull(MAIN_GUILD_ID, uid),
      fetchGuildMemberOrNull(SECOND_GUILD_ID_EARLY, uid),
    ]);
    if (!devAccessShouldGrant({ isBot: !!devMember.user.bot, inMain: !!mainMember,
      inSecond: !!secondMember, inDev: true, hasRole: false })) return false;
    await api("PUT", "/guilds/" + DEV_GUILD_ID + "/members/" + uid + "/roles/" + DEV_ACCESS_ROLE_ID);
    recordDevAccessGrant("join");
    console.log("dev利用ロール付与（入室時）: user=" + uid);
    return true;
  } finally { devAccessGrantInFlight.delete(uid); }
}
let devAccessStartupScanRunning = false;
let devAccessStartupScanScheduled = false; // 再接続のREADYで走査を繰り返さない
async function scanDevAccessRoleOnStartup(){
  if (devAccessStartupScanRunning) return null;
  devAccessStartupScanRunning = true;
  try {
    const [devMembers, mainMembers, secondMembers] = await Promise.all([
      fetchAllGuildMembers(DEV_GUILD_ID),
      fetchAllGuildMembers(MAIN_GUILD_ID),
      fetchAllGuildMembers(SECOND_GUILD_ID_EARLY),
    ]);
    const userIdSet = (members) => new Set((members || []).map(m => m && m.user && String(m.user.id)).filter(Boolean));
    const candidates = devAccessCandidateUserIds(devMembers, userIdSet(mainMembers), userIdSet(secondMembers));
    const alreadyHadRole = (devMembers || []).filter(m => m && m.user && !m.user.bot
      && Array.isArray(m.roles) && m.roles.map(String).includes(DEV_ACCESS_ROLE_ID)).length;
    let granted = 0, failed = 0;
    for (const uid of candidates) {
      try {
        await api("PUT", "/guilds/" + DEV_GUILD_ID + "/members/" + uid + "/roles/" + DEV_ACCESS_ROLE_ID);
        granted++; recordDevAccessGrant("startup");
      } catch (e) { failed++; console.error("dev利用ロール付与失敗（起動時走査） user=" + uid + ": " + e.message); }
      await sleep(100); // 一括付与でレート制限に当たらないよう少し間隔を空ける
    }
    const run = { at: new Date().toISOString(), devMembers: devMembers.length,
      mainMembers: mainMembers.length, secondMembers: secondMembers.length,
      alreadyHadRole, eligible: candidates.length, granted, failed };
    maintenanceStats.devAccessRole.startupScan = run;
    console.log("dev利用ロール起動時走査: " + JSON.stringify(run));
    return run;
  } finally { devAccessStartupScanRunning = false; }
}
const guildMembersCache=new Map(); // guildId -> {at,members}（bot/user数の再取得を減らす）
async function fetchGuildMembersCached(guildId){
  const gid=String(guildId);
  const hit=guildMembersCache.get(gid);
  if(hit&&Date.now()-hit.at<9*60*1000) return hit.members;
  const members=await fetchAllGuildMembers(gid);
  guildMembersCache.set(gid,{at:Date.now(),members});
  return members;
}
const serverStatsLastUpdate=new Map(); // guildId -> 最後に更新した時刻
const serverStatsTimers=new Map(); // guildId -> 予約タイマー
async function ensureServerStats(guildId){
  const gid=String(guildId);
  if(!SERVER_STATS_GUILD_IDS.includes(gid)) return null;
  const store=serverStatsStore();
  if(!isPlainObject(store[gid])) store[gid]={categoryId:null,channels:{},values:{}};
  const saved=store[gid];
  if(!isPlainObject(saved.channels)) saved.channels={};
  if(!isPlainObject(saved.values)) saved.values={};
  const savedBefore=JSON.stringify({categoryId:saved.categoryId,channels:saved.channels,values:saved.values});
  // 独立した取得は並行に（チャンネル・ロール・鯖情報・メンバー）
  const [channelsRaw,roles,guildInfo,membersCached]=await Promise.all([
    api("GET","/guilds/"+gid+"/channels"),
    api("GET","/guilds/"+gid+"/roles").catch(()=>[]),
    api("GET","/guilds/"+gid+"?with_counts=true").catch(()=>null),
    fetchGuildMembersCached(gid).catch(e=>{ console.error("Server Statsメンバー取得失敗 "+gid+":",e.message); return []; }),
  ]);
  let channels=Array.isArray(channelsRaw)?channelsRaw:[];
  const verifiedRole=Array.isArray(roles)?(roles.find(r=>r.name==="認証済み")||roles.find(r=>r.name==="客")):null;
  const overwrites=serverStatsOverwrites(gid,verifiedRole&&verifiedRole.id,botUserId);
  let category=saved.categoryId?channels.find(c=>String(c.id)===String(saved.categoryId)&&c.type===4):null;
  if(!category) category=channels.find(c=>c.type===4&&c.name===SERVER_STATS_CATEGORY_NAME)||null;
  let createdCategory=false;
  if(!category){
    category=await api("POST","/guilds/"+gid+"/channels",{name:SERVER_STATS_CATEGORY_NAME,type:4,position:0,
      permission_overwrites:overwrites});
    channels.push(category); createdCategory=true;
    console.log("Server Statsカテゴリ作成: "+gid+" "+category.id);
  }else if(!serverStatsOverwritesMatch(category.permission_overwrites,overwrites)){
    category=await api("PATCH","/channels/"+category.id,{permission_overwrites:overwrites});
    console.log("Server Statsカテゴリ権限を鍵表示へ更新: "+gid);
  }
  saved.categoryId=category.id;
  // 既存の統計チャンネルを特定する（保存ID優先、無ければカテゴリ配下の名前で拾う）
  const found={};
  for(const def of SERVER_STATS_DEFS){
    let ch=saved.channels[def.key]?channels.find(c=>String(c.id)===String(saved.channels[def.key])):null;
    if(!ch) ch=channels.find(c=>String(c.parent_id||"")===String(category.id)&&c.type===2
      &&String(c.name||"").startsWith(def.label+":"))||null;
    if(ch) found[def.key]=ch;
  }
  // 数を数える。未作成分は作成後にチャンネル数へ含まれるため先に足す。
  const missing=SERVER_STATS_DEFS.filter(d=>!found[d.key]).length;
  const counts=serverStatsCounts({
    approximateMemberCount:guildInfo&&guildInfo.approximate_member_count,
    channelCount:channels.length+missing,
    roleCount:Array.isArray(roles)?roles.length:0,
    members:membersCached,
  });
  for(let i=0;i<SERVER_STATS_DEFS.length;i++){
    const def=SERVER_STATS_DEFS[i];
    const name=serverStatsChannelName(def.key,counts[def.key]);
    let ch=found[def.key];
    if(!ch){
      ch=await api("POST","/guilds/"+gid+"/channels",{name,type:2,parent_id:category.id,position:i,
        permission_overwrites:overwrites});
      channels.push(ch);
      console.log("Server Statsチャンネル作成: "+gid+" "+name);
    }else if(ch.name!==name||String(ch.parent_id||"")!==String(category.id)||ch.position!==i
      ||!serverStatsOverwritesMatch(ch.permission_overwrites,overwrites)){
      ch=await api("PATCH","/channels/"+ch.id,{name,parent_id:category.id,position:i,
        permission_overwrites:overwrites});
    }
    saved.channels[def.key]=ch.id;
    saved.values[def.key]=counts[def.key];
  }
  if(createdCategory){
    // 一番上へ。既存カテゴリは相対順のまま連番にし直す（触らない指定カテゴリは除く）。
    try{
      const cats=channels.filter(c=>c.type===4&&String(c.id)!==String(category.id)
        &&!BOT_OVERWRITE_SKIP_CATEGORY_IDS.has(String(c.id)))
        .sort((a,b)=>(a.position-b.position)||(BigInt(a.id)<BigInt(b.id)?-1:1));
      const payload=[{id:category.id,position:0},...cats.map((c,i)=>({id:c.id,position:i+1}))];
      await api("PATCH","/guilds/"+gid+"/channels",payload);
    }catch(e){ console.error("Server Statsカテゴリ並べ替え失敗 "+gid+":",e.message); }
  }
  serverStatsLastUpdate.set(gid,Date.now());
  // 数もチャンネルも変わっていなければ保存（fsync）もしない
  if(JSON.stringify({categoryId:saved.categoryId,channels:saved.channels,values:saved.values})!==savedBefore){
    saved.updatedAt=Date.now(); saveVending();
  }
  return counts;
}
async function ensureAllServerStats(){
  const parts=await Promise.all(SERVER_STATS_GUILD_IDS.map((gid)=>withPanelWork("server-stats:"+gid,async()=>{
    try{
      const counts=await ensureServerStats(gid);
      return gid+" "+SERVER_STATS_DEFS.map(d=>d.key+"="+counts[d.key]).join(" ");
    }catch(e){
      console.error("Server Stats更新失敗 "+gid+":",e.message);
      return gid+" error="+e.message;
    }
  })));
  return parts.join(" | ");
}
// 入退室・チャンネル増減のたびに即改名すると制限に当たるため、
// 前回更新から10分経つまでは予約だけしてまとめて更新する。
function scheduleServerStats(guildId){
  const gid=String(guildId||"");
  if(!SERVER_STATS_GUILD_IDS.includes(gid)) return;
  if(serverStatsTimers.has(gid)) return;
  const wait=Math.max(0,SERVER_STATS_UPDATE_MS-(Date.now()-(serverStatsLastUpdate.get(gid)||0)));
  const timer=setTimeout(()=>{
    serverStatsTimers.delete(gid);
    withPanelWork("server-stats:"+gid,()=>ensureServerStats(gid)).catch(e=>console.error("Server Stats更新失敗 "+gid+":",e.message));
  },wait);
  if(timer.unref) timer.unref();
  serverStatsTimers.set(gid,timer);
}


// /setup-talk の固定対象。指定カテゴリとその中は一切触らない。
const TALK_SKIP_CATEGORY_IDS = new Set(["1581570613988818984", "1581252779140325427"]);
const TALK_ALLOWED_CHANNEL_IDS = new Set(["1581248585197158549", "1581248515965853777"]);
const PERM_CREATE_THREADS = PERM_CREATE_PUBLIC_THREADS | PERM_CREATE_PRIVATE_THREADS;

async function handleSetupTalk(d) {
  if (!(await requireAdmin(d))) return;
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  if (String(guildId)!==MAIN_GUILD_ID) { await replyInteraction(d, { content: "この設定は本店専用だよ。" }); return; }
  await deferInteraction(d);
  const opts = {};
  for (const o of (d.data && d.data.options) || []) opts[o.name] = o.value;
  const dryRun = opts.dry_run === true;
  let role;
  if (dryRun) {
    const roles = await api("GET", "/guilds/" + guildId + "/roles");
    role = roles.find((r) => r.name === "客") || roles.find((r) => r.name === "認証済み");
    if (!role) { await editDeferred(d, "dry_runだよ。認証済みロールがまだないから、実行時に作るよ。変更はしてないよ。"); return; }
  } else {
    role = await getOrCreateVerifyRole(guildId);
  }
  const channels = await api("GET", "/guilds/" + guildId + "/channels");
  const foundAllowed = channels.filter((ch) => TALK_ALLOWED_CHANNEL_IDS.has(ch.id));
  let changed = 0;
  let skipped = 0;
  let keptPrivate = 0;
  const failed = [];
  const targets = [];
  // 子チャンネルを先に個別上書きで非同期化してからカテゴリを触る。
  // カテゴリ権限が同期中チャンネルへ伝播して、発言許可チャンネルを潰さないため。
  const ordered = [...channels].sort((a, b) => (a.type === 4 ? 1 : 0) - (b.type === 4 ? 1 : 0));
  for (const ch of ordered) {
    if (TALK_SKIP_CATEGORY_IDS.has(ch.id) || TALK_SKIP_CATEGORY_IDS.has(ch.parent_id)) {
      skipped++;
      continue;
    }
    let overwrites = cloneOverwrites(ch);
    if (isPrivateChannel(ch, channels) || wasPrivateBefore(ch, guildId, role.id)) {
      // 運営・チケット・購入者専用・もともと非公開の場所は、認証済みに見せないまま。
      if (!overwrites.some((o) => o.id === role.id)) { keptPrivate++; continue; }
      overwrites = overwrites.filter((o) => o.id !== role.id);
      keptPrivate++;
    } else if (TALK_ALLOWED_CHANNEL_IDS.has(ch.id)) {
      // 発言できる2チャンネル。ただしスレ立てはここでも禁止。
      // 既存スレッド内での発言だけ許可する。
      mergeOverwrite(overwrites, role.id, PERM_VIEW | PERM_SEND | PERM_SEND_IN_THREADS, PERM_CREATE_THREADS);
    } else {
      // それ以外は閲覧だけ。発言・スレ立て・スレ内発言・VC発話を禁止。
      const denyBits = PERM_TALK | ((ch.type === 2 || ch.type === 13) ? PERM_SPEAK : 0n);
      mergeOverwrite(overwrites, role.id, PERM_VIEW, denyBits);
    }
    targets.push(ch);
    if (dryRun) continue;
    try {
      await api("PATCH", "/channels/" + ch.id, { permission_overwrites: overwrites });
      changed++;
    } catch (e) { failed.push(ch.name + ": " + e.message); console.error("発言権限設定失敗 " + ch.name + ": " + e.message); }
    await sleep(400);
  }
  const missing = [...TALK_ALLOWED_CHANNEL_IDS].filter((id) => !foundAllowed.some((ch) => ch.id === id));
  const warn = missing.length ? "\n注意: 発言許可チャンネルが見つからないID: " + missing.join(", ") : "";
  if (dryRun) {
    await editDeferred(d, "dry_runだよ。変更はしてないよ。対象は" + targets.length + "個、触らないカテゴリ配下は" + skipped + "個、非公開のままは" + keptPrivate + "個。発言できるのは指定2チャンネルだけ、スレ立ては全チャンネル禁止にするよ。" + warn);
    return;
  }
  const failNote = failed.length ? "\n失敗" + failed.length + "個（もう一度実行すれば付け直せるよ）:\n- " + failed.slice(0, 10).join("\n- ") + (failed.length > 10 ? "\n- ほか" + (failed.length - 10) + "個" : "") : "";
  await editDeferred(d, "認証済みが発言できるのは指定2チャンネルだけにしたよ（" + changed + "個を設定、触らないカテゴリ配下" + skipped + "個はそのまま、非公開" + keptPrivate + "個は見えないまま）。他は閲覧だけ、スレ立ては全チャンネル禁止だよ。自分のチケット内はそのまま喋れるよ。" + warn + failNote);
}

// 購入者専用チャンネル＋ロールの対象（バージョンなしのアプリ名）
const BUYER_APPS = [
  "discord改造版", "spotify改造版", "telegram改造版", "tiktok改造版", "twitch改造版", "twitter-（x）改造版", "youtube改造版", "youtube-music改造版", "instagram改造版", "netflix改造版", "app-storeのipaを入手できる", "署名・jit用vpn", "サブスク見放題・画面共有可", "jit・エミュレータの高速化", "iphoneでdiscord-bot起動", "iphoneを軽くする", "ポケモンgo改造版", "roblox改造版", "minecraft", "妖怪ウォッチ1", "apexモバイル", "ブロスタ改造版", "androidエミュレータ", "pspエミュレータ", "psvitaエミュレータ", "3dsエミュレータ", "switchエミュレータ", "アプリ複製（1種類）",
];
const BUYER_CATEGORY_NAME = "購入者専用";
const PERM_READ_HISTORY = 65536n; // 1<<16
const pendingBuyerSetups = new Map(); // key -> { guildId, userId, expires }

function buyerRoleName(app) { return app + "購入者"; }
function buyerChannelName(app) { return app + "-購入者専用"; }

// 購入者ロール自体の権限に VIEW_CHANNEL（1024）を足す（他の権限は保持）。
// ロール自体に付けても、購入者専用チャンネルはチャンネル側上書き
// （@everyone閲覧拒否＋対応ロールのみ許可）が優先されるため、
// 他のIPAの購入者チャンネルは見えない。既に付いていれば何もしない。
async function ensureBuyerRoleViewPermission(guildId, role) {
  const current = BigInt(role.permissions || "0");
  if (current & PERM_VIEW) return false;
  const next = current | PERM_VIEW;
  const updated = await api("PATCH", "/guilds/" + guildId + "/roles/" + role.id, {
    permissions: String(next),
  });
  role.permissions = (updated && updated.permissions) || String(next);
  await sleep(400);
  return true;
}

// mergeOverwrite の type 指定版（bot本人は type 1 = メンバー）
function mergeOverwriteTyped(overwrites, id, type, allowBits, denyBits) {
  let ow = overwrites.find((o) => o.id === id);
  if (!ow) { ow = { id, type, allow: "0", deny: "0" }; overwrites.push(ow); }
  ow.type = type;
  let allow = BigInt(ow.allow), deny = BigInt(ow.deny);
  allow = (allow | allowBits) & ~denyBits;
  deny = (deny | denyBits) & ~allowBits;
  ow.allow = String(allow); ow.deny = String(deny);
  return overwrites;
}

// 客ロール（認証済み全員が持つロール）。購入者専用エリアには閲覧許可を付けない
function buyerCustomerRoles(roles) {
  return roles.filter((r) => r.name === "客" || r.name === "認証済み");
}

// 既存の上書きがある場合だけ閲覧を拒否に寄せる（上書き自体は増やさない）
function stripViewAllow(overwrites, roleId) {
  if (overwrites.some((o) => o.id === roleId)) {
    mergeOverwrite(overwrites, roleId, 0n, PERM_VIEW);
  }
  return overwrites;
}

// 購入者専用チャンネルの権限:
// @everyone 閲覧・発言不可 / 対応ロールのみ閲覧＋履歴（発言不可） / bot・運営 閲覧・発言可。
// 他の購入者ロールや客ロールに閲覧許可が残っていたら剥がす。
// チャンネル個別の上書きがカテゴリより優先される（カテゴリ権限は同期チャンネルにしか
// 伝播しない）ので、この形なら他のIPAの購入者にはこのチャンネルが見えない。
function buildBuyerChannelOverwrites(base, guildId, role, meId, staffRole, roles) {
  // カテゴリ/既存チャンネルの上書きは継承しない（認証済み等の閲覧許可残りを防ぐ）
  let ow = [];
  ow = mergeOverwrite(ow, guildId, 0n, PERM_VIEW | PERM_TALK);
  ow = mergeOverwrite(ow, role.id, PERM_VIEW | PERM_READ_HISTORY, PERM_TALK);
  if (meId) ow = mergeOverwriteTyped(ow, meId, 1, PERM_VIEW | PERM_READ_HISTORY | PERM_SEND, 0n);
  const staffIds = new Set();
  if (staffRole) staffIds.add(staffRole.id);
  for (const r of roles || []) if (r.id !== guildId && r.id !== role.id && isStaffRoleName(r.name)) staffIds.add(r.id);
  for (const id of staffIds) ow = mergeOverwrite(ow, id, PERM_VIEW | PERM_READ_HISTORY | PERM_SEND, 0n);
  return ow;
}

function overwritesEqual(a, b) {
  const norm = (list) => (list || [])
    .map((o) => o.id + ":" + o.type + ":" + String(o.allow) + ":" + String(o.deny))
    .sort().join("|");
  return norm(a) === norm(b);
}

// カテゴリ「購入者専用」の権限を整える。必ず各チャンネルの権限を整えた後に呼ぶこと。
// 理由: Discordではカテゴリ権限は「同期」している子チャンネルにだけ自動伝播し、
// 個別上書きのある（非同期の）チャンネルには継承されない。先に全購入者チャンネルへ
// 個別上書きを付けて非同期化しておけば、カテゴリに全購入者ロールの閲覧許可を付けても
// 各チャンネルは対応ロールだけが見える形のままになる。
// カテゴリ配下に同期したままのチャンネルがあれば、botの上書きを足して
// 非同期化してからカテゴリを変更し、全購入者ロールに見える事故を防ぐ。
async function fixBuyerCategory(guildId, cat, channels, roles, meId, staffRole) {
  let protectedStray = 0;
  for (const ch of channels) {
    if (ch.type === 4 || ch.parent_id !== cat.id) continue;
    // 購入者チャンネルも含め、カテゴリと同期したままの子は全部非同期化してから
    // カテゴリを変更する（同期中だと全購入者ロールの許可が伝播してしまうため）。
    // 個別上書きのある通常の購入者チャンネルはここでは触らない。
    if (!overwritesEqual(ch.permission_overwrites, cat.permission_overwrites)) continue;
    // 同期中チャンネル: 現在の権限を保ったまま bot 上書きを足して非同期化する
    const ow = mergeOverwriteTyped(cloneOverwrites(ch), meId, 1, PERM_VIEW | PERM_READ_HISTORY | PERM_SEND, 0n);
    await api("PATCH", "/channels/" + ch.id, { permission_overwrites: ow });
    protectedStray++;
    await sleep(400);
  }
  let ow = cloneOverwrites(cat);
  ow = mergeOverwrite(ow, guildId, 0n, PERM_VIEW);
  for (const r of buyerCustomerRoles(roles)) ow = stripViewAllow(ow, r.id);
  // 固定30組に加え、フォームで作った任意の「◯◯購入者」ロールにもカテゴリ閲覧を付ける。
  // 既存のカテゴリ上書きは cloneOverwrites で保持したまま追加する。
  for (const role of roles) {
    if (role.name.endsWith("購入者")) ow = mergeOverwrite(ow, role.id, PERM_VIEW, PERM_TALK);
  }
  ow = mergeOverwriteTyped(ow, meId, 1, PERM_VIEW | PERM_READ_HISTORY | PERM_SEND, 0n);
  if (staffRole) ow = mergeOverwrite(ow, staffRole.id, PERM_VIEW | PERM_READ_HISTORY | PERM_SEND, 0n);
  // 雇ったスタッフ用ロール「スタッフ」も運営と同じく閲覧・発言可
  const hiredStaffRole = roles.find((r) => r.name === "スタッフ");
  if (hiredStaffRole) ow = mergeOverwrite(ow, hiredStaffRole.id, PERM_VIEW | PERM_READ_HISTORY | PERM_SEND, 0n);
  await api("PATCH", "/channels/" + cat.id, { permission_overwrites: ow });
  return { protectedStray };
}

async function handleSetupBuyerChannels(d) {
  if (!(await requireAdmin(d))) return;
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  let channels, roles;
  try {
    channels = await api("GET", "/guilds/" + guildId + "/channels");
    roles = await api("GET", "/guilds/" + guildId + "/roles");
  } catch (e) {
    await replyInteraction(d, { content: "チャンネル／ロール一覧の取得に失敗: " + e.message });
    return;
  }
  const catExists = channels.some((c) => c.type === 4 && bareChannelName(c.name) === BUYER_CATEGORY_NAME);
  const lines = BUYER_APPS.map((app) => {
    const roleExists = roles.some((r) => r.name === buyerRoleName(app));
    const chExists = channels.some((c) => c.type === 0 && bareChannelName(c.name) === buyerChannelName(app));
    const mark = (roleExists && chExists) ? "既にあるので権限だけ整える" : "作成";
    return "- " + buyerRoleName(app) + " / #" + buyerChannelName(app) + "（" + mark + "）";
  });
  const key = Math.random().toString(36).slice(2, 10);
  pendingBuyerSetups.set(key, {
    guildId,
    userId: d.member && d.member.user ? d.member.user.id : null,
    expires: Date.now() + 5 * 60 * 1000,
  });
  await replyInteraction(d, {
    content:
      "カテゴリ「" + BUYER_CATEGORY_NAME + "」" + (catExists ? "（既存）" : "（新規作成）") +
      "の下に、購入者専用チャンネルと対応ロールを" + BUYER_APPS.length + "組作るよ。\n" +
      "@everyoneは閲覧不可、対応ロールは閲覧のみ（発言不可）、botと運営ロールは閲覧・発言可にするよ。購入者ロール自体にも「チャンネルを見る」権限を付けるよ。\n" +
      "カテゴリにも全購入者ロールの閲覧許可を付けるけど、各チャンネルは対応ロールだけが見える形のままにするよ。\n" +
      lines.join("\n"),
    components: [{ type: 1, components: [
      { type: 2, style: 1, label: "作る", custom_id: "buyerch:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "buyerch-cancel:" + key },
    ] }],
  });
}

async function handleSetupBuyerConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("buyerch-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingBuyerSetups.get(key);
  pendingBuyerSetups.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!pending || pending.expires < Date.now()) {
    await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" });
    return;
  }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) {
    await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" });
    return;
  }
  const guildId = pending.guildId;
  await deferInteraction(d);
  try {
    const me = await api("GET", "/users/@me");
    let channels = await api("GET", "/guilds/" + guildId + "/channels");
    let roles = await api("GET", "/guilds/" + guildId + "/roles");
    const staffRole = roles.find((r) => r.name === "運営") || null;

    // カテゴリは最初 @everyone 閲覧不可だけで作る。全購入者ロールの閲覧許可は、
    // 各チャンネルを非同期化した後で fixBuyerCategory が最後に付ける
    // （先にカテゴリを変えると同期中チャンネルへ伝播してしまうため）。
    let cat = channels.find((c) => c.type === 4 && bareChannelName(c.name) === BUYER_CATEGORY_NAME);
    if (!cat) {
      cat = await api("POST", "/guilds/" + guildId + "/channels", {
        name: BUYER_CATEGORY_NAME,
        type: 4,
        permission_overwrites: [{ id: guildId, type: 0, allow: "0", deny: String(PERM_VIEW) }],
      });
      channels.push(cat);
      await sleep(400);
    }

    let madeRoles = 0, madeChannels = 0, fixedChannels = 0, fixedRoles = 0;
    const failed = [];
    for (const app of BUYER_APPS) {
      try {
        let role = roles.find((r) => r.name === buyerRoleName(app));
        if (!role) {
          role = await api("POST", "/guilds/" + guildId + "/roles", {
            name: buyerRoleName(app), color: 0x7B6DC5, permissions: String(PERM_VIEW), mentionable: false, hoist: false,
          });
          roles.push(role);
          madeRoles++;
          await sleep(400);
        } else if (await ensureBuyerRoleViewPermission(guildId, role)) {
          fixedRoles++;
        }
        // @everyone: 閲覧・発言不可 / 対応ロールのみ閲覧＋履歴 / bot・運営: 閲覧・発言可
        const buildOverwrites = (base) =>
          buildBuyerChannelOverwrites(base, guildId, role, me.id, staffRole, roles);
        const existingCh = channels.find((c) => c.type === 0 && bareChannelName(c.name) === buyerChannelName(app));
        if (!existingCh) {
          const ch = await api("POST", "/guilds/" + guildId + "/channels", {
            name: buyerChannelName(app),
            type: 0,
            parent_id: cat.id,
            topic: app + "購入者専用｜更新IPAをここに貼ります",
            permission_overwrites: buildOverwrites([]),
          });
          channels.push(ch);
          madeChannels++;
        } else {
          // 既存チャンネルは消さず、カテゴリ配下へ移して権限を正しい形に整える。
          // lock_permissions: false でカテゴリ権限への同期はしない。
          await api("PATCH", "/channels/" + existingCh.id, {
            parent_id: cat.id,
            lock_permissions: false,
            permission_overwrites: buildOverwrites(cloneOverwrites(existingCh)),
          });
          existingCh.parent_id = cat.id;
          fixedChannels++;
        }
        await sleep(400);
      } catch (e) {
        failed.push(app + ": " + e.message);
        console.error("購入者専用セットアップ失敗 " + app + ": " + e.message);
        if (String(e.message).includes("429")) await sleep(5000);
      }
    }
    // チャンネルが全部非同期化できた時だけ、最後にカテゴリ権限を整える。
    // 失敗が残っていると同期中チャンネルへ全購入者ロールの許可が伝播しかねない。
    let categoryNote = "";
    if (!failed.length) {
      const { protectedStray } = await fixBuyerCategory(guildId, cat, channels, roles, me.id, staffRole);
      categoryNote = "\nカテゴリ「" + BUYER_CATEGORY_NAME + "」も整えたよ（@everyone閲覧不可、全購入者ロールにカテゴリ閲覧許可。各チャンネルは対応ロールだけ見えるよ）。" +
        (protectedStray ? "\n※カテゴリと同期していたチャンネル" + protectedStray + "個は同期を外して保護したよ。" : "");
    } else {
      categoryNote = "\n※失敗が残っているのでカテゴリ権限の変更は保留したよ。直してから /fix-buyer-permissions を実行してね。";
    }
    await editDeferred(d,
      "購入者専用チャンネルのセットアップ完了だよ。\n" +
      "ロール作成" + madeRoles + "個 / 既存ロールへ「チャンネルを見る」追加" + fixedRoles + "個 / チャンネル作成" + madeChannels + "個 / 既存チャンネルの権限整備" + fixedChannels + "個" +
      categoryNote +
      (staffRole ? "" : "\n※「運営」ロールが見つからなかったので、運営への閲覧許可は付けていないよ（管理者権限の人はそのまま見えるよ）。") +
      (failed.length ? "\n失敗:\n" + failed.join("\n") : "") +
      "\n購入者には対応する「◯◯購入者」ロールを付けてね。");
  } catch (e) {
    try { await editDeferred(d, "購入者専用セットアップに失敗: " + e.message); } catch (e2) { /* ignore */ }
  }
}

// 購入者専用エリアの権限付け直し。作成はしない（不足は報告のみ）。
// 順序が大事: ①各チャンネルに個別上書きを付けて非同期化
//               ②最後にカテゴリへ全購入者ロールの閲覧許可
// 逆順だとカテゴリ変更が同期中チャンネルへ伝播し、全購入者ロールに見えてしまう。
async function handleFixBuyerPermissions(d) {
  if (!(await requireAdmin(d))) return;
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await deferInteraction(d);
  try {
    const me = await api("GET", "/users/@me");
    const channels = await api("GET", "/guilds/" + guildId + "/channels");
    const roles = await api("GET", "/guilds/" + guildId + "/roles");
    const staffRole = roles.find((r) => r.name === "運営") || null;
    const cat = channels.find((c) => c.type === 4 && bareChannelName(c.name) === BUYER_CATEGORY_NAME) || null;

    let fixedChannels = 0, fixedRoles = 0;
    const missing = [];
    const failed = [];
    for (const app of BUYER_APPS) {
      const role = roles.find((r) => r.name === buyerRoleName(app));
      const ch = channels.find((c) => c.type === 0 && bareChannelName(c.name) === buyerChannelName(app));
      if (!role || !ch) {
        missing.push(app + "（" + (!role ? "ロールなし" : "") + (!role && !ch ? "・" : "") + (!ch ? "チャンネルなし" : "") + "）");
        // チャンネルが無くても、既存の購入者ロール自体には VIEW_CHANNEL を足す
        if (role) {
          try {
            if (await ensureBuyerRoleViewPermission(guildId, role)) fixedRoles++;
          } catch (e) {
            failed.push(app + "（ロール権限）: " + e.message);
            console.error("購入者ロール権限の付け直し失敗 " + app + ": " + e.message);
            if (String(e.message).includes("429")) await sleep(5000);
          }
        }
        continue;
      }
      try {
        if (await ensureBuyerRoleViewPermission(guildId, role)) fixedRoles++;
        const body = {
          permission_overwrites: buildBuyerChannelOverwrites(cloneOverwrites(ch), guildId, role, me.id, staffRole, roles),
        };
        if (cat && ch.parent_id !== cat.id) {
          body.parent_id = cat.id;
          body.lock_permissions = false;
        }
        await api("PATCH", "/channels/" + ch.id, body);
        if (cat) ch.parent_id = cat.id;
        fixedChannels++;
        await sleep(400);
      } catch (e) {
        failed.push(app + ": " + e.message);
        console.error("購入者権限の付け直し失敗 " + app + ": " + e.message);
        if (String(e.message).includes("429")) await sleep(5000);
      }
    }

    // フォーム（/buyer-channel-form）で作った固定30組以外の組も付け直す。
    // 表示名とチャンネル名が違う場合（例: ロール「Spotify購入者」/
    // チャンネル「spotify-購入者専用」）があるため、トピックの表示名と
    // 正規化した名前の両方で対応ロールを探す。
    const handledChannelNames = new Set(BUYER_APPS.map((app) => buyerChannelName(app)));
    const handledRoleNames = new Set(BUYER_APPS.map((app) => buyerRoleName(app)));
    for (const ch of channels) {
      if (ch.type !== 0 || !bareChannelName(ch.name).endsWith("-購入者専用") || handledChannelNames.has(ch.name)) continue;
      const prefix = bareChannelName(ch.name).slice(0, -"-購入者専用".length);
      const topicMatch = String(ch.topic || "").match(/^(.+?)購入者専用/);
      const role = roles.find((r) => r.name.endsWith("購入者") && (
        (topicMatch && r.name === topicMatch[1] + "購入者") ||
        normalizeBuyerAppName(r.name) === prefix
      )) || null;
      if (!role) {
        missing.push(ch.name + "（対応ロールなし）");
        continue;
      }
      handledRoleNames.add(role.name);
      try {
        if (await ensureBuyerRoleViewPermission(guildId, role)) fixedRoles++;
        const body = {
          permission_overwrites: buildBuyerChannelOverwrites(cloneOverwrites(ch), guildId, role, me.id, staffRole, roles),
        };
        if (cat && ch.parent_id !== cat.id) {
          body.parent_id = cat.id;
          body.lock_permissions = false;
        }
        await api("PATCH", "/channels/" + ch.id, body);
        if (cat) ch.parent_id = cat.id;
        fixedChannels++;
        await sleep(400);
      } catch (e) {
        failed.push(ch.name + ": " + e.message);
        console.error("購入者権限の付け直し失敗 " + ch.name + ": " + e.message);
        if (String(e.message).includes("429")) await sleep(5000);
      }
    }
    // チャンネルが見つからなかった購入者ロールにも VIEW_CHANNEL だけは足す
    for (const role of roles) {
      if (!role.name.endsWith("購入者") || handledRoleNames.has(role.name)) continue;
      missing.push(role.name + "（対応チャンネルなし）");
      try {
        if (await ensureBuyerRoleViewPermission(guildId, role)) fixedRoles++;
      } catch (e) {
        failed.push(role.name + "（ロール権限）: " + e.message);
        console.error("購入者ロール権限の付け直し失敗 " + role.name + ": " + e.message);
        if (String(e.message).includes("429")) await sleep(5000);
      }
    }

    let categoryNote;
    if (!cat) {
      categoryNote = "\n※カテゴリ「" + BUYER_CATEGORY_NAME + "」が見つからなかったので、カテゴリ権限は変更していないよ。先に /setup-buyer-channels を実行してね。";
    } else if (failed.length) {
      categoryNote = "\n※失敗が残っているのでカテゴリ権限の変更は保留したよ（同期中チャンネルへの伝播防止）。もう一度実行してね。";
    } else {
      const { protectedStray } = await fixBuyerCategory(guildId, cat, channels, roles, me.id, staffRole);
      categoryNote = "\nカテゴリ「" + BUYER_CATEGORY_NAME + "」も整えたよ（@everyone閲覧不可、全購入者ロールにカテゴリ閲覧許可、客ロールは閲覧不可）。" +
        "\n各チャンネルは個別上書きで対応ロールだけが見える形なので、他のIPAの購入者には見えないよ。" +
        (protectedStray ? "\n※カテゴリと同期していたチャンネル" + protectedStray + "個は同期を外して保護したよ。" : "");
    }
    await editDeferred(d,
      "購入者専用の権限を付け直したよ。\n" +
      "購入者ロールへ「チャンネルを見る」追加" + fixedRoles + "個 / チャンネル整備" + fixedChannels + "個" + categoryNote +
      (staffRole ? "" : "\n※「運営」ロールが見つからなかったので、運営への閲覧許可は付けていないよ（管理者権限の人はそのまま見えるよ）。") +
      (missing.length ? "\n不足（作成はしていないよ。/setup-buyer-channels で作ってね）:\n- " + missing.join("\n- ") : "") +
      (failed.length ? "\n失敗:\n" + failed.join("\n") : ""));
  } catch (e) {
    try { await editDeferred(d, "購入者権限の付け直しに失敗: " + e.message); } catch (e2) { /* ignore */ }
  }
}

// ---- 購入者チャンネル作成フォーム ----
// /buyer-channel-form でボタン付きパネルを投稿し、ボタン→モーダルで
// 任意のアプリ名の購入者専用チャンネル＋対応ロールを1組作る。
// custom_id は固定文字列なので、botを再起動してもパネルのボタンは効く。
function isAdminInteraction(d) {
  return isOwnerUserId(interactionUserId(d)); // 運営操作は本人だけ（Administratorだけでは不可）
}

async function handleBuyerChannelForm(d) {
  if (!(await requireAdmin(d))) return;
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  if (!d.guild_id || !d.channel_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await api("POST", "/channels/" + d.channel_id + "/messages", panelContainerBody(
    "購入者専用チャンネル作成\n\n下のボタンを押してアプリ名を入力すると、購入者だけ見れる専用チャンネルと対応ロールが自動で作られます。権限設定も自動です（管理者のみ）。",
    [{ type: 1, components: [{ type: 2, style: 1, label: "購入者チャンネルを作る", custom_id: "buyer_form_open" }] }]
  ));
  await replyInteraction(d, { content: "フォームを投稿したよ。" });
}

async function handleBuyerFormOpen(d) {
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  const field = (id, label, required, placeholder) => ({
    type: 1,
    components: [{ type: 4, custom_id: id, label, style: 1, required, placeholder, max_length: 50 }],
  });
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 9, // MODAL
    data: {
      custom_id: "buyer_form_modal",
      title: "購入者専用チャンネル作成",
      components: [
        field("buyer_app_name", "アプリ名", true, "例: spotify"),
        field("buyer_display_name", "表示名（省略可・ロール名と説明に使う）", false, "例: Spotify"),
      ],
    },
  });
}

// アプリ名をチャンネル名の素に整える。英字は小文字化、空白はハイフン、
// チャンネル名に使えない記号は落とす。日本語名（例: アプリ複製）はそのまま残る。
function normalizeBuyerAppName(raw) {
  let name = String(raw || "").trim();
  name = name.replace(/-?購入者専用$/, "").replace(/購入者$/, "").trim();
  name = name.toLowerCase().replace(/\s+/g, "-");
  name = name.replace(/[#@:!?"'`<>\/\\|*~^=+,.;()[\]{}]/g, "");
  name = name.replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  return name.slice(0, 80);
}

async function handleBuyerFormModal(d) {
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const values = {};
  for (const row of (d.data.components || [])) {
    if (row.component) values[row.component.custom_id] = row.component.value;
    for (const c of (row.components || [])) values[c.custom_id] = c.value;
  }
  const app = normalizeBuyerAppName(values.buyer_app_name);
  if (!app) {
    await replyInteraction(d, { content: "アプリ名が空か、チャンネル名に使える文字がなかったよ。例: spotify" });
    return;
  }
  const display = String(values.buyer_display_name || "").trim()
    .replace(/購入者$/, "").trim().slice(0, 80) || app;
  const roleName = buyerRoleName(display);
  const channelName = buyerChannelName(app);

  await deferInteraction(d); // ephemeral（本人だけに見える）
  try {
    const me = await api("GET", "/users/@me");
    const channels = await api("GET", "/guilds/" + guildId + "/channels");
    const roles = await api("GET", "/guilds/" + guildId + "/roles");
    const staffRole = roles.find((r) => r.name === "運営") || null;

    // 1. ロール（既存なら再利用＋VIEW_CHANNEL を足す）
    let role = roles.find((r) => r.name === roleName);
    let roleNote;
    if (!role) {
      role = await api("POST", "/guilds/" + guildId + "/roles", {
        name: roleName, color: 0x7B6DC5, permissions: String(PERM_VIEW), mentionable: false, hoist: false,
      });
      roles.push(role);
      roleNote = "ロール「" + roleName + "」を作成";
      await sleep(400);
    } else {
      const added = await ensureBuyerRoleViewPermission(guildId, role);
      roleNote = "ロール「" + roleName + "」は既存を再利用" + (added ? "（「チャンネルを見る」を追加）" : "");
    }

    // 2. カテゴリ（無ければ @everyone 閲覧拒否だけで作る。全購入者ロールの許可は最後）
    let cat = channels.find((c) => c.type === 4 && bareChannelName(c.name) === BUYER_CATEGORY_NAME);
    if (!cat) {
      cat = await api("POST", "/guilds/" + guildId + "/channels", {
        name: BUYER_CATEGORY_NAME,
        type: 4,
        permission_overwrites: [{ id: guildId, type: 0, allow: "0", deny: String(PERM_VIEW) }],
      });
      channels.push(cat);
      await sleep(400);
    }

    // 3. チャンネル（既存ならカテゴリ配下へ移して権限だけ整える）
    //    @everyone 閲覧・発言拒否 / 対応ロール閲覧＋履歴のみ / bot・運営 閲覧・発言可 /
    //    他の購入者ロール・客ロールは閲覧拒否
    const buildOverwrites = (base) =>
      buildBuyerChannelOverwrites(base, guildId, role, me.id, staffRole, roles);
    let ch = channels.find((c) => c.type === 0 && bareChannelName(c.name) === bareChannelName(channelName));
    let channelNote;
    if (!ch) {
      ch = await api("POST", "/guilds/" + guildId + "/channels", {
        name: channelName,
        type: 0,
        parent_id: cat.id,
        topic: display + "購入者専用｜更新IPAをここに貼ります",
        permission_overwrites: buildOverwrites([]),
      });
      channels.push(ch);
      channelNote = "チャンネル <#" + ch.id + ">（#" + channelName + "）を作成";
    } else {
      await api("PATCH", "/channels/" + ch.id, {
        parent_id: cat.id,
        lock_permissions: false, // カテゴリ権限へ同期させない
        permission_overwrites: buildOverwrites(cloneOverwrites(ch)),
      });
      ch.parent_id = cat.id;
      channelNote = "チャンネル <#" + ch.id + ">（#" + channelName + "）は既存の権限を整備";
    }
    await sleep(400);

    // 4. 最後にカテゴリ権限（このロール含む全購入者ロールへ閲覧許可を追加。
    //    チャンネル個別上書きを先に整えて非同期化してあるので伝播しない）
    const { protectedStray } = await fixBuyerCategory(guildId, cat, channels, roles, me.id, staffRole);

    await editDeferred(d,
      "購入者専用チャンネルを用意したよ。\n" +
      "- " + roleNote + "\n" +
      "- " + channelNote + "\n" +
      "- カテゴリ「" + BUYER_CATEGORY_NAME + "」の権限も整えたよ（@everyone閲覧不可、購入者ロールにカテゴリ閲覧許可。各チャンネルは対応ロールだけ見えるよ）" +
      (protectedStray ? "\n※カテゴリと同期していたチャンネル" + protectedStray + "個は同期を外して保護したよ。" : "") +
      (staffRole ? "" : "\n※「運営」ロールが見つからなかったので、運営への閲覧許可は付けていないよ（管理者権限の人はそのまま見えるよ）。") +
      "\n購入者にはロール「" + roleName + "」を付けてね。");
  } catch (e) {
    console.error("buyer_form_modalに失敗:", e.message);
    try { await editDeferred(d, "購入者専用チャンネルの作成に失敗: " + e.message); } catch (e2) { /* ignore */ }
  }
}

// ---- スタッフ用ロール ----
// /setup-staff-role でロール「スタッフ」を作り（既存なら権限を整え）、
// 運営・チケット・購入者専用など非公開カテゴリ／チャンネルに
// 閲覧＋発言＋履歴閲覧の許可を付ける。通常チャンネルは触らない。
// ロール自体の権限は VIEW_CHANNEL / SEND_MESSAGES / READ_MESSAGE_HISTORY /
// MANAGE_MESSAGES / MANAGE_CHANNELS の5つだけ
// （KICK・BAN・MANAGE_ROLES・ADMINISTRATORは付けない）。
const STAFF_ROLE_NAME = "スタッフ";
const PERM_MANAGE_CHANNELS = 16n; // 1<<4
const PERM_MANAGE_MESSAGES = 8192n; // 1<<13
const STAFF_ROLE_PERMISSIONS = PERM_VIEW | PERM_SEND | PERM_READ_HISTORY | PERM_MANAGE_MESSAGES | PERM_MANAGE_CHANNELS;
const STAFF_CHANNEL_ALLOW = PERM_VIEW | PERM_SEND | PERM_READ_HISTORY;
const pendingStaffSetups = new Map(); // key -> { guildId, userId, expires }

// スタッフに見せる対象: 非公開カテゴリ自体＋その配下＋非公開チャンネル名のもの。
// スレッド（type 11/12）は権限上書きを持てないので除く。
function staffTargets(channels) {
  return channels.filter((ch) => ch.type !== 11 && ch.type !== 12 && isPrivateChannel(ch, channels));
}

async function handleSetupStaffRole(d) {
  if (!(await requireAdmin(d))) return;
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  let channels, roles;
  try {
    channels = await api("GET", "/guilds/" + guildId + "/channels");
    roles = await api("GET", "/guilds/" + guildId + "/roles");
  } catch (e) {
    await replyInteraction(d, { content: "チャンネル／ロール一覧の取得に失敗: " + e.message });
    return;
  }
  const roleExists = roles.some((r) => r.name === STAFF_ROLE_NAME);
  const targets = staffTargets(channels);
  const categories = targets.filter((c) => c.type === 4);
  const childChannels = targets.filter((c) => c.type !== 4);
  const foundCatNames = categories.map((c) => c.name);
  const missingCatNames = [...PRIVATE_CATEGORY_NAMES].filter((n) => !foundCatNames.includes(n));
  const key = Math.random().toString(36).slice(2, 10);
  pendingStaffSetups.set(key, {
    guildId,
    userId: d.member && d.member.user ? d.member.user.id : null,
    expires: Date.now() + 5 * 60 * 1000,
  });
  await replyInteraction(d, {
    content:
      "ロール「" + STAFF_ROLE_NAME + "」を" + (roleExists ? "既存のものを使って権限を整える" : "新規作成する") + "よ。\n" +
      "ロール自体の権限は「チャンネルを見る／メッセージを送信／メッセージ履歴を読む／メッセージの管理／チャンネルの管理」の5つだけ（KICK・BAN・ロールの管理・管理者は付けない）。色は紫、メンション可、メンバー一覧に表示するよ。" +
      (roleExists ? "\n※既存ロールの権限はこの5つに揃えるよ（余分な権限は外れるよ）。" : "") + "\n" +
      "※注意：「チャンネルの管理」があると、スタッフは自分が見えるチャンネルの設定や権限上書きも変更できるよ。購入者専用チャンネルが見えるスタッフは、その権限も変えられるよ。\n" +
      "非公開エリア（カテゴリ" + categories.length + "個" +
      (foundCatNames.length ? "：" + foundCatNames.join("、") : "") +
      "／チャンネル" + childChannels.length + "個）に、スタッフの閲覧＋発言＋履歴閲覧の許可を付けるよ。購入者専用チャンネルも運営と同じく閲覧・発言可だよ。\n" +
      "認証チャンネル等の通常チャンネルはそのまま触らないよ。" +
      (missingCatNames.length ? "\n※カテゴリ「" + missingCatNames.join("」「") + "」は見つからなかったよ（無ければその分は対象なし）。" : ""),
    components: [{ type: 1, components: [
      { type: 2, style: 1, label: "作る", custom_id: "staffrole:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "staffrole-cancel:" + key },
    ] }],
  });
}

async function handleSetupStaffConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("staffrole-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingStaffSetups.get(key);
  pendingStaffSetups.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!pending || pending.expires < Date.now()) {
    await replyInteraction(d, { content: "期限切れだよ。もう一度コマンドを実行してね。" });
    return;
  }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) {
    await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" });
    return;
  }
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  const guildId = pending.guildId;
  await deferInteraction(d);
  try {
    const channels = await api("GET", "/guilds/" + guildId + "/channels");
    const roles = await api("GET", "/guilds/" + guildId + "/roles");

    // 1. ロール（既存なら権限・色・メンション・表示を正しい形に揃える）
    let role = roles.find((r) => r.name === STAFF_ROLE_NAME);
    let roleNote;
    const roleBody = {
      color: 0x7B6DC5,
      permissions: String(STAFF_ROLE_PERMISSIONS),
      mentionable: true,
      hoist: true,
    };
    if (!role) {
      role = await api("POST", "/guilds/" + guildId + "/roles",
        Object.assign({ name: STAFF_ROLE_NAME }, roleBody));
      roleNote = "ロール「" + STAFF_ROLE_NAME + "」を作成";
      await sleep(400);
    } else {
      const alreadyOk =
        BigInt(role.permissions || "0") === STAFF_ROLE_PERMISSIONS &&
        role.color === 0x7B6DC5 && role.mentionable === true && role.hoist === true;
      if (!alreadyOk) {
        role = await api("PATCH", "/guilds/" + guildId + "/roles/" + role.id, roleBody);
        await sleep(400);
      }
      roleNote = "ロール「" + STAFF_ROLE_NAME + "」は既存を" + (alreadyOk ? "そのまま使用（権限は既に正しい形）" : "使って権限を整備");
    }

    // 2. 非公開エリアに閲覧＋発言＋履歴の許可。
    //    子チャンネルを先に整えてからカテゴリを変更する
    //    （カテゴリ権限は同期中チャンネルにだけ伝播するので、順序を守れば
    //     購入者専用カテゴリの他ロール許可が各チャンネルへ広がる事故を防げる）。
    const targets = staffTargets(channels);
    const ordered = targets.filter((c) => c.type !== 4).concat(targets.filter((c) => c.type === 4));
    let updated = 0, already = 0;
    const failed = [];
    for (const ch of ordered) {
      const existing = (ch.permission_overwrites || []).find((o) => o.id === role.id);
      if (existing &&
          (BigInt(existing.allow) & STAFF_CHANNEL_ALLOW) === STAFF_CHANNEL_ALLOW &&
          !(BigInt(existing.deny) & STAFF_CHANNEL_ALLOW)) {
        already++;
        continue;
      }
      try {
        const ow = mergeOverwrite(cloneOverwrites(ch), role.id, STAFF_CHANNEL_ALLOW, 0n);
        await api("PATCH", "/channels/" + ch.id, { permission_overwrites: ow });
        updated++;
        await sleep(400);
      } catch (e) {
        failed.push(ch.name + ": " + e.message);
        console.error("スタッフ権限設定失敗 " + ch.name + ": " + e.message);
        if (String(e.message).includes("429")) await sleep(5000);
      }
    }

    await editDeferred(d,
      "スタッフ用ロールのセットアップ完了だよ。\n" +
      "- " + roleNote + "（権限はチャンネルを見る／メッセージを送信／履歴を読む／メッセージの管理／チャンネルの管理の5つ、KICK・BAN・ロールの管理・管理者なし、紫・メンション可・メンバー一覧に表示）\n" +
      "- 非公開エリアの権限設定" + updated + "個 / 既に設定済み" + already + "個（運営・チケット・購入者専用など。購入者専用も閲覧・発言可）" +
      (failed.length
        ? "\n失敗" + failed.length + "個（もう一度実行すれば付け直せるよ）:\n- " +
          failed.slice(0, 10).join("\n- ") + (failed.length > 10 ? "\n- ほか" + (failed.length - 10) + "個" : "")
        : "") +
      "\n雇ったスタッフにロール「" + STAFF_ROLE_NAME + "」を付けてね。");
  } catch (e) {
    console.error("setup-staff-roleに失敗:", e.message);
    try { await editDeferred(d, "スタッフ用ロールのセットアップに失敗: " + e.message); } catch (e2) { /* ignore */ }
  }
}

// ---- 権限スキャン（読み取り専用） ----
// /scan-permissions でサーバー全体の権限設定を点検する。何も変更しない。
// 上書きの有無だけでなく、@everyone／客／購入者ロールだけを持つ人の
// 実効権限（ベース権限→@everyone上書き→ロール上書き集約）でも判定する。
function scanPermissions(guildId, channels, roles) {
  const sections = [
    { title: "購入者専用チャンネル", items: [] },
    { title: "カテゴリ「" + BUYER_CATEGORY_NAME + "」", items: [] },
    { title: "運営・チケットなど非公開エリア", items: [] },
    { title: "認証前に見えるチャンネル", items: [] },
    { title: "スタッフロール", items: [] },
    { title: "同名の重複", items: [] },
    { title: "カテゴリ同期", items: [] },
  ];
  const add = (idx, text) => sections[idx].items.push(text);
  const byId = new Map(channels.map((c) => [c.id, c]));
  const everyoneRole = roles.find((r) => r.id === guildId) || null;
  const customerRoles = buyerCustomerRoles(roles);
  const buyerRoles = roles.filter((r) => r.name.endsWith("購入者"));
  const buyerChannels = channels.filter(
    (c) => c.type !== 4 && c.type !== 11 && c.type !== 12 && bareChannelName(c.name).endsWith("-購入者専用")
  );
  const buyerCats = channels.filter((c) => c.type === 4 && bareChannelName(c.name) === BUYER_CATEGORY_NAME);
  const buyerCat = buyerCats[0] || null;

  const owFor = (ch, id) => (ch.permission_overwrites || []).find((o) => o.id === id && o.type === 0) || null;
  const allowHas = (ch, id, bits) => {
    const ow = owFor(ch, id);
    return !!(ow && (BigInt(ow.allow || "0") & bits));
  };
  const denyHas = (ch, id, bits) => {
    const ow = owFor(ch, id);
    return !!(ow && (BigInt(ow.deny || "0") & bits));
  };
  // memberRoleIds のロールだけを持つ人の実効権限（メンバー個別上書きは除く）
  const effective = (ch, memberRoleIds) => {
    let perms = everyoneRole ? BigInt(everyoneRole.permissions || "0") : 0n;
    for (const id of memberRoleIds) {
      const role = roles.find((r) => r.id === id);
      if (role) perms |= BigInt(role.permissions || "0");
    }
    const everyoneOw = owFor(ch, guildId);
    if (everyoneOw) perms = (perms & ~BigInt(everyoneOw.deny || "0")) | BigInt(everyoneOw.allow || "0");
    let denyAll = 0n, allowAll = 0n;
    for (const id of memberRoleIds) {
      const ow = owFor(ch, id);
      if (!ow) continue;
      denyAll |= BigInt(ow.deny || "0");
      allowAll |= BigInt(ow.allow || "0");
    }
    return (perms & ~denyAll) | allowAll;
  };
  const canView = (ch, memberRoleIds) => !!(effective(ch, memberRoleIds) & PERM_VIEW);
  const label = (ch) => {
    if (ch.type === 4) return "カテゴリ「" + ch.name + "」";
    const parent = ch.parent_id ? byId.get(ch.parent_id) : null;
    return "#" + ch.name + (parent ? "（" + parent.name + "配下）" : "");
  };
  const names = (list, max) => {
    const shown = list.slice(0, max || 6).join("、");
    return list.length > (max || 6) ? shown + " ほか" + (list.length - (max || 6)) + "個" : shown;
  };

  // 対応ロール候補（/fix-buyer-permissions と同じ対応付け）
  const buyerRoleCandidates = (ch) => {
    const prefix = bareChannelName(ch.name).slice(0, -"-購入者専用".length);
    const topicMatch = String(ch.topic || "").match(/^(.+?)購入者専用/);
    return buyerRoles.filter((r) =>
      r.name === prefix + "購入者" ||
      (topicMatch && r.name === topicMatch[1] + "購入者") ||
      normalizeBuyerAppName(r.name) === prefix
    );
  };

  // 1. 購入者専用チャンネル
  const matchedRoleIds = new Set();
  for (const ch of buyerChannels) {
    const candidates = buyerRoleCandidates(ch);
    for (const r of candidates) matchedRoleIds.add(r.id);
    if (allowHas(ch, guildId, PERM_VIEW)) {
      add(0, label(ch) + ": @everyoneに閲覧許可が付いている");
    } else if (canView(ch, [])) {
      add(0, label(ch) + ": @everyoneの閲覧拒否が無く、誰でも見える状態");
    }
    for (const r of customerRoles) {
      if (allowHas(ch, r.id, PERM_VIEW)) {
        add(0, label(ch) + ": 客ロール「" + r.name + "」に閲覧許可が付いている");
      }
    }
    const otherAllow = buyerRoles.filter(
      (r) => !candidates.some((c) => c.id === r.id) && allowHas(ch, r.id, PERM_VIEW)
    );
    if (otherAllow.length) {
      add(0, label(ch) + ": 他の購入者ロールに閲覧許可（" + names(otherAllow.map((r) => r.name)) + "）");
    }
    if (!candidates.length) {
      add(0, label(ch) + ": 対応する購入者ロールが存在しない");
    } else if (candidates.length > 1) {
      add(0, label(ch) + ": 対応ロール候補が複数ある（" + names(candidates.map((r) => r.name)) + "）");
    }
    for (const role of candidates) {
      if (!(BigInt(role.permissions || "0") & PERM_VIEW)) {
        add(0, "ロール「" + role.name + "」自体に「チャンネルを見る」が無い");
      }
      if (!allowHas(ch, role.id, PERM_VIEW)) {
        add(0, label(ch) + ": 対応ロール「" + role.name + "」に閲覧許可が無い");
      } else if (denyHas(ch, role.id, PERM_VIEW)) {
        add(0, label(ch) + ": 対応ロール「" + role.name + "」に閲覧拒否も付いている");
      }
      if (allowHas(ch, role.id, PERM_TALK)) {
        add(0, label(ch) + ": 購入者ロール「" + role.name + "」に発言許可が付いている");
      }
      const memberIds = [role.id].concat(customerRoles.map((r) => r.id));
      if (effective(ch, memberIds) & PERM_TALK) {
        add(0, label(ch) + ": 購入者（" + role.name + "）が実際に発言できる状態");
      }
    }
    if (buyerCat && ch.parent_id !== buyerCat.id) {
      add(0, label(ch) + ": カテゴリ「" + BUYER_CATEGORY_NAME + "」の配下に無い");
    }
    if (ch.parent_id && !byId.has(ch.parent_id)) {
      add(0, label(ch) + ": 親カテゴリが見つからない");
    }
  }
  const orphanRoles = buyerRoles.filter((r) => !matchedRoleIds.has(r.id));
  if (orphanRoles.length) {
    add(0, "対応チャンネルが無い購入者ロール" + orphanRoles.length + "個: " + names(orphanRoles.map((r) => r.name)));
  }

  // 2. カテゴリ「購入者専用」
  if (!buyerCats.length) {
    add(1, "カテゴリ「" + BUYER_CATEGORY_NAME + "」が存在しない");
  }
  for (const cat of buyerCats) {
    if (allowHas(cat, guildId, PERM_VIEW)) {
      add(1, label(cat) + ": @everyoneに閲覧許可が付いている");
    } else if (canView(cat, [])) {
      add(1, label(cat) + ": @everyoneの閲覧拒否が無く、誰でも見える状態");
    }
    for (const r of customerRoles) {
      if (allowHas(cat, r.id, PERM_VIEW)) {
        add(1, label(cat) + ": 客ロール「" + r.name + "」に閲覧許可が付いている");
      }
    }
    const missingAllow = buyerRoles.filter((r) => !allowHas(cat, r.id, PERM_VIEW));
    if (missingAllow.length) {
      add(1, label(cat) + ": 閲覧許可が無い購入者ロール" + missingAllow.length + "個: " + names(missingAllow.map((r) => r.name)));
    }
    const sendAllow = buyerRoles.filter((r) => allowHas(cat, r.id, PERM_TALK));
    if (sendAllow.length) {
      add(1, label(cat) + ": 発言許可が付いている購入者ロール" + sendAllow.length + "個: " + names(sendAllow.map((r) => r.name)));
    }
  }

  // 3. 運営・チケットなど非公開エリア（購入者専用は上のセクションで確認済み）
  const privateCatIds = new Set(
    channels.filter((c) => c.type === 4 && (bareChannelName(c.name) === "運営" || bareChannelName(c.name) === "チケット")).map((c) => c.id)
  );
  for (const ch of channels) {
    if (ch.type === 11 || ch.type === 12) continue;
    const isPrivate =
      privateCatIds.has(ch.id) ||
      (ch.parent_id && privateCatIds.has(ch.parent_id)) ||
      PRIVATE_CHANNEL_NAMES.has(ch.name);
    if (!isPrivate) continue;
    if (canView(ch, [])) {
      add(2, label(ch) + ": @everyone（未認証）から見える");
    }
    for (const r of customerRoles) {
      if (canView(ch, [r.id])) {
        add(2, label(ch) + ": 客ロール「" + r.name + "」から見える");
      }
    }
  }

  // 4. 認証前に見えるチャンネル（#認証 以外）
  if (!customerRoles.length) {
    add(3, "客ロール（「客」／「認証済み」）が存在しない");
  }
  for (const ch of channels) {
    if (ch.type === 11 || ch.type === 12) continue;
    if (ch.type === 0 && bareChannelName(ch.name) === "認証") continue;
    if (canView(ch, [])) add(3, label(ch));
  }

  // 5. スタッフロール
  const PERM_NAMES = [
    [1n, "招待リンクの作成"], [2n, "メンバーのキック"], [4n, "メンバーのBAN"],
    [8n, "管理者"], [16n, "チャンネルの管理"], [32n, "サーバーの管理"],
    [64n, "リアクションの追加"], [128n, "監査ログの表示"], [1024n, "チャンネルを見る"],
    [2048n, "メッセージを送信"], [8192n, "メッセージの管理"], [16384n, "リンクの埋め込み"],
    [32768n, "ファイルの添付"], [65536n, "メッセージ履歴を読む"], [131072n, "全員メンション"],
    [268435456n, "ロールの管理"], [536870912n, "Webhookの管理"], [1073741824n, "絵文字等の管理"],
  ];
  const permNames = (bits) => {
    const out = [];
    for (const pair of PERM_NAMES) if (bits & pair[0]) out.push(pair[1]);
    const known = PERM_NAMES.reduce((acc, pair) => acc | pair[0], 0n);
    if (bits & ~known) out.push("その他（" + String(bits & ~known) + "）");
    return out;
  };
  const staffRoles = roles.filter((r) => r.name === STAFF_ROLE_NAME);
  if (!staffRoles.length) {
    add(4, "ロール「" + STAFF_ROLE_NAME + "」が存在しない");
  }
  for (const role of staffRoles) {
    const perms = BigInt(role.permissions || "0");
    if (perms !== STAFF_ROLE_PERMISSIONS) {
      const missing = STAFF_ROLE_PERMISSIONS & ~perms;
      const extra = perms & ~STAFF_ROLE_PERMISSIONS;
      add(4, "ロール「" + STAFF_ROLE_NAME + "」の権限が想定と違う" +
        (missing ? "（不足: " + permNames(missing).join("、") + "）" : "") +
        (extra ? "（余分: " + permNames(extra).join("、") + "）" : ""));
    }
  }

  // 6. 同名ロール・同名チャンネルの重複
  const groupBy = (list, keyFn) => {
    const map = new Map();
    for (const item of list) {
      const key = keyFn(item);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    return map;
  };
  for (const entry of groupBy(roles, (r) => r.name)) {
    if (entry[1].length > 1) add(5, "同名ロール「" + entry[0] + "」が" + entry[1].length + "個ある");
  }
  for (const entry of groupBy(channels, (c) => c.type + ":" + c.name)) {
    if (entry[1].length > 1) {
      const places = entry[1].map((c) => {
        const parent = c.parent_id ? byId.get(c.parent_id) : null;
        return c.type === 4 ? "カテゴリ" : (parent ? parent.name + "配下" : "カテゴリなし");
      });
      add(5, "同名チャンネル「" + entry[1][0].name + "」が" + entry[1].length + "個ある（" + names(places) + "）");
    }
  }

  // 7. カテゴリと同期したままの購入者チャンネル
  for (const ch of buyerChannels) {
    const parent = ch.parent_id ? byId.get(ch.parent_id) : null;
    if (parent && overwritesEqual(ch.permission_overwrites, parent.permission_overwrites)) {
      add(6, label(ch) + ": カテゴリ「" + parent.name + "」と同期したまま（カテゴリ権限がそのまま伝播する）");
    }
  }
  // 購入者専用カテゴリ配下で同期したままの購入者チャンネル以外も危険
  // （全購入者ロールのカテゴリ閲覧許可が伝播して見えてしまう）
  if (buyerCat) {
    for (const ch of channels) {
      if (ch.type === 4 || ch.type === 11 || ch.type === 12) continue;
      if (ch.parent_id !== buyerCat.id || bareChannelName(ch.name).endsWith("-購入者専用")) continue;
      if (overwritesEqual(ch.permission_overwrites, buyerCat.permission_overwrites)) {
        add(6, label(ch) + ": 購入者専用カテゴリと同期したまま（全購入者に見える恐れ）");
      }
    }
  }

  return { sections, buyerChannelCount: buyerChannels.length, buyerRoleCount: buyerRoles.length };
}

function formatScanResult(guildId, channels, roles) {
  const result = scanPermissions(guildId, channels, roles);
  const total = result.sections.reduce((acc, s) => acc + s.items.length, 0);
  const header =
    "権限スキャン結果（読み取り専用・何も変更していないよ）\n" +
    "チャンネル" + channels.length + "個 / ロール" + roles.length + "個 / " +
    "購入者チャンネル" + result.buyerChannelCount + "個 / 購入者ロール" + result.buyerRoleCount + "個を点検したよ。";
  if (!total) return header + "\n✅ 問題なしだよ。";
  const lines = [header, "⚠️ " + total + "件見つかったよ。"];
  for (const section of result.sections) {
    if (!section.items.length) continue;
    lines.push("\n【" + section.title + "】" + section.items.length + "件");
    for (const item of section.items.slice(0, 8)) {
      lines.push("- " + (item.length > 220 ? item.slice(0, 220) + "…" : item));
    }
    if (section.items.length > 8) lines.push("- ほか" + (section.items.length - 8) + "件");
  }
  let text = lines.join("\n");
  if (text.length > 1950) text = text.slice(0, 1920) + "\n…（長すぎるので省略したよ）";
  return text;
}

async function handleScanPermissions(d) {
  if (!(await requireAdmin(d))) return;
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await deferInteraction(d); // ephemeral（本人だけに見える）
  try {
    const channels = await api("GET", "/guilds/" + guildId + "/channels");
    const roles = await api("GET", "/guilds/" + guildId + "/roles");
    await editDeferred(d, formatScanResult(guildId, channels, roles));
  } catch (e) {
    console.error("scan-permissionsに失敗:", e.message);
    try { await editDeferred(d, "権限スキャンに失敗: " + e.message); } catch (e2) { /* ignore */ }
  }
}

// ---- カテゴリ複製 ----
// /clone-category category_id:<複製元ID> name:<新しい名前> で、
// 複製元カテゴリの権限上書き（permission_overwrites）をそのままコピーした
// 新しいカテゴリを作る。中のチャンネルは作らない（カテゴリだけ）。
// 作成にはbotに「チャンネルの管理」権限が必要。
const pendingCloneCategories = new Map(); // key -> { guildId, userId, sourceId, name, expires }

async function handleCloneCategory(d) {
  if (!(await requireAdmin(d))) return;
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const categoryId = String(opts.category_id || "").trim();
  const name = String(opts.name || "").trim();
  if (!/^\d+$/.test(categoryId)) {
    await replyInteraction(d, { content: "category_idは数字のIDで指定してね。" });
    return;
  }
  if (!name || name.length > 100) {
    await replyInteraction(d, { content: "新しいカテゴリ名は1〜100文字で指定してね。" });
    return;
  }
  let channels;
  try {
    channels = await api("GET", "/guilds/" + guildId + "/channels");
  } catch (e) {
    await replyInteraction(d, { content: "チャンネル一覧の取得に失敗: " + e.message });
    return;
  }
  const source = channels.find((c) => c.id === categoryId);
  if (!source) {
    await replyInteraction(d, { content: "そのIDのカテゴリが見つからなかったよ。カテゴリIDを確認してね。" });
    return;
  }
  if (source.type !== 4) {
    await replyInteraction(d, { content: "「" + source.name + "」はカテゴリじゃないよ。カテゴリのIDを指定してね。" });
    return;
  }
  const overwriteCount = (source.permission_overwrites || []).length;
  const sameNameExists = channels.some((c) => c.type === 4 && bareChannelName(c.name) === bareChannelName(name));
  const key = Math.random().toString(36).slice(2, 10);
  pendingCloneCategories.set(key, {
    guildId,
    userId: d.member && d.member.user ? d.member.user.id : null,
    sourceId: source.id,
    name,
    expires: Date.now() + 5 * 60 * 1000,
  });
  await replyInteraction(d, {
    content:
      "カテゴリを複製するよ。\n" +
      "- 複製元：「" + source.name + "」（ID: `" + source.id + "`）\n" +
      "- コピーする権限上書き：" + overwriteCount + "件\n" +
      "- 新しいカテゴリ名：「" + name + "」\n" +
      "中のチャンネルは作らないよ（カテゴリだけ）。" +
      (sameNameExists ? "\n※同じ名前のカテゴリが既にあるよ（作ることはできるけど、見分けにくくなるよ）。" : ""),
    components: [{ type: 1, components: [
      { type: 2, style: 1, label: "作る", custom_id: "clonecat:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "clonecat-cancel:" + key },
    ] }],
  });
}

async function handleCloneCategoryConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const customId = d.data.custom_id || "";
  const isCancel = customId.startsWith("clonecat-cancel:");
  const key = customId.split(":")[1];
  const pending = pendingCloneCategories.get(key);
  if (!pending || pending.expires < Date.now()) {
    pendingCloneCategories.delete(key);
    await replyInteraction(d, { content: isCancel ? "キャンセルしたよ。" : "期限切れだよ。もう一度コマンドを実行してね。" });
    return;
  }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (pending.userId && userId !== pending.userId) {
    await replyInteraction(d, { content: "実行した本人だけが確定できるよ。" });
    return;
  }
  pendingCloneCategories.delete(key);
  if (isCancel) { await replyInteraction(d, { content: "キャンセルしたよ。" }); return; }
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  await deferInteraction(d); // ephemeral（本人だけに見える）
  try {
    // 確認の間に複製元が変わっている可能性があるので、最新の権限上書きを取り直す
    const channels = await api("GET", "/guilds/" + pending.guildId + "/channels");
    const source = channels.find((c) => c.id === pending.sourceId);
    if (!source) {
      await editDeferred(d, "複製元カテゴリが見つからなくなったよ（消されたかも）。もう一度コマンドを実行してね。");
      return;
    }
    if (source.type !== 4) {
      await editDeferred(d, "「" + source.name + "」はカテゴリじゃないよ。カテゴリのIDを指定してね。");
      return;
    }
    const overwrites = cloneOverwrites(source);
    const created = await api("POST", "/guilds/" + pending.guildId + "/channels", {
      name: pending.name,
      type: 4,
      permission_overwrites: overwrites,
    });
    await editDeferred(d,
      "カテゴリ「" + created.name + "」を作ったよ。\n" +
      "- 新カテゴリID: `" + created.id + "`\n" +
      "- 複製元：「" + source.name + "」\n" +
      "- コピーした権限上書き：" + overwrites.length + "件\n" +
      "中のチャンネルは作っていないよ。並び順は手動で動かしてね。");
  } catch (e) {
    console.error("clone-categoryに失敗:", e.message);
    const hint = String(e.message).includes("403")
      ? "\nbotに「チャンネルの管理」権限があるか確認してね。"
      : "";
    try { await editDeferred(d, "カテゴリの複製に失敗: " + e.message + hint); } catch (e2) { /* ignore */ }
  }
}

async function handleFixBuyer(d){
 if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
 await deferInteraction(d);
 const channels=await api("GET","/guilds/"+d.guild_id+"/channels");
 const roles=await api("GET","/guilds/"+d.guild_id+"/roles");
 let n=0;
 const buyerCatId=(guildVendingConfig(d.guild_id)||{}).buyerCategoryId || (channels.find(c=>c.type===4&&bareChannelName(c.name)==="購入者専用")||{}).id;
 if(!buyerCatId){await editDeferred(d,"購入者専用カテゴリが見つからなかったよ。/vending-setup の buyer_category_id で設定してね。");return;}
 for(const ch of channels.filter(c=>c.parent_id===buyerCatId&&c.type===0)){
  const base=bareChannelName(ch.name).replace(/-購入者専用$/,""); let role=roles.find(r=>r.name===base+"-購入者専用購入者"||r.name===base+"購入者専用購入者"||r.name===base+"購入者"||r.name===ch.name+"-購入者専用購入者");
  if(!role){role=await api("POST","/guilds/"+d.guild_id+"/roles",{name:base+"-購入者専用購入者",color:0x8F8CC3,permissions:"1024"});roles.push(role);}
  const cat=channels.find(c=>c.id===buyerCatId);
  const overwrites=explicitBuyerOverwrites(d.guild_id,role.id,roles);
  await api("PATCH","/channels/"+ch.id,{permission_overwrites:overwrites}); n++;
 }
 await editDeferred(d,n+"個の購入者専用チャンネルを修正したよ。");
}
async function handleDelBuyerRoles(d){
 if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
 await deferInteraction(d);
 const roles=await api("GET","/guilds/"+d.guild_id+"/roles");
 let n=0;
 for(const r of roles.filter(r=>r.name.endsWith("購入者")&&!r.name.endsWith("購入者専用購入者"))){await api("DELETE","/guilds/"+d.guild_id+"/roles/"+r.id).catch(()=>{});n++;}
 await editDeferred(d,n+"個の購入者ロールを削除したよ。");
}
async function handleStripVersion(d){
 if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
 let n=0;
 for(const p of Object.values(vending.products)){const old=p.name; p.name=p.name.replace(/\s+v?\d+(\.\d+)+(\s+Beta\s+\d+)?(\s*\([^)]*\))?$/i,"").replace(/\s+\d+(\.\d+)*\s+iOS$/i,"").trim(); if(p.name!==old)n++;}
 saveVending(); await replyInteraction(d,{content:n+"個の商品名からバージョンを消したよ。パネルを更新してね。"});
}
async function handleStripChannel(d){
 if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
 await deferInteraction(d);
 const channels=await api("GET","/guilds/"+d.guild_id+"/channels"); let n=0;
 for(const ch of channels.filter(c=>c.type===0)){
  const name=ch.name.replace(/-\d+(-\d+)*(-beta\d+)?(-ig-\d+(-\d+)*)?(-ios)?$/i,"").replace(/-\d+(-\d+)*$/,"");
  if(name&&name!==ch.name){await api("PATCH","/channels/"+ch.id,{name}).catch(()=>{});n++;}
 }
 await editDeferred(d,n+"個のチャンネル名からバージョンを消したよ。");
}
// ---- 抽選（giveaway）----
// 状態は giveaways.json に保存するので、botを再起動しても参加者と締め切りは残る。
const GIVEAWAY_FILE = path.join(DATA_DIR, "giveaways.json");
let giveaways = {}; // messageId -> { guildId, channelId, prize, winners, endsAt, entries:[], ended, winnerIds:[] }
const giveawayTimers = new Map();

function saveGiveaways() {
  try { saveJsonAtomic(GIVEAWAY_FILE,giveaways); }
  catch (e) { console.error("giveaways.json の保存に失敗:", e.message); }
}
function loadGiveaways() {
  try { giveaways = JSON.parse(fs.readFileSync(GIVEAWAY_FILE, "utf8")) || {}; }
  catch (e) { giveaways = {}; }
  for (const [messageId, g] of Object.entries(giveaways)) {
    if (!g.ended && !g.cancelled) {
      scheduleGiveawayEnd(messageId);
      // 既存の抽選投稿にも取消ボタンを付ける。投稿削除済みでも失敗を無視し、取消は /giveaway-cancel でできる。
      setTimeout(()=>refreshGiveawayMessage(messageId).catch(e=>console.error("抽選投稿の更新に失敗:",e.message)),20000);
    }
    else {
      // 終了・取消済みの旧形式（embed）抽選も、枠入りへ1回だけ変換する。
      setTimeout(()=>refreshGiveawayMessage(messageId,{onlyIfLegacy:true}).catch(e=>console.error("抽選投稿の更新に失敗:",e.message)),20000);
      if (g.coupon && g.winnerIds && g.winnerIds.length) {
      // 旧データ（DM送信済みフラグなし）でコード発行済みの分は、再起動で再DMしないよう送信済み扱いにする。
      // 実際に届いたか分からない分は、クーポンパネルの「当選クーポン確認」で運営が確認できる。
      if (!Array.isArray(g.couponDmSent) && Array.isArray(g.couponCodes) && g.couponCodes.length >= g.winnerIds.length) {
        g.couponDmSent = g.winnerIds.map(() => true); g.couponDmLegacy = true; saveGiveaways();
      }
      const sent = Array.isArray(g.couponDmSent) ? g.couponDmSent : [];
      if (g.winnerIds.some((_, i) => !sent[i]))
        setTimeout(()=>deliverLotteryCoupons(g).catch(e=>console.error("抽選クーポン再送失敗:",e.message)),30000);
      }
    }
  }
}
function scheduleGiveawayEnd(messageId) {
  const g = giveaways[messageId];
  if (!g || g.ended || g.cancelled || !giveawayChannels(g).length) return;
  if (giveawayTimers.has(messageId)) clearTimeout(giveawayTimers.get(messageId));
  const wait = Math.max(0, Math.min(g.endsAt - Date.now(), 2147483647));
  giveawayTimers.set(messageId, setTimeout(() => {
    finishGiveaway(messageId).catch((e) => console.error("抽選の終了に失敗:", e.message));
  }, wait));
}
function giveawayBody(g, messageId) {
  const endUnix = Math.floor(g.endsAt / 1000);
  const lines = [
    "@everyone",
    "# 🎉 抽選 ✨",
    "",
    "## 🎁 賞品",
    "> **賞品：" + g.prize + "**",
  ];
  if (g.coupon) lines.push("> 当選者にはクーポンをDMでお送りします。");
  lines.push("", "## 👥 当選者・参加者",
    "**当選者：" + g.winners + "人**",
    "**参加者：" + g.entries.length + "人**",
    "", "## ⏰ 締め切り",
    "<t:" + endUnix + ":F>（<t:" + endUnix + ":R>）");
  if (g.ended && !g.cancelled) {
    lines.push("", "## 🏆 当選者",
      g.winnerIds && g.winnerIds.length
        ? g.winnerIds.map((id) => "<@"+id+">").join(" ")
        : "参加者がいなかったため、当選者はいません。");
  }
  lines.push("", g.cancelled
    ? "⚠️ **この抽選は取り消されました。当選処理は行われません。**"
    : g.ended ? "⚠️ **この抽選は終了しました。**"
    : "👇 **下のボタンで参加できます。もう一度押すと参加を取り消せます。**");
  // 投稿時に@everyoneで知らせる。参加・終了時の編集（refresh）では再通知されない。
  // ボタンは枠の中。messageIdが無い初回投稿だけボタンなしで出し、直後のrefreshで付ける。
  return panelContainerBody(lines.join("\n"),
    messageId ? giveawayComponents(messageId, g) : [],
    { allowed_mentions: { parse: ["everyone"] } });
}
function giveawayComponents(messageId, state) {
  const ended = !!(state && typeof state === "object" ? state.ended : state);
  const cancelled = !!(state && typeof state === "object" && state.cancelled);
  const components = [{ type: 2, style: 1, label: cancelled ? "抽選は取り消されました" : ended ? "抽選は終了しました" : "参加する", custom_id: "giveaway-join:" + messageId, disabled: ended || cancelled }];
  if (!ended && !cancelled) components.push({ type: 2, style: 4, label: "抽選を取り消す（運営のみ）", custom_id: "giveaway-cancel:" + messageId });
  return [{ type: 1, components }];
}
// 両店抽選は channels に両店分の投稿を持ち、参加・当選は1つの状態で共通管理する。
// giveaways のキーは本店側（先頭）のメッセージIDだけ。もう一方の投稿IDからも引けるようにする。
function giveawayChannels(g) {
  const list=(Array.isArray(g.channels) && g.channels.length) ? g.channels
    : [{ guildId: g.guildId, channelId: g.channelId, messageId: null }];
  return list.filter(c=>isShopGuild(c.guildId)); // 他guild設定が残っていても投稿・再起動処理の対象にしない
}
function findGiveaway(messageId) {
  if (giveaways[messageId]) return { id: messageId, g: giveaways[messageId] };
  for (const [id, g] of Object.entries(giveaways)) {
    if (Array.isArray(g.channels) && g.channels.some((c) => String(c.messageId) === String(messageId))) return { id, g };
  }
  return null;
}
function pickWinners(entries, count, exclude) {
  const pool = entries.filter((id) => !(exclude || []).includes(id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
  }
  return pool.slice(0, Math.min(count, pool.length));
}
async function refreshGiveawayMessage(messageId, opts) {
  const found = findGiveaway(messageId);
  if (!found) return;
  const g = found.g;
  const onlyIfLegacy = !!(opts && opts.onlyIfLegacy);
  const patchOne = async (channelId, mid) => {
    if (onlyIfLegacy) {
      const cur = await api("GET", "/channels/" + channelId + "/messages/" + mid);
      if ((Number(cur.flags) || 0) & COMPONENTS_V2_FLAG) return; // 既に枠入りなら触らない
    }
    await patchPanelMessage(channelId, mid, giveawayBody(g, mid));
  };
  if (Array.isArray(g.channels) && g.channels.length) {
    for (const c of g.channels) {
      if (!c.messageId) continue;
      await patchOne(c.channelId, c.messageId)
        .catch((e) => { if(!String(e.message).includes("Unknown Message")) console.error("抽選メッセージ更新に失敗:", e.message); });
    }
    return;
  }
  if(!isShopGuild(g.guildId)) return;
  await patchOne(g.channelId, messageId)
    .catch((e) => { if(!String(e.message).includes("Unknown Message")) throw e; });
}
async function finishGiveaway(messageId) {
  const found = findGiveaway(messageId);
  if (!found || found.g.ended || found.g.cancelled) return;
  const g = found.g;
  g.ended = true;
  g.wonAt = Date.now();
  g.winnerIds = pickWinners(g.entries, g.winners, []);
  saveGiveaways();
  await refreshGiveawayMessage(found.id);
  const text = g.winnerIds.length
    ? "🎉 抽選結果：**" + g.prize + "** の当選者は " + g.winnerIds.map((id) => "<@" + id + ">").join(" ") + " です。おめでとうございます！"
    : "🎉 抽選結果：**" + g.prize + "** は参加者がいなかったため、当選者はいません。";
  for (const c of giveawayChannels(g)) {
    await api("POST", "/channels/" + c.channelId + "/messages", { content: text, allowed_mentions:{users:g.winnerIds||[],parse:[]} })
      .catch((e) => console.error("抽選結果投稿に失敗:", e.message));
  }
  try{ await deliverLotteryCoupons(g); }catch(e){ console.error("抽選クーポンDM失敗:",e.message); }
}
async function handleGiveaway(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id || !d.channel_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const prize = String(opts.prize || "").trim();
  const minutes = Math.floor(Number(opts.minutes));
  const winners = opts.winners === undefined ? 1 : Math.floor(Number(opts.winners));
  if (!prize || !(minutes >= 1 && minutes <= 10080) || !(winners >= 1 && winners <= 20)) {
    await replyInteraction(d, { content: "入力を確認してね。minutesは1〜10080、winnersは1〜20だよ。" });
    return;
  }
  const g = {
    guildId: d.guild_id, channelId: d.channel_id, prize, winners,
    endsAt: Date.now() + minutes * 60 * 1000, entries: [], ended: false, winnerIds: [],
  };
  // 先に投稿してメッセージIDをもらい、ボタンにそのIDを埋め込むため2回に分ける
  const msg = await api("POST", "/channels/" + d.channel_id + "/messages", giveawayBody(g));
  giveaways[msg.id] = g;
  saveGiveaways();
  await refreshGiveawayMessage(msg.id);
  scheduleGiveawayEnd(msg.id);
  await replyInteraction(d, { content: "抽選を開始したよ。メッセージIDは `" + msg.id + "` だよ（早く終わらせたい時・取り消す時・再抽選の時に使うね）。" });
}
async function handleGiveawayJoin(d) {
  const messageId = String(d.data.custom_id || "").split(":")[1];
  const found = findGiveaway(messageId);
  const g = found ? found.g : null;
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (!g || !userId) { await replyInteraction(d, { content: "この抽選は見つかりませんでした。" }); return; }
  if (g.cancelled) { await replyInteraction(d, { content: "この抽選は取り消されました。" }); return; }
  if (g.ended || Date.now() >= g.endsAt) { await replyInteraction(d, { content: "この抽選はもう終了しています。" }); return; }
  const idx = g.entries.indexOf(userId);
  let text;
  if (idx >= 0) { g.entries.splice(idx, 1); text = "参加を取り消しました。"; }
  else { g.entries.push(userId); text = "参加しました。当たりますように！"; }
  saveGiveaways();
  await replyInteraction(d, { content: text + "（現在" + g.entries.length + "人）" });
  try { await refreshGiveawayMessage(messageId); } catch (e) { if(!String(e.message).includes("Unknown Message")) console.error("抽選メッセージ更新に失敗:", e.message); }
}
async function handleGiveawayEnd(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const messageId = String(opts.message_id || "").trim();
  const found = findGiveaway(messageId);
  const g = found ? found.g : null;
  if (!g || !giveawayChannels(g).some((c) => String(c.guildId) === String(d.guild_id))) { await replyInteraction(d, { content: "そのIDの抽選が見つからなかったよ。" }); return; }
  if (g.cancelled) { await replyInteraction(d, { content: "その抽選は取り消し済みだよ。当選処理は行われないよ。" }); return; }
  if (g.ended) { await replyInteraction(d, { content: "その抽選はもう終了しているよ。再抽選は /giveaway-reroll だよ。" }); return; }
  await replyInteraction(d, { content: "締め切って抽選するよ。" });
  await finishGiveaway(messageId);
}
// 抽選取消: 締切前だけ取消できる。タイマーを止め、取消済みとして保存するので、
// 投稿を削除した場合やbot再起動後でも当選処理・結果投稿・クーポンDMは行われない。
async function cancelGiveaway(found) {
  const g = found.g;
  if (giveawayTimers.has(found.id)) { clearTimeout(giveawayTimers.get(found.id)); giveawayTimers.delete(found.id); }
  g.cancelled = true;
  g.ended = true;
  g.cancelledAt = Date.now();
  g.winnerIds = [];
  saveGiveaways();
  // 投稿が残っていれば取消表示へ更新する。投稿削除済みでも取消自体は成立する。
  try { await refreshGiveawayMessage(found.id); } catch (e) { console.error("抽選取消表示の更新に失敗:", e.message); }
}
function giveawayCancelConfirmComponents(messageId) {
  return [{ type: 1, components: [
    { type: 2, style: 4, label: "本当に取り消す", custom_id: "giveaway-cancel-confirm:" + messageId },
    { type: 2, style: 2, label: "やめる", custom_id: "giveaway-cancel-abort:" + messageId },
  ] }];
}
async function replyGiveawayCancelConfirm(d, messageId) {
  const found = findGiveaway(messageId);
  const g = found ? found.g : null;
  if (!g || !giveawayChannels(g).some((c) => String(c.guildId) === String(d.guild_id))) { await replyInteraction(d, { content: "そのIDの抽選が見つからなかったよ。" }); return; }
  if (g.cancelled) { await replyInteraction(d, { content: "その抽選は取り消し済みだよ。当選処理は行われないよ。" }); return; }
  if (g.ended) { await replyInteraction(d, { content: "その抽選はもう終了しているよ。終了後の取消はできないよ。" }); return; }
  await replyInteraction(d, {
    content: "抽選「" + g.prize + "」を取り消す？\n参加者は" + g.entries.length + "人。当選処理・結果投稿・クーポンDMは行われなくなるよ。この操作は戻せないよ。",
    components: giveawayCancelConfirmComponents(found.id),
  });
}
async function handleGiveawayCancel(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  await replyGiveawayCancelConfirm(d, String(opts.message_id || "").trim());
}
async function handleGiveawayCancelButton(d) {
  if (!(await requireAdmin(d))) return;
  await replyGiveawayCancelConfirm(d, String(d.data.custom_id || "").split(":")[1]);
}
async function handleGiveawayCancelConfirm(d) {
  if (!(await requireAdmin(d))) return;
  const messageId = String(d.data.custom_id || "").split(":")[1];
  const found = findGiveaway(messageId);
  const g = found ? found.g : null;
  if (!g || !giveawayChannels(g).some((c) => String(c.guildId) === String(d.guild_id))) { await replyInteraction(d, { content: "そのIDの抽選が見つからなかったよ。" }); return; }
  if (g.cancelled) { await replyInteraction(d, { content: "その抽選は取り消し済みだよ。当選処理は行われないよ。" }); return; }
  if (g.ended) { await replyInteraction(d, { content: "その抽選はもう終了しているよ。終了後の取消はできないよ。" }); return; }
  await cancelGiveaway(found);
  await replyInteraction(d, { content: "抽選「" + g.prize + "」を取り消したよ。当選処理・結果投稿・クーポンDMは行われないよ。" });
}
// 再抽選時、旧当選者のクーポンを状態によらず全部無効化する（二重配布防止）。
// 予約中（注文作成済み・未入金）は注文側の予約も外し、割引分を合計・入金待ち額へ戻す。
// 使用済みもレコードを消して再利用不可にする（入金済み注文の金額・お渡し済み商品は戻さない）。
// 戻り値: 金額が変わった注文の一覧（チケットへ案内するため）。
function invalidateCouponsForReroll(codes, store, orders){
  const affected=[];
  for(const code of codes||[]){
    for(const order of Object.values(orders||{})){
      if(!order||order.couponCode!==code) continue;
      const discount=Number(order.couponDiscount)||0;
      if(discount>0&&order.status!=="cancelled"){
        order.price=(Number(order.price)||0)+discount;
        if(order.pendingAmount!=null) order.pendingAmount=(Number(order.pendingAmount)||0)+discount;
        affected.push(order);
      }
      order.couponCode=null; order.couponDiscount=0;
    }
    if(store) delete store[code];
  }
  return affected;
}
async function handleGiveawayReroll(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const messageId = String(opts.message_id || "").trim();
  const found = findGiveaway(messageId);
  const g = found ? found.g : null;
  if (!g || !giveawayChannels(g).some((c) => String(c.guildId) === String(d.guild_id))) { await replyInteraction(d, { content: "そのIDの抽選が見つからなかったよ。" }); return; }
  if (g.cancelled) { await replyInteraction(d, { content: "その抽選は取り消し済みだよ。再抽選はできないよ。" }); return; }
  if (!g.ended) { await replyInteraction(d, { content: "まだ終わっていない抽選だよ。先に /giveaway-end で締め切ってね。" }); return; }
  const next = pickWinners(g.entries, g.winners, g.winnerIds || []);
  if (!next.length) { await replyInteraction(d, { content: "前回の当選者以外に参加者がいないから、再抽選できないよ。" }); return; }
  const affectedOrders=invalidateCouponsForReroll(g.couponCodes||[], couponStore(), vending.orders);
  saveVending();
  for(const o of affectedOrders){
    if(!o.channelId) continue;
    const pending=o.pendingAmount!=null?o.pendingAmount:Math.max(0,(o.price||0)-(o.paidAmount||0));
    await api("POST","/channels/"+o.channelId+"/messages",ticketPanelBody("抽選の再抽選のため、ご利用中のクーポンは無効になりました。割引分を戻したため、合計は"+o.price+"円、入金待ち額は"+pending+"円です。運営が改めて入金を確認いたします。",
      orderTicketPanelComponents(o)))
      .catch((e)=>console.error("再抽選クーポン無効化の案内投稿に失敗:",e.message));
  }
  g.winnerIds = next; g.couponCodes = []; g.couponDmSent = []; g.couponDmFailed = []; g.couponDmNoticeSent = false; g.wonAt = Date.now();
  saveGiveaways();
  await refreshGiveawayMessage(messageId);
  for (const c of giveawayChannels(g)) {
    await api("POST", "/channels/" + c.channelId + "/messages", {
      content: "🎉 再抽選結果：**" + g.prize + "** の当選者は " + next.map((id) => "<@" + id + ">").join(" ") + " です。おめでとうございます！",
    }).catch((e) => console.error("再抽選結果投稿に失敗:", e.message));
  }
  try{ await deliverLotteryCoupons(g); }catch(e){ console.error("再抽選クーポンDM失敗:",e.message); }
  await replyInteraction(d, { content: "再抽選したよ。" });
}


// ---- クーポン（両店共通・vending.json config.coupons）----
// 有効期限は発行（抽選は当選）から30日。既存クーポンは発行日+30日、
// 発行日が分からないものは移行時点（normalizeVending）+30日として expiresAt を保存する。
// 予約: 注文作成(waiting)で reservedOrderId を付け、入金確認で used にする。
// キャンセル/期限切れ/追加注文取消で予約を外すので、未入金で消費されない。
function couponStore(){ if(!vending.config) vending.config={}; if(!isPlainObject(vending.config.coupons)) vending.config.coupons={}; return vending.config.coupons; }
function normalizeCouponCode(raw){ return String(raw||"").trim().toUpperCase().replace(/\s+/g,""); }
function couponLabel(c){ return c.type==="percent" ? c.value+"%引き" : c.value+"円引き"; }
function couponDiscountAmount(total,c){
  if(!c||!(total>0)) return 0;
  const d=c.type==="percent" ? Math.floor(total*c.value/100) : c.value;
  return Math.max(0,Math.min(total,d));
}
function couponExpiryMs(){ return 30*24*60*60*1000; }
function couponExpiresAt(c){
  if(!c) return null;
  const exp=Number(c.expiresAt);
  if(Number.isFinite(exp)&&exp>0) return exp;
  const created=Number(c.createdAt);
  if(Number.isFinite(created)&&created>0) return created+couponExpiryMs();
  return null;
}
function isCouponExpired(c,now){
  const exp=couponExpiresAt(c);
  return exp!==null&&(now==null?Date.now():now)>=exp;
}
function couponUnavailableReason(c,now){
  if(!c) return "invalid";
  if(isCouponExpired(c,now)) return "expired";
  if(c.usedAt) return "used";
  if(c.reservedOrderId) return "reserved";
  return null;
}
function backfillCouponExpiries(store,now){
  if(!store||typeof store!=="object") return 0;
  const at=now==null?Date.now():now;
  let changed=0;
  for(const c of Object.values(store)){
    if(!c||typeof c!=="object") continue;
    const exp=Number(c.expiresAt);
    if(Number.isFinite(exp)&&exp>0) continue;
    c.expiresAt=couponExpiresAt(c)??(at+couponExpiryMs());
    changed++;
  }
  return changed;
}
function couponExpiryDateLabel(expiresAt){
  return new Date(expiresAt).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"long",day:"numeric"});
}
function couponUnavailableMessage(code){
  const c=couponStore()[normalizeCouponCode(code)];
  if(couponUnavailableReason(c)==="expired") return "そのクーポンは有効期限が切れているため使えません。";
  return "そのクーポンは使えません（無効・使用済み・予約中）。";
}
function createCoupon(type,value,meta){
  const store=couponStore(); const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code="";
  do{ const bytes=require("crypto").randomBytes(12); code="DEV-"+[...bytes].map(b=>chars[b%chars.length]).join(""); }while(store[code]);
  const m=meta||{};
  const createdAt=Number.isFinite(Number(m.createdAt))&&Number(m.createdAt)>0?Number(m.createdAt):Date.now();
  store[code]={type,value,usedAt:null,usedBy:null,usedOrderId:null,reservedOrderId:null,reservedBy:null,...m,createdAt,expiresAt:createdAt+couponExpiryMs()};
  return code;
}
function usableCoupon(code){
  const c=couponStore()[normalizeCouponCode(code)];
  if(couponUnavailableReason(c)) return null;
  return c;
}
function releaseCouponReservation(order){
  if(!order||!order.couponCode) return false;
  const c=couponStore()[order.couponCode];
  if(c&&String(c.reservedOrderId)===String(order.id)&&!c.usedAt){ c.reservedOrderId=null; c.reservedBy=null; order.couponCode=null; order.couponDiscount=0; return true; }
  return false;
}
function consumeCoupon(order){
  if(!order||!order.couponCode) return;
  const c=couponStore()[order.couponCode];
  if(c&&String(c.reservedOrderId)===String(order.id)){ c.usedAt=Date.now(); c.usedBy=order.userId; c.usedOrderId=order.id; c.reservedOrderId=null; c.reservedBy=null; }
}
function couponPanelComponents(){return [
{text:"-# 🎉 抽選"},
{type:1,components:[
  {type:2,style:1,label:"抽選を作成",custom_id:"coupon-lottery-create"},
  {type:2,style:1,label:"両店抽選を作成",custom_id:"coupon-lottery-both-create"},
]},
{text:"-# 🎟️ クーポン"},
{type:1,components:[
  {type:2,style:3,label:"クーポン生成",custom_id:"coupon-create"},
  {type:2,style:2,label:"当選クーポン確認",custom_id:"coupon-winners-check"},
]}];}
function couponPanelBody(){
  return panelContainerBody(
    panelTextOverride("coupon")||"# 🎁 "+COUPON_PANEL_MARKER+" ✨\n\n> クーポンの配布と生成を行う運営用パネルです。\n\n## 🎉 抽選を作成\nこの店の配布チャンネルに抽選を出します。\n当選者へクーポンをDMで送ります。\n\n## 🎉 両店抽選を作成\n本店・2号店の配布チャンネルへ同じ抽選を出します。\n参加・当選は両店共通です。\n\n## 🎟️ クーポン生成\n金額引き／割合引きのクーポンを生成します。\n1回使い切り・両店共通・有効期限30日です。\n\n## 🔍 当選クーポン確認\n当選者・コード・DM送信状況を運営だけに見える形で確認します。\nDMを送れなかった当選者へは、チケットでコードをお渡しください。\n\n## ⚠️ 抽選を取り消す\n抽選投稿の「抽選を取り消す（運営のみ）」ボタン、または /giveaway-cancel で取り消せます。\n取消後は当選処理・結果投稿・クーポンDMは行われません。\n\n**クーポンは自販機のカート画面で入力できます。**",
    couponPanelComponents());
}
async function findShopChannel(guildId,bareName){
  const channels=await api("GET","/guilds/"+guildId+"/channels");
  return channels.find(c=>c.type===0&&bareChannelName(c.name)===bareName&&!["1581570613988818984","1581252779140325427"].includes(String(c.parent_id||""))) || null;
}
async function ensureCouponPanels(){
  await Promise.all(OWN_SHOP_GUILD_IDS.map((gid)=>withPanelWork("coupon-panel:"+gid,async()=>{
    try{
      const savedCouponId=vending.config&&vending.config.couponPanels&&vending.config.couponPanels[gid];
      const cHash=panelHashStore();
      if(savedCouponId&&cHash&&cHash[String(savedCouponId)]===panelBodyHash(couponPanelBody())) return;
      const ad=await findShopChannel(gid,"ad-panel");
      if(!ad){ console.error("ad-panelが見つからない: "+gid); return; }
      if(!vending.config) vending.config={}; if(!isPlainObject(vending.config.couponPanels)) vending.config.couponPanels={};
      let mine=null;
      const savedId=vending.config.couponPanels[gid];
      if(savedId){ try{ mine=await api("GET","/channels/"+ad.id+"/messages/"+savedId); }catch(e){ mine=null; } }
      if(!mine){ const msgs=await api("GET","/channels/"+ad.id+"/messages?limit=50");
        mine=msgs.find(m=>m.author&&m.author.bot&&(String(m.content||"").includes(COUPON_PANEL_MARKER)||panelBodyText(m).includes(COUPON_PANEL_MARKER)||(m.embeds||[]).some(e=>String(e.title||"").includes(COUPON_PANEL_MARKER)))); }
      const body=couponPanelBody();
      if(mine){
        try{ await patchPanelMessage(ad.id,mine.id,body,{skipIfUnchanged:true,existing:true}); }
        catch(e){
          const posted=await api("POST","/channels/"+ad.id+"/messages",body);
          await api("DELETE","/channels/"+ad.id+"/messages/"+mine.id).catch(()=>{});
          mine=posted;
        }
      } else mine=await api("POST","/channels/"+ad.id+"/messages",body);
      await deleteOldPanels(ad.id,[mine.id],PANEL_SPECS.coupon);
      vending.config.couponPanels[gid]=mine.id; saveVending();
      console.log("クーポン・抽選パネル設置: "+gid+" "+ad.id);
    }catch(e){ console.error("クーポンパネル設置失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
function modalField(id,label,ph,max,optional){return {type:1,components:[{type:4,custom_id:id,label,style:1,required:!optional,max_length:max||20,placeholder:ph}]};}
async function handleCouponCreateOpen(d){
  if(!(await requireAdmin(d))) return;
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"coupon-create-modal",title:"クーポン生成",components:[
    modalField("kind","種類（yen か percent）","yen / percent",10),
    modalField("value","値（円引き額 or %）","例: 100 / 10",10),
    modalField("count","枚数（1〜20）","1",3),
  ]}});
}
async function handleCouponCreateModal(d){
  if(!(await requireAdmin(d))) return;
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const kind=f.kind.toLowerCase(), value=Math.floor(Number(f.value)), count=Math.floor(Number(f.count||"1"));
  if(!["yen","percent"].includes(kind)||!(value>=1)||(kind==="percent"&&value>100)||(kind==="yen"&&value>100000)||!(count>=1&&count<=20)){
    await replyInteraction(d,{content:"入力を確認してね。種類は yen か percent、percentは1〜100、枚数は1〜20だよ。"}); return;
  }
  const codes=[]; for(let i=0;i<count;i++) codes.push(createCoupon(kind,value,{source:"admin",createdBy:d.member.user.id}));
  if(!saveVending()){ await replyInteraction(d,{content:"保存に失敗しました。もう一度お試しください。"}); return; }
  const expiryLabel=codes.length?couponExpiryDateLabel(couponExpiresAt(couponStore()[codes[0]])):"";
  await replyInteraction(d,{content:"クーポンを生成したよ（"+couponLabel({type:kind,value})+"・1回使い切り・有効期限は発行から30日"+(expiryLabel?"／"+expiryLabel+"まで":"")+"）:\n"+codes.map(c=>"`"+c+"`").join("\n")});
}
async function handleLotteryCreateOpen(d){
  if(!(await requireAdmin(d))) return;
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"coupon-lottery-modal",title:"抽選を作成（配布チャンネルへ）",components:[
    modalField("kind","クーポン種類（yen か percent）","yen / percent",10),
    modalField("value","値（円引き額 or %）","例: 100 / 10",10),
    modalField("winners","当選人数（1〜20）","1",3),
    modalField("minutes","期間（分・1〜10080）","1440",6),
    modalField("prize","賞品名（省略可・空欄なら自動）","",50,true),
  ]}});
}
async function handleLotteryCreateModal(d){
  if(!(await requireAdmin(d))) return;
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const kind=f.kind.toLowerCase(), value=Math.floor(Number(f.value)), winners=Math.floor(Number(f.winners)), minutes=Math.floor(Number(f.minutes));
  if(!["yen","percent"].includes(kind)||!(value>=1)||(kind==="percent"&&value>100)||(kind==="yen"&&value>100000)||!(winners>=1&&winners<=20)||!(minutes>=1&&minutes<=10080)){
    await replyInteraction(d,{content:"入力を確認してね。種類 yen/percent、percentは1〜100、当選1〜20人、期間1〜10080分だよ。"}); return;
  }
  const dist=await findShopChannel(d.guild_id,"配布");
  if(!dist){ await replyInteraction(d,{content:"配布チャンネルが見つからなかったよ。抽選は作ってないよ。"}); return; }
  const prize=f.prize||("クーポン "+couponLabel({type:kind,value}));
  const g={guildId:d.guild_id,channelId:dist.id,prize,winners,endsAt:Date.now()+minutes*60*1000,entries:[],ended:false,winnerIds:[],coupon:{type:kind,value}};
  const msg=await api("POST","/channels/"+dist.id+"/messages",giveawayBody(g));
  giveaways[msg.id]=g; saveGiveaways();
  await refreshGiveawayMessage(msg.id); scheduleGiveawayEnd(msg.id);
  await replyInteraction(d,{content:"配布チャンネルに抽選を出したよ。当選者にはクーポンをDMで送るね。メッセージIDは `"+msg.id+"` だよ（取り消す時は投稿の取消ボタンか /giveaway-cancel で使うね）。"});
}
async function handleLotteryBothCreateOpen(d){
  if(!(await requireAdmin(d))) return;
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"coupon-lottery-both-modal",title:"両店抽選を作成（両店の配布へ）",components:[
    modalField("kind","クーポン種類（yen か percent）","yen / percent",10),
    modalField("value","値（円引き額 or %）","例: 100 / 10",10),
    modalField("winners","当選人数（1〜20）","1",3),
    modalField("minutes","期間（分・1〜10080）","1440",6),
    modalField("prize","賞品名（省略可・空欄なら自動）","",50,true),
  ]}});
}
async function handleLotteryBothCreateModal(d){
  if(!(await requireAdmin(d))) return;
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const kind=f.kind.toLowerCase(), value=Math.floor(Number(f.value)), winners=Math.floor(Number(f.winners)), minutes=Math.floor(Number(f.minutes));
  if(!["yen","percent"].includes(kind)||!(value>=1)||(kind==="percent"&&value>100)||(kind==="yen"&&value>100000)||!(winners>=1&&winners<=20)||!(minutes>=1&&minutes<=10080)){
    await replyInteraction(d,{content:"入力を確認してね。種類 yen/percent、percentは1〜100、当選1〜20人、期間1〜10080分だよ。"}); return;
  }
  // 片店だけに出ないよう、両店の配布チャンネルを確認してから投稿する
  const dists=[];
  for(const gid of SHOP_GUILD_IDS){ const dist=await findShopChannel(gid,"配布"); if(!dist){ await replyInteraction(d,{content:"配布チャンネルが見つからない店があったよ。抽選は作ってないよ。"}); return; } dists.push(dist); }
  const prize=f.prize||("クーポン "+couponLabel({type:kind,value}));
  const g={guildId:d.guild_id,channelId:dists[0].id,prize,winners,endsAt:Date.now()+minutes*60*1000,entries:[],ended:false,winnerIds:[],coupon:{type:kind,value},
    channels:SHOP_GUILD_IDS.map((gid,i)=>({guildId:gid,channelId:dists[i].id,messageId:null}))};
  const posted=[];
  try{
    for(const c of g.channels){ const msg=await api("POST","/channels/"+c.channelId+"/messages",giveawayBody(g)); c.messageId=msg.id; posted.push(c); }
  }catch(e){
    for(const c of posted) await api("DELETE","/channels/"+c.channelId+"/messages/"+c.messageId).catch(()=>{});
    await replyInteraction(d,{content:"投稿に失敗したから、両店とも取り消したよ。もう一度試してね。"}); return;
  }
  giveaways[posted[0].messageId]=g; saveGiveaways();
  await refreshGiveawayMessage(posted[0].messageId); scheduleGiveawayEnd(posted[0].messageId);
  await replyInteraction(d,{content:"両店の配布チャンネルに抽選を出したよ。参加・当選は両店共通で、当選者にはクーポンをDMで送るね。メッセージIDは `"+posted[0].messageId+"` だよ（取り消す時は投稿の取消ボタンか /giveaway-cancel で使うね）。"});
}
async function deliverLotteryCoupons(g){
  if(!g.coupon||!g.winnerIds||!g.winnerIds.length) return;
  if(!Array.isArray(g.couponCodes)) g.couponCodes=[];
  if(!Array.isArray(g.couponDmSent)) g.couponDmSent=[];
  if(!Array.isArray(g.couponDmFailed)) g.couponDmFailed=[];
  const dmFailed=[];
  for(let i=0;i<g.winnerIds.length;i++){
    const uid=g.winnerIds[i];
    if(!g.couponCodes[i]){ g.couponCodes[i]=createCoupon(g.coupon.type,g.coupon.value,{source:"lottery",winnerId:uid,createdAt:g.wonAt||g.endsAt||Date.now()}); saveVending(); saveGiveaways(); }
    if(g.couponDmSent[i]) continue; // 送信済みは再起動・再送でも再DMしない
    try{
      const dm=await api("POST","/users/@me/channels",{recipient_id:uid});
      const exp=couponExpiresAt(couponStore()[g.couponCodes[i]]);
      await api("POST","/channels/"+dm.id+"/messages",{content:"🎉 抽選に当選しました！\n\n**"+g.prize+"**\nクーポンコード: `"+g.couponCodes[i]+"`\n\n自販機の購入時にカート画面の「クーポンを使う」から入力してください。1回使い切りです。両店共通で使えます。\n有効期限は当選から30日"+(exp?"（"+couponExpiryDateLabel(exp)+"まで）":"")+"です。",allowed_mentions:{parse:[]}});
      g.couponDmSent[i]=true; g.couponDmFailed[i]=false; saveGiveaways();
    }catch(e){ g.couponDmFailed[i]=true; saveGiveaways(); dmFailed.push(uid); }
  }
  // DM不可の案内は1回だけ（再起動の再送で繰り返し投稿しない）
  if(dmFailed.length&&!g.couponDmNoticeSent){
    let posted=false;
    for(const c of giveawayChannels(g)){
      const r=await api("POST","/channels/"+c.channelId+"/messages",{content:dmFailed.map(id=>"<@"+id+">").join(" ")+" 当選おめでとうございます！DMを送れなかったため、運営へチケットでご連絡ください。クーポンコードはそちらでお渡しします。",allowed_mentions:{users:dmFailed,parse:[]}}).then(()=>true).catch(()=>false);
      if(r) posted=true;
    }
    if(posted){ g.couponDmNoticeSent=true; saveGiveaways(); }
  }
}
// 運営向け: 当選者とクーポンコードの確認（DM不可の当選者へチケットで渡す用）。
// コードはこの運営向け表示（ephemeral返信）だけに出し、公開チャンネルには出さない。
function lotteryCouponCheckText(giveawaysObj,store){
  const rows=[];
  const list=Object.entries(giveawaysObj||{})
    .filter(([,g])=>g&&g.ended&&g.coupon&&Array.isArray(g.winnerIds)&&g.winnerIds.length)
    .sort((a,b)=>((b[1].wonAt||b[1].endsAt||0)-(a[1].wonAt||a[1].endsAt||0)))
    .slice(0,10);
  for(const [,g] of list){
    rows.push("**"+g.prize+"**");
    g.winnerIds.forEach((uid,i)=>{
      const code=(g.couponCodes||[])[i]||null;
      const c=code?(store||{})[code]:null;
      const dm=(g.couponDmSent||[])[i] ? (g.couponDmLegacy?"DM送信済み扱い（旧データ・要確認）":"DM送信済み")
        : (g.couponDmFailed||[])[i] ? "DM失敗（チケットでお渡しください）" : "DM未送信";
      const state=!code?"コード未発行":!c?"無効（再抽選等）":c.usedAt?"使用済み":c.reservedOrderId?"予約中（注文作成済み）":isCouponExpired(c)?"期限切れ":"未使用";
      rows.push("- <@"+uid+">："+(code?"`"+code+"`":"（なし）")+"／"+dm+"／"+state);
    });
  }
  if(!rows.length) return "当選クーポンはまだありません。";
  return ("当選クーポン確認（運営のみ・この表示だけに出ます）\n"+rows.join("\n")).slice(0,1950);
}
async function handleCouponWinnersCheck(d){
  if(!(await requireAdmin(d))) return;
  await replyInteraction(d,{content:lotteryCouponCheckText(giveaways,couponStore())});
}


// ---- フォロ爆（SNS拡散）販売（両店共通・vending.json config.smm）----
// 仕入れ先APIキーは環境変数 SMMJP_API_KEY のみ。値はコード・ログ・客向け表示に出さない。
// キーが無い間は手動登録＋注文チケットへの発注内容表示で回る。
// 価格: 仕入れ値（数量分）＋利益300円以上を100円単位に切り上げ。
function smmStore(){ if(!vending.config) vending.config={}; if(!isPlainObject(vending.config.smm)) vending.config.smm={services:{},panels:{}}; if(!isPlainObject(vending.config.smm.services)) vending.config.smm.services={}; if(!isPlainObject(vending.config.smm.panels)) vending.config.smm.panels={}; return vending.config.smm; }
function smmApiKey(){ return String(process.env.SMMJP_API_KEY||"").trim(); }
function smmRateToYen(){ const n=Number(process.env.SMMJP_RATE_TO_YEN); return Number.isFinite(n)&&n>0?n:1; }
function smmCeil100(n){ return Math.ceil(n/100)*100; }
function smmPriceFor(costRatePer1000, qty){ return smmCeil100((Number(costRatePer1000)||0)*(Number(qty)||0)/1000+300); }
function smmUnitPrice1000(s){ return smmPriceFor(s.costRate,1000); }
function smmCategoryOf(text){
  const t=String(text||"").toLowerCase();
  if(t.includes("instagram")) return "Instagram";
  if(t.includes("tiktok")) return "TikTok";
  if(t.includes("youtube")) return "YouTube";
  if(t.includes("threads")) return "Threads";
  if(t.includes("twitter")||/\bx\b/.test(t)) return "X";
  if(t.includes("facebook")) return "Facebook";
  if(t.includes("telegram")) return "Telegram";
  if(t.includes("discord")) return "Discord";
  return "その他";
}
async function smmApi(params){
  const key=smmApiKey();
  if(!key) throw new Error("APIキー未設定");
  const body=new URLSearchParams({key,...params});
  const res=await fetch("https://smmjp.com/api/v2",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body,signal:AbortSignal.timeout(20000)});
  const text=await res.text();
  let data=null; try{ data=JSON.parse(text); }catch(e){}
  if(!res.ok) throw new Error("業者APIエラー HTTP "+res.status);
  if(data&&data.error) throw new Error(String(data.error).slice(0,300));
  return data;
}
function smmPanelBody(){
  const services=Object.values(smmStore().services);
  const priceLine=services.length
    ? "1,000件あたり "+Math.min(...services.map(x=>smmUnitPrice1000(x))).toLocaleString("ja-JP")+"円〜（商品ごとに異なります。購入画面でご確認ください）"
    : "準備が整い次第、こちらでご案内いたします。";
  // 表記はdev-botの自販機パネルと同じ形（見出し／案内／区切り線／価格／区切り線／ボタン）。
  return panelContainerBody(
    ["## sns拡散・フォロ爆自販機",
     "Instagram・TikTok・Xのフォロワー、いいねなどを増やすサービスです。減少保証あり／なしから選べます。"
      +(services.length?"":"\n現在、商品を準備中です。購入ボタンは準備が整い次第使えるようになります。")
      +"\n\n**購入方法**\n1. 下の **「購入する」** を押す\n2. 保証あり／なし → カテゴリ → 商品を選ぶ\n3. 数量と対象URLを入力する\n4. 合計を確認してPayPayで入金し、**「支払い完了」** を押す"
      +"\n\n**ご注意**\nマネーライトは＋20%です。入金確認後に発注いたします。\nフォロワー等の購入は各SNSの規約に触れる場合があり、アカウントの凍結・制限のリスクは自己責任となります。",
     {separator:true},
     "**価格："+priceLine+"**"],
    [{type:1,components:[
      {type:2,style:1,label:"購入する",custom_id:"smm-open",disabled:!services.length},
      {type:2,style:2,label:"状況確認",custom_id:"smm-status-open"},
      {type:2,style:2,label:"減少補充の申請",custom_id:"smm-refill-open"},
    ]}]);
}
function smmDescriptionBody(servicesArg){
  const services=Array.isArray(servicesArg)?servicesArg:Object.values(smmStore().services);
  const cats=[...new Set(services.map(x=>x.category))].filter(c=>["Instagram","TikTok","X"].includes(c)); // 説明文の表記はInstagram・TikTok・Xのみ
  const priceLine=services.length
    ? "1,000件あたり "+Math.min(...services.map(x=>smmUnitPrice1000(x))).toLocaleString()+"円〜（商品ごとに異なります。購入画面でご確認ください）"
    : "準備が整い次第、自販機チャンネルでご案内いたします。";
  return panelContainerBody(
    "# 📈 "+SMM_DESCRIPTION_MARKER+" ✨"
      +"\n\n## ✨ サービス内容\n> **Instagram・TikTok・Xのフォロワー、いいねなどを増やすサービスです。**\n> **減少保証あり／なしから選べます。**"
      +(services.length?"":"\n> 現在、商品を準備中です。購入ボタンは準備が整い次第使えるようになります。")
      +"\n\n## 🛒 ご購入の流れ\n> **1.** 自販機カテゴリのSNS拡散・フォロ爆自販機チャンネルで「購入する」を押してください\n> **2.** 減少保証あり／なし → カテゴリ → 商品 → 数量と対象URLを入力してください\n> **3.** 合計を確認して入金し、「支払い完了」を押してください\n> **4.** マネーライトは＋20%です。入金確認後に発注いたします"
      +"\n\n## ⚠️ ご注意\n> フォロワー等の購入は各SNSの規約に触れる場合があり、アカウントの凍結・制限のリスクは自己責任となります。\n> 対象URLの入力間違いや、購入後のID変更・削除による不達は補償対象外です。\n> 減少保証ありの商品は、保証期間内に減った分を補充申請できます。"
      +"\n\n## 📱 登録商品\n> **"+services.length+"件**"+(cats.length?"（"+cats.join("・")+"）":"")
      +"\n\n### 💰 価格\n> **"+priceLine+"**",
    []);
}
async function ensureSmmShopChannels(){
  const store=smmStore();
  if(!isPlainObject(store.shopChannels)) store.shopChannels={};
  const refreshed=new Set();
  for(const gid of OWN_SHOP_GUILD_IDS){
    try{
      const savedFast=store.shopChannels[gid]||{};
      const fastHash=panelHashStore();
      if(savedFast.descriptionMessageId&&store.panels[gid]&&store.panels[gid].messageId&&fastHash
        &&fastHash[String(savedFast.descriptionMessageId)]===panelBodyHash(smmDescriptionBody())
        &&fastHash[String(store.panels[gid].messageId)]===panelBodyHash(smmPanelBody())){
        refreshed.add(String(gid)); continue; // 本文が同じならチャンネル探索も編集もしない
      }
      const channels=await api("GET","/guilds/"+gid+"/channels");
      const byId=new Map(channels.map(c=>[String(c.id),c]));
      const saved=store.shopChannels[gid]||{};
      const findCategory=(bare)=>channels.find(c=>c.type===4&&bareChannelName(c.name)===bare&&!["1581570613988818984","1581252779140325427"].includes(String(c.id)));
      const serviceCat=findCategory("サービス");
      const vendingCat=findCategory("自販機");
      if(!serviceCat||!vendingCat){ console.error("SNS拡散チャンネル用カテゴリが見つからない: "+gid); continue; }
      async function ensureChannel(savedId,category,name){
        const existing=savedId?byId.get(String(savedId)):null;
        if(existing&&existing.type===0&&String(existing.parent_id||"")===String(category.id)){
          if(existing.name!==name){ const renamed=await api("PATCH","/channels/"+existing.id,{name}); byId.set(String(renamed.id),renamed); return renamed; }
          return existing;
        }
        const overwrites=withBotChannelOverwrite(cloneOverwrites(category),botUserId);
        const created=await api("POST","/guilds/"+gid+"/channels",{name,type:0,parent_id:category.id,permission_overwrites:overwrites});
        byId.set(String(created.id),created);
        return created;
      }
      const descCh=await ensureChannel(saved.descriptionChannelId,serviceCat,"〔📈〕┊sns拡散・フォロ爆");
      const vendCh=await ensureChannel(saved.vendingChannelId,vendingCat,"〔📈〕┊sns拡散・フォロ爆自販機");
      const descMsg=await ensurePanelMessage(descCh.id,saved.descriptionMessageId,SMM_DESCRIPTION_MARKER,smmDescriptionBody(),["SNS拡散について"]);
      const panelMsg=await ensurePanelMessage(vendCh.id,(store.panels[gid]&&store.panels[gid].channelId===vendCh.id)?store.panels[gid].messageId:null,"sns拡散・フォロ爆自販機",smmPanelBody(),["SNS拡散・フォロ爆自販機","SNS拡散・フォロ爆（フォロワー・いいね等）"]);
      store.shopChannels[gid]={descriptionChannelId:descCh.id,descriptionChannelName:descCh.name,descriptionMessageId:descMsg.id,
        vendingChannelId:vendCh.id,vendingChannelName:vendCh.name};
      store.panels[gid]={channelId:vendCh.id,messageId:panelMsg.id};
      refreshed.add(String(gid));
      saveVending();
      console.log("SNS拡散チャンネル設置: "+gid+" desc="+descCh.id+" vending="+vendCh.id);
    }catch(e){ console.error("SNS拡散チャンネル設置失敗 "+gid+":",e.message); }
  }
  return refreshed;
}
async function refreshSmmPanels(){
  return withPanelWork("smm-panels", () => refreshSmmPanelsInner());
}
async function refreshSmmPanelsInner(){
  const refreshed=await ensureSmmShopChannels();
  // ensure側で更新済みの鯖は二度編集しない。失敗した鯖だけ保存済みパネルを直す。
  const rest=Object.entries(smmStore().panels).filter(([gid,p])=>isShopGuild(gid)&&p&&p.channelId&&p.messageId&&!refreshed.has(String(gid))&&!isDeadPanelChannel(p.channelId));
  const deadCache=new Map(); let prunedAny=false;
  await mapWithConcurrency(rest,3,async([gid,p])=>{
    try{ await patchPanelMessage(p.channelId,p.messageId,smmPanelBody(),{skipIfUnchanged:true,existing:true}); }
    catch(e){
      if(isApiNotFound(e)&&await verifyAndPruneDeadPanelChannel(gid,p.channelId,deadCache)){ prunedAny=true; return; }
      console.error("SNS拡散パネル更新失敗 "+gid+":",e.message);
    }
  });
  if(prunedAny) saveVending();
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
async function handleSmmPanelCmd(d){
  if(!(await vendingAdminOnly(d))) return;
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"このサーバーでは使えません。"}); return; }
  const savedSmm=smmStore().panels[d.guild_id]||{};
  const msg=await postPanelReplacing(d.channel_id,smmPanelBody(),PANEL_SPECS.smm,
    [{channelId:savedSmm.channelId,messageId:savedSmm.messageId}]);
  smmStore().panels[d.guild_id]={channelId:d.channel_id,messageId:msg.id};
  saveVending();
  await replyInteraction(d,{content:"SNS拡散パネルを投稿したよ。商品が0件の間は購入ボタンは押せないよ（/smm-add か /smm-import で登録してね）。"});
}
async function handleSmmAdd(d){
  if(!(await vendingAdminOnly(d))) return;
  const o=vendingOpts(d);
  const serviceId=String(o.service_id||"").trim();
  const name=String(o.name||"").trim().slice(0,100);
  const costRate=Number(o.cost_rate);
  const min=Math.floor(Number(o.min||100)), max=Math.floor(Number(o.max||100000));
  if(!serviceId||!name||!(costRate>=0)||!(min>=1)||!(max>=min)){ await replyInteraction(d,{content:"入力を確認してね。service_id・name・cost_rate（1000件あたり仕入れ値・円）・min・maxだよ。"}); return; }
  const category=o.category?String(o.category):smmCategoryOf(name);
  smmStore().services[serviceId]={serviceId,name,category,costRate,min,max,guaranteed:!!o.guaranteed,updatedAt:Date.now()};
  saveVending(); await refreshSmmPanels();
  await replyInteraction(d,{content:"登録したよ：「"+name+"」（"+category+"／"+(o.guaranteed?"減少保証あり":"減少保証なし")+"／最小"+min+"〜最大"+max+"）\n販売価格の目安：1000件で"+smmUnitPrice1000(smmStore().services[serviceId])+"円（仕入れ値＋利益300円以上・100円単位切り上げ）"});
}
async function handleSmmDelete(d){
  if(!(await vendingAdminOnly(d))) return;
  const o=vendingOpts(d); const serviceId=String(o.service_id||"").trim();
  if(!smmStore().services[serviceId]){ await replyInteraction(d,{content:"その商品は登録されてないよ。"}); return; }
  delete smmStore().services[serviceId]; saveVending(); await refreshSmmPanels();
  await replyInteraction(d,{content:"削除したよ（service_id: "+serviceId+"）。"});
}
async function handleSmmList(d){
  if(!(await vendingAdminOnly(d))) return;
  const items=Object.values(smmStore().services);
  if(!items.length){ await replyInteraction(d,{content:"SNS拡散の商品はまだ登録されてないよ。/smm-add（手動）か /smm-import（業者から取り込み）で登録してね。APIキー"+(smmApiKey()?"は設定済み":"は未設定（環境変数 SMMJP_API_KEY）")+"だよ。"}); return; }
  const lines=items.slice(0,40).map(s=>"- ["+s.category+"/"+(s.guaranteed?"保証あり":"保証なし")+"] "+s.name+"（id:"+s.serviceId+"／最小"+s.min+"／1000件"+smmUnitPrice1000(s)+"円）");
  await replyInteraction(d,{content:"SNS拡散商品 "+items.length+"件（APIキー"+(smmApiKey()?"設定済み":"未設定")+"）:\n"+lines.join("\n")+(items.length>40?"\n…ほか"+(items.length-40)+"件":"")});
}
async function handleSmmImport(d){
  if(!(await vendingAdminOnly(d))) return;
  if(!smmApiKey()){ await replyInteraction(d,{content:"APIキーが未設定だよ。Railwayの環境変数 SMMJP_API_KEY にキーを入れて再デプロイしてね。それまでは /smm-add で手動登録できるよ。"}); return; }
  const o=vendingOpts(d);
  const keyword=String(o.keyword||"").trim().toLowerCase();
  const categoryFilter=String(o.category||"").trim();
  const limit=Math.min(50,Math.max(1,Math.floor(Number(o.limit||20))||20));
  await deferInteraction(d);
  let list;
  try{ list=await smmApi({action:"services"}); }
  catch(e){ await editDeferred(d,"業者から商品一覧を取得できなかったよ："+e.message); return; }
  if(!Array.isArray(list)){ await editDeferred(d,"業者から商品一覧を取得できなかったよ（形式が想定と違う）。"); return; }
  const matched=list.filter(s=>{
    const cat=smmCategoryOf((s.category||"")+" "+(s.name||""));
    if(categoryFilter&&cat!==categoryFilter) return false;
    if(keyword&&!String((s.name||"")+" "+(s.category||"")).toLowerCase().includes(keyword)) return false;
    return Number(s.rate)>=0&&Number(s.min)>=1&&Number(s.max)>=Number(s.min);
  }).sort((a,b)=>Number(a.rate)-Number(b.rate)).slice(0,limit);
  if(!matched.length){ await editDeferred(d,"条件に合う商品がなかったよ（全"+list.length+"件中）。keywordやcategoryを変えて試してね。"); return; }
  const store=smmStore();
  for(const s of matched){
    const serviceId=String(s.service);
    store.services[serviceId]={
      serviceId,
      name:String(s.name||("商品"+serviceId)).slice(0,100),
      category:smmCategoryOf((s.category||"")+" "+(s.name||"")),
      costRate:Number(s.rate)*smmRateToYen(),
      min:Math.floor(Number(s.min)), max:Math.floor(Number(s.max)),
      guaranteed:!!s.refill||/保証/.test(String(s.name||"")),
      updatedAt:Date.now(),
    };
  }
  saveVending(); await refreshSmmPanels();
  await editDeferred(d,"業者から"+matched.length+"件を取り込んだよ（全"+list.length+"件中、安い順・上限"+limit+"件）。登録済み合計"+Object.keys(store.services).length+"件。\n価格は仕入れ値＋利益300円以上・100円単位切り上げで自動設定したよ。客向け表示に仕入れ先名・仕入れ値は出ないよ。");
}

function smmCuratedPick(list){
  const buckets=[
    ["Instagram",["フォロワー"],2],["Instagram",["いいね"],2],
    ["TikTok",["フォロワー"],2],["TikTok",["いいね"],2],["TikTok",["再生"],1],
    ["YouTube",["登録者","チャンネル登録"],2],["YouTube",["再生"],2],["YouTube",["いいね","高評価"],1],
    ["X",["フォロワー"],2],["X",["いいね"],1],["X",["インプレッション"],1],
  ];
  const picked=new Map();
  for(const [cat,keywords,limit] of buckets){
    const matched=list.filter(s=>{
      const name=String(s.name||""), category=String(s.category||"");
      if(smmCategoryOf(category+" "+name)!==cat) return false;
      if(!keywords.some(k=>name.includes(k))) return false;
      if(/コメント|ライブ|ストーリー|無料|お試し|限定|保存|シェア|リーチ|ランキング/.test(name)) return false;
      const rate=Number(s.rate)*smmRateToYen();
      return rate>0&&rate<=2000&&Number(s.min)>=10&&Number(s.min)<=1000&&Number(s.max)>=1000;
    }).sort((a,b)=>{
      const ga=((a.refill||/保証/.test(String(a.name||"")))?0:1),gb=((b.refill||/保証/.test(String(b.name||"")))?0:1);
      if(keywords.includes("フォロワー")&&ga!==gb) return ga-gb;
      return Number(a.rate)-Number(b.rate);
    }).slice(0,limit);
    for(const s of matched) picked.set(String(s.service),s);
  }
  return [...picked.values()];
}
async function smmControlStatus(){
  if(!smmApiKey()) return "smm key=unset services="+Object.keys(smmStore().services).length;
  const bal=await smmApi({action:"balance"});
  const list=await smmApi({action:"services"});
  const rates=(Array.isArray(list)?list:[]).map(s=>Number(s.rate)).filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
  const med=rates.length?rates[Math.floor(rates.length/2)]:0;
  const dbg={}; for(const x of (Array.isArray(list)?list:[])){ const c=smmCategoryOf(String(x.category||"")+" "+String(x.name||"")); if(String(x.name||"").includes("フォロワー")) dbg[c]=(dbg[c]||0)+1; }
  const sample=(Array.isArray(list)?list:[]).filter(x=>/instagram|tiktok|youtube|twitter/i.test(String(x.category||"")+" "+String(x.name||""))).slice(0,12)
    .map(x=>String(x.category||"").slice(0,30)+" :: "+String(x.name||"").slice(0,60)+" :: rate="+x.rate+" min="+x.min+" max="+x.max+" refill="+!!x.refill).join("\n");
  return "smm key=set balance="+String(bal&&bal.balance)+" currency="+String(bal&&bal.currency)
    +" vendorServices="+(Array.isArray(list)?list.length:0)+" rateMin="+(rates[0]||0)+" rateMedian="+med
    +" registered="+Object.keys(smmStore().services).length+" followerCounts="+JSON.stringify(dbg)+"\n"+sample;
}
async function smmControlImport(){
  if(!smmApiKey()) throw new Error("APIキー未設定");
  const bal=await smmApi({action:"balance"});
  const currency=String(bal&&bal.currency||"");
  if(currency!=="JPY"&&smmRateToYen()===1) throw new Error("通貨単位がJPYではないため取り込み中止 currency="+currency);
  const list=await smmApi({action:"services"});
  if(!Array.isArray(list)) throw new Error("商品一覧の形式が想定と違う");
  const matched=smmCuratedPick(list);
  if(!matched.length){ const ig=list.filter(x=>smmCategoryOf(String(x.category||"")+" "+String(x.name||""))==="Instagram"&&String(x.name||"").includes("フォロワー"));
    throw new Error("厳選条件に合う商品なし vendor="+list.length+" igFollowers="+ig.length+" sample="+ig.slice(0,3).map(x=>x.name+"|rate="+x.rate+"|min="+x.min+"|max="+x.max).join(" / ")); }
  const store=smmStore();
  for(const s of matched){
    const serviceId=String(s.service);
    store.services[serviceId]={serviceId,name:String(s.name||("商品"+serviceId)).slice(0,100),
      category:smmCategoryOf((s.category||"")+" "+(s.name||"")),costRate:Number(s.rate)*smmRateToYen(),
      min:Math.floor(Number(s.min)),max:Math.floor(Number(s.max)),
      guaranteed:!!s.refill||/保証/.test(String(s.name||"")),updatedAt:Date.now()};
  }
  if(!saveVending()) throw new Error("save failed");
  await refreshSmmPanels();
  const lines=Object.values(store.services).sort((a,b)=>a.category.localeCompare(b.category)||smmUnitPrice1000(a)-smmUnitPrice1000(b))
    .map(s=>s.category+"|"+(s.guaranteed?"保証あり":"保証なし")+"|1000件"+smmUnitPrice1000(s)+"円|最小"+s.min+"|"+s.name.slice(0,45));
  return "smm imported="+matched.length+" registered="+Object.keys(store.services).length
    +" balance="+String(bal.balance)+" currency="+currency+"\n"+lines.join("\n");
}
const smmSelections=new Map(); // userId -> {payType,guaranteed,category,serviceId,qty,link,total,guildId,checkoutId,expires}
function smmSel(d){ const uid=d.member&&d.member.user?d.member.user.id:null; const sel=uid?smmSelections.get(uid):null; return sel&&sel.expires>Date.now()&&sel.guildId===d.guild_id?{uid,sel}:{uid,sel:null}; }
async function handleSmmOpen(d){
  if(!isShopGuild(d.guild_id)){ await replyInteraction(d,{content:"このサーバーでは使えません。"}); return; }
  if(!Object.keys(smmStore().services).length){ await replyInteraction(d,{content:"SNS拡散の商品はまだ登録されていません。"}); return; }
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:4,data:vendingFlowBody({
    title:"お支払い方法を選んでください",
    desc:"PayPayマネーライトの場合は、手数料として合計金額に＋20%いただきます。",
    sections:[{name:"支払い方法",value:"・**PayPayマネー**\n・**PayPayマネーライト（＋20%）**"}],
    footer:"sns拡散・フォロ爆自販機",
    rows:[{type:1,components:[
      {type:2,style:3,label:"PayPayマネー",custom_id:"smm-paytype:money"},
      {type:2,style:1,label:"PayPayマネーライト（＋20%）",custom_id:"smm-paytype:lite"},
    ]}]})});
}
async function handleSmmPayType(d){
  const uid=d.member&&d.member.user?d.member.user.id:null; if(!uid) return;
  smmSelections.set(uid,{payType:String(d.data.custom_id).split(":")[1]==="lite"?"lite":"money",guildId:d.guild_id,checkoutId:Math.random().toString(36).slice(2,12),expires:Date.now()+10*60*1000});
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:4,data:vendingFlowBody({
    title:"減少保証を選んでください",
    desc:"減少保証あり（高品質）と、減少保証なし（格安）のどちらにしますか？",
    sections:[{name:"区分",value:"・**減少保証あり**（高品質）\n・**減少保証なし**（格安）"}],
    footer:"sns拡散・フォロ爆自販機",
    rows:[{type:1,components:[
      {type:2,style:3,label:"減少保証あり",custom_id:"smm-guaranteed:1"},
      {type:2,style:2,label:"減少保証なし",custom_id:"smm-guaranteed:0"},
    ]}]})});
}
async function handleSmmGuaranteed(d){
  const {uid,sel}=smmSel(d); if(!sel){ await replyInteraction(d,{content:"有効期限が切れました。もう一度「購入する」からやり直してください。"}); return; }
  sel.guaranteed=String(d.data.custom_id).endsWith(":1"); sel.expires=Date.now()+10*60*1000;
  const cats=[...new Set(Object.values(smmStore().services).filter(s=>s.guaranteed===sel.guaranteed).map(s=>s.category))];
  if(!cats.length){ await replyInteraction(d,{content:"その区分の商品はまだ登録されていません。"}); return; }
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:4,data:vendingFlowBody({
    title:"カテゴリを選んでください",
    desc:(sel.guaranteed?"減少保証あり":"減少保証なし")+"のカテゴリを選んでください。",
    sections:[{name:"カテゴリ（全"+cats.length+"件）",value:cats.slice(0,25).map((c,i)=>(i+1)+". **"+c+"**").join("\n")}],
    footer:"sns拡散・フォロ爆自販機",
    rows:[{type:1,components:[{type:3,custom_id:"smm-cat",placeholder:"カテゴリを選択",min_values:1,max_values:1,options:cats.slice(0,25).map(c=>({label:c,value:c}))}]}]})});
}
async function handleSmmCat(d,catArg,page){
  const {sel}=smmSel(d); if(!sel){ await replyInteraction(d,{content:"有効期限が切れました。もう一度「購入する」からやり直してください。"}); return; }
  const cat=catArg||(d.data.values||[])[0]; sel.category=cat; sel.expires=Date.now()+10*60*1000;
  const items=Object.values(smmStore().services).filter(s=>s.guaranteed===sel.guaranteed&&s.category===cat)
    .sort((a,b)=>smmUnitPrice1000(a)-smmUnitPrice1000(b));
  if(!items.length){ await replyInteraction(d,{content:"そのカテゴリの商品はまだ登録されていません。"}); return; }
  const per=25, pages=Math.max(1,Math.ceil(items.length/per));
  page=Math.min(Math.max(page||0,0),pages-1);
  const rows=[{type:1,components:[{type:3,custom_id:"smm-service",placeholder:"商品を選択",min_values:1,max_values:1,
    options:items.slice(page*per,page*per+per).map(s=>({label:s.name.slice(0,100),value:s.serviceId,description:("1000件"+smmUnitPrice1000(s)+"円／最小"+s.min).slice(0,100)}))}]}];
  if(pages>1) rows.push({type:1,components:[
    {type:2,style:2,label:"前へ",custom_id:"smm-cat-page:"+(page-1),disabled:page===0},
    {type:2,style:2,label:(page+1)+" / "+pages,custom_id:"noop-page",disabled:true},
    {type:2,style:2,label:"次へ",custom_id:"smm-cat-page:"+(page+1),disabled:page>=pages-1}]});
  const pageItems=items.slice(page*per,page*per+per);
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:4,data:vendingFlowBody({
    title:"商品を選んでください",
    desc:cat+"（"+(sel.guaranteed?"減少保証あり":"減少保証なし")+"）の商品を選んでください。価格は1000件あたりの目安です。",
    sections:[{name:"商品（全"+items.length+"件）",value:pageItems.map((s,i)=>(page*per+i+1)+". **"+s.name+"** — **1000件"+smmUnitPrice1000(s).toLocaleString("ja-JP")+"円**｜最小"+s.min+"件").join("\n")}],
    footer:"sns拡散・フォロ爆自販機",
    rows})});
}
async function handleSmmService(d){
  const {sel}=smmSel(d); if(!sel){ await replyInteraction(d,{content:"有効期限が切れました。もう一度「購入する」からやり直してください。"}); return; }
  const s=smmStore().services[(d.data.values||[])[0]];
  if(!s){ await replyInteraction(d,{content:"その商品はもう登録されていません。"}); return; }
  sel.serviceId=s.serviceId; sel.expires=Date.now()+10*60*1000;
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"smm-order-modal",title:"数量と対象URLの入力",components:smmOrderModalComponents(s)}});
}
// SNS拡散ではクーポン不可（利益300円を守るため）。通常自販機のクーポンはそのまま。
function smmOrderModalComponents(s){
  return [
    modalField("qty","数量（"+s.min+"〜"+s.max+"）","例: 1000",10),
    modalField("link","対象URL（アカウント／投稿のURL）","https://...",500),
  ];
}
function smmTotal(sel,s){
  const base=smmPriceFor(s.costRate,sel.qty);
  const gross=sel.payType==="lite"?Math.ceil(base*1.2):base;
  return {base,gross,coupon:null,discount:0,total:gross};
}
async function handleSmmOrderModal(d){
  const {sel}=smmSel(d); if(!sel||!sel.serviceId){ await replyInteraction(d,{content:"有効期限が切れました。もう一度「購入する」からやり直してください。"}); return; }
  const s=smmStore().services[sel.serviceId];
  if(!s){ await replyInteraction(d,{content:"その商品はもう登録されていません。"}); return; }
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const qty=Math.floor(Number(f.qty));
  if(!(qty>=s.min&&qty<=s.max)){ await replyInteraction(d,{content:"数量は"+s.min+"〜"+s.max+"の数字で入力してください。"}); return; }
  const link=normalizeSmmLink(f.link);
  if(!link){ await replyInteraction(d,{content:"対象URLは https:// から始まるURLで入力してください。"}); return; }
  if(f.coupon){ await replyInteraction(d,{content:"SNS拡散・フォロ爆ではクーポンは使えません。クーポン欄を空にして、もう一度お試しください。"}); return; }
  sel.qty=qty; sel.link=link; sel.couponCode=null;
  sel.expires=Date.now()+30*60*1000;
  const t=smmTotal(sel,s);
  const cfg=guildVendingConfig(d.guild_id)||{};
  const paymentText=cfg.paymentText&&/https?:\/\//.test(cfg.paymentText)?cfg.paymentText:"";
  if(t.total>0&&!paymentText){ await replyInteraction(d,{content:"支払いリンクが未設定のため、入金する前に止めました。運営にご連絡ください。"}); return; }
  const payUrl=paypayUrlFromText(paymentText);
  await replyInteraction(d,vendingFlowBody({
    title:"合計の確認",
    desc:"下のPayPayリンクから合計金額をお支払いください。\n支払い方法に合わせてボタンを押してください。",
    sections:[
      {name:"商品",value:"**"+s.name+"**\n数量："+qty.toLocaleString()+"件\n対象URL："+link+"\n区分："+(s.guaranteed?"減少保証あり":"減少保証なし")
        +"\n\n⚠️ フォロワー等の購入は各SNSの規約に触れる場合があり、アカウントの凍結・制限のリスクは自己責任となります。"},
      {name:"💰 PayPayでお支払い",value:vendingPaymentSectionText({total:t.total,payType:sel.payType,paymentText})},
    ],
    footer:"sns拡散・フォロ爆自販機",
    rows:[{type:1,components:[
      ...(t.total>0&&payUrl?[vendingPaypayLinkButton(payUrl)]:[]),
      {type:2,style:3,label:"支払い完了",custom_id:"smm-pay-open"},
      {type:2,style:4,label:"やめる",custom_id:"smm-cancel"},
    ]}]}));
}
async function handleSmmPayOpen(d){
  const {sel}=smmSel(d); if(!sel||!sel.serviceId||!sel.qty){ await replyInteraction(d,{content:"有効期限が切れました。もう一度「購入する」からやり直してください。"}); return; }
  const s=smmStore().services[sel.serviceId]; if(!s){ await replyInteraction(d,{content:"その商品はもう登録されていません。"}); return; }
  const t=smmTotal(sel,s); sel.expires=Date.now()+30*60*1000;
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"smm-pay-modal",title:"お支払い",components:[
    {type:1,components:[{type:4,custom_id:"paypay_link",label:("あなたのPayPayのIDまたは名前（合計 "+t.total+"円）").slice(0,45),style:1,required:true,max_length:500,placeholder:"あなたのPayPayのIDまたは名前を入力"}]},
  ]}});
}
async function handleSmmPayModal(d){
  const {uid,sel}=smmSel(d);
  if(!sel||!sel.serviceId||!sel.qty||!sel.link){ await replyInteraction(d,{content:"有効期限が切れました。もう一度「購入する」からやり直してください。"}); return; }
  const s=smmStore().services[sel.serviceId];
  if(!s){ await replyInteraction(d,{content:"その商品はもう登録されていません。"}); return; }
  await expireWaitingOrders();
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const paypayLink=String(f.paypay_link||"").slice(0,500);
  if(!paypayLink){ await replyInteraction(d,{content:"あなたのPayPayのIDまたは名前を入力してください。"}); return; }
  const cfg=guildVendingConfig(d.guild_id);
  if(!cfg||!cfg.categoryId){ await replyInteraction(d,{content:"このサーバーでは自販機はまだ設定されていません。運営にご連絡ください。"}); return; }
  const dup=Object.values(vending.orders).find(o=>o.userId===uid&&(o.processedCheckoutIds||[]).includes(sel.checkoutId));
  if(dup){ smmSelections.delete(uid); await replyInteraction(d,{content:"注文はすでに受け付け済みです。注文番号は"+dup.id+"です。"}); return; }
  const waitingMine=Object.values(vending.orders).filter(o=>o.userId===uid&&!o.isTest&&(o.status==="waiting"||o.status==="confirming")).length;
  if(waitingMine>=5){ await replyInteraction(d,{content:"入金待ちの注文が5件あります。先にそちらを完了かキャンセルしてください。"}); return; }
  const t=smmTotal(sel,s);
  vending.seq+=1; const orderId=String(vending.seq);
  let ch;
  try{
    const overwrites=ticketOverwrites(d.guild_id,uid,botUserId||d.application_id,cfg.notifyUserId);
    ch=await api("POST","/guilds/"+d.guild_id+"/channels",{name:"order-"+orderId,type:0,parent_id:cfg.categoryId,permission_overwrites:overwrites});
  }catch(e){ vending.seq-=1; await replyInteraction(d,{content:"注文チャンネルを作成できませんでした。運営にこの文を見せてください： "+e.message}); return; }
  const productName="SNS拡散："+s.name+" ×"+sel.qty.toLocaleString()+"件";
  vending.orders[orderId]={id:orderId,guildId:d.guild_id,channelId:ch.id,userId:uid,
    productIds:[],productName,permanentIds:[],permanentFee:0,quantities:[1],isTest:false,
    price:t.total,pendingAmount:t.total,pendingSince:Date.now(),paidAmount:0,everPaid:false,
    paymentType:sel.payType||"money",paypayLink,status:"waiting",createdAt:Date.now(),
    processedCheckoutIds:[sel.checkoutId],couponCode:null,couponDiscount:0,
    itemSnapshots:[{id:"smm-"+s.serviceId,name:productName,price:t.total,qty:1,deliveryText:"入金確認後に発注いたします。完了までしばらくお待ちください。状況はSNS拡散パネルの「状況確認」から注文番号"+orderId+"で確認できます。",roleId:null,roleIdsByGuild:{}}],
    smm:{serviceId:s.serviceId,name:s.name,category:s.category,guaranteed:s.guaranteed,qty:sel.qty,link:sel.link,costRate:s.costRate,dispatchedAt:null,smmOrderId:null,manual:false,dispatchError:null}};
  if(!saveVending()){ delete vending.orders[orderId]; await api("DELETE","/channels/"+ch.id).catch(()=>{}); await replyInteraction(d,{content:"保存に失敗しました。もう一度お試しください。"}); return; }
  smmSelections.delete(uid);
  const lines=["- **"+productName+"**："+t.total+"円","- 対象URL："+sel.link,"- 区分："+(s.guaranteed?"減少保証あり":"減少保証なし")];
  const content="<@"+uid+">"+(cfg.notifyUserId?" <@"+cfg.notifyUserId+">":"")+" ご注文ありがとうございます。\n\n"+lines.join("\n")
    +"\n\n⚠️ フォロワー等の購入は各SNSの規約に触れる場合があり、アカウントの凍結・制限のリスクは自己責任となります。"
    +"\n\n**合計**："+t.total+"円"+(sel.payType==="lite"?"（PayPayマネーライト＋20%）":"（PayPayマネー）")
    +"\n**注文番号**："+orderId+"\n**PayPayのIDまたは名前**："+paypayLink
    +"\n\n運営が入金を確認でき次第、発注いたします。少しお待ちください。";
  const buttons=orderTicketPanelComponents({id:orderId});
  try{ await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody(content,buttons,{users:[...new Set([uid,cfg.notifyUserId].filter(Boolean))],parse:[]})); }
  catch(e){ console.error("SNS拡散注文文投稿失敗",e.message); }
  const logLines=["- **"+productName+"**："+t.total+"円","- 区分："+(s.guaranteed?"減少保証あり":"減少保証なし")];
  await postVendingLogAll({embeds:[{title:"自販機ログ（SNS拡散・"+storeNameFor(d.guild_id)+"）",color:0x8F8CC3,fields:[
    {name:"注文番号",value:String(orderId),inline:true},{name:"購入者",value:"<@"+uid+">",inline:true},
    {name:"商品",value:logLines.join("\n").slice(0,1024)},{name:"合計",value:t.total+"円（"+(sel.payType==="lite"?"PayPayマネーライト":"PayPayマネー")+"）",inline:true}],timestamp:new Date().toISOString()}]},d.guild_id);
  await replyInteraction(d,{content:"注文を受け付けました → <#"+ch.id+"> でお待ちください。"});
}

// SNS拡散の発注失敗・手動発注は、客に見えるチケット内に運営向け文や対象URLを出さない（2027-01-02）。
// 客には待ち案内だけ出し、失敗詳細は制御チャンネル経由で本人へ通知し、再発注は /panel から行う。
function smmCustomerWaitingText(){
  return "ご入金ありがとうございます。発注手続きを進めておりますので、反映までしばらくお待ちください。\n運営が確認して手続きいたします。状況はSNS拡散パネルの「状況確認」からもご確認いただけます。";
}
function smmIsBalanceError(text){
  return /balance|insufficient|not enough|funds|残高/i.test(String(text||""));
}
function smmUndispatchedList(order){
  const list=order&&Array.isArray(order.smmOrders)&&order.smmOrders.length?order.smmOrders:(order&&order.smm?[order.smm]:[]);
  return list.filter(x=>x&&!x.dispatchedAt);
}
// /panel（本人だけ表示）に出すSNS拡散の運営ボタン。対象URLはボタンURLにもcustom_idにも入れない。
function smmPanelButtons(order){
  if(!order||!(order.status==="paid"||order.everPaid)) return [];
  const pending=smmUndispatchedList(order);
  if(!pending.length) return [];
  const buttons=[{type:2,style:1,label:"再発注する（運営のみ）",custom_id:"smm-redispatch:"+order.id}];
  if(pending.some(x=>x.manual))
    buttons.push({type:2,style:3,label:"手動発注済みにする（運営のみ）",custom_id:"smm-manual-done:"+order.id});
  return buttons;
}
// 本人への運営通知。対象URLは出さず、チケットへのリンクだけ付ける（対象URLはチケット内だけ）。
function smmOperatorNoticeText(order,s,kind){
  const balance=smmIsBalanceError(s&&s.dispatchError);
  const head=kind==="manual"
    ? "⚠️ SNS拡散の手動発注が必要です（注文"+order.id+"）"
    : "⚠️ SNS拡散の自動発注に失敗しました（注文"+order.id+"）";
  const lines=[head,
    "- 店："+(String(order.guildId)===MAIN_GUILD_ID?"本店":String(order.guildId)===SECOND_GUILD_ID_EARLY?"2号店":String(order.guildId)),
    "- 商品："+(s.name||"SNS拡散")+" ×"+Number(s.qty||0).toLocaleString()+"件",
    "- 商品ID："+(s.serviceId||"未対応付け")];
  if(kind==="manual") lines.push("- 理由："+(!s.serviceId?"業者商品と対応付けできなかったため":"APIキー未設定のため")+"自動発注していません。業者サイトで手動発注してください（対象URLはチケット内を確認してください）。");
  else lines.push("- エラー："+(s.dispatchError||"不明"));
  if(balance) lines.push("- ⚠️ 残高不足の可能性があります。業者残高をチャージしてから再発注してください。");
  lines.push("- チケット：https://discord.com/channels/"+order.guildId+"/"+order.channelId);
  lines.push("再発注・手動発注済みは、チケット内で /panel を開いて押してください。客には待ち案内だけ出しています。");
  return lines.join("\n");
}
async function smmNotifyOperator(order,s,kind){
  const owners=[...OWNER_USER_IDS];
  const content=owners.map(id=>"<@"+id+">").join(" ")+" "+smmOperatorNoticeText(order,s,kind);
  await api("POST","/channels/"+DEV_SUPPORT_STATUS.controlChannelId+"/messages",
    {content,allowed_mentions:{users:owners,parse:[]}}).catch(e=>console.error("SNS拡散の運営通知に失敗:",e.message));
}
async function smmPostCustomerWaiting(order){
  await api("POST","/channels/"+order.channelId+"/messages",ticketPanelBody(smmCustomerWaitingText())).catch(()=>{});
}
// 入金確認後に呼ぶ。発注済みなら何もしない（二重発注防止）。
async function smmDispatch(order){
  const list=order&&Array.isArray(order.smmOrders)&&order.smmOrders.length?order.smmOrders:(order&&order.smm?[order.smm]:[]);
  if(!list.length) return null;
  let result=null;
  for(const s of list){
    const r=await smmDispatchOne(order,s);
    if(r==="error") result="error";
    else if(r==="manual"&&result!=="error") result="manual";
    else if(r==="dispatched"&&!result) result="dispatched";
  }
  if(order.smmOrders&&order.smmOrders.length) order.smm=order.smmOrders[0];
  return result;
}
async function smmDispatchOne(order,s){
  if(!order||!s||s.dispatchedAt||s.dispatching) return null;
  if(!smmApiKey()||!s.serviceId){
    s.manual=true; s.dispatchError=null; saveVending();
    await smmPostCustomerWaiting(order);
    await smmNotifyOperator(order,s,"manual");
    return "manual";
  }
  s.dispatching=true; saveVending();
  try{
    // 残高不足が分かる場合は、発注を試す前に本人へ分かる形で止める（販売自体は止めない）。
    try{
      const bal=await smmApi({action:"balance"});
      const balance=Number(bal&&bal.balance);
      const costEstimate=(Number(s.costRate)||0)*(Number(s.qty)||0)/1000;
      if(Number.isFinite(balance)&&costEstimate>0&&balance<costEstimate)
        throw new Error("残高不足（業者残高 "+balance+" が仕入れ目安 "+Math.ceil(costEstimate)+"円に足りません）");
    }catch(e){
      if(smmIsBalanceError(e.message)) throw e;
      // 残高確認自体の失敗では止めず、通常の発注を試す。
    }
    const res=await smmApi({action:"add",service:s.serviceId,link:s.link,quantity:String(s.qty)});
    if(!res||res.order==null) throw new Error("業者から注文番号が返らなかった");
    s.smmOrderId=String(res.order); s.dispatchedAt=Date.now(); s.manual=false; s.dispatchError=null; s.dispatching=false;
    saveVending();
    await api("POST","/channels/"+order.channelId+"/messages",ticketPanelBody("発注が完了しました。反映までしばらくお待ちください。状況はSNS拡散パネルの「状況確認」から注文番号"+order.id+"で確認できます。")).catch(()=>{});
    return "dispatched";
  }catch(e){
    // 業者エラーが対象URLをそのまま返しても、保存・表示に残さない
    s.dispatching=false; s.dispatchError=sanitizeVendingLogText(String(e.message||e).split(s.link||"\0").join("[対象URL]")).slice(0,300); saveVending();
    await smmPostCustomerWaiting(order);
    await smmNotifyOperator(order,s,"error");
    return "error";
  }
}
async function handleSmmManualDone(d){
  if(!isAdmin(d)){ await replyInteraction(d,{content:"運営だけができるよ。"}); return; }
  const orderId=String(d.data.custom_id||"").split(":")[1];
  const o=vending.orders[orderId];
  if(!o||!o.smm){ await replyInteraction(d,{content:"その注文は見つからなかったよ。"}); return; }
  const smmList=Array.isArray(o.smmOrders)&&o.smmOrders.length?o.smmOrders:[o.smm];
  if(smmList.every(x=>x.dispatchedAt)){ await replyInteraction(d,{content:"もう発注済みだよ。"}); return; }
  for(const x of smmList){ if(!x.dispatchedAt){x.dispatchedAt=Date.now(); x.manual=true;} }
  o.smm=smmList[0]; saveVending();
  await api("POST","/channels/"+o.channelId+"/messages",ticketPanelBody("発注が完了しました。反映までしばらくお待ちください。")).catch(()=>{});
  await replyInteraction(d,{content:"手動発注済みにしたよ（注文"+orderId+"）。"});
}
async function handleSmmRedispatch(d){
  if(!isAdmin(d)){ await replyInteraction(d,{content:"運営だけができるよ。"}); return; }
  const orderId=String(d.data.custom_id||"").split(":")[1];
  const o=vending.orders[orderId];
  if(!o||!o.smm){ await replyInteraction(d,{content:"その注文は見つからなかったよ。"}); return; }
  const smmList2=Array.isArray(o.smmOrders)&&o.smmOrders.length?o.smmOrders:[o.smm];
  if(smmList2.every(x=>x.dispatchedAt)){ await replyInteraction(d,{content:"もう発注済みだよ（二重発注防止）。"}); return; }
  if(o.status!=="paid"&&!o.everPaid){ await replyInteraction(d,{content:"入金確認済みの注文だけ発注できるよ。"}); return; }
  await deferInteraction(d);
  for(const x of smmList2) x.dispatching=false; // 運営が再発注を押した時だけ、発注中フラグの残りを外す
  const r=await smmDispatch(o);
  await editDeferred(d,r==="dispatched"?"再発注できたよ（注文"+orderId+"）。":r==="manual"?"APIキー未設定のため手動発注の案内を運営通知に出したよ。":"再発注に失敗したよ。運営通知を見てね。客には待ち案内だけ出してるよ。");
}
function smmFindOwnOrder(d,orderId){
  const o=vending.orders[String(orderId||"").trim()];
  if(!o||!o.smm) return null;
  const uid=d.member&&d.member.user?d.member.user.id:null;
  if(o.userId!==uid&&!isAdmin(d)) return null;
  return o;
}
async function handleSmmStatusOpen(d){
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"smm-status-modal",title:"状況確認",components:[
    modalField("order_id","注文番号","例: 123",20)]}});
}
async function handleSmmStatusModal(d){
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const o=smmFindOwnOrder(d,f.order_id);
  if(!o){ await replyInteraction(d,{content:"その注文番号のSNS拡散注文が見つかりませんでした（購入者本人か運営だけ確認できます）。"}); return; }
  const s=o.smm;
  if(!s.dispatchedAt){ await replyInteraction(d,{content:"注文"+o.id+"："+(o.status==="paid"||o.everPaid?"入金確認済み・発注手続き中です。":"入金確認待ちです。")}); return; }
  if(!s.smmOrderId||!smmApiKey()){ await replyInteraction(d,{content:"注文"+o.id+"：発注済みです。反映までしばらくお待ちください。"}); return; }
  await deferInteraction(d);
  try{
    const res=await smmApi({action:"status",order:s.smmOrderId});
    const statusMap={Pending:"待機中",Processing:"処理中","In progress":"進行中",Completed:"完了",Partial:"一部完了",Canceled:"キャンセル",Cancelled:"キャンセル"};
    await editDeferred(d,"注文"+o.id+"の状況："+(statusMap[res.status]||res.status||"不明")
      +(res.start_count!=null?"\n開始時の数："+res.start_count:"")
      +(res.remains!=null?"\n残り："+res.remains:""));
  }catch(e){ await editDeferred(d,"状況を取得できませんでした："+e.message); }
}
async function handleSmmRefillOpen(d){
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"smm-refill-modal",title:"減少補充の申請",components:[
    modalField("order_id","注文番号（減少保証ありの商品のみ）","例: 123",20)]}});
}
async function handleSmmRefillModal(d){
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const o=smmFindOwnOrder(d,f.order_id);
  if(!o){ await replyInteraction(d,{content:"その注文番号のSNS拡散注文が見つかりませんでした（購入者本人か運営だけ申請できます）。"}); return; }
  if(!o.smm.guaranteed){ await replyInteraction(d,{content:"この商品は減少保証なしのため、補充申請はできません。"}); return; }
  if(!o.smm.dispatchedAt){ await replyInteraction(d,{content:"まだ発注が完了していないため、補充申請はできません。"}); return; }
  if(!o.smm.smmOrderId||!smmApiKey()){ await replyInteraction(d,{content:"自動補充が使えない注文です。運営へチケットでご連絡ください。"}); return; }
  await deferInteraction(d);
  try{
    const res=await smmApi({action:"refill",order:o.smm.smmOrderId});
    await editDeferred(d,"減少補充の申請を受け付けました。反映までしばらくお待ちください。");
  }catch(e){ await editDeferred(d,"補充申請に失敗しました："+e.message); }
}

// ---- 自販機（半自動）----
// 購入ボタン -> 注文チャンネル自動作成 -> 支払い案内 -> 管理者が「入金確認」
// -> 商品文面の自動送信 + ロール付与 + 在庫減算 + 売上ログ。
// PayPay個人アカウントの入金自動検知は規約違反・凍結リスクのため行わない。
const VENDING_FILE = path.join(DATA_DIR, "vending.json");
let vending = { config: null, guilds: {}, products: {}, orders: {}, seq: 0 };
let vendingNormalized = false; // 正規化済みなら全注文走査を繰り返さない（import/load時は下で戻す）
// config は共有設定（永久更新対象外など）＋既存鯖の旧形式ミラー。
// guilds[guildId] が鯖ごとの設定（チケット/ログ/購入者専用/パネル/notify）。
const SECOND_GUILD_ID = "1582929983246967015";
const ORDER_RESERVATION_MS = 24 * 60 * 60 * 1000; // 未入金注文は24時間でキャンセル（入金済み・追加注文の未確定分は既存処理で戻す）
function isPlainObject(x){return !!x && typeof x==="object" && !Array.isArray(x);}
function validateVendingData(v){
  if(!isPlainObject(v)) return "全体がオブジェクトじゃない";
  if(v.config!=null && !isPlainObject(v.config)) return "configが不正";
  if(v.guilds!=null && !isPlainObject(v.guilds)) return "guildsが不正";
  if(!isPlainObject(v.products)) return "productsが不正";
  if(v.orders!=null && !isPlainObject(v.orders)) return "ordersが不正";
  if(v.seq!=null && (!Number.isFinite(Number(v.seq)) || Number(v.seq)<0)) return "seqが不正";
  if(Object.keys(v.products).length>500) return "商品が多すぎる";
  for(const [id,p] of Object.entries(v.products)){
    if(!isPlainObject(p) || typeof p.name!=="string" || !p.name || p.name.length>100 || !Number.isInteger(Number(p.price)) || Number(p.price)<0 || Number(p.price)>1000000 || !Number.isInteger(Number(p.stock)) || Number(p.stock)<-1 || Number(p.stock)>100000) return "商品 "+id+" が不正";
    if(p.deliveryText!=null && (typeof p.deliveryText!=="string" || p.deliveryText.length>20000)) return "商品 "+id+" のお渡し文が不正";
    if(p.category!=null && (typeof p.category!=="string" || p.category.length>50)) return "商品 "+id+" のカテゴリが不正";
    if(p.id!=null && String(p.id)!==String(id)) return "商品 "+id+" のIDがキーと不一致";
  }
  for(const [id,o] of Object.entries(v.orders||{})){
    if(!isPlainObject(o) || !o.userId || !["waiting","confirming","paid","cancelled"].includes(o.status)) return "注文 "+id+" が不正";
    if(o.price!=null && (!Number.isFinite(Number(o.price))||Number(o.price)<0)) return "注文 "+id+" の金額が不正";
    if(o.itemSnapshots!=null && !Array.isArray(o.itemSnapshots)) return "注文 "+id+" の明細が不正";
    if(o.productIds!=null && !Array.isArray(o.productIds)) return "注文 "+id+" の商品一覧が不正";
    if(o.permanentIds!=null && !Array.isArray(o.permanentIds)) return "注文 "+id+" の永久更新一覧が不正";
    if(o.price!=null && typeof o.price!=="number") return "注文 "+id+" の金額型が不正";
  }
  for(const [gid,c] of Object.entries(v.guilds||{})) if(!isPlainObject(c)) return "guild設定 "+gid+" が不正";
  if(v.config){
    for(const k of ["syncGuildIds","permanentExcludedIds"]) if(v.config[k]!=null&&!Array.isArray(v.config[k])) return "config."+k+" が不正";
    if(v.config.jissekiLast!=null&&!isPlainObject(v.config.jissekiLast)) return "config.jissekiLast が不正";
    if(v.config.jissekiCount!=null&&(!isPlainObject(v.config.jissekiCount)||!Number.isFinite(Number(v.config.jissekiCount.count))||Number(v.config.jissekiCount.count)<0)) return "config.jissekiCount が不正";
    if(v.config.guideProgress!=null&&!isPlainObject(v.config.guideProgress)) return "config.guideProgress が不正";
    if(v.config.panelBodyHashes!=null&&!isPlainObject(v.config.panelBodyHashes)) return "config.panelBodyHashes が不正";
    for(const k of ["panelTextOverrides","deadPanelChannels","adminPanels"]) if(v.config[k]!=null&&!isPlainObject(v.config[k])) return "config."+k+" が不正";
  }
  return null;
}
function normalizeVending() {
  if (vendingNormalized) { mirrorMainGuildConfig(); return; }
  if (!isPlainObject(vending.guilds)) vending.guilds = {};
  if (!isPlainObject(vending.products)) vending.products = {};
  if (!isPlainObject(vending.orders)) vending.orders = {};
  if (!isPlainObject(vending.config)) vending.config = {};
  if (isPlainObject(vending.config.coupons)) backfillCouponExpiries(vending.config.coupons);
  if (!Array.isArray(vending.config.syncGuildIds) || !vending.config.syncGuildIds.length)
    vending.config.syncGuildIds = [MAIN_GUILD_ID, SECOND_GUILD_ID];
  vending.config.syncGuildIds = [...new Set(vending.config.syncGuildIds.map(String))];
  // 購入金額ランキングは廃止済み。旧データが残っていても次回保存で消えるよう取り除く。
  for (const k of ["rankingResetAt","rankingExcludedUsers","rankingEvents","rankingEventsStartedAt","rankingChannelId","rankingMessageId"]) delete vending.config[k];
  for (const cfg of Object.values(vending.guilds)) { if (cfg && typeof cfg === "object") { delete cfg.rankingChannelId; delete cfg.rankingMessageId; } }
  const legacy = vending.config || null;
  if (legacy && (legacy.categoryId || legacy.logChannelId || legacy.guildId)) {
    const gid = String(legacy.guildId || MAIN_GUILD_ID);
    const prev = vending.guilds[gid] || {};
    const isMain = gid === MAIN_GUILD_ID;
    vending.guilds[gid] = {
      ...prev,
      categoryId: prev.categoryId || legacy.categoryId || (isMain ? MAIN_GUILD_DEFAULTS.categoryId : null),
      logChannelId: prev.logChannelId || legacy.logChannelId || (isMain ? MAIN_GUILD_DEFAULTS.logChannelId : null),
      buyerCategoryId: prev.buyerCategoryId || legacy.buyerCategoryId || (isMain ? MAIN_GUILD_DEFAULTS.buyerCategoryId : null),
      productCategoryId: prev.productCategoryId || legacy.productCategoryId || (isMain ? MAIN_GUILD_DEFAULTS.productCategoryId : null),
      panelChannelId: prev.panelChannelId || legacy.panelChannelId || null,
      panelMessageId: prev.panelMessageId || legacy.panelMessageId || null,
      panelMessageIds: prev.panelMessageIds || legacy.panelMessageIds || (prev.panelMessageId||legacy.panelMessageId ? [prev.panelMessageId||legacy.panelMessageId] : []),
      notifyUserId: prev.notifyUserId || legacy.notifyUserId || null,
      paymentText: prev.paymentText || legacy.paymentText || "",
      storeName: prev.storeName || legacy.storeName || (isMain ? "本店" : gid===SECOND_GUILD_ID ? "2号店" : "店舗"),
    };
  }
  for (const [gid,cfg] of Object.entries(vending.guilds)) {
    if (!cfg.storeName) cfg.storeName = gid===MAIN_GUILD_ID ? "本店" : gid===SECOND_GUILD_ID ? "2号店" : "店舗";
    if (!Array.isArray(cfg.panelMessageIds)) cfg.panelMessageIds = cfg.panelMessageId ? [cfg.panelMessageId] : [];
  }
  let maxSeq = Math.floor(Number(vending.seq)||0);
  for (const [id,o] of Object.entries(vending.orders)) {
    if (!o.guildId) o.guildId = MAIN_GUILD_ID;
    if (!o.id) o.id = id;
    maxSeq = Math.max(maxSeq, Math.floor(Number(id)||0));
    if (o.status === "paid") { o.everPaid = true; if (o.paidAmount==null) o.paidAmount = o.price||0; if (o.pendingAmount==null) o.pendingAmount = 0; }
    else if (o.status === "waiting" || o.status === "confirming") {
      if (o.everPaid && o.paidAmount==null) o.paidAmount = 0;
      if (o.pendingAmount==null) o.pendingAmount = Math.max(0,(o.price||0)-(o.paidAmount||0));
      if (!o.pendingSince) o.pendingSince = o.createdAt || Date.now();
    }
    if (!Array.isArray(o.itemSnapshots)) o.itemSnapshots = [];
    if (!Array.isArray(o.permanentIds)) o.permanentIds = [];
  }
  vending.seq = maxSeq;
  mirrorMainGuildConfig();
  vendingNormalized = true;
}
function mirrorMainGuildConfig() {
  const main = vending.guilds && vending.guilds[MAIN_GUILD_ID];
  if (!main) return;
  if (!vending.config) vending.config = {};
  const shared = {};
  for (const k of ["syncGuildIds","permanentExcludedIds","jissekiLast","jissekiCount","jissekiCountByGuild","jissekiDuplicateBaseline","guideProgress","supportStatus","coupons","couponPanels","smm","verifyTicketPanels","jissekiPanels","supportTickets","ticketReplyRequests","inviteTracker","modLogChannels","panelBodyHashes","serverStats","panelTextOverrides","deadPanelChannels","adminPanels","aiQuestionCounts"]) if (vending.config[k]!==undefined) shared[k]=vending.config[k];
  Object.assign(vending.config, shared, { guildId: MAIN_GUILD_ID }, main, shared);
}
function guildVendingConfig(guildId) {
  if (!guildId) return null;
  normalizeVending();
  return vending.guilds[String(guildId)] || null;
}
function syncGuildIds(){ normalizeVending(); return vending.config.syncGuildIds.map(String).filter(id=>isShopGuild(id)&&vending.guilds[id]); } // 保存済みの他guild設定は消さず、自動更新・実績・通知の対象から外す
// 実績数チャンネル（各店のlogChannelId）の名前を両店で同期する。
// どちらかで「実績数-数字」に変えたら、もう片方も同じ名前にする。
// 数えた実績数を保存する（公式サイト表示用）。変わった時だけ保存する。
function recordJissekiCount(count,lastMessageId){
  const n=Math.floor(Number(count));
  if(!Number.isFinite(n)||n<0) return;
  normalizeVending();
  const cur=vending.config.jissekiCount;
  const lastId=lastMessageId?String(lastMessageId):(cur&&cur.lastMessageId)||null;
  if(cur&&Number(cur.count)===n&&String(cur.lastMessageId||"")===String(lastId||"")) return;
  vending.config.jissekiCount={count:n,updatedAt:new Date().toISOString(),lastMessageId:lastId};
  mirrorMainGuildConfig();
  saveVending();
}
const jissekiChannelNameCache=new Map(); // channelId -> 最後に確認した名前
async function syncJissekiChannelName(d){
  try{
    if(!d||!d.guild_id||!/^実績数-\d+$/.test(bareChannelName(d.name))) return;
    const src=guildVendingConfig(d.guild_id);
    if(!src||String(src.logChannelId||"")!==String(d.id)) return;
    recordJissekiCount(Number(bareChannelName(d.name).replace("実績数-","")));
    for(const gid of syncGuildIds()){
      if(String(gid)===String(d.guild_id)) continue;
      const cfg=vending.guilds[gid]; const cid=cfg&&cfg.logChannelId;
      if(!cid) continue;
      const ch=await api("GET","/channels/"+cid).catch(()=>null);
      if(ch&&ch.name!==d.name) await api("PATCH","/channels/"+cid,{name:d.name}).catch(e=>console.error("実績数チャンネル名の同期に失敗:",e.message));
    }
  }catch(e){ console.error("実績数チャンネル名の同期に失敗:",e.message); }
}
// healthで実績数の内訳（合計・店別件数・重なり分baseline）を読める形にする。
function jissekiHealthInfo(){
  try{
    normalizeVending();
    const cfg=vending.config||{};
    const byGuild={};
    for(const [gid,r] of Object.entries(cfg.jissekiCountByGuild||{}))
      if(r&&Number.isFinite(Number(r.count))) byGuild[gid]=Number(r.count);
    return {count:cfg.jissekiCount&&Number.isFinite(Number(cfg.jissekiCount.count))?Number(cfg.jissekiCount.count):null,
      byGuild,duplicateBaseline:Number.isFinite(Number(cfg.jissekiDuplicateBaseline))&&cfg.jissekiDuplicateBaseline!=null?Number(cfg.jissekiDuplicateBaseline):null,
      updatedAt:(cfg.jissekiCount&&cfg.jissekiCount.updatedAt)||null};
  }catch(e){ return null; }
}
// 両店へ同じ実績ログを出していた頃の重なりを、投稿内容の署名で数える。
// 注文番号などを含むため、同じ投稿のコピーだけが重なりになる。
// 同じチャンネル内の繰り返し投稿はそれぞれ数える（多重集合の積集合）。
function jissekiMessageSignature(m){
  const embeds=(m&&Array.isArray(m.embeds)?m.embeds:[]).map(e=>({
    title:e.title||"",description:e.description||"",
    fields:(Array.isArray(e.fields)?e.fields:[]).map(f=>[String(f.name||""),String(f.value||"")]),
    footer:(e.footer&&e.footer.text)||"",thumbnail:(e.thumbnail&&e.thumbnail.url)||""}));
  const componentText=[];
  const walk=(c)=>{ if(!c||typeof c!=="object") return;
    if(typeof c.content==="string") componentText.push(c.content);
    if(c.type===2) componentText.push("btn:"+(c.label||"")+":"+(c.custom_id||"")); // リンク先URLは店ごとに違うため署名に入れない（両店へ出した同じ実績を重なりとして1件で数える）
    for(const k of ["components","accessory"]) { const v=c[k];
      if(Array.isArray(v)) v.forEach(walk); else if(v) walk(v); } };
  (m&&Array.isArray(m.components)?m.components:[]).forEach(walk);
  const attachments=(m&&Array.isArray(m.attachments)?m.attachments:[]).map(a=>[String(a.filename||""),Number(a.size)||0]);
  return require("crypto").createHash("sha256").update(JSON.stringify(
    [String((m&&m.author&&m.author.id)||""),String((m&&m.content)||""),embeds,componentText,attachments])).digest("hex");
}
function jissekiOverlapFromSignatures(sigLists){
  const lists=(sigLists||[]).filter(Array.isArray);
  if(lists.length<2) return 0;
  let rest=null;
  for(const list of lists){
    const counts=new Map();
    for(const sig of list) counts.set(sig,(counts.get(sig)||0)+1);
    if(rest===null){ rest=counts; continue; }
    for(const [sig,n] of rest) rest.set(sig,Math.min(n,counts.get(sig)||0));
  }
  let total=0; for(const n of rest.values()) total+=n;
  return total;
}
async function fetchJissekiChannel(cid){
  let count=0,lastId=null,before=null; const signatures=[];
  while(true){
    const msgs=await api("GET","/channels/"+cid+"/messages?limit=100"+(before?"&before="+before:""));
    if(!Array.isArray(msgs)||!msgs.length) break;
    if(!lastId) lastId=String(msgs[0].id);
    count+=msgs.length; before=msgs[msgs.length-1].id;
    for(const m of msgs) signatures.push(jissekiMessageSignature(m));
    if(msgs.length<100) break;
  }
  return {count,lastMessageId:lastId,signatures};
}
// 両店の実績チャンネルを全件数え直し、重なり分を引いた合計を
// チャンネル名・公開API（jissekiCount）へ反映する。baselineは実測の重なりで更新する。
async function recountJisseki(){
  normalizeVending();
  if(!isPlainObject(vending.config.jissekiCountByGuild)) vending.config.jissekiCountByGuild={};
  const counts={},sigLists=[];
  for(const gid of syncGuildIds()){
    const cid=vending.guilds[gid]&&vending.guilds[gid].logChannelId;
    if(!cid||isDeadPanelChannel(cid)) continue;
    const r=await fetchJissekiChannel(cid);
    vending.config.jissekiCountByGuild[gid]={count:r.count,lastMessageId:r.lastMessageId};
    counts[gid]=r.count; sigLists.push(r.signatures);
  }
  if(!Object.keys(counts).length) return null;
  const baseline=jissekiOverlapFromSignatures(sigLists);
  vending.config.jissekiDuplicateBaseline=baseline;
  const count=jissekiTotalFromCounts(counts,baseline);
  recordJissekiCount(count);
  saveVending();
  const name="〔🏆〕┊実績数-"+count;
  await mapWithConcurrency(syncGuildIds(),3,async(gid)=>{
    const c=vending.guilds[gid]&&vending.guilds[gid].logChannelId;
    if(!c||jissekiChannelNameCache.get(String(c))===name) return;
    const ch=await api("GET","/channels/"+c).catch(()=>null);
    if(!ch) return;
    jissekiChannelNameCache.set(String(c),ch.name);
    if(ch.name!==name){ await api("PATCH","/channels/"+c,{name}).catch(e=>console.error("実績数更新に失敗:",e.message));
      jissekiChannelNameCache.set(String(c),name); }
  });
  return count;
}
// 実績は買われた鯖だけへ出すため、実績数は両店のチャンネルを数えて合計する。
// 両店へ出していた頃の分は両チャンネルに重なっているので、その重なり分
// （移行前の実績数）を引いて二重に数えない。
function jissekiTotalFromCounts(counts,duplicateBaseline){
  const vals=Object.values(counts||{}).map(Number).filter(Number.isFinite);
  if(!vals.length) return 0;
  const base=Number.isFinite(Number(duplicateBaseline))?Number(duplicateBaseline):Math.min(...vals);
  return Math.max(0,vals.reduce((a,b)=>a+b,0)-base);
}
function jissekiDuplicateBaseline(counts){
  normalizeVending();
  const cur=vending.config.jissekiDuplicateBaseline;
  const vals0=Object.values(counts||{}).map(Number).filter(Number.isFinite);
  if(Number.isFinite(Number(cur))&&cur!=null)
    return vals0.length?Math.min(Number(cur),Math.min(...vals0)):Number(cur);
  const prev=vending.config.jissekiCount&&Number(vending.config.jissekiCount.count);
  const vals=Object.values(counts||{}).map(Number).filter(Number.isFinite);
  const baseline=Number.isFinite(prev)?prev:(vals.length?Math.min(...vals):0);
  vending.config.jissekiDuplicateBaseline=baseline;
  return baseline;
}
async function countJissekiChannel(cid,cur,full){
  let count=null,lastId=null;
  if(!full&&cur&&Number.isFinite(Number(cur.count))&&cur.lastMessageId){
    // 差分だけ数える（実績投稿のたびに全件ページングしない）。削除時はfullで数え直す。
    let after=String(cur.lastMessageId),added=0; lastId=after;
    while(true){
      const msgs=await api("GET","/channels/"+cid+"/messages?limit=100&after="+after);
      if(!Array.isArray(msgs)||!msgs.length) break;
      added+=msgs.length;
      const maxId=msgs.map(m=>String(m.id)).sort((a,b)=>BigInt(a)<BigInt(b)?-1:1).pop();
      if(BigInt(maxId)<=BigInt(lastId)) break;
      lastId=maxId;
      if(msgs.length<100) break;
      after=maxId;
    }
    count=Number(cur.count)+added;
  }else{
    count=0; let before=null;
    while(true){
      const msgs=await api("GET","/channels/"+cid+"/messages?limit=100"+(before?"&before="+before:""));
      if(!Array.isArray(msgs)||!msgs.length) break;
      if(!lastId) lastId=String(msgs[0].id);
      count+=msgs.length; before=msgs[msgs.length-1].id;
      if(msgs.length<100) break;
    }
  }
  return {count,lastMessageId:lastId};
}
let jissekiCountTimer=null,jissekiForceFull=false;
function scheduleJissekiCount(forceFull){
  if(forceFull) jissekiForceFull=true;
  if(jissekiCountTimer) return;
  jissekiCountTimer=setTimeout(async()=>{
    jissekiCountTimer=null;
    const full=jissekiForceFull; jissekiForceFull=false;
    try{
      // 全件数え直して重なりを実測する（差分だけだとbaselineのずれが残るため）
      await recountJisseki();
    }catch(e){ if(!isApiNotFound(e)) console.error("実績数更新に失敗:",e.message); }
  },30000);
  if(jissekiCountTimer.unref) jissekiCountTimer.unref();
}
function storeNameFor(guildId){ const c=vending.guilds[String(guildId)]; return (c&&c.storeName)||(String(guildId)===MAIN_GUILD_ID?"本店":String(guildId)===SECOND_GUILD_ID?"2号店":"店舗"); }
function saveVending() {
  try {
    normalizeVending();
    const tmp = VENDING_FILE + ".tmp-" + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(vending));
    const fd = fs.openSync(tmp, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    // 世代バックアップ（直前を .bak、さらに .bak2/.bak3）
    try {
      // コピーの代わりに rename / hardlink で世代を回す（内容は同じ、I/Oだけ削減）
      if (fs.existsSync(VENDING_FILE+".bak2")) fs.renameSync(VENDING_FILE+".bak2", VENDING_FILE+".bak3");
      if (fs.existsSync(VENDING_FILE+".bak")) fs.renameSync(VENDING_FILE+".bak", VENDING_FILE+".bak2");
      if (fs.existsSync(VENDING_FILE)) {
        try { fs.linkSync(VENDING_FILE, VENDING_FILE+".bak"); }
        catch(e){ fs.copyFileSync(VENDING_FILE, VENDING_FILE+".bak"); }
      }
    } catch(e){ console.error("vendingバックアップ失敗:",e.message); }
    fs.renameSync(tmp, VENDING_FILE);
    return true;
  } catch (e) { console.error("vending.json の保存に失敗:", e.message); return false; }
}
function loadVending() {
  if (!fs.existsSync(VENDING_FILE)) {
    for (const suffix of [".bak",".bak2",".bak3"]) {
      try {
        const b = JSON.parse(fs.readFileSync(VENDING_FILE+suffix,"utf8"));
        if (!validateVendingData(b)) {
          console.error("vending.jsonが無いため "+suffix+" から復旧するよ。");
          vending = Object.assign({config:{},guilds:{},products:{},orders:{},seq:0}, b); vendingNormalized=false;
          normalizeVending(); saveVending(); return;
        }
      } catch(e){}
    }
    normalizeVending(); return;
  }
  let raw;
  try{ raw = fs.readFileSync(VENDING_FILE, "utf8"); }
  catch(e){ raw=""; }
  let v=null, err=null;
  try { v = JSON.parse(raw); err = validateVendingData(v); } catch(e){ err=e.message; }
  if (err) {
    for (const suffix of [".bak",".bak2",".bak3"]) {
      try {
        const b = JSON.parse(fs.readFileSync(VENDING_FILE+suffix,"utf8"));
        if (!validateVendingData(b)) {
          console.error("vending.json破損（"+err+"）。"+suffix+" から復旧するよ。");
          vending = Object.assign({config:{},guilds:{},products:{},orders:{},seq:0}, b); vendingNormalized = false;
          try{fs.renameSync(VENDING_FILE,VENDING_FILE+".corrupt-"+Date.now());}catch(e){}
          normalizeVending(); saveVending(); return;
        }
      } catch(e){}
    }
    throw new Error("vending.jsonが破損していてバックアップからも復旧できない: "+err);
  }
  vending = Object.assign({config:{},guilds:{},products:{},orders:{},seq:0}, v); vendingNormalized = false;
  const needsCouponExpirySave=isPlainObject(vending.config)&&isPlainObject(vending.config.coupons)&&Object.values(vending.config.coupons).some(c=>c&&typeof c==="object"&&!(Number.isFinite(Number(c.expiresAt))&&Number(c.expiresAt)>0));
  const hasLegacyRanking=(isPlainObject(vending.config)&&["rankingResetAt","rankingExcludedUsers","rankingEvents","rankingEventsStartedAt","rankingChannelId","rankingMessageId"].some(k=>k in vending.config))
    ||Object.values(vending.guilds||{}).some(c=>c&&typeof c==="object"&&("rankingChannelId" in c||"rankingMessageId" in c));
  normalizeVending();
  if(needsCouponExpirySave||hasLegacyRanking) saveVending();
}
function vendingOpts(d) {
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  return opts;
}
function isAdmin(d) {
  // 入金確認・運営操作は本人だけ。Administrator権限だけでは通さない。
  return isOwnerUserId(interactionUserId(d));
}
const pendingPurges=new Map();
async function handlePurgeConfirm(d){
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const key=String(d.data.custom_id||"").split(":")[1];
  const pending=pendingPurges.get(key); pendingPurges.delete(key);
  if(String(d.data.custom_id||"").startsWith("purge-cancel:")){ await replyInteraction(d,{content:"キャンセルしたよ。"}); return; }
  const uid=d.member&&d.member.user?d.member.user.id:null;
  if(!pending||pending.expires<Date.now()||pending.userId!==uid||String(pending.guildId)!==String(d.guild_id)){
    await replyInteraction(d,{content:"期限切れだよ。もう一度 /purge-word を実行してね。"}); return;
  }
  await handlePurgeWord(d, pending.word);
}
async function handlePurgeWord(d, confirmedWord) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const opts = vendingOpts(d);
  const word = String(confirmedWord || opts.word || "").trim();
  if (word.length<2) { await replyInteraction(d, { content: "ワードは2文字以上で入れてね（誤削除防止）。" }); return; }
  const dryRun = !confirmedWord;
  await deferInteraction(d);
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  let targets = channels.filter((c) => [0, 5, 15].includes(c.type) && !isProtectedChannel(c, d.guild_id));
  try {
    const active = await api("GET", "/guilds/" + d.guild_id + "/threads/active");
    const byIdP=new Map(channels.map(c=>[c.id,c]));
    targets = targets.concat((active.threads || []).filter(t=>!isProtectedChannel(t,d.guild_id)&&!isProtectedChannel(byIdP.get(t.parent_id),d.guild_id)));
  } catch (e) {}
  let scanned = 0, found = 0, deleted = 0, failed = 0;
  const perChannel = [];
  for (const ch of targets) {
    let before = null, hits = [];
    while (true) {
      let msgs;
      try {
        msgs = await api("GET", "/channels/" + ch.id + "/messages?limit=100" + (before ? "&before=" + before : ""));
      } catch (e) { failed++; break; }
      if (!msgs.length) break;
      scanned += msgs.length;
      for (const m of msgs) {
        const text = (m.content || "") + " " + JSON.stringify(m.embeds || []);
        if (text.includes(word)) hits.push(m);
      }
      before = msgs[msgs.length - 1].id;
      if (msgs.length < 100) break;
      await sleep(300);
    }
    if (!hits.length) continue;
    found += hits.length;
    perChannel.push("#" + ch.name + ": " + hits.length + "件");
    if (dryRun) continue;
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const recent = hits.filter((m) => new Date(m.timestamp).getTime() > cutoff);
    const old = hits.filter((m) => new Date(m.timestamp).getTime() <= cutoff);
    for (let i = 0; i < recent.length; i += 100) {
      const batch = recent.slice(i, i + 100);
      try {
        if (batch.length === 1) await api("DELETE", "/channels/" + ch.id + "/messages/" + batch[0].id);
        else await api("POST", "/channels/" + ch.id + "/messages/bulk-delete", { messages: batch.map((m) => m.id) });
        deleted += batch.length;
      } catch (e) { failed += batch.length; }
      await sleep(500);
    }
    for (const m of old) {
      try { await api("DELETE", "/channels/" + ch.id + "/messages/" + m.id); deleted++; }
      catch (e) { failed++; }
      await sleep(350);
    }
    try { await editDeferred(d, "「" + word + "」削除中… " + deleted + "件消したよ。"); } catch (e) {}
  }
  const detail = perChannel.slice(0, 20).join("\n") + (perChannel.length > 20 ? "\n…ほか" + (perChannel.length - 20) + "チャンネル" : "");
  if(dryRun){
    if(!found){ await editDeferred(d,"「"+word+"」を含むメッセージは0件だったよ（"+scanned+"件確認、保護チャンネルは対象外）。"); return; }
    const key=Math.random().toString(36).slice(2,10);
    pendingPurges.set(key,{word,guildId:d.guild_id,userId:d.member&&d.member.user?d.member.user.id:null,expires:Date.now()+5*60*1000});
    await api("PATCH","/webhooks/"+d.application_id+"/"+d.token+"/messages/@original",{
      content:"「"+word+"」を含むメッセージは"+found+"件あったよ（"+scanned+"件確認、保護チャンネルは対象外）。\n"+detail+"\n\n本当に全部消す？ 戻せないよ。",
      components:[{type:1,components:[
        {type:2,style:4,label:"全部消す",custom_id:"purge-confirm:"+key},
        {type:2,style:2,label:"やめる",custom_id:"purge-cancel:"+key}]}]});
    return;
  }
  await editDeferred(d, "「" + word + "」を含むメッセージを" + deleted + "件消したよ（" + found + "件中、失敗" + failed + "件、" + scanned + "件確認）。\n" + detail);
}
async function vendingAdminOnly(d) {
  if (isAdmin(d)) return true;
  await replyInteraction(d, { content: "自販機の設定は運営だけができるよ。" });
  return false;
}
// 入金待ち注文の分も予約済みとして数える（追加注文の未確定分も含む）
function orderPendingItems(o){
  const snaps=o.itemSnapshots||[];
  if(snaps.length) return snaps.slice(o.stockCountedCount||0);
  const ids=o.productIds||[o.productId];
  return ids.map((id,i)=>({id,qty:(o.quantities&&o.quantities[i])||1})).filter(x=>x.id);
}
const stockReservations=new Map(); // checkoutId -> {items,expires}
function vendingWaitingCounts(excludeCheckoutId) {
  const counts = new Map();
  for (const o of Object.values(vending.orders)) {
    if (o.status !== "waiting" && o.status !== "confirming") continue;
    if (o.isTest) continue;
    for (const x of orderPendingItems(o)) counts.set(x.id, (counts.get(x.id) || 0) + (x.qty || 1));
  }
  const now=Date.now();
  for (const [cid,r] of stockReservations) {
    if (r.expires<now) { stockReservations.delete(cid); continue; }
    if (cid===excludeCheckoutId) continue;
    for (const x of r.items) counts.set(x.id,(counts.get(x.id)||0)+(x.qty||1));
  }
  return counts;
}
function vendingAvailable(p, counts) {
  return p.stock < 0 ? Infinity : p.stock - ((counts || vendingWaitingCounts()).get(p.id) || 0);
}
function revertPendingOrder(o){
  releaseCouponReservation(o);
  // 入金済み分は残し、追加注文の未確定分だけ取り消す
  o.price = o.paidAmount||0;
  o.productName = o.paidProductName || o.productName;
  o.permanentIds = [...(o.paidPermanentIds||[])];
  o.itemSnapshots = (o.itemSnapshots||[]).slice(0,o.stockCountedCount||0);
  if(Array.isArray(o.productIds)) o.productIds=o.productIds.slice(0,o.stockCountedCount||0);
  if(Array.isArray(o.quantities)) o.quantities=o.quantities.slice(0,o.stockCountedCount||0);
  o.pendingAmount = 0; o.pendingSince = null; o.deliveryProgress = null;
  o.status = "paid";
}
async function expireWaitingOrders(){
  normalizeVending(); let changed=false; let cancelledCount=0; let revertedCount=0;
  for(const o of Object.values(vending.orders)){
    if(!isShopGuild(o.guildId||MAIN_GUILD_ID)) continue;
    // confirming（入金確認押下後・受け渡し途中）は期限切れ対象から外す（2027-01-02）。
    // everPaid前でも入金確認済みのため、24hで誤キャンセルしない。
    if(o.status!=="waiting") continue;
    const since=o.pendingSince||o.createdAt||0;
    if(!since || Date.now()-since < ORDER_RESERVATION_MS) continue;
    if(o.everPaid){ revertPendingOrder(o); revertedCount+=1; } else { releaseCouponReservation(o); o.status="cancelled"; o.pendingAmount=0; cancelledCount+=1; }
    changed=true;
    if(o.channelId) api("POST","/channels/"+o.channelId+"/messages",ticketPanelBody(o.everPaid?"追加注文は期限切れのため取り消されました。":"この注文は期限切れのためキャンセルされました。")).catch(()=>{});
  }
  if(changed) saveVending();
  recordExpireOrdersRun(cancelledCount+revertedCount,cancelledCount,revertedCount);
}
const VENDING_CAT_ORDER = ["課金・サブスク代行-sns・サブスク", "課金・サブスク代行-ゲーム", "Discord系", "sns・サブスク", "アプリ", "ゲーム", "エミュレータ", "サービス", "SNS", "その他"];
const VENDING_CATEGORIES = ["課金・サブスク代行-sns・サブスク", "課金・サブスク代行-ゲーム", "Discord系", "sns・サブスク", "アプリ", "ゲーム", "エミュレータ", "サービス"];
function vendingSortCats(cats) {
  return [...cats].sort((a, b) => {
    const ia = VENDING_CAT_ORDER.indexOf(a), ib = VENDING_CAT_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}
const VENDING_DEFAULT_DELIVERY = "# 🎉 ご購入ありがとうございます！\n\n> **運営が商品をお渡しします。**\n> **このチャンネルでお待ちください。**\n\n-# 分からないことがあれば、なんでも聞いてください。";
function vendingSortedProducts(items) {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, "ja", { numeric: true, sensitivity: "base" }));
}

const VENDING_OPTION_NAMES = {
  "Androidエミュレータ": ["APK（アプリ）"],
  "有料証明書": ["1年保証"],
  "eSIM 3GB（1か月）": ["eSIM 5GB（1か月）"],
  "PSPエミュレータ": ["PSP ROM（ソフト）"],
  "PSVitaエミュレータ": ["PSVita ROM（ソフト）", "PSVita firmware", "PSVita フォントパッケージ"],
  "3DSエミュレータ": ["3DS ROM（ソフト）", "3DS seed＆key", "3DS firmware"],
  "Switchエミュレータ": ["Switch ROM（ソフト）", "Switch firmware", "Switch prod＆titleキー"],
  "サブスク見放題・画面共有可": ["サブスク見放題アドオン"],
  "Spotify Premium 3ヶ月": ["Spotify Premium 6ヶ月", "Spotify Premium 12ヶ月"],
  "Nintendo Switch Online 個人 12ヶ月": ["Nintendo Switch Online 個人＋追加パック 12ヶ月"],
  "Nintendo Switch Online ファミリー 12ヶ月": ["Nintendo Switch Online ファミリー＋追加パック 12ヶ月"],
  "フォートナイト V-Bucks 9,000個": ["フォートナイト V-Bucks 12,500個", "フォートナイト V-Bucks 25,000個", "フォートナイト V-Bucks 50,000個", "フォートナイト V-Bucks 62,500個", "フォートナイト V-Bucks 125,000個"],
  "Fortnite Crew 3ヶ月": ["Fortnite Crew 6ヶ月"],
  "ポケモンGO ポケコイン 2,500個": ["ポケモンGO ポケコイン 5,600個", "ポケモンGO ポケコイン 15,500個", "ポケモンGO ポケコイン 31,000個", "ポケモンGO ポケコイン 46,500個", "ポケモンGO ポケコイン 62,000個"],
  "ツムツム貸出": ["ツムツムソスコ"],
  "ぷにぷに貸出": ["ぷにぷにソスコ"],
  "プロスピ貸出": ["プロスピソスコ"],
  "にゃんこ貸出": ["にゃんこソスコ"],
  "自販機BOT貸出": ["自販機BOTソスコ"],
};
// 課金・サブスク代行の差額オプションは、同じ商品につき1つだけ（例: Spotify 6ヶ月と12ヶ月は両方選べない）
const VENDING_EXCLUSIVE_OPTION_BASES = ["Spotify Premium 3ヶ月", "Nintendo Switch Online 個人 12ヶ月", "Nintendo Switch Online ファミリー 12ヶ月", "フォートナイト V-Bucks 9,000個", "Fortnite Crew 3ヶ月", "ポケモンGO ポケコイン 2,500個"];
function vendingExclusiveOptionGroups() {
  return VENDING_EXCLUSIVE_OPTION_BASES.map((base) => VENDING_OPTION_NAMES[base] || []).filter((g) => g.length);
}
function vendingApplyExclusiveOptions(existingIds, chosenIds) {
  const nameOf = (id) => (vending.products[id] || {}).name;
  let kept = [...chosenIds];
  for (const group of vendingExclusiveOptionGroups()) {
    const inGroup = kept.filter((id) => group.includes(nameOf(id)));
    if (inGroup.length > 1) kept = kept.filter((id) => !group.includes(nameOf(id)) || id === inGroup[0]);
  }
  const chosenGroups = vendingExclusiveOptionGroups().filter((group) => kept.some((id) => group.includes(nameOf(id))));
  const existing = existingIds.filter((id) => !chosenGroups.some((group) => group.includes(nameOf(id)) && !kept.includes(id)));
  return [...new Set([...existing, ...kept])];
}
function vendingOptionsFor(productIds) {
  const inCart = new Set(productIds);
  const names = [];
  for (const id of productIds) {
    const p = vending.products[id]; if (!p) continue;
    for (const n of VENDING_OPTION_NAMES[p.name] || []) if (!names.includes(n)) names.push(n);
    if (["sns・サブスク", "アプリ", "ゲーム", "エミュレータ"].includes(p.category) || p.name === "アプリ複製（1種類）") {
      for (const n of ["導入サポート", "完全サポート"]) if (!names.includes(n)) names.push(n);
    }
  }
  return Object.values(vending.products).filter((p) => names.includes(p.name) && !inCart.has(p.id));
}
const VENDING_OPTION_ONLY_NAMES = new Set(["PSP ROM（ソフト）","PSVita ROM（ソフト）","PSVita firmware","PSVita フォントパッケージ","3DS ROM（ソフト）","3DS seed＆key","3DS firmware","Switch ROM（ソフト）","Switch firmware","Switch prod＆titleキー","導入サポート","完全サポート","APK（アプリ）","サブスク見放題アドオン","1年保証","eSIM 5GB（1か月）","Nintendo Switch Online 個人＋追加パック 12ヶ月","Nintendo Switch Online ファミリー＋追加パック 12ヶ月","Spotify Premium 6ヶ月","Spotify Premium 12ヶ月","フォートナイト V-Bucks 12,500個","フォートナイト V-Bucks 25,000個","フォートナイト V-Bucks 50,000個","フォートナイト V-Bucks 62,500個","フォートナイト V-Bucks 125,000個","Fortnite Crew 6ヶ月","ポケモンGO ポケコイン 5,600個","ポケモンGO ポケコイン 15,500個","ポケモンGO ポケコイン 31,000個","ポケモンGO ポケコイン 46,500個","ポケモンGO ポケコイン 62,000個","ツムツムソスコ","ぷにぷにソスコ","プロスピソスコ","にゃんこソスコ","自販機BOTソスコ"]);
function vendingOptionShortLabel(baseName, optionName) {
  let s = optionName.replace("（ソフト）","").replace("（アプリ）","").replace("サブスク見放題","");
  if (s.includes("＋追加パック")) return "追加パック";
  if (s.endsWith("ソスコ")) return "ソスコ";
  const basePrefix = String(baseName||"").replace(/\s*[0-9,]+(ヶ月|個|日).*$/,"").trim();
  if (basePrefix && s.startsWith(basePrefix)) s = s.slice(basePrefix.length).trim();
  return s || optionName;
}
// パネル表示用のオプション表記。dev-botと同じく「名前（+○○円）」で価格まで出す。
// 名前もdev-bot側（eggOptionLabel）と同じ寄せ方にする（ソスコ付き／○○へ変更（差額）等）。
function vendingPanelOptionLabel(baseName, optionName) {
  if (optionName.endsWith("ソスコ")) return "ソスコ付き";
  if (optionName.includes("追加パック")) return "追加パック付きへ変更（差額）";
  const m = optionName.match(/(\d+ヶ月|[\d,]+個|\d+GB)/);
  if (m && baseName !== optionName) return m[1] + "へ変更（差額）";
  return optionName;
}
function vendingOptionLabels(p) {
  const byName = new Map(Object.values(vending.products).map((x) => [x.name, x]));
  const labels = [];
  const push = (name, price) => labels.push(name + "（+" + vendingPanelPriceText(price) + "）");
  for (const n of VENDING_OPTION_NAMES[p.name] || []) {
    const opt = byName.get(n);
    if (!opt) continue;
    push(vendingPanelOptionLabel(p.name, n), opt.price);
  }
  if (["sns・サブスク", "アプリ", "ゲーム", "エミュレータ"].includes(p.category) || p.name === "アプリ複製（1種類）") {
    push("導入サポート", byName.has("導入サポート") ? byName.get("導入サポート").price : 500);
    push("完全サポート", byName.has("完全サポート") ? byName.get("完全サポート").price : 300);
  }
  const excluded = (vending.config && vending.config.permanentExcludedIds) || [];
  if (!excluded.includes(p.id)) push("永久更新", Math.round(Number(p.price) * 2.5));
  return labels;
}
function vendingHasOptions(p) {
  return !!(VENDING_OPTION_NAMES[p.name] || ["sns・サブスク", "アプリ", "ゲーム", "エミュレータ"].includes(p.category) || p.name === "アプリ複製（1種類）");
}
const VENDING_DESCRIPTIONS = {
  "Discord改造版": "プラグイン追加・テーマ変更・既読高速化ができるDiscordです。",
  "Spotify改造版": "Premium解放・広告なし・オフライン再生ができるSpotifyです。",
  "Telegram改造版": "Premium解放・ゴーストモード・削除メッセージ保存ができるTelegramです。",
  "TikTok改造版": "広告なし・透かしなし保存ができるTikTokです。",
  "Twitch改造版": "広告ブロックで快適に見られるTwitchです。",
  "Twitter（X）改造版": "広告なし・動画保存ができるTwitter（X）です。",
  "YouTube改造版": "広告なし・バックグラウンド再生・ダウンロードができるYouTubeです。",
  "YouTube Music改造版": "広告なし・バックグラウンド再生ができるYouTube Musicです。",
  "Instagram改造版": "広告なし・保存・既読を付けずに見られるInstagramです。",
  "App StoreのIPAを入手できる": "App StoreのIPAや古いバージョンを入手できるIPAです。",
  "署名・JIT用VPN": "署名・更新とJITに必要なVPNのIPAです。",
  "サブスク見放題・画面共有可": "色々なサブスクが見られて画面共有もできるIPAです。アドオンが必要です。",
  "サブスク見放題アドオン": "サブスク見放題を見るために必要なアドオンです。",
  "JIT・エミュレータの高速化": "JITでエミュレータを高速化できるIPAです。",
  "iPhoneでDiscord bot起動": "iPhoneでDiscord botを起動できるIPAです。",
  "iPhoneを軽くする": "キャッシュを一括削除してiPhoneを軽くできるIPAです。",
  "ポケモンGO改造版": "位置変更・自動歩行・自動捕獲ができるポケモンGOです。",
  "Roblox改造版": "スクリプトで様々な機能が使えるRobloxです。",
  "Minecraft": "App Storeより安く買えます。",
  "妖怪ウォッチ1": "App Storeより安く買えます。",
  "Apexモバイル": "iPhoneで遊べます。",
  "Androidエミュレータ": "iPhoneでAndroidが使えるエミュレータです。",
  "APK（アプリ）": "AndroidアプリのAPK1つ分です。",
  "PSPエミュレータ": "セーブ・早送り・チートができるPSPエミュレータです。",
  "PSP ROM（ソフト）": "PSPのROM（ソフト）1つ分です。",
  "PSVitaエミュレータ": "セーブ・早送り・チートができるPSVitaエミュレータです。",
  "PSVita ROM（ソフト）": "PSVitaのROM（ソフト）1つ分です。",
  "PSVita firmware": "PSVitaで必須のfirmwareです。",
  "PSVita フォントパッケージ": "PSVitaのフォントパッケージです。",
  "3DSエミュレータ": "セーブ・早送り・チートができる3DSエミュレータです。",
  "3DS ROM（ソフト）": "3DSのROM（ソフト）1つ分です。",
  "3DS seed＆key": "3DSで必須のseed＆keyです。",
  "3DS firmware": "3DSで必須のfirmwareです。",
  "Switchエミュレータ": "セーブ・画面やボタンの並び替えができるSwitchエミュレータです。",
  "Switch ROM（ソフト）": "SwitchのROM（ソフト）1つ分です。",
  "Switch firmware": "Switchで必須のfirmwareです。",
  "Switch prod＆titleキー": "",
  "3アプリ制限突破": "3アプリ制限を突破できます。",
  "eSIM 3GB（1か月）": "日本で使えるeSIMです。3GB・1か月、5GBへ変更もできます。",
  "eSIM 5GB（1か月）": "eSIMを5GB・1か月へ変更する差額です。",
  "Netflix改造版": "Netflixの改造版です。",
  "ブロスタ改造版": "ブロスタの改造版です。",
  "アプリ複製（1種類）": "同じアプリを2つ以上入れて別アカウントで使えます。",
  "仕入れ先（1つ）": "安く仕入れられる仕入れ先1つ分です。",
  "導入サポート": "動画とファイルで導入を説明します。",
  "脱獄プロンプト（各）": "AI用の脱獄プロンプト1つ分です。",
  "完全サポート": "1つのIPAの使い方を動画とファイルで完全サポートします。",
  "有料証明書": "署名が安定する有料証明書です。手数料込みの価格です。",
  "1年保証": "有料証明書の1年保証です。",
  "ツムツム貸出": "ツムツム代行BOTを貸し出します。ソスコはオプションで付けられます。",
  "ツムツムソスコ": "ツムツムBOTのソスコです。",
  "ぷにぷに貸出": "ぷにぷに代行BOTを貸し出します。ソスコはオプションで付けられます。",
  "ぷにぷにソスコ": "ぷにぷにBOTのソスコです。",
  "プロスピ貸出": "プロスピ代行BOTを貸し出します。ソスコはオプションで付けられます。",
  "プロスピソスコ": "プロスピBOTのソスコです。",
  "にゃんこ貸出": "にゃんこ代行BOTを貸し出します。ソスコはオプションで付けられます。",
  "にゃんこソスコ": "にゃんこBOTのソスコです。",
  "自販機BOT貸出": "自販機BOTを無料で貸し出します。ソスコはオプションで付けられます。",
  "自販機BOTソスコ": "自販機BOTのソスコです。",
};
function vendingShortDescription(x){
  if(x.name in VENDING_DESCRIPTIONS) return VENDING_DESCRIPTIONS[x.name];
  if(String(x.category||"").startsWith("課金・サブスク代行")) return "課金・サブスク代行です。IPAではありません。手数料込みの価格です。";
  return "iPhoneだけで完結します。導入・署名サポート付き、動作保証あり。";
}
function vendingPanelMessages(catFilter, guildId) {
  const all = Object.values(vending.products).filter(x=>!VENDING_OPTION_ONLY_NAMES.has(x.name) && (!catFilter || (x.category||"その他")===catFilter));
  // カテゴリ別パネルは商品名順（dev-botと同じ）。全体パネルはカテゴリ順にまとめてから商品名順。
  const cats = vendingSortCats([...new Set(all.map((x) => x.category || "その他"))]);
  const items = catFilter ? vendingSortedProducts(all)
    : cats.flatMap(c => vendingSortedProducts(all.filter(x => (x.category || "その他") === c)));
  // 表記はdev-botの自販機パネルとまったく同じ形にする。
  // 見出し／案内（カテゴリ説明＋購入方法）／区切り線／商品一覧／区切り線／ボタン。
  const title = "## " + vendingPanelTitle(catFilter);
  const desc = items.length ? vendingPanelDescText(catFilter) : "現在、商品は登録されていません。";
  const lines = items.map(x => vendingPanelProductLine(x, vendingShortDescription(x), vendingOptionLabels(x)));
  // Components V2はTextDisplay合計4000字まで。余裕を持って1投稿3600字以内に分け、
  // 分けた投稿にも同じボタン行を枠の中に入れる（自動更新でボタンが消えない）。
  const LIMIT = 3600;
  const chunks = [];
  let chunk = [];
  let chars = title.length + desc.length;
  for (const line of lines) {
    const add = line.length + (chunk.length ? 2 : 0);
    if (chunk.length && chars + add > LIMIT) {
      chunks.push(chunk); chunk = []; chars = title.length + 4;
    }
    chunk.push(line); chars += line.length + (chunk.length > 1 ? 2 : 0);
  }
  if (chunk.length || !chunks.length) chunks.push(chunk);
  return chunks.map((c, i) => panelContainerBody(
    i === 0
      ? (c.length ? [title, desc, {separator:true}, c.join("\n\n")] : [title, desc])
      : [title + "（続き）", {separator:true}, c.join("\n\n")],
    vendingPanelComponents(guildId)));
}
function vendingPanelComponents(guildId) {
  const items = vendingSortedProducts(Object.values(vending.products));
  return vendingPanelButtonComponents(items.length>0);
}
async function handleVendingHelp(d){
  await replyInteraction(d,vendingFlowBody({title:"使い方",desc:VENDING_PANEL_FLOW+"\n\n商品の詳しい説明は、パネルの「商品説明」ボタンから見られます。"}));
}
function vendingDescItems(d){
  const cfg=guildVendingConfig(d.guild_id);
  const lockedCat=cfg&&cfg.panelChannels?(Object.entries(cfg.panelChannels).find(([,pc])=>pc&&pc.channelId===d.channel_id)||[])[0]:null;
  return vendingSortedProducts(Object.values(vending.products)).filter(p=>(!lockedCat||p.category===lockedCat)&&!VENDING_OPTION_ONLY_NAMES.has(p.name));
}
async function handleVendingDescOpen(d){
  const items=vendingDescItems(d);
  if(!items.length){await replyInteraction(d,{content:"現在、商品は登録されていません。"});return;}
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:4,data:{flags:64,content:"説明を見たい商品を選んでください。",components:vendingDescMenuComponents(items)}});
}
async function handleVendingDescSelect(d){
  const pid=(d.data.values||[])[0]; const product=vending.products[pid];
  const items=vendingDescItems(d);
  if(!product){
    // dev-botと同じく、同じメッセージを更新してメニューを残し、選び直せるようにする
    await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:7,data:{content:"この商品は削除されました。もう一度選んでください。",embeds:[],components:items.length?vendingDescMenuComponents(items):[],allowed_mentions:{parse:[]}}});
    return;
  }
  // 紹介文の取得で応答期限（3秒）を過ぎないよう、先に更新予約（type 6）を返す
  let deferred=false;
  try{ await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:6}); deferred=true; }
  catch(e){ console.error("商品説明の更新予約に失敗:",e.message); }
  const norm=x=>String(x||"").toLowerCase().replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]/g,"");
  const pname=norm(product.name);
  let text="";
  try{
    const chs=await api("GET","/guilds/"+MAIN_GUILD_ID+"/channels");
    const all=chs.filter(c=>c.type===0&&!c.name.includes("購入者専用")&&!c.name.includes("自販機")).map(c=>({c,bare:bareChannelName(c.name),n:norm(bareChannelName(c.name))}));
    const cand=all.find(x=>x.n===pname)||all.filter(x=>x.n&&x.n.length>=3&&pname.includes(x.n)).sort((a,b)=>b.n.length-a.n.length)[0];
    if(cand){
      const msgs=await api("GET","/channels/"+cand.c.id+"/messages?limit=10");
      const m=[...msgs].reverse().find(x=>isProductDescMessage(x));
      if(m) text=productDescMessageText(m);
    }
  }catch(e){console.error("商品説明取得失敗:",e.message);}
  // dev-botと同じく、説明Embedを出してメニューも残し、続けて別の商品も見られるようにする
  const descText=vendingProductDescText(product,text,(product.name in VENDING_DESCRIPTIONS)?VENDING_DESCRIPTIONS[product.name]:"");
  const data={content:"説明を見たい商品を選んでください。",
    embeds:[vendingProductDescEmbed(product,descText,vendingOptionLabels(product),vendingPanelTitle(product.category))],
    components:items.length?vendingDescMenuComponents(items):[],allowed_mentions:{parse:[]}};
  if(deferred) await api("PATCH","/webhooks/"+d.application_id+"/"+d.token+"/messages/@original",data);
  else await replyInteraction(d,data);
}
async function vendingRefreshPanel() {
  // 同時に何度呼ばれても1件にまとめ、実行中に呼ばれた分は最新内容で1回だけやり直す。
  return withPanelWork("vending-panels", () => vendingRefreshPanelInner());
}
async function vendingRefreshPanelInner() {
  normalizeVending();
  // カテゴリ別パネルと同じチャンネルを指す全体パネル設定は壊れているので無効化する
  for(const [gid0,cfg] of Object.entries(vending.guilds)){
    if(!isShopGuild(gid0)) continue;
    if(cfg.panelChannelId && cfg.panelChannels && Object.values(cfg.panelChannels).some(pc=>pc&&pc.channelId===cfg.panelChannelId)){
      cfg.panelChannelId=null; cfg.panelMessageId=null; cfg.panelMessageIds=[];
    }
  }
  // 全体パネルとカテゴリ別パネルを1つの作業一覧にまとめ、注文処理とは別に
  // 同時3件まで並行更新する。本文が変わっていないパネルは編集APIを打たない。
  // 同じチャンネルを指す作業は競合しないよう、そのチャンネル内では順番に処理する。
  const tasks=[];
  const primaryByChannel=new Map(), duplicateCfgs=[];
  for(const [gid1,cfg] of Object.entries(vending.guilds)){
    if(!isShopGuild(gid1)||!cfg.panelChannelId) continue;
    if(primaryByChannel.has(cfg.panelChannelId)){ duplicateCfgs.push(cfg); continue; }
    primaryByChannel.set(cfg.panelChannelId,cfg);
    const ids=[...(cfg.panelMessageIds||[])];
    if(cfg.panelMessageId && !ids.includes(cfg.panelMessageId)) ids.unshift(cfg.panelMessageId);
    if(ids.length&&!isDeadPanelChannel(cfg.panelChannelId)) tasks.push({guildId:Object.keys(vending.guilds).find(g=>vending.guilds[g]===cfg),channelId:cfg.panelChannelId,messages:vendingPanelMessages(),ids,
      apply:(newIds)=>{ if(newIds.length&&(newIds.length!==ids.length||newIds.some((id,i)=>id!==ids[i]))){
        cfg.panelMessageIds=newIds; cfg.panelMessageId=newIds[0]; return true; } return false; }});
  }
  for(const [gid,cfg] of Object.entries(vending.guilds)){
    if(!isShopGuild(gid)||!cfg.panelChannels) continue;
    for(const [cat,pc] of Object.entries(cfg.panelChannels)){
      if(!pc || !pc.channelId) continue;
      const ids=[...(pc.messageIds||[])];
      if(isDeadPanelChannel(pc.channelId)) continue;
      tasks.push({guildId:gid,channelId:pc.channelId,messages:vendingPanelMessages(cat,gid),ids,
        apply:(newIds)=>{ if(newIds.length&&JSON.stringify(newIds)!==JSON.stringify(ids)){
          pc.messageIds=newIds; return true; } return false; }});
    }
  }
  const deadCache=new Map();
  async function refreshTask(task){
    const newIds=[];
    for(let i=0;i<task.messages.length;i++){
      const body=task.messages[i];
      if(task.ids[i]){
        try{ await patchPanelMessage(task.channelId,task.ids[i],body,{skipIfUnchanged:true,existing:true});
          newIds.push(task.ids[i]); continue; }
        catch(e){
          if(isApiNotFound(e)){
            // メッセージだけ消えた場合は下の再投稿へ。チャンネル自体が消えていたら
            // 設定を掃除して、次回起動からAPIを打たない（404を繰り返さない）。
            try{ const m=await api("POST","/channels/"+task.channelId+"/messages",body);
              rememberPanelHash(m.id,body); newIds.push(m.id); continue;
            }catch(e2){
              if(isApiNotFound(e2)&&task.guildId&&await verifyAndPruneDeadPanelChannel(task.guildId,task.channelId,deadCache))
                return true; // 掃除済み。エラーとして数えない
              console.error("パネル自動更新に失敗:",e2.message); newIds.push(task.ids[i]); continue;
            }
          }
          console.error("パネル自動更新に失敗:",e.message);
          if(!/-> 404/.test(e.message)){
            // 編集でV2化できない場合は新パネルを投稿してから旧パネルを消す
            try{ const m=await api("POST","/channels/"+task.channelId+"/messages",body);
              rememberPanelHash(m.id,body);
              await api("DELETE","/channels/"+task.channelId+"/messages/"+task.ids[i]).catch(()=>{});
              newIds.push(m.id); continue;
            }catch(e2){ newIds.push(task.ids[i]); continue; }
          }
        }
      }
      try{ const m=await api("POST","/channels/"+task.channelId+"/messages",body);
        rememberPanelHash(m.id,body); newIds.push(m.id); }
      catch(e){
        if(isApiNotFound(e)&&task.guildId&&await verifyAndPruneDeadPanelChannel(task.guildId,task.channelId,deadCache)) return true;
        console.error("パネル追加投稿に失敗:",e.message);
      }
    }
    for(const extra of task.ids.slice(task.messages.length))
      await api("DELETE","/channels/"+task.channelId+"/messages/"+extra).catch(()=>{});
    return task.apply(newIds);
  }
  const byChannel=new Map();
  for(const task of tasks){
    if(!byChannel.has(task.channelId)) byChannel.set(task.channelId,[]);
    byChannel.get(task.channelId).push(task);
  }
  const results=await mapWithConcurrency([...byChannel.values()],3,async(group)=>{
    let any=false;
    for(const task of group) if(await refreshTask(task)) any=true;
    return any;
  });
  let changed=results.some(Boolean);
  for(const cfg of duplicateCfgs){
    const primary=primaryByChannel.get(cfg.panelChannelId);
    if(primary.panelMessageIds && JSON.stringify(cfg.panelMessageIds||[])!==JSON.stringify(primary.panelMessageIds)){
      cfg.panelMessageIds=[...primary.panelMessageIds]; cfg.panelMessageId=primary.panelMessageId; changed=true;
    }
  }
  if(changed||panelHashesDirty){ panelHashesDirty=false; mirrorMainGuildConfig(); saveVending(); }
}
async function handleVendingSetup(d) {
  if (!(await vendingAdminOnly(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const opts = vendingOpts(d);
  normalizeVending();
  const prev = vending.guilds[d.guild_id] || {};
  const isMain = d.guild_id === MAIN_GUILD_ID;
  const idOpt = (v) => { const t = String(v || "").trim(); return /^\d{17,20}$/.test(t) ? t : null; };
  for (const k of ["category_id", "log_channel_id", "buyer_category_id", "product_category_id","notify_user_id"]) {
    if (opts[k] && !idOpt(opts[k])) { await replyInteraction(d, { content: k + " はID（数字）で入れてね。" }); return; }
  }
  const next = {
    categoryId: idOpt(opts.category_id) || prev.categoryId || (isMain ? MAIN_GUILD_DEFAULTS.categoryId : null),
    logChannelId: idOpt(opts.log_channel_id) || prev.logChannelId || (isMain ? MAIN_GUILD_DEFAULTS.logChannelId : null),
    buyerCategoryId: idOpt(opts.buyer_category_id) || prev.buyerCategoryId || (isMain ? MAIN_GUILD_DEFAULTS.buyerCategoryId : null),
    productCategoryId: idOpt(opts.product_category_id) || prev.productCategoryId || (isMain ? MAIN_GUILD_DEFAULTS.productCategoryId : null),
    notifyUserId: idOpt(opts.notify_user_id) || prev.notifyUserId || null,
  };
  if (!next.categoryId) { await replyInteraction(d, { content: "このサーバーでは category_id（注文チケットカテゴリID）が必須だよ。" }); return; }
  const paymentText = String(opts.payment_text || "").trim() || prev.paymentText ||
    (vending.guilds[MAIN_GUILD_ID] || {}).paymentText || "";
  if (!paymentText || paymentText.length>500) { await replyInteraction(d, { content: "payment_text（支払い案内、500文字以内）が未設定だよ。" }); return; }
  let channels, guild;
  try { [channels, guild] = await Promise.all([api("GET","/guilds/"+d.guild_id+"/channels"), api("GET","/guilds/"+d.guild_id)]); }
  catch(e){ await replyInteraction(d,{content:"サーバー情報の取得に失敗: "+e.message}); return; }
  const byId=new Map(channels.map(c=>[c.id,c]));
  const checks=[["category_id",next.categoryId,[4]],["buyer_category_id",next.buyerCategoryId,[4]],["product_category_id",next.productCategoryId,[4]],["log_channel_id",next.logChannelId,[0,5]]];
  for(const [label,id,types] of checks){
    if(!id) continue;
    const ch=byId.get(id);
    if(!ch || !types.includes(ch.type)){ await replyInteraction(d,{content:label+" はこのサーバーの"+(types[0]===4?"カテゴリ":"テキストチャンネル")+"IDじゃないよ。設定は変えてないよ。"}); return; }
  }
  if(next.notifyUserId){
    try{ await api("GET","/guilds/"+d.guild_id+"/members/"+next.notifyUserId); }
    catch(e){ await replyInteraction(d,{content:"notify_user_id はこのサーバーのメンバーじゃないよ。設定は変えてないよ。"}); return; }
  }
  vending.guilds[d.guild_id] = {
    ...prev, ...next, paymentText,
    panelChannelId: prev.panelChannelId || null,
    panelMessageId: prev.panelMessageId || null,
    panelMessageIds: prev.panelMessageIds || [],
    storeName: prev.storeName || (isMain?"本店":String(d.guild_id)===SECOND_GUILD_ID?"2号店":(guild.name||"店舗")),
  };
  if([MAIN_GUILD_ID,SECOND_GUILD_ID].includes(String(d.guild_id)) && !vending.config.syncGuildIds.includes(String(d.guild_id)))
    vending.config.syncGuildIds.push(String(d.guild_id));
  mirrorMainGuildConfig();
  if(!saveVending()){ await replyInteraction(d,{content:"設定の保存に失敗したよ。"}); return; }
  await replyInteraction(d, { content: "このサーバーの自販機を設定したよ。次に /vending-panel でパネルを出してね。" });
}
const pendingImports=new Map();
async function handleVendingImport(d) {
  if (!(await vendingAdminOnly(d))) return;
  const opts = vendingOpts(d);
  const att = d.data && d.data.resolved && d.data.resolved.attachments && d.data.resolved.attachments[opts.file];
  if (!att || !att.url) { await replyInteraction(d, { content: "ファイルが読めなかったよ。" }); return; }
  if (att.size && att.size>5*1024*1024) { await replyInteraction(d,{content:"ファイルが大きすぎるよ（5MBまで）。"}); return; }
  let data;
  try{
    const res=await fetch(att.url,{signal:AbortSignal.timeout(15000)});
    if(!res.ok) throw new Error("HTTP "+res.status);
    const len=Number(res.headers.get("content-length")||0); if(len>5*1024*1024) throw new Error("5MB超");
    const text=await res.text(); if(text.length>5*1024*1024) throw new Error("5MB超");
    data=JSON.parse(text);
  }catch(e){ await replyInteraction(d,{content:"ファイルを読めなかったよ: "+e.message}); return; }
  const err=validateVendingData(data);
  if(err){ await replyInteraction(d,{content:"vending.jsonの形式じゃないよ（"+err+"）。今のデータは変えてないよ。"}); return; }
  const key=Math.random().toString(36).slice(2,10);
  pendingImports.set(key,{data,guildId:d.guild_id,userId:d.member&&d.member.user?d.member.user.id:null,expires:Date.now()+5*60*1000});
  await replyInteraction(d,{content:"商品"+Object.keys(data.products).length+"個・注文"+Object.keys(data.orders||{}).length+"件で今のデータを置き換える？ 元に戻せないよ（直前データはバックアップするよ）。",
    components:[{type:1,components:[{type:2,style:4,label:"置き換える",custom_id:"vending-import-confirm:"+key},{type:2,style:2,label:"やめる",custom_id:"vending-import-cancel:"+key}]}]});
}
async function handleVendingImportConfirm(d){
  if(!(await vendingAdminOnly(d))) return;
  const key=String(d.data.custom_id||"").split(":")[1];
  const pending=pendingImports.get(key); pendingImports.delete(key);
  if(String(d.data.custom_id).startsWith("vending-import-cancel:")){ await replyInteraction(d,{content:"やめたよ。"}); return; }
  const uid=d.member&&d.member.user?d.member.user.id:null;
  if(!pending||pending.expires<Date.now()||pending.guildId!==d.guild_id||pending.userId!==uid){ await replyInteraction(d,{content:"期限切れだよ。もう一度importしてね。"}); return; }
  const data=pending.data;
  // 他guild設定・同期先を持ち込ませない
  data.guilds=Object.fromEntries(Object.entries(data.guilds||{}).filter(([gid])=>isShopGuild(gid)));
  if(data.config&&Array.isArray(data.config.syncGuildIds)) data.config.syncGuildIds=data.config.syncGuildIds.map(String).filter(isShopGuild);
  for(const c of Object.values(data.guilds)) if(c&&typeof c.paymentText==="string") c.paymentText=c.paymentText.slice(0,500);
  try{ if(fs.existsSync(VENDING_FILE)) fs.copyFileSync(VENDING_FILE,VENDING_FILE+".before-import-"+Date.now()); }catch(e){}
  const oldSeq=vending.seq||0;
  const oldVending=vending;
  vending={config:data.config||{},guilds:data.guilds||{},products:data.products||{},orders:data.orders||{},seq:Math.max(Number(data.seq)||0,oldSeq)}; vendingNormalized=false;
  normalizeVending();
  if(!saveVending()){ vending=oldVending; vendingNormalized=false; normalizeVending(); await replyInteraction(d,{content:"保存に失敗したよ。今のデータのままにしてあるよ。"}); return; }
  await vendingRefreshPanel();
  await replyInteraction(d,{content:"自販機データを引き継いだよ。商品"+Object.keys(vending.products).length+"個。パネルがあれば自動で更新されるよ。"});
}
async function handleVendingAdd(d) {
  if (!(await vendingAdminOnly(d))) return;
  const opts = vendingOpts(d);
  const version = String(opts.version || "").trim();
  const name = String(opts.name || "").trim() + (version ? " " + version : "");
  const id = name.toLowerCase().replace(/\s+/g, "-").slice(0, 40);
  if(!name||name.length>100||!Number.isInteger(Math.floor(Number(opts.price)))||Number(opts.price)<0||!Number.isFinite(Number(opts.stock))){ await replyInteraction(d,{content:"商品名・価格・在庫を確認してね。"}); return; }
  vending.products[id] = {
    id, name, category: opts.category || (vending.products[id] && vending.products[id].category) || "その他",
    price: Math.floor(Number(opts.price)),
    stock: Math.floor(Number(opts.stock)),
    deliveryText: String(opts.delivery_text || "").trim() || VENDING_DEFAULT_DELIVERY,
    roleId: opts.role_id ? String(opts.role_id).trim() : null,
  };
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: "商品「" + name + "」を登録したよ（" + vending.products[id].price + "円 / 在庫" +
    (vending.products[id].stock < 0 ? "無制限" : vending.products[id].stock) + "）。パネルがあれば自動で更新されるよ。" });
}

async function handleVendingSeedRenewal(d) {
  if (!(await vendingAdminOnly(d))) return;
  const P=[
    ["sns・サブスク","Discord改造版",300],["sns・サブスク","Spotify改造版",300],["sns・サブスク","Telegram改造版",300],
    ["sns・サブスク","TikTok改造版",300],["sns・サブスク","Twitch改造版",300],["sns・サブスク","Twitter（X）改造版",300],
    ["sns・サブスク","YouTube改造版",300],["sns・サブスク","YouTube Music改造版",300],["sns・サブスク","Instagram改造版",300],["sns・サブスク","Netflix改造版",300],
    ["アプリ","App StoreのIPAを入手できる",300],["アプリ","署名・JIT用VPN",300],["アプリ","サブスク見放題・画面共有可",300],
    ["アプリ","サブスク見放題アドオン",100,1],["アプリ","JIT・エミュレータの高速化",300],["アプリ","iPhoneでDiscord bot起動",300],["アプリ","iPhoneを軽くする",300],
    ["ゲーム","ポケモンGO改造版",300],["ゲーム","Roblox改造版",300],["ゲーム","Minecraft",500],["ゲーム","妖怪ウォッチ1",500],["ゲーム","Apexモバイル",300],["ゲーム","ブロスタ改造版",500],
    ["エミュレータ","Androidエミュレータ",300],["エミュレータ","APK（アプリ）",100,1],["エミュレータ","PSPエミュレータ",300],["エミュレータ","PSP ROM（ソフト）",100,1],
    ["エミュレータ","PSVitaエミュレータ",300],["エミュレータ","PSVita ROM（ソフト）",100,1],["エミュレータ","PSVita firmware",100,1],["エミュレータ","PSVita フォントパッケージ",100,1],
    ["エミュレータ","3DSエミュレータ",300],["エミュレータ","3DS ROM（ソフト）",100,1],
    ["エミュレータ","3DS seed＆key",100,1],["エミュレータ","3DS firmware",100,1],
    ["エミュレータ","Switchエミュレータ",300],["エミュレータ","Switch ROM（ソフト）",200,1],["エミュレータ","Switch firmware",200,1],["エミュレータ","Switch prod＆titleキー",200,1],
    ["サービス","アプリ複製（1種類）",100],["サービス","3アプリ制限突破",200,1],["サービス","仕入れ先（1つ）",100,1],["サービス","導入サポート",500,1],
    ["サービス","eSIM 3GB（1か月）",500,1],["サービス","eSIM 5GB（1か月）",250,1],
    ["サービス","脱獄プロンプト（各）",100,1],["サービス","完全サポート",300,1],["サービス","有料証明書",1500,1],["サービス","1年保証",2500,1],
    ["Discord系","ツムツム貸出",1000,1],["Discord系","ツムツムソスコ",1000,1],
    ["Discord系","ぷにぷに貸出",1000,1],["Discord系","ぷにぷにソスコ",1000,1],
    ["Discord系","プロスピ貸出",1000,1],["Discord系","プロスピソスコ",1000,1],
    ["Discord系","にゃんこ貸出",1000,1],["Discord系","にゃんこソスコ",1000,1],
    ["Discord系","自販機BOT貸出",0,1],["Discord系","自販機BOTソスコ",2000,1],
["課金・サブスク代行-sns・サブスク","Spotify Premium 3ヶ月",1600,1],
      ["課金・サブスク代行-sns・サブスク","Spotify Premium 6ヶ月",2500,1],
      ["課金・サブスク代行-sns・サブスク","Spotify Premium 12ヶ月",3600,1],
      ["課金・サブスク代行-sns・サブスク","Prime Video 12ヶ月",2300,1],
      ["課金・サブスク代行-sns・サブスク","Nintendo Switch Online 個人 12ヶ月",2200,1],["課金・サブスク代行-sns・サブスク","Nintendo Switch Online 個人＋追加パック 12ヶ月",900,1],
      ["課金・サブスク代行-sns・サブスク","Nintendo Switch Online ファミリー 12ヶ月",2200,1],["課金・サブスク代行-sns・サブスク","Nintendo Switch Online ファミリー＋追加パック 12ヶ月",1300,1],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 9,000個",7000,1],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 12,500個",1500,1],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 25,000個",8900,1],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 50,000個",22600,1],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 62,500個",28800,1],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 125,000個",63100,1],
      ["課金・サブスク代行-ゲーム","Fortnite Crew 3ヶ月",2200,1],
      ["課金・サブスク代行-ゲーム","Fortnite Crew 6ヶ月",300,1],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 2,500個",1700,1],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 5,600個",900,1],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 15,500個",3700,1],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 31,000個",8300,1],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 46,500個",13300,1],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 62,000個",18100,1],
  ];
  const excluded=new Set();
  for(const old of Object.values(vending.products)) if(["Andarium（Androidエミュレータ）","有料証明書（1年保証）","有料証明書（補償なし）","PSVita・3DSエミュレータ","PSVita・3DS ROM（ソフト）"].includes(old.name)) delete vending.products[old.id];
  for(const [category,name,price,ex] of P){
    const id=name.toLowerCase().replace(/\s+/g,"-").slice(0,60);
    vending.products[id]={id,name,category,price,stock:-1,deliveryText:(vending.products[id]&&vending.products[id].deliveryText)||VENDING_DEFAULT_DELIVERY,roleId:(vending.products[id]&&vending.products[id].roleId)||null};
    if(ex) excluded.add(id);
  }
  vending.config.permanentExcludedIds=[...excluded];
  saveVending(); await vendingRefreshPanel();
  await replyInteraction(d,{content:"リニューアル商品"+P.length+"件をカテゴリごとに登録したよ。各カテゴリ自販機チャンネルで /vending-panel を打ってね。"});
}
async function handleVendingPanel(d) {
  if (!(await vendingAdminOnly(d))) return;
  const cfg = guildVendingConfig(d.guild_id);
  if (!cfg || !cfg.categoryId) { await replyInteraction(d, { content: "先にこのサーバーで /vending-setup をやってね。" }); return; }
  let catFilter=null;
  try{ const ch=await api("GET","/channels/"+d.channel_id); const bare=bareChannelName(ch.name||""); catFilter=VENDING_CATEGORIES.find(c=>bare.toLowerCase()===(c+"自販機").toLowerCase()||bare.toLowerCase()===(c+"改造自販機").toLowerCase()||bare.toLowerCase()===(c+"格安・改造自販機").toLowerCase())||null; }catch(e){}
  const ids=[];
  for(const msgBody of vendingPanelMessages(catFilter,d.guild_id)){
    const msg=await api("POST","/channels/"+d.channel_id+"/messages",msgBody);
    ids.push(msg.id);
  }
  const savedVendingRefs=catFilter
    ? (((cfg.panelChannels||{})[catFilter]||{}).messageIds||[]).map(id=>({channelId:((cfg.panelChannels||{})[catFilter]||{}).channelId,messageId:id}))
    : (cfg.panelMessageIds||[]).map(id=>({channelId:cfg.panelChannelId,messageId:id}));
  await deleteOldPanels(d.channel_id,ids,PANEL_SPECS.vending,savedVendingRefs);
  if(catFilter){ if(!cfg.panelChannels) cfg.panelChannels={}; cfg.panelChannels[catFilter]={channelId:d.channel_id,messageIds:ids}; }
  else { cfg.panelChannelId=d.channel_id; cfg.panelMessageIds=ids; cfg.panelMessageId=ids[0]; }
  mirrorMainGuildConfig(); saveVending();
  await replyInteraction(d,{content:"自販機パネルを投稿したよ。"});
}
async function handleVendingList(d) {
  if (!(await vendingAdminOnly(d))) return;
  const catRank = (p) => { const i = VENDING_CAT_ORDER.indexOf(p.category || "その他"); return i < 0 ? 99 : i; };
  const items = Object.values(vending.products).sort((a, b) =>
    (catRank(a) - catRank(b)) || String(a.name).localeCompare(String(b.name), "ja"));
  const text = items.length
    ? items.map((p) => "- [" + (p.category || "その他") + "] " + p.name + "：" + p.price + "円 / 在庫" + (p.stock < 0 ? "無制限" : p.stock)).join("\n")
    : "商品はまだないよ。";
  await replyInteraction(d, { content: text });
}
async function handleVendingRemove(d) {
  if (!(await vendingAdminOnly(d))) return;
  const opts = vendingOpts(d);
  const name = String(opts.name || "").trim();
  const found = Object.values(vending.products).find((x) =>
    x.name === name || x.name.toLowerCase().includes(name.toLowerCase()));
  if (!found) { await replyInteraction(d, { content: "その商品は見つからなかったよ。商品名をそのまま入れてね。" }); return; }
  delete vending.products[found.id];
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: "商品「" + name + "」を消したよ。" });
}

const VENDING_SEED = [
  ["サービス", [["脱獄プロンプト",100],["署名・導入サポート＋IPA更新",200],["IPA作成",500],["アプリ複製＋複合化",100]]],
  ["アプリ", [["Nuvio 1.1.0 Beta 7",100],["WQFiles 0.9.51",100],["Stremio 2.1.4 iOS",100],["PPSSPP 2.0",100],["Palladium 1.5.2",100],["Swipterm 0.1.2",100],["Swipt 0.1.0",100],["Hinoki 2.0.0",100],["StikDebug 3.2.2",100],["iPadn 2.3.5",100],["Reynard 0.24.3",100],["AndroidEmu 1.0",100]]],
  ["ゲーム", [["フォートナイトモバイル 44.00.1",100],["ブロスタ 70.888",100],["アモアス 2026.19.1",100],["Roblox 2.747.1486",100],["原神 7.2.0",100],["モンスト 33.1.0",100],["PUBG 4.7.0",100],["イーフト 11.2.0",100],["ポケモンGO 0.441.0",100]]],
  ["SNS", [["LINE 26.19.0",100],["YouTube 21.49.5",100],["YouTube Music 9.49.2",100],["Twitter/X 12.51",100],["Discord Phoenix 358.0",100],["Spotify 9.2.6",100],["Twitch 32.4",100],["TikTok 48.1.0",100],["ReGram 7.4 (IG 458.0.0)",100],["Telegram 13.5",100],["RyukGram 2.0.0",100],["Bitchord 1.3.4",100],["Facebook Plus 590.1.0",100],["Threads 458.0.0",100],["Turrit 1.6.3",100],["Reddit 2026.49.0",100],["Messenger Plus 1.0",100],["BeReal 4.145.0",100]]],
];
async function handleVendingSeed(d) {
  if (!(await vendingAdminOnly(d))) return;
  let added = 0;
  for (const [category, items] of VENDING_SEED) {
    for (const [name, price] of items) {
      let id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
      if (!id || (vending.products[id] && vending.products[id].name !== name)) {
        id = "seed-" + Buffer.from(name).toString("hex").slice(0, 24);
      }
      const prev = vending.products[id];
      if (!prev) added++;
      vending.products[id] = prev
        ? { ...prev, category }
        : { id, name, price, stock: -1, category,
            deliveryText: "# 🎉 ご購入ありがとうございます！\n\n> **運営が商品をお渡しします。**\n> **このチャンネルでお待ちください。**\n\n-# 分からないことがあれば、なんでも聞いてください。",
            roleId: null };
    }
  }
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: "商品を登録したよ（全" + Object.keys(vending.products).length + "個、新規" + added + "個）。" });
}

async function handleVendingPrice(d) {
  if (!(await vendingAdminOnly(d))) return;
  const opts = vendingOpts(d);
  const name = String(opts.name || "").trim();
  const p = Object.values(vending.products).find((x) => x.name === name || x.name.toLowerCase().includes(name.toLowerCase()));
  if (!p) { await replyInteraction(d, { content: "「" + name + "」は見つからなかったよ。/vending-list で名前を確認してね。" }); return; }
  const old = p.price;
  p.price = Math.floor(Number(opts.price));
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: p.name + " の価格を " + old + "円 → " + p.price + "円 に変えたよ。" });
}

async function handleVendingDelOpen(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const items = vendingSortedProducts(Object.values(vending.products));
  const cats = vendingSortCats([...new Set(items.map((x) => x.category || "その他"))]);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: "消す商品のカテゴリを選んでね。",
      components: selectRows("vending-del-cat",cats.map(c=>({label:c,value:c})),"カテゴリを選択") },
  });
}
async function handleVendingDelCat(d, catArg, page=0) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const cat = catArg || (d.data.values || [])[0];
  const items = vendingSortedProducts(Object.values(vending.products)).filter((x) => (x.category || "その他") === cat);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: cat + "：消す商品を選んでください。複数選択できるよ。",
      components: selectRowsPaged("vending-del-select",items.map((x)=>({label:x.name.slice(0,100),value:x.id,description:x.price+"円"})),"消す商品を選択",page,"vending-del-page:"+cat+":") },
  });
}
const vendingDeleteSelections = new Map();
async function handleVendingDelSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const picked = (d.data.values || []).filter((id) => vending.products[id]);
  if (!userId || !picked.length) { await replyInteraction(d, { content: "商品を選んでください。" }); return; }
  const prev = vendingDeleteSelections.get(userId);
  const ids = [...new Set([...(prev && prev.guildId===d.guild_id && prev.expires > Date.now() ? prev.ids.filter((id) => vending.products[id]) : []), ...picked])];
  vendingDeleteSelections.set(userId, { guildId:d.guild_id, ids, expires: Date.now() + 10 * 60 * 1000 });
  await replyInteraction(d, {
    content: "消す候補：" + ids.map((id) => vending.products[id].name).join("、") +
      "\nまだ消してないよ。他の商品も追加できます。",
    components: [{ type: 1, components: [
      { type: 2, style: 2, label: "他の商品も追加", custom_id: "vending-del-more" },
      { type: 2, style: 4, label: "この商品を消す", custom_id: "vending-del-confirm" },
      { type: 2, style: 2, label: "やめる", custom_id: "vending-del-cancel" },
    ] }],
  });
}
async function handleVendingDelConfirm(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingDeleteSelections.get(userId) : null;
  if (!sel || sel.guildId!==d.guild_id || sel.expires < Date.now() || !sel.ids.length) {
    await replyInteraction(d, { content: "期限切れだよ。もう一度選んでね。" }); return;
  }
  vendingDeleteSelections.delete(userId);
  const names = sel.ids.filter((id) => vending.products[id]).map((id) => vending.products[id].name);
  for (const id of sel.ids) delete vending.products[id];
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: "消したよ：" + names.join("、") });
}
async function handleVendingClearProducts(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const count = Object.keys(vending.products || {}).length;
  await replyInteraction(d, {
    content: "自販機の商品" + count + "個を全部消す？ 注文履歴・購入者専用・ロールは消えないよ。",
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "全部消す", custom_id: "vending-clear-confirm" },
      { type: 2, style: 2, label: "やめる", custom_id: "vending-clear-cancel" },
    ] }],
  });
}
async function handleVendingClearConfirm(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const count = Object.keys(vending.products || {}).length;
  try { if (fs.existsSync(VENDING_FILE)) fs.copyFileSync(VENDING_FILE, VENDING_FILE + ".before-clear-products-" + Date.now()); } catch (e) {}
  vending.products = {};
  if (vending.config) vending.config.permanentExcludedIds = [];
  if (!saveVending()) { await replyInteraction(d, { content: "保存に失敗したよ。" }); return; }
  await vendingRefreshPanel();
  await replyInteraction(d, { content: "自販機の商品" + count + "個を全部消したよ。" });
}
async function handleVendingDelCancel(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (userId) vendingDeleteSelections.delete(userId);
  await replyInteraction(d, { content: "削除をやめたよ。" });
}

const vendingPriceSelections = new Map();
async function handleVendingPriceOpen(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "価格変更は運営だけができるよ。" }); return; }
  const items = vendingSortedProducts(Object.values(vending.products));
  const cats = vendingSortCats([...new Set(items.map((x) => x.category || "その他"))]);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: "価格を変える商品のカテゴリを選んでね。",
      components: selectRows("vending-price-cat",cats.map(c=>({label:c,value:c})),"カテゴリを選択") },
  });
}
async function handleVendingPriceCat(d, catArg, page=0) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "価格変更は運営だけができるよ。" }); return; }
  const cat = catArg || (d.data.values || [])[0];
  const items = vendingSortedProducts(Object.values(vending.products)).filter((x) => (x.category || "その他") === cat);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: cat + "：価格を変える商品を選んでください。複数選択できるよ。",
      components: selectRowsPaged("vending-price-select",items.map((x)=>({label:x.name.slice(0,100),value:x.id,description:"現在 "+x.price+"円"})),"商品を選択",page,"vending-price-page:"+cat+":") },
  });
}
async function handleVendingPriceSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "価格変更は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const picked = (d.data.values || []).filter((id) => vending.products[id]);
  if (!userId || !picked.length) { await replyInteraction(d, { content: "商品を選んでください。" }); return; }
  const prev = vendingPriceSelections.get(userId);
  const ids = [...new Set([...(prev && prev.guildId===d.guild_id && prev.expires > Date.now() ? prev.ids.filter((id) => vending.products[id]) : []), ...picked])];
  vendingPriceSelections.set(userId, { guildId:d.guild_id, ids, expires: Date.now() + 10 * 60 * 1000 });
  await replyInteraction(d, {
    content: "価格を変える商品：" + ids.map((id) => vending.products[id].name + "（現在" + vending.products[id].price + "円）").join("、") +
      "\n他の商品も追加できます。",
    components: [{ type: 1, components: [
      { type: 2, style: 2, label: "他の商品も追加", custom_id: "vending-price-more" },
      { type: 2, style: 1, label: "価格を入力", custom_id: "vending-price-input" },
    ] }],
  });
}
async function handleVendingPriceInput(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "価格変更は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingPriceSelections.get(userId) : null;
  if (!sel || sel.guildId!==d.guild_id || sel.expires < Date.now() || !sel.ids.length) {
    await replyInteraction(d, { content: "期限切れだよ。もう一度選んでね。" }); return;
  }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 9,
    data: { custom_id: "vending-price-modal", title: "価格変更",
      components: [{ type: 1, components: [{
        type: 4, custom_id: "price",
        label: (sel.ids.length + "個の商品の新しい価格（円）").slice(0, 45),
        style: 1, required: true, max_length: 10, placeholder: "例：150",
      }] }] },
  });
}
async function handleVendingPriceModal(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "価格変更は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingPriceSelections.get(userId) : null;
  if (!sel || sel.guildId!==d.guild_id || sel.expires < Date.now()) { await replyInteraction(d, { content: "期限切れだよ。もう一度選んでね。" }); return; }
  let price = null;
  for (const row of (d.data.components || []))
    for (const c of (row.components || [])) if (c.custom_id === "price") price = Math.floor(Number(c.value));
  if (!Number.isFinite(price) || price < 0 || price > 100000) {
    await replyInteraction(d, { content: "価格は0〜100000の数字で入力してください。選択は残してあるよ。" }); return;
  }
  vendingPriceSelections.delete(userId);
  const names = [];
  for (const id of sel.ids) {
    if (!vending.products[id]) continue;
    vending.products[id].price = price;
    names.push(vending.products[id].name);
  }
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: names.length + "個を " + price + "円 に変えたよ：" + names.join("、") });
}

async function handleVendingAddOpen(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品追加は運営だけができるよ。" }); return; }
  const field = (id, label, ph, max, req) => ({ type: 1, components: [{
    type: 4, custom_id: id, label, style: 1, required: req !== false, max_length: max || 200, placeholder: ph }] });
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 9,
    data: { custom_id: "vending-add-modal", title: "商品追加",
      components: [
        field("name", "商品名", "例：〇〇", 50),
        field("version", "バージョン（省略可）", "例：1.0.0", 30, false),
        field("price", "価格（円）", "例：100", 10),
        field("category", "カテゴリ（サービス/ゲーム/アプリ/SNS/その他）", "例：アプリ", 20),
        field("delivery", "お渡し文面（省略可）", "空ならデフォルト文面", 1500, false),
      ] },
  });
}
async function handleVendingAddModal(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品追加は運営だけができるよ。" }); return; }
  const f = {};
  for (const row of (d.data.components || []))
    for (const c of (row.components || [])) f[c.custom_id] = String(c.value || "").trim();
  const price = Math.floor(Number(f.price));
  if (!f.name || !Number.isFinite(price) || price < 0 || price > 100000) {
    await replyInteraction(d, { content: "商品名と価格（0〜100000の数字）を入れてね。" }); return;
  }
  const cats = VENDING_CAT_ORDER;
  if (!cats.includes(f.category)) {
    await replyInteraction(d, { content: "カテゴリは「サービス / ゲーム / アプリ / SNS / その他」のどれかをそのまま入れてね。" }); return;
  }
  const fullName = f.version ? f.name + " " + f.version : f.name;
  let id = fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  if (!id || (vending.products[id] && vending.products[id].name !== fullName))
    id = "item-" + require("crypto").createHash("sha256").update(fullName).digest("hex").slice(0, 24);
  if (vending.products[id]) {
    await replyInteraction(d, { content: "「" + fullName + "」はもうあるよ。上書きしないように止めたから、価格変更はパネルの「価格変更」、消す時は「商品削除」を使ってね。" }); return;
  }
  vending.products[id] = { id, name: fullName, version: f.version || null, price, stock: -1,
    category: cats.includes(f.category) ? f.category : "その他",
    deliveryText: f.delivery || VENDING_DEFAULT_DELIVERY, roleId: null };
  try{const chs=await api("GET","/guilds/"+d.guild_id+"/channels"); const norm=normalizeRoleBase(f.name); const alias={"ポケモンgo":"pokemogo","youtube-music":"yt-music","discord-phoenix":"discordphoenix","twitter-x":"twitter-x"}[norm]||norm; const ch=chs.find(c=>bareChannelName(c.name)===norm||bareChannelName(c.name)===alias); if(ch){const roles=await api("GET","/guilds/"+d.guild_id+"/roles"); let role=[bareChannelName(ch.name)+"-購入者専用購入者",bareChannelName(ch.name)+"購入者専用購入者",...buyerRoleNameCandidates(f.name)].map(name=>roles.find(r=>r.name===name)).find(Boolean); if(!role) role=await api("POST","/guilds/"+d.guild_id+"/roles",{name:bareChannelName(ch.name)+"購入者専用購入者",color:0x8F8CC3,permissions:"1024"}); vending.products[id].roleId=role.id; vending.products[id].roleIdsByGuild={[d.guild_id]:role.id};}}catch(e){}
  saveVending();
  await vendingRefreshPanel();
  await replyInteraction(d, { content: "商品「" + fullName + "」を追加したよ（" + price + "円 / " + vending.products[id].category + "）。" });
}

async function handleVendingPermexOpen(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  const items = vendingSortedProducts(Object.values(vending.products));
  const cats = vendingSortCats([...new Set(items.map((x) => x.category || "その他"))]);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: "永久更新を選べなくする商品のカテゴリを選んでね。",
      components: selectRows("vending-permex-cat",cats.map(c=>({label:c,value:c})),"カテゴリを選択") },
  });
}
const vendingPermexCat = new Map();
async function handleVendingPermexCat(d, catArg, page=0) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  const cat = catArg || (d.data.values || [])[0];
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (userId) vendingPermexCat.set(userId, {cat,guildId:d.guild_id,expires:Date.now()+10*60*1000,page});
  const excluded = new Set((vending.config && vending.config.permanentExcludedIds) || []);
  const items = vendingSortedProducts(Object.values(vending.products)).filter((x) => (x.category || "その他") === cat);
  const pageItems=items.slice(page*100,page*100+100); const rows=chunkArray(pageItems,25).map((batch,i)=>({type:1,components:[{type:3,custom_id:"vending-permex-select:"+(page*4+i),placeholder:("対象外にする商品を選択"+(items.length>25?"（"+(i+1)+"/"+Math.ceil(items.length/25)+"）":"")).slice(0,150),min_values:0,max_values:batch.length,
    options:batch.map(x=>({label:x.name.slice(0,100),value:x.id,default:excluded.has(x.id)||x.name.includes("脱獄プロンプト")||x.name.includes("IPA作成")}))}]}));
  if(items.length>100) rows.push({type:1,components:[{type:2,style:2,label:"前へ",custom_id:"vending-permex-page:"+cat+":"+(page-1),disabled:page===0},{type:2,style:2,label:"次へ",custom_id:"vending-permex-page:"+cat+":"+(page+1),disabled:(page+1)*100>=items.length}]});
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: cat + "：永久更新を選べなくする商品を選んでください。表示範囲だけ更新されるよ。", components: rows },
  });
}
async function handleVendingPermexSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const state = userId ? vendingPermexCat.get(userId) : null;
  if(!state||state.guildId!==d.guild_id||state.expires<Date.now()){await replyInteraction(d,{content:"期限切れだよ。もう一度選んでね。"});return;}
  const batchIndex=Number(String(d.data.custom_id||"").split(":")[1]||0);
  const items=vendingSortedProducts(Object.values(vending.products)).filter(x=>(x.category||"その他")===state.cat);
  const batch=items.slice(batchIndex*25,batchIndex*25+25);
  if (!vending.config) vending.config = {};
  const prev = new Set(vending.config.permanentExcludedIds ||
    Object.values(vending.products).filter((x) => x.name.includes("脱獄プロンプト") || x.name.includes("IPA作成")).map((x) => x.id));
  for (const x of batch) prev.delete(x.id);
  for (const id of (d.data.values || [])) if(batch.some(x=>x.id===id)) prev.add(id);
  vending.config.permanentExcludedIds = [...prev];
  saveVending();
  await replyInteraction(d, { content: "永久更新の対象外を更新したよ（表示範囲のみ）。" });
}

async function handleVendingPermanentExcluded(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  const excludedIds = vending.config && vending.config.permanentExcludedIds;
  const items = Object.values(vending.products).filter((x) =>
    excludedIds ? excludedIds.includes(x.id)
      : x.name.includes("脱獄プロンプト") || x.name.includes("IPA作成"));
  const cats = vendingSortCats([...new Set(items.map((x) => x.category || "その他"))]);
  const body = items.length
    ? cats.map((c) => "**" + c + "**\n" + items.filter((x) => (x.category || "その他") === c)
        .map((x) => "・" + x.name).join("\n")).join("\n\n")
    : "対象外の商品はないよ。";
  await replyInteraction(d, { content: "永久更新の対象外一覧\n\n" + body });
}

function xmlEsc(t){return String(t||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
async function sendTicketScreenshotDM(channelId){
  return; // チケログ機能停止中
  try{
    const order=Object.values(vending.orders).find((o)=>o.channelId===channelId);
    if(!order||!order.userId) return;
    const msgs=await api("GET","/channels/"+channelId+"/messages?limit=100");
    const list=(Array.isArray(msgs)?msgs:[]).slice().reverse();
    const lines=[];
    for(const m of list){
      const name=(m.author&&(m.member&&m.member.nick||m.author.global_name||m.author.username))||"unknown";
      const when=m.timestamp?new Date(m.timestamp).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"}):"";
      lines.push({head:true,text:name+"  "+when});
      const body=[messageText(m),...((m.embeds||[]).map(e=>[e.title,e.description].filter(Boolean).join("\n"))),...((m.attachments||[]).map(a=>"[添付] "+a.filename))].filter(Boolean).join("\n")||"(内容なし)";
      for(const para of body.split("\n")){
        let rest=para||" ";
        while(rest.length>44){lines.push({text:rest.slice(0,44)});rest=rest.slice(44);}
        lines.push({text:rest});
      }
      lines.push({text:""});
    }
    const shown=lines.slice(-220);
    const H=90+shown.length*26+30;
    let y=80; let texts="";
    for(const l of shown){texts+='<text x="36" y="'+y+'" font-size="'+(l.head?19:18)+'" font-weight="'+(l.head?"700":"400")+'" fill="'+(l.head?"#ffffff":"#dbdee1")+'">'+xmlEsc(l.text)+"</text>";y+=26;}
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="900" height="'+H+'"><rect width="900" height="'+H+'" fill="#313338"/><text x="36" y="44" font-size="26" font-weight="700" fill="#ffffff">注文チケット #'+xmlEsc(order.id||"")+'</text><g font-family="sans-serif">'+texts+"</g></svg>";
    let fileData=svg,fileType="image/svg+xml",fileName="ticket.svg";
    try{
      const {Resvg}=require("@resvg/resvg-js");
      if(!global.__ticketFont){
        global.__ticketFont=Buffer.from(await (await fetch("https://github.com/google/fonts/raw/main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf",{signal:AbortSignal.timeout(30000)})).arrayBuffer());
      }
      const bufs=[global.__ticketFont];
      const png=new Resvg(svg.replace('font-family="sans-serif"','font-family="Noto Sans JP"'),{font:{fontBuffers:bufs,loadSystemFonts:false,defaultFontFamily:"Noto Sans JP"}}).render().asPng();
      fileData=png;fileType="image/png";fileName="ticket.png";
    }catch(e){console.error("PNG化に失敗、SVGで送ります:",e.message);}
    const dm=await api("POST","/users/@me/channels",{recipient_id:order.userId});
    const form=new FormData();
    form.append("files[0]",new Blob([fileData],{type:fileType}),fileName);
    form.append("payload_json",JSON.stringify({content:"注文チケットを閉じました。記録のスクリーンショットを送ります。\nご利用ありがとうございました。",allowed_mentions:{parse:[]}}));
    const res=await fetch(API+"/channels/"+dm.id+"/messages",{method:"POST",headers:{Authorization:"Bot "+token},body:form,signal:AbortSignal.timeout(15000)});
    if(!res.ok) console.error("チケットDM送信に失敗:",res.status);
  }catch(e){console.error("チケットDM送信に失敗:",e.message);}
}
async function handleVendingOpen(d) {
  const cfg = guildVendingConfig(d.guild_id);
  if (!cfg || !cfg.categoryId) { await replyInteraction(d, { content: "このサーバーでは自販機はまだ設定されていません。運営にご連絡ください。" }); return; }
  const uid0 = d.member && d.member.user ? d.member.user.id : null;
  let sel0 = uid0 ? vendingSelections.get(uid0) : null;
  if (sel0 && sel0.guildId && sel0.guildId !== d.guild_id) { vendingSelections.delete(uid0); sel0 = null; }
  if (sel0 && d.data && d.data.custom_id === "vending-open") {
    const inOwnOrder = uid0 && Object.values(vending.orders).some(o=>o.channelId===d.channel_id&&o.userId===uid0&&o.status!=="cancelled");
    const boundToOrder = sel0.fromChannelId && Object.values(vending.orders).some(o=>o.channelId===sel0.fromChannelId&&o.userId===uid0);
    if ((inOwnOrder && sel0.fromChannelId!==d.channel_id) || (!inOwnOrder && boundToOrder)) { vendingSelections.delete(uid0); sel0 = null; }
  }
  if (d.data && d.data.custom_id === "vending-open" && !(sel0 && sel0.payType && sel0.expires > Date.now())) {
    await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
      type: 4,
      data: vendingFlowBody({
        title: "お支払い方法を選んでください",
        desc: "PayPayマネーライトの場合は、手数料として合計金額に＋20%いただきます。",
        sections: [{ name: "支払い方法", value: "・**PayPayマネー**\n・**PayPayマネーライト（＋20%）**" }],
        rows: [{ type: 1, components: [
          { type: 2, style: 3, label: "PayPayマネー", custom_id: "vending-paytype:money" },
          { type: 2, style: 1, label: "PayPayマネーライト（＋20%）", custom_id: "vending-paytype:lite" },
        ] }] }),
    });
    return;
  }
  const lockedCat = cfg.panelChannels ? (Object.entries(cfg.panelChannels).find(([,pc]) => pc && pc.channelId === d.channel_id) || [])[0] : null;
  if (lockedCat && sel0) sel0.lockedCat = lockedCat;
  const waitingCounts = vendingWaitingCounts();
  const all = vendingSortedProducts(Object.values(vending.products)).filter((p) => (!lockedCat || p.category === lockedCat) && !VENDING_OPTION_ONLY_NAMES.has(p.name) && vendingAvailable(p, waitingCounts) > 0);
  if (!all.length) { await replyInteraction(d, { content: "買える商品がありません。" }); return; }
  const cats = vendingSortCats([...new Set(all.map((p) => p.category).filter(Boolean))]);
  if (cats.length > 1) {
    await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
      type: 4,
      data: vendingFlowBody({
        title: "カテゴリを選んでください",
        desc: "買いたい商品のカテゴリを選んでください。",
        sections: [{ name: "カテゴリ（全"+cats.length+"件）", value: cats.map((c,i)=>(i+1)+". **"+c+"**（"+all.filter(p=>p.category===c).length+"件）").join("\n") }],
        rows: selectRows("vending-cat",cats.map(c=>({label:c,value:c})),"カテゴリを選択") }),
    });
    return;
  }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: vendingFlowBody({
      title: "商品を選んでください",
      desc: "購入したい商品を選んでください。複数選択できます。",
      sections: [{ name: "商品（全"+all.length+"件）", value: vendingFlowProductSection(all, vendingShortDescription, vendingOptionLabels, (p)=>p.stock<0?null:Math.max(0,vendingAvailable(p, waitingCounts))) }],
      footer: vendingPanelTitle(lockedCat),
      rows: selectRows("vending-select",all.map((p)=>({label:p.name.slice(0,100),value:p.id,description:(p.price+"円"+(p.stock<0?"":" / 残り"+Math.max(0,vendingAvailable(p, waitingCounts)))).slice(0,100)})),"商品を選択") }),
  });
}

async function handleVendingCat(d, catArg, page=0) {
  const cat = catArg || (d.data.values || [])[0];
  const waitingCounts = vendingWaitingCounts();
  const items = vendingSortedProducts(Object.values(vending.products)).filter((p) => p.category === cat && !VENDING_OPTION_ONLY_NAMES.has(p.name) && vendingAvailable(p, waitingCounts) > 0);
  if (!items.length) { await replyInteraction(d, { content: "買える商品がありません。" }); return; }
  const pageClamped = Math.min(Math.max(page||0,0), Math.max(1,Math.ceil(items.length/100))-1);
  const pageItems = items.slice(pageClamped*100, pageClamped*100+100);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: vendingFlowBody({
      title: "商品を選んでください",
      desc: "購入したい商品を選んでください。複数選択できます。",
      sections: [{ name: "商品（全"+items.length+"件）", value: vendingFlowProductSection(pageItems, vendingShortDescription, vendingOptionLabels, (p)=>p.stock<0?null:Math.max(0,vendingAvailable(p, waitingCounts)), pageClamped*100) }],
      footer: vendingPanelTitle(cat),
      rows: selectRowsPaged("vending-select",items.map((p)=>({label:p.name.slice(0,100),value:p.id,description:(p.price+"円").slice(0,100)})),"商品を選択",page,"vending-cat-page:"+cat+":") }),
  });
}
const vendingSelections = new Map(); // userId -> { productIds, expires }
async function handleVendingSelect(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const picked = (d.data.values || []).filter((id) => vending.products[id]);
  if (!userId || !picked.length) { await replyInteraction(d, { content: "商品を選んでください。" }); return; }
  const prev0 = vendingSelections.get(userId);
  const prev = prev0 && (!prev0.guildId || prev0.guildId === d.guild_id) ? prev0 : null;
  const productIds = [...new Set([...(prev && prev.expires > Date.now()
    ? prev.productIds.filter((id) => vending.products[id]) : []), ...picked])];
  const payType = prev && prev.payType ? prev.payType : "money";
  vendingSelections.set(userId, { productIds, payType, guildId: d.guild_id, fromChannelId: prev && prev.fromChannelId, lockedCat: prev && prev.lockedCat, optionsAsked: !!(prev && prev.optionsAsked && picked.every((id) => prev.productIds.includes(id))), permanentIds: (prev && prev.permanentIds || []).filter((id) => productIds.includes(id)), couponCode: prev && prev.expires > Date.now() ? prev.couponCode : null, generation: ((prev&&prev.generation)||0)+1, checkoutId: Math.random().toString(36).slice(2,12), expires: Date.now() + 10 * 60 * 1000 });
  const sel = vendingSelections.get(userId);
  const options = vendingOptionsFor(productIds);
  const permEligible = permanentEligibleIds(sel, userId).filter((id) => !(sel.permanentIds || []).includes(id));
  if ((options.length || permEligible.length) && !(sel && sel.optionsAsked)) {
    if (sel) sel.optionsAsked = true;
    const baseOf = (p) => (productIds.map((id)=>vending.products[id]).find((b)=>(VENDING_OPTION_NAMES[b.name]||[]).includes(p.name))||{}).name;
    const optionLines = [
      ...options.map((p) => "・"+vendingOptionShortLabel(baseOf(p), p.name)+"（+"+vendingPanelPriceText(p.price)+"）"),
      ...permEligible.map((id) => "・"+vending.products[id].name+" 永久更新（+"+vendingPanelPriceText(Math.round(vending.products[id].price * 2.5))+"）"),
    ];
    await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
      type: 4,
      data: vendingFlowBody({
        title: "オプションを選んでください",
        desc: "オプションを付けますか？付けるものを選んでください（複数選択できます）。付けない場合は「付けない」を押してください。" +
          (options.some((p) => vendingExclusiveOptionGroups().some((g) => g.includes(p.name))) ? "\n※プラン・個数の変更オプションは、同じ商品につき1つだけ選べます（複数選んだ場合は最初の1つだけ付けます）。" : ""),
        sections: [
          { name: "商品", value: productIds.map((id) => "**"+vending.products[id].name+"**\n価格\n**"+vendingPanelPriceText(vending.products[id].price)+"**").join("\n") },
          { name: "オプション", value: optionLines.join("\n") },
        ],
        footer: vendingPanelTitle(sel.lockedCat),
        rows: [
          { type: 1, components: [{ type: 3, custom_id: "vending-option-select", placeholder: "オプションを選んでください（複数選択できます）", min_values: 1, max_values: Math.min(25, options.length + permEligible.length),
            options: [...options.map((p) => ({ label: vendingOptionShortLabel(baseOf(p), p.name).slice(0, 100), value: p.id, description: ("+" + p.price + "円").slice(0, 100) })), ...permEligible.map((id) => ({ label: (vending.products[id].name + " 永久更新").slice(0, 100), value: "perm:" + id, description: "永久更新 +" + Math.round(vending.products[id].price * 2.5) + "円（商品価格の250%）" }))].slice(0, 25) }] },
          { type: 1, components: [{ type: 2, style: 2, label: "付けない", custom_id: "vending-option-skip" }] },
        ] }),
    });
    return;
  }
  await showVendingCart(d, userId);
}
async function showVendingCart(d, userId) {
  const sel = vendingSelections.get(userId);
  if (!sel || !sel.productIds.length) { await replyInteraction(d, { content: "カートが空です。" }); return; }
  const productIds = sel.productIds;
  const payType = sel.payType || "money";
  const baseTotal = productIds.reduce((sum, id) => sum + vending.products[id].price, 0) + (sel.permanentIds || []).filter((id) => productIds.includes(id)).reduce((sum, id) => sum + Math.round(vending.products[id].price * 2.5), 0);
  const grossTotal = payType === "lite" ? Math.ceil(baseTotal * 1.2) : baseTotal;
  const coupon = sel.couponCode ? usableCoupon(sel.couponCode) : null;
  if(sel.couponCode && !coupon) sel.couponCode=null;
  const discount = couponDiscountAmount(grossTotal, coupon);
  const total = grossTotal - discount;
  const cartLines = productIds.map((id,i) => (i+1)+". **"+vending.products[id].name+"** — **"+vendingPanelPriceText(vending.products[id].price)+"**");
  for (const id of (sel.permanentIds || []).filter((id) => productIds.includes(id))) {
    cartLines.push("・**"+vending.products[id].name+" 永久更新** — **"+vendingPanelPriceText(Math.round(vending.products[id].price * 2.5))+"**");
  }
  if (coupon) cartLines.push("・**クーポン（"+couponLabel(coupon)+"）**：-"+discount.toLocaleString("ja-JP")+"円");
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: vendingFlowBody({
      title: "カートの確認",
      desc: "他の商品も追加できます。よければ「購入手続きへ」を押してください。",
      sections: [
        { name: "商品", value: cartLines.join("\n") },
        { name: "合計（1個ずつ）", value: "**"+total.toLocaleString("ja-JP")+"円**"+(payType === "lite" ? "（マネーライト＋20%）" : "（マネー）") },
      ],
      footer: vendingPanelTitle(sel.lockedCat),
      rows: [{ type: 1, components: [
        { type: 2, style: 2, label: "他の商品も追加", custom_id: "vending-more" },
        { type: 2, style: 1, label: "購入手続きへ", custom_id: "vending-checkout" },
        { type: 2, style: 2, label: sel.couponCode ? "クーポンを外す" : "クーポンを使う", custom_id: sel.couponCode ? "vending-coupon-remove" : "vending-coupon-open" },
        { type: 2, style: 4, label: "カートを空にする", custom_id: "vending-cart-clear" },
      ] }] }),
  });
}
async function handleVendingCouponOpen(d){
  const userId=d.member&&d.member.user?d.member.user.id:null;
  const sel=userId?vendingSelections.get(userId):null;
  if(!sel||sel.expires<Date.now()){ await replyInteraction(d,{content:"カートの有効期限が切れました。もう一度「購入」から選んでください。"}); return; }
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"vending-coupon-modal",title:"クーポンコード入力",components:[modalField("code","クーポンコード","DEV-XXXXXXXXXXXX",30)]}});
}
async function handleVendingCouponModal(d){
  const userId=d.member&&d.member.user?d.member.user.id:null;
  const sel=userId?vendingSelections.get(userId):null;
  if(!sel||sel.expires<Date.now()||(sel.guildId&&sel.guildId!==d.guild_id)){ await replyInteraction(d,{content:"カートの有効期限が切れました。もう一度「購入」から選んでください。"}); return; }
  const f={}; for(const row of d.data.components||[]) for(const c of row.components||[]) f[c.custom_id]=String(c.value||"").trim();
  const code=normalizeCouponCode(f.code);
  if(!usableCoupon(code)){ await replyInteraction(d,{content:couponUnavailableMessage(code)}); return; }
  sel.couponCode=code; sel.expires=Date.now()+10*60*1000;
  await showVendingCart(d,userId);
}
async function handleVendingOptionSelect(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id)) { await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return; }
  const allowed = new Set(vendingOptionsFor(sel.productIds).map((p) => p.id));
  const permAllowed = new Set(permanentEligibleIds(sel, userId));
  sel.permanentIds = [...new Set([...(sel.permanentIds || []), ...(d.data.values || []).filter((v) => String(v).startsWith("perm:")).map((v) => String(v).slice(5)).filter((id) => permAllowed.has(id))])];
  sel.productIds = vendingApplyExclusiveOptions(sel.productIds, (d.data.values || []).filter((id) => allowed.has(id)));
  sel.expires = Date.now() + 10 * 60 * 1000;
  await showVendingCart(d, userId);
}
async function handleVendingOptionSkip(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id)) { await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return; }
  sel.expires = Date.now() + 10 * 60 * 1000;
  await showVendingCart(d, userId);
}
async function openQtyModal(d, sel, offset){
  const batch=sel.productIds.slice(offset,offset+4);
  const qtyFields=batch.map((id,i)=>({type:1,components:[{type:4,custom_id:"qty_"+(offset+i),
    label:(vending.products[id].name+"（"+vending.products[id].price+"円）の個数").slice(0,45),
    style:1,required:true,value:String((sel.quantities&&sel.quantities[offset+i])||1),max_length:2}]}));
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"vending-qty-modal:"+(sel.generation||0)+":"+offset,title:"個数の確認"+(sel.productIds.length>4?"（"+(Math.floor(offset/4)+1)+"/"+Math.ceil(sel.productIds.length/4)+"）":""),components:qtyFields}});
}
async function handleVendingCheckout(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id) || !sel.productIds.length) {
    await replyInteraction(d, { content: "カートが空です。もう一度「購入」から選んでください。" }); return;
  }
  sel.productIds = sel.productIds.filter((id) => vending.products[id]);
  if (!sel.productIds.length) { vendingSelections.delete(userId); await replyInteraction(d,{content:"カートの商品がなくなりました。もう一度「購入」から選び直してください。"}); return; }
  sel.quantities=[]; sel.permanentIds=(sel.permanentIds||[]).filter((id)=>sel.productIds.includes(id)); sel.permanentConfirmed=false;
  await openQtyModal(d,sel,0);
}

function alreadyPermanentIds(userId, fromChannelId) {
  const ids = new Set();
  for (const o of Object.values(vending.orders || {})) {
    if (o.userId !== userId || o.isTest) continue;
    if (o.status === "paid" || o.everPaid || o.status==="waiting" || o.status==="confirming")
      for (const id of o.permanentIds || []) ids.add(id);
  }
  return ids;
}
function vendingPermanentFee(sel) {
  return (sel.permanentIds || []).reduce((sum, id) => {
    const i = sel.productIds.indexOf(id);
    return sum + Math.round((i >= 0 ? sel.unitPrices[i] : (vending.products[id] || {}).price || 0) * 2.5);
  }, 0);
}
function vendingGrossTotal(sel) {
  const base = sel.productIds.reduce((sum, id, i) => sum + sel.unitPrices[i] * sel.quantities[i], 0) + vendingPermanentFee(sel);
  return sel.payType === "lite" ? Math.ceil(base * 1.2) : base;
}
function vendingOrderTotal(sel) {
  const gross=vendingGrossTotal(sel);
  const coupon=sel.couponCode?usableCoupon(sel.couponCode):null;
  return gross-couponDiscountAmount(gross,coupon);
}
async function vendingFinalConfirm(d, sel) {
  const uidF=d.member&&d.member.user?d.member.user.id:null;
  const countsF=vendingWaitingCounts(sel.checkoutId);
  const short=sel.productIds.filter((id,i)=>!vending.products[id]||vendingAvailable(vending.products[id],countsF)<sel.quantities[i]);
  if(short.length){ await replyInteraction(d,{content:"売り切れた商品が含まれているため、入金する前に止めました。もう一度選び直してください。"}); return; }
  const eligF=new Set(permanentEligibleIds(sel,uidF));
  if((sel.permanentIds||[]).some(id=>!eligF.has(id))){ await replyInteraction(d,{content:"永久更新の対象が変わったため、入金する前に止めました。もう一度「購入」からやり直してください。"}); return; }
  if(sel.checkoutId) stockReservations.set(sel.checkoutId,{items:sel.productIds.map((id,i)=>({id,qty:sel.quantities[i]})),expires:Date.now()+10*60*1000});
  const total = vendingOrderTotal(sel);
  const grossTotal = vendingGrossTotal(sel);
  const couponF = sel.couponCode ? usableCoupon(sel.couponCode) : null;
  if(sel.couponCode && !couponF){ sel.couponCode=null; await replyInteraction(d,{content:"クーポンが使えなくなりました。金額が変わるので、もう一度カートをご確認ください。"}); return; }
  const cfg=guildVendingConfig(d.guild_id)||{};
  const paymentText=cfg.paymentText && /https?:\/\//.test(cfg.paymentText) ? cfg.paymentText : "";
  if(total>0 && !paymentText){ await replyInteraction(d,{content:"支払いリンクが未設定のため、入金する前に止めました。運営にご連絡ください。"}); return; }
  const lines=sel.productIds.map((id,i)=>"**"+vending.products[id].name+"** ×"+sel.quantities[i]+"："+(sel.unitPrices[i]*sel.quantities[i]).toLocaleString("ja-JP")+"円（単価"+sel.unitPrices[i].toLocaleString("ja-JP")+"円）");
  for(const id of sel.permanentIds||[]){const i=sel.productIds.indexOf(id); lines.push("**"+vending.products[id].name+" 永久更新**："+Math.round(sel.unitPrices[i]*2.5).toLocaleString("ja-JP")+"円（商品価格の250%）");}
  if(couponF) lines.push("**クーポン（"+couponLabel(couponF)+"）**：-"+(grossTotal-total).toLocaleString("ja-JP")+"円");
  let detail="",shownLines=0;
  for(const line of lines){
    if(detail&&detail.length+line.length+1>1700) break;
    detail+=(detail?"\n":"")+line; shownLines++;
  }
  if(shownLines<lines.length) detail+="\n…（明細が多いため一部省略）";
  const payUrl=paypayUrlFromText(paymentText);
  sel.permanentConfirmed=true; sel.expires=Date.now()+30*60*1000;
  await replyInteraction(d,vendingFlowBody({
    title:"合計の確認",
    desc: total===0 ? "注文内容を確認してください。" : "下のPayPayリンクから合計金額をお支払いください。\n支払い方法に合わせてボタンを押してください。",
    sections:[
      {name:"商品",value:detail},
      {name:"💰 PayPayでお支払い",value:vendingPaymentSectionText({total,payType:sel.payType,paymentText,couponDiscount:grossTotal-total})},
    ],
    footer:vendingPanelTitle(sel.lockedCat),
    rows:[{type:1,components:[
      ...(total>0&&payUrl?[vendingPaypayLinkButton(payUrl)]:[]),
      {type:2,style:3,label:"支払い完了",custom_id:"vending-pay-open"},
      {type:2,style:4,label:"カートを空にする",custom_id:"vending-cart-clear"},
    ]}]}));
}

function permanentEligibleIds(sel,userId){
  const excludedIds=vending.config&&vending.config.permanentExcludedIds;
  const already=alreadyPermanentIds(userId,sel.fromChannelId);
  return sel.productIds.filter(id=>{
    if(already.has(id)||!vending.products[id]) return false;
    if(excludedIds) return !excludedIds.includes(id);
    const n=vending.products[id].name; return !n.includes("脱獄プロンプト")&&!n.includes("IPA作成");
  });
}
async function showPermanentBatch(d,sel,userId){
  const eligibleAll=permanentEligibleIds(sel,userId);
  const offset=sel.permanentOffset||0;
  const eligible=eligibleAll.slice(offset,offset+25);
  if(!eligible.length){ await vendingFinalConfirm(d,sel); return; }
  await replyInteraction(d,vendingFlowBody({
    title:"永久更新を買いますか？"+(eligibleAll.length>25?"（"+(Math.floor(offset/25)+1)+"/"+Math.ceil(eligibleAll.length/25)+"）":""),
    desc:"商品価格の250%を追加でお支払いいただくと、その商品のアップデートが永久無料になります。\n買う商品を選んでください。買わない場合は「買わない」を押してください。",
    sections:[{name:"オプション",value:eligible.map(id=>{const i=sel.productIds.indexOf(id);return "・"+vending.products[id].name+" 永久更新（+"+vendingPanelPriceText(Math.round(sel.unitPrices[i]*2.5))+"）";}).join("\n")}],
    footer:vendingPanelTitle(sel.lockedCat),
    rows:[
      {type:1,components:[{type:3,custom_id:"vending-permanent-select",placeholder:"永久更新を買う商品を選択",min_values:1,max_values:eligible.length,
        options:eligible.map(id=>{const i=sel.productIds.indexOf(id);return{label:vending.products[id].name.slice(0,100),value:id,description:"永久更新 +"+Math.round(sel.unitPrices[i]*2.5)+"円"};})}]},
      {type:1,components:[{type:2,style:2,label:"買わない",custom_id:"vending-permanent-skip"}]},
    ]}));
}
async function handleVendingPermanentSelect(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id)) { await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return; }
  const eligibleNow = new Set(permanentEligibleIds(sel, userId));
  sel.permanentIds=[...new Set([...(sel.permanentIds||[]),...(d.data.values||[]).filter(id=>eligibleNow.has(id))])];
  sel.permanentOffset=(sel.permanentOffset||0)+25; sel.expires=Date.now()+10*60*1000;
  await showPermanentBatch(d,sel,userId);
}
async function handleVendingPermanentSkip(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id)) { await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return; }
  sel.permanentOffset=(sel.permanentOffset||0)+25; sel.expires=Date.now()+10*60*1000;
  await showPermanentBatch(d,sel,userId);
}
async function handleVendingQtyModal(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  const parts=String(d.data.custom_id||"").split(":");
  const gen=Number(parts[1]||0), offset=Number(parts[2]||0);
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id) || !sel.productIds.length || (parts.length>1 && gen!==(sel.generation||0))) {
    await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return;
  }
  const fields={};
  for(const row of d.data.components||[]) for(const c of row.components||[]) fields[c.custom_id]=c.value;
  if(!Array.isArray(sel.quantities)) sel.quantities=[];
  for(let i=offset;i<Math.min(offset+4,sel.productIds.length);i++){
    const p=vending.products[sel.productIds[i]];
    if(!p){await replyInteraction(d,{content:"カートの商品がなくなりました。もう一度「購入」から選び直してください。"});return;}
    const raw=String(fields["qty_"+i]||"").trim();
    if(!/^\d{1,2}$/.test(raw)||Number(raw)<1){await replyInteraction(d,{content:"「"+p.name+"」の個数は1〜99の数字で入力してください。カートは残してあります。"});return;}
    sel.quantities[i]=Number(raw);
  }
  sel.expires=Date.now()+10*60*1000;
  if(offset+4<sel.productIds.length){ await openQtyModal(d,sel,offset+4); return; }
  sel.unitPrices=sel.productIds.map(id=>vending.products[id].price);
  sel.permanentIds=(sel.permanentIds||[]).filter(id=>sel.productIds.includes(id));
  await vendingFinalConfirm(d,sel);
}
async function handleVendingPayOpen(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id) || !sel.quantities || sel.quantities.length!==sel.productIds.length || !sel.unitPrices || !sel.permanentConfirmed) {
    await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return;
  }
  const total = vendingOrderTotal(sel);
  sel.expires=Date.now()+30*60*1000;
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 9,
    data: { custom_id: "vending-pay-modal:"+(sel.generation||0)+":"+(sel.checkoutId||""), title: "お支払い",
      components: [{ type: 1, components: [{
        type: 4, custom_id: "paypay_link",
        label: ("あなたのPayPayのIDまたは名前（合計 " + total + "円）").slice(0, 45),
        style: 1, required: true, max_length: 500,
        placeholder: "あなたのPayPayのIDまたは名前を入力",
      }] }] },
  });
}
// 実績ログにはSNS拡散の対象URLを出さない（対象URLはチケット内だけ）。
// ログ投稿の入口で必ず落とすことで、呼び出し側で明細をそのまま渡しても漏れない。
// 明細形式は「対象URL：<URL>／区分：…」で、URL内に全角スラッシュがあっても
// 最後の「／区分：」まで落とす。ラベルなしのURL（実績フォームの感想等への
// 貼り付け）もログには出さない。ログに正規のURLを載せる用途はない。
function sanitizeVendingLogText(value){
  return String(value==null?"":value)
    .replace(/対象URL：.*／(?=区分：)/g,"")
    .replace(/対象URL：[^\n]*/g,"対象URL：（チケット内のみ）")
    .replace(/https?:\/\/\S+/gi,"[URL]")
    .replace(/\b(?:www\.)?(?:instagram|tiktok|twitter|x|youtube|threads|facebook)\.(?:com|net)(?:\/\S*)?/gi,"[URL]")
    .replace(/\byoutu\.be(?:\/\S*)?/gi,"[URL]");
}
// ログに残してよい画像URLはDiscord公式CDNのアバターだけ（実績報告フォームの
// 投稿者アバター表示用）。それ以外の画像・リンクURLは対象URL漏れになり得るので落とす。
function isDiscordAvatarUrl(url){
  return /^https:\/\/cdn\.discordapp\.com\/(?:avatars\/\d+\/[A-Za-z0-9_.-]+|embed\/avatars\/\d+\.png)(?:\?[A-Za-z0-9=&_-]+)?$/.test(String(url||""));
}
function sanitizeVendingLogBody(body){
  const copy=JSON.parse(JSON.stringify(body||{}));
  // content・embed（author/footer/fields含む）・components まで全文字列を落とす。
  // thumbnail/image/video/media（V2のThumbnail）のurlとicon_urlは、
  // cdn.discordapp.comのアバターURLの時だけ残し、それ以外は外す。
  const walk=(node,key)=>{
    if(typeof node==="string"){
      if(key==="icon_url"&&isDiscordAvatarUrl(node)) return node;
      return sanitizeVendingLogText(node);
    }
    if(Array.isArray(node)) return node.map((x)=>walk(x,key));
    if(node&&typeof node==="object"){
      for(const k of Object.keys(node)){
        if(k==="url"&&(key==="thumbnail"||key==="image"||key==="video"||key==="media")&&isDiscordAvatarUrl(node[k])) continue;
        // author.url・リンクボタンのurl・アバター以外の画像url等は対象URLへのリンクになり得るので外す
        if(k==="url"){ delete node[k]; continue; }
        node[k]=walk(node[k],k);
      }
    }
    return node;
  };
  return walk(copy,"");
}
// 実績パネルのリンクボタン（dev-bot自販機実績の「自販機を見る」と同じ形：
// 枠の中、区切り線の後ろにリンクボタン1つ）。ボタンURLは許可した2種類だけに
// 限る（公式サイト／本店・2号店のチャンネル）。呼び出し側や明細にSNS対象URL等が
// 紛れていても、ボタンURLには絶対に入らない。
function vendingLogLinkButton(link){
  if(!link||typeof link!=="object") return null;
  const label=String(link.label||""), url=String(link.url||"");
  const siteOk=label==="公式サイトを見る"&&url===WEB_ORDER_SITE_ORIGIN+"/";
  const channelOk=label==="自販機を見る"
    &&new RegExp("^https://discord\\.com/channels/("+SHOP_GUILD_IDS.join("|")+")/\\d{15,20}$").test(url);
  if(!siteOk&&!channelOk) return null;
  return {type:1,components:[{type:2,style:5,label,url}]};
}
function vendingLogSiteLink(){ return {label:"公式サイトを見る",url:WEB_ORDER_SITE_ORIGIN+"/"}; }
function vendingLogChannelLink(guildId,channelId,cfg){
  const gid=String(guildId||""), cid=String(channelId||"");
  if(!isShopGuild(gid)||!/^\d{15,20}$/.test(cid)) return null;
  if(cfg&&String(cfg.logChannelId||"")===cid) return null; // 実績チャンネル自身へは飛ばさない
  if(isDeadPanelChannel(cid)) return null;
  return {label:"自販機を見る",url:"https://discord.com/channels/"+gid+"/"+cid};
}
// リンク先は、その店で買える場所にする。
// 公式サイト注文は公式サイト、SNS拡散はその店のSNS拡散自販機チャンネル、
// 通常・追加・キャンセルは買われたカテゴリの自販機チャンネル（hint.categories）
// →全体自販機パネル（panelChannelId）の順。特定できない時は公式サイト。
// hint.channelIdは、既知のパネルチャンネルの時だけ受け付ける（注文チケット等の
// 非公開チャンネルへのリンクを実績へ出さない）。
function vendingLogLinkFor(sourceGuildId,title,cfg,smmPanel,hint){
  const gid=String(sourceGuildId||""), t=String(title||""), h=hint&&typeof hint==="object"?hint:{};
  if(h.site||t.includes("公式サイト")) return vendingLogSiteLink();
  if(h.smm||t.includes("SNS拡散")){
    return vendingLogChannelLink(gid,smmPanel&&smmPanel.channelId,cfg)||vendingLogSiteLink();
  }
  const panelChannels=(cfg&&cfg.panelChannels&&typeof cfg.panelChannels==="object")?cfg.panelChannels:{};
  const knownChannelIds=new Set([cfg&&cfg.panelChannelId,
    ...Object.values(panelChannels).map(pc=>pc&&pc.channelId),
    smmPanel&&smmPanel.channelId].filter(Boolean).map(String));
  if(h.channelId&&knownChannelIds.has(String(h.channelId))){
    const byChannel=vendingLogChannelLink(gid,h.channelId,cfg);
    if(byChannel) return byChannel;
  }
  for(const cat of (Array.isArray(h.categories)?h.categories:[])){
    const pc=panelChannels[String(cat||"")];
    const byCat=vendingLogChannelLink(gid,pc&&pc.channelId,cfg);
    if(byCat) return byCat;
  }
  return vendingLogChannelLink(gid,cfg&&cfg.panelChannelId,cfg)||vendingLogSiteLink();
}
// 実績ログ（Embed形式）を枠入りパネル（Components V2 Container）へ変換する。
// 卵の卵でdev-botが出している自販機実績と同じ形：見出し・区切り線・本文行、
// 合計／価格は一番下で太字。title・fields・color・timestamp・thumbnailは落とさない。
// 枠の中の最後に、区切り線＋リンクボタン（自販機を見る／公式サイトを見る）を入れる。
// link省略時は公式サイト、link=nullの時だけボタンなし。
// 既にV2形式のbodyは本文そのまま通し、ボタンだけ末尾へ足す（重複させない）。
// 入口で必ずsanitizeし、対象URLは残さない（sanitizeはリンクボタンのurlも外すため、
// ボタンはsanitizeの後で、許可リストを通したものだけを付ける）。
function vendingLogPanelBody(body,link){
  body=sanitizeVendingLogBody(body);
  const linkRow=vendingLogLinkButton(link===undefined?vendingLogSiteLink():link);
  if(((Number(body.flags)||0)&COMPONENTS_V2_FLAG)&&Array.isArray(body.components)&&body.components.length){
    const container=body.components.find(c=>c&&c.type===17&&Array.isArray(c.components));
    if(container){
      // sanitizeでurlが外れたリンクボタンはDiscordが弾くので、行ごと外してから付け直す
      container.components=container.components.map(c=>{
        if(c&&c.type===1&&Array.isArray(c.components)){
          const kept=c.components.filter(b=>!(b&&b.type===2&&b.style===5&&!b.url));
          return kept.length?{...c,components:kept}:null;
        }
        return c;
      }).filter(Boolean);
      while(container.components.length&&container.components[container.components.length-1].type===14)
        container.components.pop();
    }
    if(linkRow&&container){
      const already=container.components.some(c=>c&&c.type===1&&Array.isArray(c.components)
        &&c.components.some(b=>b&&b.type===2&&b.style===5&&b.url===linkRow.components[0].url));
      if(!already){
        if(container.components.length) container.components.push({type:14,divider:true,spacing:1});
        container.components.push(linkRow);
      }
    }
    return body;
  }
  const embeds=Array.isArray(body.embeds)?body.embeds.filter(e=>e&&typeof e==="object"):[];
  const chunks=[];
  if(body.content) chunks.push(String(body.content));
  let accentColor=null;
  const priceField=/合計|価格|金額|料金/;
  for(const embed of embeds){
    if(accentColor==null&&Number.isInteger(embed.color)) accentColor=embed.color;
    if(chunks.length) chunks.push({separator:true});
    const title=String(embed.title||"").trim();
    if(title){
      // キャンセル系と、既に絵文字で始まる見出し（実績報告フォーム）には🏆を付けない
      const trophy=(/キャンセル/.test(title)||/^[^0-9A-Za-z\u3040-\u30ff\u3400-\u9fff]/.test(title))?"":"🏆 ";
      chunks.push("## "+trophy+title);
    }
    const lines=[];
    if(embed.author&&embed.author.name) lines.push(String(embed.author.name));
    if(embed.description) lines.push(String(embed.description));
    for(const f of (Array.isArray(embed.fields)?embed.fields:[])){
      if(!f) continue;
      const name=String(f.name==null?"":f.name), rawValue=String(f.value==null?"":f.value);
      let value=rawValue;
      const trimmed=value.trim();
      if(priceField.test(name)&&trimmed&&!(trimmed.startsWith("**")&&trimmed.endsWith("**"))) value="**"+trimmed+"**";
      // 明細（複数行）はそのまま出し、見出し行だけ「商品：」で分ける
      lines.push(value.includes("\n")?name+"：\n"+value:name+"："+value);
    }
    if(embed.footer&&embed.footer.text) lines.push("-# "+String(embed.footer.text));
    if(embed.timestamp){
      const at=new Date(embed.timestamp);
      if(!Number.isNaN(at.getTime())){
        const jst=new Date(at.getTime()+9*3600*1000), pad=n=>String(n).padStart(2,"0");
        lines.push("-# "+jst.getUTCFullYear()+"/"+pad(jst.getUTCMonth()+1)+"/"+pad(jst.getUTCDate())+" "+pad(jst.getUTCHours())+":"+pad(jst.getUTCMinutes()));
      } else lines.push("-# "+String(embed.timestamp));
    }
    const thumbUrl=embed.thumbnail&&isDiscordAvatarUrl(embed.thumbnail.url)?String(embed.thumbnail.url):null;
    if(lines.length||thumbUrl){
      chunks.push({separator:true});
      // TextDisplayの上限に収まるよう行単位で分ける。アバターは先頭のSectionに付ける
      const parts=[]; let part="";
      for(const line of lines){
        if(part&&part.length+1+line.length>3500){ parts.push(part); part=line; }
        else part=part?part+"\n"+line:line;
      }
      if(part||!parts.length) parts.push(part);
      parts.forEach((p,i)=>{ chunks.push(i===0&&thumbUrl?{section:p,thumbnailUrl:thumbUrl}:p); });
    }
  }
  if(!chunks.length) chunks.push("## 🏆 自販機ログ");
  // panelContainerBodyが本文とボタン行の間に区切り線を入れる（dev-botと同じ形）
  return panelContainerBody(chunks,linkRow?[linkRow]:[],{accentColor:accentColor==null?PANEL_ACCENT_COLOR:accentColor,allowed_mentions:{parse:[]}});
}
// 実績は買われた鯖の実績チャンネルだけへ出す（本店の分は本店、2号店の分は2号店）。
// 買われた鯖が不明な分は、別の鯖の実績へは出さない。
// 例外は実績記入フォームで書かれた実績だけ（2027-01-02本人決定）：
// どちらで書いても本店・2号店の両方の実績へ同じ内容を出し、
// 実績数は重なりを引いて1件で数えるので両店とも同じ数になる。
function vendingLogTargetChannelIds(sourceGuildId, guilds){
  if(!isShopGuild(sourceGuildId)) return []; // 実績は買われた店の固定先だけ。別先へのフォールバック投稿はしない
  const cfg=guilds?guilds[String(sourceGuildId)]:null;
  return cfg&&cfg.logChannelId?[String(cfg.logChannelId)]:[];
}
function jissekiFormTargets(sourceGuildId, guilds){
  if(!isShopGuild(sourceGuildId)) return [];
  const targets=[],seen=new Set();
  for(const gid of SHOP_GUILD_IDS){
    const cfg=guilds?guilds[String(gid)]:null;
    const cid=cfg&&cfg.logChannelId?String(cfg.logChannelId):null;
    targets.push({guildId:String(gid),channelId:cid&&!seen.has(cid)?cid:null});
    if(cid) seen.add(cid);
  }
  return targets;
}
// 実績投稿に失敗したら本人へDMで知らせる（2027-01-02点検アンケート11件目）。
// 実績は固定先だけに出し、別先へフォールバック投稿はしない（既存決定のまま）。
// 通知には鯖名・商品名・失敗理由の概要だけを入れ、認証情報やSNS対象URLは
// 実績ログと同じ除去（sanitizeVendingLogText）を通してから出す。
// 同じチャンネル＋同じ理由の失敗は1時間に1回だけ通知し、大量DMを防ぐ。
const VENDING_LOG_FAILURE_NOTIFY_USER_ID="1539610672558510241";
const vendingLogFailureNotifiedAt=new Map();
function vendingLogFailureProductName(body){
  const embed=(body&&Array.isArray(body.embeds)&&body.embeds[0])||{};
  const fields=Array.isArray(embed.fields)?embed.fields:[];
  const productField=fields.find(f=>f&&/商品/.test(String(f.name||"")));
  const raw=productField?String(productField.value||""):String(embed.title||"");
  const cleaned=sanitizeVendingLogText(raw).replace(/\*\*/g,"").trim();
  return cleaned?cleaned.slice(0,300):"（商品名不明）";
}
function vendingLogFailureReason(error){
  const text=String((error&&error.message)||error||"");
  if(text==="missing") return {key:"missing",label:"実績の固定先チャンネルが未設定です"};
  if(/-> 404\b/.test(text)) return {key:"404",label:"固定先チャンネルが見つかりません（消えている可能性があります）"};
  if(/-> 403\b/.test(text)) return {key:"403",label:"固定先チャンネルへ投稿する権限がありません"};
  if(/-> 429\b/.test(text)) return {key:"429",label:"レート制限で投稿できませんでした"};
  const status=(text.match(/-> (\d{3})\b/)||[])[1];
  const detail=sanitizeVendingLogText(text).replace(/\s+/g," ").trim().slice(0,200);
  return {key:status||"other",label:detail||"不明なエラー"};
}
function vendingLogFailureNoticeText(info){
  return ["⚠️ 実績の投稿に失敗しました",
    "- 店："+sanitizeVendingLogText(info.storeName||"店舗"),
    "- 商品："+sanitizeVendingLogText(info.productName||"（商品名不明）"),
    "- 投稿先："+(info.channelId?"<#"+info.channelId+">（"+info.channelId+"）":"未設定"),
    "- 理由："+sanitizeVendingLogText(info.reasonLabel||"不明なエラー"),
    "投稿できなかった店の分は、別のチャンネルへは投稿していません。固定先チャンネルを確認してください。",
    "同じチャンネル・同じ理由の失敗通知は1時間に1回までに抑えています。"].join("\n");
}
function vendingLogFailureNotifyDue(key,now,store){
  const intervalMs=60*60*1000; // 同じチャンネル＋同じ理由は1時間に1回まで
  const at=store.get(key);
  if(at&&now-at<intervalMs) return false;
  store.set(key,now);
  // 古い記録が溜まらないよう、期限切れはついでに掃除する
  for(const [k,v] of store) if(now-v>=intervalMs) store.delete(k);
  return true;
}
async function notifyVendingLogFailure(sourceGuildId,channelId,productName,error){
  try{
    const reason=vendingLogFailureReason(error);
    const key=String(channelId||("未設定:"+String(sourceGuildId||"")))+":"+reason.key;
    if(!vendingLogFailureNotifyDue(key,Date.now(),vendingLogFailureNotifiedAt)) return;
    const content=vendingLogFailureNoticeText({storeName:storeNameFor(sourceGuildId),
      productName,channelId,reasonLabel:reason.label});
    const dm=await api("POST","/users/@me/channels",{recipient_id:VENDING_LOG_FAILURE_NOTIFY_USER_ID});
    await api("POST","/channels/"+dm.id+"/messages",{content,allowed_mentions:{parse:[]}});
  }catch(e){ console.error("実績投稿失敗の本人DM通知に失敗:",e.message); }
}
async function postVendingLogAll(body, sourceGuildId, hint, options){
  normalizeVending();
  const title=((body&&Array.isArray(body.embeds)&&body.embeds[0]&&body.embeds[0].title)||"");
  const productName=vendingLogFailureProductName(body);
  const mirrorBothStores=!!(options&&options.mirrorBothStores);
  const targets=mirrorBothStores
    ? jissekiFormTargets(sourceGuildId, vending.guilds)
    : vendingLogTargetChannelIds(sourceGuildId, vending.guilds)
        .map(cid=>({guildId:String(sourceGuildId),channelId:cid}));
  if(!targets.length){
    // 買われた鯖が不明な分は出さない既存決定のまま。本店・2号店で固定先が
    // 未設定の時だけ、投稿できていないことを本人へ知らせる。
    if(isShopGuild(sourceGuildId))
      await notifyVendingLogFailure(sourceGuildId,null,productName,new Error("missing"));
    return;
  }
  await Promise.all(targets.map(async (target) => {
    if(!target.channelId){
      await notifyVendingLogFailure(target.guildId,null,productName,new Error("missing"));
      return;
    }
    const cfg=vending.guilds[target.guildId]||null;
    const smmPanel=(vending.config&&vending.config.smm&&vending.config.smm.panels
      &&vending.config.smm.panels[target.guildId])||null;
    let targetBody;
    try{
      // リンクボタンは投稿先の店の自販機へ向ける（本文・店舗表記は書かれた店のまま）
      targetBody=vendingLogPanelBody(body,vendingLogLinkFor(target.guildId,title,cfg,smmPanel,hint));
    }catch(e){
      console.error("ログ投稿本文の作成に失敗",e.message);
      await notifyVendingLogFailure(target.guildId,target.channelId,productName,e);
      if(!mirrorBothStores) throw e;
      return;
    }
    try{ await api("POST","/channels/"+target.channelId+"/messages",{...targetBody,allowed_mentions:{parse:[]}}); }
    catch(e){ console.error("ログ投稿失敗",target.channelId,e.message);
      await notifyVendingLogFailure(target.guildId,target.channelId,productName,e); }
  }));
}
function snapshotEntry(e){return{id:e.p.id,name:e.p.name,price:e.price,qty:e.qty,deliveryText:e.p.deliveryText,roleId:e.p.roleId,roleIdsByGuild:e.p.roleIdsByGuild||{}};}
async function handleVendingPayModal(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  const parts=String(d.data.custom_id||"").split(":");
  if (!sel || sel.expires < Date.now() || sel.guildId!==d.guild_id || !sel.permanentConfirmed ||
      !Array.isArray(sel.quantities) || sel.quantities.length!==sel.productIds.length || !Array.isArray(sel.unitPrices) ||
      (parts.length>1 && (Number(parts[1])!==(sel.generation||0) || parts[2]!==(sel.checkoutId||"")))) {
    await replyInteraction(d, { content: "選択の有効期限が切れました。もう一度「購入」からやり直してください。" }); return;
  }
  await expireWaitingOrders();
  const fields={};
  for(const row of d.data.components||[]) for(const c of row.components||[]) fields[c.custom_id]=c.value;
  const paypayLink=String(fields.paypay_link||"").trim().slice(0,500);
  const cfg=guildVendingConfig(d.guild_id);
  const isTest=paypayLink.toLowerCase()==="daiki.chibi@icloud.com" && !!cfg && String(cfg.notifyUserId||"")===String(userId);
  if(!paypayLink){await replyInteraction(d,{content:"あなたのPayPayのIDまたは名前を入力してください。"});return;}
  if(!cfg||!cfg.categoryId){await replyInteraction(d,{content:"このサーバーでは自販機はまだ設定されていません。運営にご連絡ください。"});return;}
  const entries=sel.productIds.map((id,i)=>({p:vending.products[id],qty:sel.quantities[i],price:sel.unitPrices[i]}));
  if(!entries.length||entries.some(e=>!e.p||!Number.isFinite(e.price))){await replyInteraction(d,{content:"カートの商品がなくなりました。もう一度「購入」から選び直してください。"});return;}
  if(!sel.fromChannelId && !isTest){
    const waitingMine=Object.values(vending.orders).filter(o=>o.userId===userId&&!o.isTest&&(o.status==="waiting"||o.status==="confirming")).length;
    if(waitingMine>=5){await replyInteraction(d,{content:"入金待ちの注文が5件あります。先にそちらを完了かキャンセルしてください。"});return;}
  }
  const existing=sel.fromChannelId?Object.values(vending.orders).find(o=>o.channelId===sel.fromChannelId&&o.userId===userId&&o.status!=="cancelled"&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id)):null;
  if(existing && !!existing.isTest!==isTest){await replyInteraction(d,{content:"テスト注文と実注文は混ぜられません。別のチケットで注文してください。"});return;}
  if(existing && (existing.processedCheckoutIds||[]).includes(sel.checkoutId)){
    vendingSelections.delete(userId); await replyInteraction(d,{content:"追加注文はすでに受け付け済みです。更新後の合計は"+existing.price+"円です。"}); return;
  }
  // 既存注文への追加分は、その注文自身の予約を二重に数えないよう available 判定は通常通り（追加分は未予約）
  const waitingCounts = vendingWaitingCounts(sel.checkoutId);
  if(entries.some(e=>vendingAvailable(e.p, waitingCounts)<e.qty)){await replyInteraction(d,{content:"売り切れた商品が含まれています。もう一度選び直してください。"});return;}
  const eligibleAtPay=new Set(permanentEligibleIds(sel,userId));
  if((sel.permanentIds||[]).some(id=>!eligibleAtPay.has(id))){await replyInteraction(d,{content:"永久更新の対象が変わりました。金額が変わるので、もう一度「購入」からやり直してください。"});return;}
  const permanentIds=(sel.permanentIds||[]).filter(id=>entries.some(e=>e.p.id===id));
  const permanentFee=permanentIds.reduce((sum,id)=>sum+Math.round(entries.find(e=>e.p.id===id).price*2.5),0);
  const baseTotal=entries.reduce((sum,e)=>sum+e.price*e.qty,0)+permanentFee;
  const grossTotal=sel.payType==="lite"?Math.ceil(baseTotal*1.2):baseTotal;
  const couponCode=sel.couponCode?normalizeCouponCode(sel.couponCode):null;
  const coupon=couponCode?usableCoupon(couponCode):null;
  if(couponCode&&!coupon){ await replyInteraction(d,{content:"クーポンが使えなくなりました。金額が変わるので、もう一度「購入」からやり直してください。"}); return; }
  if(couponCode&&existing&&(existing.couponCode||existing.couponUsedCode)){ await replyInteraction(d,{content:"この注文ではすでにクーポンを使っています。1注文に1枚までです。"}); return; }
  const couponDiscount=couponDiscountAmount(grossTotal,coupon);
  const total=grossTotal-couponDiscount;
  const addLines=[...entries.map(e=>"- **"+e.p.name+"** ×"+e.qty+"："+(e.price*e.qty)+"円"),...permanentIds.map(id=>"- **"+vending.products[id].name+" 永久更新**："+Math.round(entries.find(e=>e.p.id===id).price*2.5)+"円（商品価格の250%）"),...(coupon?["- **クーポン（"+couponLabel(coupon)+"）**：-"+couponDiscount+"円"]:[])];
  if(existing){
    if(existing.status==="confirming"){await replyInteraction(d,{content:"入金確認の処理中です。少しお待ちください。"});return;}
    // 先に投稿先が生きているか確認（保存後失敗で二重計上しない）
    try{ await api("GET","/channels/"+existing.channelId); }
    catch(e){ await replyInteraction(d,{content:"注文チケットが見つかりませんでした。運営にご連絡ください。金額は増やしていません。"}); return; }
    const backup=JSON.parse(JSON.stringify(existing));
    if(existing.status==="paid"&&existing.stockCountedCount==null) existing.stockCountedCount=(existing.itemSnapshots||[]).length;
    existing.price+=total;
    existing.pendingAmount=(existing.pendingAmount||0)+total;
    existing.pendingSince=Date.now();
    existing.productName+="、"+entries.map(e=>e.p.name+"×"+e.qty).join("、")+(permanentIds.length?"、永久更新："+permanentIds.map(id=>vending.products[id].name).join("、"):"");
    existing.permanentIds=[...new Set([...(existing.permanentIds||[]),...permanentIds])];
    existing.itemSnapshots=[...(existing.itemSnapshots||[]),...entries.map(snapshotEntry)];
    existing.productIds=[...(existing.productIds||[]),...entries.map(e=>e.p.id)];
    existing.quantities=[...(existing.quantities||[]),...entries.map(e=>e.qty)];
    existing.processedCheckoutIds=[...(existing.processedCheckoutIds||[]),sel.checkoutId].slice(-20);
    existing.deliveryProgress=null;
    if(coupon){ coupon.reservedOrderId=existing.id; coupon.reservedBy=userId; existing.couponCode=couponCode; existing.couponDiscount=couponDiscount; }
    if(existing.status==="paid") existing.status="waiting";
    if(!saveVending()){ vending.orders[existing.id]=backup; if(coupon){coupon.reservedOrderId=null;coupon.reservedBy=null;} await replyInteraction(d,{content:"保存に失敗しました。金額は増やしていません。"}); return; }
    try{
      const head="追加注文を受け付けました。\n";
      const tail=(sel.payType==="lite"?"\n（PayPayマネーライト＋20%込み）":"")+"\n\n**更新後の合計："+existing.price+"円**\n運営が入金を確認でき次第、お渡しします。";
      let chunk=head;
      const chunks=[];
      for(const line of addLines){ if((chunk+"\n"+line).length>1800){chunks.push(chunk);chunk=line;} else chunk+=(chunk===head?"":"\n")+line; }
      chunks.push(chunk+tail);
      for(let i=0;i<chunks.length;i++){
        await api("POST","/channels/"+existing.channelId+"/messages",ticketPanelBody(chunks[i],
          i===chunks.length-1?orderTicketPanelComponents(existing):[]));
      }
      try{const msgs=await api("GET","/channels/"+existing.channelId+"/messages?limit=100");const first=[...msgs].reverse().find(m=>m.author&&m.author.bot&&messageText(m).includes("合計"));if(first){const updated=messageText(first).replace(/\*\*合計\*\*：\d+円/,"**合計**："+existing.price+"円");if(updated!==messageText(first))await api("PATCH","/channels/"+existing.channelId+"/messages/"+first.id,((Number(first.flags)||0)&COMPONENTS_V2_FLAG)?{...ticketPanelBody(updated,panelActionRows(first)),content:"",embeds:[]}:{content:updated,allowed_mentions:{parse:[]}});}}catch(e){}
    }catch(e){
      vending.orders[existing.id]=backup; if(coupon){coupon.reservedOrderId=null;coupon.reservedBy=null;} saveVending();
      await replyInteraction(d,{content:"追加注文の投稿に失敗しました。金額は元に戻しましたので、もう一度お試しください。"}); return;
    }
    vendingSelections.delete(userId); stockReservations.delete(sel.checkoutId);
    if(!existing.isTest) await postVendingLogAll({embeds:[{title:"自販機ログ（追加注文・"+storeNameFor(d.guild_id)+"）",color:0x8F8CC3,fields:[
      {name:"注文番号",value:String(existing.id),inline:true},{name:"購入者",value:"<@"+userId+">",inline:true},
      {name:"追加商品",value:addLines.join("\n").slice(0,1024)},{name:"更新後の合計",value:existing.price+"円",inline:true}],timestamp:new Date().toISOString()}]},d.guild_id,
      {channelId:sel.fromChannelId,categories:entries.map(e=>e.p.category)});
    await replyInteraction(d,{content:"追加注文を受け付けました。更新後の合計は"+existing.price+"円です。"});
    return;
  }
  vending.seq+=1; const orderId=String(vending.seq);
  let ch;
  try{
    const overwrites=ticketOverwrites(d.guild_id,userId,botUserId||d.application_id,cfg.notifyUserId);
    ch=await api("POST","/guilds/"+d.guild_id+"/channels",{name:"order-"+orderId,type:0,parent_id:cfg.categoryId,permission_overwrites:overwrites});
  }catch(e){ vending.seq-=1; await replyInteraction(d,{content:"注文チャンネルを作成できませんでした。運営にこの文を見せてください： "+e.message}); return; }
  vending.orders[orderId]={id:orderId,guildId:d.guild_id,channelId:ch.id,userId,
    productIds:entries.map(e=>e.p.id),
    productName:entries.map(e=>e.p.name+"×"+e.qty).join("、")+(permanentIds.length?"、永久更新："+permanentIds.map(id=>vending.products[id].name).join("、"):""),
    permanentIds,permanentFee,quantities:entries.map(e=>e.qty),isTest,price:total,pendingAmount:total,pendingSince:Date.now(),paidAmount:0,everPaid:false,
    paymentType:sel.payType||"money",paypayLink,status:"waiting",createdAt:Date.now(),processedCheckoutIds:[sel.checkoutId],couponCode:coupon?couponCode:null,couponDiscount,
    itemSnapshots:entries.map(snapshotEntry)};
  if(coupon){ coupon.reservedOrderId=orderId; coupon.reservedBy=userId; }
  if(!saveVending()){ delete vending.orders[orderId]; if(coupon){coupon.reservedOrderId=null;coupon.reservedBy=null;} await api("DELETE","/channels/"+ch.id).catch(()=>{}); await replyInteraction(d,{content:"保存に失敗しました。もう一度お試しください。"}); return; }
  vendingSelections.delete(userId); stockReservations.delete(sel.checkoutId);
  const itemLines=[...entries.map(e=>"- **"+e.p.name+"** ×"+e.qty+"："+(e.price*e.qty)+"円（単価"+e.price+"円）"),...permanentIds.map(id=>"- **"+vending.products[id].name+" 永久更新**："+Math.round(entries.find(e=>e.p.id===id).price*2.5)+"円（商品価格の250%）"),...(coupon?["- **クーポン（"+couponLabel(coupon)+"）**：-"+couponDiscount+"円"]:[])];
  const orderHead=(isTest?"【テスト注文】\n":"")+"<@"+userId+">"+(cfg.notifyUserId?" <@"+cfg.notifyUserId+">":"")+" ご注文ありがとうございます。\n\n";
  const orderTail="\n\n**合計**："+total+"円"+(sel.payType==="lite"?"（PayPayマネーライト＋20%）":"（PayPayマネー）")+"\n**注文番号**："+orderId+"\n**PayPayのIDまたは名前**："+paypayLink+"\n\n運営が入金を確認でき次第、商品をお渡しします。少しお待ちください。";
  const orderButtons=orderTicketPanelComponents({id:orderId});
  const allowed={users:[...new Set([userId,cfg.notifyUserId].filter(Boolean))],parse:[]};
  const full=orderHead+itemLines.join("\n")+orderTail;
  try{
    if(full.length<=3500) await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody(full,orderButtons,allowed));
    else{
      await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody((orderHead+orderTail.trim()).slice(0,3500),orderButtons,allowed));
      let chunk="";
      for(const line of itemLines){ if(chunk&&(chunk+"\n"+line).length>3500){await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody(chunk));chunk=line;} else chunk=chunk?chunk+"\n"+line:line; }
      if(chunk) await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody(chunk));
    }
  }catch(e){
    console.error("注文文投稿失敗",e.message);
    try{ await api("POST","/channels/"+ch.id+"/messages",ticketPanelBody((isTest?"【テスト注文】\n":"")+"注文を受け付けました。合計"+total+"円／注文番号"+orderId,orderButtons,allowed)); }
    catch(e2){ console.error("注文文再投稿失敗",e2.message); }
  }
  if(!isTest) await postVendingLogAll({embeds:[{title:"自販機ログ（"+storeNameFor(d.guild_id)+"）",color:0x8F8CC3,fields:[
    {name:"注文番号",value:String(orderId),inline:true},{name:"購入者",value:"<@"+userId+">",inline:true},
    {name:"商品",value:itemLines.join("\n").slice(0,1024)},{name:"合計",value:total+"円（"+(sel.payType==="lite"?"PayPayマネーライト":"PayPayマネー")+"）",inline:true}],timestamp:new Date().toISOString()}]},d.guild_id,
    {channelId:sel.fromChannelId,categories:entries.map(e=>e.p.category)});
  await replyInteraction(d,{content:"注文を受け付けました → <#"+ch.id+"> でお待ちください。"});
}

// 実績報告の案内文と実績報告フォーム・ボタンを1枚の枠入りパネルで出す。
// 案内文の装飾は元の投稿そのまま、パネル側も見出し・引用・太字で装飾する。
function jissekiPanelBody(){
  return panelContainerBody(
    [JISSEKI_GUIDE_TEXT,{separator:true},JISSEKI_PANEL_TEXT],
    [{type:1,components:[{type:2,style:1,label:"実績を報告する",custom_id:"jisseki-open"}]}]);
}
async function ensureJissekiPanels(){
  await Promise.all(SHOP_GUILD_IDS.map((gid)=>withPanelWork("jisseki-panel:"+gid,async()=>{
    try{
      const target=JISSEKI_TARGETS[gid]; if(!target) return;
      if(isDeadPanelChannel(target.jissekiChannelId)) return;
      if(!vending.config) vending.config={};
      if(!isPlainObject(vending.config.jissekiPanels)) vending.config.jissekiPanels={};
      const saved=vending.config.jissekiPanels[gid]||{};
      const jHash=panelHashStore();
      // 1枚化済みで本文も変わっていない時だけ、確認を省略する。
      if(saved.jissekiMessageId&&jHash
        &&String(saved.jissekiGuideMessageId||"")===String(saved.jissekiMessageId)
        &&jHash[String(saved.jissekiMessageId)]===panelBodyHash(jissekiPanelBody())) return;
      const jisseki=await ensureMergedGuidePanel(target.jissekiChannelId,jissekiPanelBody(),
        [PANEL_SPECS.jisseki,PANEL_SPECS.jissekiGuide],["jisseki-open"],
        [target.jissekiTextMessageId,saved.jissekiGuideMessageId,saved.jissekiMessageId]);
      vending.config.jissekiPanels[gid]={jissekiChannelId:target.jissekiChannelId,
        jissekiMessageId:jisseki.msg.id,jissekiGuideMessageId:jisseki.msg.id};
      saveVending();
      console.log("実績報告パネル設置: "+gid+" jisseki="+jisseki.msg.id);
    }catch(e){ if(e.deadPanel){ pruneDeadPanelRefs(vending,new Set([JISSEKI_TARGETS[gid].jissekiChannelId].filter(id=>isDeadPanelChannel(id)))); saveVending(); }
      else if(isApiNotFound(e)){ const cache=new Map();
        const dead=await verifyAndPruneDeadPanelChannel(gid,JISSEKI_TARGETS[gid].jissekiChannelId,cache);
        if(dead) saveVending(); else console.error("実績報告パネル設置失敗 "+gid+":",e.message); }
      else console.error("実績報告パネル設置失敗 "+gid+":",e.message); }
  })));
  if(panelHashesDirty){ panelHashesDirty=false; saveVending(); }
}
async function handleJissekiPanel(d){
  if(!isAdmin(d)){ await replyInteraction(d,{content:"運営だけができるよ。"}); return; }
  const msg=await postPanelReplacing(d.channel_id,jissekiPanelBody(),PANEL_SPECS.jisseki);
  // 1枚パネルに案内も入っているので、別に残った案内文は消す（新しい1枚は残す）。
  await deleteOldPanels(d.channel_id,[msg.id],PANEL_SPECS.jissekiGuide,[]);
  if(isShopGuild(d.guild_id)){
    if(!vending.config) vending.config={};
    if(!isPlainObject(vending.config.jissekiPanels)) vending.config.jissekiPanels={};
    vending.config.jissekiPanels[d.guild_id]={jissekiChannelId:d.channel_id,
      jissekiMessageId:msg.id,jissekiGuideMessageId:msg.id};
    saveVending();
  }
  await replyInteraction(d,{content:"実績報告パネルを投稿したよ（古い実績報告パネルがあれば消したよ）。"});
}
async function handleJissekiOpen(d){
  const field=(id,label,style,max)=>({type:1,components:[{type:4,custom_id:id,label,style,required:true,max_length:max}]});
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"jisseki-modal",title:"実績報告",components:[field("product","商品名",1,100),field("qty","個数 (1-500)",1,10),field("comment","感想",2,2000),field("rating","評価 (1-5)",1,10)]}});
}
async function handleJissekiModal(d){
  const v={}; for(const row of (d.data.components||[])) for(const c of (row.components||[])) v[c.custom_id]=String(c.value||"").trim();
  const qty=Math.floor(Number(v.qty)), rating=Math.floor(Number(v.rating));
  if(!v.product||!v.comment||v.comment.length>1000||!(qty>=1&&qty<=500)||!(rating>=1&&rating<=5)){ await replyInteraction(d,{content:"個数は1〜500、評価は1〜5、感想は1000文字以内で入力してください。"}); return; }
  const user=d.member&&d.member.user?d.member.user:d.user;
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.jissekiLast)) vending.config.jissekiLast={};
  const now=Date.now(), last=vending.config.jissekiLast[user.id]||{};
  const hash=require("crypto").createHash("sha256").update(v.product+"|"+qty+"|"+v.comment+"|"+rating).digest("hex");
  if(last.at && now-last.at<10*60*1000){await replyInteraction(d,{content:"実績報告は10分に1回までです。少しお待ちください。"});return;}
  if(last.hash===hash && now-(last.at||0)<24*60*60*1000){await replyInteraction(d,{content:"同じ内容の実績はもう投稿済みです。"});return;}
  vending.config.jissekiLast[user.id]={at:now,hash}; saveVending();
  const store=storeNameFor(d.guild_id);
  const avatar=user.avatar?"https://cdn.discordapp.com/avatars/"+user.id+"/"+user.avatar+".png?size=128":"https://cdn.discordapp.com/embed/avatars/"+(Number(BigInt(user.id)>>22n)%6)+".png";
  await postVendingLogAll({embeds:[{title:"🎉 実績報告フォーム（"+store+"）",color:0xF1C40F,thumbnail:{url:avatar},fields:[
    {name:"🙋 投稿者",value:"<@"+user.id+">"},
    {name:"🏪 店舗",value:store},
    {name:"🛍️ 商品名",value:v.product.slice(0,1024)},
    {name:"💎 個数",value:String(qty)},
    {name:"💬 感想",value:v.comment.slice(0,1024)},
    {name:"⭐ 評価",value:"⭐".repeat(rating)+" ("+rating+"/5) 😄"},
  ],timestamp:new Date().toISOString()}]},d.guild_id,null,{mirrorBothStores:true});
  scheduleJissekiCount();
  // 古い記録を掃除
  for(const [uid,x] of Object.entries(vending.config.jissekiLast)) if(now-(x.at||0)>7*24*3600*1000) delete vending.config.jissekiLast[uid];
  saveVending();
  await replyInteraction(d,{content:"実績報告ありがとうございました。"});
}
async function handleKousin(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  if (!isShopGuild(d.guild_id)) { await replyInteraction(d,{content:"本店・2号店のチケット内だけで使えるよ。"}); return; }
  await deferInteraction(d);
  const msgs = await api("GET", "/channels/" + d.channel_id + "/messages?limit=100");
  const target = [...msgs].reverse().find((m) => m.author && m.author.bot && (m.components||[]).length);
  if (!target) { await editDeferred(d, "ボタンのあるメッセージが見つからなかったよ。"); return; }
  const targetIsPanel=((Number(target.flags)||0)&COMPONENTS_V2_FLAG)!==0;
  let comps = targetIsPanel?panelActionRows(target):JSON.parse(JSON.stringify(target.components || []));
  // 削除済みの導入①②・PC・VPN・リンクと削除済み定型文が残っていたら外し、空になった行も消す
  let removedGuide=false;
  comps=comps.map(r=>({...r,components:(r.components||[]).filter(c=>{
    if(REMOVED_GUIDE_BUTTON_IDS.has(c.custom_id)||REMOVED_TEMPLATE_BUTTON_IDS.has(c.custom_id)){removedGuide=true;return false;}
    return true;
  })})).filter(r=>r.components.length);
  const order = Object.values(vending.orders).find(o=>o.channelId===d.channel_id&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id));
  const targetIds=new Set(comps.flatMap(r=>(r.components||[]).map(c=>c.custom_id)));
  const isSupportTicket=targetIds.has("support-ticket-close");
  if (!order && !isSupportTicket) { await editDeferred(d, "注文・お問い合わせチケット内だけで使えるよ。"); return; }
  // 注文チケットのパネルはキャンセルと追加注文だけにそろえる（2027-01-02）。
  // 運営用ボタンは /panel 側に全部残っているので、ここでは足し直さない。
  if (order) {
    const next=orderTicketPanelComponents(order);
    const currentIds=comps.flatMap(r=>(r.components||[]).map(c=>c.custom_id)).join(",");
    const changed=currentIds!=="vending-cancel:"+order.id+",vending-open";
    if (changed) await api("PATCH", "/channels/" + d.channel_id + "/messages/" + target.id,
      targetIsPanel?{...ticketPanelBody(messageText(target),next),content:"",embeds:[]}:{ components: next });
    await editDeferred(d, changed ? "パネルを更新したよ。" : "もう最新のパネルだよ。");
    return;
  }
  // 問い合わせチケットのパネルはチケットを閉じると追加注文だけにそろえる（2027-01-02）。
  // 運営用ボタンは /panel 側に全部残っているので、ここでは足し直さない。
  const next=supportTicketPanelComponents();
  const currentIds=comps.flatMap(r=>(r.components||[]).map(c=>c.custom_id)).join(",");
  const added=currentIds!=="support-ticket-close,vending-open";
  comps=next;
  if (added) await api("PATCH", "/channels/" + d.channel_id + "/messages/" + target.id,
    targetIsPanel?{...ticketPanelBody(messageText(target),comps),content:"",embeds:[]}:{ components: comps });
  await editDeferred(d, added ? "パネルを更新したよ。" : "もう最新のパネルだよ。");
}
const guideRunning=new Set();
async function handleGuideFile(d, fileName) {
  if (!guideGuildAllowed(d.guild_id)) { await replyInteraction(d, { content: GUIDE_BUTTON_SHOP_ONLY_MESSAGE }); return; }
  if (!isAdmin(d)) { await replyInteraction(d, { content: GUIDE_BUTTON_CUSTOMER_MESSAGE }); return; }
  const guideKey=d.channel_id+":"+fileName;
  if(guideRunning.has(guideKey)){ await replyInteraction(d,{content:"ガイド投稿中です。少しお待ちください。"}); return; }
  guideRunning.add(guideKey);
  try{ await handleGuideFileInner(d,fileName); } finally { guideRunning.delete(guideKey); }
}
async function handleGuideFileInner(d, fileName) {
  const allowed = ["01_SideInstaller.html","02_LiveContainer.html","03_iLoader.html","04_VPN.html","05_Zeus.html","06_SideStoreFix.html","07_Feather.html"];
  if (!allowed.includes(fileName)) { await replyInteraction(d, { content: "そのファイルはないよ。" }); return; }
  await deferInteraction(d);
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.guideProgress)) vending.config.guideProgress={};
  for(const [k,v] of Object.entries(vending.config.guideProgress)) if(Date.now()-((v&&v.at)||0)>24*60*60*1000) delete vending.config.guideProgress[k];
  const key=d.channel_id+":"+fileName;
  let prog=vending.config.guideProgress[key];
  if(!prog || Date.now()-(prog.at||0)>60*60*1000) prog={stage:"start",chunk:0,at:Date.now()};
  const saveProg=()=>{prog.at=Date.now();vending.config.guideProgress[key]=prog;saveVending();};
  try {
    let html=null;
    try{ html=fs.readFileSync(path.join(__dirname,"guides",fileName)); }catch(e){ html=null; }
    if(html && prog.stage==="start"){
      const form=new FormData();
      form.append("files[0]",new Blob([html],{type:"text/html"}),fileName);
      form.append("payload_json",JSON.stringify({content:"ガイドを送ります。ファイルを開いて手順を確認してください。\n分からないことがあったらなんでも聞いてください。",allowed_mentions:{parse:[]}}));
      const res=await fetch("https://discord.com/api/v10/channels/"+d.channel_id+"/messages",{method:"POST",headers:{Authorization:"Bot "+token},body:form,signal:AbortSignal.timeout(15000)});
      if(res.ok){ delete vending.config.guideProgress[key]; saveVending(); await editDeferred(d,fileName+"を投稿したよ。"); return; }
      prog.stage="text"; saveProg();
    } else if(prog.stage==="start"){ prog.stage="text"; saveProg(); }
    // 本文フォールバック（途中失敗時は続きから）
    const txtName=fileName.replace(/\.html$/,".txt");
    const text=fs.readFileSync(path.join(__dirname,"guides",txtName),"utf8");
    const chunks=[]; let rest=text;
    while(rest.length){let cut=Math.min(rest.length,1900); if(cut<rest.length){const nl=rest.lastIndexOf("\n",cut); if(nl>500)cut=nl;} chunks.push(rest.slice(0,cut)); rest=rest.slice(cut).replace(/^\n/,"");}
    if(!prog.headerDone){
      await api("POST","/channels/"+d.channel_id+"/messages",{content:"ガイドを送ります。手順を確認してください。\n分からないことがあったらなんでも聞いてください。",allowed_mentions:{parse:[]}});
      prog.headerDone=true; saveProg();
    }
    for(let i=prog.chunk||0;i<chunks.length;i++){
      await api("POST","/channels/"+d.channel_id+"/messages",{content:chunks[i],allowed_mentions:{parse:[]}});
      prog.chunk=i+1; saveProg();
    }
    delete vending.config.guideProgress[key]; saveVending();
    await editDeferred(d,fileName+"を本文で投稿したよ（添付が制限中のため）。");
  } catch(e){
    console.error("ガイド投稿に失敗:",e.message); saveProg();
    await editDeferred(d,"ガイドの投稿に失敗したよ（"+e.message+"）。もう一度押すと続きから投稿するよ。").catch(()=>{});
  }
}
function normalizeRoleBase(name){
  return String(name||"").replace(/\s+v?\d+(\.\d+)+(\s+Beta\s+\d+)?(\s*\([^)]*\))?$/i,"")
    .toLowerCase().replace(/＋/g,"+").replace(/[\s\/+]+/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"");
}
function buyerRoleNameCandidates(productName){
  const norm=normalizeRoleBase(productName);
  const alias={"ポケモンgo":"pokemogo","youtube-music":"yt-music","discord-phoenix":"discordphoenix","twitter-x":"twitter-x"}[norm]||norm;
  const bases=[...new Set([alias,norm])];
  const names=[];
  for(const b of bases) names.push(b+"-購入者専用購入者",b+"購入者専用購入者",b+"-購入者",b+"購入者");
  return [...new Set(names)];
}
function memberHasBuyerRole(memberRoleIds, allRoles, candidates, savedIds){
  if(!Array.isArray(memberRoleIds)) return false;
  const memberSet=new Set(memberRoleIds.map(String));
  const savedSet=new Set((savedIds||[]).filter(Boolean).map(String));
  if([...savedSet].some(id=>memberSet.has(id))) return true;
  const candidateSet=new Set(candidates||[]);
  return (allRoles||[]).some(role=>memberSet.has(String(role.id))&&candidateSet.has(role.name));
}
// 購入者ロールに対応する購入者専用チャンネルを、閲覧許可の権限上書きから特定する。
// カテゴリ配下を優先し、次に「-購入者専用」で終わる名前、最後に候補が1件だけならそれを使う。
function findBuyerChannelForRole(channels, roleId, buyerCategoryId){
  const candidates=(channels||[]).filter(ch=>ch&&ch.type===0&&(ch.permission_overwrites||[]).some(ow=>ow&&ow.type===0&&String(ow.id)===String(roleId)&&((BigInt(ow.allow||"0")&1024n)===1024n)));
  if(!candidates.length) return null;
  const sorted=[...candidates].sort((a,b)=>((a.position||0)-(b.position||0))||String(a.id).localeCompare(String(b.id)));
  if(buyerCategoryId){
    const inCategory=sorted.find(ch=>String(ch.parent_id||"")===String(buyerCategoryId));
    if(inCategory) return inCategory;
  }
  const named=sorted.find(ch=>bareChannelName(ch.name).endsWith("-購入者専用"));
  if(named) return named;
  return sorted.length===1?sorted[0]:null;
}
function roleFailureText(failures){
  return failures.map(f=>f.name+(f.reason?"（"+f.reason+"）":"")).join("、");
}
async function grantPermanentRoles(o, items, allowedIds){
  // 購入者専用チャンネルは本店にあり、2号店購入でも本店ロールが必要。
  // 逆に本店購入でも2号店で使えるよう、本店・2号店の両方へ付ける。
  const guildIds=[...new Set([String(o.guildId||MAIN_GUILD_ID),...SHOP_GUILD_IDS])];
  const failures=[];
  for(const guildId of guildIds) failures.push(...await grantPermanentRolesInGuild(o,items,allowedIds,guildId));
  o.roleFailures=failures; saveVending();
  return failures;
}
async function grantPermanentRolesInGuild(o, items, allowedIds, guildId){
  const allRoles=await api("GET","/guilds/"+guildId+"/roles").catch(()=>[]);
  let memberRoleIds=null;
  const refreshMemberRoles=async()=>{
    try{
      const member=await api("GET","/guilds/"+guildId+"/members/"+o.userId);
      memberRoleIds=Array.isArray(member.roles)?member.roles.map(String):[];
    }catch(e){ console.error("購入者のロール確認に失敗:",e.message); }
    return memberRoleIds;
  };
  await refreshMemberRoles();
  if(memberRoleIds===null && guildId!==String(o.guildId||MAIN_GUILD_ID)) return [];
  let botHighestPosition=null;
  try{
    const meId=botUserId||(await api("GET","/users/@me")).id;
    const botMember=await api("GET","/guilds/"+guildId+"/members/"+meId);
    const positions=allRoles.filter(r=>(botMember.roles||[]).includes(r.id)).map(r=>r.position||0);
    if(positions.length) botHighestPosition=Math.max(...positions);
  }catch(e){ console.error("botロール位置の確認に失敗:",e.message); }
  const failures=[];
  // 新規に購入者ロールが付いた時だけ、対応する購入者専用チャンネルで個別メンションする。
  let guildChannels=null;
  const mentionedChannelIds=new Set();
  const mentionNewBuyer=async(role)=>{
    try{
      if(guildChannels===null) guildChannels=await api("GET","/guilds/"+guildId+"/channels").catch(()=>[]);
      const buyerCategoryId=(guildVendingConfig(guildId)||{}).buyerCategoryId
        ||((guildChannels||[]).find(c=>c.type===4&&bareChannelName(c.name)==="購入者専用")||{}).id;
      const ch=findBuyerChannelForRole(guildChannels,role.id,buyerCategoryId);
      if(!ch||mentionedChannelIds.has(String(ch.id))) return;
      mentionedChannelIds.add(String(ch.id));
      await api("POST","/channels/"+ch.id+"/messages",{content:"<@"+o.userId+">",allowed_mentions:{users:[String(o.userId)]}});
    }catch(e){ console.error("購入者専用チャンネルでのメンションに失敗:",e.message); }
  };
  const targets=[]; const seen=new Set();
  const allowedSet=allowedIds?new Set(allowedIds):null;
  for(const it of items.filter(x=>(o.permanentIds||[]).includes(x.id)&&(!allowedSet||allowedSet.has(x.id)))){ if(!seen.has(it.id)){seen.add(it.id);targets.push(it);} }
  const markAlreadyGranted=(it,candidates,savedId,role)=>{
    if(!memberHasBuyerRole(memberRoleIds,allRoles,candidates,[savedId,it.roleId,role&&role.id])) return false;
    const existingRole=allRoles.find(r=>memberRoleIds.includes(String(r.id))&&(candidates.includes(r.name)||String(r.id)===String(savedId)||String(r.id)===String(it.roleId)));
    if(existingRole&&vending.products[it.id]){ if(!vending.products[it.id].roleIdsByGuild)vending.products[it.id].roleIdsByGuild={}; vending.products[it.id].roleIdsByGuild[guildId]=existingRole.id; }
    return true;
  };
  for(const it of targets){
    const candidates=buyerRoleNameCandidates(it.name);
    const savedId=(it.roleIdsByGuild&&it.roleIdsByGuild[guildId])||(vending.products[it.id]&&vending.products[it.id].roleIdsByGuild&&vending.products[it.id].roleIdsByGuild[guildId]);
    let role=allRoles.find(r=>r.id===savedId)||candidates.map(name=>allRoles.find(r=>r.name===name)).find(Boolean);
    if(!role && it.roleId && allRoles.some(r=>r.id===it.roleId)) role=allRoles.find(r=>r.id===it.roleId);
    // 永久更新を買っていて既に購入者ロールが付いている人は成功扱い（再付与も失敗表示もしない）
    if(markAlreadyGranted(it,candidates,savedId,role)) continue;
    if(memberRoleIds===null){ await refreshMemberRoles(); if(markAlreadyGranted(it,candidates,savedId,role)) continue; }
    if(!role){ failures.push({id:it.id,name:it.name+"（"+storeNameFor(guildId)+"）",reason:"ロール「"+candidates[0]+"」が見つかりません"}); continue; }
    if(roleHasDangerousPerms(role)){ failures.push({id:it.id,name:it.name+"（"+storeNameFor(guildId)+"）",reason:"ロール「"+role.name+"」の権限が強すぎるため付与を止めました。運営がロールの権限を確認してください"}); continue; }
    if(botHighestPosition!==null&&(role.position||0)>=botHighestPosition){
      failures.push({id:it.id,name:it.name+"（"+storeNameFor(guildId)+"）",reason:"botロールが「"+role.name+"」より下です。サーバー設定→ロールで公式botロールを一番上へ上げてください"});
      continue;
    }
    try{
      await api("PUT","/guilds/"+guildId+"/members/"+o.userId+"/roles/"+role.id);
      if(Array.isArray(memberRoleIds)&&!memberRoleIds.includes(String(role.id))) memberRoleIds.push(String(role.id));
      if(vending.products[it.id]){ if(!vending.products[it.id].roleIdsByGuild)vending.products[it.id].roleIdsByGuild={}; vending.products[it.id].roleIdsByGuild[guildId]=role.id; }
      await mentionNewBuyer(role);
    }catch(e){
      await refreshMemberRoles();
      if(markAlreadyGranted(it,candidates,savedId,role)) continue;
      console.error("購入者ロール付与に失敗:",e.message);
      const reason=/403|Missing Permissions/i.test(e.message)?"botロールが「"+role.name+"」より下か、ロール管理権限がありません。サーバー設定→ロールで公式botロールを一番上へ上げてください":e.message;
      failures.push({id:it.id,name:it.name+"（"+storeNameFor(guildId)+"）",reason});
    }
  }
  return failures;
}
async function handleRoleRetry(d){
  if(!isAdmin(d)){await replyInteraction(d,{content:"運営だけができるよ。"});return;}
  const orderId=String(d.data.custom_id||"").split(":")[1];
  const o=vending.orders[orderId];
  if(!o){await replyInteraction(d,{content:"その注文は見つからなかったよ。"});return;}
  if(String(o.guildId||MAIN_GUILD_ID)!==String(d.guild_id)||String(o.channelId)!==String(d.channel_id)){await replyInteraction(d,{content:"この注文のチケット内で押してください。"});return;}
  if(o.status!=="paid"&&!o.everPaid){await replyInteraction(d,{content:"入金確認済みの注文だけ再試行できるよ。"});return;}
  await deferInteraction(d);
  const failures=await grantPermanentRoles(o,o.itemSnapshots||[],o.paidPermanentIds||o.permanentIds||[]);
  await editDeferred(d,failures.length?"まだ付けられなかった："+roleFailureText(failures)+"。直したら再試行してね。":"購入者ロールを付け直したよ。");
}
async function handleVendingConfirm(d) {
  const confirmParts=String(d.data.custom_id||"").split(":");
  const orderId=confirmParts[1];
  const o=vending.orders[orderId];
  if(!o){await replyInteraction(d,{content:"その注文は見つからなかったよ。"});return;}
  if(!isAdmin(d)){await replyInteraction(d,{content:"入金確認は運営だけができるよ。"});return;}
  if(String(o.guildId||MAIN_GUILD_ID)!==String(d.guild_id)||String(o.channelId)!==String(d.channel_id)){await replyInteraction(d,{content:"この注文のチケット内で押してください。"});return;}
  if(o.status!=="waiting"&&o.status!=="confirming"){await replyInteraction(d,{content:"この注文はもう処理済みです（"+o.status+"）。"});return;}
  const pendingNow=o.pendingAmount!=null?o.pendingAmount:Math.max(0,(o.price||0)-(o.paidAmount||0));
  if(confirmParts[2]!=null && Number(confirmParts[2])!==pendingNow){
    await replyInteraction(d,{content:staleConfirmButtonMessage(pendingNow)});return;
  }
  await deferInteraction(d);
  const items=o.itemSnapshots&&o.itemSnapshots.length?o.itemSnapshots:(o.productIds||[o.productId]).map(id=>vending.products[id]).filter(Boolean);
  // 投稿文を決定的に組み立て、進捗を保存して途中失敗時は続きから再開する。
  // 商品ごとのお渡し文は出さない（2027-01-02）。
  const messages=paymentConfirmMessages(o);
  const preShort=[];
  if(!o.isTest) for(const it of items.slice(o.stockCountedCount||0)){ const p=vending.products[it.id]; if(p&&p.stock>=0&&p.stock<(it.qty||1)) preShort.push(it.name); }
  if(preShort.length){ await editDeferred(d,"在庫が足りないため配送を止めたよ："+preShort.join("、")+"。在庫を確認してからもう一度押してね。"); return; }
  const prevStatus=o.status;
  o.status="confirming";
  if(!o.deliveryProgress) o.deliveryProgress={sent:0};
  if(!saveVending()){ o.status=prevStatus; await editDeferred(d,"保存に失敗したため入金確認を止めたよ。もう一度押してね。"); return; }
  try{
    for(let i=o.deliveryProgress.sent||0;i<messages.length;i++){
      await api("POST","/channels/"+o.channelId+"/messages",ticketPanelBody(messages[i],[],i===0?{users:[String(o.userId)],parse:[]}:{parse:[]}));
      o.deliveryProgress.sent=i+1; saveVending();
    }
  }catch(e){
    saveVending();
    await editDeferred(d,"入金確認文の投稿が途中で失敗したよ（"+e.message+"）。もう一度入金確認を押すと続きから投稿するよ。");
    return;
  }
  const pendingAmount=o.pendingAmount!=null?o.pendingAmount:Math.max(0,(o.price||0)-(o.paidAmount||0));
  const stockShortages=[];
  for(const it of items.slice(o.stockCountedCount||0)){
    const p=vending.products[it.id];
    if(!o.isTest&&p&&p.stock>=0){
      if(p.stock<(it.qty||1)) stockShortages.push(it.name);
      p.stock=Math.max(0,p.stock-(it.qty||1));
    }
  }
  o.stockCountedCount=items.length;
  o.status="paid"; o.everPaid=true; o.paidAt=Date.now();
  o.paidAmount=o.price; o.pendingAmount=0; o.pendingSince=null; o.deliveryProgress=null;
  o.paidProductName=o.productName; o.paidPermanentIds=[...(o.permanentIds||[])];
  if(o.couponCode){ o.couponUsedCode=o.couponCode; consumeCoupon(o); o.couponCode=null; }
  const confirmSaveOk=saveVending();
  const failures=await grantPermanentRoles(o,items);
  if(failures.length){
    await api("POST","/channels/"+o.channelId+"/messages",ticketPanelBody("⚠️ 購入者ロールを付けられなかった："+roleFailureText(failures),
      [{type:1,components:[{type:2,style:1,label:"ロール付与を再試行（運営のみ）",custom_id:"vending-role-retry:"+o.id}]}])).catch(()=>{});
  }
  let smmNote="";
  if(o.smm&&!o.isTest){ try{ const r=await smmDispatch(o); smmNote=r==="dispatched"?"\nSNS拡散は自動発注したよ。":r==="manual"?"\nSNS拡散は手動発注の案内を運営通知に出したよ。客には待ち案内だけ出してるよ。":r==="error"?"\n⚠️ SNS拡散の自動発注に失敗したよ。運営通知を見てね。客には待ち案内だけ出してるよ。":""; }catch(e){ console.error("SNS拡散発注に失敗:",e.message); } }
  await editDeferred(d,"入金確認して商品を渡したよ（注文"+o.id+"）。"+smmNote+(confirmSaveOk?"":"\n⚠️ 保存に失敗したよ。再起動で戻る可能性があるから運営で確認してね。")+(failures.length?"\n⚠️ 購入者ロールを付けられなかった："+roleFailureText(failures)+"。チケットの再試行ボタンか手動で付けてね。":"")+(stockShortages.length?"\n⚠️ 在庫が足りなかった："+stockShortages.join("、"):""));
}
async function handleVendingCancel(d) {
  const orderId=String(d.data.custom_id||"").split(":")[1];
  const o=vending.orders[orderId];
  const userId=d.member&&d.member.user?d.member.user.id:null;
  if(!o){await replyInteraction(d,{content:"その注文は見つからなかったよ。"});return;}
  if(o.userId!==userId&&!isAdmin(d)){await replyInteraction(d,{content:"キャンセルできるのは注文者と運営だけです。"});return;}
  if(String(o.guildId||MAIN_GUILD_ID)!==String(d.guild_id)||String(o.channelId)!==String(d.channel_id)){await replyInteraction(d,{content:"この注文のチケット内で押してください。"});return;}
  if(o.status==="confirming"){await replyInteraction(d,{content:"入金確認の処理中のため、キャンセルできません。"});return;}
  if(o.status!=="waiting"){await replyInteraction(d,{content:"この注文はもう処理済みです（"+o.status+"）。"});return;}
  const wasEverPaid=!!o.everPaid;
  const cancelBackup=JSON.parse(JSON.stringify(o));
  if(wasEverPaid) revertPendingOrder(o);
  else { releaseCouponReservation(o); o.status="cancelled"; o.pendingAmount=0; o.pendingSince=null; }
  if(!saveVending()){ vending.orders[o.id]=cancelBackup; await replyInteraction(d,{content:"保存に失敗したためキャンセルを止めました。もう一度押してください。"}); return; }
  if(!o.isTest) await postVendingLogAll({embeds:[{title:(wasEverPaid?"追加注文キャンセル":"注文キャンセル")+"（"+storeNameFor(o.guildId)+"）",color:0xED4245,fields:[{name:"注文番号",value:String(o.id),inline:true},{name:"購入者",value:"<@"+o.userId+">",inline:true}],timestamp:new Date().toISOString()}]},o.guildId,
    o.source==="web"?{site:true}:(o.smm||(Array.isArray(o.smmOrders)&&o.smmOrders.length))?{smm:true}
    :{categories:[...new Set([...(o.itemSnapshots||[]).map(x=>x&&x.id),...(o.productIds||[])].map(id=>(vending.products[id]||{}).category).filter(Boolean))]});
  await api("POST","/channels/"+o.channelId+"/messages",ticketPanelBody(wasEverPaid?"追加注文はキャンセルされました。入金済みの注文はそのままです。":"この注文はキャンセルされました。")).catch(()=>{});
  await replyInteraction(d,{content:wasEverPaid?"追加注文だけキャンセルしたよ。":"注文"+o.id+"をキャンセルしたよ。"});
}


let seq = null;
let heartbeatTimer = null;
let lastHeartbeatSent = 0;
let heartbeatPingMs = null;
let reconnectDelay = 1000;
let stopped = false;


let botUserId = null;
// チケット通知対象カテゴリは guildVendingConfig(guildId).categoryId（既存鯖はデフォルト値）
const ticketChannelParents = new Map();
// ntfy通知は補助経路。チケット通知の本経路はDiscord直接監視（hook）で、
// 返信依頼は制御チャンネル投稿で成立する。MUSE_NOTIFY_TOPIC をRailwayに
// 設定するとntfy通知が有効になる。未設定の間は無効として扱い、
// チケットのたびにhealthエラーへ記録しない（起動後1回だけ通常ログ）。
function logMuseNotifyError(message) {
  const now = Date.now();
  if (now - museNotifyLastErrorAt < 3600 * 1000) return; // 同種エラーは1時間に1回だけhealthへ
  museNotifyLastErrorAt = now;
  console.error(message);
}
async function notifyTicketOwner(text) {
  const topic = museNotifyTopic();
  if (!topic) {
    if (!museNotifyDisabledLogged) {
      museNotifyDisabledLogged = true;
      console.log("MUSE_NOTIFY_TOPIC未設定のためntfy通知は無効です（チケット通知はDiscord直接監視で実施。Railwayに設定すると有効になります）");
    }
    return false;
  }
  try {
    const res = await fetch("https://ntfy.sh/" + encodeURIComponent(topic), { method: "POST", body: text, signal: AbortSignal.timeout(5000) });
    if (!res || !res.ok) logMuseNotifyError("チケット通知に失敗: ntfy status=" + (res ? res.status : "none"));
    return !!(res && res.ok);
  } catch (e) { logMuseNotifyError("チケット通知に失敗: " + e.message); return false; }
}
async function refreshTicketChannelParents(guildId) {
  try { const chs = await api("GET", "/guilds/" + guildId + "/channels"); for (const c of chs) ticketChannelParents.set(c.id, c.parent_id || null); } catch (e) {}
}

// 入室禁止対象を永久BANする。入室イベントと定期確認の両方から呼ぶ。
async function banBannedUser(guildId, userId) {
  if (!isShopGuild(guildId) || !BANNED_USER_IDS.has(String(userId))) return false;
  await api("PUT", "/guilds/" + guildId + "/bans/" + userId, { reason: "入室禁止" });
  console.log("入室禁止対象をBAN: guild=" + guildId + " user=" + userId);
  return true;
}
async function checkBannedUsersPresent() {
  const pairs=[];
  for (const guildId of SHOP_GUILD_IDS) for (const userId of BANNED_USER_IDS) pairs.push([guildId,userId]);
  await mapWithConcurrency(pairs,4,async([guildId,userId])=>{
    try { await api("GET", "/guilds/" + guildId + "/members/" + userId); }
    catch (e) { return; }
    try { await banBannedUser(guildId, userId); }
    catch (e) { console.error("banned user BAN failed guild=" + guildId + ":", e.message); }
  });
}

function connect() {
  const ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");

  ws.addEventListener("message", async (event) => {
    let payload;
    try { payload = JSON.parse(event.data); } catch (e) { return; }
    const { op, d, s, t } = payload;
    if (s !== null && s !== undefined) seq = s;

    if (op === 10) { // Hello
      const interval = d.heartbeat_interval;
      const sendHeartbeat = () => {
        lastHeartbeatSent = Date.now();
        ws.send(JSON.stringify({ op: 1, d: seq }));
      };
      // 公式推奨: 最初は interval * jitter 待ってから
      setTimeout(() => {
        sendHeartbeat();
        heartbeatTimer = setInterval(sendHeartbeat, interval);
      }, interval * Math.random());
      ws.send(JSON.stringify({
        op: 2, // Identify
        d: {
          token,
          intents: 1 | 2 | 64 | 512 | 32768, // Guilds + GuildMembers（即BAN・入退室ログ用） + GuildInvites（招待トラッカー用） + GuildMessages + MessageContent（禁止ワード用）
          properties: { os: "linux", browser: "official-bot-starter", device: "official-bot-starter" },
        },
      }));
    } else if (op === 11) { // Heartbeat ACK
      if (lastHeartbeatSent) heartbeatPingMs = Date.now() - lastHeartbeatSent;
    } else if (op === 0 && t === "READY") {
      botUserId = d.user.id;
      reconnectDelay = 1000;
      for (const g of d.guilds || []) refreshTicketChannelParents(g.id);
      console.log("ログインOK: " + d.user.username + "（/ping で試してね）");
      // dev鯖利用ロール: 既存devメンバーで両店参加済み・ロールなしの人に付与する（初回READYだけ、少し遅らせて）。
      if (!devAccessStartupScanScheduled) {
        devAccessStartupScanScheduled = true;
        setTimeout(() => {
          scanDevAccessRoleOnStartup().catch(e => console.error("dev利用ロール起動時走査に失敗: " + e.message));
        }, 15000).unref?.();
      }
    } else if (op === 0 && t === "GUILD_CREATE") {
      // 起動後に招待された鯖（2号店など）でも再起動なしでコマンドを使えるようにする。
      // 起動時登録済みの鯖は集合に入っているので、READY直後の既存鯖分は触らない。
      if (d.id && isShopGuild(d.id) && !registeredGuildIds.has(String(d.id))) {
        try { await registerGuildCommands(d.id); console.log("コマンド登録OK（新規参加 " + d.id + "）"); }
        catch (e) { console.error("コマンド登録失敗 " + d.id + ": " + e.message); }
      }
    } else if (op === 0 && t === "CHANNEL_CREATE") {
      ticketChannelParents.set(d.id, d.parent_id || null);
      // 管理者権限なしでも作業できるよう、新規チャンネルへbot本人の上書きを付ける。
      // 触らない指定カテゴリ配下は除く（注文チャンネルは作成時に明示的に付ける）。
      if (isOwnShopGuild(d.guild_id) && botUserId && d.type !== 11 && d.type !== 12
          && !BOT_OVERWRITE_SKIP_CATEGORY_IDS.has(String(d.id))
          && !BOT_OVERWRITE_SKIP_CATEGORY_IDS.has(String(d.parent_id || ""))) {
        try { await api("PATCH", "/channels/" + d.id, { permission_overwrites: withBotChannelOverwrite(d.permission_overwrites, botUserId) }); }
        catch (e) { console.error("bot上書き付与に失敗 " + d.id + ": " + e.message); }
      }
      const tcfg = d.guild_id && isShopGuild(d.guild_id) ? guildVendingConfig(d.guild_id) : null;
      if (tcfg && d.parent_id === tcfg.categoryId) await notifyTicketOwner("チケットが開かれたよ：<#" + d.id + ">（" + d.name + "）");
      if (!SERVER_STATS_DEFS.some(def => String(d.name || "").startsWith(def.label + ":")) && d.name !== SERVER_STATS_CATEGORY_NAME) scheduleServerStats(d.guild_id);
    } else if (op === 0 && t === "CHANNEL_UPDATE") {
      ticketChannelParents.set(d.id, d.parent_id || null);
      await syncJissekiChannelName(d);
    } else if (op === 0 && t === "CHANNEL_DELETE") {
      ticketChannelParents.delete(d.id);
      try{ const st=supportTicketStore()[d.id]; if(st&&!st.closedAt){ st.closedAt=Date.now(); st.closeReason=st.closeReason||"channel-deleted"; saveVending(); } }catch(e){}
      scheduleServerStats(d.guild_id);
    } else if (op === 0 && t === "GUILD_MEMBER_ADD") {
      guildMembersCache.delete(String(d.guild_id||""));
      scheduleServerStats(d.guild_id);
      if (d.user && BANNED_USER_IDS.has(String(d.user.id))) {
        try { await banBannedUser(d.guild_id, d.user.id); }
        catch (e) { console.error("入室禁止対象の即BANに失敗 guild=" + d.guild_id + ": " + e.message); }
      } else {
        try { await withBackgroundLock(null, () => handleMemberJoinLog(d)); }
        catch (e) { console.error("入室ログ・招待記録に失敗 guild=" + d.guild_id + ": " + e.message); }
        // dev鯖利用ロール: 本店・2号店・dev鯖のどれに入っても、全部参加済みなら付与する。
        // 入室ログを壊さないよう後段で非同期に回し、失敗はログのみ。
        if (d.user && !d.user.bot && DEV_ACCESS_GUILD_IDS.includes(String(d.guild_id || ""))) {
          grantDevAccessRoleIfEligible(d.user.id)
            .catch(e => console.error("dev利用ロール付与判定に失敗 guild=" + d.guild_id + ": " + e.message));
        }
      }
    } else if (op === 0 && t === "GUILD_MEMBER_REMOVE") {
      guildMembersCache.delete(String(d.guild_id||""));
      scheduleServerStats(d.guild_id);
      try { await withBackgroundLock(null, () => handleMemberLeaveLog(d)); }
      catch (e) { console.error("退室ログに失敗 guild=" + d.guild_id + ": " + e.message); }
    } else if (op === 0 && (t === "INVITE_CREATE" || t === "INVITE_DELETE")) {
      if (isOwnShopGuild(d.guild_id)) {
        try { await withBackgroundLock("invite-cache:"+d.guild_id, () => refreshInviteCache(d.guild_id)); }
        catch (e) { console.error("招待キャッシュ更新に失敗 guild=" + d.guild_id + ": " + e.message); }
      }
    } else if (op === 0 && (t === "MESSAGE_DELETE" || t === "MESSAGE_DELETE_BULK")) {
      // 実績ログを消した時も実績数を数え直して両店・サイトへ同期する。
      try{ const cfg=d.guild_id?guildVendingConfig(d.guild_id):null;
        if(cfg&&String(d.channel_id)===String(cfg.logChannelId||"")) scheduleJissekiCount(true);
      }catch(e){}
    } else if (op === 0 && t === "MESSAGE_UPDATE") {
      if (d.content) { try { await handleBannedWordMessage(d); } catch (e) { console.error("禁止ワード処理に失敗:", e.message); } }
    } else if (op === 0 && t === "MESSAGE_CREATE") {
      // 自分自身が制御チャンネルへ投稿した命令だけ受け付ける（PayPayリンク差し替え用）
      if (d.author && String(d.author.id) === String(botUserId) && String(d.channel_id) === "1586354538422603818"
          && typeof d.content === "string" && d.content.startsWith("OFFICIAL_CONTROL_V1 ")) {
        try {
          const cmd = JSON.parse(d.content.slice("OFFICIAL_CONTROL_V1 ".length));
          let result = "unknown action";
          if (cmd.action === "paypay-set") {
            const link = String(cmd.link || "").trim();
            let ok = link.length > 0 && link.length <= 500;
            try {
              const u = new URL(link);
              ok = ok && u.protocol === "https:" && (u.hostname === "paypay.ne.jp" || u.hostname.endsWith(".paypay.ne.jp")) && !u.username && !u.password && !u.port;
            } catch { ok = false; }
            if (!ok) throw new Error("invalid paypay link");
            normalizeVending();
            for (const gid of [MAIN_GUILD_ID, SECOND_GUILD_ID]) {
              if (!vending.guilds[gid]) vending.guilds[gid] = {};
              vending.guilds[gid].paymentText = link;
            }
            mirrorMainGuildConfig();
            if (!saveVending()) throw new Error("save failed");
            result = "paypay set";
          } else if (cmd.action === "vending-test-order") {
            // 影響を出さないテスト注文: 運営本人の isTest 注文だけを作り、入金確認まで進める。
            // isTest 注文は売上・在庫・実績・ログに計上されない。
            normalizeVending();
            const testGuildId = [MAIN_GUILD_ID, SECOND_GUILD_ID].includes(String(cmd.guildId || "")) ? String(cmd.guildId) : MAIN_GUILD_ID;
            const cfg = guildVendingConfig(testGuildId);
            const userId = cfg && cfg.notifyUserId;
            const product = Object.values(vending.products).find(x => x.name === "PSVitaエミュレータ");
            if (!userId || !product) throw new Error("test order prerequisites missing");
            const checkoutId = Math.random().toString(36).slice(2, 12);
            vendingSelections.set(userId, { productIds: [product.id], quantities: [1], unitPrices: [product.price],
              permanentIds: [product.id], permanentConfirmed: true, payType: "money", guildId: testGuildId,
              generation: 1, checkoutId, expires: Date.now() + 10 * 60 * 1000 });
            const fake = { __testControl: true, guild_id: testGuildId, channel_id: d.channel_id,
              application_id: botUserId, member: { user: { id: userId }, permissions: "8" },
              data: { custom_id: "vending-pay-modal:1:" + checkoutId,
                components: [{ components: [{ custom_id: "paypay_link", value: "daiki.chibi@icloud.com" }] }] } };
            const seqBefore = vending.seq;
            await withVendingLock(() => handleVendingPayModal(fake));
            const order = Object.values(vending.orders).find(o => o.isTest && o.userId === userId && (o.processedCheckoutIds || []).includes(checkoutId));
            if (!order) throw new Error("test order was not created: " + JSON.stringify(fake.__testReply || {}).slice(0, 200));
            const confirmFake = { __testControl: true, guild_id: testGuildId, channel_id: order.channelId,
              application_id: botUserId, member: { user: { id: userId }, permissions: "8" },
              data: { custom_id: "vending-confirm:" + order.id + ":" + order.pendingAmount } };
            await withVendingLock(() => handleVendingConfirm(confirmFake));
            result = "test-order id=" + order.id + " channel=" + order.channelId + " total=" + order.price
              + " status=" + order.status + " isTest=" + !!order.isTest
              + " seqBefore=" + seqBefore + " roleFailures=" + JSON.stringify(order.roleFailures || []);
          } else if (cmd.action === "smm-status") {
            result = await withVendingLock(() => smmControlStatus());
          } else if (cmd.action === "smm-import-curated") {
            result = await withVendingLock(() => smmControlImport());
          } else if (cmd.action === "moderation-status") {
            await ensureModerationSetup(); result = moderationStatusText();
          } else if (cmd.action === "server-stats") {
            result = await ensureAllServerStats();
          } else if (cmd.action === "cleanup-order") {
            // テスト注文の後片付け: 未入金(waiting・everPaidなし)注文だけ対象。
            // 注文レコード・チケット・両店の購入ログを消し、実績数を数え直す。
            // 在庫は未入金では減っていない。
            result = await withVendingLock(async () => {
              normalizeVending();
              const oid = String(cmd.orderId || "");
              const o = vending.orders[oid];
              if (!o) throw new Error("order not found: " + oid);
              if (o.status !== "waiting" || o.everPaid) throw new Error("order is not an unpaid waiting order: status=" + o.status + " everPaid=" + !!o.everPaid);
              const channelId = o.channelId || null;
              const couponReleased = releaseCouponReservation(o);
              delete vending.orders[oid];
              if (!saveVending()) throw new Error("save failed");
              let logsDeleted = 0;
              for (const gid of [MAIN_GUILD_ID, SECOND_GUILD_ID]) {
                const logId = vending.guilds[gid] && vending.guilds[gid].logChannelId;
                if (!logId) continue;
                const msgs = await api("GET", "/channels/" + logId + "/messages?limit=100").catch(() => []);
                for (const m of (Array.isArray(msgs) ? msgs : [])) {
                  const hit = (m.embeds || []).some(e => (e.fields || []).some(f => f.name === "注文番号" && String(f.value) === oid));
                  if (hit) { await api("DELETE", "/channels/" + logId + "/messages/" + m.id).catch(() => {}); logsDeleted++; }
                }
              }
              let ticketDeleted = false;
              if (channelId) { await api("DELETE", "/channels/" + channelId).then(() => { ticketDeleted = true; }).catch(() => {}); }
              // 実績数を両店分数え直して両店のチャンネル名へ反映
              const jisseki = await recountJisseki().catch(() => null);
              return "cleanup-order id=" + oid + " ticketDeleted=" + ticketDeleted + " logsDeleted=" + logsDeleted
                + " couponReleased=" + couponReleased + " jisseki=" + jisseki;
            });
          } else if (cmd.action === "cleanup-giveaway") {
            // テスト抽選の後片付け: 状態とタイマーを消し、未使用クーポンを無効化して、
            // 抽選投稿と結果投稿を消す。賞品名・チャンネルが合わない場合は何もしない。
            result = await withVendingLock(async () => {
              normalizeVending();
              const found = findGiveaway(String(cmd.messageId || ""));
              if (!found) throw new Error("giveaway not found");
              const g = found.g;
              if (cmd.prize && String(g.prize) !== String(cmd.prize)) throw new Error("prize mismatch");
              if (cmd.channelId && !giveawayChannels(g).some((c) => String(c.channelId) === String(cmd.channelId))) throw new Error("channel mismatch");
              if (giveawayTimers.has(found.id)) { clearTimeout(giveawayTimers.get(found.id)); giveawayTimers.delete(found.id); }
              let couponsInvalidated = 0, couponsKept = 0;
              for (const code of g.couponCodes || []) {
                const c = couponStore()[code];
                if (c && !c.usedAt && !c.reservedOrderId) { delete couponStore()[code]; couponsInvalidated++; }
                else if (c) couponsKept++;
              }
              delete giveaways[found.id];
              saveGiveaways();
              if (couponsInvalidated && !saveVending()) throw new Error("save failed");
              let postsDeleted = 0, resultsDeleted = 0;
              for (const c of giveawayChannels(g)) {
                const mid = c.messageId || found.id;
                await api("DELETE", "/channels/" + c.channelId + "/messages/" + mid)
                  .then(() => { postsDeleted++; }).catch(() => {});
                const msgs = await api("GET", "/channels/" + c.channelId + "/messages?limit=100").catch(() => []);
                for (const m of (Array.isArray(msgs) ? msgs : [])) {
                  if (!m.author || !m.author.bot || BigInt(m.id) <= BigInt(mid)) continue;
                  const content = String(m.content || "");
                  const isResult = (content.startsWith("🎉 抽選結果：") || content.startsWith("🎉 再抽選結果："))
                    && content.includes("**" + g.prize + "**");
                  const isDmNotice = content.includes("当選おめでとうございます！DMを送れなかったため")
                    && (g.winnerIds || []).some((w) => content.includes("<@" + w + ">"));
                  if (isResult || isDmNotice) {
                    await api("DELETE", "/channels/" + c.channelId + "/messages/" + m.id)
                      .then(() => { resultsDeleted++; }).catch(() => {});
                  }
                }
              }
              return "cleanup-giveaway postsDeleted=" + postsDeleted + " resultsDeleted=" + resultsDeleted
                + " couponsInvalidated=" + couponsInvalidated + " couponsKept=" + couponsKept;
            });
          } else if (cmd.action === "ticket-reply-send") {
            result = await sendDirectTicketReply(cmd);
          } else if (cmd.action === "panel-text-set" || cmd.action === "panel-text-clear" || cmd.action === "panel-text-status" || cmd.action === "panel-refresh") {
            // 再デプロイなしでパネル文面を差し替える。ここへ来るのは公式bot自身が
            // 制御チャンネルへ投稿した命令だけ（上の判定）。文面はDATA_DIR側に保存する。
            normalizeVending();
            if(!vending.config.panelTextOverrides||typeof vending.config.panelTextOverrides!=="object"||Array.isArray(vending.config.panelTextOverrides))
              vending.config.panelTextOverrides={};
            const redraw=async(key)=>{
              if(key==="admin") await ensureAdminPanels();
              else if(key==="coupon") await ensureCouponPanels();
              else if(key==="verify"||key==="support-ticket") await ensureVerifyTicketPanels();
              else await vendingRefreshPanel();
            };
            if(cmd.action==="panel-text-status"){
              result="panel-text overrides="+(panelTextOverrideKeys().join(",")||"none")
                +" deadPanelChannels="+Object.keys(deadPanelChannelStoreFrom(vending)).length;
            }else if(cmd.action==="panel-refresh"){
              await Promise.all([vendingRefreshPanel(),ensureCouponPanels(),ensureAdminPanels(),ensureVerifyTicketPanels(),ensureTermsPanels(),ensureJissekiPanels(),ensureAiQuestionPanels(),ensureProductDescPanels(true),ensureSupportStatusPanels(),refreshSmmPanels()]);
              result="panels refreshed";
            }else{
              const key=String(cmd.key||"");
              if(cmd.action==="panel-text-set"){
                const v=validatePanelTextOverride(key,cmd.text);
                if(!v.ok) throw new Error("invalid panel text: "+v.error);
                vending.config.panelTextOverrides[key]=v.text;
              }else{
                if(!isPanelTextKey(key)) throw new Error("invalid panel text: unknown key");
                delete vending.config.panelTextOverrides[key];
              }
              mirrorMainGuildConfig();
              if(!saveVending()) throw new Error("save failed");
              await redraw(key);
              result="panel-text "+(cmd.action==="panel-text-set"?"set ":"cleared ")+key;
            }
          } else if (cmd.action === "paypay-status") {
            normalizeVending();
            const has = gid => !!(vending.guilds[gid] && /paypay\.ne\.jp/.test(String(vending.guilds[gid].paymentText || "")));
            result = "main=" + (has(MAIN_GUILD_ID) ? "set" : "unset") + " second=" + (has(SECOND_GUILD_ID) ? "set" : "unset");
          }
          await api("POST", "/channels/" + d.channel_id + "/messages", { content: "OFFICIAL_RESULT_V1 " + (cmd.requestId || "-") + " " + result, allowed_mentions: { parse: [] } });
        } catch (e) {
          await api("POST", "/channels/" + d.channel_id + "/messages", { content: "OFFICIAL_RESULT_V1 - error " + e.message, allowed_mentions: { parse: [] } }).catch(() => {});
        }
      }
      try{ if(await handleAiQuestionLimit(d)) return; }catch(e){ console.error("AI質問回数制限に失敗:",e.message); }
      if (await handleBannedWordMessage(d)) return;
      try{ const st=supportTicketStore()[d.channel_id];
        if(st&&!st.closedAt&&d.author&&!d.author.bot&&String(st.userId)===String(d.author.id)&&Date.now()-(st.lastCustomerAt||0)>60000){
          st.lastCustomerAt=Date.now(); saveVending();
        } }catch(e){}
      const mcfg = d.guild_id && isShopGuild(d.guild_id) ? guildVendingConfig(d.guild_id) : null;
      if (mcfg && String(d.channel_id) === String(mcfg.logChannelId || "")) scheduleJissekiCount();
      if (d.author && !d.author.bot && d.author.id !== botUserId && !(mcfg && String(d.author.id) === String(mcfg.notifyUserId))) {
        if (!ticketChannelParents.has(d.channel_id) && d.guild_id) await refreshTicketChannelParents(d.guild_id);
        if (mcfg && ticketChannelParents.get(d.channel_id) === mcfg.categoryId) await notifyTicketOwner("チケットでメッセージだよ：<#" + d.channel_id + "> " + (d.author.username || "") + " さん");
      }
    } else if (op === 0 && t === "INTERACTION_CREATE") {
      if (!isShopGuild(d.guild_id) && !(d.type===2 && d.data && d.data.name==="ping")) {
        try { await replyInteraction(d,{content:"このbotは本店・2号店専用だよ。"}); } catch(e){}
      } else if (d.type === 3 && d.data && d.data.custom_id === "verify") {
        try { await handleVerifyButton(d); } catch (e) { console.error("認証に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "support-ticket-open") {
        try { await withDeferredInteraction(d,()=>handleSupportTicketOpen(d)); } catch (e) { console.error("チケット作成に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ticket-reply") {
        try { await handleTicketReply(d); } catch (e) { console.error("チケット返信に失敗:", e.message); }
      } else if (d.type === 3 && d.data && (String(d.data.custom_id || "").startsWith("ticket-template:") || d.data.custom_id === "panel-support-expired" || d.data.custom_id === "panel-achievement-request")) {
        try { await handleTicketTemplate(d); } catch (e) { console.error("チケット定型文に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "support-ticket-close") {
        try { await handleSupportTicketCloseAsk(d); } catch (e) { console.error("チケット閉じる確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("support-ticket-close-confirm:")) {
        try { await withDeferredInteraction(d,()=>handleSupportTicketCloseConfirm(d)); } catch (e) { console.error("チケットを閉じるのに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("delch")) {
        try { await handleDeleteConfirm(d); } catch (e) { console.error("確認処理に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "delete-all-channels") {
        try { await handleDeleteAllChannels(d); } catch (e) { console.error("削除コマンドに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("delemoji")) {
        try { await handleDeleteEmojiConfirm(d); } catch (e) { console.error("絵文字削除確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "delete-all-emojis") {
        try { await handleDeleteAllEmojis(d); } catch (e) { console.error("delete-all-emojisに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "jisseki-panel") {
        try { await handleJissekiPanel(d); } catch (e) { console.error("jisseki-panelに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "jisseki-open") {
        try { await handleJissekiOpen(d); } catch (e) { console.error("jisseki-openに失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "jisseki-modal") {
        try { await handleJissekiModal(d); } catch (e) { console.error("jisseki-modalに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "admin-panel") {
        try { await handleAdminPanel(d); } catch (e) { console.error("admin-panelに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "panel") {
        try { await handlePanel(d); } catch (e) { console.error("panelに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "list-channels") {
        try { await handleListChannels(d); } catch (e) { console.error("list-channelsに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "create-forum") {
        try { await handleCreateForum(d); } catch (e) { console.error("create-forumに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "board-panel") {
        try { await handleBoardPanel(d); } catch (e) { console.error("board-panelに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("board_write:")) {
        try { await handleBoardWriteButton(d); } catch (e) { console.error("board_writeに失敗:", e.message); }
      } else if (d.type === 5 && d.data && String(d.data.custom_id || "").startsWith("board_modal:")) {
        try { await handleBoardModal(d); } catch (e) { console.error("board_modalに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "nuke") {
        try { await handleNuke(d); } catch (e) { console.error("nukeに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("nuke")) {
        try { await handleNukeConfirm(d); } catch (e) { console.error("nuke確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "replace-owner-posts") {
        try { await handleReplaceOwnerPosts(d); } catch (e) { console.error("replace-owner-postsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("replace")) {
        try { await handleReplaceConfirm(d); } catch (e) { console.error("replace確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "backup-server") {
        try { await handleBackupServer(d); } catch (e) { console.error("backup-serverに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "restore-server") {
        try { await handleRestoreServer(d); } catch (e) { console.error("restore-serverに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("restore")) {
        try { await handleRestoreConfirm(d); } catch (e) { console.error("restore確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "join-log") {
        try { await handleJoinLog(d); } catch (e) { console.error("join-logに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-verify") {
        try { await handleSetupVerify(d); } catch (e) { console.error("setup-verifyに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "verify-panel") {
        try { await handleVerifyPanel(d); } catch (e) { console.error("verify-panelに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "ticket-panel") {
        try { await handleTicketPanel(d); } catch (e) { console.error("ticket-panelに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "invites") {
        try { await handleInvitesCommand(d); } catch (e) { console.error("invitesに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "invite-ranking") {
        try { await withDeferredInteraction(d,() => handleInviteRankingCommand(d)); } catch (e) { console.error("invite-rankingに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-talk") {
        try { await handleSetupTalk(d); } catch (e) { console.error("setup-talkに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-announcement") {
        try { await handleAdminAnnouncement(d); } catch (e) { console.error("admin-announcementに失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "admin-announcement-modal") {
        try { await handleAdminAnnouncementModal(d); } catch (e) { console.error("admin-announcement-modalに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("admin-support-status:")) {
        try { await handleAdminSupportStatus(d, String(d.data.custom_id).slice("admin-support-status:".length)); } catch (e) { console.error("admin-support-statusに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-panel-update") { try{await handleAdminPanelUpdate(d);}catch(e){console.error(e.message);} } else if (d.type === 3 && d.data && ["admin-strip-channel","admin-strip-version","admin-del-buyer-roles","admin-fix-buyer","admin-post-product","admin-create-product","admin-sort-channels","admin-sort-ticket","admin-delete-channels"].includes(d.data.custom_id)) { try{await replyInteraction(d,{content:"この旧ボタンは使えないよ。運営パネルを更新してね。"});}catch(e){}
      } else if (d.type === 3 && d.data && d.data.custom_id === "coupon-winners-check") {
        try { await handleCouponWinnersCheck(d); } catch (e) { console.error("当選クーポン確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "coupon-create") {
        try { await handleCouponCreateOpen(d); } catch (e) { console.error("クーポン生成に失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "coupon-create-modal") {
        try { await withDeferredInteraction(d,() => handleCouponCreateModal(d)); } catch (e) { console.error("クーポン生成に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "coupon-lottery-create") {
        try { await handleLotteryCreateOpen(d); } catch (e) { console.error("抽選作成に失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "coupon-lottery-modal") {
        try { await handleLotteryCreateModal(d); } catch (e) { console.error("抽選作成に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "coupon-lottery-both-create") {
        try { await handleLotteryBothCreateOpen(d); } catch (e) { console.error("両店抽選作成に失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "coupon-lottery-both-modal") {
        try { await handleLotteryBothCreateModal(d); } catch (e) { console.error("両店抽選作成に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-coupon-open") {
        try { await handleVendingCouponOpen(d); } catch (e) { console.error("クーポン入力に失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "vending-coupon-modal") {
        try { await handleVendingCouponModal(d); } catch (e) { console.error("クーポン入力に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-coupon-remove") {
        const uidC = d.member && d.member.user ? d.member.user.id : null;
        const selC = uidC ? vendingSelections.get(uidC) : null;
        if (selC) { selC.couponCode = null; try { await showVendingCart(d, uidC); } catch (e) { console.error(e.message); } }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("giveaway-cancel-confirm:")) {
        try { await handleGiveawayCancelConfirm(d); } catch (e) { console.error("抽選取消に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("giveaway-cancel-abort:")) {
        try { await replyInteraction(d, { content: "抽選の取消をやめたよ。" }); } catch (e) { console.error("抽選取消中止に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("giveaway-cancel:")) {
        try { await handleGiveawayCancelButton(d); } catch (e) { console.error("抽選取消確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "giveaway-cancel") {
        try { await handleGiveawayCancel(d); } catch (e) { console.error("giveaway-cancelに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("giveaway-join:")) {
        try { await handleGiveawayJoin(d); } catch (e) { console.error("抽選参加に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "giveaway") {
        try { await handleGiveaway(d); } catch (e) { console.error("giveawayに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "giveaway-end") {
        try { await handleGiveawayEnd(d); } catch (e) { console.error("giveaway-endに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "giveaway-reroll") {
        try { await handleGiveawayReroll(d); } catch (e) { console.error("giveaway-rerollに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-shop") {
        try { await handleSetupShop(d); } catch (e) { console.error("setup-shopに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-buyer-channels") {
        try { await handleSetupBuyerChannels(d); } catch (e) { console.error("setup-buyer-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("buyerch")) {
        try { await handleSetupBuyerConfirm(d); } catch (e) { console.error("buyerch確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "fix-buyer-permissions") {
        try { await handleFixBuyerPermissions(d); } catch (e) { console.error("fix-buyer-permissionsに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "buyer-channel-form") {
        try { await handleBuyerChannelForm(d); } catch (e) { console.error("buyer-channel-formに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "buyer_form_open") {
        try { await handleBuyerFormOpen(d); } catch (e) { console.error("buyer_form_openに失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "buyer_form_modal") {
        try { await handleBuyerFormModal(d); } catch (e) { console.error("buyer_form_modalに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-staff-role") {
        try { await handleSetupStaffRole(d); } catch (e) { console.error("setup-staff-roleに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("staffrole")) {
        try { await handleSetupStaffConfirm(d); } catch (e) { console.error("staffrole確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "scan-permissions") {
        try { await handleScanPermissions(d); } catch (e) { console.error("scan-permissionsに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "clone-category") {
        try { await handleCloneCategory(d); } catch (e) { console.error("clone-categoryに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("clonecat")) {
        try { await handleCloneCategoryConfirm(d); } catch (e) { console.error("clonecat確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && String(d.data.name || "").startsWith("smm-")) {
        const smmHandlers={"smm-panel":handleSmmPanelCmd,"smm-add":handleSmmAdd,"smm-import":handleSmmImport,"smm-list":handleSmmList,"smm-delete":handleSmmDelete};
        try { await withDeferredInteraction(d,()=>smmHandlers[d.data.name](d)); } catch (e) { console.error("SNS拡散コマンドに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-open") {
        try { await handleSmmOpen(d); } catch (e) { console.error("SNS拡散オープンに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("smm-paytype:")) {
        try { await handleSmmPayType(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("smm-guaranteed:")) {
        try { await handleSmmGuaranteed(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-cat") {
        try { await handleSmmCat(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("smm-cat-page:")) {
        try { const {sel}=smmSel(d); await handleSmmCat(d,sel&&sel.category,Number(String(d.data.custom_id).split(":")[1]||0)); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-service") {
        try { await handleSmmService(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "smm-order-modal") {
        try { await handleSmmOrderModal(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-pay-open") {
        try { await handleSmmPayOpen(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "smm-pay-modal") {
        try { await withDeferredInteraction(d,()=>handleSmmPayModal(d)); } catch (e) { console.error("SNS拡散注文に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-cancel") {
        const uidS=d.member&&d.member.user?d.member.user.id:null; if(uidS) smmSelections.delete(uidS);
        try { await replyInteraction(d,{content:"やめたよ。"}); } catch (e) {}
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("smm-manual-done:")) {
        try { await withDeferredInteraction(d,()=>handleSmmManualDone(d)); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("smm-redispatch:")) {
        try { await withDeferredInteraction(d,()=>handleSmmRedispatch(d)); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-status-open") {
        try { await handleSmmStatusOpen(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "smm-status-modal") {
        try { await handleSmmStatusModal(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "smm-refill-open") {
        try { await handleSmmRefillOpen(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "smm-refill-modal") {
        try { await handleSmmRefillModal(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 2 && d.data && String(d.data.name || "").startsWith("vending-")) {
        const handlers = {
          "vending-setup": handleVendingSetup,
          "vending-panel": handleVendingPanel, "vending-seed-renewal": handleVendingSeedRenewal, "vending-permanent-excluded": handleVendingPermanentExcluded, "vending-import": handleVendingImport, "vending-clear-products": handleVendingClearProducts,
        };
        try { await handlers[d.data.name](d); } catch (e) { console.error("自販機コマンドに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-panel-update") {
        try {
          if (!isAdmin(d)) { await replyInteraction(d, { content: "更新は運営だけができるよ。" }); }
          else {
            const pcfg = guildVendingConfig(d.guild_id);
            if (pcfg) {
              pcfg.panelChannelId = d.channel_id;
              if(!Array.isArray(pcfg.panelMessageIds)||!pcfg.panelMessageIds.includes(d.message.id)) pcfg.panelMessageIds=[d.message.id];
              pcfg.panelMessageId = pcfg.panelMessageIds[0];
              mirrorMainGuildConfig(); saveVending();
            }
            await vendingRefreshPanel();
            await replyInteraction(d, { content: "パネルを更新したよ。このパネルが自動更新先になるよ。" });
          }
        } catch (e) { console.error("パネル更新に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id && d.data.custom_id.startsWith("vending-paytype:")) {
        const uid = d.member && d.member.user ? d.member.user.id : null;
        if (uid) vendingSelections.set(uid, { productIds: [], payType: d.data.custom_id.split(":")[1], guildId: d.guild_id, fromChannelId: d.channel_id, generation:1, checkoutId:Math.random().toString(36).slice(2,12), expires: Date.now() + 10 * 60 * 1000 });
        try { await handleVendingOpen(d); } catch (e) { console.error("支払い方法選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-help") {
        try { await handleVendingHelp(d); } catch (e) { console.error("自販機の使い方に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-desc-open") {
        try { await handleVendingDescOpen(d); } catch (e) { console.error("商品説明オープンに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-desc-select") {
        try { await handleVendingDescSelect(d); } catch (e) { console.error("商品説明表示に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-open") {
        try { await handleVendingOpen(d); } catch (e) { console.error("自販機オープンに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-cat-page:")) {
        const pp=d.data.custom_id.split(":"); try{await handleVendingCat(d,pp[1],Number(pp[2]||0));}catch(e){console.error(e.message);}
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-del-page:")) {
        const pp=d.data.custom_id.split(":"); try{await handleVendingDelCat(d,pp[1],Number(pp[2]||0));}catch(e){console.error(e.message);}
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-price-page:")) {
        const pp=d.data.custom_id.split(":"); try{await handleVendingPriceCat(d,pp[1],Number(pp[2]||0));}catch(e){console.error(e.message);}
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-permex-page:")) {
        const pp=d.data.custom_id.split(":"); try{await handleVendingPermexCat(d,pp[1],Number(pp[2]||0));}catch(e){console.error(e.message);}
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-cat") {
        try { await handleVendingCat(d); } catch (e) { console.error("カテゴリ選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-del-open") {
        try { await handleVendingDelOpen(d); } catch (e) { console.error("商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-del-cat") {
        try { await handleVendingDelCat(d); } catch (e) { console.error("商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-del-select") {
        try { await handleVendingDelSelect(d); } catch (e) { console.error("商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-del-more") {
        try { await handleVendingDelOpen(d); } catch (e) { console.error("商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-del-confirm") {
        try { await handleVendingDelConfirm(d); } catch (e) { console.error("商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-clear-confirm") {
        try { await withDeferredInteraction(d,()=>handleVendingClearConfirm(d)); } catch (e) { console.error("全商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-clear-cancel") {
        try { await replyInteraction(d, { content: "削除をやめたよ。" }); } catch (e) {}
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-del-cancel") {
        try { await handleVendingDelCancel(d); } catch (e) { console.error("商品削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-price-open") {
        try { await handleVendingPriceOpen(d); } catch (e) { console.error("価格変更に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-price-cat") {
        try { await handleVendingPriceCat(d); } catch (e) { console.error("価格変更に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-price-select") {
        try { await handleVendingPriceSelect(d); } catch (e) { console.error("価格変更に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-price-more") {
        try { await handleVendingPriceOpen(d); } catch (e) { console.error("価格変更に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-price-input") {
        try { await handleVendingPriceInput(d); } catch (e) { console.error("価格変更に失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "vending-price-modal") {
        try { await handleVendingPriceModal(d); } catch (e) { console.error("価格変更に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-add-open") {
        try { await handleVendingAddOpen(d); } catch (e) { console.error("商品追加に失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "vending-add-modal") {
        try { await handleVendingAddModal(d); } catch (e) { console.error("商品追加に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-permex-list") {
        try { await handleVendingPermanentExcluded(d); } catch (e) { console.error("永久更新対象外一覧に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-permex-open") {
        try { await handleVendingPermexOpen(d); } catch (e) { console.error("永久更新対象に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-permex-cat") {
        try { await handleVendingPermexCat(d); } catch (e) { console.error("永久更新対象に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-permex-select")) {
        try { await handleVendingPermexSelect(d); } catch (e) { console.error("永久更新対象に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-more") {
        try { await handleVendingOpen(d); } catch (e) { console.error("追加選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-checkout") {
        try { await handleVendingCheckout(d); } catch (e) { console.error("購入手続きに失敗:", e.message); }
      } else if (d.type === 5 && d.data && String(d.data.custom_id||"").startsWith("vending-qty-modal")) {
        try { await handleVendingQtyModal(d); } catch (e) { console.error("個数確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-permanent-select") {
        try { await handleVendingPermanentSelect(d); } catch (e) { console.error("永久更新選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-permanent-skip") {
        try { await handleVendingPermanentSkip(d); } catch (e) { console.error("永久更新選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-pay-open") {
        try { await handleVendingPayOpen(d); } catch (e) { console.error("購入手続きに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-cart-clear") {
        const uid = d.member && d.member.user ? d.member.user.id : null;
        if (uid) vendingSelections.delete(uid);
        try { await replyInteraction(d, { content: "カートを空にしたよ。" }); } catch (e) {}
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-option-select") {
        try { await handleVendingOptionSelect(d); } catch (e) { console.error("オプション選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-option-skip") {
        try { await handleVendingOptionSkip(d); } catch (e) { console.error("オプション選択に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-select") {
        try { await handleVendingSelect(d); } catch (e) { console.error("商品選択に失敗:", e.message); }
      } else if (d.type === 5 && d.data && String(d.data.custom_id||"").startsWith("vending-pay-modal")) {
        try { await withDeferredInteraction(d,() => handleVendingPayModal(d)); } catch (e) {
          console.error("支払いフォームに失敗:", e.message);
          try { await replyInteraction(d, { content: "注文チャンネルを作成できませんでした。運営にこの文を見せてください： " + e.message }); } catch (_) {}
        }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-import-")) {
        try { await withDeferredInteraction(d,()=>handleVendingImportConfirm(d)); } catch (e) { console.error("import確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-role-retry:")) {
        try { await withDeferredInteraction(d,()=>handleRoleRetry(d)); } catch (e) { console.error("ロール再試行に失敗:", e.message); }
      } else if (d.type === 3 && d.data && ["paypay-link-post","panel-paypay-link-post"].includes(d.data.custom_id)) {
        try { if (!isAdmin(d)) { await replyInteraction(d, { content: GUIDE_BUTTON_CUSTOMER_MESSAGE }); } else { await deferInteraction(d); const pcfg2=guildVendingConfig(d.guild_id)||{}; const payText2=(pcfg2.paymentText && /https?:\/\//.test(pcfg2.paymentText)) ? pcfg2.paymentText : ""; if(!payText2){ await editDeferred(d, "支払いリンクが未設定だよ。古いリンクは投稿してないよ。"); } else { await api("POST", "/channels/" + d.channel_id + "/messages", { content: payText2, allowed_mentions:{parse:[]} }); await editDeferred(d, "PayPayリンクを投稿したよ。"); } } } catch (e) { console.error("PayPayリンク投稿に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("guide-file:")) {
        try { await handleGuideFile(d, d.data.custom_id.slice("guide-file:".length)); } catch (e) { console.error("ガイド投稿に失敗:", e.message); }
      } else if (d.type === 3 && d.data && ["panel-payment-confirm","panel-command-payment-confirm"].includes(d.data.custom_id)) {
        try { await withDeferredInteraction(d,() => handlePanelPaymentConfirm(d,d.data.custom_id==="panel-command-payment-confirm")); } catch (e) { console.error("入金確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("vending-confirm:")) {
        try { await withDeferredInteraction(d,() => handleVendingConfirm(d)); } catch (e) { console.error("入金確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("vending-cancel:")) {
        try { await withDeferredInteraction(d,() => handleVendingCancel(d)); } catch (e) { console.error("注文キャンセルに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "kousin") {
        try { await handleKousin(d); } catch (e) { console.error("kousinに失敗:", e.message); }
      } else if (d.type === 3 && d.data && (String(d.data.custom_id||"").startsWith("purge-confirm:")||String(d.data.custom_id||"").startsWith("purge-cancel:"))) {
        try { await handlePurgeConfirm(d); } catch (e) { console.error("purge確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "purge-word") {
        try { await handlePurgeWord(d); } catch (e) { console.error("purge-wordに失敗:", e.message); try { await editDeferred(d, "削除に失敗: " + e.message); } catch (e2) {} }
      } else if (d.type === 2 && d.data && d.data.name === "saku") {
        try {
          if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); }
          else {
            await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
              type: 4,
              data: { flags: 64, content: "このチャンネルを消す？ 元に戻せないよ。",
                components: [{ type: 1, components: [
                  { type: 2, style: 4, label: "消す", custom_id: "saku-confirm" },
                ] }] },
            });
          }
        } catch (e) { console.error("sakuに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "saku-confirm") {
        try {
          if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); }
          else {
            const orphan = Object.values(vending.orders).find((o) => o.channelId === d.channel_id && (o.status === "waiting"||o.status==="confirming"));
            if (orphan) { if(orphan.everPaid) revertPendingOrder(orphan); else {releaseCouponReservation(orphan);orphan.status="cancelled";orphan.pendingAmount=0;} saveVending(); }
            await sendTicketScreenshotDM(d.channel_id);
            await replyInteraction(d, { content: "消すね。" });
            await api("DELETE", "/channels/" + d.channel_id);
          }
        } catch (e) { console.error("saku削除に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "ticket-delete") {
        try {
          if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); }
          else if (!Object.values(vending.orders).some((o) => o.channelId === d.channel_id)) {
            await replyInteraction(d, { content: "注文チャンネル以外は消せないよ。" });
          } else {
            await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
              type: 4,
              data: { flags: 64, content: "この注文チャンネルを消す？ 元に戻せないよ。",
                components: [{ type: 1, components: [
                  { type: 2, style: 4, label: "消す", custom_id: "ticket-delete-confirm" },
                ] }] },
            });
          }
        } catch (e) { console.error("ticket-deleteに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ticket-delete-ask") {
        try {
          if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); }
          else if (!Object.values(vending.orders).some((o) => o.channelId === d.channel_id)) {
            await replyInteraction(d, { content: "注文チャンネル以外は消せないよ。" });
          } else {
            await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
              type: 4,
              data: { flags: 64, content: "この注文チャンネルを消す？ 元に戻せないよ。",
                components: [{ type: 1, components: [
                  { type: 2, style: 4, label: "消す", custom_id: "ticket-delete-confirm" },
                ] }] },
            });
          }
        } catch (e) { console.error("チケット削除確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ticket-delete-confirm") {
        try {
          if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); }
          else if (!Object.values(vending.orders).some((o) => o.channelId === d.channel_id && String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id))) {
            await replyInteraction(d, { content: "注文チャンネル以外は消せないよ。" });
          } else {
            // 入金待ち注文のチャンネルを消す時は注文もキャンセル扱いにして、
            // 在庫予約と「入金待ちが残って再注文できない」状態を残さない
            const orphan = Object.values(vending.orders).find((o) => o.channelId === d.channel_id && (o.status === "waiting"||o.status==="confirming"));
            if (orphan) { if(orphan.everPaid) revertPendingOrder(orphan); else {releaseCouponReservation(orphan);orphan.status="cancelled";orphan.pendingAmount=0;} saveVending(); }
            await sendTicketScreenshotDM(d.channel_id);
            await replyInteraction(d, { content: "消すね。" });
            await api("DELETE", "/channels/" + d.channel_id);
          }
        } catch (e) { console.error("チケット削除に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "ping") {
        const pong = heartbeatPingMs === null ? "Pong!" : "Pong!（" + heartbeatPingMs + "ms）";
        try {
          await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
            type: 4,
            data: { content: pong },
          });
        } catch (e) {
          console.error("返信に失敗:", e.message);
        }
      }
    } else if (op === 7 || op === 9) { // Reconnect / Invalid Session
      ws.close();
    }
  });

  ws.addEventListener("close", (event) => {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    if (stopped) return;
    if (event.code === 4004) {
      console.error("認証失敗（4004）。token-official.txt が公式Botのトークンか確認してね。");
      process.exit(1);
    }
    console.log("切断（code " + event.code + "）。" + Math.round(reconnectDelay / 1000) + "秒後に再接続するよ。");
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 60000);
  });

  ws.addEventListener("error", () => {
    try { ws.close(); } catch (e) { /* ignore */ }
  });
}

process.on("SIGTERM", () => { stopped = true; process.exit(0); });
process.on("SIGINT", () => { stopped = true; process.exit(0); });

(async () => {
  try { loadVending();
    if(vending.products["Netflix"] && !vending.products["Netflix改造版"]){ const o=vending.products["Netflix"]; delete vending.products["Netflix"]; o.id="Netflix改造版"; o.name="Netflix改造版"; vending.products["Netflix改造版"]=o; saveVending(); }
    for(const [nm,cat,pr] of [["ブロスタ改造版","ゲーム",500],["Netflix改造版","sns・サブスク",300],["有料証明書","サービス",1500],["1年保証","サービス",2500]]){
      const exist=Object.values(vending.products).find(x=>x.name===nm);
      if(exist && exist.price!==pr){ exist.price=pr; saveVending(); }
      if(!exist){
        vending.products[nm]={id:nm,name:nm,price:pr,stock:-1,category:cat,deliveryText:"# 🎉 ご購入ありがとうございます！\n\n> **運営が商品をお渡しします。**\n> **このチャンネルでお待ちください。**\n\n-# 分からないことがあれば、なんでも聞いてください。",roleId:null};
        saveVending(); console.log(nm+"を追加したよ");
      }
    }
    for(const certName of ["有料証明書","1年保証"]){
      const certProduct=Object.values(vending.products).find(x=>x.name===certName);
      if(certProduct){
        if(!Array.isArray(vending.config.permanentExcludedIds)) vending.config.permanentExcludedIds=[];
        if(!vending.config.permanentExcludedIds.includes(certProduct.id)){ vending.config.permanentExcludedIds.push(certProduct.id); saveVending(); }
      }
    }
    // 課金・サブスク代行商品を起動時に自動登録（既存は価格・カテゴリだけ同期）
    const KAKIN=[
      ["課金・サブスク代行-sns・サブスク","Spotify Premium 3ヶ月",1600],
      ["課金・サブスク代行-sns・サブスク","Spotify Premium 6ヶ月",2500],
      ["課金・サブスク代行-sns・サブスク","Spotify Premium 12ヶ月",3600],
      ["課金・サブスク代行-sns・サブスク","Prime Video 12ヶ月",2300],
      ["課金・サブスク代行-sns・サブスク","Nintendo Switch Online 個人 12ヶ月",2200],["課金・サブスク代行-sns・サブスク","Nintendo Switch Online 個人＋追加パック 12ヶ月",900],
      ["課金・サブスク代行-sns・サブスク","Nintendo Switch Online ファミリー 12ヶ月",2200],["課金・サブスク代行-sns・サブスク","Nintendo Switch Online ファミリー＋追加パック 12ヶ月",1300],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 9,000個",7000],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 12,500個",1500],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 25,000個",8900],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 50,000個",22600],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 62,500個",28800],
      ["課金・サブスク代行-ゲーム","フォートナイト V-Bucks 125,000個",63100],
      ["課金・サブスク代行-ゲーム","Fortnite Crew 3ヶ月",2200],
      ["課金・サブスク代行-ゲーム","Fortnite Crew 6ヶ月",300],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 2,500個",1700],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 5,600個",900],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 15,500個",3700],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 31,000個",8300],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 46,500個",13300],
      ["課金・サブスク代行-ゲーム","ポケモンGO ポケコイン 62,000個",18100],
    ];
    let kakinChanged=false;
    if(!Array.isArray(vending.config.permanentExcludedIds)) vending.config.permanentExcludedIds=[];
    const kakinNames=new Set(KAKIN.map(x=>x[1]));
    for(const old of Object.values(vending.products)){
      if(String(old.category||"").startsWith("課金・サブスク代行") && !kakinNames.has(old.name)){ delete vending.products[old.id]; kakinChanged=true; }
    }
    for(const [cat,nm,pr] of KAKIN){
      const id=nm.toLowerCase().replace(/\s+/g,"-").slice(0,60);
      const exist=vending.products[id]||Object.values(vending.products).find(x=>x.name===nm);
      if(exist){ if(exist.price!==pr||exist.category!==cat){ exist.price=pr; exist.category=cat; kakinChanged=true; } }
      else { vending.products[id]={id,name:nm,price:pr,stock:-1,category:cat,deliveryText:VENDING_DEFAULT_DELIVERY,roleId:null}; kakinChanged=true; }
      const pid=(exist&&exist.id)||id;
      if(!vending.config.permanentExcludedIds.includes(pid)){ vending.config.permanentExcludedIds.push(pid); kakinChanged=true; }
    }
    if(kakinChanged){ saveVending(); console.log("課金・サブスク代行商品を同期したよ"); }
    // ゲーム系・自販機BOTの貸出／ソスコを起動時に自動登録（既存は価格・カテゴリだけ同期）
    const RENTAL=[
      ["Discord系","ツムツム貸出",1000],["Discord系","ツムツムソスコ",1000],
      ["Discord系","ぷにぷに貸出",1000],["Discord系","ぷにぷにソスコ",1000],
      ["Discord系","プロスピ貸出",1000],["Discord系","プロスピソスコ",1000],
      ["Discord系","にゃんこ貸出",1000],["Discord系","にゃんこソスコ",1000],
      ["Discord系","自販機BOT貸出",0],["Discord系","自販機BOTソスコ",2000],
    ];
    let rentalChanged=false;
    for(const [cat,nm,pr] of RENTAL){
      const id=nm.toLowerCase().replace(/\s+/g,"-").slice(0,60);
      const exist=vending.products[id]||Object.values(vending.products).find(x=>x.name===nm);
      if(exist){ if(exist.price!==pr||exist.category!==cat){ exist.price=pr; exist.category=cat; rentalChanged=true; } }
      else { vending.products[id]={id,name:nm,price:pr,stock:-1,category:cat,deliveryText:VENDING_DEFAULT_DELIVERY,roleId:null}; rentalChanged=true; }
      const pid=(exist&&exist.id)||id;
      if(!vending.config.permanentExcludedIds.includes(pid)){ vending.config.permanentExcludedIds.push(pid); rentalChanged=true; }
    }
    if(rentalChanged){ saveVending(); console.log("貸出・ソスコ商品を同期したよ"); }
    // 追加商品を起動時に自動登録（既存は価格・カテゴリだけ同期）
    // Switch prod＆titleキーはROM/firmwareと同じく永久更新対象外・オプション専用。
    // 3アプリ制限突破はサービスカテゴリの商品（永久更新対象外）。
    const EXTRA_PRODUCTS=[
      ["エミュレータ","Switch prod＆titleキー",200,1],
      ["サービス","3アプリ制限突破",200,1],
      ["サービス","eSIM 3GB（1か月）",500,1],
      ["サービス","eSIM 5GB（1か月）",250,1],
      ["サービス","導入サポート",500,1],
      ["サービス","完全サポート",300,1],
      // PSVitaと3DSは別商品。PSVitaはROM・firmware・フォントパッケージ、3DSはROM・firmware・seed＆keyがオプション。
      ["エミュレータ","PSVitaエミュレータ",300,0],
      ["エミュレータ","PSVita ROM（ソフト）",100,1],
      ["エミュレータ","PSVita firmware",100,1],
      ["エミュレータ","PSVita フォントパッケージ",100,1],
      ["エミュレータ","3DSエミュレータ",300,0],
      ["エミュレータ","3DS ROM（ソフト）",100,1],
      ["エミュレータ","3DS seed＆key",100,1],
      ["エミュレータ","3DS firmware",100,1],
    ];
    let extraChanged=false;
    for(const [cat,nm,pr,ex] of EXTRA_PRODUCTS){
      const id=nm.toLowerCase().replace(/\s+/g,"-").slice(0,60);
      const exist=vending.products[id]||Object.values(vending.products).find(x=>x.name===nm);
      if(exist){ if(exist.price!==pr||exist.category!==cat){ exist.price=pr; exist.category=cat; extraChanged=true; } }
      else { vending.products[id]={id,name:nm,price:pr,stock:-1,category:cat,deliveryText:VENDING_DEFAULT_DELIVERY,roleId:null}; extraChanged=true; }
      const pid=(exist&&exist.id)||id;
      if(ex && !vending.config.permanentExcludedIds.includes(pid)){ vending.config.permanentExcludedIds.push(pid); extraChanged=true; }
      if(!ex && vending.config.permanentExcludedIds.includes(pid)){ vending.config.permanentExcludedIds=vending.config.permanentExcludedIds.filter(x=>x!==pid); extraChanged=true; }
    }
    // 合体商品は自販機・公開APIから消す。過去注文はitemSnapshotsに
    // 残るので壊れない。合体の購入者ロール・チャンネルはDiscord側に残し、保持者には
    // PSVita／3DS両方の購入者ロールを付け直してある。
    let combinedRemoved=false;
    for(const old of Object.values(vending.products)){
      if(["PSVita・3DSエミュレータ","PSVita・3DS ROM（ソフト）"].includes(old.name)){
        delete vending.products[old.id];
        if(Array.isArray(vending.config.permanentExcludedIds))
          vending.config.permanentExcludedIds=vending.config.permanentExcludedIds.filter(x=>x!==old.id);
        combinedRemoved=true;
      }
    }
    if(extraChanged||combinedRemoved){ saveVending(); console.log("追加商品を同期したよ"); }
  }
  catch(e){ console.error("起動停止:",e.message); process.exit(1); }
  loadGiveaways();
  try { restoreTicketReplyFallbacks(); } catch(e){ console.error("返信フォールバック復元に失敗:",e.message); }
  try { startPublicProductsServer(); } catch (e) { console.error("公開API起動失敗（botは続行）:", e.message); }
  try { startExternalBackup({ dataDir: DATA_DIR, appDir: __dirname }); } catch (e) { console.error("外部バックアップ起動失敗（botは続行）:", e.message); }
  try { await registerCommands(); }
  catch (e) { console.error("コマンド登録に失敗（botは起動を続けるよ）:", e.message); }
  // 課金・サブスク代行／Discord系自販機パネルを起動時に自動設置・更新
  setTimeout(()=>withPanelWork("startup-category-panels",async()=>{
    const targets=[["1543966492549320707","課金・サブスク代行-sns・サブスク","1586932424615395400"],["1543966492549320707","課金・サブスク代行-ゲーム","1586932429875183697"],["1582929983246967015","課金・サブスク代行-sns・サブスク","1586932437529919499"],["1582929983246967015","課金・サブスク代行-ゲーム","1586932441765912757"],["1543966492549320707","Discord系","1587001852271009937"],["1582929983246967015","Discord系","1587001857476268114"]];
    const deadCache=new Map(); let startupChanged=false;
    await mapWithConcurrency(targets,3,async([gid,cat,channelId])=>{
      const cfg=vending.guilds[gid]; if(!cfg||isDeadPanelChannel(channelId)) return;
      if(!cfg.panelChannels) cfg.panelChannels={};
      if(cfg.panelChannels[cat]&&cfg.panelChannels[cat].channelId===channelId&&(cfg.panelChannels[cat].messageIds||[]).length) return;
      try{
        const ids=[];
        for(const msgBody of vendingPanelMessages(cat,gid)){ const msg=await api("POST","/channels/"+channelId+"/messages",msgBody);
          rememberPanelHash(msg.id,msgBody); ids.push(msg.id); }
        cfg.panelChannels[cat]={channelId,messageIds:ids}; startupChanged=true;
        console.log("カテゴリ自販機パネル設置: "+cat+" "+channelId);
      }catch(e){
        if(isApiNotFound(e)&&await verifyAndPruneDeadPanelChannel(gid,channelId,deadCache)){ startupChanged=true; return; }
        console.error("カテゴリ自販機パネル設置失敗:",e.message);
      }
    });
    if(startupChanged||panelHashesDirty){ panelHashesDirty=false; mirrorMainGuildConfig(); saveVending(); }
    try{ await vendingRefreshPanel(); }catch(e){}
  }).catch(()=>{}),5000);
  setTimeout(()=>ensureCouponPanels().catch(()=>{}),6000);
  setTimeout(()=>ensureAdminPanels().catch(()=>{}),7000);
  setTimeout(()=>ensureVerifyTicketPanels().catch(()=>{}),8000);
  setTimeout(()=>ensureTermsPanels().catch(()=>{}),8500);
  setTimeout(()=>ensureJissekiPanels().catch(()=>{}),8800);
  setTimeout(()=>ensureAiQuestionPanels().catch(()=>{}),8900);
  setTimeout(()=>ensureProductDescPanels().catch(()=>{}),9200);
  setTimeout(()=>ensureSupportStatusPanels().catch(()=>{}),9600);
  setTimeout(()=>checkSupportTicketsIdle().catch(()=>{}),30000);
  schedulePeriodic(()=>checkSupportTicketsIdle(),60*60*1000,5*60*1000,{busyCheck:customerBusy,deferMs:60000});
  setTimeout(()=>refreshSmmPanels().catch(()=>{}),9000);
  setTimeout(()=>ensureModerationSetup().catch(()=>{}),10000);
  // Server Stats（本店・2号店のみ。dev鯖はdev-bot担当）: 起動時に設置し、以降10分ごとに更新
  setTimeout(()=>ensureAllServerStats().then(r=>console.log("Server Stats: "+r)).catch(e=>console.error("Server Stats失敗:",e.message)),12000);
  // チャンネル名変更の制限があるため前倒しはせず、後ろへだけずらす
  schedulePeriodic(()=>ensureAllServerStats(),SERVER_STATS_UPDATE_MS,90*1000,{busyCheck:customerBusy,deferMs:60000});
  // 公式サイト表示用の実績数を起動直後に数え直す（以降は実績投稿のたびに更新）
  setTimeout(()=>scheduleJissekiCount(),35000);
  for(const [i,gid] of SHOP_GUILD_IDS.entries())
    schedulePeriodic(()=>withBackgroundLock("invite-cache:"+gid,()=>refreshInviteCache(gid)),10*60*1000,120*1000+i*60*1000,{busyCheck:customerBusy,deferMs:60000});
  withBackgroundLock("expire-orders",()=>expireWaitingOrders()).catch(()=>{});
  schedulePeriodic(()=>withBackgroundLock("expire-orders",()=>expireWaitingOrders()),10*60*1000,120*1000,{});
  schedulePeriodic(()=>{
    const now=Date.now();
    for(const m of [pendingDeletes,pendingNukes,pendingReplace,pendingRestores,pendingEmojiDeletes,pendingBuyerSetups,pendingStaffSetups,pendingCloneCategories,pendingPurges,pendingImports,stockReservations])
      for(const [k,v] of m) if(v&&v.expires&&v.expires<now) m.delete(k);
    for(const m of [vendingDeleteSelections,vendingPriceSelections,vendingSelections,vendingPermexCat,smmSelections])
      for(const [k,v] of m) if(v&&v.expires&&v.expires<now) m.delete(k);
    for(const [k,t] of boardCooldown) if(now-t>60*60*1000) boardCooldown.delete(k);
  },10*60*1000,120*1000,{});
  // 入室禁止対象が既に入っていた場合の保険（入室イベントの取りこぼし対策）
  setTimeout(() => checkBannedUsersPresent().catch(() => {}), 30000);
  schedulePeriodic(()=>checkBannedUsersPresent(),60*1000,15*1000,{});
  connect();
})();
