// official-bot.js — Discord公式Botアカウント用の最小スターター（依存パッケージなし）
// /ping に Pong! と返すだけ。SwiptermのNode 20で動く想定。
// トークンは同じフォルダの token-official.txt に入れる（チャットやスクショに貼らない）。
// 初回だけコマンド登録つきで起動: node --experimental-websocket official-bot.js --register
// 2回目以降: node --experimental-websocket official-bot.js
// サーバー限定で即反映させたい時: node --experimental-websocket official-bot.js --register-guild=<サーバーID>
// 止め方: pkill -f official-bot.js
const fs = require("fs");
const path = require("path");
const http = require("http");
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
    name: "sort-channels",
    description: "指定カテゴリ内のチャンネルを五十音・アルファベット順に並べ替える（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "sort-ticket-channels",
    description: "チケットカテゴリ内を-の後ろの名称ごとに並べ替える（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "delete-channels-form",
    description: "チャンネルを選んで一気に消す（管理者のみ・確認付き）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "nuke",
    description: "このチャンネルのメッセージを全部消す（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "post-product-messages",
    description: "商品チャンネルに説明メッセージを投稿する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "create-product-channel",
    description: "カテゴリを選んで商品チャンネルと購入者専用チャンネルを作る（管理者のみ）",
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
      { name: "ranking_channel_id", description: "ランキング投稿先チャンネルID（省略で前回設定を保持）", type: 3, required: false },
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
    name: "admin-panel",
    description: "運営ボタン（並べ替え・チャンネル削除）を投稿する（管理者のみ）",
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
    description: "導入ガイドとPayPayリンクのボタンを投稿する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
  },
  {
    name: "kousin",
    description: "このチケットの最初のボタンに追加注文ボタンを追加する（管理者のみ）",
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
    name: "yay",
    description: "Yay botの制御パネルを設置する（管理者のみ）",
    type: 1,
    default_member_permissions: "8",
    options: [
      {
        name: "action",
        description: "省略するとこのチャンネルにボタン付きパネルを設置",
        type: 3,
        required: false,
        choices: [
          { name: "panel（パネル設置）", value: "panel" },
          { name: "login（2垢同時ログイン）", value: "login" },
          { name: "start（2垢同時起動）", value: "start" },
          { name: "stop（2垢同時停止）", value: "stop" },
          { name: "status（2垢同時状態確認）", value: "status" },
        ],
      },
      { name: "url", description: "YayルームURL（startの時だけ・省略で各垢の前回ルーム）", type: 3, required: false, max_length: 500 },
    ],
  },
  {
    name: "saku",
    description: "このチャンネルを消す（管理者のみ・確認ボタン付き）",
    type: 1,
    default_member_permissions: "8",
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
function isShopGuild(guildId){ return SHOP_GUILD_IDS.includes(String(guildId||"")); }
const DANGEROUS_ROLE_PERMS = 8n|2n|4n|16n|32n|8192n|131072n|268435456n|536870912n|1099511627776n;
const YAY_CONTROL_CHANNEL_ID = "1583179472301985864";
const MAIN_GUILD_DEFAULTS = {
  categoryId: "1581252779140325427",
  logChannelId: "1581248595582124046",
  rankingChannelId: "1582491382780661850",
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
function currentSupportStatus() {
  const st = (typeof vending !== "undefined" && vending.config && vending.config.supportStatus) || null;
  const key = st && SUPPORT_STATUS_MESSAGES[st.key] ? st.key : "available";
  return { key, label: SUPPORT_STATUS_LABELS[key], message: SUPPORT_STATUS_MESSAGES[key], updatedAt: (st && st.updatedAt) || null };
}
const PROTECTED_CHANNEL_IDS = new Set([YAY_CONTROL_CHANNEL_ID,
  ...ANNOUNCEMENT_TARGETS.map(t=>t.channelId), ...SUPPORT_STATUS_TARGETS.map(t=>t.channelId),
  MAIN_GUILD_DEFAULTS.logChannelId, MAIN_GUILD_DEFAULTS.rankingChannelId]);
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
    if([cfg.logChannelId,cfg.rankingChannelId,cfg.panelChannelId].filter(Boolean).map(String).includes(String(ch.id))) return true;
  }catch(e){}
  return false;
}
function adminPanelComponents(){return [
{type:1,components:[{type:2,style:3,label:"〇 対応できます",custom_id:"admin-support-status:available"},{type:2,style:4,label:"✕ 対応できません",custom_id:"admin-support-status:unavailable"},{type:2,style:2,label:"学校",custom_id:"admin-support-status:school"},{type:2,style:2,label:"お風呂",custom_id:"admin-support-status:bath"},{type:2,style:2,label:"用事",custom_id:"admin-support-status:errand"}]},
{type:1,components:[{type:2,style:2,label:"寝ます",custom_id:"admin-support-status:sleep"},{type:2,style:1,label:"お知らせ",custom_id:"admin-announcement"},{type:2,style:2,label:"商品説明投稿",custom_id:"admin-post-product"},{type:2,style:3,label:"商品チャンネル作成",custom_id:"admin-create-product"}]},
{type:1,components:[{type:2,style:1,label:"チャンネル並べ替え",custom_id:"admin-sort-channels"},{type:2,style:1,label:"チケット並べ替え",custom_id:"admin-sort-ticket"},{type:2,style:2,label:"運営パネル更新",custom_id:"admin-panel-update"}]},
{type:1,components:[{type:2,style:4,label:"チャンネル削除",custom_id:"admin-delete-channels"}]}];}
function guidePanelComponents(){return [{type:1,components:[
    {type:2,style:2,label:"導入①",custom_id:"guide-file:01_SideInstaller.html"},
    {type:2,style:2,label:"導入②",custom_id:"guide-file:02_LiveContainer.html"},
    {type:2,style:2,label:"PC",custom_id:"guide-file:03_iLoader.html"},
    {type:2,style:2,label:"VPN",custom_id:"guide-file:04_VPN.html"},
    {type:2,style:2,label:"リンク",custom_id:"paypay-link-post"}]}];}
function validateAnnouncementText(raw){
  const text=String(raw||"");
  if(!text.trim()) return {ok:false,error:"お知らせ文を入れてね。"};
  if(text.length>ANNOUNCEMENT_MAX_LENGTH) return {ok:false,error:"お知らせ文は"+ANNOUNCEMENT_MAX_LENGTH+"文字以内にしてね。"};
  return {ok:true,text};
}


// ---- 公開読み取り専用API（ショップサイトの商品・価格同期用）----
// 公開するのは商品名・カテゴリ・価格・在庫・永久更新対象外フラグだけ。
// deliveryText / roleId / paymentText / 注文 / ランキング / guild設定は絶対に含めない。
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
  const st = data && data.config && data.config.supportStatus; const skey = st && SUPPORT_STATUS_MESSAGES[st.key] ? st.key : "available";
  return { updatedAt: new Date().toISOString(), categories: cats, products, supportStatus: { key: skey, label: SUPPORT_STATUS_LABELS[skey], message: SUPPORT_STATUS_MESSAGES[skey], updatedAt: (st && st.updatedAt) || null } };
}
function startPublicProductsServer() {
  if (process.argv.includes("--self-test")) return null;
  const port = Number(process.env.PORT) || 3000;
  const hits = new Map(); // ip -> {count, resetAt} 簡易レート制限（120回/分）
  const server = http.createServer((req, res) => {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "public, max-age=30",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    };
    const send = (status, obj) => {
      const body = JSON.stringify(obj);
      res.writeHead(status, Object.assign({}, headers, { "Content-Length": Buffer.byteLength(body) }));
      res.end(req.method === "HEAD" ? undefined : body);
    };
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, headers); res.end(); return; }
      if (req.method !== "GET" && req.method !== "HEAD") { send(405, { error: "method not allowed" }); return; }
      const now = Date.now();
      const ip = String((req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown");
      let hit = hits.get(ip);
      if (!hit || hit.resetAt <= now) { hit = { count: 0, resetAt: now + 60000 }; hits.set(ip, hit); }
      if (++hit.count > 120) { send(429, { error: "too many requests" }); return; }
      if (hits.size > 10000) { for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k); }
      let pathname = "/";
      try { pathname = new URL(req.url || "/", "http://localhost").pathname; } catch (e) {}
      if (pathname === "/status.json" || pathname === "/api/status") { send(200, { supportStatus: currentSupportStatus() }); return; }
      if (pathname !== "/products.json" && pathname !== "/api/products") { send(404, { error: "not found" }); return; }
      send(200, publicProductsPayload(vending, VENDING_CAT_ORDER));
    } catch (e) {
      console.error("公開API処理に失敗:", e.message);
      try { send(500, { error: "internal error" }); } catch (e2) {}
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

if (process.argv.includes("--self-test")) {
  const buttons=adminPanelComponents().flatMap(row=>row.components);
  if(buttons.some(b=>b.label==="自販機パネル更新")) throw new Error("運営パネルに自販機パネル更新ボタンが残っている");
  if(!buttons.some(b=>b.custom_id==="admin-announcement"&&b.label==="お知らせ")) throw new Error("運営パネルにお知らせボタンがない");
  const guideButtons=guidePanelComponents().flatMap(row=>row.components);
  if(guideButtons.map(b=>b.label).join(",")!=="導入①,導入②,PC,VPN,リンク") throw new Error("ガイドパネルのボタンが不正");
  if(!COMMANDS.some(c=>c.name==="panel"&&c.default_member_permissions==="8")) throw new Error("/panelコマンドがない");
  if(!COMMANDS.some(c=>c.name==="vending-clear-products"&&c.default_member_permissions==="8")) throw new Error("/vending-clear-productsコマンドがない");
  if(ANNOUNCEMENT_TARGETS.length!==2||ANNOUNCEMENT_TARGETS.some(t=>!/^\d+$/.test(t.guildId)||!/^\d+$/.test(t.channelId))) throw new Error("お知らせ投稿先が不正");
  if(validateAnnouncementText("  ").ok||validateAnnouncementText("x".repeat(ANNOUNCEMENT_MAX_LENGTH+1)).ok||!validateAnnouncementText("@everyone お知らせ").ok) throw new Error("お知らせ文の検証が不正");
  const statusButtons=["available","unavailable","bath","errand","sleep"];
  if(!statusButtons.every(k=>buttons.some(b=>b.custom_id==="admin-support-status:"+k))) throw new Error("運営パネルに対応状況ボタンがない");
  if(SUPPORT_STATUS_TARGETS.length!==2||SUPPORT_STATUS_TARGETS.some(t=>!/^\d+$/.test(t.guildId)||!/^\d+$/.test(t.channelId))) throw new Error("対応状況の投稿先が不正");
  if(!SUPPORT_STATUS_MESSAGES.available.includes("対応できます")||!SUPPORT_STATUS_MESSAGES.unavailable.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.bath.includes("お風呂に入ります")||!SUPPORT_STATUS_MESSAGES.bath.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.errand.includes("用事があります")||!SUPPORT_STATUS_MESSAGES.errand.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.sleep.includes("寝ます")||!SUPPORT_STATUS_MESSAGES.sleep.includes("対応できません")||!SUPPORT_STATUS_MESSAGES.school.includes("学校に行きます")||!SUPPORT_STATUS_MESSAGES.school.includes("対応できません")) throw new Error("対応状況の文面が不正");
  if(Object.keys(SUPPORT_STATUS_LABELS).join(",")!=="available,unavailable,bath,errand,sleep,school") throw new Error("対応状況ラベルが不正");
  if(!buyerRoleNameCandidates("Roblox 2.747.1486").includes("roblox-購入者専用購入者")) throw new Error("Roblox購入者ロール名の候補が不正");
  if(!buyerRoleNameCandidates("ポケモンGO 0.441.0").includes("pokemogo-購入者専用購入者")) throw new Error("ポケモンGO購入者ロール名の候補が不正");
  if(!buyerRoleNameCandidates("Messenger Plus").includes("messenger-plus-購入者専用購入者")||!buyerRoleNameCandidates("ReGram").includes("regram-購入者専用購入者")||!buyerRoleNameCandidates("Spotify").includes("spotify-購入者専用購入者")||!buyerRoleNameCandidates("Discord Phoenix").includes("discordphoenix-購入者専用購入者")) throw new Error("購入者ロール名の候補が不正");
  if(!memberHasBuyerRole(["role-1"],[{id:"role-1",name:"roblox-購入者専用購入者"}],buyerRoleNameCandidates("Roblox"),[])||memberHasBuyerRole(["role-2"],[{id:"role-1",name:"roblox-購入者専用購入者"}],buyerRoleNameCandidates("Roblox"),[])) throw new Error("購入者ロール付与済み判定が不正");
  if(!isShopGuild(MAIN_GUILD_ID)||isShopGuild("123")) throw new Error("guild許可リストが不正");
  if(isStaffRoleName("運営ファン")||!isStaffRoleName("運営")) throw new Error("スタッフ判定が不正");
  if(bareChannelName("〔🛒〕┊自販機")!=="自販機"||bareChannelName("👑┊運営")!=="運営"||bareChannelName("spotify")!=="spotify"||bareChannelName("〔🎵〕┊spotify-購入者専用")!=="spotify-購入者専用") throw new Error("装飾付きチャンネル名の判定が不正");
  if(["〔🎵〕┊spotify","〔⚡〕┊ポケモンgo","〔💚〕┊line","〔🍿〕┊原神"].sort(channelSortCompare).map(bareChannelName).join(",")!=="ポケモンgo,原神,line,spotify") throw new Error("チャンネル並べ替え順が不正");
  if(!roleHasDangerousPerms({permissions:"8"})||roleHasDangerousPerms({permissions:"1024"})) throw new Error("ロール権限上限が不正");
  if(redactRoute("/interactions/123/SECRET/callback").includes("SECRET")) throw new Error("token伏字が不正");
  if(!isProtectedChannel({id:YAY_CONTROL_CHANNEL_ID},MAIN_GUILD_ID)) throw new Error("保護チャンネル判定が不正");
  if(!yayProgressText("login-both").includes("ログインしています")||!yayProgressText("start-both").includes("起動しています")||!yayProgressText("stop-both").includes("停止しています")||!yayProgressText("status-both").includes("状態を確認しています")) throw new Error("Yay処理中表示が不正");
  if(!yayProgressText("login-both").includes("2垢同時")||!yayProgressText("start-both").includes("2垢同時")||!yayProgressText("stop-both").includes("2垢同時")||!yayProgressText("status-both").includes("2垢同時")) throw new Error("Yay2垢同時処理中表示が不正");
  if(yayBothAction("login")!=="login-both"||yayBothAction("start2")!=="start-both"||yayBothAction("stop-both")!=="stop-both"||yayBothAction("status")!=="status-both") throw new Error("Yay2垢同時命令変換が不正");
  const yayButtons=yayPanelData().components.flatMap(row=>row.components);
  if(yayButtons.map(b=>b.custom_id).join(",")!=="yay-ui-login,yay-ui-start,yay-ui-stop,yay-ui-status") throw new Error("Yayパネルのボタンが不正");
  if(yayButtons.map(b=>b.label).join(",")!=="ログイン,起動,停止,状態確認") throw new Error("Yayパネルのボタン名が不正");
  const yayChoices=COMMANDS.find(c=>c.name==="yay").options[0].choices.map(c=>c.value);
  if(yayChoices.join(",")!=="panel,login,start,stop,status") throw new Error("/yayのaction選択肢が不正");
  const pubPayload=publicProductsPayload({config:{permanentExcludedIds:["b"],paymentText:"SECRET-PAY"},products:{a:{id:"a",name:"あ商品",category:"ゲーム",price:100,stock:-1,deliveryText:"SECRET-DELIVERY",roleId:"SECRET-ROLE"},b:{id:"b",name:"い商品",category:"サービス",price:3500,stock:3,deliveryText:"SECRET-DELIVERY2"}},orders:{o1:{paypayId:"SECRET-ORDER"}}},["サービス","ゲーム","アプリ","SNS","その他"]);
  const pubJson=JSON.stringify(pubPayload);
  if(pubJson.includes("SECRET")||pubJson.includes("deliveryText")||pubJson.includes("roleId")||pubJson.includes("paymentText")) throw new Error("公開APIに非公開情報が含まれている");
  if(pubPayload.products.map(x=>x.id).join(",")!=="b,a"||pubPayload.products[0].permanentExcluded!==true||pubPayload.products[1].stock!==-1||pubPayload.products[1].permanentExcluded!==false) throw new Error("公開APIの並び・対象外・在庫が不正");
  console.log(JSON.stringify(COMMANDS));
  process.exit(0);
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
async function api(method, route, body) {
  const headers = body === undefined
    ? { Authorization: "Bot " + token }
    : { Authorization: "Bot " + token, "Content-Type": "application/json" };
  const payload = body === undefined ? undefined : JSON.stringify(body);
  for (let attempt = 0; attempt < 4; attempt++) {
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
      const wait = Math.min(10000, Math.max(250, Math.ceil(((data && data.retry_after) || 1) * 1000)));
      await sleep(wait); continue;
    }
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
function selectRows(customId, options, placeholder, min=1){
  return chunkArray(options,25).slice(0,5).map((opts,i)=>({type:1,components:[{type:3,custom_id:customId,placeholder:(placeholder+(options.length>25?"（"+(i+1)+"/"+Math.ceil(options.length/25)+"）":"")).slice(0,150),min_values:min,max_values:opts.length,options:opts}]}));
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
function channelSortCompare(a,b){const x=bareChannelName(a),y=bareChannelName(b);const gx=/^[A-Za-z0-9]/.test(x)?1:0,gy=/^[A-Za-z0-9]/.test(y)?1:0;return gx-gy||x.localeCompare(y,"ja",{numeric:true,sensitivity:"base"});}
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
  const body=Object.assign({ flags: 64, allowed_mentions:{parse:[]} }, data);
  if(typeof body.content==="string"&&body.content.length>2000) body.content=body.content.slice(0,1990)+"…";
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 4, data: body });
}

function normalizeYayRoomUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return null;
  let u;
  try { u = new URL(value); } catch (e) { return null; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  if (host !== "yay.space" && !host.endsWith(".yay.space")) return null;
  return u.href;
}

async function requireYayAdmin(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return false; }
  if (String(d.guild_id || "") !== MAIN_GUILD_ID) {
    await replyInteraction(d, { content: "Yay botの制御は本店でだけできるよ。" });
    return false;
  }
  return true;
}

