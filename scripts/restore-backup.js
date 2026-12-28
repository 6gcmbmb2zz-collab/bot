"use strict";

// restore-backup.js — 外部バックアップ（latest.json.enc）を復号して展開する。
// 使い方: node scripts/restore-backup.js <latest.json.enc> <展開先>
// 鍵は環境変数 BACKUP_ENCRYPTION_KEY から読む（引数やファイルには書かない）。
// このスクリプト単体で動くよう、復号処理は external-backup.js と同じ形式をここにも持つ。

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");

const MAX_ENVELOPE_BYTES = 128 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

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

function decryptEnvelope(envelope, key) {
  if (!envelope || typeof envelope !== "object") throw new Error("バックアップ封筒が不正です");
  if (envelope.version !== 1) throw new Error("バックアップのversionが不正です");
  if (envelope.bot !== "official-bot") throw new Error("official-bot用のバックアップではありません");
  if (envelope.algorithm !== "AES-256-GCM") throw new Error("バックアップのalgorithmが不正です");
  for (const field of ["iv", "tag", "ciphertext"]) {
    if (typeof envelope[field] !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(envelope[field])) {
      throw new Error("バックアップ封筒が不正です");
    }
  }
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error("バックアップ封筒が不正です");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (e) {
    throw new Error("復号に失敗しました（鍵が違うか、ファイルが壊れています）");
  }
  let archive;
  try {
    archive = JSON.parse(zlib.gunzipSync(plain, { maxOutputLength: MAX_TOTAL_BYTES }).toString("utf8"));
  } catch (e) {
    throw new Error("バックアップアーカイブを展開できませんでした");
  }
  if (!archive || !Array.isArray(archive.files)) throw new Error("バックアップアーカイブが不正です");
  return archive.files;
}

// 全ファイルのパスと内容を先に検証してから書き始める（途中まで展開して止まらないため）。
function validateFiles(files, destRoot) {
  const seen = new Set();
  let total = 0;
  const validated = [];
  for (const file of files) {
    if (!file || typeof file.path !== "string" || typeof file.contentBase64 !== "string") {
      throw new Error("バックアップアーカイブが不正です");
    }
    const rel = file.path;
    if (
      !rel ||
      rel.includes("\0") ||
      rel.includes("\\") ||
      path.posix.isAbsolute(rel) ||
      /^[A-Za-z]:/.test(rel) ||
      rel.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
    ) {
      throw new Error("不正なパスが含まれています: " + rel);
    }
    if (seen.has(rel)) throw new Error("重複したパスが含まれています: " + rel);
    seen.add(rel);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.contentBase64)) {
      throw new Error("ファイル内容が不正です: " + rel);
    }
    const content = Buffer.from(file.contentBase64, "base64");
    total += content.length;
    if (total > MAX_TOTAL_BYTES) throw new Error("バックアップが大きすぎます");
    const target = path.resolve(destRoot, ...rel.split("/"));
    const relative = path.relative(destRoot, target);
    if (!relative || relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative)) {
      throw new Error("展開先の外へ出るパスが含まれています: " + rel);
    }
    validated.push({ rel, target, content });
  }
  return validated;
}

// 展開先の中のシンボリックリンクを経由して外へ書かないよう、
// ディレクトリを1段ずつ確認しながら作る。
function ensureSafeParentDir(destRoot, target) {
  const parent = path.dirname(target);
  const relParent = path.relative(destRoot, parent);
  let current = destRoot;
  if (relParent) {
    for (const seg of relParent.split(path.sep)) {
      current = path.join(current, seg);
      let stat = null;
      try { stat = fs.lstatSync(current); } catch (e) { if (!e || e.code !== "ENOENT") throw e; }
      if (!stat) fs.mkdirSync(current);
      else if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error("展開先に安全でないパスがあります: " + current);
      }
    }
  }
}

function writeFileSafely(destRoot, item) {
  ensureSafeParentDir(destRoot, item.target);
  let stat = null;
  try { stat = fs.lstatSync(item.target); } catch (e) { if (!e || e.code !== "ENOENT") throw e; }
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) {
    throw new Error("展開先に安全でないパスがあります: " + item.target);
  }
  const tmp = path.join(
    path.dirname(item.target),
    ".restore-tmp-" + process.pid + "-" + crypto.randomBytes(6).toString("hex")
  );
  try {
    fs.writeFileSync(tmp, item.content, { mode: 0o600 });
    fs.renameSync(tmp, item.target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) {}
    throw e;
  }
}

function main() {
  const [encPath, destArg] = process.argv.slice(2);
  if (!encPath || !destArg || process.argv.length !== 4) {
    console.error("使い方: node scripts/restore-backup.js <latest.json.enc> <展開先>");
    console.error("鍵は環境変数 BACKUP_ENCRYPTION_KEY に設定してください。");
    process.exit(1);
  }
  const key = parseEncryptionKey(process.env.BACKUP_ENCRYPTION_KEY);
  if (!key) {
    console.error("環境変数 BACKUP_ENCRYPTION_KEY が未設定か、形式が不正です（base64の32バイト、または64桁hex）。");
    process.exit(1);
  }

  const encStat = fs.statSync(encPath);
  if (!encStat.isFile() || encStat.size > MAX_ENVELOPE_BYTES) {
    console.error("バックアップファイルが不正か、大きすぎます。");
    process.exit(1);
  }
  const envelope = JSON.parse(fs.readFileSync(encPath, "utf8"));
  const files = decryptEnvelope(envelope, key);

  fs.mkdirSync(destArg, { recursive: true });
  const destRoot = fs.realpathSync(path.resolve(destArg));
  const validated = validateFiles(files, destRoot);
  for (const item of validated) writeFileSafely(destRoot, item);
  console.log("復元完了: " + validated.length + "ファイルを " + destRoot + " へ展開しました。");
  if (typeof envelope.createdAt === "string" && /^[0-9T:.+\-Z]{1,40}$/.test(envelope.createdAt)) {
    console.log("バックアップ作成日時: " + envelope.createdAt);
  }
}

try {
  main();
} catch (e) {
  console.error("復元に失敗しました: " + (e && e.message ? e.message : e));
  process.exit(1);
}
