// yay-agent.js — Discordの非公開制御チャンネルを見て、iPhone側Yay botを制御する
// 公式bot本人が投稿した厳密形式の制御メッセージだけを受け付ける。
// 起動: bash ~/bot/start-yay-agent.sh（または yayagent）
// 停止: yayagent stop
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const CONTROL_CHANNEL_ID = "1583179472301985864";
const OFFICIAL_BOT_ID = "1581236853061980183";
const TOKEN_FILE = path.join(__dirname, "token-official.txt");
const STATE_FILE = path.join(__dirname, ".yay-agent-state.json");
const API = "https://discord.com/api/v10";
const POLL_MS = 3000;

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

function parseControlMessage(message) {
  if (!message || !message.author || message.author.id !== OFFICIAL_BOT_ID || message.author.bot !== true) return null;
  const m = /^YAY_CONTROL_V1 ([A-Za-z0-9_-]{8,64}) (start|stop|status) (\S+)$/.exec(String(message.content || ""));
  if (!m) return null;
  const requestId = m[1];
  const action = m[2];
  const arg = m[3];
  if (action === "start") {
    if (arg === "-") return { requestId, action, url: null };
    const url = normalizeYayRoomUrl(arg);
    return url ? { requestId, action, url } : null;
  }
  return arg === "-" ? { requestId, action, url: null } : null;
}

if (process.argv.includes("--self-test")) {
  const bot = { id: OFFICIAL_BOT_ID, bot: true };
  const cases = [
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start https://yay.space/room/test" }) !== null, "valid start"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start -" }) !== null, "start previous room"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 stop -" }) !== null, "valid stop"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 status -" }) !== null, "valid status"],
    [parseControlMessage({ author: { id: "123", bot: true }, content: "YAY_CONTROL_V1 abcdef12 stop -" }) === null, "wrong author rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start https://example.com/" }) === null, "non-Yay URL rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start http://yay.space/room/test" }) === null, "http rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 stop https://yay.space/room/test" }) === null, "stop URL rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start https://yay.space/room/test extra" }) === null, "extra token rejected"],
  ];
  const failed = cases.filter(([ok]) => !ok).map(([, name]) => name);
  if (failed.length) {
    console.error("yay-agent self-test failed: " + failed.join(", "));
    process.exit(1);
  }
  console.log("yay-agent self-test OK (" + cases.length + " cases)");
  process.exit(0);
}

