// yay-join.js
// ログイン済みプロファイル（~/yay-profile）で Yay のだれ通ルームに入室し、居座り続けるスクリプト
// 使い方: xvfb-run -a node yay-join.js <ルームURL>
// 12分ごとに生存確認ログを出し、退出状態（Participateボタン再出現）を検知したら再入室する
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
  return await page.evaluate(function () {
    const texts = [];
    const els = document.querySelectorAll("button, [role=button], a");
    for (let i = 0; i < els.length; i++) {
      const t = (els[i].innerText || els[i].textContent || "").trim();
      if (t && t.length <= 40) texts.push(t);
    }
    return {
      url: location.href,
      buttons: texts.slice(0, 40),
      bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 500)
    };
  });
}

async function tryJoin(page) {
  const clicked = await page.evaluate(function () {
    const els = document.querySelectorAll("button, [role=button], a");
    for (let i = 0; i < els.length; i++) {
      const t = (els[i].innerText || els[i].textContent || "").trim();
      if (t === "Participate" || t === "参加する" || t === "Join") { els[i].click(); return t; }
    }
    return null;
  });
  if (clicked) log("入室ボタンをクリック:", clicked);
  return clicked;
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
  await page.goto(ROOM_URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  await sleep(10000);
  let snap = await snapshot(page);
  log("URL:", snap.url);
  log("BUTTONS:", JSON.stringify(snap.buttons));
  log("BODYTEXT:", snap.bodyText);
  if (snap.url.indexOf("login") >= 0 || snap.buttons.indexOf("Login") >= 0) {
    log("WARN: ログイン状態が切れている可能性があります。先に yay-login.js を実行してください");
  }
  await tryJoin(page);
  await sleep(8000);
  snap = await snapshot(page);
  log("入室後 URL:", snap.url);
  log("入室後 BUTTONS:", JSON.stringify(snap.buttons));
  log("入室後 BODYTEXT:", snap.bodyText);
  log("常駐を開始します（切断されたら自動で再入室します）");
  let n = 0;
  while (true) {
    await sleep(60000);
    n++;
    try {
      snap = await snapshot(page);
      const hasParticipate = snap.buttons.indexOf("Participate") >= 0 || snap.buttons.indexOf("参加する") >= 0;
      if (hasParticipate) {
        log("退出状態を検知。再入室します");
        await tryJoin(page);
        await sleep(5000);
      } else if (n % 12 === 0) {
        log("生存確認 OK / URL:", snap.url);
      }
    } catch (e) {
      log("監視エラー:", e.message);
    }
  }
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
