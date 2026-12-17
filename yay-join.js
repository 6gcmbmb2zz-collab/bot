// yay-join.js (v11: ブラウザ落ち・例外でも終了せず自動で開き直す。ロック残りも掃除)
// v10: ログイン画面への遷移・Try again上限・入室タイムアウトでも自動復旧する
// v9: 401/403セッション切れを検知したら自動でプロファイル削除→再ログイン→再入室
// v8: 403（Failed to Start Call）対策。Try again連打をやめ、間隔を空けて再試行（上限あり）
// v7: 「Try again」エラー画面を入室済みと誤判定する問題を修正（クリックして再試行、監視中も検知）
// v6: Participateクリックの不発対策（可視要素優先・実マウスクリック・別タブ追従・失敗時リロード）
// ログイン済みプロファイル（~/yay-profile）で Yay のだれ通ルームに入室し、居座り続けるスクリプト
// 通常モード: ミュート維持を30秒ごとに強制
// 音楽モード: --music <WAVファイル> を付けると、そのファイルをマイク入力としてループ再生し、ミュート解除を維持する
// 使い方: xvfb-run -a node yay-join.js <ルームURL> [--music /home/iphone/song.wav]
const puppeteer = require("puppeteer-core");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { lightChromiumArgs, prepareBrowser, preparePage, closeBlankPages, closeOtherPages } = require("./yay-light");

const PROFILE_DIR = "/home/iphone/yay-profile";

// セッション切れ（401/403）のエラー画面かどうか
function isAuthError(snap) {
  return snap.bodyText.indexOf("Failed to Start Call") >= 0 && /(401|403)/.test(snap.bodyText);
}

