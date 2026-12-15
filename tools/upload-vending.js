const fs = require("fs");
const path = require("path");
const token = fs.readFileSync(path.join(__dirname, "..", "token-official.txt"), "utf8").trim();
const vending = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vending.json"), "utf8"));
const uid = vending.config && vending.config.notifyUserId;
if (!uid) { console.error("notifyUserIdがないよ"); process.exit(1); }
(async () => {
  const dm = await fetch("https://discord.com/api/v10/users/@me/channels", {
    method: "POST",
    headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ recipient_id: uid }),
  }).then(r => r.json());
  const form = new FormData();
  form.append("files[0]", new Blob([fs.readFileSync(path.join(__dirname, "..", "vending.json"))], { type: "application/json" }), "vending.json");
  form.append("payload_json", JSON.stringify({ content: "vending.json引き継ぎ用" }));
  const res = await fetch("https://discord.com/api/v10/channels/" + dm.id + "/messages", {
    method: "POST",
    headers: { Authorization: "Bot " + token },
    body: form,
  });
  console.log(res.status, await res.text());
})();
