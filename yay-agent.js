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
const LOCK_FILE = path.join(__dirname, ".yay-agent.lock");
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

// 停止で止める対象。agent自身（yay-agent.js）は含めない。
const YAY_STOP_PATTERNS = ["yay-login.js", "yay-join.js", "/home/iphone/yay-profile"];

// 停止の待ち方: まずSIGTERMで10秒待ち、残っていればSIGKILLでさらに10秒待つ。
// iPhone側はChromiumの終了が遅く、1秒で判定すると「止めきれなかった」になるため。
function stopPhase(elapsedMs) {
  if (elapsedMs < 10000) return "term";
  if (elapsedMs < 20000) return "kill";
  return "giveup";
}

function parseControlMessage(message) {
  if (!message || !message.author || message.author.id !== OFFICIAL_BOT_ID || message.author.bot !== true) return null;
  const m = /^YAY_CONTROL_V1 ([A-Za-z0-9_-]{8,64}) (login|start|stop|status|tracker-start|tracker-stop|tracker-status) (\S+)$/.exec(String(message.content || ""));
  if (!m) return null;
  const requestId = m[1];
  const action = m[2];
  const scope = process.env.CONTROL_SCOPE || "all";
  if (scope === "yay" && action.startsWith("tracker-")) return null;
  if (scope === "tracker" && !action.startsWith("tracker-")) return null;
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
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 login -" }) !== null, "valid login"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 stop -" }) !== null, "valid stop"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 status -" }) !== null, "valid status"],
    [parseControlMessage({ author: { id: "123", bot: true }, content: "YAY_CONTROL_V1 abcdef12 stop -" }) === null, "wrong author rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start https://example.com/" }) === null, "non-Yay URL rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start http://yay.space/room/test" }) === null, "http rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 stop https://yay.space/room/test" }) === null, "stop URL rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 login https://yay.space/room/test" }) === null, "login URL rejected"],
    [parseControlMessage({ author: { id: "123", bot: true }, content: "YAY_CONTROL_V1 abcdef12 login -" }) === null, "wrong author login rejected"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 start https://yay.space/room/test extra" }) === null, "extra token rejected"],
    [YAY_STOP_PATTERNS.length === 3 && YAY_STOP_PATTERNS.every((p) => !"yay-agent.js".includes(p)), "stop patterns exclude agent"],
    [stopPhase(0) === "term" && stopPhase(9999) === "term", "stop waits after SIGTERM"],
    [stopPhase(10000) === "kill" && stopPhase(19999) === "kill", "stop escalates to SIGKILL"],
    [stopPhase(20000) === "giveup", "stop gives up after 20s"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 tracker-start -" }) !== null, "valid tracker start"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 tracker-stop -" }) !== null, "valid tracker stop"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 tracker-status -" }) !== null, "valid tracker status"],
    [parseControlMessage({ author: bot, content: "YAY_CONTROL_V1 abcdef12 tracker-start https://example.com/" }) === null, "tracker arg rejected"],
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

const pendingMutations = new Map();
let activeMutation = null;
let mutationQueue = Promise.resolve();
let lastLoginResult = null;
let lastStartResult = null;

async function processPids(pattern) {
  const result = await run("pgrep", ["-f", pattern], 10000);
  if (result.code !== 0) return [];
  return result.output.split(/\s+/).filter((pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid);
}

async function yayPids() {
  return processPids("yay-join.js");
}

async function loginPids() {
  return processPids("yay-login.js");
}

async function trackerPids() {
  return processPids("lol-presence.js");
}

function recentResult(record, maxAgeMs) {
  return record && Date.now() - record.completedAt < maxAgeMs ? record : null;
}

async function executeLogin() {
  const recentSuccess = recentResult(lastLoginResult, 120000);
  if (recentSuccess && recentSuccess.ok) {
    return "Yayへログイン済みだよ。次に「2 起動」を押してルームへ入ってね。";
  }
  const recentFailure = recentResult(lastLoginResult, 30000);
  if (recentFailure && !recentFailure.ok) return recentFailure.text;

  if ((await loginPids()).length) return "Yayへログイン処理中だよ。終わるまで待ってね。";
  if ((await yayPids()).length) {
    return "Yay botが起動中だからログインしなかったよ。先に「停止」を押してからログインしてね。";
  }
  if ((await processPids("/home/iphone/yay-profile")).length) {
    return "Yay用Chromiumが残っているからログインしなかったよ。先に「停止」を押してね。";
  }

  const loginFile = "/home/iphone/yay-login.txt";
  try {
    fs.accessSync(loginFile, fs.constants.R_OK);
    fs.accessSync("/usr/bin/chromium", fs.constants.X_OK);
    fs.accessSync(path.join(__dirname, "node_modules", "puppeteer-core"), fs.constants.R_OK);
    fs.chmodSync(loginFile, 0o600);
  } catch (e) {
    const text = "Yayへのログインに失敗したよ。iPhone側のログイン設定を確認してね。";
    lastLoginResult = { ok: false, text, completedAt: Date.now() };
    return text;
  }

  // 停止直後に残ることがあるChromiumのロックだけを掃除する。
  for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    try { fs.rmSync(path.join("/home/iphone/yay-profile", name), { force: true }); } catch (e) { /* ignore */ }
  }

  // yay-login.jsの出力には画面情報が含まれる場合があるため、Discordへは出さない。
  const result = await run("xvfb-run", ["-a", "-s", "-screen 0 800x600x24", "node", "--max-old-space-size=64", path.join(__dirname, "yay-login.js")], 420000);
  if (!result.timedOut && result.code === 0) {
    const text = "Yayへログインできたよ。次に「2 起動」を押してルームへ入ってね。";
    lastLoginResult = { ok: true, text, completedAt: Date.now() };
    return text;
  }
  const text = "Yayへのログインに失敗したよ。" +
    (result.timedOut ? "（タイムアウト）" : result.code !== null ? "（終了コード" + result.code + "）" : "") +
    " iPhone側のログイン設定を確認してね。";
  lastLoginResult = { ok: false, text, completedAt: Date.now() };
  return text;
}

