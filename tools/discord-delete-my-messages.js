// ブックマ起動対応: 2回目以降のタップはパネルを再表示するだけ
if (window.__dmdBooted) {
  var p = document.getElementById("dmd-panel");
  if (p) { p.style.display = "block"; var m = document.getElementById("dmd-mini"); if (m) m.style.display = "none"; }
} else {
window.__dmdBooted = true;
// =====================================
// 自分のメッセージ全削除スクリプト v2 (Undiscord方式・動きつきUI版)
// 対象: 入っている全サーバー + 全DM で自分が送ったメッセージ
// 除外: サーバー 1544342365068722276 は丸ごとスキップ
// 使い方: discord.com/channels/@me を開いてコンソールに貼る
//   → 先頭の MY_TOKEN の "" の中に自分のトークンを貼ってから実行
//   → 画面右上にパネルが出て、自動で件数を数える
//   → 数え終わったらパネルの「削除スタート」を押す（コンソールで startDelete() でもOK）
//   → 止める時はパネルの「ストップ」か stopDelete()
// ※トークンはアカウントそのもの。チャットに送ったりスクショに写さないで
// =====================================
var EXCLUDE_ID = "1544342365068722276";
var DELETE_DELAY = 1500; // 1件ごとの間隔(ms) 短くしすぎると制限かかる
var MY_TOKEN = ""; // ← ここに自分のトークンを貼る
var token = null;
var myId = null;
var targets = [];
var STOP = false;
var TOTAL = 0;
var DELETED = 0;
var COUNTED = false;
var RUNNING = false;

function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }

// ---------- UI（パネル・トースト・プログレスリング） ----------
var panel = null, statusEl = null, listEl = null, ringFg = null, ringText = null, startBtn = null, stopBtn = null, toastBox = null, miniBtn = null;
var RING_C = 163.36; // 円周 (r=26)

