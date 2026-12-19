// lol-presence.js
// Discord に「League of Legends をプレイ中」と表示し続ける常駐スクリプト（Swipterm / Node.js 用）
// 切断時はセッション再開（Resume）で即復帰するので、表示が消えにくい
// 使い方: node lol-presence.js
// 初回だけトークンを聞いて token.txt に保存する（この端末内のみ・外部に送信しない）
// token-tracker.txt があればそちらを優先する（表示させる垢を変えたい時用。消すと token.txt の垢に戻る）
const fs = require("fs");
const readline = require("readline");

const APP_ID = "401518684763586560";
const TOKEN_FILE = __dirname + "/token.txt";
const TOKEN_TRACKER_FILE = __dirname + "/token-tracker.txt";
const STATUS = process.env.STATUS || "online";

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(function (resolve) {
    rl.question(question, function (ans) { rl.close(); resolve(ans.trim()); });
  });
}

async function getToken() {
  try {
    const t = fs.readFileSync(TOKEN_TRACKER_FILE, "utf8").trim();
    if (t) { console.log("token-tracker.txt の垢で表示します"); return t; }
  } catch (e) {}
  try {
    const t = fs.readFileSync(TOKEN_FILE, "utf8").trim();
    if (t) return t;
  } catch (e) {}
  const t = await ask("Discordトークンを入力: ");
  if (!t) { console.log("トークンが空です。終了します"); process.exit(1); }
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  console.log("token.txt に保存しました");
  return t;
}

let ws = null, hb = null;
let seq = null, sessionId = null, token = null;
let startedAt = Date.now(), retry = 0, stopped = false, sentResume = false;

function activity() {
  return { name: "League of Legends", type: 0, application_id: APP_ID, timestamps: { start: startedAt } };
}

function sendIdentify() {
  startedAt = Date.now();
  ws.send(JSON.stringify({
    op: 2,
    d: {
      token: token,
      properties: { $os: "Windows", $browser: "Chrome", $device: "" },
      presence: { since: null, activities: [activity()], status: STATUS, afk: false }
    }
  }));
}

function sendResume() {
  sentResume = true;
  ws.send(JSON.stringify({ op: 6, d: { token: token, session_id: sessionId, seq: seq } }));
}

function connect() {
  ws = new WebSocket("wss://gateway.discord.gg/?v=10&encoding=json");
  ws.onopen = function () { console.log(new Date().toLocaleTimeString(), "gateway connected"); };
  ws.onmessage = function (ev) {
    let m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.s) seq = m.s;
    if (m.op === 10) {
      const interval = m.d.heartbeat_interval;
      if (hb) clearInterval(hb);
      hb = setInterval(function () {
        try { ws.send(JSON.stringify({ op: 1, d: seq })); } catch (e) {}
      }, interval);
      if (sessionId && seq != null) sendResume(); else { sentResume = false; sendIdentify(); }
    } else if (m.t === "READY") {
      sessionId = m.d.session_id;
      // すぐ切れる場合は再接続間隔を伸ばすため、60秒持ってから回数を戻す。
      const readyWs = ws;
      setTimeout(function () { if (ws === readyWs && ws.readyState === 1) retry = 0; }, 60000).unref();
      try { ws.send(JSON.stringify({ op: 3, d: { since: null, activities: [activity()], status: STATUS, afk: false } })); } catch (e) {}
      console.log(new Date().toLocaleTimeString(), "READY — League of Legends をプレイ中と表示しています");
    } else if (m.t === "RESUMED") {
      const resumedWs = ws;
      setTimeout(function () { if (ws === resumedWs && ws.readyState === 1) retry = 0; }, 60000).unref();
      console.log(new Date().toLocaleTimeString(), "セッション再開 — 表示はそのままです");
    } else if (m.op === 7) {
      try { ws.close(); } catch (e) {}
    } else if (m.op === 9) {
      if (!m.d) { sessionId = null; seq = null; }
      try { ws.close(); } catch (e) {}
    }
  };
  ws.onclose = function (ev) {
    if (hb) { clearInterval(hb); hb = null; }
    if (stopped) { console.log("停止しました"); return; }
    console.log(new Date().toLocaleTimeString(), "切断コード", ev.code);
    // Resumeが失敗したら古いセッションを捨てて、次は最初からIdentifyし直す。
    if (sentResume || ev.code === 4006 || ev.code === 4007 || ev.code === 4009) {
      sessionId = null; seq = null; sentResume = false;
    } else if (ev.code === 4004) { console.log("認証失敗（4004）。トークンが違う可能性があります"); return; }
    retry++;
    const wait = Math.min(15000, 1000 * retry);
    console.log(new Date().toLocaleTimeString(), "切断。再接続します " + retry + " 回目（" + (wait / 1000) + "秒後）");
    setTimeout(connect, wait);
  };
  ws.onerror = function () { try { ws.close(); } catch (e) {} };
}

(async function () {
  token = await getToken();
  connect();
})();
