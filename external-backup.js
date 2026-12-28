"use strict";

// external-backup.js — DATA_DIR の永続データを暗号化して、
// 非公開GitHubリポジトリへ定期バックアップする。
//
// - 平文アーカイブ: gzip圧縮したJSON { files: [{ path, contentBase64 }] }
// - 暗号化: AES-256-GCM。封筒JSON { version, bot, createdAt, algorithm, iv, tag, ciphertext }
// - 保存先: BACKUP_REPO の backups/official-bot/latest.json.enc（Contents APIでPUT）
// - トークン・鍵・データ内容はログに出さない。未設定・不正なら無効化して通常稼働を続ける。

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");

const BOT_NAME = "official-bot";
const BACKUP_PATH = "backups/official-bot/latest.json.enc";
const VERIFY_PATH = "backups/official-bot/verify.json";
const MAX_FILE_BYTES = 32 * 1024 * 1024; // これより大きいファイルは除外して警告する
const MAX_ENVELOPE_BYTES = 64 * 1024 * 1024; // GitHub Contents API の上限に収めるための安全側の上限
const MAX_TIMER_MS = 2147483647;

// DATA_DIR がアプリ本体と同じ場所（ローカル実行で DATA_DIR 未設定）のときは、
// コードやトークンファイルを巻き込まないよう、既知のデータファイルだけを対象にする。
const APP_DIR_ALLOWLIST = [
  /^vending\.json$/,
  /^vending\.json\.bak$/,
  /^board\.json$/,
  /^giveaways\.json$/,
  /^guilds\.json$/,
  /^backup-[^/]+\.json$/,
];

function parseEncryptionKey(raw) {
  const value = String(raw || "").trim();
  if (!value) return null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, "hex");
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const key = Buffer.from(padded, "base64");
    return key.length === 32 ? key : null;
  } catch (e) {
    return null;
  }
}

function parsePositiveNumber(raw, fallback, allowZero) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return { value: fallback, invalid: false };
  const n = Number(raw);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0)) return { value: fallback, invalid: true };
  return { value: n, invalid: false };
}

function parseBackupConfig(env) {
  const source = env || {};
  const token = String(source.BACKUP_GITHUB_TOKEN || "").trim();
  const repo = String(source.BACKUP_REPO || "").trim().replace(/\/+$/, "");
  const keyRaw = String(source.BACKUP_ENCRYPTION_KEY || "").trim();
  const key = parseEncryptionKey(keyRaw);

  const missing = [];
  const invalid = [];
  if (!token) missing.push("BACKUP_GITHUB_TOKEN");
  else if (/\s/.test(token)) invalid.push("BACKUP_GITHUB_TOKEN");
  if (!repo) missing.push("BACKUP_REPO");
  else if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/.test(repo) || repo.endsWith(".git") || [".", ".."].includes(repo.split("/")[1])) invalid.push("BACKUP_REPO");
  if (!keyRaw) missing.push("BACKUP_ENCRYPTION_KEY");
  else if (!key) invalid.push("BACKUP_ENCRYPTION_KEY");

  const interval = parsePositiveNumber(source.BACKUP_INTERVAL_HOURS, 24, false);
  const initialDelay = parsePositiveNumber(source.BACKUP_INITIAL_DELAY_MINUTES, 5, true);
  const warnings = [];
  if (interval.invalid) warnings.push("BACKUP_INTERVAL_HOURSが不正なため既定値24時間を使います");
  if (initialDelay.invalid) warnings.push("BACKUP_INITIAL_DELAY_MINUTESが不正なため既定値5分を使います");
  const intervalMs = Math.max(60 * 1000, Math.round(interval.value * 60 * 60 * 1000));
  if (intervalMs !== Math.round(interval.value * 60 * 60 * 1000)) warnings.push("BACKUP_INTERVAL_HOURSが短すぎるため最小1分間隔にします");

  return {
    enabled: missing.length === 0 && invalid.length === 0,
    missing,
    invalid,
    warnings,
    token,
    repo,
    key,
    keyRaw,
    intervalMs,
    initialDelayMs: Math.round(initialDelay.value * 60 * 1000),
  };
}

