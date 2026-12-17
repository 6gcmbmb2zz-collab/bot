// yay-login.js (v7: すでにログイン済みなら成功として終わる。画面が出ない時はサイトデータを消して開き直す)
// Yay ウェブ版にサブ垢（メール）でログインするスクリプト（Swipterm / Node.js 用）
// 認証情報は ~/yay-login.txt（1行目: メールアドレス / 2行目: パスワード、権限600）から読む
// v5: ログインAPIのエラー本文と、送信データの「キー名だけ」（値は出さない）を記録する
// 使い方: xvfb-run -a node yay-login.js
const fs = require("fs");
const puppeteer = require("puppeteer-core");
const { lightChromiumArgs, prepareBrowser, preparePage, closeBlankPages } = require("./yay-light");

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
    defaultViewport: { width: 800, height: 600, deviceScaleFactor: 0.5 },
    args: lightChromiumArgs(null)
  });
  await prepareBrowser(browser);
  const page = await browser.newPage();
  await preparePage(page);
  await closeBlankPages(browser, page);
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
  const LOGIN_TEXTS = ["Login", "Log in", "ログイン", "Sign in", "サインイン"];
  async function diagState(label) {
    try {
      const st = await page.evaluate(function () {
        const btns = [];
        const els = document.querySelectorAll("button, [role=button], a");
        for (let i = 0; i < els.length && btns.length < 20; i++) {
          const t = (els[i].innerText || els[i].textContent || "").trim().replace(/\s+/g, " ");
          if (t) btns.push(t.slice(0, 40));
        }
        return {
          url: location.href,
          hasEmail: !!document.querySelector('input[name="email"]'),
          hasPassword: !!document.querySelector('input[name="password"]'),
          buttons: btns,
          bodyText: (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 400)
        };
      });
      log(label, "URL:", st.url, "/ メール欄 =", st.hasEmail, "/ パスワード欄 =", st.hasPassword);
      log(label, "ボタン候補:", JSON.stringify(st.buttons));
      log(label, "BODYTEXT:", st.bodyText);
    } catch (e) { log(label, "診断取得失敗:", e.message); }
  }
  async function waitLoginScreen(timeoutMs) {
    try {
      await page.waitForFunction(function (texts) {
        if (document.querySelector('input[name="email"]')) return true;
        const els = document.querySelectorAll("button, [role=button], a");
        for (let i = 0; i < els.length; i++) {
          if (texts.indexOf((els[i].innerText || els[i].textContent || "").trim()) >= 0) return true;
        }
        return false;
      }, { timeout: timeoutMs }, LOGIN_TEXTS);
      return true;
    } catch (e) { return false; }
  }
  log("yay.space を開きます");
  await page.goto("https://yay.space/", { waitUntil: "domcontentloaded", timeout: 120000 });
  if (!(await waitLoginScreen(90000))) {
    log("画面の準備: タイムアウト");
    await diagState("DIAG1:");
    try {
      const client = await page.createCDPSession();
      await client.send("Network.clearBrowserCookies");
      await client.send("Storage.clearDataForOrigin", { origin: "https://yay.space", storageTypes: "all" });
      log("サイトデータを消去しました。開き直します");
    } catch (e) { log("サイトデータ消去失敗:", e.message); }
    await page.goto("https://yay.space/", { waitUntil: "domcontentloaded", timeout: 120000 });
    if (!(await waitLoginScreen(60000))) {
      log("画面の準備: 再試行もタイムアウト");
      await diagState("DIAG2:");
    }
  }
  const already = await page.evaluate(function () {
    const hasPw = !!document.querySelector('input[name="password"]');
    const hasEmail = !!document.querySelector('input[name="email"]');
    let loginBtn = false;
    const els = document.querySelectorAll("button, [role=button], a");
    for (let i = 0; i < els.length; i++) {
      const t = (els[i].innerText || els[i].textContent || "").trim();
      if (["Login", "Log in", "ログイン"].indexOf(t) >= 0) { loginBtn = true; break; }
    }
    return !hasPw && !hasEmail && !loginBtn;
  });
  if (already) {
    log("すでにログイン済みです。完了");
    await browser.close();
    return;
  }
  const hasForm = await page.evaluate(function () {
    return !!document.querySelector('input[name="password"]');
  });
  if (!hasForm) {
    const clicked = await page.evaluate(function (texts) {
      const els = document.querySelectorAll("button, [role=button], a");
      for (let i = 0; i < els.length; i++) {
        if (texts.indexOf((els[i].innerText || els[i].textContent || "").trim()) >= 0) { els[i].click(); return true; }
      }
      return false;
    }, LOGIN_TEXTS);
    log("Login ボタンをクリック:", clicked);
    await page.waitForSelector('input[name="password"]', { visible: true, timeout: 60000 });
    await sleep(1000);
  }
  await page.type('input[name="email"]', email, { delay: 15 });
  await sleep(500);
  await page.type('input[name="password"]', password, { delay: 15 });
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
        const t = (btns[i].innerText || btns[i].textContent || "").trim();
        if (["Login", "Log in", "ログイン", "Sign in", "サインイン"].indexOf(t) >= 0 && !btns[i].disabled) return btns[i];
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
  let state = null;
  for (let wait = 0; wait < 12; wait++) {
    await sleep(1000);
    try {
      state = await page.evaluate(function () {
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
    } catch (e) {
      continue; // 遷移中は次回ポーリングで確認する
    }
    if (!state.hasEmailInput && !state.hasLoginButton) {
      await sleep(1000); // セッション保存が終わるまで少し待つ
      break;
    }
  }
  if (!state) state = { url: page.url(), hasEmailInput: true, hasLoginButton: true, bodyText: "(遷移中のため確認できませんでした)" };
  log("URL:", state.url);
  log("STATE: メール入力欄 =", state.hasEmailInput, "/ Loginボタン =", state.hasLoginButton, "（両方 false ならログイン成功の可能性大）");
  log("BODYTEXT:", state.bodyText);
  await browser.close();
  if (state.hasEmailInput || state.hasLoginButton) {
    log("ログイン失敗の可能性があります（終了コード2）");
    process.exit(2);
  }
  log("完了");
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
