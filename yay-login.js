// yay-login.js (v5 診断版2)
// Yay ウェブ版にサブ垢（メール）でログインするスクリプト（Swipterm / Node.js 用）
// 認証情報は ~/yay-login.txt（1行目: メールアドレス / 2行目: パスワード、権限600）から読む
// v5: ログインAPIのエラー本文と、送信データの「キー名だけ」（値は出さない）を記録する
// 使い方: xvfb-run -a node yay-login.js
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
  page.on("request", function (req) {
    const u = req.url();
    if (/login_with_email/i.test(u) && req.method() === "POST") {
      let keys = "(なし)";
      try {
        const pd = req.postData();
        if (pd) {
          try {
            keys = Object.keys(JSON.parse(pd)).join(",");
          } catch (e2) {
            keys = pd.split("&").map(function (kv) { return kv.split("=")[0]; }).join(",");
          }
        }
      } catch (e) { keys = "(取得失敗)"; }
      log("REQKEYS:", keys);
    }
  });
  page.on("response", async function (res) {
    const u = res.url();
    if (/login|auth|session|sign/i.test(u)) {
      log("NET:", res.status(), u.slice(0, 120));
      if (/login_with_email/i.test(u) && res.status() >= 400) {
        try {
          const t = await res.text();
          log("ERRBODY:", t.replace(/\s+/g, " ").slice(0, 500));
        } catch (e) { log("ERRBODY: (取得失敗)"); }
      }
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
  await page.type('input[name="email"]', email, { delay: 60 });
  await sleep(500);
  await page.type('input[name="password"]', password, { delay: 60 });
  const diag = await page.evaluate(function () {
    const em = document.querySelector('input[name="email"]');
    const pw = document.querySelector('input[name="password"]');
    return { emailLen: em ? em.value.length : -1, pwLen: pw ? pw.value.length : -1 };
  });
  log("入力確認: メール " + diag.emailLen + " 文字 / パスワード " + diag.pwLen + " 文字");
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
    return {
      url: location.href,
      hasEmailInput: !!document.querySelector('input[name="email"]'),
      hasLoginButton: loginBtn,
      bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 400)
    };
  });
  log("URL:", state.url);
  log("STATE: メール入力欄 =", state.hasEmailInput, "/ Loginボタン =", state.hasLoginButton, "（両方 false ならログイン成功の可能性大）");
  log("BODYTEXT:", state.bodyText);
  await browser.close();
  log("完了");
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
