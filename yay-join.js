// yay-join.js (v3)
// ログイン済みプロファイル（~/yay-profile）で Yay のだれ通ルームに入室し、居座り続けるスクリプト
// フロー: 投稿ページの Participate → call.yay.space の「Join this call?」で Join → 通話画面
// v3: 画面遷移で評価コンテキストが壊れても落ちないよう全体を耐障害化し、状態機械で入室を判定する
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
    // クリックで画面遷移が始まると評価コンテキストが壊れることがある。それは成功の兆候として扱う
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
  if (hasBtn(snap, "Leave") || hasBtn(snap, "End call") || hasBtn(snap, "退出")) return true;
  return false;
}

async function joinStateMachine(page, maxSec) {
  const deadline = Date.now() + maxSec * 1000;
  let idleChecks = 0;
  while (Date.now() < deadline) {
    const snap = await snapshot(page);
    if (isInCall(snap)) {
      log("入室を確認: ", snap.url);
      log("通話画面 BODYTEXT:", snap.bodyText);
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
    // call.yay.space 上でダイアログも Participate も無い状態が続けば入室済みの可能性が高い
    if (snap.url.indexOf("call.yay.space") >= 0 && snap.bodyText.indexOf("Loading") < 0) {
      idleChecks++;
      if (idleChecks >= 3) {
        log("入室済みと判定（call画面で安定）:", snap.url);
        log("通話画面 BODYTEXT:", snap.bodyText);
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

async function tryMute(page) {
  try {
    const r = await page.evaluate(function () {
      const els = document.querySelectorAll("button, [role=button], a");
      for (let i = 0; i < els.length; i++) {
        const t = (els[i].innerText || els[i].textContent || "").trim();
        const al = els[i].getAttribute("aria-label") || "";
        if (t === "Mute" || /mute/i.test(al)) { els[i].click(); return t || al; }
      }
      return null;
    });
    if (r) log("ミュートボタンをクリック:", r);
  } catch (e) { log("ミュート試行エラー:", e.message.slice(0, 60)); }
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
  if (joined) await tryMute(page);
  log("常駐を開始します（切断されたら自動で再入室します）");
  let n = 0;
  while (true) {
    await sleep(60000);
    n++;
    try {
      const snap = await snapshot(page);
      const kicked = hasBtn(snap, "Participate") || hasBtn(snap, "参加する") || (hasBtn(snap, "Join") && hasBtn(snap, "Cancel"));
      if (kicked) {
        log("退出状態を検知。再入室します");
        const ok = await joinStateMachine(page, 240);
        log("再入室結果:", ok);
        if (ok) await tryMute(page);
      } else if (n % 12 === 0) {
        log("生存確認 OK / URL:", snap.url);
      }
    } catch (e) {
      log("監視エラー（継続します）:", e.message.slice(0, 80));
    }
  }
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
