// valorant-presence.js
// Discord に「VALORANT をプレイ中」と表示し続ける常駐スクリプト（Swipterm / Node.js 用）
// 使い方: node valorant-presence.js
// 初回だけトークンを聞いて token.txt に保存する（この端末内のみ・外部に送信しない）
const fs = require("fs");
const readline = require("readline");

const APP_ID = "700136079562375258";
const TOKEN_FILE = __dirname + "/token.txt";
const STATUS = process.env.STATUS || "online";

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(function (resolve) {
    rl.question(question, function (ans) { rl.close(); resolve(ans.trim()); });
  });
}

async function getToken() {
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

let ws = null, hb = null, seq = null, startedAt = Date.now(), retry = 0, stopped = false;

function activity() {
  return { name: "VALORANT", type: 0, application_id: APP_ID, timestamps: { start: startedAt } };
}

function connect(token) {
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
      startedAt = Date.now();
      ws.send(JSON.stringify({
        op: 2,
        d: {
          token: token,
          properties: { $os: "Windows", $browser: "Chrome", $device: "" },
          presence: { since: null, activities: [activity()], status: STATUS, afk: false }
        }
      }));
    } else if (m.t === "READY") {
      retry = 0;
      console.log(new Date().toLocaleTimeString(), "READY — VALORANT をプレイ中と表示しています");
    } else if (m.op === 7) {
      try { ws.close(); } catch (e) {}
    } else if (m.op === 9) {
      console.log("セッション無効。トークンを確認してください");
      stopped = true;
      try { ws.close(); } catch (e) {}
    }
  };
  ws.onclose = function (ev) {
    if (hb) { clearInterval(hb); hb = null; }
    if (stopped) { console.log("停止しました"); return; }
    if (ev.code === 4004) { console.log("認証失敗（4004）。トークンが違う可能性があります"); return; }
    retry++;
    const wait = Math.min(30000, 3000 * retry);
    console.log(new Date().toLocaleTimeString(), "切断。再接続します " + retry + " 回目（" + (wait / 1000) + "秒後）");
    setTimeout(function () { connect(token); }, wait);
  };
  ws.onerror = function () { try { ws.close(); } catch (e) {} };
}

(async function () {
  const token = await getToken();
  connect(token);
})();
