// yay-join.js (v4)
// ログイン済みプロファイル（~/yay-profile）で Yay のだれ通ルームに入室し、居座り続けるスクリプト
// フロー: 投稿ページの Participate → call.yay.space の「Join this call?」で Join → 通話画面
// v4: 常駐ループで30秒ごとにミュート状態を点検し、外れていたら即ミュートし直す（ミュート維持の強制）
// 使い方: xvfb-run -a node yay-join.js <ルームURL>
const puppeteer = require("puppeteer-core");

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toLocaleTimeString(), a.join(" "));
}

const ROOM_URL = process.argv[2];
if (!ROOM_URL || ROOM_URL.indexOf("http") !== 0) {
  console.error("使い方: node yay-join.js <ルームURL>");
  process.exit(1);
}

async function snapshot(page) {
  try {
    return await page.evaluate(function () {
      const texts = [];
      const els = document.querySelectorAll("button, [role=button], a, [aria-label]");
      for (let i = 0; i < els.length; i++) {
        const t = (els[i].innerText || els[i].textContent || "").trim();
        const al = els[i].getAttribute("aria-label") || "";
        const v = t || al;
        if (v && v.length <= 40) texts.push(v);
      }
      return {
        url: location.href,
        buttons: texts.slice(0, 50),
        bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 500)
      };
    });
  } catch (e) {
    let u = "(unknown)";
    try { u = page.url(); } catch (e2) {}
    return { url: u, buttons: [], bodyText: "(遷移中: " + e.message.slice(0, 60) + ")" };
  }
}

function hasBtn(snap, name) { return snap.buttons.indexOf(name) >= 0; }

async function clickByText(page, name) {
  try {
    return await page.evaluate(function (name) {
      const els = document.querySelectorAll("button, [role=button], a");
      for (let i = 0; i < els.length; i++) {
        const t = (els[i].innerText || els[i].textContent || "").trim();
        if (t === name) { els[i].click(); return true; }
      }
      return false;
    }, name);
  } catch (e) {
    log("クリック後の遷移を検知:", name);
    return true;
  }
}

function isInCall(snap) {
  if (snap.url.indexOf("call.yay.space") < 0) return false;
  if (hasBtn(snap, "Join") && hasBtn(snap, "Cancel")) return false;
  if (hasBtn(snap, "Participate")) return false;
  const m = snap.bodyText.match(/(\d+)\s+in call/);
  if (m && parseInt(m[1], 10) >= 2) return true;
  if (hasBtn(snap, "Leave call") || hasBtn(snap, "Leave") || hasBtn(snap, "退出")) return true;
  return false;
}

// ミュート強制: 「Mute」ボタンが見える=現在ミュートされていない → クリックしてミュート化
// 「Unmute」ボタンが見える=ミュート済み → 何もしない
async function enforceMute(page) {
  const snap = await snapshot(page);
  if (hasBtn(snap, "Unmute")) return "muted";
  if (hasBtn(snap, "Mute")) {
    await clickByText(page, "Mute");
    log("ミュートを適用しました");
    return "just-muted";
  }
  return "unknown";
}

async function joinStateMachine(page, maxSec) {
  const deadline = Date.now() + maxSec * 1000;
  let idleChecks = 0;
  while (Date.now() < deadline) {
    const snap = await snapshot(page);
    if (isInCall(snap)) {
      log("入室を確認:", snap.url);
      return true;
    }
    if (hasBtn(snap, "Join") && hasBtn(snap, "Cancel")) {
      const micState = await page.evaluate(function () {
        const els = document.querySelectorAll("button, [role=button], a, div, span");
        for (let i = 0; i < els.length; i++) {
          const t = (els[i].innerText || els[i].textContent || "").trim();
          if (t === "Mic: On") { els[i].click(); return "clicked"; }
          if (t === "Mic: Off") return "already-off";
        }
        return "not-found";
      }).catch(function () { return "error"; });
      log("マイク切替:", micState);
      await sleep(1200);
      log("Join をクリックします");
      await clickByText(page, "Join");
      await sleep(8000);
      idleChecks = 0;
      continue;
    }
    if (hasBtn(snap, "Participate") || hasBtn(snap, "参加する")) {
      log("Participate をクリックします");
      await clickByText(page, hasBtn(snap, "Participate") ? "Participate" : "参加する");
      await sleep(6000);
      idleChecks = 0;
      continue;
    }
    if (snap.url.indexOf("call.yay.space") >= 0 && snap.bodyText.indexOf("Loading") < 0) {
      idleChecks++;
      if (idleChecks >= 3) {
        log("入室済みと判定（call画面で安定）:", snap.url);
        log("通話画面 BUTTONS:", JSON.stringify(snap.buttons));
        return true;
      }
    }
    await sleep(3000);
  }
  const snap = await snapshot(page);
  log("入室を時間内に確認できませんでした。最終状態 URL:", snap.url);
  log("最終 BUTTONS:", JSON.stringify(snap.buttons));
  log("最終 BODYTEXT:", snap.bodyText);
  return false;
}

(async function () {
  const headless = !process.env.DISPLAY;
  log("Chromium 起動中... headless =", headless);
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium",
    headless: headless,
    userDataDir: "/home/iphone/yay-profile",
    ignoreDefaultArgs: ["--enable-automation"],
    args: [
      "--no-sandbox",
      "--disable-gpu",
      "--window-size=1280,900",
      "--lang=ja-JP",
      "--disable-blink-features=AutomationControlled",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required"
    ]
  });
  const page = await browser.newPage();
  await page.setUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36");
  await page.emulateTimezone("Asia/Tokyo");
  page.setDefaultTimeout(120000);
  log("ルームを開きます:", ROOM_URL);
  try {
    await page.goto(ROOM_URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  } catch (e) { log("goto エラー（継続します）:", e.message.slice(0, 80)); }
  await sleep(5000);
  const joined = await joinStateMachine(page, 240);
  log("入室フロー結果:", joined);
  if (joined) {
    for (let i = 0; i < 3; i++) {
      const r = await enforceMute(page);
      if (r !== "unknown") break;
      await sleep(5000);
    }
  }
  log("常駐を開始します（30秒ごとにミュート維持と接続を点検します）");
  let n = 0;
  while (true) {
    await sleep(30000);
    n++;
    try {
      const snap = await snapshot(page);
      const kicked = hasBtn(snap, "Participate") || hasBtn(snap, "参加する") || (hasBtn(snap, "Join") && hasBtn(snap, "Cancel"));
      if (kicked) {
        log("退出状態を検知。再入室します");
        const ok = await joinStateMachine(page, 240);
        log("再入室結果:", ok);
      } else {
        await enforceMute(page);
        if (n % 24 === 0) log("生存確認 OK / URL:", snap.url);
      }
    } catch (e) {
      log("監視エラー（継続します）:", e.message.slice(0, 80));
    }
  }
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