let token = "";
try {
  token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
} catch (e) {
  console.error("token-official.txt が読めないよ。公式botのトークンファイルを確認してね。");
  process.exit(1);
}
if (!token || /\s/.test(token)) {
  console.error("token-official.txt の中身がおかしいよ（空白なしのトークン1行だけにしてね）。");
  process.exit(1);
}
try { fs.chmodSync(TOKEN_FILE, 0o600); } catch (e) {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(message) {
  console.log(new Date().toISOString() + " " + message);
}

function sanitize(text, maxLength) {
  let value = String(text || "")
    .split(token).join("[redacted]")
    .replace(/@everyone|@here/g, "@\u200beveryone")
    .replace(/<@[!&]?\d+>/g, "[mention]")
    .replace(/`/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (value.length > maxLength) value = value.slice(0, maxLength - 1) + "…";
  return value;
}

async function api(method, route, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(API + route, {
        method,
        headers: body === undefined
          ? { Authorization: "Bot " + token }
          : { Authorization: "Bot " + token, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      if (attempt < 2) { await sleep(1000 * (attempt + 1)); continue; }
      throw new Error("Discord API通信失敗: " + e.message);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { /* ignore */ }
    if (res.status === 429 && attempt < 3) {
      const wait = Math.min(15000, Math.max(500, Math.ceil(((data && data.retry_after) || 1) * 1000)));
      await sleep(wait);
      continue;
    }
    if (!res.ok) {
      const message = data && data.message ? data.message : text.slice(0, 200);
      throw new Error("Discord API " + res.status + ": " + message);
    }
    return data;
  }
  throw new Error("Discord API rate limited");
}

function loadState() {
  try {
    const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (state && /^\d+$/.test(String(state.lastMessageId || ""))) {
      return { lastMessageId: String(state.lastMessageId) };
    }
  } catch (e) { /* first run */ }
  return { lastMessageId: null };
}

function saveState(state) {
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE);
}

function run(command, args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: __dirname,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGTERM"); } catch (e) {}
      setTimeout(() => { try { child.kill("SIGKILL"); } catch (e) {} }, 5000).unref();
    }, timeoutMs);
    const collect = (chunk) => {
      output += chunk.toString("utf8");
      if (output.length > 20000) output = output.slice(-20000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, output, error: e.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output, error: null, timedOut });
    });
  });
}

async function yayPids() {
  const result = await run("pgrep", ["-f", "yay-join.js"], 10000);
  if (result.code !== 0) return [];
  return result.output.split(/\s+/).filter((pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid);
}

async function execute(control) {
  if (control.action === "start") {
    const args = [path.join(__dirname, "start-yay.sh")];
    if (control.url) args.push(control.url);
    const result = await run("bash", args, 180000);
    const pids = await yayPids();
    if (!result.timedOut && result.code === 0 && pids.length) {
      return "Yay botを起動したよ" + (control.url ? "（指定ルーム）" : "（前回のルーム）") + "。";
    }
    const detail = sanitize(result.error || result.output, 700);
    return "Yay botの起動に失敗したよ。" + (result.timedOut ? "（タイムアウト）" : "") + (detail ? " " + detail : "");
  }

  if (control.action === "stop") {
    await run("pkill", ["-f", "yay-join.js"], 10000);
    await run("pkill", ["-f", "/home/iphone/yay-profile"], 10000);
    await sleep(1000);
    const pids = await yayPids();
    return pids.length ? "Yay botを止めきれなかったよ。iPhone側で確認してね。" : "Yay botを停止したよ。";
  }

  const pids = await yayPids();
  if (!pids.length) return "Yay botは停止中だよ。";
  let roomNote = "";
  try {
    const room = normalizeYayRoomUrl(fs.readFileSync(path.join(__dirname, ".yay-room"), "utf8"));
    if (room) roomNote = " ルーム: " + room;
  } catch (e) { /* ignore */ }
  return sanitize("Yay botは起動中だよ（PID " + pids.join(", ") + "）。" + roomNote, 1000);
}

async function postResult(requestId, text) {
  await api("POST", "/channels/" + CONTROL_CHANNEL_ID + "/messages", {
    content: "YAY_RESULT_V1 " + requestId + " " + sanitize(text, 1700),
    allowed_mentions: { parse: [] },
  });
}

async function main() {
  const state = loadState();
  if (!state.lastMessageId) {
    // 初回は既存メッセージを実行せず、最新位置から待ち受ける。
    const latest = await api("GET", "/channels/" + CONTROL_CHANNEL_ID + "/messages?limit=1");
    state.lastMessageId = latest && latest[0] ? String(latest[0].id) : "0";
    saveState(state);
  }
  log("Yay agent待ち受け開始");

  let failures = 0;
  for (;;) {
    try {
      const route = "/channels/" + CONTROL_CHANNEL_ID + "/messages?limit=50" +
        (state.lastMessageId && state.lastMessageId !== "0" ? "&after=" + state.lastMessageId : "");
      const messages = await api("GET", route);
      failures = 0;
      const ordered = (messages || []).slice().sort((a, b) => {
        const ai = BigInt(a.id), bi = BigInt(b.id);
        return ai < bi ? -1 : ai > bi ? 1 : 0;
      });
      for (const message of ordered) {
        // 実行前に進める。agentが途中で落ちても同じ命令を再実行しない。
        state.lastMessageId = String(message.id);
        saveState(state);
        const control = parseControlMessage(message);
        if (!control) continue;
        log("Yay制御受信: " + control.action + " (" + control.requestId + ")");
        let result;
        try {
          result = await execute(control);
        } catch (e) {
          result = "Yay botの" + control.action + "に失敗したよ: " + e.message;
        }
        try {
          await postResult(control.requestId, result);
        } catch (e) {
          log("Yay結果投稿失敗: " + sanitize(e.message, 300));
        }
      }
    } catch (e) {
      failures++;
      log("Yay agentポーリング失敗: " + sanitize(e.message, 300));
      await sleep(Math.min(60000, POLL_MS * Math.pow(2, Math.min(failures, 4))));
      continue;
    }
    await sleep(POLL_MS);
  }
}

process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

main().catch((e) => {
  console.error("Yay agent起動失敗: " + sanitize(e.message, 500));
  process.exit(1);
});