function yayPanelData() {
  return {
    embeds: [{
      title: "Yay bot 制御",
      description: "Yay botを2垢まとめて操作できます。\nまず「ログイン」を押し、完了したら「起動」からルームへ入ってください。起動時はルームURLの入力画面が開き、URLを入れると2垢とも同じルーム、空にすると各垢の前回ルームで起動します。",
      color: 0x8F8CC3,
      fields: [
        { name: "ログイン", value: "2垢ともログイン", inline: true },
        { name: "起動", value: "2垢とも入室（URL指定・各垢の前回ルーム）", inline: true },
        { name: "停止 / 状態確認", value: "2垢まとめて実行・表示", inline: true },
      ],
      footer: { text: "管理者専用・本店のみ" },
    }],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 1, label: "ログイン", custom_id: "yay-ui-login" },
          { type: 2, style: 3, label: "起動", custom_id: "yay-ui-start" },
          { type: 2, style: 4, label: "停止", custom_id: "yay-ui-stop" },
          { type: 2, style: 2, label: "状態確認", custom_id: "yay-ui-status" },
        ],
      },
    ],
  };
}

function yayBothAction(action) {
  const base = String(action || "").replace(/2$/, "").replace(/-both$/, "");
  return ["login", "start", "stop", "status"].includes(base) ? base + "-both" : action;
}
function yayProgressText(action) {
  const labels = {
    "login-both": "⏳ 2垢同時にログインしています…",
    "start-both": "⏳ 2垢同時に起動しています…",
    "stop-both": "⏳ 2垢同時に停止しています…",
    "status-both": "⏳ 2垢同時に状態を確認しています…",
  };
  return (labels[action] || "⏳ 処理しています…") + "\n結果が出たら、このメッセージを更新します。";
}
async function editYayProgress(d, text) {
  try { await editDeferred(d, text); }
  catch (e) { console.error("yay結果表示の更新に失敗:", e.message); }
}
const yayDispatchRunning=new Set();
async function dispatchYayControl(d, action, roomUrl) {
  action = yayBothAction(action);
  // 状態確認と停止はログイン等の処理中でも割り込める（待たされないため）。
  if(action==="status-both"||action==="stop-both"){ await dispatchYayControlInner(d,action,roomUrl); return; }
  // ロックは2垢まとめて1つ。二重実行しない。
  const lockKey="both";
  if(yayDispatchRunning.has(lockKey)){ await replyInteraction(d,{content:"Yay制御の処理中だよ。終わってから押してね。"}); return; }
  yayDispatchRunning.add(lockKey);
  try{ await dispatchYayControlInner(d,action,roomUrl); } finally { yayDispatchRunning.delete(lockKey); }
}
async function dispatchYayControlInner(d, action, roomUrl) {
  // defer（thinking）ではなく即時返信し、結果は同じメッセージを編集して出す。
  await replyInteraction(d, { content: yayProgressText(action) });
  const requestId = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  let control;
  try {
    control = await api("POST", "/channels/" + YAY_CONTROL_CHANNEL_ID + "/messages", {
      content: "YAY_CONTROL_V1 " + requestId + " " + action + " " + roomUrl,
      allowed_mentions: { parse: [] },
    });
  } catch (e) {
    await editYayProgress(d, "Yay制御メッセージの送信に失敗したよ: " + e.message);
    return;
  }

  // iPhone側agentの結果を少し待って、このコマンドの返信にも出す。
  // ログインはブラウザ操作で長引くことがあるため、起動より長く待つ。
  // 返事が遅い場合でも結果は制御チャンネルに残る。
  const waitMs = action === "login-both" ? 210 * 1000 : action === "start-both" ? 150 * 1000 : 90 * 1000;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(3000);
    let messages;
    try {
      messages = await api("GET", "/channels/" + YAY_CONTROL_CHANNEL_ID + "/messages?limit=50&after=" + control.id);
    } catch (e) {
      continue;
    }
    const prefix = "YAY_RESULT_V1 " + requestId + " ";
    const result = (messages || []).find((m) => m.author && m.author.bot && (!botUserId || String(m.author.id)===String(botUserId)) && String(m.content || "").startsWith(prefix));
    if (result) {
      const text = String(result.content).slice(prefix.length).trim() || "結果が空だったよ。";
      await editYayProgress(d, text.slice(0, 1900));
      return;
    }
  }
  await editYayProgress(d, "Yay制御メッセージは送ったよ。iPhone側agentから" + Math.round(waitMs / 1000) + "秒以内に返事がなかったから、agentが起動しているか確認してね。結果が来たら制御チャンネルに出るよ。");
}

async function installYayPanel(d) {
  const channelId = String(d.channel_id || "");
  if (!/^\d+$/.test(channelId)) {
    await replyInteraction(d, { content: "パネルを設置するチャンネルが分からなかったよ。サーバー内のチャンネルで実行してね。" });
    return;
  }
  await deferInteraction(d);
  try {
    await api("POST", "/channels/" + channelId + "/messages", Object.assign({}, yayPanelData(), {
      allowed_mentions: { parse: [] },
    }));
  } catch (e) {
    await editDeferred(d, "Yay bot制御パネルの設置に失敗したよ: " + e.message);
    return;
  }
  await editDeferred(d, "Yay bot制御パネルをこのチャンネルに設置したよ。");
}

async function handleYay(d) {
  if (!(await requireYayAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const action = String(opts.action || "");
  if ((!action || action === "panel") && !opts.url) {
    await installYayPanel(d);
    return;
  }
  if (!["login", "start", "stop", "status"].includes(action)) {
    await replyInteraction(d, { content: "actionは panel / login / start / stop / status のどれかにしてね（login〜statusは2垢同時）。省略するとこのチャンネルにボタン付きパネルを設置するよ。" });
    return;
  }
  let roomUrl = "-";
  if (opts.url) {
    if (action !== "start") {
      await replyInteraction(d, { content: "urlはstartの時だけ入れてね。" });
      return;
    }
    roomUrl = normalizeYayRoomUrl(opts.url);
    if (!roomUrl) {
      await replyInteraction(d, { content: "YayのルームURL（https://yay.space系）だけ受け付けるよ。" });
      return;
    }
  }
  await dispatchYayControl(d, action, roomUrl);
}

async function handleYayButton(d) {
  if (!(await requireYayAdmin(d))) return;
  const customId = String(d.data.custom_id || "");
  // 古いパネルの2垢目ボタンも、2垢同時操作として扱う。
  if (customId === "yay-ui-start" || customId === "yay-ui-start2") {
    await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
      type: 9,
      data: {
        custom_id: "yay-start-modal",
        title: "Yay bot（2垢同時）を起動",
        components: [{
          type: 1,
          components: [{
            type: 4,
            custom_id: "yay_url",
            label: "ルームURL（空なら各垢の前回ルーム）",
            style: 1,
            required: false,
            placeholder: "https://yay.space/...",
            max_length: 500,
          }],
        }],
      },
    });
    return;
  }
  if (customId === "yay-ui-login") { await dispatchYayControl(d, "login", "-"); return; }
  if (customId === "yay-ui-stop") { await dispatchYayControl(d, "stop", "-"); return; }
  if (customId === "yay-ui-status") { await dispatchYayControl(d, "status", "-"); return; }
  if (customId === "yay-ui-login2") { await dispatchYayControl(d, "login2", "-"); return; }
  if (customId === "yay-ui-stop2") { await dispatchYayControl(d, "stop2", "-"); return; }
  if (customId === "yay-ui-status2") { await dispatchYayControl(d, "status2", "-"); return; }
}

async function handleYayStartModal(d, action) {
  if (!(await requireYayAdmin(d))) return;
  const values = {};
  for (const row of (d.data.components || [])) {
    if (row.component) values[row.component.custom_id] = row.component.value;
    for (const c of (row.components || [])) values[c.custom_id] = c.value;
  }
  const rawUrl = String(values.yay_url || "").trim();
  let roomUrl = "-";
  if (rawUrl) {
    roomUrl = normalizeYayRoomUrl(rawUrl);
    if (!roomUrl) {
      await replyInteraction(d, { content: "YayのルームURL（https://yay.space系）だけ受け付けるよ。" });
      return;
    }
  }
  await dispatchYayControl(d, "start", roomUrl);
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
    await api("POST", "/channels/" + d.channel_id + "/messages", {
      content: "# 📋 掲示板\n\n> 下のボタンから書き込めます。",
      components: [{ type: 1, components: [{ type: 2, style: 1, label: "匿名", custom_id: "board_write:anon:" + String(opts.channel_id) }, { type: 2, style: 2, label: "非匿名", custom_id: "board_write:named:" + String(opts.channel_id) }] }],
    });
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
  if(!(await boardTargetOk(d, channelId))){ await replyInteraction(d,{content:"この掲示板の投稿先は使えないよ。運営に連絡してね。"}); return; }
  const boardUid=d.member&&d.member.user?d.member.user.id:(d.user&&d.user.id);
  if(boardUid && Date.now()-(boardCooldown.get(boardUid)||0)<30000){ await replyInteraction(d,{content:"掲示板は30秒に1回までだよ。少し待ってね。"}); return; }
  if(boardUid) boardCooldown.set(boardUid,Date.now());
  const name = (mode === "named" ? (String(fields.board_name || "").trim() || "名無し") : "名無し").slice(0,50);
  const body = String(fields.board_body || "").trim();
  if (!body) { await replyInteraction(d, { content: "本文が空だよ。" }); return; }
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
      backup.messages[c.id] = all.reverse().map((m) => ({ id: m.id, authorId: m.author ? m.author.id : null, authorName: m.author ? m.author.username : null, content: m.content || "", attachments: (m.attachments || []).map((a) => a.url), timestamp: m.timestamp }));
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


async function handleAdminPanelUpdate(d){if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;} await api("PATCH","/channels/"+d.channel_id+"/messages/"+d.message.id,{content:"運営パネル",components:adminPanelComponents()}); await replyInteraction(d,{content:"運営パネルを更新したよ。"});}
async function handleAdminPanel(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  await api("POST", "/channels/" + d.channel_id + "/messages", {
    content: "運営パネル", components: adminPanelComponents() });
  await replyInteraction(d, { content: "運営パネルを投稿したよ。" });
}
async function handlePanel(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  await api("POST", "/channels/" + d.channel_id + "/messages", {
    content: "ガイドパネル", components: guidePanelComponents() });
  await replyInteraction(d, { content: "ガイドパネルを投稿したよ。" });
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
      placeholder: "ここにお知らせ文を入力（@everyoneもそのまま使えます）",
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
    api("POST", "/channels/" + target.channelId + "/messages", {
      content: checked.text,
      allowed_mentions: { parse: ["everyone", "users", "roles"] },
    })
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
    api("POST", "/channels/" + target.channelId + "/messages", {
      content,
      allowed_mentions: { parse: [] },
    })
  ));
  const lines = results.map((result, i) => {
    const target = SUPPORT_STATUS_TARGETS[i];
    return result.status === "fulfilled"
      ? "✅ " + target.storeName + "の対応状況チャンネルへ投稿したよ。"
      : "❌ " + target.storeName + "への投稿に失敗したよ: " + String(result.reason && result.reason.message || result.reason || "不明なエラー").slice(0, 300);
  });
  lines.push(panelOk ? "✅ 自販機パネルと公式サイトにも反映したよ。" : "⚠️ 公式サイトには反映したけど、自販機パネルの更新に失敗したよ。");
  await editDeferred(d, lines.join("\n"));
}
async function handleDeleteChannelsCat(d, catId, page) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  catId = catId || (d.data.values || [])[0];
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const items = channels.filter((c) => c.type !== 4 && (catId === "__none__" ? !c.parent_id : c.parent_id === catId))
    .sort((a, b) => a.name.localeCompare(b.name, "ja", { numeric: true }));
  if (!items.length) { await replyInteraction(d, { content: "そのカテゴリにチャンネルがないよ。" }); return; }
  const pages = Math.max(1, Math.ceil(items.length / 25));
  page = Math.min(Math.max(page || 0, 0), pages - 1);
  const slice = items.slice(page * 25, page * 25 + 25);
  const components = [{ type: 1, components: [{
    type: 3, custom_id: "delete-channels-select:" + catId, placeholder: "消すチャンネルを選択",
    min_values: 1, max_values: slice.length,
    options: slice.map((c) => ({ label: c.name.slice(0, 100), value: c.id })),
  }] }];
  if (pages > 1) components.push({ type: 1, components: [
    { type: 2, style: 2, label: "前へ", custom_id: "delete-channels-page:" + catId + ":" + (page - 1), disabled: page === 0 },
    { type: 2, style: 2, label: (page + 1) + " / " + pages, custom_id: "delete-channels-noop", disabled: true },
    { type: 2, style: 2, label: "次へ", custom_id: "delete-channels-page:" + catId + ":" + (page + 1), disabled: page >= pages - 1 },
  ] });
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: "消すチャンネルを選んでね。複数選択できるよ。（全" + items.length + "個）" + (() => { const uid = d.member && d.member.user ? d.member.user.id : null; const cur = uid ? deleteChannelsSelections.get(uid) : null; return cur && cur.guildId===d.guild_id && cur.expires>Date.now() && cur.ids.length ? "\n選択中: " + cur.ids.length + "個（ページやカテゴリを変えても保持されるよ）" : ""; })(), components },
  });
}
const deleteChannelsSelections=new Map();
async function handleSortChannels(d){if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;} await deferInteraction(d); const channels=await api("GET","/guilds/"+d.guild_id+"/channels"); const cfg=guildVendingConfig(d.guild_id)||{}; const protectedCats=new Set([cfg.categoryId,cfg.buyerCategoryId,"1581252779140325427","1581570613988818984"].filter(Boolean)); let n=0; for(const cat of channels.filter(c=>c.type===4&&!protectedCats.has(c.id))){const targets=channels.filter(c=>c.parent_id===cat.id).sort((a,b)=>channelSortCompare(a.name,b.name)); if(targets.length) await api("PATCH","/guilds/"+d.guild_id+"/channels",targets.map((c,i)=>({id:c.id,position:i}))).catch(()=>{}); n+=targets.length;} await editDeferred(d,n+"個並べ替えたよ。");}
async function handleSortTicketChannels(d){if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;} const cfg=guildVendingConfig(d.guild_id); if(!cfg||!cfg.categoryId){await replyInteraction(d,{content:"このサーバーでは先に /vending-setup でチケットカテゴリを設定してね。"});return;} await deferInteraction(d); const channels=await api("GET","/guilds/"+d.guild_id+"/channels"); const targets=channels.filter(c=>c.parent_id===cfg.categoryId).sort((a,b)=>channelSortCompare(a.name,b.name)); if(targets.length) await api("PATCH","/guilds/"+d.guild_id+"/channels",targets.map((c,i)=>({id:c.id,position:i}))).catch(()=>{}); await editDeferred(d,targets.length+"個並べ替えたよ。");}
async function handleDeleteChannelsForm(d,page=0){
 if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
 const channels=await api("GET","/guilds/"+d.guild_id+"/channels");
 const cats=channels.filter(c=>c.type===4).sort((a,b)=>a.position-b.position);
 const opts=cats.slice(page*25,page*25+25).map(c=>({label:c.name.slice(0,100),value:c.id}));
 const rows=[{type:1,components:[{type:3,custom_id:"delete-channels-cat",placeholder:"カテゴリを選んでね",options:opts}]}];
 if(cats.length>25) rows.push({type:1,components:[{type:2,style:2,label:"次へ",custom_id:"delete-channels-catpage:"+(page+1)}]});
 await replyInteraction(d,{content:"消したいチャンネルのカテゴリを選んでね。",components:rows});
}
async function handleDeleteChannelsCat(d,catId,page=0){
 if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
 catId=catId||(d.data.values||[])[0];
 const channels=await api("GET","/guilds/"+d.guild_id+"/channels");
 const targets=channels.filter(c=>c.parent_id===catId&&c.type!==4).sort((a,b)=>a.position-b.position);
 const opts=targets.slice(page*25,page*25+25).map(c=>({label:c.name.slice(0,100),value:c.id}));
 if(!opts.length){await replyInteraction(d,{content:"チャンネルはないよ。"});return;}
 const rows=[{type:1,components:[{type:3,custom_id:"delete-channels-select:"+catId,placeholder:"消すチャンネルを選んでね",min_values:1,max_values:opts.length,options:opts}]}];
 if(targets.length>(page+1)*25) rows.push({type:1,components:[{type:2,style:2,label:"次へ",custom_id:"delete-channels-page:"+catId+":"+(page+1)}]});
 await replyInteraction(d,{content:"消すチャンネルを選んでね。",components:rows});
}
async function handleDeleteChannelsSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const catId = String(d.data.custom_id || "").split(":")[1] || "";
  // ページ・カテゴリをまたいで選択をためられるようにする
  const prevSel = userId ? deleteChannelsSelections.get(userId) : null;
  const prev = prevSel && prevSel.guildId === d.guild_id && prevSel.expires > Date.now() ? prevSel.ids : [];
  const channels0 = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const valid = new Set(channels0.filter(c=>!isProtectedChannel(c,d.guild_id)).map(c=>c.id));
  const ids = [...new Set([...prev, ...(d.data.values || [])])].filter(id=>valid.has(id));
  if (userId) deleteChannelsSelections.set(userId, { guildId: d.guild_id, ids, expires: Date.now() + 10*60*1000 });
  const channels = channels0;
  const names = ids.map((id) => {
    const c = channels.find((x) => x.id === id);
    if (!c) return id;
    const parent = c.parent_id ? channels.find((x) => x.id === c.parent_id) : null;
    return c.name + (parent ? "（" + parent.name + "）" : "（カテゴリなし）");
  });
  let list = "";
  for (const n of names) {
    if (list.length + n.length + 3 > 1500) { list += "\n…ほか" + (names.length - list.split("\n").length) + "個"; break; }
    list += (list ? "\n" : "") + "・" + n;
  }
  await replyInteraction(d, {
    content: "この" + ids.length + "個を消すよ。元に戻せないよ。\n" + list,
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "消す", custom_id: "delete-channels-confirm" },
      { type: 2, style: 1, label: "続けて選ぶ", custom_id: "delete-channels-more:" + catId },
      { type: 2, style: 2, label: "カテゴリを変える", custom_id: "delete-channels-cats" },
      { type: 2, style: 2, label: "やめる", custom_id: "delete-channels-cancel" },
    ] }],
  });
}
async function handleDeleteChannelsConfirm(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? deleteChannelsSelections.get(userId) : null;
  if (!sel || sel.guildId !== d.guild_id || sel.expires < Date.now()) { await replyInteraction(d,{content:"選択の期限が切れたよ。もう一度選んでね。"}); return; }
  const ids = sel.ids;
  if (userId) deleteChannelsSelections.delete(userId);
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 5, data: { flags: 64 } });
  let ok = 0; const failed = [];
  const allCh = await api("GET", "/guilds/" + d.guild_id + "/channels").catch(()=>[]);
  const allRoles = await api("GET", "/guilds/" + d.guild_id + "/roles").catch(()=>[]);
  for (const id of ids.filter(id=>allCh.some(c=>c.id===id&&!isProtectedChannel(c,d.guild_id)))) {
    try { const ch=allCh.find(c=>c.id===id); await api("DELETE", "/channels/" + id); ok++;
      if(ch){ const bcfg=guildVendingConfig(d.guild_id); const buyerCatId=bcfg&&bcfg.buyerCategoryId; const buyer=allCh.find(c=>(buyerCatId?c.parent_id===buyerCatId:bareChannelName(c.name)===bareChannelName(ch.name)+"-購入者専用")&&(bareChannelName(c.name)===bareChannelName(ch.name)||bareChannelName(c.name)===bareChannelName(ch.name)+"-購入者専用")&&c.id!==id); if(buyer) await api("DELETE","/channels/"+buyer.id).catch(()=>{});
        const role=allRoles.find(r=>r.name===bareChannelName(ch.name)+"-購入者専用購入者"||r.name===bareChannelName(ch.name)+"購入者専用購入者"||r.name===bareChannelName(ch.name)+"購入者"); if(role) await api("DELETE","/guilds/"+d.guild_id+"/roles/"+role.id).catch(()=>{}); }
    } catch (e) { failed.push(id); }
  }
  await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original",
    { content: ok + "個消したよ。" + (failed.length ? "\n失敗：" + failed.length + "個" : "") });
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
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 5,
    data: { flags: 64 },
  });
}

