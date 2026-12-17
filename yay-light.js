// yay-light.js — Yay通話枠に入るためだけにChromiumを軽くする共通設定
// 映像・画像・フォント・通知・計測系は止めるが、ログイン/入室/再接続に必要な
// document・script・stylesheet・XHR/fetch・WebSocket・WebRTCは止めない。
const CAPTCHA_RE = /(recaptcha|hcaptcha|turnstile|captcha)/i;
const BLOCKED_TYPES = new Set(["image", "media", "font", "manifest"]);
const TELEMETRY_HOSTS = [
  "google-analytics.com",
  "googletagmanager.com",
  "doubleclick.net",
  "connect.facebook.net",
  "hotjar.com",
  "segment.io",
  "mixpanel.com",
  "amplitude.com",
  "fullstory.com",
  "logrocket.io",
  "clarity.ms",
  "newrelic.com",
  "datadoghq.com",
  "intercom.io",
  "crisp.chat",
  "tawk.to",
  "sentry.io",
];

function lightChromiumArgs(musicFile) {
  const args = [
    "--no-sandbox",
    "--no-zygote",
    "--disable-gpu",
    "--disable-gpu-compositing",
    "--disable-gpu-rasterization",
    "--disable-accelerated-2d-canvas",
    "--disable-accelerated-video-decode",
    "--disable-accelerated-video-encode",
    "--disable-gpu-shader-disk-cache",
    "--window-size=800,600",
    "--force-device-scale-factor=0.5",
    "--hide-scrollbars",
    "--lang=ja-JP",
    "--disable-blink-features=AutomationControlled",

    // 通話に必要なマイクだけは従来どおり維持する。
    // --mute-audio はスピーカー出力側だけを止め、マイク送信は止めない。
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",

    // 描画・アニメーションを最小化する。レイアウト自体は残すのでボタン位置は壊れない。
    "--force-prefers-reduced-motion",
    "--disable-threaded-animation",
    "--disable-threaded-scrolling",
    "--disable-smooth-scrolling",
    "--disable-composited-antialiasing",
    "--disable-lcd-text",
    "--disable-font-subpixel-positioning",
    "--disable-webgl",
    "--disable-3d-apis",

    // 不要なブラウザ機能・裏側通信・通知・計測を止める。
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-search-engine-choice-screen",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-component-extensions-with-background-pages",
    "--disable-sync",
    "--disable-translate",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-domain-reliability",
    "--disable-client-side-phishing-detection",
    "--safebrowsing-disable-auto-update",
    "--disable-notifications",
    "--disable-speech-api",
    "--disable-print-preview",
    "--disable-hang-monitor",
    "--disable-prompt-on-repost",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--no-crashpad",
    "--metrics-recording-only",
    "--disable-logging",
    "--log-level=3",
    "--password-store=basic",
    "--use-mock-keychain",
    "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,DialMediaRouteProvider,GlobalMediaControls,PictureInPicture,InterestFeedContentSuggestions,PrivacySandboxAdsAPIs,ShoppingList,WebOTP,IdleDetection,BackForwardCache",

    // キャッシュとレンダラ数を抑える。単一プロセス化は落ちやすいのでしない。
    "--disk-cache-size=4194304",
    "--media-cache-size=4194304",
    "--aggressive-cache-discard",
    "--disable-application-cache",
    "--process-per-site",
    "--renderer-process-limit=2",
  ];
  if (musicFile) args.push("--use-file-for-fake-audio-capture=" + musicFile);
  return args;
}