function isExcludedName(name) {
  const lower = name.toLowerCase();
  if (lower === ".ds_store") return true;
  if (lower.startsWith(".env")) return true;
  if (lower.startsWith("token")) return true;
  if (lower.endsWith(".p12") || lower.endsWith(".mobileprovision")) return true;
  if (lower.endsWith(".tmp") || lower.includes(".tmp-")) return true;
  if (lower.endsWith(".lock") || lower.endsWith(".pid") || lower.endsWith(".log")) return true;
  if (lower.endsWith(".enc")) return true;
  // 世代コピー・退避コピーは最新状態の復旧には不要で容量を圧迫するため除く。
  // vending.json.bak（直前世代）だけは、最新が壊れた場合の保険として含める。
  if (lower.endsWith(".bak") && lower !== "vending.json.bak") return true;
  if (lower.endsWith(".bak2") || lower.endsWith(".bak3")) return true;
  if (lower.includes(".corrupt-")) return true;
  if (lower.includes(".before-import-") || lower.includes(".before-clear-products-")) return true;
  return false;
}

async function collectBackupFiles(dataDir, appDir) {
  const root = path.resolve(dataDir);
  const appRoot = appDir ? path.resolve(appDir) : null;
  const allowlistOnly = appRoot !== null && root === appRoot;
  const files = [];
  const skipped = [];

  async function addFile(fullPath, relPath) {
    const stat = await fs.promises.stat(fullPath);
    if (!stat.isFile()) return;
    if (stat.size > MAX_FILE_BYTES) {
      skipped.push({ path: relPath, size: stat.size, reason: "大きすぎるため除外" });
      return;
    }
    let content;
    try {
      content = await fs.promises.readFile(fullPath);
    } catch (e) {
      if (e && e.code === "ENOENT") {
        skipped.push({ path: relPath, size: stat.size, reason: "読み取り前に消えたため除外" });
        return;
      }
      throw new Error("バックアップ対象ファイルを読めません: " + relPath);
    }
    if (content.length > MAX_FILE_BYTES) {
      skipped.push({ path: relPath, size: content.length, reason: "大きすぎるため除外" });
      return;
    }
    files.push({ path: relPath, contentBase64: content.toString("base64") });
  }

  async function walk(dir, relBase) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (e && e.code === "ENOENT" && relBase === "") return;
      throw new Error("DATA_DIRを読めません");
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue; // リンク先へ逃げない
      const relPath = relBase ? relBase + "/" + entry.name : entry.name;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (allowlistOnly) continue;
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        await walk(fullPath, relPath);
      } else if (entry.isFile()) {
        if (allowlistOnly && !APP_DIR_ALLOWLIST.some((re) => re.test(entry.name))) continue;
        if (isExcludedName(entry.name)) continue;
        await addFile(fullPath, relPath);
      }
    }
  }

  await walk(root, "");
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, skipped };
}