async function executeStart(control) {
  const key = control.url || "-";
  const pidsBefore = await yayPids();
  const recentSuccess = recentResult(lastStartResult, 120000);
  if (recentSuccess && recentSuccess.ok && recentSuccess.key === key && pidsBefore.length) {
    return "Yay botはすでに起動中だよ。";
  }
  const recentFailure = recentResult(lastStartResult, 30000);
  if (recentFailure && !recentFailure.ok && recentFailure.key === key) return recentFailure.text;
  if ((await loginPids()).length) {
    return "Yayへログイン処理中だよ。ログインが終わってから「2 起動」を押してね。";
  }

  const args = [path.join(__dirname, "start-yay.sh")];
  if (control.url) args.push(control.url);
  const result = await run("bash", args, 180000);
  const pids = await yayPids();
  if (!result.timedOut && result.code === 0 && pids.length) {
    const text = "Yay botを起動したよ" + (control.url ? "（指定ルーム）" : "（前回のルーム）") + "。";
    lastStartResult = { ok: true, key, text, completedAt: Date.now() };
    return text;
  }
  const text = "Yay botの起動に失敗したよ。" + (result.timedOut ? "（タイムアウト）" : "") +
    " 先に「1 ログイン」が完了しているか確認してね。";
  lastStartResult = { ok: false, key, text, completedAt: Date.now() };
  // 起動失敗時はセッション切れの可能性があるため、すぐ再ログインできるようにする。
  lastLoginResult = null;
  return text;
}

async function execute(control) {
  if (control.action === "tracker-status") {
    const pids = await trackerPids();
    return pids.length ? "LoLトラッカーは起動中だよ（PID " + pids.join(", ") + "）。" : "LoLトラッカーは停止中だよ。";
  }
  if (control.action === "tracker-start") {
    if ((await trackerPids()).length) return "LoLトラッカーはすでに起動中だよ。";
    const result = await run("bash", [path.join(__dirname, "start-tracker.sh")], 90000);
    const pids = await trackerPids();
    return !result.timedOut && result.code === 0 && pids.length
      ? "LoLトラッカーを起動したよ。"
      : "LoLトラッカーの起動に失敗したよ。iPhone側で確認してね。";
  }
  if (control.action === "tracker-stop") {
    await run("pkill", ["-TERM", "-f", "lol-presence.js"], 10000);
    for (let i = 0; i < 10 && (await trackerPids()).length; i++) await sleep(1000);
    if ((await trackerPids()).length) {
      await run("pkill", ["-KILL", "-f", "lol-presence.js"], 10000);
      for (let i = 0; i < 10 && (await trackerPids()).length; i++) await sleep(1000);
    }
    return (await trackerPids()).length
      ? "LoLトラッカーを止めきれなかったよ。iPhone側で確認してね。"
      : "LoLトラッカーを停止したよ。";
  }
  if (control.action === "login") return executeLogin();
  if (control.action === "start") return executeStart(control);

  if (control.action === "stop") {
    // Chromiumが残ると次のログインが「先に停止を押して」で止まるため、
    // bot本体・ログイン・Chromium（プロファイル）の全部が消えるまで確認する。
    const remaining = async () => {
      const lists = await Promise.all(YAY_STOP_PATTERNS.map((pattern) => processPids(pattern)));
      return lists.flat();
    };
    const killAll = async (signal) => {
      for (const pattern of YAY_STOP_PATTERNS) {
        await run("pkill", [signal, "-f", pattern], 10000);
      }
    };
    const startedAt = Date.now();
    await killAll("-TERM");
    let escalated = false;
    while (stopPhase(Date.now() - startedAt) !== "giveup") {
      if (!(await remaining()).length) break;
      if (!escalated && stopPhase(Date.now() - startedAt) === "kill") {
        escalated = true;
        await killAll("-KILL");
        continue;
      }
      await sleep(1000);
    }
    const left = await remaining();
    lastStartResult = null;
    return left.length
      ? "Yay botを止めきれなかったよ。iPhone側で確認してね。"
      : "Yay botを停止したよ。";
  }

  const pendingNotes = [];
  if (pendingMutations.has("login")) pendingNotes.push("ログイン処理中");
  if (pendingMutations.has("start")) pendingNotes.push("起動処理中");
  if (pendingMutations.has("stop")) pendingNotes.push("停止処理中");
  if ((await loginPids()).length) {
    return "Yayへログイン処理中だよ。完了したら「2 起動」を押してね。";
  }
  const pids = await yayPids();
  if (!pids.length) {
    return "Yay botは停止中だよ。" +
      (pendingNotes.length ? "（" + pendingNotes.join("・") + "）" : " まず「1 ログイン」を押してね。");
  }
  let roomNote = "";
  try {
    const room = normalizeYayRoomUrl(fs.readFileSync(path.join(__dirname, ".yay-room"), "utf8"));
    if (room) roomNote = " ルーム: " + room;
  } catch (e) { /* ignore */ }
  return sanitize(
    "Yay botは起動中だよ（PID " + pids.join(", ") + "）。" + roomNote +
      (pendingNotes.length ? "（" + pendingNotes.join("・") + "）" : ""),
    1000
  );
}

