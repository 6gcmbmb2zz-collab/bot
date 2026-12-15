// aaaa.js — single-channel test (Discord bot token only)
// Put a freshly regenerated BOT token in aaaa-token.txt (never commit that file).
// Usage: node archive/aaaa.js
const fs = require("node:fs");
const path = require("node:path");

const TOKEN_FILE = path.join(__dirname, "..", "aaaa-token.txt");
const CHANNEL_ID = "1581248687194120233";
const API = "https://discord.com/api/v10";

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Discord API ${response.status}: ${body.slice(0, 300)}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

let token;
(async () => {
  if (!fs.existsSync(TOKEN_FILE)) {
    throw new Error("aaaa-token.txt がありません。再生成したBOTトークンをこのファイルに保存してください。");
  }
  token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
  if (!token) throw new Error("aaaa-token.txt が空です。");

  const message = await request(`${API}/channels/${CHANNEL_ID}/messages`, {
    method: "POST",
    body: JSON.stringify({ content: "aaaa" }),
  });
  console.log(`送信しました: ${message.id}`);

  await new Promise(resolve => setTimeout(resolve, 5000));
  await request(`${API}/channels/${CHANNEL_ID}/messages/${message.id}`, {
    method: "DELETE",
  });
  console.log("5秒後に削除しました。");
})().catch(error => {
  console.error("エラー:", error.message);
  process.exitCode = 1;
});
