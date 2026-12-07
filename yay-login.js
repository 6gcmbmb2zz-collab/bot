// yay-login.js (v2)
// Yay ウェブ版にサブ垢（メール）でログインするスクリプト（Swipterm / Node.js 用）
// 認証情報は ~/yay-login.txt（1行目: メールアドレス / 2行目: パスワード、権限600）から読む
// ログイン状態はプロファイル（~/yay-profile）に保存される
// 使い方: node yay-login.js
const fs = require("fs");
const puppeteer = require("puppeteer-core");

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toLocaleTimeString(), a.join(" "));
}

(async function () {
  let creds;
  try {
    creds = fs.readFileSync("/home/iphone/yay-login.txt", "utf8").split(/\r?\n/);
  } catch (e) {
    console.error("ERROR: ~/yay-login.txt が読めません。1行目メール・2行目パスワードで作成してください");
    process.exit(1);
  }
  const email = (creds[0] || "").trim();
  const password = creds[1] || "";
  if (!email || !password) {
    console.error("ERROR: yay-login.txt の中身が不足しています（1行目メール・2行目パスワード）");
    process.exit(1);
  }
  log("Chromium 起動中...");
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
    userDataDir: "/home/iphone/yay-profile",
    args: [
      "--no-sandbox",
      "--disable-gpu",
      "--window-size=1280,900",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required"
    ]
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(120000);
  log("yay.space を開きます");
  await page.goto("https://yay.space/", { waitUntil: "domcontentloaded", timeout: 120000 });
  // 画面が描画されるまで待つ（Loginボタンかメール入力欄のどちらかが出るまで最大90秒）
  let ready = true;
  try {
    await page.waitForFunction(function () {
      if (document.querySelector('input[name="email"]')) return true;
      const els = document.querySelectorAll("button, [role=button], a");
      for (let i = 0; i < els.length; i++) {
        if ((els[i].innerText || els[i].textContent || "").trim() === "Login") return true;
      }
      return false;
    }, { timeout: 90000 });
  } catch (e) { ready = false; }
  log("画面の準備:", ready);
  const hasForm = await page.evaluate(function () {
    return !!document.querySelector('input[name="password"]');
  });
  if (!hasForm) {
    const clicked = await page.evaluate(function () {
      const els = document.querySelectorAll("button, [role=button], a");
      for (let i = 0; i < els.length; i++) {
        if ((els[i].innerText || els[i].textContent || "").trim() === "Login") { els[i].click(); return true; }
      }
      return false;
    });
    log("Login ボタンをクリック:", clicked);
    try {
      await page.waitForSelector('input[name="password"]', { visible: true, timeout: 60000 });
    } catch (e) {
      log("STATE: ログイン画面に到達できませんでした（すでにログイン済みか、画面構成が変わった可能性）");
      const dump = await page.evaluate(function () {
        return { url: location.href, bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 600) };
      });
      log("URL:", dump.url);
      log("BODYTEXT:", dump.bodyText);
      await browser.close();
      return;
    }
    await sleep(1000);
    await page.type('input[name="email"]', email, { delay: 30 });
    await page.type('input[name="password"]', password, { delay: 30 });
    log("認証情報を入力しました。送信します");
    const submitted = await page.evaluate(function () {
      const pw = document.querySelector('input[name="password"]');
      let node = pw;
      for (let depth = 0; depth < 8 && node; depth++) {
        node = node.parentElement;
        if (!node) break;
        const btns = node.querySelectorAll("button, [role=button]");
        for (let i = 0; i < btns.length; i++) {
          if ((btns[i].innerText || btns[i].textContent || "").trim() === "Login") { btns[i].click(); return "button"; }
        }
      }
      return "none";
    });
    if (submitted === "none") {
      log("送信ボタンが見つからないため Enter で送信します");
      await page.keyboard.press("Enter");
    }
    await sleep(12000);
  } else {
    log("STATE: すでにログイン済みの可能性があります（フォームが最初から出ている）");
  }
  const state = await page.evaluate(function () {
    let loginBtn = false;
    const els = document.querySelectorAll("button, [role=button], a");
    for (let i = 0; i < els.length; i++) {
      if ((els[i].innerText || els[i].textContent || "").trim() === "Login") { loginBtn = true; break; }
    }
    return {
      url: location.href,
      hasEmailInput: !!document.querySelector('input[name="email"]'),
      hasLoginButton: loginBtn,
      bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 600)
    };
  });
  log("URL:", state.url);
  log("STATE: メール入力欄 =", state.hasEmailInput, "/ Loginボタン =", state.hasLoginButton, "（両方 false ならログイン成功の可能性大）");
  log("BODYTEXT:", state.bodyText);
  await browser.close();
  log("完了");
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