async function editDeferred(d, content) {
  await api("PATCH", "/webhooks/" + d.application_id + "/" + d.token + "/messages/@original", {
    content:String(content).slice(0,2000), allowed_mentions:{parse:[]},
  });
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

async function handleDeleteChannels(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const names = new Set(String(opts.names || "").split(",").map((x) => x.trim()).filter(Boolean));
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const channels = await api("GET", "/guilds/" + guildId + "/channels");
  const targets = channels.filter((c) => names.has(c.name));
  if (!targets.length) { await replyInteraction(d, { content: "該当するチャンネルがなかったよ。" }); return; }
  const key = Math.random().toString(36).slice(2, 10);
  pendingDeletes.set(key, { guildId, channelIds: targets.map((c) => c.id), userId: d.member && d.member.user ? d.member.user.id : null, expires: Date.now() + 5 * 60 * 1000 });
  await replyInteraction(d, {
    content: "この" + targets.length + "個を消す？\n" + targets.map((c) => "- " + c.name).join("\n"),
    components: [{ type: 1, components: [
      { type: 2, style: 4, label: "消す", custom_id: "delch:" + key },
      { type: 2, style: 2, label: "やめる", custom_id: "delch-cancel:" + key },
    ] }],
  });
}

async function getOrCreateVerifyRole(guildId) {
  const roles = await api("GET", "/guilds/" + guildId + "/roles");
  let role = roles.find((r) => r.name === "客") || roles.find((r) => r.name === "認証済み");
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

async function handleVerifyPanel(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id || !d.channel_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await api("POST", "/channels/" + d.channel_id + "/messages", {
    embeds: [{ title: "認証", description: "下のボタンを押すと認証が完了して、チャンネルが見えるようになります。", color: 0x7B6DC5 }],
    components: [{ type: 1, components: [{ type: 2, style: 1, label: "認証する", custom_id: "verify" }] }],
  });
  await replyInteraction(d, { content: "認証パネルを投稿したよ。" });
}

async function handleVerifyButton(d) {
  const guildId = d.guild_id;
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (!guildId || !userId) { await replyInteraction(d, { content: "サーバー内で押してね。" }); return; }
  const role = await getOrCreateVerifyRole(guildId);
  if (roleHasDangerousPerms(role)) { await replyInteraction(d, { content: "認証ロールの権限が強すぎるため止めたよ。運営に連絡してね。" }); return; }
  if ((d.member.roles || []).includes(role.id)) {
    await replyInteraction(d, { content: "もう認証済みだよ。" });
    return;
  }
  await api("PUT", "/guilds/" + guildId + "/members/" + userId + "/roles/" + role.id);
  await replyInteraction(d, { content: "認証完了！チャンネルが見えるようになったよ。" });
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
  "アプリ複製", "nuvio", "wqfiles", "stremio", "ppsspp", "palladium",
  "swipterm", "swipt", "hinoki", "stikdebug", "ipadn", "reynard",
  "pokemogo", "roblox", "discordphoenix", "telegram", "bitchord",
  "yt-music", "spotify", "facebook-plus", "ryukgram", "regram",
  "twitter-x", "threads", "turrit", "reddit", "twitch", "youtube",
  "messenger-plus", "tiktok",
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
  const perms = d.member && d.member.permissions;
  if (!perms) return false;
  try { return (BigInt(perms) & 8n) === 8n; } catch (e) { return false; } // Administrator
}

async function handleBuyerChannelForm(d) {
  if (!(await requireAdmin(d))) return;
  if (!isAdminInteraction(d)) { await replyInteraction(d, { content: "管理者だけが使えるよ。" }); return; }
  if (!d.guild_id || !d.channel_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await api("POST", "/channels/" + d.channel_id + "/messages", {
    embeds: [{
      title: "購入者専用チャンネル作成",
      description: "下のボタンを押してアプリ名を入力すると、購入者だけ見れる専用チャンネルと対応ロールが自動で作られます。権限設定も自動です（管理者のみ）。",
      color: 0x7B6DC5,
    }],
    components: [{ type: 1, components: [{ type: 2, style: 1, label: "購入者チャンネルを作る", custom_id: "buyer_form_open" }] }],
  });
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

const PRODUCT_CHANNELS = [
  { name: "nuvio-1-1-0-beta7", topic: "Nuvio 1.1.0 Beta 7｜映画・アニメ・ドラマをまとめて見られるメディアアプリ｜100円" },
  { name: "wqfiles-0-9-51", topic: "WQFiles 0.9.51｜iPhone内のファイルを扱えるファイルマネージャー｜100円" },
  { name: "stremio-2-1-4-ios", topic: "Stremio 2.1.4 (iOS)｜映画・ドラマのカタログとアドオン再生に対応｜100円" },
  { name: "ppsspp-2-0", topic: "PPSSPP｜PSPエミュレーター。自分で用意したゲームをiPhoneで遊べる｜100円" },
  { name: "palladium-1-5-2", topic: "Palladium 1.5.2｜動画・音声をiPhoneにダウンロードできるダウンローダー｜100円" },
  { name: "swipterm-0-1-2", topic: "Swipterm 0.1.2｜iPhoneでLinux（Debian）ターミナルが使える｜100円" },
  { name: "swipt-0-1-0", topic: "Swipt 0.1.0｜SwiptermのJIT有効化用コンパニオンアプリ｜100円" },
  { name: "hinoki-2-0-0", topic: "Hinoki 2.0.0｜PS Vita / 3DSエミュレーター（JIT必須）｜100円" },
  { name: "stikdebug-3-2-2", topic: "StikDebug 3.2.2｜サイドロードアプリのJIT有効化ツール｜100円" },
  { name: "ipadn-2-3-5", topic: "iPadn 2.3.5｜App StoreアプリのIPA取得・旧バージョン入手ツール｜100円" },
  { name: "reynard-0-24-3", topic: "Reynard｜GeckoエンジンのiOSブラウザ。拡張機能・ユーザースクリプト対応｜100円" },
  { name: "ipa作成", topic: "IPA作成｜オリジナルアプリ・ウィジェット作成｜500円" },
  { name: "アプリ複製", topic: "アプリ複製｜同じアプリを2個入れてサブ垢用に使える｜100円" },
  { name: "署名・導入サポート", topic: "IPAを自分のiPhoneに入れるお手伝い｜Feather / SideStore導入案内｜価格：要相談" },
];
async function handleAddProductChannels(d) {
  if (!(await requireAdmin(d))) return;
  const guildId = d.guild_id;
  if (!guildId) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const catId = ((d.data.options || []).find((o) => o.name === "category_id") || {}).value;
  await deferInteraction(d);
  const channels = await api("GET", "/guilds/" + guildId + "/channels");
  const cat = channels.find((c) => c.id === catId && c.type === 4);
  if (!cat) { await editDeferred(d, "そのIDのカテゴリが見つからなかったよ。カテゴリIDを確認してね。"); return; }
  const renames = { "ppsspp": "ppsspp-2-0", "reynard": "reynard-0-24-3" };
  for (const c of channels.filter((c) => c.parent_id === catId && renames[c.name])) {
    await api("PATCH", "/channels/" + c.id, { name: renames[c.name] });
    c.name = renames[c.name];
    await sleep(400);
  }
  const existing = new Set(channels.filter((c) => c.parent_id === catId).map((c) => c.name));
  const made = [], skipped = [];
  for (const item of PRODUCT_CHANNELS) {
    if (existing.has(item.name)) { skipped.push(item.name); continue; }
    await api("POST", "/guilds/" + guildId + "/channels", { name: item.name, type: 0, parent_id: catId, topic: item.topic });
    made.push(item.name);
    await sleep(400);
  }
  await editDeferred(d, "カテゴリ「" + cat.name + "」に商品チャンネルを作ったよ。\n作成: " + (made.join(", ") || "なし") + (skipped.length ? "\n既にあったのでスキップ: " + skipped.join(", ") : ""));
}

const PRODUCT_MESSAGES = {
  "nuvio-1-1-0-beta7": "# 🎬 Nuvio\n\n> 映画・アニメ・ドラマをまとめて見られるメディアアプリ\n\n- **最新バージョン：1.1.0 Beta 7**\n- アドオンを追加して作品を検索・再生\n- 多言語対応で、日本語・韓国語などの字幕アドオンが使える\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "wqfiles-0-9-51": "# 📁 WQFiles\n\n> iPhone内のファイルを扱えるファイルマネージャー\n\n- **最新バージョン：0.9.51**\n- ファイルの閲覧・移動・名前変更\n- ZIPなどの展開に対応\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "stremio-2-1-4-ios": "# 📺 Stremio（iOS）\n\n> 映画・ドラマのカタログとアドオン再生に対応\n\n- **最新バージョン：2.1.4**\n- アドオンで作品を検索・再生\n- 字幕アドオンと組み合わせ可能\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "ppsspp-2-0": "# 🎮 PPSSPP\n\n> PSPエミュレーター\n\n- **最新バージョン：2.0**\n- 自分で用意したPSPゲームをiPhoneで遊べる\n- JIT有効化で動作が安定\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "palladium-1-5-2": "# ⬇️ Palladium\n\n> 動画・音声ダウンローダー\n\n- **最新バージョン：1.5.2**\n- 動画や音声をiPhoneに保存できる\n- 共有メニューからも使える\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "swipterm-0-1-2": "# 💻 Swipterm\n\n> iPhoneでLinuxターミナルが使えるアプリ\n\n- **最新バージョン：0.1.2**\n- Debianコンテナでコマンド実行\n- botやスクリプトの常駐に便利\n- **DiscordのBOTでも使えます**\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "swipt-0-1-0": "# ⚡ Swipt\n\n> SwiptermのJIT有効化用コンパニオンアプリ\n\n- **最新バージョン：0.1.0**\n- Swiptermとセットで使う\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "hinoki-2-0-0": "# 🕹️ Hinoki\n\n> PS Vita / 3DSエミュレーター\n\n- **最新バージョン：2.0.0**\n- 自分で用意したゲーム・ファームウェアが必要\n- JIT必須\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "stikdebug-3-2-2": "# 🔧 StikDebug\n\n> サイドロードアプリのJIT有効化ツール\n\n- **最新バージョン：3.2.2**\n- エミュレーターの動作安定に必要\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "reynard-0-24-3": "# 🦊 Reynard\n\n> 高速なGeckoエンジンのiOSブラウザ\n\n- **最新バージョン：0.24.3**\n- 拡張機能・ユーザースクリプトに対応\n- ページ表示が速く、Firefox系の使い心地\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "ipa作成": "# 🛠️ IPA作成\n\n> オリジナルアプリのIPAを作成します\n\n- **ウィジェット作成も可能**\n- ホーム画面ウィジェット、ランチャー、Webラッパーなど\n- 作りたいものをチケットで相談してください\n\n- **価格：500円**\n\n購入・質問はチケットからお願いします。",
  "アプリ複製": "# 👥 アプリ複製\n\n> 同じアプリを2個入れられるようにします\n\n- **サブ垢用に使える**\n- 本垢とサブ垢を切り替えなしで併用\n- App Storeにあるアプリが対象\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。",
  "ipadn-2-3-5": "# 📦 iPadn\n\n> App StoreアプリのIPA取得ツール\n\n- **最新バージョン：2.3.5**\n- 旧バージョンの入手にも対応\n\n- **価格：100円**\n\n購入・質問はチケットからお願いします。"
};
async function productCategorySelect(d, customId, label) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const cats = channels.filter((c) => c.type === 4).sort((a,b)=>a.name.localeCompare(b.name,"ja",{numeric:true,sensitivity:"base"}));
  await replyInteraction(d, { content: label, components: selectRows(customId,cats.map((c)=>({label:c.name.slice(0,100),value:c.id})),"カテゴリを選んでね") });
}
const postProductSelections=new Map();
async function handlePostProductMessages(d) {
  await productCategorySelect(d, "post-product-cat", "投稿先のカテゴリを選んでね。");
}
async function handlePostProductCat(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const catId = d.data.values[0];
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const targets = channels.filter((c) => c.parent_id === catId && c.type !== 4).sort((a,b)=>a.name.localeCompare(b.name,"ja",{numeric:true,sensitivity:"base"}));
  if (!targets.length) { await replyInteraction(d, { content: "そのカテゴリにチャンネルがないよ。" }); return; }
  await replyInteraction(d, { content: "投稿するチャンネルを選んでね（複数可・分けて選んでもためられるよ）。", components: selectRows("post-product-channels",targets.map((c)=>({label:c.name.slice(0,100),value:c.id})),"チャンネルを選んでね") });
}
async function handlePostProductChannels(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const uid=d.member&&d.member.user?d.member.user.id:null;
  const prev=uid?postProductSelections.get(uid):null;
  const ids=[...new Set([...(prev&&prev.guildId===d.guild_id&&prev.expires>Date.now()?prev.ids:[]),...(d.data.values||[])])];
  if(uid) postProductSelections.set(uid,{guildId:d.guild_id,ids,expires:Date.now()+10*60*1000});
  await replyInteraction(d,{content:ids.length+"個選んだよ。続けて選ぶか、文を入力してね。",components:[{type:1,components:[{type:2,style:1,label:"文を入力",custom_id:"post-product-input"},{type:2,style:2,label:"選択を空にする",custom_id:"post-product-clear"}]}]}); return;
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 9, data: {
    custom_id: "post-product-modal", title: "商品説明投稿",
    components: [{ type: 1, components: [{ type: 4, custom_id: "text", label: "投稿する文", style: 2, required: true, placeholder: "ここに説明文を入力" }] }],
  } });
}
async function handlePostProductInput(d){
  if(!isAdmin(d)){await replyInteraction(d,{content:"管理者だけができるよ。"});return;}
  const uid=d.member&&d.member.user?d.member.user.id:null;
  const sel=uid?postProductSelections.get(uid):null;
  if(!sel||sel.guildId!==d.guild_id||sel.expires<Date.now()||!sel.ids.length){await replyInteraction(d,{content:"期限切れだよ。もう一度選んでね。"});return;}
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"post-product-modal",title:"商品説明投稿",components:[{type:1,components:[{type:4,custom_id:"text",label:"投稿する文",style:2,required:true,placeholder:"ここに説明文を入力"}]}]}});
}
async function handlePostProductModal(d, ids) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const text = String((((d.data.components||[])[0]||{}).components||[])[0]?.value || "").trim();
  if (!text) { await replyInteraction(d, { content: "文を入れてね。" }); return; }
  const uid=d.member&&d.member.user?d.member.user.id:null;
  const sel=uid?postProductSelections.get(uid):null;
  if(!ids){ if(!sel||sel.guildId!==d.guild_id||sel.expires<Date.now()){await replyInteraction(d,{content:"期限切れだよ。もう一度選んでね。"});return;} ids=sel.ids.join(","); }
  if(uid) postProductSelections.delete(uid);
  await deferInteraction(d);
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const done = [];
  for (const id of ids.split(",")) {
    const ch = channels.find((c) => c.id === id);
    if (!ch) continue;
    await api("POST", "/channels/" + ch.id + "/messages", { content: text.slice(0,2000) });
    done.push(ch.name);
    await sleep(500);
  }
  await editDeferred(d, done.length + "個のチャンネルに投稿したよ。\n" + done.join(", "));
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
async function handleCreateProductChannel(d) {
  await productCategorySelect(d, "create-product-cat", "商品チャンネルを作るカテゴリを選んでね。");
}
async function handleCreateProductCat(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const catId = d.data.values[0];
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", { type: 9, data: {
    custom_id: "create-product-modal:" + catId, title: "商品チャンネル作成",
    components: [{ type: 1, components: [{ type: 4, custom_id: "name", label: "商品名（チャンネル名）", style: 1, required: true, placeholder: "例: nuvio-1-1-0" }] }],
  } });
}
async function handleCreateProductModal(d, catId) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "管理者だけができるよ。" }); return; }
  const name = String((((d.data.components||[])[0]||{}).components||[])[0]?.value || "").trim().toLowerCase().replace(/\s+/g,"-");
  if (!name) { await replyInteraction(d, { content: "商品名を入れてね。" }); return; }
  await deferInteraction(d);
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const cat = channels.find((c) => c.id === catId && c.type === 4);
  const buyerCatId = (guildVendingConfig(d.guild_id) || {}).buyerCategoryId;
  const buyerCat = channels.find((c) => c.type === 4 && (buyerCatId ? c.id === buyerCatId : bareChannelName(c.name) === "購入者専用"));
  if (!cat) { await editDeferred(d, "カテゴリが見つからなかったよ。"); return; }
  if (!buyerCat) { await editDeferred(d, "購入者専用カテゴリが見つからなかったよ。先にカテゴリを作って /vending-setup の buyer_category_id で設定してね。"); return; }
  const product = await api("POST", "/guilds/" + d.guild_id + "/channels", { name, type: 0, parent_id: catId, permission_overwrites: cat.permission_overwrites || [] });
  const role = await api("POST", "/guilds/" + d.guild_id + "/roles", { name: name + "購入者専用購入者", color: 0x8F8CC3, permissions: "1024" });
  const rolesAll = await api("GET", "/guilds/" + d.guild_id + "/roles").catch(()=>[]); const overwrites = explicitBuyerOverwrites(d.guild_id, role.id, rolesAll);
  const buyer = await api("POST", "/guilds/" + d.guild_id + "/channels", { name: name + "-購入者専用", type: 0, parent_id: buyerCat.id, permission_overwrites: overwrites });
  await editDeferred(d, "作ったよ。商品: <#" + product.id + "> / 購入者専用: <#" + buyer.id + "> / ロール: <@&" + role.id + ">");
}

