// official-bot.js — Discord公式Botアカウント用の最小スターター（依存パッケージなし）
// /ping に Pong! と返すだけ。SwiptermのNode 20で動く想定。
// トークンは同じフォルダの token-official.txt に入れる（チャットやスクショに貼らない）。
// 初回だけコマンド登録つきで起動: node --experimental-websocket official-bot.js --register
// 2回目以降: node --experimental-websocket official-bot.js
// サーバー限定で即反映させたい時: node --experimental-websocket official-bot.js --register-guild=<サーバーID>
// 止め方: pkill -f official-bot.js
const fs = require("fs");
const path = require("path");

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
];

const pendingDeletes = new Map(); // key -> { guildId, channelIds, userId, expires }

if (process.argv.includes("--self-test")) {
  console.log(JSON.stringify(COMMANDS));
  process.exit(0);
}

const tokenPath = path.join(__dirname, "token-official.txt");
let token;
try {
  token = fs.readFileSync(tokenPath, "utf8").trim();
} catch (e) {
  console.error("token-official.txt が読めません。Botトークンを入れてね。");
  process.exit(1);
}
if (!token || /\s/.test(token)) {
  console.error("token-official.txt の中身がおかしいよ（空白なしのトークン1行だけにしてね）。");
  process.exit(1);
}

const API = "https://discord.com/api/v10";
async function api(method, route, body) {
  const res = await fetch(API + route, {
    method,
    headers: {
      Authorization: "Bot " + token,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
  if (!res.ok) {
    const msg = data && data.message ? data.message : text.slice(0, 200);
    throw new Error(method + " " + route + " -> " + res.status + " " + msg);
  }
  return data;
}

async function registerCommands() {
  const guildArg = process.argv.find((a) => a.startsWith("--register-guild="));
  const wantsRegister = process.argv.includes("--register") || guildArg;
  if (!wantsRegister) return;
  const app = await api("GET", "/oauth2/applications/@me");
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function replyInteraction(d, data) {
  await api("POST", "/interactions/" + d.id + "/" + d.token + "/callback", {
    type: 4,
    data: Object.assign({ flags: 64 }, data), // ephemeral
  });
}

async function handleDeleteAllChannels(d) {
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
  const targets = channels.filter((c) => !exclude.has(c.id));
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

let seq = null;
let heartbeatTimer = null;
let lastHeartbeatSent = 0;
let heartbeatPingMs = null;
let reconnectDelay = 1000;
let stopped = false;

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
          intents: 1, // Guilds のみ。スラッシュコマンドには特権インテント不要
          properties: { os: "linux", browser: "official-bot-starter", device: "official-bot-starter" },
        },
      }));
    } else if (op === 11) { // Heartbeat ACK
      if (lastHeartbeatSent) heartbeatPingMs = Date.now() - lastHeartbeatSent;
    } else if (op === 0 && t === "READY") {
      reconnectDelay = 1000;
      console.log("ログインOK: " + d.user.username + "（/ping で試してね）");
    } else if (op === 0 && t === "INTERACTION_CREATE") {
      if (d.type === 3 && d.data && String(d.data.custom_id || "").startsWith("delch")) {
        try { await handleDeleteConfirm(d); } catch (e) { console.error("確認処理に失敗:", e.message); }
      } else if (d.type === 2 && d.data && d.data.name === "delete-all-channels") {
        try { await handleDeleteAllChannels(d); } catch (e) { console.error("削除コマンドに失敗:", e.message); }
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
  try {
    await registerCommands();
  } catch (e) {
    console.error("コマンド登録に失敗:", e.message);
    process.exit(1);
  }
  connect();
})();