async function postResult(requestId, text) {
  await api("POST", "/channels/" + CONTROL_CHANNEL_ID + "/messages", {
    content: "YAY_RESULT_V1 " + requestId + " " + sanitize(text, 1700),
    allowed_mentions: { parse: [] },
  });
}

async function safePostResult(requestId, text) {
  try {
    await postResult(requestId, text);
  } catch (e) {
    log("Yay結果投稿失敗: " + sanitize(e.message, 300));
  }
}

async function runControlAndPost(control) {
  let result;
  try {
    result = await execute(control);
  } catch (e) {
    result = "Yay botの" + control.action + "に失敗したよ。iPhone側で確認してね。";
    log("Yay制御実行失敗: " + control.action + " " + sanitize(e.message, 300));
  }
  await safePostResult(control.requestId, result);
}

function handleControl(control) {
  if (control.action === "status" || control.action === "tracker-status") {
    void runControlAndPost(control);
    return;
  }
  if (pendingMutations.has(control.action)) {
    const label = control.action === "login" ? "ログイン" : control.action.endsWith("start") ? "起動" : "停止";
    const who = control.action.startsWith("tracker-") ? "LoLトラッカー" : "Yay bot";
    void safePostResult(control.requestId, who + "の" + label + "処理中だよ。二重には実行しないね。");
    return;
  }
  if (control.action === "login" && pendingMutations.has("start")) {
    void safePostResult(control.requestId, "Yay botの起動処理中だからログインしなかったよ。起動が終わるまで待ってね。");
    return;
  }

  // ログイン→起動の順に押された場合は、このキューで順番に実行する。
  pendingMutations.set(control.action, control);
  mutationQueue = mutationQueue.then(async () => {
    activeMutation = control;
    try {
      await runControlAndPost(control);
    } finally {
      pendingMutations.delete(control.action);
      activeMutation = null;
    }
  });
}

function acquireAgentLock() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx", mode: 0o600 });
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let ownerPid = NaN;
      try { ownerPid = Number(fs.readFileSync(LOCK_FILE, "utf8").trim()); } catch (readError) { /* stale lock */ }
      if (Number.isInteger(ownerPid) && ownerPid > 0 && ownerPid !== process.pid) {
        try {
          const cmdline = fs.readFileSync("/proc/" + ownerPid + "/cmdline", "utf8");
          if (cmdline.includes("yay-agent.js")) return false;
        } catch (procError) { /* owner is gone or PID was reused */ }
      }
      try { fs.rmSync(LOCK_FILE, { force: true }); } catch (removeError) { return false; }
    }
  }
  return false;
}

function releaseAgentLock() {
  try {
    if (Number(fs.readFileSync(LOCK_FILE, "utf8").trim()) === process.pid) {
      fs.rmSync(LOCK_FILE, { force: true });
    }
  } catch (e) { /* already released */ }
}

async function main() {
  if (!acquireAgentLock()) {
    log("Yay agentはすでに起動中だよ。二重には起動しないね。");
    return;
  }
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
        handleControl(control);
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

process.on("exit", releaseAgentLock);
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

main().catch((e) => {
  console.error("Yay agent起動失敗: " + sanitize(e.message, 500));
  process.exit(1);
});