function shouldBlockRequest(url, resourceType) {
  const raw = String(url || "");
  if (/^(data|blob):/i.test(raw)) return false;
  let parsed;
  try { parsed = new URL(raw); } catch (e) { return false; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;

  const host = parsed.hostname.toLowerCase();
  if (TELEMETRY_HOSTS.some((h) => host === h || host.endsWith("." + h))) return true;

  // ログイン時の認証確認を壊さないため、captcha関係の画像・フォント等は通す。
  if (CAPTCHA_RE.test(host + parsed.pathname)) return false;
  return BLOCKED_TYPES.has(String(resourceType || "").toLowerCase());
}

async function preparePage(page) {
  if (!page) return page;
  if (page.__yayLightPreparePromise) return page.__yayLightPreparePromise;
  page.__yayLightPreparePromise = preparePageOnce(page);
  return page.__yayLightPreparePromise;
}

async function preparePageOnce(page) {

  try {
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 0.5 });
  } catch (e) { /* 既に閉じている等 */ }
  try {
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  } catch (e) { /* 古いChromiumでも継続 */ }

  try {
    await page.evaluateOnNewDocument(function () {
      if (/(recaptcha|hcaptcha|turnstile|captcha)/i.test(location.hostname + location.pathname)) return;
      function installStyle() {
        if (!document.documentElement || document.getElementById("yay-light-style")) return;
        const style = document.createElement("style");
        style.id = "yay-light-style";
        style.textContent = [
          "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}",
          "img,video,canvas,svg,picture{visibility:hidden!important}",
          "*{background-image:none!important}",
        ].join("\n");
        document.documentElement.appendChild(style);
      }
      installStyle();
      document.addEventListener("DOMContentLoaded", installStyle, { once: true });

      // 無音マイクの音声処理だけを切る。video指定やdeviceId等は元のままにし、
      // 失敗したら元のconstraintsで再試行するので入室条件は変えない。
      try {
        const md = navigator.mediaDevices;
        if (md && md.getUserMedia && !md.__yayLightWrapped) {
          const original = md.getUserMedia.bind(md);
          md.__yayLightWrapped = true;
          md.getUserMedia = function (constraints) {
            try {
              if (constraints && constraints.audio) {
                const audio = constraints.audio === true ? {} : Object.assign({}, constraints.audio);
                audio.echoCancellation = false;
                audio.noiseSuppression = false;
                audio.autoGainControl = false;
                audio.channelCount = 1;
                const light = Object.assign({}, constraints, { audio });
                return original(light).catch(function () { return original(constraints); });
              }
            } catch (e) { /* 元の呼び出しへ戻す */ }
            return original(constraints);
          };
        }
      } catch (e) { /* getUserMediaが無い画面では何もしない */ }
    });
  } catch (e) { /* ページ遷移中でも継続 */ }

  // すでに読み込み済みの通話タブにも、次回遷移を待たず軽量CSSを当てる。
  try {
    await page.evaluate(function () {
      if (/(recaptcha|hcaptcha|turnstile|captcha)/i.test(location.hostname + location.pathname)) return;
      if (!document.documentElement || document.getElementById("yay-light-style")) return;
      const style = document.createElement("style");
      style.id = "yay-light-style";
      style.textContent = [
        "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}",
        "img,video,canvas,svg,picture{visibility:hidden!important}",
        "*{background-image:none!important}",
      ].join("\n");
      document.documentElement.appendChild(style);
    });
  } catch (e) { /* 遷移中ならevaluateOnNewDocument側で当たる */ }

  try {
    await page.setRequestInterception(true);
    page.on("request", function (req) {
      let block = false;
      try { block = shouldBlockRequest(req.url(), req.resourceType()); } catch (e) {}
      const action = block ? req.abort("blockedbyclient") : req.continue();
      if (action && action.catch) action.catch(function () {});
    });
  } catch (e) { /* 遮断できなくてもログイン/入室は継続 */ }
  return page;
}

async function prepareBrowser(browser) {
  if (!browser) return browser;
  if (browser.__yayLightPreparePromise) return browser.__yayLightPreparePromise;
  browser.__yayLightPreparePromise = prepareBrowserOnce(browser);
  return browser.__yayLightPreparePromise;
}

async function prepareBrowserOnce(browser) {
  browser.on("targetcreated", async function (target) {
    try {
      if (target.type() !== "page") return;
      const page = await target.page();
      if (page) await preparePage(page);
    } catch (e) { /* すぐ閉じたタブ等 */ }
  });
  try {
    const pages = await browser.pages();
    for (const page of pages) await preparePage(page);
  } catch (e) { /* 起動直後の競合でも継続 */ }
  return browser;
}

async function closeBlankPages(browser, keepPage) {
  try {
    const pages = await browser.pages();
    for (const page of pages) {
      if (page === keepPage) continue;
      let url = "";
      try { url = page.url(); } catch (e) {}
      if (url === "about:blank" || url === "") {
        try { await page.close(); } catch (e) {}
      }
    }
  } catch (e) { /* 継続 */ }
}

async function closeOtherPages(browser, keepPage) {
  try {
    const pages = await browser.pages();
    for (const page of pages) {
      if (page === keepPage) continue;
      try { await page.close(); } catch (e) {}
    }
  } catch (e) { /* 継続 */ }
}

if (require.main === module && process.argv.includes("--self-test")) {
  const args = lightChromiumArgs("/home/iphone/silent.wav");
  const cases = [
    [args.includes("--mute-audio"), "speaker muted"],
    [args.includes("--use-file-for-fake-audio-capture=/home/iphone/silent.wav"), "silent mic kept"],
    [args.includes("--use-fake-device-for-media-stream"), "fake mic kept"],
    [!args.includes("--single-process"), "single process rejected"],
    [shouldBlockRequest("https://yay.space/avatar.png", "image"), "image blocked"],
    [shouldBlockRequest("https://yay.space/movie.mp4", "media"), "media blocked"],
    [shouldBlockRequest("https://yay.space/font.woff2", "font"), "font blocked"],
    [!shouldBlockRequest("https://yay.space/app.js", "script"), "script allowed"],
    [!shouldBlockRequest("https://yay.space/app.css", "stylesheet"), "css allowed"],
    [!shouldBlockRequest("https://yay.space/api/login", "xhr"), "xhr allowed"],
    [!shouldBlockRequest("wss://call.yay.space/socket", "websocket"), "websocket allowed"],
    [!shouldBlockRequest("https://www.google.com/recaptcha/api2/bframe", "image"), "captcha allowed"],
    [shouldBlockRequest("https://www.google-analytics.com/collect", "xhr"), "analytics blocked"],
    [!shouldBlockRequest("data:image/png;base64,AAAA", "image"), "data image allowed"],
  ];
  const failed = cases.filter(([ok]) => !ok).map(([, name]) => name);
  if (failed.length) {
    console.error("yay-light self-test failed: " + failed.join(", "));
    process.exit(1);
  }
  console.log("yay-light self-test OK (" + cases.length + " cases)");
}

module.exports = {
  lightChromiumArgs,
  shouldBlockRequest,
  preparePage,
  prepareBrowser,
  closeBlankPages,
  closeOtherPages,
};
