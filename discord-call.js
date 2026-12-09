// discord-call.js (v5)
// 指定した相手との1対1DM通話に接続し、ミュートせず無音のまま居座り続けるスクリプト
// ミュート／スピーカーミュートはしない（見た目は通常参加）。音声プレイヤーを使わないので音は一切送らない
// 対象は DMチャンネルID でも ユーザーID でも指定できる（チャンネルIDならそのDMの相手が対象になる）
// token は token-call.txt があればそちらを優先（サブ垢など別アカウント用）、なければ lol-presence.js と同じ token.txt を使う
// 使い方: node discord-call.js <DMチャンネルID または ユーザーID>
// 止め方: pkill -f discord-call.js
const fs = require("fs");
const { Client } = require("discord.js-selfbot-v13");
const { joinVoiceChannel, VoiceConnectionStatus, entersState } = require("@discordjs/voice");

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toLocaleTimeString(), a.join(" "));
}

const TARGET = process.argv[2];
if (!TARGET || !/^\d{15,20}$/.test(TARGET)) {
  console.error("使い方: node discord-call.js <DMチャンネルID または ユーザーID>");
  process.exit(1);
}

const TOKEN_FILE = fs.existsSync(__dirname + "/token-call.txt")
  ? __dirname + "/token-call.txt"
  : __dirname + "/token.txt";
let token;
try {
  token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
  console.log("使用トークンファイル:", TOKEN_FILE.split("/").pop());
} catch (e) {
  console.error("トークンファイルが読めません:", e.message);
  process.exit(1);
}

const client = new Client({ checkUpdate: false });

let dmChannel = null;
let recipientId = null;
let connection = null;
let joining = false;
let joinStartedAt = 0;
let recipientSeen = false;   // 相手が一度でも通話に入ったか
let ringAttempts = 0;         // 相手が出るまでの呼び出し回数
const MAX_RING_ATTEMPTS = 5;  // これを超えたら鳴らさずに入り直すだけにする

async function joinCall(withRing) {
  if (joining) return;
  joining = true;
  try {
    if (!dmChannel) {
      // まず DMチャンネルID として解決を試し、ダメなら ユーザーID として DM を開く
      try {
        const ch = await client.channels.fetch(TARGET);
        if (ch && (ch.type === "DM" || ch.type === "GROUP_DM")) dmChannel = ch;
      } catch (e) {}
      if (!dmChannel) {
        const user = await client.users.fetch(TARGET);
        dmChannel = await user.createDM();
      }
      if (dmChannel.recipient) {
        recipientId = dmChannel.recipient.id;
        log("対象 DM:", dmChannel.id, "相手:", dmChannel.recipient.username);
      } else {
        log("対象 DM:", dmChannel.id, "(グループDM)");
      }
    }
    if (connection) {
      try { connection.destroy(); } catch (e) {}
      connection = null;
    }
    log("通話に接続します (ミュートなし・音声送信なし)");
    joinStartedAt = Date.now();
    connection = joinVoiceChannel({
      channelId: dmChannel.id,
      guildId: dmChannel.id,
      adapterCreator: dmChannel.voiceAdapterCreator,
      selfMute: false,
      selfDeaf: false,
    });
    connection.on("stateChange", (o, n) => log("voice state:", o.status, "->", n.status));
    connection.on("error", (e) => log("voice error:", e.message));
    if (withRing) {
      ringAttempts++;
      await sleep(1000);
      try {
        await dmChannel.ring();
        log("呼び出しを送りました (", ringAttempts, "/", MAX_RING_ATTEMPTS, ")");
      } catch (e) {
        log("呼び出し失敗:", e.message);
      }
    }
    try {
      await entersState(connection, VoiceConnectionStatus.Ready, 30000);
      log("接続完了。ミュートなし・無音で通話に入っています");
    } catch (e) {
      log("30秒以内に Ready になりませんでした。現在:", connection.state.status, "→ 破棄して入り直します");
      try { connection.destroy(); } catch (e2) {}
      if (connection && connection.state.status === VoiceConnectionStatus.Destroyed) connection = null;
    }
  } catch (e) {
    log("接続失敗:", e.message);
  } finally {
    joining = false;
  }
}

// 通話イベントの記録（相手が出た／通話が終わった をログで追えるように）
client.on("callCreate", (call) => log("callCreate:", call.channelId));
client.on("callUpdate", (call) => log("callUpdate:", call.channelId));
client.on("callDelete", (call) => log("callDelete:", call.channelId));
client.on("voiceStateUpdate", (oldS, newS) => {
  if (dmChannel && newS.channelId === dmChannel.id && newS.user && newS.user.id !== client.user.id) {
    if (!recipientId || newS.user.id === recipientId) {
      if (!recipientSeen) log("相手が通話に入りました");
      recipientSeen = true;
    }
  }
});

client.once("ready", async () => {
  log("ログイン完了:", client.user.username);
  await joinCall(true);
  // 30秒ごとの生存確認（yay-join.js と同じ方式）
  setInterval(async () => {
    // signalling / connecting のまま45秒以上止まっていたら詰まりとみなして破棄する
    if (connection && !joining) {
      const st = connection.state.status;
      if ((st === VoiceConnectionStatus.Signalling || st === VoiceConnectionStatus.Connecting) && Date.now() - joinStartedAt > 45000) {
        log("接続が", st, "のまま止まっているので破棄します");
        try { connection.destroy(); } catch (e) {}
        connection = null;
      }
    }
    if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed) {
      log("接続が切れているので入り直します");
      if (recipientSeen) {
        await joinCall(false);
      } else if (ringAttempts < MAX_RING_ATTEMPTS) {
        await joinCall(true);
      } else {
        log("呼び出し上限に達したため、鳴らさずに入り直します");
        await joinCall(false);
      }
    }
  }, 30000);
});

process.on("unhandledRejection", (e) => log("unhandledRejection:", e && e.message));

client.login(token).catch((e) => {
  console.error("ログイン失敗:", e.message);
  process.exit(1);
});