function uiBuild(){
  if (document.getElementById("dmd-panel")) return;
  var style = document.createElement("style");
  style.textContent =
    "@keyframes dmdShake{0%,100%{transform:translateX(0)}20%{transform:translateX(-7px)}40%{transform:translateX(7px)}60%{transform:translateX(-4px)}80%{transform:translateX(4px)}}" +
    "@keyframes dmdShimmer{0%{opacity:.35}50%{opacity:.9}100%{opacity:.35}}" +
    "@keyframes dmdPop{0%{transform:scale(.4)}60%{transform:scale(1.25)}100%{transform:scale(1)}}" +
    "@keyframes dmdToastIn{from{transform:translateY(16px);opacity:0}to{transform:translateY(0);opacity:1}}" +
    "@keyframes dmdSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}" +
    "#dmd-panel{position:fixed;top:64px;right:14px;width:302px;background:rgba(24,24,28,.96);color:#fff;border-radius:14px;z-index:999999;font-family:sans-serif;box-shadow:0 10px 34px rgba(0,0,0,.5);overflow:hidden}" +
    "#dmd-panel.shake{animation:dmdShake .4s}" +
    "#dmd-head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:rgba(255,255,255,.07);cursor:move;user-select:none;-webkit-user-select:none}" +
    "#dmd-head b{font-size:13px}" +
    "#dmd-close{background:none;border:none;color:#fff;font-size:15px;cursor:pointer;padding:2px 6px}" +
    "#dmd-body{padding:12px}" +
    "#dmd-ringwrap{display:flex;align-items:center;gap:12px}" +
    "#dmd-ringbox{position:relative;width:64px;height:64px;flex:none}" +
    "#dmd-ringbox svg{transform:rotate(-90deg)}" +
    "#dmd-ringbox.spin svg{animation:dmdSpin 1.1s linear infinite}" +
    "#dmd-ringtext{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:bold}" +
    "#dmd-ringtext.pop{animation:dmdPop .45s}" +
    "#dmd-status{font-size:12.5px;line-height:1.55;word-break:break-all}" +
    "#dmd-list{margin-top:10px;max-height:168px;overflow-y:auto;font-size:12px}" +
    ".dmd-row{display:flex;justify-content:space-between;gap:8px;padding:4px 6px;border-radius:6px;background:rgba(255,255,255,.05);margin-bottom:4px}" +
    ".dmd-row .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    ".dmd-row .ct{flex:none;color:#b9c4ff}" +
    ".dmd-row.counting .ct{animation:dmdShimmer 1s infinite}" +
    ".dmd-row .ck{color:#43b581;font-weight:bold;display:inline-block}" +
    ".dmd-row .ck.pop{animation:dmdPop .4s}" +
    "#dmd-btns{display:flex;gap:8px;margin-top:12px}" +
    ".dmd-btn{flex:1;border:none;border-radius:9px;padding:11px 0;font-size:14px;font-weight:bold;color:#fff;cursor:pointer;position:relative;overflow:hidden;transition:transform .08s,opacity .2s}" +
    ".dmd-btn:active{transform:scale(.93)}" +
    ".dmd-btn:disabled{opacity:.35;cursor:default}" +
    "#dmd-start{background:#5865f2}" +
    "#dmd-stop{background:#ed4245}" +
    ".dmd-ripple{position:absolute;border-radius:50%;background:rgba(255,255,255,.55);transform:scale(0);pointer-events:none;animation:dmdRip .45s ease-out forwards}" +
    "@keyframes dmdRip{to{transform:scale(3.2);opacity:0}}" +
    "#dmd-toasts{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:1000000;display:flex;flex-direction:column;align-items:center;gap:6px}" +
    ".dmd-toast{background:rgba(20,20,24,.95);color:#fff;font-size:13px;font-family:sans-serif;padding:9px 16px;border-radius:20px;box-shadow:0 6px 20px rgba(0,0,0,.45);animation:dmdToastIn .25s ease-out;transition:opacity .3s}" +
    "#dmd-foot{margin-top:9px;text-align:right}" +
    "#dmd-tokclear{background:none;border:none;color:#9aa0a6;font-size:11px;cursor:pointer;text-decoration:underline;padding:2px}" +
    "#dmd-mini{position:fixed;top:64px;right:14px;width:46px;height:46px;border-radius:50%;background:#5865f2;color:#fff;border:none;font-size:20px;z-index:999999;cursor:pointer;box-shadow:0 8px 22px rgba(0,0,0,.45);display:none}";
  document.head.appendChild(style);

  panel = document.createElement("div");
  panel.id = "dmd-panel";
  panel.innerHTML =
    "<div id='dmd-head'><b>🗑 自分のメッセージ削除</b><button id='dmd-close'>✕</button></div>" +
    "<div id='dmd-body'>" +
      "<div id='dmd-ringwrap'>" +
        "<div id='dmd-ringbox'><svg width='64' height='64'>" +
          "<circle cx='32' cy='32' r='26' fill='none' stroke='rgba(255,255,255,.14)' stroke-width='7'/>" +
          "<circle id='dmd-ringfg' cx='32' cy='32' r='26' fill='none' stroke='#5865f2' stroke-width='7' stroke-linecap='round' stroke-dasharray='" + RING_C + "' stroke-dashoffset='" + RING_C + "'/>" +
        "</svg><div id='dmd-ringtext'>…</div></div>" +
        "<div id='dmd-status'>準備中…</div>" +
      "</div>" +
      "<div id='dmd-list'></div>" +
      "<div id='dmd-btns'><button class='dmd-btn' id='dmd-start' disabled>削除スタート</button><button class='dmd-btn' id='dmd-stop' disabled>ストップ</button></div>" +
      "<div id='dmd-foot'><button id='dmd-tokclear'>保存したトークンを消す</button></div>" +
    "</div>";
  document.body.appendChild(panel);

  toastBox = document.createElement("div");
  toastBox.id = "dmd-toasts";
  document.body.appendChild(toastBox);

  miniBtn = document.createElement("button");
  miniBtn.id = "dmd-mini";
  miniBtn.textContent = "🗑";
  document.body.appendChild(miniBtn);

  statusEl = document.getElementById("dmd-status");
  listEl = document.getElementById("dmd-list");
  ringFg = document.getElementById("dmd-ringfg");
  ringText = document.getElementById("dmd-ringtext");
  startBtn = document.getElementById("dmd-start");
  stopBtn = document.getElementById("dmd-stop");

  startBtn.addEventListener("click", function(e){ uiRipple(startBtn, e); startDelete(); });
  stopBtn.addEventListener("click", function(e){ uiRipple(stopBtn, e); stopDelete(); });
  document.getElementById("dmd-close").addEventListener("click", function(){
    panel.style.display = "none";
    miniBtn.style.display = "block";
  });
  miniBtn.addEventListener("click", function(){
    panel.style.display = "block";
    miniBtn.style.display = "none";
  });
  document.getElementById("dmd-tokclear").addEventListener("click", function(){
    try { localStorage.removeItem("dmd_token"); } catch(e) {}
    uiToast("保存したトークンを消したよ。次に使う時は入力し直してね");
  });
  uiDrag(panel, document.getElementById("dmd-head"));
}

function uiDrag(el, handle){
  var sx = 0, sy = 0, ox = 0, oy = 0, on = false;
  function down(x, y){
    on = true; sx = x; sy = y;
    var r = el.getBoundingClientRect();
    ox = r.left; oy = r.top;
    el.style.right = "auto";
    el.style.left = ox + "px";
    el.style.top = oy + "px";
  }
  function move(x, y){
    if (!on) return;
    el.style.left = (ox + x - sx) + "px";
    el.style.top = (oy + y - sy) + "px";
  }
  function up(){ on = false; }
  handle.addEventListener("mousedown", function(e){ down(e.clientX, e.clientY); });
  document.addEventListener("mousemove", function(e){ move(e.clientX, e.clientY); });
  document.addEventListener("mouseup", up);
  handle.addEventListener("touchstart", function(e){ var t = e.touches[0]; down(t.clientX, t.clientY); }, { passive: true });
  document.addEventListener("touchmove", function(e){ var t = e.touches[0]; move(t.clientX, t.clientY); }, { passive: true });
  document.addEventListener("touchend", up);
}

function uiRipple(btn, e){
  var r = btn.getBoundingClientRect();
  var d = Math.max(r.width, r.height);
  var s = document.createElement("span");
  s.className = "dmd-ripple";
  s.style.width = s.style.height = d + "px";
  var x = (e && e.clientX) ? e.clientX - r.left - d / 2 : r.width / 2 - d / 2;
  var y = (e && e.clientY) ? e.clientY - r.top - d / 2 : r.height / 2 - d / 2;
  s.style.left = x + "px";
  s.style.top = y + "px";
  btn.appendChild(s);
  setTimeout(function(){ s.remove(); }, 500);
}

function uiToast(msg){
  if (!toastBox) return;
  var t = document.createElement("div");
  t.className = "dmd-toast";
  t.textContent = msg;
  toastBox.appendChild(t);
  setTimeout(function(){ t.style.opacity = "0"; }, 2400);
  setTimeout(function(){ t.remove(); }, 2800);
}

function uiShake(){
  if (!panel) return;
  panel.classList.remove("shake");
  void panel.offsetWidth;
  panel.classList.add("shake");
}

function uiStatus(html){
  if (statusEl) statusEl.innerHTML = html;
}

function uiRing(pct, text, spin){
  var box = document.getElementById("dmd-ringbox");
  if (box) box.className = spin ? "spin" : "";
  if (ringFg){
    ringFg.style.strokeDashoffset = String(RING_C * (1 - pct));
    ringFg.style.stroke = pct >= 1 ? "#43b581" : "#5865f2";
  }
  if (ringText) ringText.textContent = text;
}

function uiRowAdd(t){
  if (!listEl) return null;
  var row = document.createElement("div");
  row.className = "dmd-row counting";
  row.innerHTML = "<span class='nm'></span><span class='ct'>数えています…</span>";
  row.querySelector(".nm").textContent = t.name;
  listEl.appendChild(row);
  return row;
}

function uiRowDone(row, count){
  if (!row) return;
  row.classList.remove("counting");
  row.querySelector(".ct").innerHTML = "<span class='ck pop'>✓</span> " + count + "件";
}

function uiProgress(curName){
  var pct = TOTAL > 0 ? DELETED / TOTAL : 0;
  uiRing(pct, Math.floor(pct * 100) + "%", false);
  uiStatus("削除中: <b>" + curName + "</b><br>合計 " + DELETED + " / 約" + TOTAL + "件");
}

function uiReady(){
  uiRing(0, "0%", false);
  var mins = Math.ceil(TOTAL * DELETE_DELAY / 60000);
  uiStatus("数え終わったよ<br>合計 約<b>" + TOTAL + "件</b> / 目安 約" + mins + "分<br>よければ「削除スタート」を押してね");
  if (startBtn) startBtn.disabled = false;
  uiToast("件数の確認が終わったよ（約" + TOTAL + "件）");
}

function uiDone(grand){
  uiRing(1, "✓", false);
  if (ringText){ ringText.classList.remove("pop"); void ringText.offsetWidth; ringText.classList.add("pop"); }
  uiStatus("🎉 全部終わりました<br>合計 <b>" + grand + "件</b> 削除したよ");
  if (startBtn) startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = true;
  uiToast("削除が完了したよ（" + grand + "件）");
}

// ---------- 本体（削除ロジックは前と同じ） ----------
function api(path, method){
  return fetch("https://discord.com/api/v9" + path, {
    method: method || "GET",
    headers: { "Authorization": token }
  }).then(function(res){
    if (res.status === 429){
      return res.json().then(function(j){
        var wait = Math.ceil(j.retry_after || 5) * 1000 + 500;
        console.log("⏳ レート制限。" + Math.ceil(wait / 1000) + "秒待ちます");
        uiStatus("⏳ レート制限中… " + Math.ceil(wait / 1000) + "秒待ちます");
        return sleep(wait).then(function(){ return api(path, method); });
      });
    }
    if (res.status === 204) return null;
    return res.json().catch(function(){ return null; });
  });
}

function searchOnce(t){
  return api(t.searchPath + "?author_id=" + myId + "&limit=25").then(function(j){
    if (!j || !j.messages) return { total: 0, hits: [] };
    var hits = [];
    j.messages.forEach(function(group){
      group.forEach(function(msg){
        if (msg.hit && msg.author && msg.author.id === myId) hits.push(msg);
      });
    });
    return { total: j.total_results || 0, hits: hits };
  });
}

function deleteTarget(t){
  var seen = {};
  var deleted = 0;
  var retries = 0;
  function loop(){
    if (STOP) return Promise.resolve(deleted);
    return searchOnce(t).then(function(r){
      var fresh = [];
      r.hits.forEach(function(m){ if (!seen[m.id]) fresh.push(m); });
      if (fresh.length === 0){
        if (r.total > 0 && retries < 3){
          retries++;
          return sleep(4000).then(loop);
        }
        return deleted;
      }
      retries = 0;
      var chain = Promise.resolve();
      fresh.forEach(function(m){
        chain = chain.then(function(){
          if (STOP) return;
          seen[m.id] = true;
          return api("/channels/" + m.channel_id + "/messages/" + m.id, "DELETE").then(function(res){
            if (res && res.code){
              console.log("⚠️ 削除失敗: " + (res.message || res.code));
            } else {
              deleted++;
              DELETED++;
              console.log("🗑 " + t.name + " : " + deleted + "件目");
              uiProgress(t.name);
            }
            return sleep(DELETE_DELAY);
          });
        });
      });
      return chain.then(loop);
    });
  }
  return loop();
}

function startDelete(){
  if (RUNNING) return;
  if (!COUNTED){
    uiShake();
    uiToast("まだ件数を数えている途中だよ");
    return;
  }
  STOP = false;
  RUNNING = true;
  if (startBtn) startBtn.disabled = true;
  if (stopBtn) stopBtn.disabled = false;
  uiToast("削除をスタートしたよ");
  var grand = 0;
  var chain = Promise.resolve();
  targets.forEach(function(t){
    chain = chain.then(function(){
      if (STOP) return;
      console.log("🚀 開始: " + t.name);
      uiStatus("削除中: <b>" + t.name + "</b>");
      return deleteTarget(t).then(function(n){
        grand += n;
        console.log("✔ 完了: " + t.name + " (" + n + "件) 累計 " + grand + "件");
      });
    });
  });
  return chain.then(function(){
    RUNNING = false;
    if (STOP){
      uiStatus("🛑 止めたよ（ここまで " + grand + "件削除）");
      if (stopBtn) stopBtn.disabled = true;
      uiToast("ストップしたよ");
    } else {
      console.log("🎉 全部終わりました。合計 " + grand + "件削除");
      uiDone(grand);
    }
  });
}

function stopDelete(){
  STOP = true;
  console.log("🛑 次の区切りで止まります");
}

function prepare(){
  uiBuild();
  uiRing(0, "…", true);
  uiStatus("トークンを確認中…");
  token = (typeof MY_TOKEN !== "undefined" && MY_TOKEN) ? MY_TOKEN : null;
  if (!token){
    try { token = localStorage.getItem("dmd_token"); } catch(e) { token = null; }
  }
  if (!token){
    try { token = prompt("Discordトークンを貼ってください（このブラウザに保存され、次回から入力不要になります）"); } catch(e) { token = null; }
    if (token){ try { localStorage.setItem("dmd_token", token); } catch(e) {} }
  }
  if (!token){
    console.log("❌ トークン未入力です。スクリプト先頭の MY_TOKEN = \"\" の \"\" の中に自分のトークンを貼ってから、もう一度実行してね");
    uiStatus("❌ トークン未入力です<br>スクリプト先頭の MY_TOKEN の \"\" の中に貼ってから、もう一度実行してね");
    uiShake();
    return;
  }
  api("/users/@me").then(function(me){
    if (!me || !me.id){
      try { localStorage.removeItem("dmd_token"); } catch(e) {}
      uiStatus("❌ トークンが違うかも…保存したトークンを消したので、入れ直してみて");
      uiShake();
      console.log("❌ /users/@me が取れませんでした。トークンを確認してね");
      return;
    }
    myId = me.id;
    console.log("👤 自分: " + me.username + " (" + myId + ")");
    uiStatus("👤 " + me.username + " でログイン確認<br>サーバーとDMを集めています…");
    return api("/users/@me/guilds");
  }).then(function(guilds){
    if (!guilds) return;
    guilds.forEach(function(g){
      if (g.id === EXCLUDE_ID){
        console.log("⏭ 除外サーバー: " + g.name);
        return;
      }
      targets.push({ name: "鯖:" + g.name, searchPath: "/guilds/" + g.id + "/messages/search" });
    });
    return api("/users/@me/channels");
  }).then(function(dms){
    if (!dms) return;
    dms.forEach(function(c){
      if (c.id === EXCLUDE_ID) return;
      var label;
      if (c.type === 3){
        label = "グループDM:" + (c.name || "名前なし");
      } else {
        var names = [];
        (c.recipients || []).forEach(function(u){ names.push(u.username); });
        label = "DM:" + names.join(",");
      }
      targets.push({ name: label, searchPath: "/channels/" + c.id + "/messages/search" });
    });
    console.log("📋 対象 " + targets.length + " 件の件数を数えます…");
    uiStatus("📋 対象 " + targets.length + " 件の件数を数えています…");
    var total = 0;
    var chain = Promise.resolve();
    targets.forEach(function(t){
      chain = chain.then(function(){
        var row = uiRowAdd(t);
        return searchOnce(t).then(function(r){
          total += r.total;
          uiRowDone(row, r.total);
          console.log("・" + t.name + " : " + r.total + "件");
          return sleep(350);
        });
      });
    });
    return chain.then(function(){
      TOTAL = total;
      COUNTED = true;
      console.log("✅ 合計 約" + total + "件 (Discordの検索インデックス基準)");
      console.log("⏱ 目安: " + total + "件 × " + (DELETE_DELAY / 1000) + "秒 = 約" + Math.ceil(total * DELETE_DELAY / 60000) + "分");
      console.log("▶ 削除を始めるには startDelete() と入力してEnter（パネルのボタンでもOK）");
      console.log("🛑 途中で止める時は stopDelete()");
      uiReady();
    });
  }).catch(function(e){
    console.log("❌ エラー", e);
    uiStatus("❌ エラーが出たよ。コンソールを見てみて");
    uiShake();
  });
}

prepare();

}