function createBackupEnvelope(files, key, createdAt) {
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify({ files }), "utf8"), { level: 9 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    bot: BOT_NAME,
    createdAt: createdAt || new Date().toISOString(),
    algorithm: "AES-256-GCM",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function decryptBackupEnvelope(envelope, key) {
  if (!envelope || typeof envelope !== "object") throw new Error("バックアップ封筒が不正です");
  if (envelope.version !== 1) throw new Error("バックアップのversionが不正です");
  if (envelope.algorithm !== "AES-256-GCM") throw new Error("バックアップのalgorithmが不正です");
  const iv = Buffer.from(String(envelope.iv || ""), "base64");
  const tag = Buffer.from(String(envelope.tag || ""), "base64");
  const ciphertext = Buffer.from(String(envelope.ciphertext || ""), "base64");
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error("バックアップ封筒が不正です");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  const archive = JSON.parse(zlib.gunzipSync(plain, { maxOutputLength: 256 * 1024 * 1024 }).toString("utf8"));
  if (!archive || !Array.isArray(archive.files)) throw new Error("バックアップアーカイブが不正です");
  return archive.files;
}

// 復号結果の要約（ファイル数と合計バイト数だけ。中身・パスは含めない）
function summarizeFiles(files) {
  let totalBytes = 0;
  for (const f of files) {
    if (!f || typeof f.path !== "string" || typeof f.contentBase64 !== "string") {
      throw new Error("バックアップアーカイブが不正です");
    }
    totalBytes += Buffer.from(f.contentBase64, "base64").length;
  }
  return { fileCount: files.length, totalBytes };
}

// 封筒をメモリ上で復号して要約だけ返す検証（本番データは触らない）
function verifyBackupEnvelope(envelope, key) {
  if (envelope && envelope.bot && envelope.bot !== BOT_NAME) throw new Error("別のBOTのバックアップです");
  const files = decryptBackupEnvelope(envelope, key);
  return { ok: true, bot: BOT_NAME, backupCreatedAt: envelope.createdAt || null, ...summarizeFiles(files) };
}

function githubHeaders(token) {
  return {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "official-bot-external-backup",
  };
}

async function uploadBackupEnvelope(envelope, config, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const url = "https://api.github.com/repos/" + config.repo + "/contents/" + BACKUP_PATH;
  const content = Buffer.from(JSON.stringify(envelope), "utf8");
  if (content.length > MAX_ENVELOPE_BYTES) {
    throw new Error("バックアップが大きすぎるため送信しません（" + content.length + " bytes）");
  }
  const body = {
    message: "backup " + BOT_NAME + " " + envelope.createdAt,
    content: content.toString("base64"),
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const getRes = await doFetch(url, {
      method: "GET",
      headers: githubHeaders(config.token),
      signal: AbortSignal.timeout(30000),
    });
    if (getRes.status === 200) {
      const data = await getRes.json().catch(() => null);
      if (!data || typeof data.sha !== "string" || !data.sha) {
        throw new Error("GitHubから既存バックアップのshaを取得できませんでした");
      }
      body.sha = data.sha;
    } else if (getRes.status === 404) {
      delete body.sha; // 新規作成
    } else {
      throw new Error("GitHub Contents API GET が失敗しました（HTTP " + getRes.status + "）");
    }

    const putRes = await doFetch(url, {
      method: "PUT",
      headers: Object.assign({ "Content-Type": "application/json" }, githubHeaders(config.token)),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    if (putRes.status === 200 || putRes.status === 201) return;
    // sha競合（他プロセスが先に更新した等）は、shaを取り直して1回だけ再試行する
    if ((putRes.status === 409 || putRes.status === 422) && attempt === 0) continue;
    throw new Error("GitHub Contents API PUT が失敗しました（HTTP " + putRes.status + "）");
  }
}

async function writeVerifyResult(config, result, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const url = "https://api.github.com/repos/" + config.repo + "/contents/" + VERIFY_PATH;
  const body = {
    message: "verify " + BOT_NAME + " " + result.checkedAt,
    content: Buffer.from(JSON.stringify(result), "utf8").toString("base64"),
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const getRes = await doFetch(url, { method: "GET", headers: githubHeaders(config.token), signal: AbortSignal.timeout(30000) });
    if (getRes.status === 200) {
      const data = await getRes.json().catch(() => null);
      if (!data || typeof data.sha !== "string" || !data.sha) throw new Error("検証結果の既存shaを取得できませんでした");
      body.sha = data.sha;
    } else if (getRes.status === 404) {
      delete body.sha;
    } else {
      throw new Error("検証結果の確認に失敗しました（HTTP " + getRes.status + "）");
    }
    const putRes = await doFetch(url, {
      method: "PUT",
      headers: Object.assign({ "Content-Type": "application/json" }, githubHeaders(config.token)),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (putRes.status === 200 || putRes.status === 201) return;
    if ((putRes.status === 409 || putRes.status === 422) && attempt === 0) continue;
    throw new Error("検証結果の保存に失敗しました（HTTP " + putRes.status + "）");
  }
}

// 自分の latest.json.enc を取得して復号検証し、要約だけを verify.json へ書く
async function verifyBackupOnce(config, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const checkedAt = new Date().toISOString();
  let result;
  try {
    const url = "https://api.github.com/repos/" + config.repo + "/contents/" + BACKUP_PATH;
    // 1MB超でも読めるよう raw 形式で取得する（通常形式は content が空になる）
    const res = await doFetch(url, {
      method: "GET",
      headers: Object.assign({}, githubHeaders(config.token), { Accept: "application/vnd.github.raw+json" }),
      signal: AbortSignal.timeout(30000),
    });
    if (res.status !== 200) throw new Error("バックアップ取得に失敗しました（HTTP " + res.status + "）");
    const raw = Buffer.from(await res.text(), "utf8");
    const envelope = JSON.parse(raw.toString("utf8"));
    result = Object.assign(verifyBackupEnvelope(envelope, config.key), { envelopeBytes: raw.length, checkedAt });
  } catch (e) {
    result = { ok: false, bot: BOT_NAME, checkedAt, error: sanitizeError(e, config) };
  }
  await writeVerifyResult(config, result, fetchImpl);
  return result;
}

function sanitizeError(error, config) {
  let message = error && error.message ? String(error.message) : String(error);
  for (const secret of [config && config.token, config && config.keyRaw]) {
    if (secret) message = message.split(secret).join("***");
  }
  return message.replace(/Bearer\s+\S+/g, "Bearer ***").slice(0, 300);
}

async function runBackupOnce(options) {
  const opts = options || {};
  const config = opts.config;
  const logger = opts.logger || console;
  const { files, skipped } = await collectBackupFiles(opts.dataDir, opts.appDir);
  for (const item of skipped) {
    logger.error("外部バックアップ: " + item.path + " を" + item.reason + "（" + item.size + " bytes）");
  }
  // 空・中核データ欠落の状態で正常な前回バックアップを上書きしない
  if (!files.some((f) => f.path === "vending.json")) {
    throw new Error("vending.jsonが見つからないため、バックアップを送信しません");
  }
  const envelope = createBackupEnvelope(files, config.key, opts.createdAt);
  await uploadBackupEnvelope(envelope, config, opts.fetchImpl);
  return { fileCount: files.length, skippedCount: skipped.length, createdAt: envelope.createdAt };
}

let startedHandle = null;

function startExternalBackup(options) {
  if (startedHandle) return startedHandle;
  const opts = options || {};
  const logger = opts.logger || console;
  const config = parseBackupConfig(opts.env || process.env);

  if (!config.enabled) {
    const reasons = [];
    if (config.missing.length) reasons.push("未設定: " + config.missing.join(", "));
    if (config.invalid.length) reasons.push("形式不正: " + config.invalid.join(", "));
    logger.log("バックアップ無効（" + reasons.join(" / ") + "）");
    startedHandle = { enabled: false, stop() {} };
    return startedHandle;
  }
  for (const warning of config.warnings) logger.error("外部バックアップ: " + warning);

  let stopped = false;
  let running = false;
  let timer = null;

  function schedule(delayMs, fn) {
    if (stopped) return;
    if (delayMs > MAX_TIMER_MS) {
      timer = setTimeout(() => schedule(delayMs - MAX_TIMER_MS, fn), MAX_TIMER_MS);
    } else {
      timer = setTimeout(fn, Math.max(0, delayMs));
    }
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  async function run() {
    if (stopped || running) return;
    running = true;
    try {
      const result = await runBackupOnce({
        dataDir: opts.dataDir,
        appDir: opts.appDir,
        config,
        fetchImpl: opts.fetchImpl,
        logger,
      });
      logger.log("外部バックアップ完了: " + result.fileCount + "ファイル");
      // 送信したばかりのバックアップも復号検証し、verify.jsonを最新に保つ
      try {
        const vr = await verifyBackupOnce(config, opts.fetchImpl);
        logger.log(vr.ok
          ? "外部バックアップ検証OK: " + vr.fileCount + "ファイル 合計" + vr.totalBytes + "バイト"
          : "外部バックアップ検証NG: " + vr.error);
      } catch (e) {
        logger.error("外部バックアップ検証結果の保存に失敗: " + sanitizeError(e, config));
      }
    } catch (e) {
      logger.error("外部バックアップ失敗（次回再試行）: " + sanitizeError(e, config));
    } finally {
      running = false;
      schedule(config.intervalMs, run);
    }
  }

  logger.log(
    "外部バックアップ有効: 初回は約" + Math.round(config.initialDelayMs / 60000) +
    "分後、以後約" + Math.round(config.intervalMs / 3600000) + "時間ごと"
  );
  // 起動直後に既存バックアップの復号検証を1回行い、要約だけを verify.json へ残す
  const verifyTimer = setTimeout(async () => {
    if (stopped) return;
    try {
      const r = await verifyBackupOnce(config, opts.fetchImpl);
      logger.log(r.ok
        ? "外部バックアップ検証OK: " + r.fileCount + "ファイル 合計" + r.totalBytes + "バイト"
        : "外部バックアップ検証NG: " + r.error);
    } catch (e) {
      logger.error("外部バックアップ検証結果の保存に失敗: " + sanitizeError(e, config));
    }
  }, 20000);
  if (verifyTimer && typeof verifyTimer.unref === "function") verifyTimer.unref();
  schedule(config.initialDelayMs, run);

  startedHandle = {
    enabled: true,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
  return startedHandle;
}

module.exports = {
  BOT_NAME,
  BACKUP_PATH,
  VERIFY_PATH,
  summarizeFiles,
  verifyBackupEnvelope,
  verifyBackupOnce,
  parseEncryptionKey,
  parseBackupConfig,
  collectBackupFiles,
  createBackupEnvelope,
  decryptBackupEnvelope,
  uploadBackupEnvelope,
  runBackupOnce,
  startExternalBackup,
};