// 商品カテゴリは guildVendingConfig().productCategoryId（既存鯖はデフォルト値）
async function handleProductTemplate(d) {
  if (!(await requireAdmin(d))) return;
  if (!d.guild_id || !d.channel_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  await api("POST", "/channels/" + d.channel_id + "/messages", {
    embeds: [{ title: "🛒 商品チャンネル作成", description: "下のボタンを押して、フォームに入力すると商品チャンネルが自動で作られます。", color: 0x7B6DC5 }],
    components: [{ type: 1, components: [{ type: 2, style: 1, label: "商品チャンネルを作る", custom_id: "product_create" }] }],
  });
  await replyInteraction(d, { content: "テンプレートを投稿したよ。" });
}
async function handleProductCreateButton(d) {
  if (!(await requireAdmin(d))) return;
  const field = (id, label, style, required, placeholder) => ({ type: 1, components: [{ type: 4, custom_id: id, label, style, required, placeholder }] });
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 9,
    data: {
      custom_id: "product_modal",
      title: "商品チャンネル作成",
      components: [
        field("channel_name", "チャンネル名（バージョンは自動で付く）", 1, true, "例: reynard"),
        field("app_name", "アプリ名", 1, true, "例: Reynard"),
        field("version", "最新バージョン", 1, true, "例: 0.24.3"),
        field("description", "説明（1行目が概要、2行目以降は機能）", 2, true, "高速なブラウザ\n拡張機能に対応"),
        field("price", "価格（円）", 1, true, "100"),
      ],
    },
  });
}
async function handleProductModal(d) {
  if (!(await requireAdmin(d))) return;
  const values = {};
  for (const row of (d.data.components || [])) for (const c of (row.components || [])) values[c.custom_id] = c.value;
  let name = String(values.channel_name || "").trim().toLowerCase().replace(/[^a-z0-9\-_]/g, "-").replace(/-+$/g, "");
  const verSlug = String(values.version || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (verSlug && !name.endsWith("-" + verSlug)) name = name + "-" + verSlug;
  if (!name) { await replyInteraction(d, { content: "チャンネル名が空だよ。" }); return; }
  await deferInteraction(d);
  const channels = await api("GET", "/guilds/" + d.guild_id + "/channels");
  const productCategoryId = (guildVendingConfig(d.guild_id) || {}).productCategoryId || null;
  let ch = channels.find((c) => c.parent_id === productCategoryId && bareChannelName(c.name) === bareChannelName(name));
  if (!ch) ch = await api("POST", "/guilds/" + d.guild_id + "/channels", { name, type: 0, ...(productCategoryId ? { parent_id: productCategoryId } : {}), topic: values.app_name + " " + values.version + "｜" + values.price + "円" });
  const lines = String(values.description || "").split("\n").map((x) => x.trim()).filter(Boolean);
  const summary = lines[0] || "";
  const features = lines.slice(1);
  let content = "# " + values.app_name + "\n\n> " + summary + "\n\n- **最新バージョン：" + values.version + "**";
  for (const f of features) content += "\n- " + f;
  content += "\n\n- **価格：" + values.price + "円**\n\n購入・質問はチケットからお願いします。";
  await api("POST", "/channels/" + ch.id + "/messages", { content });
  await editDeferred(d, "<#" + ch.id + "> を作って説明メッセージを投稿したよ。");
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
    if (!g.ended) scheduleGiveawayEnd(messageId);
  }
}
function scheduleGiveawayEnd(messageId) {
  const g = giveaways[messageId];
  if (!g || g.ended) return;
  if (giveawayTimers.has(messageId)) clearTimeout(giveawayTimers.get(messageId));
  const wait = Math.max(0, Math.min(g.endsAt - Date.now(), 2147483647));
  giveawayTimers.set(messageId, setTimeout(() => {
    finishGiveaway(messageId).catch((e) => console.error("抽選の終了に失敗:", e.message));
  }, wait));
}
function giveawayContent(g) {
  const endUnix = Math.floor(g.endsAt / 1000);
  let content = "# 🎉 抽選\n\n> **賞品：" + g.prize + "**\n\n"
    + "- 当選者：" + g.winners + "人\n"
    + "- 締め切り：<t:" + endUnix + ":F>（<t:" + endUnix + ":R>）\n"
    + "- 参加者：" + g.entries.length + "人\n\n";
  if (g.ended) {
    content += g.winnerIds && g.winnerIds.length
      ? "🏆 当選者：" + g.winnerIds.map((id) => "<@" + id + ">").join(" ")
      : "参加者がいなかったため、当選者はいません。";
  } else {
    content += "下のボタンで参加できます。もう一度押すと参加を取り消せます。";
  }
  return content;
}
function giveawayComponents(messageId, ended) {
  return [{ type: 1, components: [{ type: 2, style: 1, label: ended ? "抽選は終了しました" : "参加する", custom_id: "giveaway-join:" + messageId, disabled: !!ended }] }];
}
function pickWinners(entries, count, exclude) {
  const pool = entries.filter((id) => !(exclude || []).includes(id));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
  }
  return pool.slice(0, Math.min(count, pool.length));
}
async function refreshGiveawayMessage(messageId) {
  const g = giveaways[messageId];
  if (!g) return;
  await api("PATCH", "/channels/" + g.channelId + "/messages/" + messageId, {
    content: giveawayContent(g),
    components: giveawayComponents(messageId, g.ended),
  });
}
async function finishGiveaway(messageId) {
  const g = giveaways[messageId];
  if (!g || g.ended) return;
  g.ended = true;
  g.winnerIds = pickWinners(g.entries, g.winners, []);
  saveGiveaways();
  await refreshGiveawayMessage(messageId);
  const text = g.winnerIds.length
    ? "🎉 抽選結果：**" + g.prize + "** の当選者は " + g.winnerIds.map((id) => "<@" + id + ">").join(" ") + " です。おめでとうございます！"
    : "🎉 抽選結果：**" + g.prize + "** は参加者がいなかったため、当選者はいません。";
  await api("POST", "/channels/" + g.channelId + "/messages", { content: text, allowed_mentions:{users:g.winnerIds||[],parse:[]} });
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
  const msg = await api("POST", "/channels/" + d.channel_id + "/messages", { content: giveawayContent(g) });
  giveaways[msg.id] = g;
  saveGiveaways();
  await refreshGiveawayMessage(msg.id);
  scheduleGiveawayEnd(msg.id);
  await replyInteraction(d, { content: "抽選を開始したよ。メッセージIDは `" + msg.id + "` だよ（早く終わらせたい時・再抽選の時に使うね）。" });
}
async function handleGiveawayJoin(d) {
  const messageId = String(d.data.custom_id || "").split(":")[1];
  const g = giveaways[messageId];
  const userId = d.member && d.member.user ? d.member.user.id : null;
  if (!g || !userId) { await replyInteraction(d, { content: "この抽選は見つからなかったよ。" }); return; }
  if (g.ended || Date.now() >= g.endsAt) { await replyInteraction(d, { content: "この抽選はもう終了しているよ。" }); return; }
  const idx = g.entries.indexOf(userId);
  let text;
  if (idx >= 0) { g.entries.splice(idx, 1); text = "参加を取り消したよ。"; }
  else { g.entries.push(userId); text = "参加したよ。当たりますように！"; }
  saveGiveaways();
  await replyInteraction(d, { content: text + "（現在" + g.entries.length + "人）" });
  try { await refreshGiveawayMessage(messageId); } catch (e) { console.error("抽選メッセージ更新に失敗:", e.message); }
}
async function handleGiveawayEnd(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const messageId = String(opts.message_id || "").trim();
  const g = giveaways[messageId];
  if (!g || (g.guildId && String(g.guildId)!==String(d.guild_id))) { await replyInteraction(d, { content: "そのIDの抽選が見つからなかったよ。" }); return; }
  if (g.ended) { await replyInteraction(d, { content: "その抽選はもう終了しているよ。再抽選は /giveaway-reroll だよ。" }); return; }
  await replyInteraction(d, { content: "締め切って抽選するよ。" });
  await finishGiveaway(messageId);
}
async function handleGiveawayReroll(d) {
  if (!(await requireAdmin(d))) return;
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  const messageId = String(opts.message_id || "").trim();
  const g = giveaways[messageId];
  if (!g || (g.guildId && String(g.guildId)!==String(d.guild_id))) { await replyInteraction(d, { content: "そのIDの抽選が見つからなかったよ。" }); return; }
  if (!g.ended) { await replyInteraction(d, { content: "まだ終わっていない抽選だよ。先に /giveaway-end で締め切ってね。" }); return; }
  const next = pickWinners(g.entries, g.winners, g.winnerIds || []);
  if (!next.length) { await replyInteraction(d, { content: "前回の当選者以外に参加者がいないから、再抽選できないよ。" }); return; }
  g.winnerIds = next;
  saveGiveaways();
  await refreshGiveawayMessage(messageId);
  await api("POST", "/channels/" + g.channelId + "/messages", {
    content: "🎉 再抽選結果：**" + g.prize + "** の当選者は " + next.map((id) => "<@" + id + ">").join(" ") + " です。おめでとうございます！",
  });
  await replyInteraction(d, { content: "再抽選したよ。" });
}