// プロファイルを消して yay-login.js で再ログインする（認証情報は ~/yay-login.txt のまま）
function autoRelogin() {
  return new Promise(function (resolve) {
    log("自動再ログイン: プロファイルを削除します:", PROFILE_DIR);
    try { fs.rmSync(PROFILE_DIR, { recursive: true, force: true }); }
    catch (e) { log("プロファイル削除エラー:", e.message); }
    const loginScript = path.join(__dirname, "yay-login.js");
    log("自動再ログイン: yay-login.js を実行します");
    const child = spawn(process.execPath, ["--max-old-space-size=64", loginScript], { stdio: "inherit", env: process.env });
    child.on("error", function (e) { log("自動再ログイン: 起動エラー:", e.message); resolve(false); });
    child.on("close", function (code) {
      log("自動再ログイン: yay-login.js 終了コード =", code);
      resolve(code === 0);
    });
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toLocaleTimeString(), a.join(" "));
}

const ROOM_URL = process.argv[2];
let MUSIC_FILE = null;
const mi = process.argv.indexOf("--music");
if (mi >= 0 && process.argv[mi + 1]) MUSIC_FILE = process.argv[mi + 1];
if (!ROOM_URL || ROOM_URL.indexOf("http") !== 0) {
  console.error("使い方: node yay-join.js <ルームURL> [--music song.wav]");
  process.exit(1);
}
if (MUSIC_FILE && !fs.existsSync(MUSIC_FILE)) {
  console.error("音楽ファイルが見つかりません:", MUSIC_FILE);
  process.exit(1);
}

async function snapshot(page) {
  try {
    return await page.evaluate(function () {
      const texts = [];
      const els = document.querySelectorAll("button, [role=button], a, [aria-label]");
      for (let i = 0; i < els.length && i < 400 && texts.length < 50; i++) {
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

// セッション切れでログイン画面に戻されている状態かどうか
// （401/403のエラー画面にならず、Loginボタンだけ出る形でも自動再ログインへ回す）
function isLoggedOut(snap) {
  if (hasBtn(snap, "Participate") || hasBtn(snap, "参加する")) return false;
  if (hasBtn(snap, "Join") && hasBtn(snap, "Cancel")) return false;
  return hasBtn(snap, "Login") || hasBtn(snap, "Log in") || hasBtn(snap, "ログイン");
}

async function clickByText(page, name) {
  try {
    const pt = await page.evaluate(function (name) {
      const els = document.querySelectorAll("button, [role=button], a");
      let fallback = null;
      for (let i = 0; i < els.length; i++) {
        const t = (els[i].innerText || els[i].textContent || "").trim();
        if (t !== name) continue;
        if (els[i].disabled) continue;
        const r = els[i].getBoundingClientRect();
        const visible = r.width > 0 && r.height > 0 && getComputedStyle(els[i]).visibility !== "hidden";
        if (!visible) { if (!fallback) fallback = els[i]; continue; }
        els[i].scrollIntoView({ block: "center" });
        const r2 = els[i].getBoundingClientRect();
        return { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2 };
      }
      if (fallback) { fallback.click(); return { fallback: true }; }
      return null;
    }, name);
    if (!pt) return false;
    if (pt.fallback) return true;
    await page.mouse.click(pt.x, pt.y);
    return true;
  } catch (e) {
    log("クリック後の遷移を検知:", name);
    return true;
  }
}

// Participate クリックで別タブが開いたら、そちらへ乗り換える
async function followCallTab(state) {
  try {
    const pages = await state.page.browser().pages();
    for (let i = 0; i < pages.length; i++) {
      const u = pages[i].url();
      if (u.indexOf("call.yay.space") >= 0 && pages[i] !== state.page) {
        log("通話タブを検知。切り替えます:", u);
        state.page = pages[i];
        await preparePage(state.page);
        return true;
      }
    }
  } catch (e) {}
  return false;
}

function isInCall(snap) {
  if (snap.url.indexOf("call.yay.space") < 0) return false;
  if (hasBtn(snap, "Try again")) return false;
  if (hasBtn(snap, "Join") && hasBtn(snap, "Cancel")) return false;
  if (hasBtn(snap, "Participate")) return false;
  const m = snap.bodyText.match(/(\d+)\s+in call/);
  if (m && parseInt(m[1], 10) >= 2) return true;
  if (hasBtn(snap, "Leave call") || hasBtn(snap, "Leave") || hasBtn(snap, "退出")) return true;
  return false;
}

// ミュート強制（通常モード）: 「Mute」が見える=未ミュート → クリック
async function enforceMute(page, knownSnap) {
  const snap = knownSnap || await snapshot(page);
  if (hasBtn(snap, "Unmute")) return "muted";
  if (hasBtn(snap, "Mute")) {
    await clickByText(page, "Mute");
    log("ミュートを適用しました");
    return "just-muted";
  }
  return "unknown";
}

// ミュート解除の維持（音楽モード）: 「Unmute」が見える=ミュート中 → クリックして解除
async function enforceUnmute(page, knownSnap) {
  const snap = knownSnap || await snapshot(page);
  if (hasBtn(snap, "Mute")) return "unmuted";
  if (hasBtn(snap, "Unmute")) {
    await clickByText(page, "Unmute");
    log("ミュートを解除しました（音楽再生のため）");
    return "just-unmuted";
  }
  return "unknown";
}

async function joinStateMachine(state, maxSec) {
  let page = state.page;
  let participateClicks = 0;
  let tryAgainCount = 0;
  const deadline = Date.now() + maxSec * 1000;
  let idleChecks = 0;
  while (Date.now() < deadline) {
    if (await followCallTab(state)) page = state.page;
    const snap = await snapshot(page);
    if (isAuthError(snap)) {
      log("セッション切れを検知（401/403）。BODYTEXT:", snap.bodyText);
      return "auth";
    }
    if (isLoggedOut(snap)) {
      log("ログイン画面に戻されているのを検知。自動再ログインへ回します。URL:", snap.url);
      return "auth";
    }
    if (isInCall(snap)) {
      log("入室を確認:", snap.url);
      return true;
    }
    if (hasBtn(snap, "Try again")) {
      tryAgainCount++;
      log("エラー画面（Try again）を検知 (" + tryAgainCount + "回目)。BODYTEXT:", snap.bodyText);
      if (tryAgainCount >= 6) {
        log("再試行の上限に達しました。セッション切れの可能性が高いため、自動再ログインへ回します");
        return "auth";
      }
      const waitSec = Math.min(15 * tryAgainCount, 90);
      log(waitSec + "秒待ってから Try again をクリックします（連打防止）");
      await sleep(waitSec * 1000);
      await clickByText(page, "Try again");
      await sleep(8000);
      idleChecks = 0;
      continue;
    }
    if (hasBtn(snap, "Join") && hasBtn(snap, "Cancel")) {
      if (!MUSIC_FILE) {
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
      } else {
        log("音楽モード: マイクは ON のまま入室します");
      }
      log("Join をクリックします");
      await clickByText(page, "Join");
      await sleep(8000);
      idleChecks = 0;
      continue;
    }
    if (hasBtn(snap, "Participate") || hasBtn(snap, "参加する")) {
      participateClicks++;
      log("Participate をクリックします (" + participateClicks + "回目)");
      const ok = await clickByText(page, hasBtn(snap, "Participate") ? "Participate" : "参加する");
      if (!ok) log("Participate 要素が見つかりませんでした");
      await sleep(6000);
      if (await followCallTab(state)) { page = state.page; participateClicks = 0; }
      else if (participateClicks >= 3) {
        const s2 = await snapshot(page);
        log("Participate が効いていません。状態 URL:", s2.url);
        log("BUTTONS:", JSON.stringify(s2.buttons));
        log("BODYTEXT:", s2.bodyText);
        log("ルームを読み込み直します");
        try { await page.goto(ROOM_URL, { waitUntil: "domcontentloaded", timeout: 60000 }); } catch (e) {}
        await sleep(5000);
        participateClicks = 0;
      }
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

function cleanProfileLocks() {
  ["SingletonLock", "SingletonCookie", "SingletonSocket"].forEach(function (n) {
    try { fs.rmSync(path.join(PROFILE_DIR, n), { force: true }); } catch (e) {}
  });
}

async function runSession() {
  cleanProfileLocks();
  const headless = !process.env.DISPLAY;
  log("Chromium 起動中... headless =", headless, "/ 音楽モード =", !!MUSIC_FILE);
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium",
    headless: headless,
    userDataDir: PROFILE_DIR,
    ignoreDefaultArgs: ["--enable-automation"],
    defaultViewport: { width: 800, height: 600, deviceScaleFactor: 0.5 },
    args: lightChromiumArgs(MUSIC_FILE)
  });
  await prepareBrowser(browser);
  const state = { page: await browser.newPage() };
  const page = state.page;
  await preparePage(page);
  await closeBlankPages(browser, page);
  await page.setUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36");
  await page.emulateTimezone("Asia/Tokyo");
  page.setDefaultTimeout(120000);
  log("ルームを開きます:", ROOM_URL);
  try {
    await page.goto(ROOM_URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  } catch (e) { log("goto エラー（継続します）:", e.message.slice(0, 80)); }
  await sleep(5000);
  const joined = await joinStateMachine(state, 240);
  log("入室フロー結果:", joined);
  if (joined === "auth") {
    try { await browser.close(); } catch (e) {}
    return "auth";
  }
  if (!joined) {
    log("入室を確認できないまま時間切れ。ブラウザを開き直して最初からやり直します");
    try { await browser.close(); } catch (e) {}
    return "restart";
  }
  if (joined) {
    await closeOtherPages(browser, state.page);
    for (let i = 0; i < 3; i++) {
      const r = MUSIC_FILE ? await enforceUnmute(state.page) : await enforceMute(state.page);
      if (r !== "unknown") break;
      await sleep(5000);
    }
  }
  log("常駐を開始します（45秒ごとに状態を点検します）");
  let n = 0;
  while (true) {
    await sleep(45000);
    n++;
    try {
      await followCallTab(state);
      const snap = await snapshot(state.page);
      if (isAuthError(snap) || isLoggedOut(snap)) {
        log("監視中にセッション切れを検知（401/403、またはログイン画面）");
        try { await browser.close(); } catch (e) {}
        return "auth";
      }
      const kicked = hasBtn(snap, "Try again") || hasBtn(snap, "Participate") || hasBtn(snap, "参加する") || (hasBtn(snap, "Join") && hasBtn(snap, "Cancel"));
      if (kicked) {
        log("退出状態を検知。再入室します");
        const ok = await joinStateMachine(state, 600);
        log("再入室結果:", ok);
        if (ok === true) await closeOtherPages(browser, state.page);
        if (ok === "auth") {
          try { await browser.close(); } catch (e) {}
          return "auth";
        }
        if (!ok) {
          log("再入室を確認できませんでした。ブラウザを開き直して最初からやり直します");
          try { await browser.close(); } catch (e) {}
          return "restart";
        }
      } else {
        if (MUSIC_FILE) await enforceUnmute(state.page, snap); else await enforceMute(state.page, snap);
        if (n % 16 === 0) log("生存確認 OK / URL:", snap.url);
      }
    } catch (e) {
      log("監視エラー（継続します）:", e.message.slice(0, 80));
    }
  }
}

(async function () {
  const reloginTimes = [];
  let restartCount = 0;
  process.on("unhandledRejection", function (e) { log("未処理エラー（継続します）:", e && e.message ? e.message : e); });
  while (true) {
    let result;
    try {
      result = await runSession();
    } catch (e) {
      log("セッション例外。開き直します:", e && e.message ? e.message.slice(0, 120) : e);
      result = "restart";
    }
    if (result === "restart") {
      restartCount++;
      const waitSec = Math.min(60 * restartCount, 300);
      log(waitSec + "秒待ってからセッションを開き直します（" + restartCount + "回目）");
      await sleep(waitSec * 1000);
      continue;
    }
    restartCount = 0;
    if (result !== "auth") break;
    const now = Date.now();
    while (reloginTimes.length && now - reloginTimes[0] > 30 * 60 * 1000) reloginTimes.shift();
    if (reloginTimes.length >= 3) {
      log("自動再ログインが短時間に繰り返されています。10分待ってから再試行します");
      await sleep(10 * 60 * 1000);
      reloginTimes.length = 0;
    }
    reloginTimes.push(Date.now());
    const ok = await autoRelogin();
    log("自動再ログイン結果:", ok, "。ルームへ入り直します");
    await sleep(5000);
  }
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
