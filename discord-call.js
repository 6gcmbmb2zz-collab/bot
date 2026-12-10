// discord-call.js (v10)
// 指定した相手との1対1DM通話に接続し、ミュートせず無音のまま居座り続けるスクリプト
// ミュート／スピーカーミュートはしない（見た目は通常参加）。音声プレイヤーを使わないので音は一切送らない
// v7: @discordjs/voice（DAVE対応の現行スタック）に戻し、DM通話用に送信ペイロードの guild_id を null へ書き換えるアダプタラッパーを追加
//     v3方式は guild_id=チャンネルID のため signalling で停止、v6の純正方式は音声WSが 404 で切断されたための対策
// v10: 音声WS切断の真因を特定。@discordjs/voice は Identify の server_id を VOICE_SERVER_UPDATE の guild_id から取るため、
//      DM通話（guild_id=null）では server_id=null で送られ、Hello直後の Identify で音声サーバーにWSを閉じられていた。
//      対策として、受信側 onVoiceServerUpdate で guild_id をチャンネルIDに書き換えてから本体へ渡す（DM通話の正式仕様はこちら）。
//      送信側（ゲートウェイの voice state）は従来どおり guild_id=null のまま。
// 対象は DMチャンネルID でも ユーザーID でも指定できる
// token は token-call.txt があればそちらを優先（別アカウント用）、なければ token.txt を使う
// 第2引数でトークンファイルを指定すると2垢目として同時起動できる（例: token-call2.txt）
// 使い方: node discord-call.js <DMチャンネルID または ユーザーID> [トークンファイル名]
// 止め方: pkill -f discord-call.js（2垢目だけ止めるなら pkill -f token-call2）
const fs = require("fs");
const { Client } = require("discord.js-selfbot-v13");
const { joinVoiceChannel, VoiceConnectionStatus, entersState } = require("@discordjs/voice");

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toLocaleTimeString(), a.join(" "));
}

try {
  require("@snazzah/davey");
  log("DAVE ライブラリ読み込み OK");
} catch (e) {
  log("DAVE ライブラリ読み込み失敗:", e.message);
}

const TARGET = process.argv[2];
if (!TARGET || !/^\d{15,20}$/.test(TARGET)) {
  console.error("使い方: node discord-call.js <DMチャンネルID または ユーザーID>");
  process.exit(1);
}

const TOKEN_ARG = process.argv[3];
if (TOKEN_ARG && !/^token[\w-]*\.txt$/.test(TOKEN_ARG)) {
  console.error("トークンファイル名が不正です:", TOKEN_ARG);
  process.exit(1);
}
const TOKEN_FILE = TOKEN_ARG
  ? __dirname + "/" + TOKEN_ARG
  : fs.existsSync(__dirname + "/token-call.txt")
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
let ringAttempts = 0;        // 相手が出るまでの呼び出し回数
const MAX_RING_ATTEMPTS = 5; // これを超えたら鳴らさずに入り直すだけにする
let vsuLogged = false;
let vsoLogged = false;

// DM通話用アダプタ: selfbot純正アダプタを包み、送信時の guild_id を null に書き換える
function dmAdapterCreator(channel) {
  return (methods) => {
    const wrapped = Object.assign({}, methods, {
      onVoiceStateUpdate: (p) => {
        if (!vsuLogged) { vsuLogged = true; log("VOICE_STATE_UPDATE を受信"); }
        return methods.onVoiceStateUpdate(p);
      },
      onVoiceServerUpdate: (p) => {
        if (!vsoLogged) { vsoLogged = true; log("VOICE_SERVER_UPDATE を受信"); }
        // DM通話では guild_id が null で届くが、@discordjs/voice はこれを Identify の server_id に使う。
        // server_id=null だと音声サーバーがWSを閉じてしまうため、チャンネルIDに書き換えて渡す。
        if (p && !p.guild_id) {
          p = Object.assign({}, p, { guild_id: channel.id });
        }
        return methods.onVoiceServerUpdate(p);
      },
    });
    const adapter = channel.voiceAdapterCreator(wrapped);
    const origSend = adapter.sendPayload;
    adapter.sendPayload = (payload) => {
      try {
        if (payload && payload.d && payload.d.guild_id) {
          payload = JSON.parse(JSON.stringify(payload));
          payload.d.guild_id = null;
        }
      } catch (e) {}
      return origSend(payload);
    };
    return adapter;
  };
}

async function resolveTarget() {
  if (dmChannel) return;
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

async function joinCall(withRing) {
  if (joining) return;
  joining = true;
  try {
    await resolveTarget();
    if (connection) {
      try { connection.destroy(); } catch (e) {}
      connection = null;
    }
    log("通話に接続します (ミュートなし・音声送信なし)");
    joinStartedAt = Date.now();
    vsuLogged = false;
    vsoLogged = false;
    connection = joinVoiceChannel({
      channelId: dmChannel.id,
      guildId: dmChannel.id,
      adapterCreator: dmAdapterCreator(dmChannel),
      selfMute: false,
      selfDeaf: false,
      debug: true,
    });
    connection.on("stateChange", (o, n) => log("voice state:", o.status, "->", n.status));
    connection.on("error", (e) => log("voice error:", e.message));
    connection.on("debug", (m) => log("voice debug:", m));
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
      connection = null;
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
  // 30秒ごとの生存確認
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
