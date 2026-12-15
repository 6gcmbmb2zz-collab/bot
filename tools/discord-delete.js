// discord-delete.js
// Discord 自分のメッセージ全削除（Swipterm / Node.js 版）
// 対象: 全サーバー + 全DM。実行すると件数を数えて番号付き一覧を出し、
// 除外したい番号と開始確認を聞いてから削除する（サーバーもDMも除外できる）。
// トークンは token.txt（VALORANT常駐スクリプトと同じファイル）を使う。
// 使い方: node tools/discord-delete.js
const fs = require("fs");
const readline = require("readline");

const TOKEN_FILE = __dirname + "/token.txt";
const DELETE_DELAY = 1500;
const API = "https://discord.com/api/v9";

let token = null, myId = null;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(q, a => { rl.close(); res(a.trim()); }));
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

async function api(path, method) {
  const res = await fetch(API + path, { method: method || "GET", headers: { Authorization: token } });
  if (res.status === 429) {
    const j = await res.json().catch(() => ({}));
    const wait = Math.ceil(j.retry_after || 5) * 1000 + 500;
    console.log("⏳ レート制限。" + Math.ceil(wait / 1000) + "秒待ちます");
    await sleep(wait);
    return api(path, method);
  }
  if (res.status === 204) return null;
  return res.json().catch(() => null);
}

async function searchOnce(t) {
  const j = await api(t.searchPath + "?author_id=" + myId + "&limit=25");
  if (!j || !j.messages) return { total: 0, hits: [] };
  const hits = [];
  j.messages.forEach(group => group.forEach(msg => {
    if (msg.hit && msg.author && msg.author.id === myId) hits.push(msg);
  }));
  return { total: j.total_results || 0, hits: hits };
}

async function deleteTarget(t) {
  const seen = new Set();
  let deleted = 0, retries = 0;
  while (true) {
    const r = await searchOnce(t);
    const fresh = r.hits.filter(m => !seen.has(m.id));
    if (fresh.length === 0) {
      if (r.total > 0 && retries < 3) { retries++; await sleep(4000); continue; }
      return deleted;
    }
    retries = 0;
    for (const m of fresh) {
      seen.add(m.id);
      const res = await api("/channels/" + m.channel_id + "/messages/" + m.id, "DELETE");
      if (res && res.code) {
        console.log("⚠️ 削除失敗: " + (res.message || res.code));
      } else {
        deleted++;
        console.log("🗑 " + t.name + " : " + deleted + "件目");
      }
      await sleep(DELETE_DELAY);
    }
  }
}

(async function () {
  token = await getToken();
  const me = await api("/users/@me");
  if (!me || !me.id) { console.log("❌ トークンが違うみたいです"); process.exit(1); }
  myId = me.id;
  console.log("👤 " + me.username + " でログイン確認");

  const targets = [];
  const guilds = await api("/users/@me/guilds");
  (guilds || []).forEach(g => targets.push({ id: g.id, name: "鯖:" + g.name, searchPath: "/guilds/" + g.id + "/messages/search" }));
  const dms = await api("/users/@me/channels");
  (dms || []).forEach(c => {
    let label;
    if (c.type === 3) label = "グループDM:" + (c.name || "名前なし");
    else label = "DM:" + (c.recipients || []).map(u => u.username).join(",");
    targets.push({ id: c.id, name: label, searchPath: "/channels/" + c.id + "/messages/search" });
  });

  console.log("📋 " + targets.length + " 件の件数を数えます…");
  let total = 0;
  for (const t of targets) {
    const r = await searchOnce(t);
    t.total = r.total;
    total += r.total;
    console.log("・" + t.name + " : " + r.total + "件");
    await sleep(350);
  }
  console.log("✅ 合計 約" + total + "件 / 目安 約" + Math.ceil(total * DELETE_DELAY / 60000) + "分");

  console.log("");
  console.log("除外したいものがあれば番号をカンマ区切りで入力（なければそのままEnter）:");
  targets.forEach((t, i) => console.log("  " + (i + 1) + ". " + t.name + " (" + t.total + "件)"));
  const ex = await ask("除外番号> ");
  const exIdx = new Set(ex.split(",").map(s => parseInt(s.trim(), 10) - 1).filter(n => !isNaN(n) && n >= 0));
  const active = targets.filter((t, i) => !exIdx.has(i));
  if (exIdx.size) console.log("⏭ " + exIdx.size + " 件を除外します");

  const go = await ask("削除をはじめますか？ (y/n)> ");
  if (go.toLowerCase() !== "y") { console.log("やめました"); return; }

  let grand = 0;
  for (const t of active) {
    console.log("🚀 開始: " + t.name);
    const n = await deleteTarget(t);
    grand += n;
    console.log("✔ 完了: " + t.name + " (" + n + "件) 累計 " + grand + "件");
  }
  console.log("🎉 全部終わりました。合計 " + grand + "件削除");
})();
