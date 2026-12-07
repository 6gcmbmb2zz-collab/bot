// yay-login.js (v3 診断版)
// Yay ウェブ版にサブ垢（メール）でログインするスクリプト（Swipterm / Node.js 用）
// 認証情報は ~/yay-login.txt（1行目: メールアドレス / 2行目: パスワード、権限600）から読む
// v3: 送信ボタンの状態・ログイン通信のHTTPステータス・モーダル内テキストを記録する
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
  page.on("response", function (res) {
    const u = res.url();
    if (/login|auth|session|sign/i.test(u)) {
      log("NET:", res.status(), u.slice(0, 120));
    }
  });
  log("yay.space を開きます");
  await page.goto("https://yay.space/", { waitUntil: "domcontentloaded", timeout: 120000 });
  try {
    await page.waitForFunction(function () {
      if (document.querySelector('input[name="email"]')) return true;
      const els = document.querySelectorAll("button, [role=button], a");
      for (let i = 0; i < els.length; i++) {
        if ((els[i].innerText || els[i].textContent || "").trim() === "Login") return true;
      }
      return false;
    }, { timeout: 90000 });
  } catch (e) { log("画面の準備: タイムアウト"); }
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
    await page.waitForSelector('input[name="password"]', { visible: true, timeout: 60000 });
    await sleep(1000);
  }
  await page.type('input[name="email"]', email, { delay: 30 });
  await page.type('input[name="password"]', password, { delay: 30 });
  const diag = await page.evaluate(function () {
    const em = document.querySelector('input[name="email"]');
    const pw = document.querySelector('input[name="password"]');
    const out = { emailLen: em ? em.value.length : -1, pwLen: pw ? pw.value.length : -1, buttons: [] };
    let node = pw;
    for (let depth = 0; depth < 8 && node; depth++) {
      node = node.parentElement;
      if (!node) break;
      const btns = node.querySelectorAll("button, [role=button]");
      for (let i = 0; i < btns.length; i++) {
        out.buttons.push({
          text: (btns[i].innerText || btns[i].textContent || "").trim().slice(0, 30),
          type: btns[i].type || "",
          disabled: !!btns[i].disabled
        });
      }
      if (out.buttons.length) break;
    }
    return out;
  });
  log("入力確認: メール " + diag.emailLen + " 文字 / パスワード " + diag.pwLen + " 文字");
  log("フォーム内ボタン:", JSON.stringify(diag.buttons));
  log("送信します");
  const btnHandle = await page.evaluateHandle(function () {
    const pw = document.querySelector('input[name="password"]');
    let node = pw;
    for (let depth = 0; depth < 8 && node; depth++) {
      node = node.parentElement;
      if (!node) break;
      const btns = node.querySelectorAll("button, [role=button]");
      for (let i = 0; i < btns.length; i++) {
        if ((btns[i].innerText || btns[i].textContent || "").trim() === "Login" && !btns[i].disabled) return btns[i];
      }
    }
    return null;
  });
  const btnEl = btnHandle && btnHandle.asElement ? btnHandle.asElement() : null;
  if (btnEl) {
    await btnEl.click();
    log("送信ボタンを実クリックしました");
  } else {
    log("有効な送信ボタンが無いため Enter で送信します");
    await page.keyboard.press("Enter");
  }
  await sleep(12000);
  const state = await page.evaluate(function () {
    let loginBtn = false;
    const els = document.querySelectorAll("button, [role=button], a");
    for (let i = 0; i < els.length; i++) {
      if ((els[i].innerText || els[i].textContent || "").trim() === "Login") { loginBtn = true; break; }
    }
    let modalText = "";
    const dlg = document.querySelector('[role=dialog]');
    if (dlg) modalText = (dlg.innerText || "").trim().replace(/\s+/g, " ").slice(0, 1000);
    if (!modalText) {
      const pw = document.querySelector('input[name="password"]');
      if (pw) {
        let node = pw;
        for (let d = 0; d < 6 && node; d++) node = node.parentElement;
        if (node) modalText = (node.innerText || "").trim().replace(/\s+/g, " ").slice(0, 1000);
      }
    }
    return {
      url: location.href,
      hasEmailInput: !!document.querySelector('input[name="email"]'),
      hasLoginButton: loginBtn,
      modalText: modalText,
      bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 400)
    };
  });
  log("URL:", state.url);
  log("STATE: メール入力欄 =", state.hasEmailInput, "/ Loginボタン =", state.hasLoginButton);
  log("MODALTEXT:", state.modalText || "(なし)");
  log("BODYTEXT:", state.bodyText);
  await browser.close();
  log("完了");
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