// ---- 自販機（半自動）----
// 購入ボタン -> 注文チャンネル自動作成 -> 支払い案内 -> 管理者が「入金確認」
// -> 商品文面の自動送信 + ロール付与 + 在庫減算 + 売上ログ。
// PayPay個人アカウントの入金自動検知は規約違反・凍結リスクのため行わない。
const VENDING_FILE = path.join(DATA_DIR, "vending.json");
let vending = { config: null, guilds: {}, products: {}, orders: {}, seq: 0 };
let vendingNormalized = false; // 正規化済みなら全注文走査を繰り返さない（import/load時は下で戻す）
// config は共有設定（永久更新対象外・ランキング初期化/除外）＋既存鯖の旧形式ミラー。
// guilds[guildId] が鯖ごとの設定（チケット/ログ/ランキング/購入者専用/パネル/notify）。
const SECOND_GUILD_ID = "1582929983246967015";
const ORDER_RESERVATION_MS = 7 * 24 * 60 * 60 * 1000;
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
    for(const k of ["syncGuildIds","permanentExcludedIds","rankingExcludedUsers","rankingEvents"]) if(v.config[k]!=null&&!Array.isArray(v.config[k])) return "config."+k+" が不正";
    if(v.config.jissekiLast!=null&&!isPlainObject(v.config.jissekiLast)) return "config.jissekiLast が不正";
    if(v.config.guideProgress!=null&&!isPlainObject(v.config.guideProgress)) return "config.guideProgress が不正";
  }
  return null;
}
function normalizeVending() {
  if (vendingNormalized) { mirrorMainGuildConfig(); return; }
  if (!isPlainObject(vending.guilds)) vending.guilds = {};
  if (!isPlainObject(vending.products)) vending.products = {};
  if (!isPlainObject(vending.orders)) vending.orders = {};
  if (!isPlainObject(vending.config)) vending.config = {};
  if (!Array.isArray(vending.config.syncGuildIds) || !vending.config.syncGuildIds.length)
    vending.config.syncGuildIds = [MAIN_GUILD_ID, SECOND_GUILD_ID];
  vending.config.syncGuildIds = [...new Set(vending.config.syncGuildIds.map(String))];
  const legacy = vending.config || null;
  if (legacy && (legacy.categoryId || legacy.logChannelId || legacy.guildId)) {
    const gid = String(legacy.guildId || MAIN_GUILD_ID);
    const prev = vending.guilds[gid] || {};
    const isMain = gid === MAIN_GUILD_ID;
    vending.guilds[gid] = {
      ...prev,
      categoryId: prev.categoryId || legacy.categoryId || (isMain ? MAIN_GUILD_DEFAULTS.categoryId : null),
      logChannelId: prev.logChannelId || legacy.logChannelId || (isMain ? MAIN_GUILD_DEFAULTS.logChannelId : null),
      rankingChannelId: prev.rankingChannelId || legacy.rankingChannelId || (isMain ? MAIN_GUILD_DEFAULTS.rankingChannelId : null),
      rankingMessageId: prev.rankingMessageId || legacy.rankingMessageId || null,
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
  for (const k of ["syncGuildIds","permanentExcludedIds","rankingResetAt","rankingExcludedUsers","jissekiLast","guideProgress","rankingEvents","supportStatus"]) if (vending.config[k]!==undefined) shared[k]=vending.config[k];
  Object.assign(vending.config, shared, { guildId: MAIN_GUILD_ID }, main, shared);
}
function guildVendingConfig(guildId) {
  if (!guildId) return null;
  normalizeVending();
  return vending.guilds[String(guildId)] || null;
}
function syncGuildIds(){ normalizeVending(); return vending.config.syncGuildIds.filter(id=>vending.guilds[id]); }
// 実績数チャンネル（各店のlogChannelId）の名前を両店で同期する。
// どちらかで「実績数-数字」に変えたら、もう片方も同じ名前にする。
async function syncJissekiChannelName(d){
  try{
    if(!d||!d.guild_id||!/^実績数-\d+$/.test(bareChannelName(d.name))) return;
    const src=guildVendingConfig(d.guild_id);
    if(!src||String(src.logChannelId||"")!==String(d.id)) return;
    for(const gid of syncGuildIds()){
      if(String(gid)===String(d.guild_id)) continue;
      const cfg=vending.guilds[gid]; const cid=cfg&&cfg.logChannelId;
      if(!cid) continue;
      const ch=await api("GET","/channels/"+cid).catch(()=>null);
      if(ch&&ch.name!==d.name) await api("PATCH","/channels/"+cid,{name:d.name}).catch(e=>console.error("実績数チャンネル名の同期に失敗:",e.message));
    }
  }catch(e){ console.error("実績数チャンネル名の同期に失敗:",e.message); }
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
  normalizeVending();
}
function vendingOpts(d) {
  const opts = {};
  for (const o of (d.data.options || [])) opts[o.name] = o.value;
  return opts;
}
function isAdmin(d) {
  try { return (BigInt(d.member.permissions || "0") & 8n) === 8n; } catch (e) { return false; }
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
  normalizeVending(); let changed=false;
  for(const o of Object.values(vending.orders)){
    if(o.status!=="waiting"&&o.status!=="confirming") continue;
    const since=o.pendingSince||o.createdAt||0;
    if(!since || Date.now()-since < ORDER_RESERVATION_MS) continue;
    if(o.everPaid) revertPendingOrder(o); else { o.status="cancelled"; o.pendingAmount=0; }
    changed=true;
    if(o.channelId) api("POST","/channels/"+o.channelId+"/messages",{content:o.everPaid?"追加注文は期限切れのため取り消されました。":"この注文は期限切れのためキャンセルされました。",allowed_mentions:{parse:[]}}).catch(()=>{});
  }
  if(changed) saveVending();
}
const VENDING_CAT_ORDER = ["サービス", "ゲーム", "アプリ", "SNS", "その他"];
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
function vendingPanelEmbed() { return vendingPanelMessages()[0].embeds[0]; }
function vendingPanelMessages() {
  const items = vendingSortedProducts(Object.values(vending.products));
  const cats = vendingSortCats([...new Set(items.map((x) => x.category || "その他"))]);
  const fields=[];
  for(const c of cats){
    const lines=items.filter(x=>(x.category||"その他")===c).map(x=>"・"+x.name+"　**"+x.price+"円**");
    let chunk="", part=1;
    for(const line of lines){
      if(chunk && (chunk+"\n"+line).length>1000){ fields.push({name:c+(part>1?"（続き）":"")+"（"+lines.length+"個）",value:chunk,inline:false}); chunk=line; part++; }
      else chunk=chunk?chunk+"\n"+line:line;
    }
    if(chunk) fields.push({name:c+(part>1?"（続き）":"")+"（"+lines.length+"個）",value:chunk,inline:false});
  }
  const statusText = currentSupportStatus().message + "\n\n";
  const desc=statusText + (items.length
      ? "**買い方**\n1. 「購入する」を押す\n2. お支払い方法を選ぶ（マネーライトは＋20%）\n3. カテゴリと商品を選ぶ（複数OK・カテゴリ横断OK）\n4. 個数を選んで、合計を確認\n5. 表示されるリンクから合計金額を入金する\n\n運営が入金を確認したら、商品をお渡しします。"
      : "商品はまだ登録されていません。");
  const messages=[]; let curFields=[], curChars=desc.length+100;
  for(const f of fields){
    const len=f.name.length+f.value.length;
    if(curFields.length && (curFields.length>=25 || curChars+len>5500)){
      messages.push({embeds:[{title:messages.length?"自販機（続き）":"自販機",color:0x8F8CC3,description:messages.length?"":desc,fields:curFields,footer:{text:"全"+items.length+"商品 ・ 価格は税込"}}]});
      curFields=[]; curChars=100;
    }
    curFields.push(f); curChars+=len;
  }
  messages.push({embeds:[{title:messages.length?"自販機（続き）":"自販機",color:0x8F8CC3,description:messages.length?"":desc,fields:curFields,footer:{text:"全"+items.length+"商品 ・ 価格は税込"}}]});
  messages[0].components=vendingPanelComponents();
  return messages;
}
function vendingPanelComponents() {
  const items = vendingSortedProducts(Object.values(vending.products));
  return [
    { type: 1, components: [
      { type: 2, style: 1, label: "購入する", custom_id: "vending-open", disabled: !items.length },
    ] },
    { type: 1, components: [
      { type: 2, style: 2, label: "更新", custom_id: "vending-panel-update" },
      { type: 2, style: 3, label: "商品追加", custom_id: "vending-add-open" },
      { type: 2, style: 2, label: "価格変更", custom_id: "vending-price-open" },
      { type: 2, style: 4, label: "商品削除", custom_id: "vending-del-open" },
      { type: 2, style: 2, label: "永久更新対象", custom_id: "vending-permex-open" },
    ] },
    { type: 1, components: [
      { type: 2, style: 2, label: "永久更新対象外一覧", custom_id: "vending-permex-list" },
    ] },
  ];
}
async function vendingRefreshPanel() {
  normalizeVending();
  const messages=vendingPanelMessages();
  // 同じパネルチャンネルを指す設定が重複していても競合しないよう1つに絞り、鯖同士は並行更新する
  const primaryByChannel=new Map(), duplicateCfgs=[];
  const cfgs=[];
  for(const cfg of Object.values(vending.guilds)){
    if(!cfg.panelChannelId) continue;
    if(primaryByChannel.has(cfg.panelChannelId)){ duplicateCfgs.push(cfg); continue; }
    primaryByChannel.set(cfg.panelChannelId,cfg); cfgs.push(cfg);
  }
  let changed=false;
  await Promise.all(cfgs.map(async (cfg) => {
    const ids=[...(cfg.panelMessageIds||[])]; if(cfg.panelMessageId && !ids.includes(cfg.panelMessageId)) ids.unshift(cfg.panelMessageId);
    if(!ids.length) return;
    const newIds=[];
    for(let i=0;i<messages.length;i++){
      const body={content:"",embeds:messages[i].embeds,components:messages[i].components||[]};
      if(ids[i]){
        try{ await api("PATCH","/channels/"+cfg.panelChannelId+"/messages/"+ids[i],body); newIds.push(ids[i]); continue; }
        catch(e){ console.error("パネル自動更新に失敗:",e.message); if(!/-> 404/.test(e.message)){ newIds.push(ids[i]); continue; } }
      }
      try{ const m=await api("POST","/channels/"+cfg.panelChannelId+"/messages",body); newIds.push(m.id); }catch(e){ console.error("パネル追加投稿に失敗:",e.message); }
    }
    for(const extra of ids.slice(messages.length)) await api("DELETE","/channels/"+cfg.panelChannelId+"/messages/"+extra).catch(()=>{});
    if(newIds.length && (newIds.length!==ids.length || newIds.some((id,i)=>id!==ids[i]))){
      cfg.panelMessageIds=newIds; cfg.panelMessageId=newIds[0]; changed=true;
    }
  }));
  for(const cfg of duplicateCfgs){
    const primary=primaryByChannel.get(cfg.panelChannelId);
    if(primary.panelMessageIds && JSON.stringify(cfg.panelMessageIds||[])!==JSON.stringify(primary.panelMessageIds)){
      cfg.panelMessageIds=[...primary.panelMessageIds]; cfg.panelMessageId=primary.panelMessageId; changed=true;
    }
  }
  if(changed){ mirrorMainGuildConfig(); saveVending(); }
}
async function handleVendingSetup(d) {
  if (!(await vendingAdminOnly(d))) return;
  if (!d.guild_id) { await replyInteraction(d, { content: "サーバー内で実行してね。" }); return; }
  const opts = vendingOpts(d);
  normalizeVending();
  const prev = vending.guilds[d.guild_id] || {};
  const isMain = d.guild_id === MAIN_GUILD_ID;
  const idOpt = (v) => { const t = String(v || "").trim(); return /^\d{17,20}$/.test(t) ? t : null; };
  for (const k of ["category_id", "log_channel_id", "ranking_channel_id", "buyer_category_id", "product_category_id","notify_user_id"]) {
    if (opts[k] && !idOpt(opts[k])) { await replyInteraction(d, { content: k + " はID（数字）で入れてね。" }); return; }
  }
  const next = {
    categoryId: idOpt(opts.category_id) || prev.categoryId || (isMain ? MAIN_GUILD_DEFAULTS.categoryId : null),
    logChannelId: idOpt(opts.log_channel_id) || prev.logChannelId || (isMain ? MAIN_GUILD_DEFAULTS.logChannelId : null),
    rankingChannelId: idOpt(opts.ranking_channel_id) || prev.rankingChannelId || (isMain ? MAIN_GUILD_DEFAULTS.rankingChannelId : null),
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
  const checks=[["category_id",next.categoryId,[4]],["buyer_category_id",next.buyerCategoryId,[4]],["product_category_id",next.productCategoryId,[4]],["log_channel_id",next.logChannelId,[0,5]],["ranking_channel_id",next.rankingChannelId,[0,5]]];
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
    rankingMessageId: (next.rankingChannelId !== prev.rankingChannelId) ? null : (prev.rankingMessageId || null),
    panelChannelId: prev.panelChannelId || null,
    panelMessageId: prev.panelMessageId || null,
    panelMessageIds: prev.panelMessageIds || [],
    storeName: prev.storeName || (isMain?"本店":String(d.guild_id)===SECOND_GUILD_ID?"2号店":(guild.name||"店舗")),
  };
  if([MAIN_GUILD_ID,SECOND_GUILD_ID].includes(String(d.guild_id)) && !vending.config.syncGuildIds.includes(String(d.guild_id)))
    vending.config.syncGuildIds.push(String(d.guild_id));
  mirrorMainGuildConfig();
  if(!saveVending()){ await replyInteraction(d,{content:"設定の保存に失敗したよ。"}); return; }
  try { await updateRanking(d.guild_id); } catch(e){ console.error("setup時ランキング投稿失敗", e.message); }
  await replyInteraction(d, { content: "このサーバーの自販機を設定したよ。ランキングも投稿したよ。次に /vending-panel でパネルを出してね。" });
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
async function handleVendingPanel(d) {
  if (!(await vendingAdminOnly(d))) return;
  const cfg = guildVendingConfig(d.guild_id);
  if (!cfg || !cfg.categoryId) { await replyInteraction(d, { content: "先にこのサーバーで /vending-setup をやってね。" }); return; }
  const ids=[];
  for(const msgBody of vendingPanelMessages()){
    const msg=await api("POST","/channels/"+d.channel_id+"/messages",msgBody);
    ids.push(msg.id);
  }
  cfg.panelChannelId=d.channel_id; cfg.panelMessageIds=ids; cfg.panelMessageId=ids[0];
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
    data: { flags: 64, content: cat + "：消す商品を選んでね。複数選択できるよ。",
      components: selectRowsPaged("vending-del-select",items.map((x)=>({label:x.name.slice(0,100),value:x.id,description:x.price+"円"})),"消す商品を選択",page,"vending-del-page:"+cat+":") },
  });
}
const vendingDeleteSelections = new Map();
async function handleVendingDelSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "商品削除は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const picked = (d.data.values || []).filter((id) => vending.products[id]);
  if (!userId || !picked.length) { await replyInteraction(d, { content: "商品を選んでね。" }); return; }
  const prev = vendingDeleteSelections.get(userId);
  const ids = [...new Set([...(prev && prev.guildId===d.guild_id && prev.expires > Date.now() ? prev.ids.filter((id) => vending.products[id]) : []), ...picked])];
  vendingDeleteSelections.set(userId, { guildId:d.guild_id, ids, expires: Date.now() + 10 * 60 * 1000 });
  await replyInteraction(d, {
    content: "消す候補：" + ids.map((id) => vending.products[id].name).join("、") +
      "\nまだ消してないよ。他のカテゴリも追加できるよ。",
    components: [{ type: 1, components: [
      { type: 2, style: 2, label: "他のカテゴリも追加", custom_id: "vending-del-more" },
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
    content: "自販機の商品" + count + "個を全部消す？ 注文履歴・ランキング・購入者専用・ロールは消えないよ。",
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
    data: { flags: 64, content: cat + "：価格を変える商品を選んでね。複数選択できるよ。",
      components: selectRowsPaged("vending-price-select",items.map((x)=>({label:x.name.slice(0,100),value:x.id,description:"現在 "+x.price+"円"})),"商品を選択",page,"vending-price-page:"+cat+":") },
  });
}
async function handleVendingPriceSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "価格変更は運営だけができるよ。" }); return; }
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const picked = (d.data.values || []).filter((id) => vending.products[id]);
  if (!userId || !picked.length) { await replyInteraction(d, { content: "商品を選んでね。" }); return; }
  const prev = vendingPriceSelections.get(userId);
  const ids = [...new Set([...(prev && prev.guildId===d.guild_id && prev.expires > Date.now() ? prev.ids.filter((id) => vending.products[id]) : []), ...picked])];
  vendingPriceSelections.set(userId, { guildId:d.guild_id, ids, expires: Date.now() + 10 * 60 * 1000 });
  await replyInteraction(d, {
    content: "価格を変える商品：" + ids.map((id) => vending.products[id].name + "（現在" + vending.products[id].price + "円）").join("、") +
      "\n他のカテゴリも追加できるよ。",
    components: [{ type: 1, components: [
      { type: 2, style: 2, label: "他のカテゴリも追加", custom_id: "vending-price-more" },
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
    await replyInteraction(d, { content: "価格は0〜100000の数字で入れてね。選択は残してあるよ。" }); return;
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
    data: { flags: 64, content: cat + "：永久更新を選べなくする商品を選んでね。表示範囲だけ更新されるよ。", components: rows },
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
async function handleVendingOpen(d) {
  const cfg = guildVendingConfig(d.guild_id);
  if (!cfg || !cfg.categoryId) { await replyInteraction(d, { content: "このサーバーでは自販機はまだ設定されていないよ。運営に /vending-setup を頼んでね。" }); return; }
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
      data: { flags: 64, content: "お支払い方法を選んでください。\nPayPayマネーライトの場合は、手数料として合計金額に＋20%いただきます。",
        components: [{ type: 1, components: [
          { type: 2, style: 1, label: "PayPayマネー", custom_id: "vending-paytype:money" },
          { type: 2, style: 2, label: "PayPayマネーライト（＋20%）", custom_id: "vending-paytype:lite" },
        ] }] },
    });
    return;
  }
  const waitingCounts = vendingWaitingCounts();
  const all = vendingSortedProducts(Object.values(vending.products)).filter((p) => vendingAvailable(p, waitingCounts) > 0);
  if (!all.length) { await replyInteraction(d, { content: "買える商品がないよ。" }); return; }
  const cats = vendingSortCats([...new Set(all.map((p) => p.category).filter(Boolean))]);
  if (cats.length > 1) {
    await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
      type: 4,
      data: { flags: 64, content: "カテゴリを選んでください。",
      components: selectRows("vending-cat",cats.map(c=>({label:c,value:c})),"カテゴリを選択") },
    });
    return;
  }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: "買いたい商品を選んでください。複数選択できます。",
      components: selectRows("vending-select",all.map((p)=>({label:p.name.slice(0,100),value:p.id,description:(p.price+"円"+(p.stock<0?"":" / 残り"+Math.max(0,vendingAvailable(p, waitingCounts)))).slice(0,100)})),"商品を選択") },
  });
}

