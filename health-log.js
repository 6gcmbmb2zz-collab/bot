// health-log.js — Railway実行ログの代わりに、直近エラーを伏せて記録する。
// 公開API /health.json と制御チャンネル health で読む。秘密情報は出さない。
const fs = require("fs");
const path = require("path");

function sanitizeHealthText(value) {
  let s = String(value == null ? "" : value);
  s = s.replace(/https?:\/\/\S+/gi, "[url]");
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]");
  s = s.replace(/\b\d{17,20}\b/g, "[id]");
  s = s.replace(/\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{20,}\b/g, "[token]");
  s = s.replace(/\b(?:token|password|secret|api[_-]?key|authorization)\b\s*[:=]\s*\S+/gi, "$1=[hidden]");
  s = s.replace(/\b[A-Fa-f0-9]{32,}\b/g, "[hex]");
  s = s.replace(/\s+/g, " ").trim();
  return s.slice(0, 200);
}

function createHealthLog(options) {
  const opts = options || {};
  const dataDir = opts.dataDir || process.env.DATA_DIR || __dirname;
  const file = path.join(dataDir, opts.fileName || "health.json");
  const startedAt = new Date().toISOString();
  let state = { restartCount: 0, errors: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (raw && typeof raw === "object") {
      state.restartCount = Number.isFinite(Number(raw.restartCount)) ? Number(raw.restartCount) : 0;
      state.errors = Array.isArray(raw.errors) ? raw.errors.slice(-20) : [];
    }
  } catch (e) {}
  if (!opts.selfTest) {
    state.restartCount += 1;
    save();
  }
  function save() {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = file + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, file);
    } catch (e) {}
  }
  function record(kind, args) {
    try {
      const text = (Array.isArray(args) ? args : [args]).map((a) => {
        if (a instanceof Error) return a.name + ": " + a.message;
        if (typeof a === "string") return a;
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      }).join(" ");
      state.errors.push({ at: new Date().toISOString(), kind: String(kind || "error"), message: sanitizeHealthText(text) });
      state.errors = state.errors.slice(-20);
      save();
    } catch (e) {}
  }
  function payload() {
    const now = Date.now();
    const recent = state.errors.filter((e) => now - Date.parse(e.at) < 24 * 3600 * 1000);
    return {
      ok: true,
      startedAt,
      uptimeSec: Math.floor(process.uptime()),
      restartCount: state.restartCount,
      errorCount24h: recent.length,
      lastErrorAt: state.errors.length ? state.errors[state.errors.length - 1].at : null,
      recentErrors: state.errors.slice(-10),
    };
  }
  function install() {
    const origError = console.error.bind(console);
    console.error = function (...args) { record("console.error", args); origError(...args); };
    process.on("unhandledRejection", (e) => record("unhandledRejection", [e]));
    process.on("uncaughtException", (e) => record("uncaughtException", [e]));
  }
  return { record, payload, install, sanitizeHealthText };
}

module.exports = { createHealthLog, sanitizeHealthText };
