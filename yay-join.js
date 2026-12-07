// yay-join.js (v2)
// ログイン済みプロファイル（~/yay-profile）で Yay のだれ通ルームに入室し、居座り続けるスクリプト
// 部屋URLは call.yay.space に転送され、「Join this call?」確認ダイアログの Join を押すと入室できる
// 入室後はミュート化を試み、退出状態を検知したら自動で再入室する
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
}

function hasBtn(snap, name) { return snap.buttons.indexOf(name) >= 0; }

async function clickByText(page, name) {
  return await page.evaluate(function (name) {
    const els = document.querySelectorAll("button, [role=button], a");
    for (let i = 0; i < els.length; i++) {
      const t = (els[i].innerText || els[i].textContent || "").trim();
      if (t === name) { els[i].click(); return true; }
    }
    return false;
  }, name);
}

async function joinFlow(page) {
  // 出現を最大90秒待つ: Participate（旧UI）か Join（確認ダイアログ）
  for (let i = 0; i < 45; i++) {
    const snap = await snapshot(page);
    if (hasBtn(snap, "Participate") || hasBtn(snap, "参加する")) {
      log("Participate をクリックします");
      await clickByText(page, hasBtn(snap, "Participate") ? "Participate" : "参加する");
      await sleep(5000);
      return true;
    }
    if (hasBtn(snap, "Join") && hasBtn(snap, "Cancel")) {
      // ダイアログ内: Mic: On なら、まずマイク表示の要素をクリックして Off を試みる
      const micState = await page.evaluate(function () {
        const els = document.querySelectorAll("button, [role=button], a, div, span");
        for (let i = 0; i < els.length; i++) {
          const t = (els[i].innerText || els[i].textContent || "").trim();
          if (t === "Mic: On") { els[i].click(); return "clicked"; }
          if (t === "Mic: Off") return "already-off";
        }
        return "not-found";
      });
      log("マイク切替:", micState);
      await sleep(1500);
      const ok = await clickByText(page, "Join");
      log("Join をクリック:", ok);
      await sleep(8000);
      return ok;
    }
    await sleep(2000);
  }
  log("入室ボタンが時間内に見つかりませんでした");
  return false;
}

async function tryMute(page) {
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
  return r;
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
  await sleep(5000);
  let snap = await snapshot(page);
  log("URL:", snap.url);
  log("BODYTEXT:", snap.bodyText);
  if (snap.buttons.indexOf("Login") >= 0 && snap.url.indexOf("call.") < 0) {
    log("WARN: ログイン状態が切れている可能性があります。先に yay-login.js を実行してください");
  }
  const joined = await joinFlow(page);
  log("入室フロー結果:", joined);
  await tryMute(page);
  await sleep(3000);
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
      const kicked = hasBtn(snap, "Participate") || hasBtn(snap, "参加する") || (hasBtn(snap, "Join") && hasBtn(snap, "Cancel"));
      if (kicked) {
        log("退出状態を検知。再入室します");
        await joinFlow(page);
        await tryMute(page);
      } else if (n % 12 === 0) {
        log("生存確認 OK / URL:", snap.url);
      }
    } catch (e) {
      log("監視エラー:", e.message);
    }
  }
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