async function handleVendingCat(d, catArg, page=0) {
  const cat = catArg || (d.data.values || [])[0];
  const waitingCounts = vendingWaitingCounts();
  const items = vendingSortedProducts(Object.values(vending.products)).filter((p) => p.category === cat && vendingAvailable(p, waitingCounts) > 0);
  if (!items.length) { await replyInteraction(d, { content: "買える商品がないよ。" }); return; }
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64, content: cat + "：買いたい商品を選んでください。複数選択できます。",
      components: selectRowsPaged("vending-select",items.map((p)=>({label:p.name.slice(0,100),value:p.id,description:(p.price+"円").slice(0,100)})),"商品を選択",page,"vending-cat-page:"+cat+":") },
  });
}
const vendingSelections = new Map();
let vendingLock = Promise.resolve();
function withVendingLock(fn) {
  const run = vendingLock.then(fn, fn);
  vendingLock = run.then(() => {}, () => {});
  return run;
} // userId -> { productIds, expires }
async function handleVendingSelect(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const picked = (d.data.values || []).filter((id) => vending.products[id]);
  if (!userId || !picked.length) { await replyInteraction(d, { content: "商品を選んでね。" }); return; }
  const prev0 = vendingSelections.get(userId);
  const prev = prev0 && (!prev0.guildId || prev0.guildId === d.guild_id) ? prev0 : null;
  const productIds = [...new Set([...(prev && prev.expires > Date.now()
    ? prev.productIds.filter((id) => vending.products[id]) : []), ...picked])];
  const payType = prev && prev.payType ? prev.payType : "money";
  vendingSelections.set(userId, { productIds, payType, guildId: d.guild_id, fromChannelId: prev && prev.fromChannelId, generation: ((prev&&prev.generation)||0)+1, checkoutId: Math.random().toString(36).slice(2,12), expires: Date.now() + 10 * 60 * 1000 });
  const baseTotal = productIds.reduce((sum, id) => sum + vending.products[id].price, 0);
  const total = payType === "lite" ? Math.ceil(baseTotal * 1.2) : baseTotal;
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: { flags: 64,
      content: "カート：" + productIds.map((id) => vending.products[id].name).join("、") +
        "\n合計（1個ずつ）：" + total + "円" + (payType === "lite" ? "（マネーライト＋20%）" : "") + "\n\n他のカテゴリも追加できるよ。",
      components: [{ type: 1, components: [
        { type: 2, style: 2, label: "他のカテゴリも追加", custom_id: "vending-more" },
        { type: 2, style: 1, label: "購入手続きへ", custom_id: "vending-checkout" },
        { type: 2, style: 4, label: "カートを空にする", custom_id: "vending-cart-clear" },
      ] }] },
  });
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
    await replyInteraction(d, { content: "カートが空だよ。もう一度「購入」から選んでね。" }); return;
  }
  sel.productIds = sel.productIds.filter((id) => vending.products[id]);
  if (!sel.productIds.length) { vendingSelections.delete(userId); await replyInteraction(d,{content:"カートの商品がなくなったよ。もう一度「購入」から選び直してね。"}); return; }
  sel.quantities=[]; sel.permanentIds=[]; sel.permanentOffset=0; sel.permanentConfirmed=false;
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
function vendingOrderTotal(sel) {
  const base = sel.productIds.reduce((sum, id, i) => sum + sel.unitPrices[i] * sel.quantities[i], 0) + vendingPermanentFee(sel);
  return sel.payType === "lite" ? Math.ceil(base * 1.2) : base;
}
async function vendingFinalConfirm(d, sel) {
  const uidF=d.member&&d.member.user?d.member.user.id:null;
  const countsF=vendingWaitingCounts(sel.checkoutId);
  const short=sel.productIds.filter((id,i)=>!vending.products[id]||vendingAvailable(vending.products[id],countsF)<sel.quantities[i]);
  if(short.length){ await replyInteraction(d,{content:"売り切れた商品が含まれているよ。入金する前に止めたよ。もう一度選び直してね。"}); return; }
  const eligF=new Set(permanentEligibleIds(sel,uidF));
  if((sel.permanentIds||[]).some(id=>!eligF.has(id))){ await replyInteraction(d,{content:"永久更新の対象が変わったよ。入金する前に止めたよ。もう一度「購入」からやり直してね。"}); return; }
  if(sel.checkoutId) stockReservations.set(sel.checkoutId,{items:sel.productIds.map((id,i)=>({id,qty:sel.quantities[i]})),expires:Date.now()+10*60*1000});
  const total = vendingOrderTotal(sel);
  const cfg=guildVendingConfig(d.guild_id)||{};
  const payLink="https://qr.paypay.ne.jp/p2p01_9JZaO7hbR3Iua5nr"; const paymentText=cfg.paymentText && /https?:\/\//.test(cfg.paymentText) ? cfg.paymentText : payLink;
  const lines=sel.productIds.map((id,i)=>"- **"+vending.products[id].name+"** ×"+sel.quantities[i]+"："+(sel.unitPrices[i]*sel.quantities[i])+"円（単価"+sel.unitPrices[i]+"円）");
  for(const id of sel.permanentIds||[]){const i=sel.productIds.indexOf(id); lines.push("- **"+vending.products[id].name+" 永久更新**："+Math.round(sel.unitPrices[i]*2.5)+"円（商品価格の250%）");}
  const tail="\n\n**合計："+total+"円**"+(sel.payType==="lite"?"（PayPayマネーライト＋20%）":"（PayPayマネー）")+
    "\n下の案内から、合計金額を入金してください。\n"+paymentText+"\n入金できたら「支払い完了」を押してください。\n金額は確認できるので、不正があった場合、BAN等の対応をします。";
  const embeds=[]; let chunk="注文内容を確認してください。\n\n";
  for(const line of lines){
    if((chunk+"\n"+line).length>1700){ embeds.push({description:chunk,color:0x8F8CC3}); chunk=line; }
    else chunk+= (chunk.endsWith("\n\n")?"":"\n")+line;
    if(embeds.length>=2) break;
  }
  if(embeds.length>=2) chunk=chunk.slice(0,1200)+"\n…（明細が多いため一部省略）";
  embeds.push({description:(chunk+tail).slice(0,4096),color:0x8F8CC3});
  sel.permanentConfirmed=true; sel.expires=Date.now()+30*60*1000;
  await replyInteraction(d,{embeds,components:[{type:1,components:[
    {type:2,style:1,label:"支払い完了",custom_id:"vending-pay-open"},
    {type:2,style:4,label:"カートを空にする",custom_id:"vending-cart-clear"},
  ]}]});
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
  await replyInteraction(d,{
    content:"永久更新を買いますか？"+(eligibleAll.length>25?"（"+(Math.floor(offset/25)+1)+"/"+Math.ceil(eligibleAll.length/25)+"）":"")+"\n商品価格の250%を追加でお支払いいただくと、その商品のアップデートが永久無料になります。\n買う商品を選んでください。買わない場合は「買わない」を押してください。",
    components:[
      {type:1,components:[{type:3,custom_id:"vending-permanent-select",placeholder:"永久更新を買う商品を選択",min_values:1,max_values:eligible.length,
        options:eligible.map(id=>{const i=sel.productIds.indexOf(id);return{label:vending.products[id].name.slice(0,100),value:id,description:"永久更新 +"+Math.round(sel.unitPrices[i]*2.5)+"円"};})}]},
      {type:1,components:[{type:2,style:2,label:"買わない",custom_id:"vending-permanent-skip"}]},
    ]});
}
async function handleVendingPermanentSelect(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id)) { await replyInteraction(d, { content: "選択の有効期限が切れたよ。もう一度「購入」からやり直してね。" }); return; }
  const eligibleNow = new Set(permanentEligibleIds(sel, userId));
  sel.permanentIds=[...new Set([...(sel.permanentIds||[]),...(d.data.values||[]).filter(id=>eligibleNow.has(id))])];
  sel.permanentOffset=(sel.permanentOffset||0)+25; sel.expires=Date.now()+10*60*1000;
  await showPermanentBatch(d,sel,userId);
}
async function handleVendingPermanentSkip(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id)) { await replyInteraction(d, { content: "選択の有効期限が切れたよ。もう一度「購入」からやり直してね。" }); return; }
  sel.permanentOffset=(sel.permanentOffset||0)+25; sel.expires=Date.now()+10*60*1000;
  await showPermanentBatch(d,sel,userId);
}
async function handleVendingQtyModal(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  const parts=String(d.data.custom_id||"").split(":");
  const gen=Number(parts[1]||0), offset=Number(parts[2]||0);
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id) || !sel.productIds.length || (parts.length>1 && gen!==(sel.generation||0))) {
    await replyInteraction(d, { content: "選択の有効期限が切れたよ。もう一度「購入」からやり直してね。" }); return;
  }
  const fields={};
  for(const row of d.data.components||[]) for(const c of row.components||[]) fields[c.custom_id]=c.value;
  if(!Array.isArray(sel.quantities)) sel.quantities=[];
  for(let i=offset;i<Math.min(offset+4,sel.productIds.length);i++){
    const p=vending.products[sel.productIds[i]];
    if(!p){await replyInteraction(d,{content:"カートの商品がなくなったよ。もう一度「購入」から選び直してね。"});return;}
    const raw=String(fields["qty_"+i]||"").trim();
    if(!/^\d{1,2}$/.test(raw)||Number(raw)<1){await replyInteraction(d,{content:"「"+p.name+"」の個数は1〜99の数字で入れてね。カートは残してあるよ。"});return;}
    sel.quantities[i]=Number(raw);
  }
  sel.expires=Date.now()+10*60*1000;
  if(offset+4<sel.productIds.length){ await openQtyModal(d,sel,offset+4); return; }
  sel.unitPrices=sel.productIds.map(id=>vending.products[id].price);
  sel.permanentIds=[]; sel.permanentOffset=0;
  await showPermanentBatch(d,sel,userId);
}
async function handleVendingPayOpen(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  if (!sel || sel.expires < Date.now() || (sel.guildId && sel.guildId !== d.guild_id) || !sel.quantities || sel.quantities.length!==sel.productIds.length || !sel.unitPrices || !sel.permanentConfirmed) {
    await replyInteraction(d, { content: "選択の有効期限が切れたよ。もう一度「購入」からやり直してね。" }); return;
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
async function postVendingLogAll(body, sourceGuildId){
  normalizeVending();
  const sync=syncGuildIds();
  const targets = sourceGuildId && sync.includes(String(sourceGuildId)) ? sync : (sourceGuildId?[String(sourceGuildId)]:sync);
  const ids=[...new Set(targets.map(id=>vending.guilds[id]&&vending.guilds[id].logChannelId).filter(Boolean))];
  await Promise.all(ids.map(async (id) => { try{ await api("POST","/channels/"+id+"/messages",{...body,allowed_mentions:{parse:[]}}); }catch(e){ console.error("ログ投稿失敗",id,e.message); } }));
}
function snapshotEntry(e){return{id:e.p.id,name:e.p.name,price:e.price,qty:e.qty,deliveryText:e.p.deliveryText,roleId:e.p.roleId,roleIdsByGuild:e.p.roleIdsByGuild||{}};}
async function handleVendingPayModal(d) {
  const userId = d.member && d.member.user ? d.member.user.id : null;
  const sel = userId ? vendingSelections.get(userId) : null;
  const parts=String(d.data.custom_id||"").split(":");
  if (!sel || sel.expires < Date.now() || sel.guildId!==d.guild_id || !sel.permanentConfirmed ||
      !Array.isArray(sel.quantities) || sel.quantities.length!==sel.productIds.length || !Array.isArray(sel.unitPrices) ||
      (parts.length>1 && (Number(parts[1])!==(sel.generation||0) || parts[2]!==(sel.checkoutId||"")))) {
    await replyInteraction(d, { content: "選択の有効期限が切れたよ。もう一度「購入」からやり直してね。" }); return;
  }
  await expireWaitingOrders();
  const fields={};
  for(const row of d.data.components||[]) for(const c of row.components||[]) fields[c.custom_id]=c.value;
  const paypayLink=String(fields.paypay_link||"").trim().slice(0,500);
  const cfg=guildVendingConfig(d.guild_id);
  const isTest=paypayLink.toLowerCase()==="daiki.chibi@icloud.com" && !!cfg && String(cfg.notifyUserId||"")===String(userId);
  if(!paypayLink){await replyInteraction(d,{content:"あなたのPayPayのIDまたは名前を入れてね。"});return;}
  if(!cfg||!cfg.categoryId){await replyInteraction(d,{content:"このサーバーでは自販機はまだ設定されていないよ。運営に /vending-setup を頼んでね。"});return;}
  const entries=sel.productIds.map((id,i)=>({p:vending.products[id],qty:sel.quantities[i],price:sel.unitPrices[i]}));
  if(!entries.length||entries.some(e=>!e.p||!Number.isFinite(e.price))){await replyInteraction(d,{content:"カートの商品がなくなったよ。もう一度「購入」から選び直してね。"});return;}
  if(!sel.fromChannelId && !isTest){
    const waitingMine=Object.values(vending.orders).filter(o=>o.userId===userId&&!o.isTest&&(o.status==="waiting"||o.status==="confirming")).length;
    if(waitingMine>=5){await replyInteraction(d,{content:"入金待ちの注文が5件あるよ。先にそちらを完了かキャンセルしてね。"});return;}
  }
  const existing=sel.fromChannelId?Object.values(vending.orders).find(o=>o.channelId===sel.fromChannelId&&o.userId===userId&&o.status!=="cancelled"&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id)):null;
  if(existing && !!existing.isTest!==isTest){await replyInteraction(d,{content:"テスト注文と実注文は混ぜられないよ。別のチケットで注文してね。"});return;}
  if(existing && (existing.processedCheckoutIds||[]).includes(sel.checkoutId)){
    vendingSelections.delete(userId); await replyInteraction(d,{content:"追加注文はすでに受け付け済みだよ。更新後の合計は"+existing.price+"円だよ。"}); return;
  }
  // 既存注文への追加分は、その注文自身の予約を二重に数えないよう available 判定は通常通り（追加分は未予約）
  const waitingCounts = vendingWaitingCounts(sel.checkoutId);
  if(entries.some(e=>vendingAvailable(e.p, waitingCounts)<e.qty)){await replyInteraction(d,{content:"売り切れた商品が含まれているよ。もう一度選び直してね。"});return;}
  const eligibleAtPay=new Set(permanentEligibleIds(sel,userId));
  if((sel.permanentIds||[]).some(id=>!eligibleAtPay.has(id))){await replyInteraction(d,{content:"永久更新の対象が変わったよ。金額が変わるので、もう一度「購入」からやり直してね。"});return;}
  const permanentIds=(sel.permanentIds||[]).filter(id=>entries.some(e=>e.p.id===id));
  const permanentFee=permanentIds.reduce((sum,id)=>sum+Math.round(entries.find(e=>e.p.id===id).price*2.5),0);
  const baseTotal=entries.reduce((sum,e)=>sum+e.price*e.qty,0)+permanentFee;
  const total=sel.payType==="lite"?Math.ceil(baseTotal*1.2):baseTotal;
  const addLines=[...entries.map(e=>"- **"+e.p.name+"** ×"+e.qty+"："+(e.price*e.qty)+"円"),...permanentIds.map(id=>"- **"+vending.products[id].name+" 永久更新**："+Math.round(entries.find(e=>e.p.id===id).price*2.5)+"円（商品価格の250%）")];
  if(existing){
    if(existing.status==="confirming"){await replyInteraction(d,{content:"入金確認の処理中だよ。少し待ってね。"});return;}
    // 先に投稿先が生きているか確認（保存後失敗で二重計上しない）
    try{ await api("GET","/channels/"+existing.channelId); }
    catch(e){ await replyInteraction(d,{content:"注文チケットが見つからなかったよ。運営に連絡してね。金額は増やしてないよ。"}); return; }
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
    if(existing.status==="paid") existing.status="waiting";
    if(!saveVending()){ vending.orders[existing.id]=backup; await replyInteraction(d,{content:"保存に失敗したよ。金額は増やしてないよ。"}); return; }
    try{
      const head="追加注文を受け付けました。\n";
      const tail=(sel.payType==="lite"?"\n（PayPayマネーライト＋20%込み）":"")+"\n\n**更新後の合計："+existing.price+"円**\n運営が入金を確認でき次第、お渡しします。";
      let chunk=head;
      const chunks=[];
      for(const line of addLines){ if((chunk+"\n"+line).length>1800){chunks.push(chunk);chunk=line;} else chunk+=(chunk===head?"":"\n")+line; }
      chunks.push(chunk+tail);
      for(let i=0;i<chunks.length;i++){
        await api("POST","/channels/"+existing.channelId+"/messages",{content:chunks[i].slice(0,2000),allowed_mentions:{parse:[]},
          components:i===chunks.length-1?[{type:1,components:[{type:2,style:3,label:"入金確認（運営のみ）",custom_id:"vending-confirm:"+existing.id+":"+existing.pendingAmount},{type:2,style:4,label:"キャンセル",custom_id:"vending-cancel:"+existing.id},{type:2,style:1,label:"追加注文",custom_id:"vending-open"}]}]:undefined});
      }
      try{const msgs=await api("GET","/channels/"+existing.channelId+"/messages?limit=100");const first=[...msgs].reverse().find(m=>m.author&&m.author.bot&&String(m.content||"").includes("合計"));if(first)await api("PATCH","/channels/"+existing.channelId+"/messages/"+first.id,{content:String(first.content).replace(/\*\*合計\*\*：\d+円/,"**合計**："+existing.price+"円"),allowed_mentions:{parse:[]}});}catch(e){}
    }catch(e){
      vending.orders[existing.id]=backup; saveVending();
      await replyInteraction(d,{content:"追加注文の投稿に失敗したよ。金額は元に戻したから、もう一度試してね。"}); return;
    }
    vendingSelections.delete(userId); stockReservations.delete(sel.checkoutId);
    if(!existing.isTest) await postVendingLogAll({embeds:[{title:"自販機ログ（追加注文・"+storeNameFor(d.guild_id)+"）",color:0x8F8CC3,fields:[
      {name:"注文番号",value:String(existing.id),inline:true},{name:"購入者",value:"<@"+userId+">",inline:true},
      {name:"追加商品",value:addLines.join("\n").slice(0,1024)},{name:"更新後の合計",value:existing.price+"円",inline:true}],timestamp:new Date().toISOString()}]},d.guild_id);
    await replyInteraction(d,{content:"追加注文を受け付けたよ。更新後の合計は"+existing.price+"円だよ。"});
    return;
  }
  vending.seq+=1; const orderId=String(vending.seq);
  let ch;
  try{
    const roles=await api("GET","/guilds/"+d.guild_id+"/roles").catch(()=>[]);
    const overwrites=[{id:d.guild_id,type:0,allow:"0",deny:"1024"},{id:userId,type:1,allow:"3072",deny:"0"}];
    if(cfg.notifyUserId&&cfg.notifyUserId!==userId) overwrites.push({id:cfg.notifyUserId,type:1,allow:"3072",deny:"0"});
    for(const r of roles) if(r.id!==d.guild_id&&isStaffRoleName(r.name)) overwrites.push({id:r.id,type:0,allow:"3072",deny:"0"});
    ch=await api("POST","/guilds/"+d.guild_id+"/channels",{name:"order-"+orderId,type:0,parent_id:cfg.categoryId,permission_overwrites:overwrites});
  }catch(e){ vending.seq-=1; await replyInteraction(d,{content:"注文チャンネルを作れなかったよ。運営にこの文を見せてね： "+e.message}); return; }
  vending.orders[orderId]={id:orderId,guildId:d.guild_id,channelId:ch.id,userId,
    productIds:entries.map(e=>e.p.id),
    productName:entries.map(e=>e.p.name+"×"+e.qty).join("、")+(permanentIds.length?"、永久更新："+permanentIds.map(id=>vending.products[id].name).join("、"):""),
    permanentIds,permanentFee,quantities:entries.map(e=>e.qty),isTest,price:total,pendingAmount:total,pendingSince:Date.now(),paidAmount:0,everPaid:false,
    paymentType:sel.payType||"money",paypayLink,status:"waiting",createdAt:Date.now(),processedCheckoutIds:[sel.checkoutId],
    itemSnapshots:entries.map(snapshotEntry)};
  if(!saveVending()){ delete vending.orders[orderId]; await api("DELETE","/channels/"+ch.id).catch(()=>{}); await replyInteraction(d,{content:"保存に失敗したよ。もう一度試してね。"}); return; }
  vendingSelections.delete(userId); stockReservations.delete(sel.checkoutId);
  const itemLines=[...entries.map(e=>"- **"+e.p.name+"** ×"+e.qty+"："+(e.price*e.qty)+"円（単価"+e.price+"円）"),...permanentIds.map(id=>"- **"+vending.products[id].name+" 永久更新**："+Math.round(entries.find(e=>e.p.id===id).price*2.5)+"円（商品価格の250%）")];
  const orderHead=(isTest?"【テスト注文】\n":"")+"<@"+userId+">"+(cfg.notifyUserId?" <@"+cfg.notifyUserId+">":"")+" ご注文ありがとうございます。\n\n";
  const orderTail="\n\n**合計**："+total+"円"+(sel.payType==="lite"?"（PayPayマネーライト＋20%）":"（PayPayマネー）")+"\n**注文番号**："+orderId+"\n**PayPayのIDまたは名前**："+paypayLink+"\n\n運営が入金を確認でき次第、商品をお渡しします。少しお待ちください。";
  const orderButtons=[{type:1,components:[
    {type:2,style:3,label:"入金確認（運営のみ）",custom_id:"vending-confirm:"+orderId+":"+total},
    {type:2,style:4,label:"キャンセル",custom_id:"vending-cancel:"+orderId},
    {type:2,style:4,label:"チケット削除（運営のみ）",custom_id:"ticket-delete-ask"},
    {type:2,style:1,label:"追加注文",custom_id:"vending-open"}]},
    guidePanelComponents()[0]];
  const allowed={users:[...new Set([userId,cfg.notifyUserId].filter(Boolean))],parse:[]};
  const full=orderHead+itemLines.join("\n")+orderTail;
  try{
    if(full.length<=1900) await api("POST","/channels/"+ch.id+"/messages",{content:full,components:orderButtons,allowed_mentions:allowed});
    else{
      await api("POST","/channels/"+ch.id+"/messages",{content:(orderHead+orderTail.trim()).slice(0,1900),components:orderButtons,allowed_mentions:allowed});
      let chunk="";
      for(const line of itemLines){ if(chunk&&(chunk+"\n"+line).length>1900){await api("POST","/channels/"+ch.id+"/messages",{content:chunk,allowed_mentions:{parse:[]}});chunk=line;} else chunk=chunk?chunk+"\n"+line:line; }
      if(chunk) await api("POST","/channels/"+ch.id+"/messages",{content:chunk,allowed_mentions:{parse:[]}});
    }
  }catch(e){
    console.error("注文文投稿失敗",e.message);
    try{ await api("POST","/channels/"+ch.id+"/messages",{content:(isTest?"【テスト注文】\n":"")+"注文を受け付けました。合計"+total+"円／注文番号"+orderId,components:orderButtons,allowed_mentions:allowed}); }
    catch(e2){ console.error("注文文再投稿失敗",e2.message); }
  }
  if(!isTest) await postVendingLogAll({embeds:[{title:"自販機ログ（"+storeNameFor(d.guild_id)+"）",color:0x8F8CC3,fields:[
    {name:"注文番号",value:String(orderId),inline:true},{name:"購入者",value:"<@"+userId+">",inline:true},
    {name:"商品",value:itemLines.join("\n").slice(0,1024)},{name:"合計",value:total+"円（"+(sel.payType==="lite"?"PayPayマネーライト":"PayPayマネー")+"）",inline:true}],timestamp:new Date().toISOString()}]},d.guild_id);
  await replyInteraction(d,{content:"注文を受け付けたよ → <#"+ch.id+"> でお待ちください。"});
}

async function handleJissekiPanel(d){
  if(!isAdmin(d)){ await replyInteraction(d,{content:"運営だけができるよ。"}); return; }
  await api("POST","/channels/"+d.channel_id+"/messages",{embeds:[{title:"🎉 実績報告フォーム 🎉",description:"購入した商品の実績を報告してください。\nボタンを押して、商品名・個数・感想・評価を入力してください。",color:0x8F8CC3}],components:[{type:1,components:[{type:2,style:1,label:"実績を報告する",custom_id:"jisseki-open"}]}]});
  await replyInteraction(d,{content:"実績報告パネルを投稿したよ。"});
}
async function handleJissekiOpen(d){
  const field=(id,label,style,max)=>({type:1,components:[{type:4,custom_id:id,label,style,required:true,max_length:max}]});
  await api("POST","/interactions/"+d.id+"/"+d.token+"/callback",{type:9,data:{custom_id:"jisseki-modal",title:"実績報告",components:[field("product","商品名",1,100),field("qty","個数 (1-500)",1,10),field("comment","感想",2,2000),field("rating","評価 (1-5)",1,10)]}});
}
async function handleJissekiModal(d){
  const v={}; for(const row of (d.data.components||[])) for(const c of (row.components||[])) v[c.custom_id]=String(c.value||"").trim();
  const qty=Math.floor(Number(v.qty)), rating=Math.floor(Number(v.rating));
  if(!v.product||!v.comment||v.comment.length>1000||!(qty>=1&&qty<=500)||!(rating>=1&&rating<=5)){ await replyInteraction(d,{content:"個数は1〜500、評価は1〜5、感想は1000文字以内で入れてね。"}); return; }
  const user=d.member&&d.member.user?d.member.user:d.user;
  if(!vending.config) vending.config={};
  if(!isPlainObject(vending.config.jissekiLast)) vending.config.jissekiLast={};
  const now=Date.now(), last=vending.config.jissekiLast[user.id]||{};
  const hash=require("crypto").createHash("sha256").update(v.product+"|"+qty+"|"+v.comment+"|"+rating).digest("hex");
  if(last.at && now-last.at<10*60*1000){await replyInteraction(d,{content:"実績報告は10分に1回までだよ。少し待ってね。"});return;}
  if(last.hash===hash && now-(last.at||0)<24*60*60*1000){await replyInteraction(d,{content:"同じ内容の実績はもう投稿済みだよ。"});return;}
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
  ],timestamp:new Date().toISOString()}]},d.guild_id);
  // 古い記録を掃除
  for(const [uid,x] of Object.entries(vending.config.jissekiLast)) if(now-(x.at||0)>7*24*3600*1000) delete vending.config.jissekiLast[uid];
  saveVending();
  await replyInteraction(d,{content:"実績報告ありがとうございました。"});
}
function rankingEntries(){
  const resetAt=(vending.config&&vending.config.rankingResetAt)||0;
  const excluded=new Set(((vending.config&&vending.config.rankingExcludedUsers)||[]).map(String));
  const entries=[];
  const eventOrderIds=new Set();
  const events=(vending.config&&vending.config.rankingEvents)||[];
  const eventsStartedAt=(vending.config&&vending.config.rankingEventsStartedAt)||(events.length?Math.min(...events.map(e=>e.at||Infinity)):0);
  for(const e of events){
    eventOrderIds.add(String(e.orderId));
    if(e.at>resetAt && !excluded.has(String(e.userId))) entries.push(e);
  }
  // 旧データ（イベント記録前）の入金済み注文
  for(const o of Object.values(vending.orders)){
    if(o.status!=="paid"&&!o.everPaid) continue;
    if(o.isTest||String(o.paypayLink||"").toLowerCase()==="daiki.chibi@icloud.com") continue;
    if(eventOrderIds.has(String(o.id))) continue;
    const at=o.paidAt||o.createdAt||0;
    if(eventsStartedAt && at>=eventsStartedAt) continue;
    if(at>resetAt && !excluded.has(String(o.userId))) entries.push({orderId:o.id,userId:o.userId,amount:o.paidAmount||o.price||0,at,productName:o.productName});
  }
  return entries.sort((a,b)=>(b.amount||0)-(a.amount||0)).filter((e,i,arr)=>arr.findIndex(x=>String(x.userId)===String(e.userId))===i);
}
let rankingLock=Promise.resolve();
const rankingAvatarCache=new Map(); // userId -> {url, expires}（ランキング更新ごとのGET削減）
async function rankingAvatar(userId){
  const hit=rankingAvatarCache.get(String(userId));
  if(hit && hit.expires>Date.now()) return hit.url;
  const u=await api("GET","/users/"+userId);
  const url=u.avatar?"https://cdn.discordapp.com/avatars/"+userId+"/"+u.avatar+".png?size=128":"https://cdn.discordapp.com/embed/avatars/"+(Number(BigInt(userId)>>22n)%6)+".png";
  if(rankingAvatarCache.size>=100) rankingAvatarCache.delete(rankingAvatarCache.keys().next().value);
  rankingAvatarCache.set(String(userId),{url,expires:Date.now()+60*60*1000});
  return url;
}
async function updateRanking(onlyGuildId){
  const run=rankingLock.then(()=>updateRankingInner(onlyGuildId),()=>updateRankingInner(onlyGuildId));
  rankingLock=run.then(()=>{},()=>{});
  return run;
}
async function updateRankingInner(onlyGuildId) {
  normalizeVending();
  const top=rankingEntries().slice(0,5);
  const embeds=await Promise.all(top.map(async (o,i)=>{
    let avatar=null;
    try{ avatar=await rankingAvatar(o.userId); }catch(e){}
    return {title:(i+1)+"位　"+o.amount+"円",description:"<@"+o.userId+">\n"+String(o.productName||"").slice(0,500),color:0x8F8CC3,thumbnail:avatar?{url:avatar}:undefined};
  }));
  if(!embeds.length) embeds.push({title:"購入金額ランキング",description:"まだ購入がありません。",color:0x8F8CC3});
  const body={content:"# 購入金額ランキング（1回の購入金額・上位5人）",embeds,allowed_mentions:{parse:[]},components:[{type:1,components:[{type:2,style:4,label:"ランキング初期化（運営のみ）",custom_id:"ranking-reset"},{type:2,style:2,label:"選んで削除（運営のみ）",custom_id:"ranking-del-open"},{type:2,style:1,label:"更新",custom_id:"ranking-update"}]}]};
  const targets=onlyGuildId?[String(onlyGuildId)]:syncGuildIds();
  let posted=0, assigned=false;
  await Promise.all(targets.map(async (gid)=>{
    const cfg=vending.guilds[gid]; if(!cfg||!cfg.rankingChannelId) return;
    if(cfg.rankingMessageId){
      try{await api("PATCH","/channels/"+cfg.rankingChannelId+"/messages/"+cfg.rankingMessageId,body);posted++;return;}
      catch(e){console.error("ランキングPATCH失敗",e.message); if(!/-> 404/.test(e.message)) return;}
    }
    try{const msg=await api("POST","/channels/"+cfg.rankingChannelId+"/messages",body);cfg.rankingMessageId=msg.id;assigned=true;posted++;}
    catch(e){console.error("ランキング投稿失敗",e.message);}
  }));
  if(assigned){ mirrorMainGuildConfig(); saveVending(); }
  console.log("ランキング更新OK",top.length,posted+"サーバー");
}
async function handleRankingReset(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  if (!vending.config) vending.config={};
  vending.config.rankingResetAt=Date.now(); vending.config.rankingExcludedUsers=[]; saveVending();
  await deferInteraction(d); await updateRanking(); await editDeferred(d,"ランキングを初期化したよ。");
}
async function handleRankingDelOpen(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  const top=rankingEntries().slice(0,25);
  if(!top.length){await replyInteraction(d,{content:"ランキングに何もないよ。"});return;}
  await replyInteraction(d,{content:"ランキングから消すものを選んでね。",components:[{type:1,components:[{type:3,custom_id:"ranking-del-select",min_values:1,max_values:top.length,options:top.map((o,i)=>({label:((i+1)+"位 "+o.amount+"円 注文"+o.orderId).slice(0,100),value:String(o.userId),description:String(o.productName||"").slice(0,100)}))}]}]});
}
async function handleRankingDelSelect(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  if (!vending.config) vending.config={};
  vending.config.rankingExcludedUsers=[...new Set([...(vending.config.rankingExcludedUsers||[]),...(d.data.values||[])])];
  saveVending(); await deferInteraction(d); await updateRanking(); await editDeferred(d,"ランキングから消したよ。");
}
const rankingUpdateCooldown=new Map();
let rankingUpdateLastAt=0;
async function handleRankingUpdate(d) {
  const uid=d.member&&d.member.user?d.member.user.id:"";
  if(Date.now()-rankingUpdateLastAt<30000||Date.now()-(rankingUpdateCooldown.get(uid)||0)<10000){await replyInteraction(d,{content:"少し待ってから更新してね。"});return;}
  rankingUpdateLastAt=Date.now();
  rankingUpdateCooldown.set(uid,Date.now());
  await deferInteraction(d); await updateRanking(); await editDeferred(d,"ランキングを更新したよ。");
}
async function handleKousin(d) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  if (!Object.values(vending.orders).some(o=>o.channelId===d.channel_id&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id))) { await replyInteraction(d,{content:"注文チケット内だけで使えるよ。"}); return; }
  await deferInteraction(d);
  const msgs = await api("GET", "/channels/" + d.channel_id + "/messages?limit=100");
  const target = [...msgs].reverse().find((m) => m.author && m.author.bot && (m.components||[]).length);
  if (!target) { await editDeferred(d, "ボタンのあるメッセージが見つからなかったよ。"); return; }
  const comps = JSON.parse(JSON.stringify(target.components || []));
  const order = Object.values(vending.orders).find(o=>o.channelId===d.channel_id&&String(o.guildId||MAIN_GUILD_ID)===String(d.guild_id));
  const wanted = [{type:2,style:1,label:"追加注文",custom_id:"vending-open"}];
  if (order && (order.status==="paid"||order.everPaid) && (order.paidPermanentIds||order.permanentIds||[]).length)
    wanted.push({type:2,style:1,label:"ロール付与を再試行（運営のみ）",custom_id:"vending-role-retry:"+order.id});
  let added = false;
  for (const btn of wanted) {
    if (comps.some((r)=>(r.components||[]).some((c)=>c.custom_id===btn.custom_id))) continue;
    const row = comps.find((r)=>(r.components||[]).length < 5);
    if (row) row.components.push(btn);
    else if (comps.length < 5) comps.push({type:1,components:[btn]});
    else continue;
    added = true;
  }
  if (added) await api("PATCH", "/channels/" + d.channel_id + "/messages/" + target.id, { components: comps });
  await editDeferred(d, added ? "ボタンを追加したよ。" : "もうボタンがあるよ。");
}
const guideRunning=new Set();
async function handleGuideFile(d, fileName) {
  if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); return; }
  const guideKey=d.channel_id+":"+fileName;
  if(guideRunning.has(guideKey)){ await replyInteraction(d,{content:"ガイド投稿中だよ。少し待ってね。"}); return; }
  guideRunning.add(guideKey);
  try{ await handleGuideFileInner(d,fileName); } finally { guideRunning.delete(guideKey); }
}
async function handleGuideFileInner(d, fileName) {
  const allowed = ["01_SideInstaller.html","02_LiveContainer.html","03_iLoader.html","04_VPN.html"];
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
  if(String(o.guildId||MAIN_GUILD_ID)!==String(d.guild_id)||String(o.channelId)!==String(d.channel_id)){await replyInteraction(d,{content:"この注文のチケット内で押してね。"});return;}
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
  if(String(o.guildId||MAIN_GUILD_ID)!==String(d.guild_id)||String(o.channelId)!==String(d.channel_id)){await replyInteraction(d,{content:"この注文のチケット内で押してね。"});return;}
  if(o.status!=="waiting"&&o.status!=="confirming"){await replyInteraction(d,{content:"この注文はもう処理済みだよ（"+o.status+"）。"});return;}
  const pendingNow=o.pendingAmount!=null?o.pendingAmount:Math.max(0,(o.price||0)-(o.paidAmount||0));
  if(confirmParts[2]!=null && Number(confirmParts[2])!==pendingNow){
    await replyInteraction(d,{content:"追加注文で金額が変わっているよ。今回確認する金額は"+pendingNow+"円だよ。最新の入金確認ボタン（追加注文の投稿にある方）を押してね。"});return;
  }
  await deferInteraction(d);
  const items=o.itemSnapshots&&o.itemSnapshots.length?o.itemSnapshots:(o.productIds||[o.productId]).map(id=>vending.products[id]).filter(Boolean);
  // 投稿文を決定的に組み立て、進捗を保存して途中失敗時は続きから再開する
  const messages=["✅ 入金を確認しました。ありがとうございます！\n\n## 商品のお渡し"];
  if(!items.length) messages.push("（商品文面が見つかりません。運営に連絡してください）");
  for(const it of items){
    const text="### "+it.name+"\n"+String(it.deliveryText||"").replace("ご購入ありがとうございます。運営が購入者チャンネルへ案内します。このチャンネルでお待ちください。","運営が入金を確認でき次第、商品をお渡しします。少しお待ちください。");
    for(let i=0;i<text.length;i+=1900) messages.push(text.slice(i,i+1900));
  }
  messages.push("# ❓ 質問・サポートについて\n\n> 何か分からないことがあれば、**なんでも聞いてください**。\n> **スクショ付き**だと、対応がスムーズです。\n\n-# 大体の不具合の対処方法は、説明書に書いてあります。まず説明書を確認してみてください。");
  const preShort=[];
  if(!o.isTest) for(const it of items.slice(o.stockCountedCount||0)){ const p=vending.products[it.id]; if(p&&p.stock>=0&&p.stock<(it.qty||1)) preShort.push(it.name); }
  if(preShort.length){ await editDeferred(d,"在庫が足りないため配送を止めたよ："+preShort.join("、")+"。在庫を確認してからもう一度押してね。"); return; }
  const prevStatus=o.status;
  o.status="confirming";
  if(!o.deliveryProgress) o.deliveryProgress={sent:0};
  if(!saveVending()){ o.status=prevStatus; await editDeferred(d,"保存に失敗したため入金確認を止めたよ。もう一度押してね。"); return; }
  try{
    for(let i=o.deliveryProgress.sent||0;i<messages.length;i++){
      await api("POST","/channels/"+o.channelId+"/messages",{content:messages[i],allowed_mentions:{parse:[]}});
      o.deliveryProgress.sent=i+1; saveVending();
    }
  }catch(e){
    saveVending();
    await editDeferred(d,"お渡し文の投稿が途中で失敗したよ（"+e.message+"）。もう一度入金確認を押すと続きから投稿するよ。");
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
  const confirmSaveOk=saveVending();
  if(!o.isTest&&pendingAmount>0){
    if(!vending.config)vending.config={};
    if(!Array.isArray(vending.config.rankingEvents))vending.config.rankingEvents=[];
    if(!vending.config.rankingEventsStartedAt) vending.config.rankingEventsStartedAt=Date.now();
    vending.config.rankingEvents.push({orderId:o.id,userId:o.userId,amount:pendingAmount,at:Date.now(),productName:o.productName});
    vending.config.rankingEvents=vending.config.rankingEvents.slice(-1000);
  }
  saveVending();
  const failures=await grantPermanentRoles(o,items);
  if(failures.length){
    await api("POST","/channels/"+o.channelId+"/messages",{content:"⚠️ 購入者ロールを付けられなかった："+roleFailureText(failures),allowed_mentions:{parse:[]},
      components:[{type:1,components:[{type:2,style:1,label:"ロール付与を再試行（運営のみ）",custom_id:"vending-role-retry:"+o.id}]}]}).catch(()=>{});
  }
  try{if(!o.isTest)await updateRanking();}catch(e){console.error("ランキング更新に失敗:",e.message);}
  await editDeferred(d,"入金確認して商品を渡したよ（注文"+o.id+"）。"+(confirmSaveOk?"":"\n⚠️ 保存に失敗したよ。再起動で戻る可能性があるから運営で確認してね。")+(failures.length?"\n⚠️ 購入者ロールを付けられなかった："+roleFailureText(failures)+"。チケットの再試行ボタンか手動で付けてね。":"")+(stockShortages.length?"\n⚠️ 在庫が足りなかった："+stockShortages.join("、"):""));
}
async function handleVendingCancel(d) {
  const orderId=String(d.data.custom_id||"").split(":")[1];
  const o=vending.orders[orderId];
  const userId=d.member&&d.member.user?d.member.user.id:null;
  if(!o){await replyInteraction(d,{content:"その注文は見つからなかったよ。"});return;}
  if(o.userId!==userId&&!isAdmin(d)){await replyInteraction(d,{content:"キャンセルできるのは注文者と運営だけだよ。"});return;}
  if(String(o.guildId||MAIN_GUILD_ID)!==String(d.guild_id)||String(o.channelId)!==String(d.channel_id)){await replyInteraction(d,{content:"この注文のチケット内で押してね。"});return;}
  if(o.status==="confirming"){await replyInteraction(d,{content:"入金確認の処理中だよ。キャンセルできないよ。"});return;}
  if(o.status!=="waiting"){await replyInteraction(d,{content:"この注文はもう処理済みだよ（"+o.status+"）。"});return;}
  const wasEverPaid=!!o.everPaid;
  const cancelBackup=JSON.parse(JSON.stringify(o));
  if(wasEverPaid) revertPendingOrder(o);
  else { o.status="cancelled"; o.pendingAmount=0; o.pendingSince=null; }
  if(!saveVending()){ vending.orders[o.id]=cancelBackup; await replyInteraction(d,{content:"保存に失敗したためキャンセルを止めたよ。もう一度押してね。"}); return; }
  if(!o.isTest) await postVendingLogAll({embeds:[{title:(wasEverPaid?"追加注文キャンセル":"注文キャンセル")+"（"+storeNameFor(o.guildId)+"）",color:0xED4245,fields:[{name:"注文番号",value:String(o.id),inline:true},{name:"購入者",value:"<@"+o.userId+">",inline:true}],timestamp:new Date().toISOString()}]},o.guildId);
  await api("POST","/channels/"+o.channelId+"/messages",{content:wasEverPaid?"追加注文はキャンセルされました。入金済みの注文はそのままです。":"この注文はキャンセルされました。",allowed_mentions:{parse:[]}}).catch(()=>{});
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
async function notifyTicketOwner(text) {
  const topic = process.env.MUSE_NOTIFY_TOPIC;
  if (!topic) return;
  try { await fetch("https://ntfy.sh/" + encodeURIComponent(topic), { method: "POST", body: text, signal: AbortSignal.timeout(5000) }); } catch (e) { console.error("チケット通知に失敗:", e.message); }
}
async function refreshTicketChannelParents(guildId) {
  try { const chs = await api("GET", "/guilds/" + guildId + "/channels"); for (const c of chs) ticketChannelParents.set(c.id, c.parent_id || null); } catch (e) {}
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
          intents: 1 | 512 | 32768, // Guilds + GuildMessages + MessageContent（purge-word用）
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
    } else if (op === 0 && t === "GUILD_CREATE") {
      // 起動後に招待された鯖（2号店など）でも再起動なしでコマンドを使えるようにする。
      // 起動時登録済みの鯖は集合に入っているので、READY直後の既存鯖分は触らない。
      if (d.id && isShopGuild(d.id) && !registeredGuildIds.has(String(d.id))) {
        try { await registerGuildCommands(d.id); console.log("コマンド登録OK（新規参加 " + d.id + "）"); }
        catch (e) { console.error("コマンド登録失敗 " + d.id + ": " + e.message); }
      }
    } else if (op === 0 && t === "CHANNEL_CREATE") {
      ticketChannelParents.set(d.id, d.parent_id || null);
      const tcfg = d.guild_id ? guildVendingConfig(d.guild_id) : null;
      if (tcfg && d.parent_id === tcfg.categoryId) await notifyTicketOwner("チケットが開かれたよ：<#" + d.id + ">（" + d.name + "）");
    } else if (op === 0 && t === "CHANNEL_UPDATE") {
      ticketChannelParents.set(d.id, d.parent_id || null);
      await syncJissekiChannelName(d);
    } else if (op === 0 && t === "CHANNEL_DELETE") {
      ticketChannelParents.delete(d.id);
    } else if (op === 0 && t === "MESSAGE_CREATE") {
      const mcfg = d.guild_id ? guildVendingConfig(d.guild_id) : null;
      if (d.author && !d.author.bot && d.author.id !== botUserId && !(mcfg && String(d.author.id) === String(mcfg.notifyUserId))) {
        if (!ticketChannelParents.has(d.channel_id) && d.guild_id) await refreshTicketChannelParents(d.guild_id);
        if (mcfg && ticketChannelParents.get(d.channel_id) === mcfg.categoryId) await notifyTicketOwner("チケットでメッセージだよ：<#" + d.channel_id + "> " + (d.author.username || "") + " さん");
      }
    } else if (op === 0 && t === "INTERACTION_CREATE") {
      if (!isShopGuild(d.guild_id) && !(d.type===2 && d.data && d.data.name==="ping")) {
        try { await replyInteraction(d,{content:"このbotは本店・2号店専用だよ。"}); } catch(e){}
      } else if (d.type === 3 && d.data && d.data.custom_id === "verify") {
        try { await handleVerifyButton(d); } catch (e) { console.error("認証に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("delch")) {
        try { await handleDeleteConfirm(d); } catch (e) { console.error("確認処理に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "delete-all-channels") {
        try { await handleDeleteAllChannels(d); } catch (e) { console.error("削除コマンドに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("delemoji")) {
        try { await handleDeleteEmojiConfirm(d); } catch (e) { console.error("絵文字削除確認に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "delete-all-emojis") {
        try { await handleDeleteAllEmojis(d); } catch (e) { console.error("delete-all-emojisに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "sort-ticket-channels") {
        try { await handleSortTicketChannels(d); } catch (e) { console.error("sort-ticket-channelsに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "sort-channels") {
        try { await handleSortChannels(d); } catch (e) { console.error("sort-channelsに失敗:", e.message); }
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
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-sort-channels") {
        try { await handleSortChannels(d); } catch (e) { console.error("sort-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-sort-ticket") {
        try { await handleSortTicketChannels(d); } catch (e) { console.error("sort-ticket-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-delete-channels") {
        try { await handleDeleteChannelsForm(d); } catch (e) { console.error("delete-channels-formに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "delete-channels-form") {
        try { await handleDeleteChannelsForm(d); } catch (e) { console.error("delete-channels-formに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id && d.data.custom_id.startsWith("delete-channels-catpage:")) {
        try { await handleDeleteChannelsForm(d, Number(d.data.custom_id.split(":")[1])); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id && d.data.custom_id.startsWith("delete-channels-page:")) {
        const parts = d.data.custom_id.split(":");
        try { await handleDeleteChannelsCat(d, parts[1], Number(parts[2])); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "delete-channels-cat") {
        try { await handleDeleteChannelsCat(d); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id && d.data.custom_id.startsWith("delete-channels-select")) {
        try { await handleDeleteChannelsSelect(d); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "delete-channels-confirm") {
        try { await handleDeleteChannelsConfirm(d); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id && d.data.custom_id.startsWith("delete-channels-more:")) {
        try { await handleDeleteChannelsCat(d, d.data.custom_id.split(":")[1], 0); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "delete-channels-cats") {
        try { await handleDeleteChannelsForm(d, 0); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "delete-channels-cancel") {
        const uid = d.member && d.member.user ? d.member.user.id : null;
        if (uid) deleteChannelsSelections.delete(uid);
        try { await replyInteraction(d, { content: "やめたよ。" }); } catch (e) {}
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
      } else if (d.type === 2 && d.data && d.data.name === "delete-channels") {
        try { await handleDeleteChannels(d); } catch (e) { console.error("delete-channelsに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-verify") {
        try { await handleSetupVerify(d); } catch (e) { console.error("setup-verifyに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "verify-panel") {
        try { await handleVerifyPanel(d); } catch (e) { console.error("verify-panelに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "setup-talk") {
        try { await handleSetupTalk(d); } catch (e) { console.error("setup-talkに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "add-product-channels") {
        try { await handleAddProductChannels(d); } catch (e) { console.error("add-product-channelsに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "post-product-messages") {
        try { await handlePostProductMessages(d); } catch (e) { console.error("post-product-messagesに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "create-product-channel") {
        try { await handleCreateProductChannel(d); } catch (e) { console.error("create-product-channelに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-announcement") {
        try { await handleAdminAnnouncement(d); } catch (e) { console.error("admin-announcementに失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "admin-announcement-modal") {
        try { await handleAdminAnnouncementModal(d); } catch (e) { console.error("admin-announcement-modalに失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("admin-support-status:")) {
        try { await handleAdminSupportStatus(d, String(d.data.custom_id).slice("admin-support-status:".length)); } catch (e) { console.error("admin-support-statusに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-post-product") {
        try { await handlePostProductMessages(d); } catch (e) { console.error("post-product-messagesに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "admin-panel-update") { try{await handleAdminPanelUpdate(d);}catch(e){console.error(e.message);} } else if (d.type === 3 && d.data && ["admin-strip-channel","admin-strip-version","admin-del-buyer-roles","admin-fix-buyer"].includes(d.data.custom_id)) { try{await replyInteraction(d,{content:"この旧ボタンは使えないよ。運営パネルを更新してね。"});}catch(e){} } else if (d.type === 3 && d.data && d.data.custom_id === "admin-create-product") {
        try { await handleCreateProductChannel(d); } catch (e) { console.error("create-product-channelに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "post-product-cat") {
        try { await handlePostProductCat(d); } catch (e) { console.error("post-product-catに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "post-product-input") {
        try { await handlePostProductInput(d); } catch (e) { console.error("post-product-inputに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "post-product-clear") {
        const uid=d.member&&d.member.user?d.member.user.id:null; if(uid)postProductSelections.delete(uid);
        try{await replyInteraction(d,{content:"選択を空にしたよ。"});}catch(e){}
      } else if (d.type === 3 && d.data && d.data.custom_id === "post-product-channels") {
        try { await handlePostProductChannels(d); } catch (e) { console.error("post-product-channelsに失敗:", e.message); }
      } else if (d.type === 5 && d.data && String(d.data.custom_id || "").startsWith("post-product-modal")) {
        try { await handlePostProductModal(d, d.data.custom_id.includes(":")?d.data.custom_id.slice("post-product-modal:".length):null); } catch (e) { console.error("post-product-modalに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "create-product-cat") {
        try { await handleCreateProductCat(d); } catch (e) { console.error("create-product-catに失敗:", e.message); }
      } else if (d.type === 5 && d.data && String(d.data.custom_id || "").startsWith("create-product-modal:")) {
        try { await handleCreateProductModal(d, d.data.custom_id.split(":")[1]); } catch (e) { console.error("create-product-modalに失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "product_create") {
        try { await handleProductCreateButton(d); } catch (e) { console.error("product_createに失敗:", e.message); }
      } else if (d.type === 5 && d.data && d.data.custom_id === "product_modal") {
        try { await handleProductModal(d); } catch (e) { console.error("product_modalに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "product-template") {
        try { await handleProductTemplate(d); } catch (e) { console.error("product-templateに失敗:", e.message); }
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
      } else if (d.type === 2 && d.data && String(d.data.name || "").startsWith("vending-")) {
        const handlers = {
          "vending-setup": handleVendingSetup,
          "vending-panel": handleVendingPanel, "vending-permanent-excluded": handleVendingPermanentExcluded, "vending-import": handleVendingImport, "vending-clear-products": handleVendingClearProducts,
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
        try { await withVendingLock(()=>handleVendingClearConfirm(d)); } catch (e) { console.error("全商品削除に失敗:", e.message); }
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
      } else if (d.type === 3 && d.data && d.data.custom_id === "vending-select") {
        try { await handleVendingSelect(d); } catch (e) { console.error("商品選択に失敗:", e.message); }
      } else if (d.type === 5 && d.data && String(d.data.custom_id||"").startsWith("vending-pay-modal")) {
        try { await withVendingLock(() => handleVendingPayModal(d)); } catch (e) {
          console.error("支払いフォームに失敗:", e.message);
          try { await replyInteraction(d, { content: "注文チャンネルを作れなかったよ。運営にこの文を見せてね： " + e.message }); } catch (_) {}
        }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-import-")) {
        try { await withVendingLock(()=>handleVendingImportConfirm(d)); } catch (e) { console.error("import確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id||"").startsWith("vending-role-retry:")) {
        try { await withVendingLock(()=>handleRoleRetry(d)); } catch (e) { console.error("ロール再試行に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ranking-reset") {
        try { await handleRankingReset(d); } catch (e) { console.error("ランキング初期化に失敗:", e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ranking-del-open") {
        try { await handleRankingDelOpen(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ranking-del-select") {
        try { await handleRankingDelSelect(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "ranking-update") {
        try { await handleRankingUpdate(d); } catch (e) { console.error(e.message); }
      } else if (d.type === 3 && d.data && d.data.custom_id === "paypay-link-post") {
        try { if (!isAdmin(d)) { await replyInteraction(d, { content: "運営だけができるよ。" }); } else { await deferInteraction(d); const pcfg2=guildVendingConfig(d.guild_id)||{}; await api("POST", "/channels/" + d.channel_id + "/messages", { content: (pcfg2.paymentText && /https?:\/\//.test(pcfg2.paymentText)) ? pcfg2.paymentText : "https://qr.paypay.ne.jp/p2p01_9JZaO7hbR3Iua5nr", allowed_mentions:{parse:[]} }); await editDeferred(d, "PayPayリンクを投稿したよ。"); } } catch (e) { console.error("PayPayリンク投稿に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("guide-file:")) {
        try { await handleGuideFile(d, d.data.custom_id.slice("guide-file:".length)); } catch (e) { console.error("ガイド投稿に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("vending-confirm:")) {
        try { await withVendingLock(() => handleVendingConfirm(d)); } catch (e) { console.error("入金確認に失敗:", e.message); }
      } else if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("vending-cancel:")) {
        try { await withVendingLock(() => handleVendingCancel(d)); } catch (e) { console.error("注文キャンセルに失敗:", e.message); }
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
            if (orphan) { if(orphan.everPaid) revertPendingOrder(orphan); else {orphan.status="cancelled";orphan.pendingAmount=0;} saveVending(); }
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
            if (orphan) { if(orphan.everPaid) revertPendingOrder(orphan); else {orphan.status="cancelled";orphan.pendingAmount=0;} saveVending(); }
            await replyInteraction(d, { content: "消すね。" });
            await api("DELETE", "/channels/" + d.channel_id);
          }
        } catch (e) { console.error("チケット削除に失敗:", e.message); }
      } else if (d.type === 3 && d.data && ["yay-ui-login", "yay-ui-start", "yay-ui-stop", "yay-ui-status", "yay-ui-login2", "yay-ui-start2", "yay-ui-stop2", "yay-ui-status2"].includes(d.data.custom_id)) {
        try { await handleYayButton(d); } catch (e) { console.error("yayボタンに失敗:", e.message); }
      } else if (d.type === 5 && d.data && (d.data.custom_id === "yay-start-modal" || d.data.custom_id === "yay-start2-modal")) {
        try { await handleYayStartModal(d, d.data.custom_id === "yay-start2-modal" ? "start2" : "start"); } catch (e) { console.error("yayモーダルに失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "yay") {
        try { await handleYay(d); } catch (e) { console.error("yayに失敗:", e.message); }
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
  try { loadVending(); }
  catch(e){ console.error("起動停止:",e.message); process.exit(1); }
  loadGiveaways();
  try { startPublicProductsServer(); } catch (e) { console.error("公開API起動失敗（botは続行）:", e.message); }
  try { await registerCommands(); }
  catch (e) { console.error("コマンド登録に失敗（botは起動を続けるよ）:", e.message); }
  withVendingLock(()=>expireWaitingOrders()).catch(()=>{});
  setInterval(()=>withVendingLock(()=>expireWaitingOrders()).catch(()=>{}),10*60*1000);
  setInterval(()=>{
    const now=Date.now();
    for(const m of [pendingDeletes,pendingNukes,pendingReplace,pendingRestores,pendingEmojiDeletes,pendingBuyerSetups,pendingStaffSetups,pendingCloneCategories,pendingPurges,pendingImports,stockReservations])
      for(const [k,v] of m) if(v&&v.expires&&v.expires<now) m.delete(k);
    for(const m of [deleteChannelsSelections,postProductSelections,vendingDeleteSelections,vendingPriceSelections,vendingSelections,vendingPermexCat,rankingAvatarCache])
      for(const [k,v] of m) if(v&&v.expires&&v.expires<now) m.delete(k);
    for(const [k,t] of boardCooldown) if(now-t>60*60*1000) boardCooldown.delete(k);
    for(const [k,t] of rankingUpdateCooldown) if(now-t>60*60*1000) rankingUpdateCooldown.delete(k);
  },10*60*1000);
  connect();
})();
