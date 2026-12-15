// yay-recon.js
// Yay ウェブ版のログイン画面の構造を調べるための偵察スクリプト（Swipterm / Node.js 用）
// 使い方: node archive/yay-recon.js
// 開いたページの URL・入力欄・ボタン・リンクを一覧にして標準出力に出す（ログインはしない）
const puppeteer = require("puppeteer-core");

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toLocaleTimeString(), a.join(" "));
}

(async function () {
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
  await sleep(10000);
  const info = await page.evaluate(function () {
    function txt(el) { return (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50); }
    const out = { url: location.href, title: document.title, inputs: [], buttons: [], links: [] };
    document.querySelectorAll("input").forEach(function (el) {
      out.inputs.push({ type: el.type, name: el.name || "", id: el.id || "", placeholder: el.placeholder || "", autocomplete: el.autocomplete || "" });
    });
    document.querySelectorAll("button, [role=button]").forEach(function (el) {
      const t = txt(el);
      if (t) out.buttons.push(t);
    });
    document.querySelectorAll("a").forEach(function (el) {
      const t = txt(el);
      if (t) out.links.push({ text: t, href: el.getAttribute("href") || "" });
    });
    out.bodyText = (document.body.innerText || "").trim().replace(/\s+/g, " ").slice(0, 600);
    return out;
  });
  log("URL:", info.url);
  log("TITLE:", info.title);
  log("INPUTS:", JSON.stringify(info.inputs));
  log("BUTTONS:", JSON.stringify(info.buttons.slice(0, 40)));
  log("LINKS:", JSON.stringify(info.links.slice(0, 40)));
  log("BODYTEXT:", info.bodyText);
  await browser.close();
  log("偵察完了");
})().catch(function (e) { console.error("ERROR:", e.message); process.exit(1); });
