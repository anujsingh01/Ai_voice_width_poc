/*
 * Prestige voice + text chat widget.
 *
 * Embed on any page:
 *   <script src="https://YOUR-SERVER/widget.js"
 *           data-server="https://YOUR-SERVER"
 *           data-title="Prestige Assistant"
 *           data-color="#c8102e"
 *           data-lang="en-IN" defer></script>
 */
(function () {
  // Not inside our own checkout frame (the store page there loads this script too).
  if (window.__prestigeChatLoaded || window.name === "prestige-chat-checkout") return;
  window.__prestigeChatLoaded = true;

  var script = document.currentScript || document.querySelector('script[src*="widget.js"]');
  var cfg = {
    server: (script && script.dataset.server) || (script ? new URL(script.src).origin : location.origin),
    title: (script && script.dataset.title) || "Prestige Assistant",
    color: (script && script.dataset.color) || "#c8102e",
    lang: (script && script.dataset.lang) || "en-IN",
    // Part of a browser voice's name to prefer. Chosen by ear on /voices.html:
    // Chrome's "Google हिन्दी". Browsers without it get their most natural voice.
    voice: (script && script.dataset.voice) || "Google हिन्दी",
    // Talking over the reply to interrupt it (data-talk-over="on"). Off by
    // default: the mic pauses while the assistant speaks, so it can never take
    // its own voice for the customer (real speakers garble the echo: "4" heard
    // as "four", "aluminium" as "aluminum"); the customer taps the mic to interrupt.
    talkOver: (script && script.dataset.talkOver === "on") || window.prestigeTalkOver === true,
    // With Scribe listening the mic stays on while it speaks (talk to interrupt),
    // unless data-talk-over="off": the device's echo cancellation, the
    // near-voice gate and the echo checks keep its own voice out.
    cloudTalkOver: !(script && script.dataset.talkOver === "off") && window.prestigeTalkOver !== false,

    greeting:
      (script && script.dataset.greeting) ||
      "Hi! I'm here to help you find the right Prestige product. Ask me anything, or tap the mic to talk.",
  };
  // The language the customer talks in. Chrome's recognizer hears one
  // language at a time (Indian English by default), so a Hindi or Tamil
  // speaker picks theirs here; it also sets the reply's language. "Auto":
  // Whisper, where the server has it, works out the language by itself.
  var LANGS = [
    { code: "auto", label: "Language: Auto", rec: "", name: "" },
    { code: "en", label: "English", rec: "en-IN", name: "english" },
    { code: "hi", label: "हिन्दी", rec: "hi-IN", name: "hindi" },
    { code: "bn", label: "বাংলা", rec: "bn-IN", name: "bengali" },
    { code: "ta", label: "தமிழ்", rec: "ta-IN", name: "tamil" },
    { code: "te", label: "తెలుగు", rec: "te-IN", name: "telugu" },
    { code: "mr", label: "मराठी", rec: "mr-IN", name: "marathi" },
    { code: "gu", label: "ગુજરાતી", rec: "gu-IN", name: "gujarati" },
    { code: "kn", label: "ಕನ್ನಡ", rec: "kn-IN", name: "kannada" },
    { code: "ml", label: "മലയാളം", rec: "ml-IN", name: "malayalam" },
  ];
  var LANG_KEY = "prestige-lang";
  var chosenLang = (function () { var c = "auto"; try { c = localStorage.getItem(LANG_KEY) || "auto"; } catch (e) {} return LANGS.filter(function (l) { return l.code === c; })[0] || LANGS[0]; })();
  var recLang = function () { return chosenLang.rec || cfg.lang; };
  var STORE_KEY = "prestige-chat-history";
  // Cart and checkout work only when the widget runs on the store itself; on
  // any other page (like the local demo) the product view links to the store.
  var onStore = /(^|\.)ttkprestige\.com$/.test(location.hostname);

  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var canListen = !!SR;
  // Whisper (phones) only needs the microphone; whether the server has it is known a moment later.
  var canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  var canSpeak = "speechSynthesis" in window;

  // ---------- DOM ----------
  var host = document.createElement("div");
  host.id = "prestige-chat";
  document.body.appendChild(host);
  var root = host.attachShadow({ mode: "open" });

  // ---------- tester mode ----------
  // Open the store (or the demo page) once with ?tester=Name: from then on, in
  // this browser, every answer is marked with that name in the answer log,
  // each answer gets 👍 / 👎, and a note can be typed (Add a note) or said in
  // a voice chat ("feedback, the price was wrong"). Notes never go to the
  // assistant. ?tester=off ends it. The review page and the daily report on
  // the Mac show them (AGENTS.md).
  var tester = (function () {
    try {
      var q = new URLSearchParams(location.search).get("tester");
      if (q !== null) {
        q = q.trim();
        if (!q || /^(off|end|stop|0)$/i.test(q)) localStorage.removeItem("prestige-chat-tester");
        else if (/^[\w .-]{1,30}$/.test(q)) localStorage.setItem("prestige-chat-tester", q);
      }
      return localStorage.getItem("prestige-chat-tester") || "";
    } catch (e) { return ""; }
  })();
  var TESTER_NOTE = /^\s*(?:tester\s+)?(?:(?:feedback|feed back|note)\b|फ़ीडबैक|फीडबैक|नोट)[\s,:.।\-–—]*/i;
  var noteTarget = null; // the answer the next typed or spoken words are a note on
  function isNote(text) { return !!tester && (!!noteTarget || TESTER_NOTE.test(text)); }

  root.innerHTML =
    "<style>" +
    ".tbar{display:flex;align-items:center;gap:8px;padding:6px 12px;font-size:11.5px;background:#fff4d6;color:#5a4500;border-bottom:1px solid #f0e0b0}.tbar b{font-weight:600}" +
    ".tbar button{margin-left:auto;border:1px solid #d9c27a;background:#fff;border-radius:12px;padding:3px 10px;font:inherit;font-size:11.5px;cursor:pointer;color:#5a4500}" +
    ".rate{display:flex;gap:6px;margin-top:8px}.rate button{border:1px solid #ddd;background:#fff;border-radius:12px;padding:2px 9px;font-size:13px;cursor:pointer;line-height:1.4}" +
    ".rate button.on{background:#fff4d6;border-color:#d9c27a}.rate button:disabled{cursor:default}.m.tnoted{opacity:.85;font-style:italic}" +
    ":host{--c:" + cfg.color + ";all:initial}" +
    "*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans',sans-serif}" +
    ".launcher{position:fixed;right:20px;bottom:20px;width:60px;height:60px;border-radius:50%;border:0;background:var(--c);color:#fff;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;z-index:2147483646;transition:transform .2s}" +
    ".launcher:hover{transform:scale(1.06)}" +
    ".nudge{position:fixed;right:20px;bottom:92px;max-width:260px;background:#fff;color:#1d1d1f;border-radius:14px;box-shadow:0 8px 28px rgba(0,0,0,.18);padding:11px 34px 11px 14px;font-size:13.5px;line-height:1.4;cursor:pointer;z-index:2147483646;display:none;animation:pop .2s ease-out}" +
    ".nudge.on{display:block}.nudge b{display:block;color:var(--c)}" +
    ".nudge .x{position:absolute;top:6px;right:6px;border:0;background:none;color:#888;cursor:pointer;padding:4px;display:flex}.nudge .x svg{width:14px;height:14px}" +
    ".launcher svg{width:28px;height:28px}" +
    ".panel{position:fixed;right:20px;bottom:92px;width:380px;max-width:calc(100vw - 32px);height:600px;max-height:calc(100vh - 120px);background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.22);display:none;flex-direction:column;overflow:hidden;z-index:2147483647;color:#1d1d1f}" +
    ".panel.open{display:flex;animation:pop .18s ease-out}" +
    ".panel.big{width:min(920px,calc(100vw - 40px));height:calc(100vh - 112px);max-height:none}" +
    ".body{flex:1;display:flex;min-height:0;position:relative}" +
    ".chat{flex:1;display:flex;flex-direction:column;min-width:0}" +
    ".pv{position:absolute;inset:0;background:#fff;display:none;flex-direction:column;z-index:3}" +
    ".pv.on{display:flex;animation:pop .15s ease-out}" +
    ".panel.big .pv{position:static;flex:0 0 46%;border-left:1px solid #eee;animation:none}" +
    ".pvbar{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #eee}" +
    ".back{border:0;background:#f0f0f2;color:#1d1d1f;border-radius:999px;padding:7px 12px;font-size:13px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:4px}" +
    ".back svg{width:16px;height:16px}.back:hover{background:#e6e6ea}" +
    ".pvbody{flex:1;overflow-y:auto;padding:14px 16px;font-size:13.5px;line-height:1.5;color:#1d1d1f}" +
    ".pvbody img.hero{width:100%;height:230px;object-fit:contain;display:block;margin-bottom:10px}" +
    ".pvbody h3{font-size:16px;line-height:1.3;margin:0 0 4px}.pvbody .cat{color:#777;font-size:12px;margin-bottom:8px}" +
    ".pvbody .price{font-size:20px;font-weight:700;margin:6px 0}.pvbody .price s{font-size:13px;color:#888;font-weight:400;margin-left:6px}" +
    ".pvbody .price em{font-style:normal;color:#1a7f37;font-size:13px;margin-left:6px}" +
    ".badge{display:inline-block;font-size:12px;font-weight:600;border-radius:6px;padding:2px 8px;background:#e7f6ec;color:#1a7f37}.badge.no{background:#fdecea;color:#b42318}" +
    ".pvbody h4{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#666;margin:16px 0 6px}" +
    ".pvbody ul{margin:0;padding-left:18px}.pvbody li{margin:2px 0}" +
    ".opts{display:flex;flex-wrap:wrap;gap:6px}.opt{border:1px solid #ddd;border-radius:8px;padding:6px 9px;font-size:12.5px}.opt b{display:block}.opt.no{opacity:.55}" +
    ".specs{width:100%;border-collapse:collapse;font-size:12.5px}.specs td{border-bottom:1px solid #f0f0f0;padding:5px 4px;vertical-align:top}.specs td:first-child{color:#666;width:42%}" +
    ".pvfoot{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #eee}.pvfoot:empty{display:none}" +
    ".panel.big .pv.wide{flex-basis:64%}.pv.wide .pvbody{padding:0;overflow:hidden}" +
    ".pvbody iframe{width:100%;height:100%;border:0;display:block;background:#fff}" +
    ".opt{background:#fff;cursor:pointer;color:#1d1d1f;text-align:left;font:inherit;font-size:12.5px}.opt:hover{border-color:var(--c)}" +
    ".opt.sel{border-color:var(--c);box-shadow:inset 0 0 0 1px var(--c);background:#fff5f6}.opt:disabled{cursor:default}" +
    ".qty{display:flex;align-items:center;gap:6px}.qty button{width:30px;height:30px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer;font-size:16px;color:#1d1d1f}" +
    ".qty span{min-width:24px;text-align:center;font-weight:600}.qty .rm{width:auto;border:0;color:#b42318;font-size:12.5px;margin-left:auto;padding:0 4px}" +
    ".ci{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid #f0f0f0}.ci img{width:64px;height:64px;object-fit:contain;flex-shrink:0}" +
    ".ci-m{flex:1;min-width:0}.ci-t{font-size:13px;line-height:1.3;font-weight:600}.ci-p{font-weight:700;margin:3px 0 6px}" +
    ".sub{display:flex;justify-content:space-between;font-size:15px;padding:12px 0 4px}" +
    ".empty{text-align:center;color:#555;padding:40px 10px}.empty b{display:block;font-size:15px;color:#1d1d1f;margin-bottom:4px}" +
    ".buy:disabled{opacity:.5;cursor:default}" +
    ".toast{position:absolute;left:50%;bottom:76px;transform:translateX(-50%) translateY(10px);background:#1d1d1f;color:#fff;font-size:13px;padding:8px 14px;border-radius:999px;opacity:0;pointer-events:none;transition:all .2s;z-index:5;white-space:nowrap;max-width:90%;overflow:hidden;text-overflow:ellipsis}" +
    ".toast.on{opacity:1;transform:translateX(-50%)}.toast.bad{background:#b42318}" +
    ".cartbtn{position:relative}.cartbtn .count{position:absolute;top:0;right:0;background:#fff;color:var(--c);font-size:10px;font-weight:700;border-radius:999px;min-width:16px;height:16px;line-height:16px;text-align:center;padding:0 3px}" +
    ".pvfoot button,.pvfoot a{flex:1;border-radius:999px;padding:10px 0;font-size:13.5px;font-weight:600;text-align:center;cursor:pointer;text-decoration:none}" +
    ".ask{border:1px solid var(--c);background:#fff;color:var(--c)}.buy{background:var(--c);color:#fff;border:0}" +
    "@keyframes pop{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}" +
    ".head{background:var(--c);color:#fff;padding:14px 16px;display:flex;align-items:center;gap:10px}" +
    ".avatar{width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-weight:700}" +
    // The language picker sits under the title; it must stay readable on a narrow phone header.
    ".who .lang{font:inherit;font-size:12px;color:#fff;background:rgba(255,255,255,.18);border:0;border-radius:6px;padding:1px 4px;margin-top:2px;cursor:pointer;max-width:100%}.who .lang option{color:#1d1d1f}" +
    ".who{flex:1;min-width:0;line-height:1.2}.who b,.who span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.who b{font-size:15px}.who span{font-size:12px;opacity:.85}" +
    ".icon{background:none;border:0;color:#fff;cursor:pointer;padding:5px;border-radius:8px;display:flex;flex-shrink:0}" +
    ".icon:hover{background:rgba(255,255,255,.15)}.icon svg{width:20px;height:20px}" +
    ".icon.off{opacity:.55}" +
    ".msgs{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;background:#f6f6f8}" +
    ".m{flex-shrink:0;max-width:85%;padding:10px 13px;border-radius:14px;font-size:14px;line-height:1.45;white-space:normal;word-wrap:break-word}" +
    ".m.bot{background:#fff;align-self:flex-start;border-bottom-left-radius:4px;box-shadow:0 1px 2px rgba(0,0,0,.06)}" +
    ".m.user{background:var(--c);color:#fff;align-self:flex-end;border-bottom-right-radius:4px}" +
    ".m a{color:var(--c);font-weight:600}.m.user a{color:#fff}" +
    ".m ul{margin:4px 0;padding-left:18px}.m p{margin:0 0 6px}.m p:last-child{margin:0}" +
    ".cards{display:flex;flex-shrink:0;gap:8px;overflow-x:auto;align-self:stretch;padding:2px 2px 6px;scroll-snap-type:x mandatory;margin-top:-2px}" +
    ".card{cursor:pointer;flex:0 0 150px;min-width:0;background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.1);overflow:hidden;display:flex;flex-direction:column;text-decoration:none;color:#1d1d1f;scroll-snap-align:start}" +
    ".card:only-child{flex-basis:200px}" +
    ".card img{width:100%;height:110px;object-fit:contain;background:#fff;padding:6px}" +
    ".card .noimg{height:110px;margin:6px;border-radius:8px;background:#f4f4f5;color:#8a8a8e;font-size:11.5px;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 8px}" +
    ".card .t{font-size:12.5px;line-height:1.3;padding:0 10px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:33px}" +
    ".card .p{padding:6px 10px 0;font-size:14px;font-weight:700}.card .p s{color:#888;font-weight:400;font-size:12px;margin-left:4px}" +
    ".card .p em{color:#1a7f37;font-style:normal;font-size:12px;font-weight:600;margin-left:4px}" +
    ".card .oos{color:#b42318;font-size:12px;padding:2px 10px 0}" +
    ".card.best{position:relative;box-shadow:0 0 0 2px var(--c),0 2px 6px rgba(0,0,0,.12)}" +
    ".card .pick{position:absolute;top:6px;left:6px;background:var(--c);color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;animation:pk .5s ease-out}" +
    "@keyframes pk{0%{transform:scale(.4);opacity:0}70%{transform:scale(1.12)}100%{transform:none;opacity:1}}" +
    ".cmp{flex-shrink:0;align-self:stretch;background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.1);overflow-x:auto;margin-top:-4px}" +
    ".cmp table{border-collapse:collapse;width:100%;font-size:12px;line-height:1.3}" +
    ".cmp th,.cmp td{padding:6px 8px;text-align:left;border-bottom:1px solid #f0f0f2;vertical-align:top}.cmp tr:last-child td{border-bottom:0}" +
    ".cmp th{font-weight:600;font-size:11.5px;color:#444}.cmp td:first-child{color:#8a8a8e;white-space:nowrap}" +
    ".cmp .d{font-weight:600;color:#1d1d1f}.cmp .b{background:color-mix(in srgb,var(--c) 7%,#fff)}" +
    ".card .go{margin:8px 10px 10px;background:var(--c);color:#fff;border-radius:8px;text-align:center;font-size:12.5px;font-weight:600;padding:7px 0}" +
    ".typing span{display:inline-block;width:7px;height:7px;margin:0 2px;border-radius:50%;background:#aaa;animation:b 1s infinite}" +
    ".typing span:nth-child(2){animation-delay:.15s}.typing span:nth-child(3){animation-delay:.3s}" +
    "@keyframes b{0%,60%,100%{transform:none;opacity:.5}30%{transform:translateY(-4px);opacity:1}}" +
    ".verify{align-self:stretch;background:#fff;border-radius:12px;padding:12px;box-shadow:0 1px 2px rgba(0,0,0,.06);font-size:13px;flex-shrink:0}" +
    ".verify .vr{display:flex;gap:6px;margin-top:8px}.verify .cc{display:flex;align-items:center;padding:0 8px;border:1px solid #ddd;border-radius:8px;color:#555}" +
    ".verify input{flex:1;min-width:0;border:1px solid #ddd;border-radius:8px;padding:9px 10px;font:inherit;font-size:14px;outline:none}.verify input:focus{border-color:var(--c)}" +
    ".verify button{background:var(--c);color:#fff;border:0;border-radius:8px;padding:0 14px;font:inherit;font-weight:600;cursor:pointer}.verify button:disabled{opacity:.5;cursor:default}" +
    ".verify .err{color:#b42318;margin-top:6px}.verify .err:empty{display:none}.verify .note{color:#777;font-size:11.5px;margin-top:6px}" +
    ".verify .lnk{background:none;color:var(--c);padding:0;font-weight:600;margin-top:6px}" +
    ".chips{display:flex;flex-wrap:wrap;gap:6px;padding:0 16px 10px;background:#f6f6f8}" +
    ".chip{border:1px solid #ddd;background:#fff;border-radius:999px;padding:6px 11px;font-size:12.5px;cursor:pointer;color:#333}" +
    ".chip:hover{border-color:var(--c);color:var(--c)}" +
    ".bar{display:flex;gap:8px;padding:10px 12px;border-top:1px solid #eee;align-items:center;background:#fff}" +
    // The message box grows with the text up to 7 lines (20px each), then scrolls inside.
    ".bar textarea{flex:1;min-width:0;resize:none;border:1px solid #ddd;border-radius:20px;padding:9px 14px;font:inherit;font-size:14px;line-height:20px;height:40px;max-height:162px;overflow-y:hidden;outline:none;color:#1d1d1f;background:#fff;box-sizing:border-box}" +
    ".bar textarea:focus{border-color:var(--c)}" +
    ".bar{align-items:flex-end}.m.user{white-space:pre-wrap}" +
    ".round{width:40px;height:40px;border-radius:50%;border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0}" +
    ".round svg{width:20px;height:20px}" +
    ".send{background:var(--c);color:#fff}.send:disabled{opacity:.4;cursor:default}.send.stopnow{background:#2b2b2b;opacity:1;cursor:pointer}" +
    ".mic{background:#f0f0f2;color:#333;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;touch-action:manipulation}.mic.hold{transform:scale(1.15);box-shadow:0 0 0 6px rgba(200,16,46,.18)}.panel.voice .stage{cursor:pointer}" +
    ".mic.live{background:var(--c);color:#fff;animation:pulse 1.4s infinite}" +
    "@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(200,16,46,.45)}70%{box-shadow:0 0 0 12px rgba(200,16,46,0)}100%{box-shadow:0 0 0 0 rgba(200,16,46,0)}}" +
    ".status{font-size:12px;color:#666;text-align:center;padding:0 12px 8px;min-height:0;background:#fff}" +
    ".status:empty{display:none}" +
    // The cooker mascot: listen (whistle bobs), think (whistle spins, steam),
    // talk (lid moves like a mouth), yay (hops and whistles after a cart add).
    ".ck{overflow:visible;display:block}.ck .wh,.ck .lid,.ck .bd,.ck .eye{transform-box:fill-box}" +
    ".ck .wh,.ck .lid,.ck .bd{transform-origin:50% 100%}.ck .eye{transform-origin:50% 50%;animation:ckblink 4s infinite}" +
    ".ck .sm,.ck .rg{opacity:0;transform-box:fill-box;transform-origin:50% 50%}" +
    ".ck.listen .wh{animation:ckbob .6s ease-in-out infinite}.ck.listen .rg{animation:ckring 1.3s ease-out infinite}" +
    ".ck.think .wh{transform-origin:50% 50%;animation:ckspin .7s linear infinite}" +
    ".ck.think .sm{animation:ckpuff 1.4s ease-out infinite}.ck.think .s2{animation-delay:.45s}.ck.think .s3{animation-delay:.9s}" +
    ".ck.talk .lid{animation:cktalk .3s ease-in-out infinite alternate}" +
    // sync: the lid opens on each word the voice says (lidWord).
    ".ck.sync.word .lid{animation:ckword .24s ease-out}@keyframes ckword{35%{transform:translateY(-11%)}}" +
    ".ck.yay .bd{animation:ckhop .45s ease-in-out 3}.ck.yay .sm{animation:ckpuff 1s ease-out 3}.ck.yay .s2{animation-delay:.2s}.ck.yay .s3{animation-delay:.4s}" +
    "@keyframes ckbob{50%{transform:translateY(-12%) rotate(-8deg)}}@keyframes ckspin{to{transform:rotate(360deg)}}" +
    "@keyframes ckpuff{0%{opacity:.85;transform:translateY(0) scale(.6)}100%{opacity:0;transform:translateY(-160%) scale(1.5)}}" +
    "@keyframes cktalk{to{transform:translateY(-9%)}}@keyframes ckhop{50%{transform:translateY(-12%)}}" +
    "@keyframes ckblink{0%,93%,100%{transform:none}96%{transform:scaleY(.1)}}@keyframes ckring{0%{opacity:.7;transform:scale(.7)}100%{opacity:0;transform:scale(1.25)}}" +
    ".avatar{background:#fff;padding:2px}.avatar .ck{width:32px;height:32px}" +
    ".launcher .ck{width:40px;height:40px}" +
    ".thinking{display:flex;align-items:center;gap:8px;color:#777;font-size:12.5px}.thinking .ck{width:34px;height:34px}" +
    ".stage{display:none;align-items:center;justify-content:center;gap:12px;padding:8px 12px 4px;background:#fff;border-top:1px solid #eee}" +
    ".panel.voice .stage{display:flex}.stage .ck{width:74px;height:74px}.stage .ms{font-size:13px;color:#555;max-width:200px;line-height:1.35}" +
    ".panel.voice .status{display:none}" +
    // Size chips and add-to-cart on product cards.
    ".card .sz{display:flex;gap:4px;padding:6px 10px 0;overflow-x:auto;scrollbar-width:none}.card .sz::-webkit-scrollbar{display:none}" +
    ".card .sz button{flex-shrink:0;border:1px solid #ddd;background:#fff;border-radius:6px;padding:3px 6px;font:inherit;font-size:11.5px;cursor:pointer;color:#1d1d1f}" +
    ".card .sz button.sel{border-color:var(--c);box-shadow:inset 0 0 0 1px var(--c);background:#fff5f6;font-weight:600}.card .sz button.no{color:#999;text-decoration:line-through}" +
    "button.go{border:0;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;margin-top:auto}button.go:disabled{opacity:.5;cursor:default}" +
    ".card .go{margin-top:auto}.card .more{margin:-4px 10px 8px;font-size:11.5px;color:#777;text-align:center}" +
    "@media (prefers-reduced-motion:reduce){.ck *{animation:none!important}}" +
    ".cover{display:none}" +
    "@media (max-width:480px){.cover.on{display:block;position:fixed;left:0;right:0;top:-100vh;bottom:-100vh;background:#fff;z-index:2147483646}.panel,.panel.big{right:0;bottom:0;width:100vw;max-width:100vw;height:100%;max-height:100%;border-radius:0}.bar textarea{font-size:16px}.msgs{overscroll-behavior:contain}.launcher{right:16px;bottom:16px}.nudge{right:16px;bottom:86px}.launcher.open{display:none}.expand{display:none}.panel.big .pv{position:absolute;flex:none;border:0}}" +
    "</style>" +
    '<div class="nudge" role="button" tabindex="0"><span class="nt"><b>Welcome back!</b>Want to pick up our chat where we left off?</span>' +
    '<button class="x" aria-label="Dismiss">' + icon("close") + "</button></div>" +
    '<button class="launcher" aria-label="Open chat">' + cooker() + "</button>" +
    '<div class="cover"></div><div class="panel" role="dialog" aria-label="' + esc(cfg.title) + '">' +
    '<div class="head"><div class="avatar">' + cooker() + '</div><div class="who"><b>' + esc(cfg.title) + '</b><span><select class="lang" aria-label="Language" title="The language you speak">' + LANGS.map(function (l) { return '<option value="' + l.code + '">' + l.label + "</option>"; }).join("") + "</select></span></div>" +
    (canSpeak ? '<button class="icon speaker off" title="Read replies aloud" aria-label="Read replies aloud">' + icon("speaker") + "</button>" : "") +
    (onStore ? '<button class="icon cartbtn" title="Your cart" aria-label="Your cart">' + icon("cart") + '<span class="count" style="display:none">0</span></button>' : "") +
    '<button class="icon expand" title="Bigger window" aria-label="Bigger window">' + icon("expand") + "</button>" +
    '<button class="icon reset" title="New conversation" aria-label="New conversation">' + icon("reset") + "</button>" +
    '<button class="icon close" title="Close" aria-label="Close chat">' + icon("close") + "</button></div>" +
    '<div class="body"><div class="chat">' +
    (tester ? '<div class="tbar"><span>Tester: <b>' + esc(tester) + '</b> · this chat is recorded for testing</span><button type="button" class="tnote">Add a note</button></div>' : "") +
    '<div class="msgs" aria-live="polite"></div>' +
    '<div class="chips"></div>' +
    '<div class="stage">' + cooker() + '<div class="ms"></div></div>' +
    '<div class="status"></div>' +
    '<form class="bar">' +
    (canListen || canRecord ? '<button type="button" class="round mic" title="Talk to me" aria-label="Talk">' + icon("mic") + "</button>" : "") +
    '<textarea rows="1" placeholder="Type your question…" aria-label="Message" autocomplete="off"></textarea>' +
    '<button type="submit" class="round send" aria-label="Send" disabled>' + icon("send") + "</button>" +
    "</form></div>" +
    '<div class="pv" role="region" aria-label="Product details">' +
    '<div class="pvbar"><button class="back">' + icon("back") + "Back to chat</button></div>" +
    '<div class="pvbody"></div>' +
    '<div class="pvfoot"></div>' +
    '</div><div class="toast" role="status"></div></div></div>';

  var $ = function (s) { return root.querySelector(s); };
  var launcher = $(".launcher"), cover = $(".cover"), panel = $(".panel"), msgsEl = $(".msgs"), chipsEl = $(".chips");
  var form = $(".bar"), input = $(".bar textarea"), sendBtn = $(".send"), micBtn = $(".mic");
  var PLACEHOLDER = input.placeholder;
  if (tester) $(".tnote").onclick = function () { askNote(lastExchange(), voiceMode ? "Say your note…" : "Your note about the last answer…"); };
  // Fit the box to its text (up to 7 lines, then a scrollbar inside), whether
  // the customer typed it or the mic wrote it there.
  function fitInput() {
    input.style.height = "auto";
    var max = 162, h = Math.min(input.scrollHeight + 2, max);
    input.style.height = Math.max(40, h) + "px";
    input.style.overflowY = input.scrollHeight + 2 > max ? "auto" : "hidden";
  }
  (function () {
    var d = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
    Object.defineProperty(input, "value", { get: function () { return d.get.call(input); }, set: function (v) { d.set.call(input, v); fitInput(); }, configurable: true });
  })();
  // A computer: Enter sends, Shift+Enter starts a new line. A phone: Enter is a new line; the send button sends.
  input.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || MOBILE) return;
    e.preventDefault();
    if (input.value.trim() && !sendBtn.disabled) form.requestSubmit ? form.requestSubmit() : form.onsubmit(new Event("submit"));
  });
  var speakerBtn = $(".speaker"), statusEl = $(".status");
  var pv = $(".pv"), pvBody = $(".pvbody"), pvFoot = $(".pvfoot"), expandBtn = $(".expand"), nudge = $(".nudge");
  var langSel = $(".lang");
  if (langSel) {
    langSel.value = chosenLang.code;
    langSel.onchange = function () {
      chosenLang = LANGS.filter(function (l) { return l.code === langSel.value; })[0] || LANGS[0];
      try { localStorage.setItem(LANG_KEY, chosenLang.code); } catch (e) {}
      closeCloud();
      // Listening now: start again in the new language.
      if (voiceMode && listening && !current) { listening.cancel(); listen(); }
    };
  }
  var cartBtn = $(".cartbtn"), stageMsg = $(".stage .ms");


  // ---------- state ----------
  var history = load();
  var busy = false;
  var voiceMode = false; // hands-free conversation: listen -> answer -> speak -> listen
  var speakReplies = false;
  var recognition = null;
  var silentRetries = 0;
  var current = null; // the reply being fetched or spoken: { stop(), text() }
  var barge = null;   // the listener that lets the customer talk over a reply

  // The conversation is kept in localStorage for a week, so it's shared by every
  // tab of the store and still there when the shopper comes back another day.
  function load() {
    var keepMs = 7 * 24 * 3600 * 1000;
    try {
      var saved = JSON.parse(localStorage.getItem(STORE_KEY));
      if (saved && saved.at && Date.now() - saved.at < keepMs) {
        var msgs = saved.messages || [];
        // Back after a break: the earlier chat stays on screen, but the
        // assistant starts fresh, so an old topic doesn't steer a new question.
        if (Date.now() - saved.at > 15 * 60 * 1000) msgs.forEach(function (m) { m.old = true; });
        return msgs;
      }
    } catch (e) {}
    return [];
  }
  // The messages the assistant sees: this visit's conversation only.
  function context() {
    return history.filter(function (m) { return !m.old; });
  }
  // Open/big/product-view state, so the chat comes back as it was after the
  // shopper moves to another page of the store.
  var ui = (function () { try { return JSON.parse(sessionStorage.getItem(STORE_KEY + "-ui")) || {}; } catch (e) { return {}; } })();
  function saveUi() {
    try { sessionStorage.setItem(STORE_KEY + "-ui", JSON.stringify(ui)); } catch (e) {}
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ at: Date.now(), messages: history.slice(-30) })); } catch (e) {}
  }

  // ---------- pilot counts ----------
  // A random id per browser, so the report can count visitors, chat opens and
  // chats. No name, no message text; nothing that identifies the shopper.
  var visitor = (function () {
    try {
      var id = localStorage.getItem("prestige-chat-visitor");
      if (!id) {
        id = Math.random().toString(36).slice(2) + Date.now().toString(36);
        localStorage.setItem("prestige-chat-visitor", id);
      }
      return id;
    } catch (e) { return ""; }
  })();
  // Set once the shopper has confirmed a WhatsApp number (server/verify.js).
  var verified = (function () { try { return localStorage.getItem("prestige-chat-verified") || ""; } catch (e) { return ""; } })();
  // Each event once a visitor a day.
  function track(type) {
    if (!visitor) return;
    var key = "prestige-chat-" + type, today = new Date().toDateString();
    try { if (localStorage.getItem(key) === today) return; localStorage.setItem(key, today); } catch (e) { return; }
    fetch(cfg.server + "/api/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: type, visitor: visitor }),
      keepalive: true,
    }).catch(function () {});
  }
  track("view");
  // Each time: something added to the cart, or an order placed, from the chat.
  function count(type) {
    if (!visitor) return;
    fetch(cfg.server + "/api/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: type, visitor: visitor }),
      keepalive: true,
    }).catch(function () {});
  }

  // ---------- problems on the shopper's phone, for /review.html ----------
  // What went wrong in the browser (the mic blocked, a voice that wouldn't
  // play, the connection dropping, a script error), so a problem a tester or
  // customer hits can be found and fixed. No words; at most 30 a page, and the
  // same problem once a minute.
  var problemsSent = 0, lastProblem = {};
  function problem(what, detail) {
    try {
      detail = String(detail == null ? "" : detail).slice(0, 300);
      var key = what + "|" + detail, now = Date.now();
      if (!visitor || problemsSent >= 30 || now - (lastProblem[key] || 0) < 60000) return;
      lastProblem[key] = now; problemsSent++;
      fetch(cfg.server + "/api/event", {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ type: "problem", visitor: visitor, what: what, detail: detail, voice: voiceMode, stt: sttNow(), page: location.pathname.slice(0, 200) }),
      }).catch(function () {});
    } catch (e) {}
  }
  window.addEventListener("error", function (e) {
    if (e && /widget\.js/.test(e.filename || "")) problem("script_error", (e.message || "") + " (line " + e.lineno + ")");
  });

  // ---------- each voice turn, for the pilot report ----------
  // How long the customer waited from their last word to the first sound,
  // which listener heard them, whether they cut in, and flags for turns that
  // went wrong. Only flagged turns carry their words (the question and the
  // start of the reply), so failures can be read and fixed; the server keeps
  // those for 30 days, with phone numbers and e-mails taken out.
  var lastWordsAt = 0; // when Scribe last heard the customer's words (Date.now())
  // Tester feedback (tester mode, above): 👍 / 👎 / a note, with the question and answer it's about.
  function lastExchange() {
    for (var i = history.length - 1; i > 0; i--) if (history[i].role === "assistant" && history[i - 1].role === "user") return { q: history[i - 1].content, reply: history[i].content };
    return { q: "", reply: "" };
  }
  function sendFeedback(rating, note, ref) {
    ref = ref || lastExchange();
    if (!tester || !visitor) return;
    try {
      fetch(cfg.server + "/api/event", {
        method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ type: "feedback", visitor: visitor, tester: tester, rating: rating, note: note || "", q: String(ref.q || "").slice(0, 600), reply: String(ref.reply || "").slice(0, 1500), mode: voiceMode ? "voice" : "text", page: location.pathname.slice(0, 200) }),
      }).catch(function () {});
    } catch (e) {}
  }
  function askNote(ref, prompt) {
    noteTarget = ref;
    input.placeholder = prompt;
    if (!voiceMode) input.focus();
  }
  function rateRow(el, ref) {
    var row = document.createElement("div");
    row.className = "rate";
    row.innerHTML = '<button type="button" title="Good answer" aria-label="Good answer">👍</button><button type="button" title="Something was wrong" aria-label="Something was wrong">👎</button>';
    var up = row.children[0], down = row.children[1];
    up.onclick = function () { up.classList.add("on"); up.disabled = down.disabled = true; sendFeedback("up", "", ref); };
    down.onclick = function () {
      down.classList.add("on"); up.disabled = down.disabled = true;
      sendFeedback("down", "", ref);
      askNote(ref, voiceMode ? "Say what was wrong…" : "What was wrong with this answer?");
    };
    el.appendChild(row);
  }
  // The tester's words were a note, not a question: kept, never sent to the assistant.
  function takeNote(text, mode) {
    var note = text.replace(TESTER_NOTE, "").trim() || text.trim();
    sendFeedback("note", note, noteTarget);
    noteTarget = null;
    input.placeholder = PLACEHOLDER;
    bubble("user", "📝 " + note).classList.add("tnoted");
    bubble("assistant", "Noted, thank you.").classList.add("tnoted");
    if (mode === "voice") speak("Noted, thank you.", function () { if (voiceMode && !busy) listen(); });
  }

  function sttNow() { return useCloud() ? "scribe" : phoneMode() ? "whisper" : "chrome"; }
  // The interrupted answer as the assistant should remember it: only what was heard.
  function heardNote(heard) {
    return heard ? heard + " … [the customer interrupted me here; they heard only this much]" : "[the customer interrupted me before hearing my answer]";
  }
  // "No, I said...", "not that", "galat", "मैंने कहा": the last answer missed.
  var CORRECTION = /^\s*(no|nope|not that|nahi|nahin|nai)\b|\b(i said|i meant|i asked|maine kaha|mera matlab|galat|wrong|not what i)\b|नहीं|मैंने कहा|मेरा मतलब|गलत/i;
  function sendTurn(t) {
    var c = t.clock, flags = [];
    var a = words(t.said), b = words(t.prevAsked);
    if (a.length >= 2 && b.length) {
      var inB = {}, same = 0;
      b.forEach(function (x) { inB[x] = 1; });
      a.forEach(function (x) { if (inB[x]) same++; });
      if (same / Math.max(a.length, b.length) >= 0.7) flags.push("asked_again");
    }
    if (CORRECTION.test(t.said)) flags.push("correction");
    if (t.failed) flags.push("error");
    var wait = c.sound ? c.sound - (c.said || c.sent) : null;
    if (wait != null && wait > 4000) flags.push("slow");
    if (c.cutIn && c.sound && c.cutIn - c.sound < 3000) flags.push("cut_in_early");
    if (cloudOn && c.stt !== "scribe") flags.push("scribe_off");
    var body = {
      type: "turn", visitor: visitor, stt: c.stt, lang: heardLang || chosenLang.name || "",
      waitMs: c.said && c.sound ? c.sound - c.said : null, detectMs: c.said ? c.sent - c.said : null, replyMs: c.sound ? c.sound - c.sent : null,
      acked: !!t.acked, cutIn: !!c.cutIn, how: t.how, flags: flags,
    };
    if (flags.length) {
      body.asked = String(t.said).slice(0, 300); body.reply = String(t.reply || "").slice(0, 300);
      if (flags.indexOf("asked_again") >= 0 || flags.indexOf("correction") >= 0) { body.prevAsked = String(t.prevAsked).slice(0, 300); body.prevReply = String(t.prevReply).slice(0, 300); }
    }
    if (!visitor) return;
    fetch(cfg.server + "/api/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(function () {});
  }

  // ---------- rendering ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function md(text) {
    var out = [], list = null;
    esc(text).split(/\n/).forEach(function (line) {
      line = line
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
        .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">link</a>')
        .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
      var li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
      if (li) { (list = list || []).push("<li>" + li[1] + "</li>"); return; }
      if (list) { out.push("<ul>" + list.join("") + "</ul>"); list = null; }
      if (line.trim()) out.push("<p>" + line + "</p>");
    });
    if (list) out.push("<ul>" + list.join("") + "</ul>");
    return out.join("");
  }

  // New words scroll the chat only while the customer is at the bottom of it:
  // someone scrolled up to read an earlier answer stays where they are.
  var pinned = true;
  msgsEl.addEventListener("scroll", function () { pinned = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 60; }, { passive: true });
  function follow(force) {
    if (force) pinned = true;
    if (pinned) msgsEl.scrollTop = msgsEl.scrollHeight;
  }
  function bubble(role, text) {
    var el = document.createElement("div");
    el.className = "m " + (role === "user" ? "user" : "bot");
    el.innerHTML = role === "user" ? esc(text) : md(text);
    msgsEl.appendChild(el);
    follow(role === "user");
    return el;
  }

  var rupee = function (n) { return "₹" + Number(n).toLocaleString("en-IN"); };
  // Product cards. Tapping a card opens the product inside the chat. Cards with
  // sizes get size chips (opening on the size the reply recommended), and on
  // the store an Add to cart button that adds the chosen size straight away.
  function cards(list) {
    if (!list || !list.length) return;
    var row = document.createElement("div");
    row.className = "cards";
    list.forEach(function (c) {
      var card = document.createElement("div");
      card.className = "card";
      card.tabIndex = 0;
      card.setAttribute("role", "link");
      var sizes = c.v || null;
      var sel = !sizes ? -1 : c.pick >= 0 ? c.pick : Math.max(0, sizes.findIndex(function (v) { return v.s; }));
      // Off the store (the test site) the cart can't be reached from here, but the
      // replies say "tap Add to cart on the card", so the button is still there and
      // opens the product on the store, where Add to cart is one tap.
      var canAdd = onStore ? c.id : c.url;
      if (c.best) card.className += " best";
      card.innerHTML =
        (c.best ? '<span class="pick">My pick</span>' : "") +
        // Some store pages have no photo yet; keep the card's shape.
        (c.image ? '<img src="' + esc(c.image) + '" alt="" loading="lazy">' : '<div class="noimg">Photo not available</div>') +
        '<div class="t">' + esc(c.title) + '</div><div class="p"></div><div class="oos"></div>' +
        (sizes ? '<div class="sz">' + sizes.map(function (v, i) {
          return '<button type="button" data-i="' + i + '"' + (v.s ? "" : ' class="no" title="Out of stock"') + ">" + esc(v.l) + "</button>";
        }).join("") + "</div>" : "") +
        (canAdd ? '<button type="button" class="go">Add to cart</button><div class="more">Tap for details</div>' : '<div class="go">View product</div>');
      var go = card.querySelector("button.go");
      function refresh() {
        var v = sizes ? sizes[sel] : null;
        var price = v ? v.p : c.price, mrp = v ? v.m : c.mrp, stock = v ? v.s : c.inStock;
        card.querySelector(".p").innerHTML = price ? priceHtml(price, mrp, !v && c.from) : "Price on request";
        card.querySelector(".oos").textContent = stock ? "" : "Out of stock";
        card.querySelectorAll(".sz button").forEach(function (b) { b.classList.toggle("sel", +b.dataset.i === sel); });
        if (go) { go.disabled = !stock; go.textContent = stock ? "Add to cart" : "Out of stock"; }
      }
      card.querySelectorAll(".sz button").forEach(function (b) {
        b.onclick = function (e) { e.stopPropagation(); sel = +b.dataset.i; refresh(); };
      });
      if (go) go.onclick = function (e) {
        e.stopPropagation();
        if (!onStore) { window.open(c.url, "_blank", "noopener"); return; }
        if (go.dataset.added) return openCart();
        go.disabled = true;
        go.textContent = "Adding…";
        addToCart(c.id, 1, sizes ? sizes[sel].o : null)
          .then(function () { go.dataset.added = "1"; go.disabled = false; go.textContent = "View cart"; })
          .catch(function (err) { cartError(err); refresh(); });
      };
      // The details open on the size chosen on the card.
      var open = function () { openProduct(c.url, sizes ? sizes[sel].l : null); };
      card.onclick = open;
      card.onkeydown = function (e) { if (e.key === "Enter" && e.target === card) open(); };
      refresh();
      var img = card.querySelector("img");
      if (img) {
        img.onerror = function () { img.remove(); };
        img.onload = function () { follow(); };
      }
      row.appendChild(card);
    });
    msgsEl.appendChild(row);
    // Two or three products weighed against each other: what tells them apart.
    var rows = list[0].cmp, t = null;
    if (rows && rows.length) {
      t = document.createElement("div");
      t.className = "cmp";
      var col = function (i) { return list[i] && list[i].best ? ' class="b"' : ""; };
      t.innerHTML = "<table><tr><th></th>" + list.map(function (c, i) {
        return "<th" + col(i) + ">" + esc(shortName(c.title).replace(/^prestige\s+/i, "").split(" ").slice(0, 4).join(" ")) + "</th>";
      }).join("") + "</tr>" + rows.map(function (r) {
        return "<tr><td>" + esc(r[0]) + "</td>" + r[1].map(function (v, i) {
          var cls = [r[2] ? "d" : "", list[i] && list[i].best ? "b" : ""].filter(Boolean).join(" ");
          return "<td" + (cls ? ' class="' + cls + '"' : "") + ">" + (v ? esc(v) : "–") + "</td>";
        }).join("") + "</tr>";
      }).join("") + "</table>";
      msgsEl.appendChild(t);
    }
    follow();
    return t ? [row, t] : [row];
  }

  // ---------- side view: product, cart and checkout, all inside the chat ----------
  var shortName = function (t) { return t.split(/\s[|–-]\s|\s\||,|\(/)[0].trim().slice(0, 90); };
  function setBig(on) {
    panel.classList.toggle("big", on);
    if (expandBtn) expandBtn.innerHTML = icon(on ? "shrink" : "expand");
    ui.big = on; saveUi();
  }
  function openSide(kind) {
    pv.classList.add("on");
    pv.classList.toggle("wide", kind === "checkout");
    ui.side = kind; saveUi();
    pvBody.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
    pvFoot.innerHTML = "";
    if ((kind === "checkout" || window.innerWidth > 900) && !panel.classList.contains("big")) setBig(true);
  }
  function closeProduct() {
    pv.classList.remove("on", "wide");
    ui.product = null; ui.side = null; saveUi();
    input.focus();
  }
  var toastTimer;
  function toast(text, bad) {
    var t = $(".toast");
    t.textContent = text;
    t.className = "toast on" + (bad ? " bad" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = "toast"; }, 2600);
  }

  // The store's own cart, used through the same calls its pages use. This only
  // works when the widget runs on the store (same site, same cart cookie).
  var cart = {
    count: 0,
    formKey: function () {
      var m = document.cookie.match(/(?:^|;\s*)form_key=([^;]+)/);
      return m ? decodeURIComponent(m[1]) : "";
    },
    post: function (path, data) {
      var f = new FormData();
      Object.keys(data).forEach(function (k) { f.append(k, data[k]); });
      f.append("form_key", cart.formKey());
      return fetch(path, { method: "POST", body: f, headers: { "X-Requested-With": "XMLHttpRequest" }, credentials: "same-origin" })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); });
    },
    // The store refreshes its own cart right after a change, and the two
    // refreshes can block each other, so each try gets 8 s and up to 3 tries.
    fetchCart: function (tries) {
      var ac = window.AbortController ? new AbortController() : null;
      var timer = ac && setTimeout(function () { ac.abort(); }, 8000);
      return fetch("/customer/section/load/?sections=cart&force_new_section_timestamp=true&_=" + Date.now(), {
        headers: { "X-Requested-With": "XMLHttpRequest" }, credentials: "same-origin", signal: ac && ac.signal,
      }).then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).catch(function (e) {
        clearTimeout(timer);
        if (tries <= 1) throw e;
        return new Promise(function (ok) { setTimeout(ok, 700); }).then(function () { return cart.fetchCart(tries - 1); });
      });
    },
    // Prefer the store's own cart code: one request, and the store's header
    // cart icon updates at the same time. Fall back to asking directly.
    viaStore: function () {
      return new Promise(function (ok, bad) {
        if (!window.require || !window.require.defined || !window.require.defined("Magento_Customer/js/customer-data")) return bad(new Error("no store cart code"));
        var timer = setTimeout(function () { bad(new Error("timeout")); }, 25000);
        window.require(["Magento_Customer/js/customer-data"], function (cd) {
          cd.reload(["cart"], true)
            .done(function (d) { clearTimeout(timer); d && d.cart ? ok({ cart: d.cart }) : bad(new Error("empty")); })
            .fail(function () { clearTimeout(timer); bad(new Error("failed")); });
        });
      });
    },
    load: function () {
      return cart.viaStore().catch(function () { return cart.fetchCart(3); }).then(function (j) {
        cart.count = (j.cart && j.cart.summary_count) || 0;
        updateCartBadge();
        return j;
      });
    },
  };
  // Adds a product (and the chosen size's options) to the store's cart.
  function addToCart(productId, qty, options) {
    var data = { product: productId, qty: String(qty) };
    Object.keys(options || {}).forEach(function (a) { data["super_attribute[" + a + "]"] = options[a]; });
    return cart.post("/checkout/cart/add/", data).then(function (text) {
      // The store answers [] when it worked, or sends back a page link
      // (backUrl) when it couldn't add the item (e.g. just sold out).
      var j = {};
      try { j = JSON.parse(text); } catch (e) {}
      if (j && j.backUrl) throw new Error("not added");
      cart.count += qty;
      updateCartBadge();
      toast("Added to your cart");
      cheer();
      count("cart");
      setTimeout(function () { cart.load().catch(function () {}); }, 800);
    });
  }
  function cartError(e) {
    toast(e && e.message && e.message !== "not added" ? e.message : "Sorry, that didn't go into the cart. Please try again.", true);
  }
  function updateCartBadge() {
    if (!cartBtn) return;
    var b = cartBtn.querySelector(".count");
    b.textContent = cart.count > 9 ? "9+" : cart.count;
    b.style.display = cart.count ? "" : "none";
  }

  function openProduct(url, size) {
    openSide("product");
    ui.product = url; saveUi();
    fetch(cfg.server + "/api/product?url=" + encodeURIComponent(url))
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (p) { showProduct(p, size); })
      .catch(function () {
        pvBody.innerHTML = "<p>I couldn't load this product here. Please try again in a moment.</p>";
      });
  }
  var priceHtml = function (price, mrp, from) {
    if (!price) return "Price not listed";
    var off = mrp > price ? Math.round((1 - price / mrp) * 100) : 0;
    return (from ? "from " : "") + rupee(price) + (mrp > price ? "<s>" + rupee(mrp) + "</s><em>" + off + "% off</em>" : "");
  };
  function showProduct(p, size) {
    var multi = p.variants.length > 1;
    var chosen = multi ? p.variants.filter(function (v) { return v.label === size; })[0] || p.variants.filter(function (v) { return v.inStock; })[0] || null : null;
    var qty = 1;
    var h = "";
    if (p.image) h += '<img class="hero" src="' + esc(p.image) + '" alt="">';
    h += "<h3>" + esc(p.title) + "</h3>";
    if (p.category) h += '<div class="cat">' + esc(p.category) + "</div>";
    h += '<div class="price"></div><span class="badge"></span>';
    if (multi) {
      h += "<h4>Choose an option</h4><div class=\"opts\">" + p.variants.map(function (v, i) {
        return '<button type="button" class="opt' + (v.inStock ? "" : " no") + '" data-i="' + i + '"' + (v.inStock ? "" : " disabled") + "><b>" +
          esc(v.label) + "</b>" + (v.price ? rupee(v.price) : "") + (v.inStock ? "" : " · out of stock") + "</button>";
      }).join("") + "</div>";
    }
    if (onStore) h += '<h4>Quantity</h4><div class="qty"><button type="button" data-d="-1" aria-label="Less">−</button><span>1</span><button type="button" data-d="1" aria-label="More">+</button></div>';
    if (p.keyFeatures.length) h += "<h4>Key features</h4><ul>" + p.keyFeatures.slice(0, 10).map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("") + "</ul>";
    var specs = Object.keys(p.specs).filter(function (k) { return !/country of origin|model name/i.test(k); }).slice(0, 14);
    if (specs.length) h += '<h4>Specifications</h4><table class="specs">' + specs.map(function (k) { return "<tr><td>" + esc(k) + "</td><td>" + esc(p.specs[k]) + "</td></tr>"; }).join("") + "</table>";
    if (p.warranty) h += "<h4>Warranty</h4><p>" + esc(p.warranty) + "</p>";
    if (p.description) h += "<h4>About</h4><p>" + esc(p.description.length > 700 ? p.description.slice(0, 700).replace(/\s\S*$/, "") + "…" : p.description) + "</p>";
    pvBody.innerHTML = h;
    pvBody.scrollTop = 0;
    var img = pvBody.querySelector("img");
    if (img) img.onerror = function () { img.remove(); };

    pvFoot.innerHTML = '<button class="ask" type="button">Ask about this</button>' +
      (onStore ? '<button class="buy add" type="button">Add to cart</button>'
               : '<a class="buy" target="_blank" rel="noopener" href="' + esc(p.url) + '">Buy on website</a>');
    var addBtn = pvFoot.querySelector(".add");

    function refresh() {
      var v = chosen;
      pvBody.querySelector(".price").innerHTML = v ? priceHtml(v.price, v.mrp) : priceHtml(p.price, p.mrp, multi);
      var stock = v ? v.inStock : p.inStock;
      var badge = pvBody.querySelector(".badge");
      badge.className = "badge" + (stock ? "" : " no");
      badge.textContent = stock ? "In stock" : "Out of stock";
      pvBody.querySelectorAll(".opt").forEach(function (b) { b.classList.toggle("sel", chosen === p.variants[+b.dataset.i]); });
      var q = pvBody.querySelector(".qty span");
      if (q) q.textContent = qty;
      if (addBtn) {
        addBtn.disabled = !stock || !p.productId;
        addBtn.textContent = !stock ? "Out of stock" : "Add to cart" + (qty > 1 ? " (" + qty + ")" : "");
      }
    }
    pvBody.querySelectorAll(".opt").forEach(function (b) {
      b.onclick = function () { chosen = p.variants[+b.dataset.i]; refresh(); };
    });
    pvBody.querySelectorAll(".qty button").forEach(function (b) {
      b.onclick = function () { qty = Math.max(1, Math.min(10, qty + +b.dataset.d)); refresh(); };
    });
    refresh();

    $(".ask").onclick = function () {
      if (!panel.classList.contains("big")) closeProduct();
      input.value = "Tell me more about the " + shortName(p.title) + (chosen ? " (" + chosen.label + ")" : "") + ". ";
      sendBtn.disabled = busy && !current;
      input.focus();
    };
    if (addBtn) addBtn.onclick = function () {
      addBtn.disabled = true;
      addBtn.textContent = "Adding…";
      addToCart(p.productId, qty, chosen && chosen.options)
        .then(function () {
          pvFoot.innerHTML = '<button class="ask" type="button">Keep shopping</button><button class="buy" type="button">View cart</button>';
          pvFoot.querySelector(".ask").onclick = closeProduct;
          pvFoot.querySelector(".buy").onclick = openCart;
        })
        .catch(function (e) { cartError(e); refresh(); });
    };
  }

  // The cart the store already keeps in this browser, shown instantly while
  // the fresh copy loads (the store can take several seconds to answer).
  function cachedCart() {
    try {
      var cd = window.require && window.require("Magento_Customer/js/customer-data");
      var c = cd && cd.get("cart")();
      return c && c.items ? c : null;
    } catch (e) { return null; }
  }
  function openCart() {
    openSide("cart");
    var cached = cachedCart();
    if (cached) showCart(cached);
    else pvBody.innerHTML = '<p class="cat">Getting your cart…</p>';
    cart.load().then(function (j) { if (ui.side === "cart") showCart(j.cart); }).catch(function () {
      if (!cached) pvBody.innerHTML = "<p>I couldn't load your cart just now. Please try again.</p>";
    });
  }
  function showCart(c) {
    if (!c || !c.items || !c.items.length) {
      pvBody.innerHTML = '<div class="empty"><b>Your cart is empty</b>Ask me for a recommendation and add it from here.</div>';
      pvFoot.innerHTML = '<button class="buy" type="button">Back to chat</button>';
      pvFoot.querySelector(".buy").onclick = closeProduct;
      return;
    }
    pvBody.innerHTML = "<h3>Your cart</h3>" + c.items.map(function (it) {
      var opts = (it.options || []).map(function (o) { return esc(o.value); }).join(", ");
      return '<div class="ci" data-id="' + esc(it.item_id) + '">' +
        (it.product_image && it.product_image.src ? '<img src="' + esc(it.product_image.src) + '" alt="">' : "") +
        '<div class="ci-m"><div class="ci-t">' + esc(it.product_name) + "</div>" + (opts ? '<div class="cat">' + opts + "</div>" : "") +
        '<div class="ci-p">' + rupee(it.product_price_value * it.qty) + "</div>" +
        '<div class="qty"><button type="button" data-d="-1" aria-label="Less">−</button><span>' + it.qty + '</span><button type="button" data-d="1" aria-label="More">+</button>' +
        '<button type="button" class="rm">Remove</button></div></div></div>';
    }).join("") + '<div class="sub"><span>Subtotal</span><b>' + rupee(Math.round(c.subtotalAmount)) + "</b></div>" +
      '<div class="cat">Delivery and any offers are worked out at checkout.</div>';
    pvBody.querySelectorAll(".ci").forEach(function (row) {
      var id = row.dataset.id;
      var item = c.items.filter(function (i) { return i.item_id === id; })[0];
      // Update the screen as soon as the store confirms, then refresh quietly.
      var change = function (path, data) {
        row.style.opacity = ".5";
        cart.post(path, data).then(function (text) {
          var j = {};
          try { j = JSON.parse(text); } catch (e) {}
          if (j.success === false) throw new Error(j.error_message || "failed");
          if (data.item_qty) item.qty = +data.item_qty;
          else c.items = c.items.filter(function (i) { return i !== item; });
          c.subtotalAmount = c.items.reduce(function (sum, i) { return sum + i.product_price_value * i.qty; }, 0);
          cart.count = c.items.reduce(function (n, i) { return n + i.qty; }, 0);
          updateCartBadge();
          showCart(c);
          cart.load().then(function (fresh) { if (ui.side === "cart") showCart(fresh.cart); }).catch(function () {});
        }).catch(function () { row.style.opacity = ""; toast("Couldn't update the cart. Please try again.", true); });
      };
      row.querySelectorAll(".qty button[data-d]").forEach(function (b) {
        b.onclick = function () {
          var q = item.qty + +b.dataset.d;
          if (q < 1) change("/checkout/sidebar/removeItem/", { item_id: id });
          else change("/checkout/sidebar/updateItemQty/", { item_id: id, item_qty: String(q) });
        };
      });
      row.querySelector(".rm").onclick = function () { change("/checkout/sidebar/removeItem/", { item_id: id }); };
    });
    pvFoot.innerHTML = '<button class="ask" type="button">Keep shopping</button><button class="buy" type="button">Checkout · ' + rupee(Math.round(c.subtotalAmount)) + "</button>";
    pvFoot.querySelector(".ask").onclick = closeProduct;
    pvFoot.querySelector(".buy").onclick = openCheckout;
  }

  // Checkout is the store's own secure checkout page, shown inside the widget.
  // Address, delivery and payment all happen there, without leaving the chat.
  function openCheckout() {
    openSide("checkout");
    var frame = document.createElement("iframe");
    frame.name = "prestige-chat-checkout";
    frame.title = "Checkout";
    frame.src = "/checkout/";
    frame.setAttribute("allow", "payment");
    pvBody.innerHTML = "";
    pvBody.appendChild(frame);
    pvFoot.innerHTML = '<button class="ask" type="button">Back to cart</button>';
    pvFoot.querySelector(".ask").onclick = openCart;
    var done = false;
    frame.onload = function () {
      var where = "";
      try {
        where = frame.contentWindow.location.pathname;
        // Hide the store's own header, menu and footer: the widget is the frame.
        var st = frame.contentDocument.createElement("style");
        st.textContent = ".page-header,.header,.nav-sections,.page-footer,footer,.footer,.breadcrumbs,.copyright{display:none!important}";
        frame.contentDocument.head.appendChild(st);
      } catch (e) {}
      if (/\/checkout\/cart\/?$/.test(where)) return openCart(); // cart was empty or changed
      if (!done && /\/checkout\/onepage\/success/.test(where)) {
        done = true;
        var num = "";
        try {
          var el = frame.contentDocument.querySelector(".checkout-success .order-number, .order-number strong, .checkout-success p span");
          num = el ? el.textContent.trim() : "";
        } catch (e) {}
        cart.load().catch(function () {});
        pvFoot.innerHTML = '<button class="buy" type="button">Back to chat</button>';
        pvFoot.querySelector(".buy").onclick = closeProduct;
        var msg = "Your order is placed" + (num ? " (order number " + num + ")" : "") +
          ". You'll get the confirmation by email and SMS. Anything else I can help you with?";
        history.push({ role: "assistant", content: msg });
        save();
        bubble("assistant", msg);
        cheer();
        count("order");
      }
    };
  }

  // ---------- the page the shopper is on ----------
  // On a store product page the greeting, the starter questions and every
  // question sent are about that product ("does this work on induction?").
  // On the demo page, ?prestige_page=<store product URL> tries it out.
  var pageProduct = null;
  var pageAt = onStore ? location.origin + location.pathname : (new URLSearchParams(location.search).get("prestige_page") || "");
  function pageUrl() { return pageProduct ? pageProduct.url : undefined; }
  var COOKWARE = /cooker|cookware|kadai|tawa|pan\b|pans|pot|handi|casserole/i;
  if (/^https:\/\/shop\.ttkprestige\.com\/[^?#]+\.html$/.test(pageAt)) {
    fetch(cfg.server + "/api/product?url=" + encodeURIComponent(pageAt))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (p) {
        if (!p || !p.title) return;
        pageProduct = p;
        if (panel.classList.contains("open") && !busy) renderAll();
        // Once a visit: after a while on a product page, offer help with it.
        else if (!ui.nudged && !nudge.classList.contains("on")) setTimeout(function () {
          if (panel.classList.contains("open") || ui.nudged) return;
          ui.nudged = true; saveUi();
          nudge.querySelector(".nt").innerHTML = "<b>Questions about this " + esc(kindOf(p)) + "?</b>I can tell you if it suits your family and your stove.";
          nudge.classList.add("on");
          var ck = launcher.querySelector(".ck");
          if (ck) { ck.setAttribute("class", "ck yay"); setTimeout(function () { ck.setAttribute("class", "ck"); }, 1500); }
        }, 20000);
      })
      .catch(function () {});
  }
  // "pressure cooker", "kadai", "gas stove": what the product is, in a word or two.
  function kindOf(p) {
    // The first part that isn't a broad group: "Cooking Appliances > Gas Stove >
    // Glass Top" is a gas stove, "Pressure Cookers > Outer Lid" a pressure cooker.
    var parts = (p.category || "").split(">").map(function (s) { return s.trim(); }).filter(Boolean);
    var t = parts.filter(function (s) { return !/^(cookware|cooking appliances|kitchen appliances|appliances|accessories|kitchen tools|food preparation|breakfast and snacks|hard anodised|non-?stick|stainless steel|tri-?ply|cast iron|aluminium|cookware combo|.*\\boffers?)$/i.test(s); })[0] || parts.pop() || "product";
    return /s$/i.test(t) && !/ss$/i.test(t) ? t.replace(/s$/i, "").toLowerCase() : t.toLowerCase();
  }
  function greeting() {
    if (!pageProduct) return cfg.greeting;
    return "Hi! Looking at the **" + niceName(pageProduct.title, pageProduct.category) + "**? I can tell you if it suits your family and your stove, compare it with similar ones, or help with anything else. Type, or tap the mic to talk.";
  }
  function starters() {
    if (!pageProduct) return ["Which pressure cooker for a family of 4?", "Best gas stove under ₹5000", "Induction cooktops", "Mixer grinder suggestions"];
    var cookware = COOKWARE.test(pageProduct.title + " " + (pageProduct.category || ""));
    return [cookware ? "Does this work on induction?" : "Is this good for daily use?",
      cookware ? "Is this the right size for my family?" : "How long is the warranty on this?",
      "Show me similar options", "Is there a better deal on something like this?"];
  }

  function renderAll() {
    msgsEl.innerHTML = "";
    bubble("assistant", greeting());
    history.forEach(function (m, i) {
      if (!m.old && i > 0 && history[i - 1].old) {
        var line = document.createElement("div");
        line.style.cssText = "text-align:center;font-size:11px;color:#999;margin:10px 0";
        line.textContent = "New conversation";
        msgsEl.appendChild(line);
      }
      var b = bubble(m.role, m.shown || m.content);
      if (tester && m.role === "assistant" && !m.old && i > 0 && history[i - 1].role === "user") rateRow(b, { q: history[i - 1].content, reply: m.content });
      cards(m.cards);
    });
    renderChips();
    welcomeBack();
    follow(true);
  }

  function setChips(list) {
    chipsEl.innerHTML = "";
    list.forEach(function (q) {
      var b = document.createElement("button");
      b.className = "chip";
      b.textContent = q;
      b.onclick = function () { send(q, "text"); };
      chipsEl.appendChild(b);
    });
  }
  // Words taken for someone else's: one tap sends them after all.
  var forMeNext = false;
  function showThatWasMe(text) {
    chipsEl.innerHTML = "";
    var b = document.createElement("button");
    b.className = "chip";
    b.textContent = "That was me: \u201c" + (text.length > 40 ? text.slice(0, 40) + "\u2026" : text) + "\u201d";
    b.onclick = function () {
      chipsEl.innerHTML = "";
      if (listening && listening.cancel) listening.cancel();
      forMeNext = true;
      send(text, voiceMode ? "voice" : "text");
    };
    chipsEl.appendChild(b);
  }
  function renderChips() {
    chipsEl.innerHTML = "";
    // A product page starts a new topic even after an earlier chat.
    if (pageProduct ? context().length : history.length) return;
    setChips(starters());
  }

  // How a person would say the product's name: "Prestige Nakshatra Plus
  // pressure cooker", not the store's full listing title.
  var DESCRIBES = /^(flat|induction|aluminium|aluminum|stainless|steel|hard|anodised|anodized|inner|outer|gas|spillage|pressure|non-stick|nonstick|glass|mixer|juicer|cooker|kadai|tawa|fry|deep|with|and|for|electric|kettle|triply|tri-ply|cookware|set|combo)$/i;
  function niceName(title, category) {
    var ws = shortName(title).split(/\s+/), out = [];
    for (var i = 0; i < ws.length && out.length < 5; i++) { if (i > 0 && DESCRIBES.test(ws[i])) break; out.push(ws[i]); }
    // "Prestige Hard Anodised Concave Tawa": the name starts with what it's made of.
    if (out.length < 2) out = ws.slice(0, 5);
    var name = out.join(" ").replace(/\s+\d+(\.\d+)?$/, ""), kind = category ? kindOf({ category: category }) : ""; // "Kadai 24" (cm) -> "Kadai"
    return kind && kind !== "product" && name.toLowerCase().indexOf(kind.split(" ")[0]) < 0 ? name + " " + kind : name;
  }

  // ---------- bringing a shopper back to what they liked ----------
  // Back after a break: the last product recommended to them, with today's
  // price from the website, and the saving when it's cheaper than when they saw it.
  var welcomed = false;
  function lastPick() {
    for (var i = history.length - 1; i >= 0; i--) {
      var m = history[i];
      if (m.role === "assistant" && m.cards && m.cards.length) return m.cards[0];
    }
    return null;
  }
  // The product the conversation is about: the last one recommended (its
  // "My pick" card, else the first card), so "tell me more about this" stays on it.
  function focusUrl() {
    for (var i = history.length - 1; i >= 0; i--) {
      var m = history[i];
      if (m.role === "assistant" && m.cards && m.cards.length) return (m.cards.filter(function (c) { return c.best; })[0] || m.cards[0]).url;
    }
    return undefined;
  }
  // The products of the last products shown (2 or more cards), so "which of these
  // have 3 jars?" is answered from them.
  function shownUrls() {
    for (var i = history.length - 1; i >= 0; i--) {
      var m = history[i];
      if (m.role === "assistant" && m.cards && m.cards.length) return m.cards.length >= 2 ? m.cards.map(function (c) { return c.url; }) : undefined;
    }
    return undefined;
  }
  function welcomeBack() {
    if (welcomed || context().length || !history.length || !history[history.length - 1].old) return;
    var c = lastPick();
    if (!c || !c.url) return;
    welcomed = true;
    var at = c.v ? (c.pick >= 0 ? c.pick : 0) : -1;
    var size = at >= 0 && c.v[at] ? c.v[at].l : null, was = size ? c.v[at].p : c.price;
    fetch(cfg.server + "/api/product?url=" + encodeURIComponent(c.url))
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (p) {
        if (!p || !p.title || context().length) return;
        var v = size ? p.variants.filter(function (x) { return x.label === size; })[0] : null;
        var now = v ? v.price : p.price, mrp = v ? v.mrp : p.mrp, stock = v ? v.inStock : p.inStock;
        var off = mrp > now ? Math.round((1 - now / mrp) * 100) : 0;
        var name = niceName(p.title, p.category) + (size ? " (" + size + ")" : "");
        var msg = "Welcome back! Last time you were looking at the **" + name + "**. " +
          (!stock ? "It's out of stock right now; ask me and I'll find the closest one in stock."
            : now && was && now < was ? "Good news: it's " + rupee(was - now) + " less than when you saw it, now " + rupee(now) + (off ? " (" + off + "% off)" : "") + "."
            : now ? "It's " + rupee(now) + (off ? ", " + off + "% off," : "") + " today." : "");
        bubble("assistant", msg);
        var sizes = p.variants.length > 1 ? p.variants.map(function (x) { return { l: x.label, p: x.price, m: x.mrp, s: x.inStock, o: x.options }; }) : null;
        cards([{ title: p.title, url: p.url, image: p.image, price: p.price, mrp: p.mrp, inStock: p.inStock, id: p.productId, v: sizes, pick: v ? p.variants.indexOf(v) : -1 }]);
        setChips(["Tell me more about the " + name, "Show me options similar to the " + name]);
      })
      .catch(function () {});
  }

  // Quiet for a while after a recommendation (text chat only): offer help
  // with deciding, once a visit, the way a showroom person would.
  var nudgeTimer = null;
  function scheduleNudge(c) {
    clearTimeout(nudgeTimer);
    if (ui.chatNudged || voiceMode || !c) return;
    nudgeTimer = setTimeout(function () {
      if (busy || voiceMode || ui.chatNudged || !panel.classList.contains("open") || document.hidden || input.value) return;
      ui.chatNudged = true; saveUi();
      var name = niceName(c.title, c.cat);
      bubble("assistant", "Anything I can help you decide about the **" + name + "**? I can compare it with a similar one, or find you something cheaper.");
      setChips(["Compare the " + name + " with a similar one", "Is there a cheaper option than the " + name + "?", "What's the warranty on the " + name + "?"]);
    }, 45000);
  }

  function setStatus(t) {
    if (micAsking === 2 && /^Listening/.test(t || "")) t = MIC_ASK; // the browser's question is still open
    else if (stopNote && t === "Listening… take your time") t = "Listening… I've stopped, go ahead"; // until they ask again
    statusEl.textContent = t || ""; stageMsg.textContent = t || "";
  }

  // ---------- the cooker's mood ----------
  var mood = "", cheerTimer;
  function setMood(m) {
    mood = m || "";
    root.querySelectorAll(".panel .ck").forEach(function (c) { c.setAttribute("class", "ck " + mood); });
  }
  // The voice reached a word: the lid opens and closes once, like a mouth.
  function lidWord() {
    if (mood !== "talk" && mood !== "sync") return;
    mood = "sync";
    root.querySelectorAll(".panel .ck").forEach(function (c) {
      c.setAttribute("class", "ck sync");
      void c.getBoundingClientRect(); // restart the animation
      c.setAttribute("class", "ck sync word");
    });
  }
  // A happy hop and whistle (added to cart, order placed), then back to what it was doing.
  function cheer() {
    var before = mood === "yay" ? "" : mood;
    setMood("yay");
    clearTimeout(cheerTimer);
    cheerTimer = setTimeout(function () { if (mood === "yay") setMood(before); }, 1500);
  }

  // ---------- speech output ----------
  // Browser voices range from near-human (Edge's "Natural" voices, Chrome's
  // Google voices, macOS Premium/Enhanced) to plainly robotic (macOS compact
  // and novelty voices). How human it sounds matters more than the accent,
  // so quality decides first and language only breaks ties.
  var ROBOTIC = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|ralph|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
  var voice = null;
  var brokenVoices = {}; // network voices that failed in this visit (see browserSpeak)
  function pickVoice() {
    if (!canSpeak) return;
    var voices = speechSynthesis.getVoices();
    var base = cfg.lang.split("-")[0];
    // A voice picked on /voices.html wins in that browser, for testing.
    var forced = cfg.voice;
    try { forced = localStorage.getItem("prestige-chat-voice") || forced; } catch (e) {}
    var score = function (v) {
      var s = 0;
      if (brokenVoices[v.name]) s -= 2000; // failed in this visit
      if (forced && v.name.toLowerCase().indexOf(forced.toLowerCase()) >= 0) s += 1000;
      if (ROBOTIC.test(v.name)) s -= 500;
      if (/natural|neural/i.test(v.name)) s += 100;
      else if (/premium/i.test(v.name)) s += 90;
      else if (/enhanced/i.test(v.name)) s += 80;
      else if (/google/i.test(v.name) && !v.localService) s += 70;
      if (v.lang === cfg.lang) s += 30;
      else if (v.lang && v.lang.indexOf(base) === 0) s += 10;
      else s -= 200;
      if (/female|neerja|isha|veena|heera|swara|samantha|ava|karen/i.test(v.name)) s += 5;
      return s;
    };
    voice = voices.slice().sort(function (a, b) { return score(b) - score(a); })[0] || null;
  }
  // The language a sentence is written in, from its script: a Tamil reply
  // needs a Tamil voice, as the English one reads Tamil letters as nothing.
  // Devanagari is Hindi unless Whisper heard Marathi.
  var SCRIPTS = [["hi", /[\u0900-\u097F]/], ["bn", /[\u0980-\u09FF]/], ["gu", /[\u0A80-\u0AFF]/], ["ta", /[\u0B80-\u0BFF]/], ["te", /[\u0C00-\u0C7F]/], ["kn", /[\u0C80-\u0CFF]/], ["ml", /[\u0D00-\u0D7F]/]];
  function scriptLang(text) {
    for (var i = 0; i < SCRIPTS.length; i++) if (SCRIPTS[i][1].test(text)) return SCRIPTS[i][0] === "hi" && /marathi/i.test(heardLang) ? "mr" : SCRIPTS[i][0];
    return "";
  }
  // The voice to read this text: the usual one for English and Hinglish, the
  // best voice in that language for an Indian script (Marathi can use a Hindi
  // voice), or null when this device has none.
  function voiceFor(text) {
    var lang = scriptLang(text);
    if (!lang) return voice;
    var voices = speechSynthesis.getVoices();
    var best = null, bestScore = -1e9;
    [lang].concat(lang === "mr" ? ["hi"] : []).forEach(function (l, i) {
      voices.forEach(function (v) {
        if (!v.lang || v.lang.toLowerCase().indexOf(l) !== 0 || brokenVoices[v.name]) return;
        var s = (ROBOTIC.test(v.name) ? -500 : 0) - i * 300 +
          (/natural|neural/i.test(v.name) ? 100 : /premium/i.test(v.name) ? 90 : /enhanced/i.test(v.name) ? 80 : /google/i.test(v.name) && !v.localService ? 70 : 0) +
          (/-IN$/i.test(v.lang) ? 10 : 0);
        if (s > bestScore) { best = v; bestScore = s; }
      });
    });
    return best;
  }
  if (canSpeak) {
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }

  var speakQueue = 0;
  // Spoken only (the screen keeps digits): a rupee amount said the way a
  // person says it, "three thousand two hundred and sixty rupees", in the
  // Indian system (lakh, crore); short forms letter by letter ("G S T").
  // Scripts other than English letters keep their digits: the voice reads
  // those in the reply's own language.
  var ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  var TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  function under100(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : ""); }
  function inWords(n) {
    if (n < 100) return under100(n);
    var parts = [], rest = n;
    [[10000000, "crore"], [100000, "lakh"], [1000, "thousand"], [100, "hundred"]].forEach(function (u) {
      if (rest >= u[0]) { parts.push(inWords(Math.floor(rest / u[0])) + " " + u[1]); rest = rest % u[0]; }
    });
    if (rest) parts.push("and " + under100(rest));
    return parts.join(" ");
  }
  function sayNumbers(t) {
    if (/[^\u0000-\u024F\u2000-\u20CF₹–—’“”…]/.test(t)) return t; // another script: leave it
    return t
      .replace(/\b(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,2}))?(\s+(?:rupees|rupaye|rupye|rupay|rupiya))\b/gi, function (m, n, paise, word) {
        var v = Number(n.replace(/,/g, ""));
        if (!(v > 0) || v >= 1e9) return m;
        return inWords(v) + word + (paise && Number(paise) ? " and " + under100(Number(paise.length === 1 ? paise + "0" : paise)) + " paise" : "");
      })
      .replace(/\b(GST|MRP|EMI|OTG|UPI|COD|LPG|BLDC)\b/g, function (m) { return m.split("").join(" "); });
  }
  function speakable(t) {
    return t
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[*_#`>•]/g, "")
      .replace(/[\u{1F300}-\u{1FAFF}☀-➿️]/gu, "")
      .replace(/\b(?:Rs|INR)\.?\s?(?=\d)/g, "₹")
      .replace(/₹\s?([\d,]+)(\.\d+)?/g, "$1$2 rupees")
      .replace(/₹/g, "rupees")
      // Read sizes the way a person says them: "4 L" -> "4 litre", "550W" -> "550 watt".
      .replace(/(\d(?:\.\d+)?)\s?(?:L|ltr|litres?)\b/g, "$1 litre")
      .replace(/(\d)\s?ml\b/gi, "$1 ml")
      .replace(/(\d)\s?W\b/g, "$1 watt")
      .replace(/(\d)\s?mm\b/g, "$1 millimetre")
      .replace(/(\d)\s?cm\b/g, "$1 centimetre")
      .replace(/(\d+)\s?%/g, "$1 percent")
      .replace(/\s&\s/g, " and ")
      .replace(/([a-z])\/([a-z])/gi, "$1 or $2")
      .replace(/\s[—–]\s/g, ", ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Server voice: the server proxies ElevenLabs or Google Cloud TTS when it
  // has a key. ElevenLabs is always used; Google only when this browser has no
  // human-sounding voice of its own (Chrome and Edge do, so they stay free).
  // Each sentence's audio is fetched as soon as it's ready and played in
  // order; if a fetch fails, that sentence falls back to the browser voice.
  var serverTts = false, ttsStream = false;
  // Safari wants audio of known length for its player; it keeps whole-sentence audio.
  var SAFARI = /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent) || /iPhone|iPad|iPod/i.test(navigator.userAgent);
  fetch(cfg.server + "/api/health")
    .then(function (r) { return r.json(); })
    // Phones start recording on the mic tap (listenPhone), as iPhones require.
    .then(function (h) { serverTts = h.tts || false; ttsStream = !!h.ttsStream; cloudOn = h.listen === "elevenlabs"; sttOn = h.stt === "whisper"; if (sttOn && voiceMode && !MOBILE) startRecorder(); })
    .catch(function () {});
  function goodBrowserVoice() {
    pickVoice();
    if (!voice) return false;
    return (cfg.voice && voice.name.toLowerCase().indexOf(cfg.voice.toLowerCase()) >= 0) ||
      /natural|neural|premium|enhanced/i.test(voice.name) ||
      (/google/i.test(voice.name) && !voice.localService);
  }
  function useServerVoice() {
    return serverTts === "elevenlabs" || (serverTts === "google" && !goodBrowserVoice());
  }

  var player = new Audio();
  var SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  // Browsers only allow audio that starts from a click; play silence on the
  // user's click so later replies can play after the network round trip.
  function unlockAudio() {
    // iPhones only let a page speak once speech has been started from a tap.
    if (MOBILE && canSpeak && !unlockAudio.spoke) { unlockAudio.spoke = true; try { speechSynthesis.speak(new SpeechSynthesisUtterance(" ")); } catch (e) {} }
    if (player.src) return;
    player.src = SILENT;
    player.play().catch(function () {});
  }

  var audioQueue = [], playing = false, generation = 0;

  // Chrome's browser voices have three faults that would leave the widget
  // waiting forever with the mic off: an utterance it drops never says it
  // ended (kept here so it isn't dropped), a network voice stops after about
  // 15 s unless nudged, and sometimes it simply goes quiet without saying so.
  // A network voice that fails is replaced by one on this device.
  var utterances = [];
  setInterval(function () {
    if (canSpeak && speechSynthesis.speaking && voice && !voice.localService) { speechSynthesis.pause(); speechSynthesis.resume(); }
  }, 10000);
  function browserSpeak(text, done) {
    if (!canSpeak) return done();
    pickVoice(); // cheap, and catches a voice just picked on /voices.html
    var used = voiceFor(text);
    if (!used && scriptLang(text)) return done(); // no voice for this language here: it stays on screen
    var u = new SpeechSynthesisUtterance(text), over = false, quiet = 0, watch;
    utterances.push(u);
    function end(retry) {
      if (over) return;
      over = true;
      clearInterval(watch);
      utterances = utterances.filter(function (x) { return x !== u; });
      if (retry) browserSpeak(text, done);
      else done();
    }
    if (used) u.voice = used;
    u.lang = (used && used.lang) || cfg.lang;
    u.rate = 0.95; // a calm pace: prices and percentages were too quick to follow
    u.onend = function () { end(false); };
    u.onstart = function () { soundStarted(); };
    u.onboundary = function (e) { if (!e.name || e.name === "word") lidWord(); };
    u.onerror = function (e) {
      var why = (e && e.error) || "";
      if (!/interrupted|canceled/.test(why)) problem("browser_voice_failed", why + (used ? " · " + used.name : ""));
      if (used && !used.localService && !/interrupted|canceled/.test(why) && !brokenVoices[used.name]) {
        brokenVoices[used.name] = 1;
        return end(true);
      }
      end(false);
    };
    // Quiet for over a second without saying it finished: it has finished.
    watch = setInterval(function () {
      if (!speechSynthesis.speaking && !speechSynthesis.pending) { if (++quiet >= 3) end(false); }
      else quiet = 0;
    }, 400);
    speechSynthesis.speak(u);
  }

  // The voice service gets 8 s to answer; after that the browser voice reads the sentence.
  // Streamed (where the server and browser can): the player gets an address
  // that plays the sentence while it is still arriving, about a second sooner.
  function fetchAudio(text) {
    if (ttsStream && !SAFARI) {
      var sac = window.AbortController ? new AbortController() : null;
      var st = sac && setTimeout(function () { sac.abort(); }, 8000);
      return fetch(cfg.server + "/api/tts/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text }),
        signal: sac ? sac.signal : undefined,
      }).then(function (r) {
        clearTimeout(st);
        if (!r.ok) throw new Error("tts " + r.status);
        return r.json();
      }).then(function (j) { return cfg.server + "/api/tts/play/" + j.id; },
        function (e) { clearTimeout(st); throw e; });
    }
    return fetchWhole(text);
  }
  function fetchWhole(text) {
    var ac = window.AbortController ? new AbortController() : null;
    var timer = ac && setTimeout(function () { ac.abort(); }, 8000);
    return fetch(cfg.server + "/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text }),
      signal: ac ? ac.signal : undefined,
    }).then(function (r) {
      if (!r.ok) throw new Error("tts " + r.status);
      return r.blob();
    }).then(function (b) { clearTimeout(timer); return URL.createObjectURL(b); },
      function (e) { clearTimeout(timer); throw e; });
  }

  function playNext() {
    if (playing || !audioQueue.length) return;
    playing = true;
    var item = audioQueue.shift(), gen = generation, finished = false, fellBack = false;
    // Each sentence finishes once, however it ends (played, failed, or read by the browser voice).
    var finish = function () {
      if (finished || gen !== generation) return;
      finished = true;
      playing = false;
      speakQueue--;
      if (item.onDone) item.onDone();
      playNext();
    };
    var fallBack = function () {
      if (fellBack || finished || gen !== generation) return;
      fellBack = true;
      browserSpeak(item.text, finish);
    };
    item.audio.then(function (url) {
      if (gen !== generation) return;
      var streamed = !/^blob:/.test(url), began = false;
      player.onended = function () { if (!streamed) URL.revokeObjectURL(url); finish(); };
      player.onerror = function () { problem("voice_audio_failed", "code " + (player.error && player.error.code)); if (!streamed) URL.revokeObjectURL(url); fallBack(); };
      player.onplaying = function () { began = true; soundStarted(); };
      // A stream that never starts playing: the browser voice reads it instead.
      if (streamed) setTimeout(function () { if (!began && !finished && gen === generation) { problem("voice_audio_stalled", "didn't start in 8 s"); player.pause(); fallBack(); } }, 8000);
      player.src = url;
      return player.play();
    }).catch(function (e) {
      // NotAllowedError: the phone blocked the sound (no tap first); anything else: the voice didn't arrive.
      problem(e && e.name === "NotAllowedError" ? "voice_blocked" : "voice_failed", e ? (e.name || "") + ": " + (e.message || e) : "");
      fallBack();
    });
  }

  function speak(text, onDone) {
    // iPhone: still the customer's moment to carry on; the voice starts after it.
    if (IOS && !IOS_TALKOVER && Date.now() < iosHold) {
      var g = generation;
      speakQueue++;
      setTimeout(function () { if (g !== generation) return; speakQueue--; speak(text, onDone); }, iosHold - Date.now());
      return;
    }
    micAway();
    text = sayNumbers(speakable(text));
    // No browser voice for this language on this device: the server's voice reads it.
    var server = !!serverTts && (useServerVoice() || (canSpeak && scriptLang(text) && !voiceFor(text)));
    if (!text || (!canSpeak && !server)) { if (onDone) onDone(); return; }
    speakQueue++;
    if (server) {
      audioQueue.push({ text: text, audio: fetchAudio(text), onDone: onDone });
      return playNext();
    }
    var gen = generation;
    browserSpeak(text, function () {
      if (gen !== generation) return; // cancelled by stopSpeaking(), which reset the count
      speakQueue--;
      if (onDone) onDone();
    });
  }
  // What a salesperson says while they look something up, in the customer's
  // language. Never twice in a row, so it doesn't become a tic.
  var ACKS = {
    en: ["Sure, one second.", "Okay, let me check.", "Let me just look.", "Right, one moment."],
    hinglish: ["Achha, ek second.", "Theek hai, ek minute.", "Haan, ek second."],
    hi: ["अच्छा, एक सेकंड।", "ठीक है, एक मिनट।"],
    mr: ["बरं, एक मिनिट."], bn: ["আচ্ছা, এক মিনিট।"], ta: ["சரி, ஒரு நிமிஷம்."], te: ["సరే, ఒక్క నిమిషం."],
    gu: ["સારું, એક મિનિટ."], kn: ["ಸರಿ, ಒಂದು ನಿಮಿಷ."], ml: ["ശരി, ഒരു മിനിറ്റ്."],
  };
  // Still working a few seconds later: a line that says so, so it never goes quiet.
  var HOLDS = {
    en: ["Still checking the options for you.", "Almost there, just comparing a couple."],
    hinglish: ["Bas thoda sa, options check kar rahe hain.", "Bas aa gaya, do options compare kar rahe hain."],
    hi: ["बस थोड़ा सा, विकल्प देख रहे हैं।", "बस आ गया, दो विकल्प मिला रहे हैं।"],
    mr: ["थोडंसं थांबा, पर्याय पाहत आहोत."], bn: ["একটু দাঁড়ান, বিকল্পগুলো দেখছি।"], ta: ["கொஞ்சம் பொறுங்க, ஆப்ஷன்கள் பார்க்கிறேன்."],
    te: ["కొంచెం ఆగండి, ఆప్షన్లు చూస్తున్నాను."], gu: ["થોડી વાર, વિકલ્પો જોઈ રહ્યા છીએ."], kn: ["ಸ್ವಲ್ಪ ತಡೆಯಿರಿ, ಆಯ್ಕೆಗಳನ್ನು ನೋಡುತ್ತಿದ್ದೇನೆ."], ml: ["ഒരു നിമിഷം കൂടി, ഓപ്ഷനുകൾ നോക്കുകയാണ്."],
  };
  var ackedLast = false, ackTurn = 0;
  // The customer's language for these short lines: the one they picked, the
  // script they used, what Whisper heard, or Hinglish words in English letters.
  function lineLang(text) {
    var lang = chosenLang.code !== "auto" && chosenLang.code !== "en" ? chosenLang.code : "";
    // A few letters of another script ("अ") don't change the chat's language; a sentence does.
    var sl = scriptLang(text);
    if (!lang && sl && (!chatLang || (text.match(/[^\s\u0000-\u024F]/g) || []).length >= 8)) lang = sl;
    if (!lang && chatLang) lang = { english: "en", hinglish: "hinglish", hindi: "hi", marathi: "mr", bengali: "bn", tamil: "ta", telugu: "te", gujarati: "gu", kannada: "kn", malayalam: "ml" }[chatLang];
    // Hindi speech is answered in Hinglish (server.js replyLanguage), so its short lines are too.
    if (lang === "hi" && chosenLang.code !== "hi") lang = "hinglish";
    // Words in English letters say more than the label: English is English.
    var hiWords = (text.match(/\b(hai|hain|chahiye|kya|mujhe|kitna|kitne|kaun|kaunsa|nahi|wala|wali|mein|batao|dikhao|karo|accha|achha)\b/gi) || []).length;
    if (!lang && /[a-z]/i.test(text) && (text.match(/[a-z]+/gi) || []).length >= 3 && !hiWords) lang = "en";
    if (!lang && /^(hindi|marathi|bengali|tamil|telugu|gujarati|kannada|malayalam)$/i.test(heardLang)) lang = { hindi: "hinglish", marathi: "mr", bengali: "bn", tamil: "ta", telugu: "te", gujarati: "gu", kannada: "kn", malayalam: "ml" }[heardLang.toLowerCase()];
    if (!lang) lang = (text.match(/\b(hai|hain|chahiye|kya|mujhe|kitna|kitne|kaun|kaunsa|nahi|wala|wali|mein|batao|dikhao|karo|accha|achha)\b/gi) || []).length >= 2 ? "hinglish" : "en";
    return lang;
  }
  function ackFor(text) {
    var list = ACKS[lineLang(text)] || ACKS.en;
    return list[ackTurn++ % list.length];
  }
  function holdFor(text, n) {
    var list = HOLDS[lineLang(text)] || HOLDS.en;
    return list[n % list.length];
  }
  // The answer's own opening "Sure," after "Sure, one second." sounds like an echo.
  function dropOpener(t) {
    return t.replace(/^\s*(sure|okay|ok|of course|great|right|haan( ji)?|ji|achha|accha|theek hai)\b[,!.]?\s*/i, "");
  }

  // The reply's first sound (a "one second" line counts): for the turn's timing.
  function soundStarted() { if (current && current.heardFrom) current.heardFrom(); }

  function stopSpeaking() {
    generation++;
    audioQueue = [];
    playing = false;
    player.pause();
    if (canSpeak) speechSynthesis.cancel();
    speakQueue = 0;
    micBack(); // iPhone: the voice has stopped, so the mic comes back
  }

  // ---------- talking over the assistant (barge-in) ----------
  // In a voice conversation the mic stays on while the assistant thinks and
  // speaks. The mic also hears the assistant's own voice, so what it hears only
  // counts as the customer when it isn't the reply being read out (or is a
  // word like "wait" / "ruko"). Then the voice stops at once, the rest of the
  // reply is dropped, and their words, first ones included, become the next
  // question once they pause.
  // A sound with no words in it that the speech service writes down from noise,
  // a breath or the room ("Hmm.", "हम्म।", "Uh"): never shown in the box,
  // never sent, never cuts into an answer. A lone "Hello." counts too once the
  // chat has begun (as a first message it's a real greeting).
  var FILLER = /^[\s.,!?।…-]*(?:h+m+|u+m+|u+h+|a+h+|o+h+|e+r+m*|mm+|hm+|हम्म*|हम|हूँ*|हुं|हूं|उम्म*|उं+|अं+|आ+ह?|ओह|उह)[\s.,!?।…-]*$/i;
  var GREETING = /^[\s.,!?।…-]*(?:hello+|hi|hey|हेलो|हैलो|हलो|हाय)[\s.,!?।…-]*$/i;
  function noWords(t) { return FILLER.test(t || "") || (GREETING.test(t || "") && history.some(function (m) { return m.role === "user"; })); }
  // Nothing but "stop" / "रुको" / "बंद करो": the voice stops and the mic listens; not asked as a question.
  var STOP_ONLY = /^[\s.,!?।…-]*(?:(?:please|ji|जी)[\s.,!?।…-]*)*(?:stop|wait|hold on|ruko|ruk jao|bas|band karo|bandh karo|band kar do|chup|रुको|रुकिए|रुक जाओ|बस|बंद करो|बंद कर दो|बंद कीजिए|चुप)(?:[\s.,!?।…-]+(?:stop|wait|ruko|bas|please|ji|रुको|बस|बंद करो|जी))*[\s.,!?।…-]*$/i;
  var STOP_WORDS = /\b(stop|wait|hold on|one (sec|second|minute)|excuse me|sorry|no no|ruko|ruk|ruko na|ruk jao|bas|band karo|bandh karo|band kar do|chup|suno|suniye|sunie|ek (minute|second)|arre|nahi nahi)\b|रुको|रुकिए|रुक जाओ|बस|बंद करो|बंद कर दो|बंद कीजिए|चुप|सुनो|सुनिए/i;
  // The same word however the recognizer or the reply writes it ("5 L" / "5 litre", "Rs" / "rupees").
  var SAME = { l: "litre", liter: "litre", liters: "litre", litres: "litre", ltr: "litre", rs: "rupees", rupee: "rupees", percent: "%", w: "watt", watts: "watt" };
  // The reply writes "4"; the recognizer often writes "four". Same word for the echo check.
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ").forEach(function (w, i) { SAME[w] = String(i); });
  [["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90], ["hundred", 100], ["thousand", 1000]].forEach(function (p) { SAME[p[0]] = String(p[1]); });
  var words = function (t) {
    return (t || "").toLowerCase().replace(/(\d),(\d)/g, "$1$2").replace(/(\d)([a-z])/g, "$1 $2").replace(/[^\p{L}\p{M}\p{N}.\s]/gu, " ").replace(/\.(\s|$)/g, " ")
      .split(/\s+/).filter(Boolean).map(function (x) { return SAME[x] || x; });
  };
  // Whether words heard while the assistant speaks are the customer, not the
  // assistant's own voice coming back through the mic. The echo is never word
  // perfect (a misheard word or two), so it's judged by share: the customer
  // when at least half the words are new. A stop word ("wait", "sorry") counts
  // only when the reply itself doesn't say it.
  function isCustomer(heard, replyText) {
    var w = words(heard);
    if (!w.length) return false;
    var spoken = speakable(replyText || "");
    var stop = heard.match(STOP_WORDS);
    if (stop && !new RegExp("\\b" + stop[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(spoken)) return true;
    var sw = words(spoken), said = {}, pairs = {};
    sw.forEach(function (x, i) { said[x] = 1; if (i) pairs[sw[i - 1] + " " + x] = 1; });
    var fresh = w.filter(function (x) { return !said[x]; });
    if (fresh.length >= 2 && fresh.length / w.length >= 0.5) return true;
    // An echo repeats the reply's words in order; a customer reuses a few of
    // its words ("the steel one in 5 litre") in an order of their own.
    var newPairs = 0;
    for (var i = 1; i < w.length; i++) if (!pairs[w[i - 1] + " " + w[i]]) newPairs++;
    return fresh.length >= 1 && w.length >= 3 && newPairs / (w.length - 1) >= 0.6;
  }
  // Just after the voice stops, only a near-exact run of its own words is
  // echo; an answer that reuses its words ("on gas please") is the customer.
  function isEchoRun(heard, replyText) {
    var w = words(heard), sw = words(speakable(replyText || "")), said = {}, pairs = {};
    if (w.length < 3) return false;
    sw.forEach(function (x, i) { said[x] = 1; if (i) pairs[sw[i - 1] + " " + x] = 1; });
    var fresh = 0, newPairs = 0;
    for (var i = 0; i < w.length; i++) { if (!said[w[i]]) fresh++; if (i && !pairs[w[i - 1] + " " + w[i]]) newPairs++; }
    return fresh / w.length <= 0.25 && newPairs / (w.length - 1) <= 0.25;
  }
  // The reply's own last words heard back ("Sound good?" after "...Sound
  // good?"), with at most one misheard word on the end: echo, even when it's
  // too short for isEchoRun. "Sounds good" or "yes, sound good" is the customer.
  function isEchoTail(heard, replyText) {
    var w = words(heard), sw = words(speakable(replyText || ""));
    var said = {};
    sw.forEach(function (x) { said[x] = 1; });
    // A word a customer adds to an answer ("on gas please" to "...on gas?") isn't a misheard echo.
    if (/^(please|pls|yes|yeah|yep|no|nope|only|haan|han|ji|sir|madam|ma'am|ok|okay|thanks|bhai|na|nahi|hi|hai)$/.test(w[w.length - 1])) return false;
    if (w.length > 2 && !said[w[w.length - 1]]) w = w.slice(0, -1);
    if (w.length < 2 || w.length > sw.length) return false;
    var tail = sw.slice(-w.length);
    return w.every(function (x, i) { return x === tail[i]; });
  }
  // Talking over the reply works only in English: there the mic's words and
  // the reply's words can be compared. In Hindi, Tamil... the recognizer
  // writes "Prestige" as "प्रेस्टीज" while the reply says "Prestige", so its
  // own voice can't be told apart; the mic pauses while it speaks instead.
  function bargeOn() { return cfg.talkOver && !phoneMode() && !useCloud() && (!chosenLang.rec || chosenLang.code === "en"); }
  function startBarge() {
    if (!canListen || !voiceMode || barge || !bargeOn()) return;
    // open: the reply has ended and this same mic now takes the customer's
    // turn (handOver), so there's no restart gap in which a quick "haan" is lost.
    var b = { triggered: false, open: false, from: 0, text: "", rec: null, ender: null, idle: null };
    barge = b;
    b.handOver = function () {
      b.open = true;
      listening = { barge: b, finish: function () { if (b.ender && b.text) return b.ender.finishNow(); stopBarge(); setVoiceMode(false); }, cancel: stopBarge };
      micBtn.classList.add("live");
      setStatus("Listening… take your time");
      setMood("listen");
      // Nothing said for a whole minute: put the mic away, and say so.
      b.idle = setTimeout(function () {
        if (barge !== b || b.triggered) return;
        stopBarge();
        setVoiceMode(false);
        setStatus("The mic went to sleep after a quiet minute. Tap it to talk again.");
      }, 60000);
    };
    function commit(said, ready) {
      if (barge !== b) return;
      stopBarge();
      // A "turn" that began while the speakers' sound could still be coming
      // back, and is nothing but the reply's own words: it was the echo. Drop
      // it and keep listening, so the assistant never answers itself.
      if (b.echoSuspect && echoOf && (isEchoRun(said, echoOf.text) || isEchoTail(said, echoOf.text))) {
        if (ready && ready.drop) ready.drop();
        input.value = "";
        if (voiceMode) listen();
        return;
      }
      (function go(tries) {
        // The interrupted reply needs a moment to wind down before the next question.
        if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
        silentRetries = 0;
        input.value = "";
        lastTurn = { text: said };
        send(said, "voice", ready);
      })(0);
    }
    function run() {
      if (barge !== b) return;
      var rec = new SR();
      b.rec = rec;
      rec.lang = recLang();
      rec.continuous = !IOS;
      rec.interimResults = true;
      var base = b.text; // text heard by earlier recognizer sessions after the barge-in
      // Whether each piece the recognizer hears began while the assistant was
      // still talking. The speakers' sound reaches the mic late, so the end of
      // a reply ("...Sound good?") is often still being heard after the voice
      // stops; such a piece is judged as echo, not as the customer's answer.
      var begunWhileTalking = [];
      rec.onresult = function (e) {
        if (!b.triggered) {
          // Judge the newest piece only; older pieces were the assistant's echo.
          var idx = e.results.length - 1, latest = e.results[idx][0].transcript;
          if (begunWhileTalking[idx] === undefined) begunWhileTalking[idx] = !b.open;
          if (b.open && !begunWhileTalking[idx]) {
            // Their turn: everything is them, except a run of the reply's own
            // words heard just after the voice stopped.
            if (echoOf && Date.now() < echoOf.until && isEchoRun(latest, echoOf.text)) return;
          } else if (!isCustomer(latest, current ? current.text() : echoOf ? echoOf.text : "")) return;
          b.triggered = true;
          clearTimeout(b.idle);
          b.from = e.results.length - 1;
          // Began while the reply was playing, or just after it, when its echo can still arrive.
          b.echoSuspect = begunWhileTalking[idx] || (b.open && !!echoOf && Date.now() < echoOf.until);
          // Talking again before the reply is spoken, or right after their turn
          // was sent, means they hadn't finished: it was cut off, not interrupted.
          var cutOff = !b.open && !!(lastTurn && current && current.canTakeBack());
          if (cutOff) { learnPause(pauseWait + 500); learnCheck(checkDelay + 300); } // wait longer for this customer next time
          var talking = !b.open && (playing || speakQueue > 0 || (canSpeak && speechSynthesis.speaking));
          b.ender = turnEnder(cutOff ? lastTurn.text : "", commit);
          if (talking) b.ender.noWhisper = true;
          else if (b.open) b.ender.clipFloor = speechEndAt + 200;
          if (current) current.stop(cutOff);
          if (!b.open) stopSpeaking();
          micBtn.classList.add("live");
          setStatus("Listening… go ahead");
        }
        var mine = "";
        for (var j = b.from; j < e.results.length; j++) mine += e.results[j][0].transcript + " ";
        b.text = (base + " " + mine).replace(/\s+/g, " ").trim();
        input.value = b.ender.full(b.text);
        b.ender.heard(b.text, e.results[e.results.length - 1].isFinal);
      };
      rec.onerror = function (e) {
        if (!/no-speech|aborted/.test(e.error)) problem("recognizer_error", e.error + " (while speaking)");
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { stopBarge(); setVoiceMode(false); }
      };
      rec.onend = function () {
        if (barge !== b) return;
        // Chrome ends recognition now and then; restart at once so no words are lost.
        if (b.triggered) b.from = 0;
        run();
      };
      try { rec.start(); } catch (e) { setTimeout(run, 150); }
    }
    run();
  }
  function stopBarge() {
    var b = barge;
    barge = null;
    if (!b) return;
    clearTimeout(b.idle);
    if (listening && listening.barge === b) listening = null;
    if (b.ender) b.ender.cancel();
    if (b.rec) { b.rec.onend = b.rec.onresult = b.rec.onerror = null; try { b.rec.abort(); } catch (e) {} }
  }

  // ---------- knowing when the customer has finished ----------
  // Like a person on a call: a pause alone doesn't end their turn. At each
  // short pause the widget quietly sends what they've said so far. The server
  // first judges, with the chat in mind, whether they've finished ("I want a
  // cooker for my..." hasn't; "5 litre" answering a question has) and, if so,
  // already starts the answer. Finished: the answer is used at once, so the
  // reply also comes sooner. Not finished: it's dropped and the mic waits
  // longer. More words before the verdict: dropped, and it starts again.
  // If the server can't judge, a pause of the customer's learned length ends it.
  var MID_THOUGHT = /\b(and|or|but|so|because|like|um+|uh+|hmm+|the|a|an|my|for|with|of|in|to|is|aur|ya|ki|ke|ka|ko|se|mein|toh|lekin|par|matlab|jaise|woh|wo|ek|mera|meri|mujhe|hai ki|kaunsa|thoda|aur bhi)\s*$/i;
  // The same in Devanagari (\b doesn't work there), and a sentence left on "..." .
  var MID_THOUGHT_HI = /(?:^|[\s,])(और|या|कि|के|का|की|को|से|में|तो|लेकिन|पर|मतलब|जैसे|वो|वह|एक|मेरा|मेरी|मुझे|थोड़ा|थोडा|और भी|जो)[\s,]*$/;
  function unfinished(t) { t = String(t || "").trim(); return MID_THOUGHT.test(t) || MID_THOUGHT_HI.test(t) || /(\.\.\.|…)$/.test(t); }
  // Part of a phone number after the assistant asked for one ("77703…"):
  // people say it in bits with pauses, and the turn used to end after six digits.
  var NUM_WORD = /^(zero|oh|one|two|three|four|five|six|seven|eight|nine|double|triple|shunya|ek|do|teen|char|chaar|paanch|panch|chhe|saat|aath|nau|शून्य|ज़ीरो|जीरो|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|डबल|ट्रिपल)$/i;
  var ASKED_NUMBER = /phone|mobile|number|e-?mail|नंबर|नम्बर|मोबाइल|फ़ोन|फोन|ईमेल/i;
  function numberGoingOn(t) {
    var last = context().slice(-1)[0];
    if (!last || last.role !== "assistant" || !ASKED_NUMBER.test(String(last.content))) return false;
    var digits = 0, other = 0;
    String(t || "").replace(/[०-९]/g, "0").split(/[\s,.;।-]+/).forEach(function (x) {
      if (!x) return;
      if (/^\+?\d+$/.test(x)) digits += x.replace(/\D/g, "").length;
      else if (NUM_WORD.test(x)) digits += /^(double|triple|डबल|ट्रिपल)$/i.test(x) ? 0 : 1;
      else other++;
    });
    return digits >= 3 && digits < 10 && digits >= other;
  }
  // Words the live listener got wrong rather than words the customer said:
  // Hindi written in Urdu script (Scribe's "Urdu" label alone is just read as
  // Hindi, see ISO: the words themselves are fine), the listener stuck repeating one word ("ive
  // ive ive", "। । ।"), letters from scripts nobody here uses (Chinese,
  // Japanese, Korean, Thai) in a Hindi sentence. "urdu", "loop", "script" or "".
  var URDU_LETTERS = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
  var FOREIGN_LETTERS = /[\u0E00-\u0E7F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;
  function misheard(t) {
    t = String(t || "");
    if (URDU_LETTERS.test(t)) return "urdu";
    if (FOREIGN_LETTERS.test(t)) return "script";
    if (/([।॥|]\s*){3,}/.test(t)) return "loop";
    // Repeated digits and number words are a phone number ("nine nine nine nine"), not a loop.
    var words = t.toLowerCase().replace(/[०-९]/g, "0").split(/[\s,.;:!?।"'()-]+/).filter(function (x) { return x && !/^\+?\d+$/.test(x) && !NUM_WORD.test(x); });
    var count = {}, run = 1, most = 0;
    for (var i = 0; i < words.length; i++) {
      run = i && words[i] === words[i - 1] ? run + 1 : 1;
      if (run >= 4) return "loop";
      count[words[i]] = (count[words[i]] || 0) + 1;
      most = Math.max(most, count[words[i]]);
    }
    return words.length >= 6 && most > words.length / 2 ? "loop" : "";
  }
  // Hear the turn's recording again (the browser keeps the last minute of
  // the mic): Urdu or stray letters as Hindi, then as English; a loop with
  // the language left open. The first clean result, or null.
  function hearAgain(fault, fromMs) {
    var clip = clipSince(Math.max(fromMs, performance.now() - 14000));
    if (!clip) return Promise.resolve(null);
    var tries = fault === "loop" ? [""] : ["hin", "eng"];
    var next = function (i) {
      if (i >= tries.length) return null;
      var ac = window.AbortController ? new AbortController() : null;
      var timer = ac && setTimeout(function () { ac.abort(); }, 8000);
      return fetch(cfg.server + "/api/listen/again" + (tries[i] ? "?lang=" + tries[i] : ""), { method: "POST", headers: { "Content-Type": "audio/wav" }, body: clip, signal: ac ? ac.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; })
        .then(function (j) {
          clearTimeout(timer);
          var text = j && String(j.text || "").trim();
          if (text && !noWords(text) && !misheard(text)) return { text: text, lang: ISO[String(j.language || "").toLowerCase()] || "" };
          return next(i + 1);
        });
    };
    return next(0);
  }
  // How long a pause ends their turn, learned per customer: some people stop
  // to think mid-sentence. It grows when they pause long and carry on, and
  // when they had to continue after being cut off; it eases back slowly.
  var PAUSE_KEY = "prestige-pause-ms";
  var pauseWait = (function () { try { return Number(localStorage.getItem(PAUSE_KEY)) || 1800; } catch (e) { return 1800; } })();
  function learnPause(ms) {
    pauseWait = Math.max(1400, Math.min(4000, Math.round(ms)));
    try { localStorage.setItem(PAUSE_KEY, String(pauseWait)); } catch (e) {}
  }
  // How soon after they stop the server is asked whether they've finished.
  // Short, since a pause mid-sentence is judged by the words; it grows only
  // when this customer got cut off anyway.
  var CHECK_KEY = "prestige-check-ms";
  var checkDelay = (function () { try { return Number(localStorage.getItem(CHECK_KEY)) || 650; } catch (e) { return 650; } })();
  function learnCheck(ms) {
    checkDelay = Math.max(650, Math.min(2000, Math.round(ms)));
    try { localStorage.setItem(CHECK_KEY, String(checkDelay)); } catch (e) {}
  }
  function waitFor(text, isFinal) {
    var w = pauseWait;
    if (!isFinal) w += 900; // the recognizer hasn't settled the words yet
    if (numberGoingOn(text)) w += 3000; // a phone number, part said
    else if (unfinished(text)) w += 1400; // "...for my", "aur", "matlab": more is coming
    else if (words(text).length < 4) w += 700; // "I want..." is rarely the whole thing
    return w;
  }
  // A turn that has just been sent, so words that follow at once can join it
  // instead of becoming a question of their own.
  var lastTurn = null; // { text }
  // Words that come within this long of sending a turn carry it on ("...5 litre
  // cooker. [pause] Its features too.") instead of being a question of their own.
  var TAKE_BACK_MS = 5000;
  // The reply just spoken, so its echo right after isn't taken as the customer.
  var echoOf = null; // { text, until }
  var speechEndAt = 0; // performance.now() when the assistant's voice last stopped

  // ---------- Whisper: what the customer actually said ----------
  // Chrome's recognizer hears words as they come, which is what tells when the
  // customer has finished; Whisper on the server (stt.js) writes down what
  // they said far better, in any language. In a voice chat the widget keeps
  // the last minute of microphone audio; at each pause it sends the current
  // turn to Whisper alongside the "have they finished?" check, and when the
  // turn ends Whisper's words are used if they differ from Chrome's. If
  // Whisper is slow or fails, Chrome's words are used.
  // On phones (and browsers without a recognizer) Whisper does all the
  // listening instead (listenPhone): the browser's recognizer there is
  // unreliable or won't share the microphone with a recording.
  var sttOn = false;
  var heardLang = ""; // the language Whisper last heard ("tamil"), sent with voice turns
  var MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  // iPhone and iPad (every iOS browser is Safari inside): its recognizer's
  // continuous mode is unreliable, so it listens phrase by phrase there.
  var IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  // Trial on iPhone: keep the mic open while it speaks (Safari's play-and-record
  // audio session), so the customer can talk over it as on Android. Off until
  // checked on real iPhones that the loudspeaker stays loud.
  var IOS_TALKOVER = (function () {
    if (!IOS) return false;
    try {
      if (/[?&]talkover=1\b/.test(location.search)) localStorage.setItem("prestige-talkover", "1");
      if (/[?&]talkover=0\b/.test(location.search)) localStorage.removeItem("prestige-talkover");
      return localStorage.getItem("prestige-talkover") === "1";
    } catch (e) { return false; }
  })();
  // iPhone without the trial: the mic is let go while the voice plays, so the
  // voice waits until this long after the customer's last word. Words in that
  // time carry the question on, the way they do on Android.
  var IOS_WAIT_MS = 3000, iosHold = 0;
  // Whisper-only listening: on phones, without a recognizer, or when chosen for
  // testing (localStorage "prestige-listen" = "whisper" or "chrome").
  var listenPref = (function () { try { return localStorage.getItem("prestige-listen") || ""; } catch (e) { return ""; } })();
  function phoneMode() { return sttOn && listenPref !== "chrome" && (MOBILE || !SR || listenPref === "whisper"); }
  var recorder = null; // { ctx, stream, node, chunks: [{ t, data, rms, ms }], rate }
  // ---------- microphone permission ----------
  // Chrome (computer and Android) keeps "Allow" for the site. Safari on iPhone
  // asks again on every new visit unless the site is set to Allow in Safari
  // (its own rule; a page can't change it), so a customer who allowed it
  // before is told once how to stop the question.
  var MIC_KEY = "prestige-mic-ok", TIP_KEY = "prestige-mic-tip", micAskedBefore = false;
  // The mic's states, each with its own words (docs/microphone-permission.md):
  //   granted    allowed: listens at once, nothing asked
  //   asking     the browser's Allow/Cancel question is open: "Tap Allow…", never "Listening…"
  //   cancelled  they tapped Cancel (the browser will ask again): "Tap the mic again and choose Allow"
  //   blocked    turned off for the site, or taken away later: the steps to turn it on
  //   no mic     no microphone on the device: type instead
  //   busy       another app (a call, a recording) has it: close that and tap again
  // micAsking: 0 not asking, 1 asking but nothing shown yet (it may already be allowed), 2 question on screen.
  var micAsking = 0, MIC_ASK = "Tap Allow to use the microphone…";
  var IOS_SAFARI = IOS && !/CriOS|FxiOS|EdgiOS|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);
  function micState(done) {
    try { navigator.permissions.query({ name: "microphone" }).then(function (p) { done(p.state); }, function () { done(""); }); } catch (e) { done(""); }
  }
  function micHelp(blocked) {
    if (!blocked) return "Tip: so your iPhone doesn't ask for the microphone on every visit, tap **aA** in the address bar → **Website Settings** → **Microphone** → **Allow**.";
    if (IOS_SAFARI) return "The microphone is turned off for this site. To turn it on: tap **aA** in the address bar → **Website Settings** → **Microphone** → **Allow**. Then tap the mic again.";
    if (IOS) return "The microphone is turned off for this site. Allow it in your browser's settings (or open this page in Safari), then tap the mic again.";
    if (/Android/i.test(navigator.userAgent)) return "The microphone is turned off for this site. To turn it on: tap the icon left of the web address → **Permissions** → **Microphone** → **Allow**. Then tap the mic again.";
    return "The microphone is turned off for this site. To turn it on: click the icon left of the web address → **Microphone** → **Allow**. Then click the mic again.";
  }
  // The mic couldn't be had: stop listening (never "Listening…" with no mic) and say what to do.
  function micRefused(e) {
    if (listening && listening.cancel) listening.cancel();
    stopRecorder(); // the next tap asks for the mic afresh
    stopCloudWatch();
    if (current) { current.stop(); current = null; }
    setVoiceMode(false);
    setMood("");
    micAsking = 0;
    var name = (e && e.name) || "";
    if (/NotFound|DevicesNotFound|Overconstrained/.test(name)) { setStatus("No microphone found on this device. Please type your question."); return; }
    if (/NotReadable|TrackStart|AbortError/.test(name)) { setStatus("The microphone is in use by another app (a call or a recording). Close it, then tap the mic again."); return; }
    if (name !== "NotAllowedError" && name !== "SecurityError") { setStatus("The microphone isn't working right now. Please type your question."); return; }
    micState(function (state) {
      if (state === "denied" || (IOS && micAskedBefore)) { setStatus("Microphone is off for this site."); bubble("bot", micHelp(true)); }
      else setStatus("No microphone access. Tap the mic again and choose Allow.");
    });
  }
  function startRecorder() {
    if (!(sttOn || useCloud()) || recorder || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    // The audio engine is made right away, inside the tap: iPhones only let a tap start audio.
    var AC = window.AudioContext || window.webkitAudioContext, ctx;
    try { ctx = new AC({ sampleRate: 16000 }); } catch (e) { ctx = new AC(); }
    if (ctx.resume) ctx.resume();
    var r = recorder = { chunks: [], rate: ctx.sampleRate, ctx: ctx, stream: null, node: null };
    if (IOS_TALKOVER) try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch (e) {}
    // Allowed on an earlier visit, and asked again now: an iPhone. Said once (twice at most) how to stop it.
    try { micAskedBefore = localStorage.getItem(MIC_KEY) === "1"; } catch (e) {}
    var askState = "";
    // Already allowed: nothing to say. Otherwise the browser's question is on
    // screen until they answer it, and the status says so instead of "Listening…".
    micAsking = 1;
    var showAsk = function () { if (micAsking === 1 && recorder === r) { micAsking = 2; setStatus(MIC_ASK); } };
    micState(function (st) { askState = st; if (st !== "granted") showAsk(); });
    setTimeout(showAsk, 1500); // the browser didn't say (older Safari) and still no mic: a question is open
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: !useCloud(), channelCount: 1 } }).then(function (stream) {
      if (recorder !== r) { stream.getTracks().forEach(function (k) { k.stop(); }); return; }
      var asked = micAsking === 2;
      micAsking = 0;
      if (asked && statusEl.textContent === MIC_ASK) setStatus(listening ? "Listening… take your time" : "");
      watchMic(r, stream);
      try {
        localStorage.setItem(MIC_KEY, "1");
        var tips = Number(localStorage.getItem(TIP_KEY) || 0);
        if (IOS_SAFARI && micAskedBefore && askState !== "granted" && tips < 2 && !startRecorder.tipped) {
          startRecorder.tipped = true;
          localStorage.setItem(TIP_KEY, String(tips + 1));
          bubble("bot", micHelp(false));
        }
      } catch (e) {}
      var node = ctx.createScriptProcessor(2048, 1, 1); // about 1/8 s at 16 kHz
      node.onaudioprocess = function (e) {
        var now = performance.now(), d = new Float32Array(e.inputBuffer.getChannelData(0)), sum = 0;
        for (var i = 0; i < d.length; i++) sum += d[i] * d[i];
        var c = { t: now, data: d, rms: Math.sqrt(sum / d.length), ms: d.length / r.rate * 1000 };
        r.chunks.push(c);
        while (r.chunks.length && r.chunks[0].t < now - 60000) r.chunks.shift();
        if (phone) phoneHears(c);
        if (cloud && cloud.sending) cloud.feed(c.data, r.rate, c.rms);
      };
      var src = ctx.createMediaStreamSource(stream);
      src.connect(node);
      node.connect(ctx.destination); // silent, but the node only runs when connected
      r.stream = stream; r.node = node; r.src = src;
      if (r.away) { r.away = false; micAway(); }
    }).catch(function (e) {
      problem("mic_blocked", e ? (e.name || "") + ": " + (e.message || "") : "");
      if (recorder !== r) return;
      micAsking = 0;
      recorder = null;
      try { ctx.close(); } catch (e) {}
      if (phone) cancelPhone();
      micRefused(e);
    });
  }
  // Allowed, then taken away in the browser's settings while the chat is open:
  // stop listening and show how to turn it back on.
  function watchMic(r, stream) {
    var lost = function () { if (recorder === r) micState(function (st) { if (st === "denied" && recorder === r) micRefused({ name: "NotAllowedError" }); }); };
    try { stream.getAudioTracks().forEach(function (k) { k.addEventListener("ended", lost); }); } catch (e) {}
    try { navigator.permissions.query({ name: "microphone" }).then(function (p) { p.onchange = function () { if (p.state === "denied") lost(); }; }, function () {}); } catch (e) {}
  }
  function stopRecorder() {
    var r = recorder;
    recorder = null;
    micAsking = 0;
    if (!r) return;
    try { if (r.node) r.node.disconnect(); } catch (e) {}
    try { if (r.stream) r.stream.getTracks().forEach(function (k) { k.stop(); }); } catch (e) {}
    try { if (r.ctx) r.ctx.close(); } catch (e) {}
  }
  // While a page holds the mic, an iPhone plays every sound through the quiet
  // call earpiece, whatever the volume. So on an iPhone the mic is let go
  // while the assistant speaks (full loudspeaker volume, and its voice can't
  // come back as the customer's) and taken back when it stops.
  function micAway() {
    var r = recorder;
    if (!IOS || IOS_TALKOVER) return;
    stopCloudWatch(); // the window for carrying on is over once the voice starts
    if (!r || r.away) return;
    r.away = true;
    r.seq = (r.seq || 0) + 1; // a micBack still waiting for the mic is now stale
    if (!r.stream) return; // still starting: let go as soon as it has started
    try { if (r.src) r.src.disconnect(); r.stream.getTracks().forEach(function (k) { k.stop(); }); } catch (e) {}
    r.stream = null; r.src = null;
  }
  function micBack() {
    var r = recorder;
    if (!r || !r.away) return;
    r.away = false;
    // Still starting (its first getUserMedia pending): it connects the mic itself.
    if (!r.node) return;
    var seq = r.seq = (r.seq || 0) + 1;
    if (r.ctx && r.ctx.resume) r.ctx.resume();
    if (IOS_TALKOVER) try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch (e) {}
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: !useCloud(), channelCount: 1 } }).then(function (stream) {
      if (recorder !== r || r.away || r.seq !== seq) { stream.getTracks().forEach(function (k) { k.stop(); }); return; }
      try { if (r.src) r.src.disconnect(); if (r.stream) r.stream.getTracks().forEach(function (k) { k.stop(); }); } catch (e) {}
      var src = r.ctx.createMediaStreamSource(stream);
      src.connect(r.node);
      r.stream = stream; r.src = src;
    }).catch(function (e) { if (recorder === r && seq === r.seq) micRefused(e); }); // asked again and refused: don't look like it listens
  }
  // The audio from `from` (a performance.now() time) until now, as 16 kHz WAV, or null.
  function clipSince(from) {
    var r = recorder;
    if (!r || !r.chunks.length) return null;
    var parts = r.chunks.filter(function (c) { return c.t >= from; });
    var n = parts.reduce(function (s, c) { return s + c.data.length; }, 0);
    if (n < r.rate * 0.4) return null; // under 0.4 s: nothing to write down
    if (n > r.rate * 14.5) return null; // Whisper hears 15 s at most (stt.js); Chrome's words for longer turns
    var step = r.rate / 16000, out = new Int16Array(Math.floor(n / step)), all = new Float32Array(n), at = 0;
    parts.forEach(function (c) { all.set(c.data, at); at += c.data.length; });
    for (var i = 0; i < out.length; i++) { var v = Math.max(-1, Math.min(1, all[Math.floor(i * step)])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    var buf = new ArrayBuffer(44 + out.length * 2), dv = new DataView(buf);
    var str = function (o, s) { for (var j = 0; j < s.length; j++) dv.setUint8(o + j, s.charCodeAt(j)); };
    str(0, "RIFF"); dv.setUint32(4, 36 + out.length * 2, true); str(8, "WAVE"); str(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 16000, true);
    dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); str(36, "data"); dv.setUint32(40, out.length * 2, true);
    new Int16Array(buf, 44).set(out);
    return new Blob([buf], { type: "audio/wav" });
  }
  // Whisper's words for the turn that started at `from`: a promise of text or null.
  function whisper(from) {
    var clip = clipSince(from);
    if (!clip) return null;
    var ac = window.AbortController ? new AbortController() : null;
    var timer = ac && setTimeout(function () { ac.abort(); }, 6000);
    return fetch(cfg.server + "/api/stt", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: clip, signal: ac ? ac.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { clearTimeout(timer); if (j && j.language) heardLang = j.language; return j && j.text ? j.text : null; })
      .catch(function () { clearTimeout(timer); return null; });
  }
  // What Whisper sometimes "hears" in silence or noise.
  var NOT_SPEECH = /^\W*(thank you|thanks for watching|subtitles?\b.*|you|bye|\[[^\]]*\]|\([^)]*\))\W*$/i;
  // The same words, however they're written ("four" / "4", "liter" / "litre", case, punctuation).
  var NUMS = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", ek: "1", do: "2", teen: "3", char: "4", chaar: "4", paanch: "5", panch: "5" };
  function sameWords(a, b) {
    var norm = function (t) { return words(t).map(function (w) { return NUMS[w] || w; }).join(" "); };
    return norm(a) === norm(b);
  }
  // The words to send: Whisper's when they differ from Chrome's at all (a
  // product name is often just one word: "swatch" for "Svachh"), and then the
  // answer prepared from Chrome's words is dropped; otherwise Chrome's, with
  // that answer. Waits at most 2.5 s for Whisper.
  function settle(chromeText, ready, heard, prefix, commit) {
    if (!heard) return commit(chromeText, ready);
    var over = false;
    if (voiceMode) { setStatus("Thinking…"); setMood("think"); }
    var timer = setTimeout(function () { use(null); }, 2500);
    function use(w) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      if (!w || NOT_SPEECH.test(w) || !words(w).length) return commit(chromeText, ready);
      var text = ((prefix ? prefix + " " : "") + w).trim();
      if (sameWords(text, chromeText)) return commit(chromeText, ready);
      if (ready) ready.drop();
      commit(text, null);
    }
    heard.then(use, function () { use(null); });
  }

  // ---------- phones: Whisper does the listening ----------
  // How loud the microphone is tells when the customer speaks and pauses; at
  // a pause Whisper writes down the turn so far and the server judges, as on
  // a computer, whether they've finished ("I want a cooker for my..." hasn't).
  // To interrupt the assistant on a phone they tap the mic: its own voice
  // reaches the microphone through the speaker.
  var phone = null; // the turn being listened to: { state: wait | speaking | checking | more, ... }
  function listenPhone() {
    if (busy) return;
    stopSpeaking();
    stopBarge();
    cancelPhone();
    if (!recorder) startRecorder();
    var p = phone = { state: "wait", floor: 0.004, loud: 0, startAt: 0, quietSince: 0, text: "", prep: null, check: null, misses: 0 };
    listening = { phone: p, finish: function () { if (p.state === "wait") { cancelPhone(); setVoiceMode(false); } else endPhone(p); }, cancel: cancelPhone };
    micBtn.classList.add("live");
    setStatus("Listening… take your time");
    setMood("listen");
    // Nothing said for a whole minute: put the mic away, and say so.
    p.idle = setTimeout(function () {
      if (phone !== p || p.state !== "wait") return;
      cancelPhone();
      setVoiceMode(false);
      setStatus("The mic went to sleep after a quiet minute. Tap it to talk again.");
    }, 60000);
  }
  function cancelPhone() {
    var p = phone;
    phone = null;
    if (!p) return;
    clearTimeout(p.idle);
    if (p.prep) p.prep.drop();
    if (listening && listening.phone === p) listening = null;
  }
  // Every 1/8 s of audio while a phone turn is open.
  function phoneHears(c) {
    var p = phone;
    if (!p) return;
    // Speech is clearly louder than the room's own noise, which is learned while it's quiet.
    var loud = c.rms > Math.max(0.012, p.floor * 3);
    if (p.state === "wait") {
      if (!loud) p.floor = p.floor * 0.9 + c.rms * 0.1;
      p.loud = loud ? p.loud + c.ms : 0;
      // A quarter second of speech (a cough or a click is shorter) starts the turn,
      // from a little before, so the first word isn't clipped.
      if (p.loud >= 250) {
        p.state = "speaking";
        p.startAt = Math.max(c.t - p.loud - 400, speechEndAt + 200);
        p.quietSince = 0;
        clearTimeout(p.idle);
        setStatus("Listening… go on");
      }
      return;
    }
    if (loud) {
      p.quietSince = 0;
      if (p.state !== "speaking") {
        // They carried on after a pause: the turn goes on, and the answer prepared so far is dropped.
        p.state = "speaking";
        if (p.prep) { p.prep.drop(); p.prep = null; }
        p.check = null;
        setStatus("Listening… go on");
      }
      return;
    }
    if (!p.quietSince) p.quietSince = c.t;
    var quiet = c.t - p.quietSince;
    if (p.state === "speaking" && quiet >= 900) checkPhone(p);
    // Judged "not finished" but they've stayed quiet: answer what they said.
    else if (p.state === "more" && quiet >= Math.max(3500, pauseWait * 2)) endPhone(p);
  }
  // A pause: Whisper writes down the turn so far, then "have they finished?".
  function checkPhone(p) {
    p.state = "checking";
    var mine = p.check = {};
    var heard = whisper(p.startAt);
    setStatus("…");
    setMood("think");
    (heard || Promise.resolve(null)).then(function (text) {
      if (phone !== p || p.check !== mine) return;
      if (!text || NOT_SPEECH.test(text) || !words(text).length) {
        // Nothing Whisper could write down (noise, or it failed): listen again.
        p.misses++;
        p.state = "wait"; p.loud = 0; p.startAt = 0;
        setMood("listen");
        setStatus(p.misses >= 2 ? "Sorry, I didn't catch that. Please say it again, or type it." : "Listening… take your time");
        return;
      }
      p.text = text;
      input.value = text;
      var prep = p.prep = prepareAnswer(text);
      prep.ready.then(function (v) {
        if (phone !== p || p.prep !== prep) return v === "done" && prep.drop();
        if (v === "done") return finishPhone(p, text, prep);
        if (v === "more") { p.state = "more"; setMood("listen"); setStatus("Listening… go on"); return; }
        finishPhone(p, text, null); // the server couldn't judge: the pause decides
      });
    });
  }
  // Tapping the mic ("I'm done"), or a long silence after "not finished".
  function endPhone(p) {
    if (p.text && p.state !== "speaking") return finishPhone(p, p.text, null);
    var heard = whisper(p.startAt);
    p.check = {};
    (heard || Promise.resolve(null)).then(function (text) {
      if (phone !== p) return;
      if (text && !NOT_SPEECH.test(text) && words(text).length) finishPhone(p, text, null);
      else { cancelPhone(); listenPhone(); }
    });
  }
  function finishPhone(p, text, ready) {
    if (phone !== p) return ready && ready.drop();
    if (p.prep && p.prep !== ready) p.prep.drop();
    p.prep = null;
    clearTimeout(p.idle);
    phone = null;
    if (listening && listening.phone === p) listening = null;
    input.value = "";
    lastTurn = { text: text };
    send(text, "voice", ready);
  }

  // Sends what they've said so far, asking the server whether they're done.
  // ready resolves to "done" (the answer is streaming), "more" or "error".
  function prepareAnswer(text) {
    // A tester's spoken note isn't a question: nothing goes to the assistant.
    if (isNote(text)) return { text: text, aborter: null, ready: Promise.resolve("error"), drop: function () {} };
    var p = { text: text, aborter: window.AbortController ? new AbortController() : null, reader: null, dec: null, leftover: "" };
    p.ready = fetch(cfg.server + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: context().concat([{ role: "user", content: text }]), mode: "voice", visitor: visitor, verified: verified, page: pageUrl(), spoken: heardLang || undefined, lang: chosenLang.name || undefined, focus: focusUrl(), turnCheck: true, tester: tester || undefined }),
      signal: p.aborter ? p.aborter.signal : undefined,
    }).then(async function (res) {
      noteLang(res);
      if (!res.ok || !res.body) return "error";
      var reader = res.body.getReader(), dec = new TextDecoder(), got = "";
      while (!got) {
        var r = await reader.read();
        if (r.done) break;
        got += dec.decode(r.value, { stream: true });
      }
      if (got.charAt(0) === "\u0015") return "more";
      if (got.charAt(0) !== "\u0006") { p.drop(); return "error"; }
      p.reader = reader;
      p.dec = dec;
      p.leftover = got.slice(1);
      return "done";
    }).catch(function () { return "error"; });
    p.drop = function () { if (p.aborter) p.aborter.abort(); };
    return p;
  }

  // One customer turn. heard() on every recognizer update; commit(text, ready)
  // once they've finished, with the answer already started when there is one.
  // prefix: the start of a sentence that got cut off.
  function turnEnder(prefix, commit) {
    // startAt: when their words began (for the Whisper clip); clipFloor: not
    // before the assistant's voice stopped; noWhisper: the clip would hold it.
    var t = { text: "", lastAt: 0, lastFinal: false, prep: null, verdict: "", wantEnd: false, over: false, prepTimer: null, endTimer: null, startAt: 0, clipFloor: 0, noWhisper: false };
    var full = function (text) { return ((prefix ? prefix + " " : "") + (text == null ? t.text : text)).trim(); };
    function end(ready) {
      if (t.over) return;
      t.over = true;
      clearTimeout(t.prepTimer);
      clearTimeout(t.endTimer);
      var prepHeard = t.prep && t.prep.text === full() ? t.prep.heard : null;
      if (t.prep && t.prep.p !== ready) t.prep.p.drop();
      // The answer handed on now belongs to send(); cancel() mustn't stop it.
      if (ready) t.prep = null;
      var heard = sttOn && !t.noWhisper && t.startAt ? prepHeard || whisper(t.startAt) : null;
      settle(full(), ready || null, heard, prefix, commit);
    }
    function prepare() {
      var text = full();
      if (t.over || !text || (t.prep && t.prep.text === text)) return;
      if (t.prep) t.prep.p.drop();
      // Whisper starts now too, so its words are usually back by the time the turn ends.
      var mine = { text: text, p: prepareAnswer(text), heard: sttOn && !t.noWhisper && t.startAt ? whisper(t.startAt) : null };
      t.prep = mine;
      t.verdict = "";
      mine.p.ready.then(function (v) {
        if (t.over || t.prep !== mine) return v === "done" && mine.p.drop();
        t.verdict = v;
        if (v === "done") return end(mine.p);
        if (v === "more") {
          // Not finished: give them a good while longer to go on. If the words
          // themselves don't dangle, the judgement may be wrong, so wait less.
          setStatus("Listening… go on");
          clearTimeout(t.endTimer);
          var dangling = MID_THOUGHT.test(text) || words(text).length < 3;
          var wait = numberGoingOn(text) ? Math.max(6000, pauseWait * 2) : dangling ? Math.max(4500, pauseWait * 2) : pauseWait + 1500;
          t.endTimer = setTimeout(function () { end(null); }, Math.max(0, t.lastAt + wait - Date.now()));
          return;
        }
        if (t.wantEnd) end(null); // the server couldn't judge: the pause decides
      });
    }
    // The pause has lasted the customer's usual length.
    function paused() {
      if (t.over || t.verdict === "more") return;
      if (t.prep && t.prep.text === full() && !t.verdict) { t.wantEnd = true; return; } // a verdict is on its way
      end(null);
    }
    t.full = full;
    t.heard = function (text, isFinal) {
      if (t.over) return;
      var now = Date.now();
      // Chrome's first words arrive about a second after they're said.
      if (!t.startAt) t.startAt = Math.max(performance.now() - 1500, t.clipFloor);
      if (text !== t.text) {
        // They went quiet after a finished phrase and then carried on: learn that pause.
        if (t.lastFinal && now - t.lastAt > pauseWait * 0.6) learnPause(Math.max(pauseWait, (now - t.lastAt) * 1.25));
        if (t.prep) { t.prep.p.drop(); t.prep = null; }
        t.verdict = "";
        t.wantEnd = false;
        setStatus("Listening… take your time");
      }
      t.text = text;
      t.lastAt = now;
      t.lastFinal = isFinal;
      clearTimeout(t.prepTimer);
      clearTimeout(t.endTimer);
      // Check sooner after settled words; a customer who pauses a lot gets more room.
      t.prepTimer = setTimeout(prepare, (isFinal ? 0 : 600) + checkDelay);
      t.endTimer = setTimeout(paused, waitFor(full(), isFinal));
    };
    t.finishNow = function () { if (t.text) end(t.verdict === "done" ? t.prep.p : null); };
    t.cancel = function () {
      t.over = true;
      clearTimeout(t.prepTimer);
      clearTimeout(t.endTimer);
      if (t.prep) t.prep.p.drop();
    };
    return t;
  }

  // ---------- speech input ----------
  // The mic keeps going through pauses ("I want a cooker... for my mother...")
  // until turnEnder says they've finished. Chrome stops its recognizer on its
  // own now and then; it's restarted at once and the words kept.
  var listening = null; // { finish(), cancel() } while the mic is taking the customer's turn
  // ---------- listening with ElevenLabs Scribe (when the server offers it) ----------
  // The page records the mic itself (with the device's echo cancellation) and
  // streams it to Scribe, which writes the words as they're spoken, detects
  // the language and predicts when the customer has finished: no browser
  // recognizer restarts, any language, any phone. One connection serves the
  // whole conversation; audio is sent only while it's the customer's turn
  // (Scribe bills the audio it gets). Anything wrong: Chrome's recognizer listens instead.
  var cloudOn = false, cloudBroken = false, cloud = null, cloudDrops = [];
  // How loud the customer's voice must be for the gate to open (RMS, gain control off); learned per customer.
  var nearOpen = 0.008;
  // The customer's own speaking level, learnt only from turns that were
  // answered (pendingLevel: the turn just sent, until the server says it was
  // meant for the assistant). Someone else talking nearby doesn't teach it.
  var customerLevel = 0, pendingLevel = 0, notForMeRun = 0;
  // The chat's language, as the server decided it from the customer's words
  // (X-Reply-Lang). The listener is opened in it from the next turn on, so a
  // chat that started in English stays written down in English ("umm", "a").
  var chatLang = "";
  var SCRIBE_CODE = { english: "en", hinglish: "hi", hindi: "hi", marathi: "mr", bengali: "bn", tamil: "ta", telugu: "te", gujarati: "gu", kannada: "kn", malayalam: "ml" };
  // Only an English chat locks the listener (so "umm" isn't written in another
  // script). A Tamil or Hindi chat keeps it on auto, or a customer who switches to
  // English ("I told you to switch to English") is written down in Tamil letters.
  function scribeLang() { return chosenLang.code !== "auto" ? chosenLang.code : chatLang === "english" ? "en" : ""; }
  function noteLang(res) {
    var l = res && res.headers && res.headers.get("X-Reply-Lang");
    if (l && SCRIBE_CODE[l]) chatLang = l;
  }
  var ISO = { en: "english", eng: "english", hi: "hindi", hin: "hindi", ur: "hindi", urd: "hindi", bn: "bengali", ben: "bengali", ta: "tamil", tam: "tamil", te: "telugu", tel: "telugu", mr: "marathi", mar: "marathi", gu: "gujarati", guj: "gujarati", kn: "kannada", kan: "kannada", ml: "malayalam", mal: "malayalam" };
  var SCRIBE_RATES = [8000, 16000, 22050, 24000, 44100, 48000];
  function useCloud() { return cloudOn && !cloudBroken && !!window.WebSocket && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
  function closeCloud() {
    var c = cloud;
    cloud = null;
    cloudWatch = null;
    if (!c) return;
    clearInterval(c.keep);
    c.sending = false; c.onMessage = null; c.onFail = null;
    try { if (c.ws) c.ws.close(); } catch (e) {}
  }
  function openCloud() {
    // Opened in another language than the chat's: a new connection in the
    // chat's language. Only the connection is swapped: whoever is asking for
    // it now (a turn, or the interrupt listener) gets the new one.
    // Only an idle one: a connection still carrying their words (talking over
    // the answer, then on into their turn) keeps them; the swap waits a turn.
    if (cloud && !cloud.sending && cloud.lang !== scribeLang()) {
      var old = cloud;
      cloud = null;
      clearInterval(old.keep);
      old.sending = false; old.onMessage = null; old.onFail = null;
      try { if (old.ws) old.ws.close(); } catch (e) {}
    }
    if (cloud && cloud.ws && cloud.ws.readyState === 1) return Promise.resolve(cloud);
    if (cloud && cloud.opening) return cloud.opening;
    var c = cloud = { ws: null, sending: false, pcm: [], pcmLen: 0, lastSent: 0, rate: 16000, onMessage: null, onFail: null, lang: scribeLang() };
    function send(int16, commit) {
      if (!c.ws || c.ws.readyState !== 1) return;
      var bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength), bin = "";
      for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      c.ws.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: btoa(bin), commit: !!commit, sample_rate: c.rate }));
      c.lastSent = Date.now();
    }
    // Mic audio in (Float32 at the recorder's rate), 16-bit PCM out about every
    // quarter second, through the near-voice gate: Scribe gets the customer's
    // voice and silence in place of everything else, so people talking across
    // the room never become a question. (Measured in an office with the
    // device's gain control off: a voice near the laptop 0.012-0.03, a
    // conversation across the room mostly under 0.008 with short peaks.)
    // The gate opens on three loud chunks in a row (about 0.4 s), sends the
    // half second before it too so the first word isn't cut, and closes after
    // about 0.9 s of quiet. After each turn it learns how loud this customer is.
    c.feed = function (data, rate, rms) {
      var step = rate === c.rate ? 1 : rate / c.rate;
      var n = Math.floor(data.length / step), out = new Int16Array(n);
      for (var i = 0; i < n; i++) { var v = Math.max(-1, Math.min(1, data[Math.floor(i * step)])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
      var g = c.gate, push = function (x) { c.pcm.push(x); c.pcmLen += x.length; };
      if (!g.open) {
        g.run = rms >= nearOpen ? g.run + 1 : 0;
        g.pre.push(out);
        if (g.pre.length > 4) g.pre.shift();
        if (g.run >= 3) { g.open = true; g.quiet = 0; g.pre.forEach(push); g.pre = []; }
        else {
          push(new Int16Array(n));
          // Someone is talking but never loud enough: say how to be heard.
          if (rms >= 0.003) g.faint += n / c.rate;
        }
      } else {
        push(out);
        if (rms >= nearOpen * 0.45) { g.quiet = 0; g.levels.push(rms); } else if (++g.quiet > 7) { g.open = false; g.run = 0; }
      }
      if (c.pcmLen >= c.rate / 4) c.flush(false);
    };
    c.gate = { open: false, run: 0, quiet: 0, pre: [], levels: [], faint: 0 };
    c.flush = function (commit) {
      var all = new Int16Array(c.pcmLen), at = 0;
      c.pcm.forEach(function (x) { all.set(x, at); at += x.length; });
      c.pcm = []; c.pcmLen = 0;
      send(all.length ? all : new Int16Array(160), commit);
    };
    var rate = recorder ? recorder.rate : 16000;
    c.rate = SCRIBE_RATES.indexOf(rate) >= 0 ? rate : 16000;
    c.opening = fetch(cfg.server + "/api/listen/token", { method: "POST" }).then(function (r) {
      if (!r.ok) { problem("scribe_failed", "token " + r.status); throw new Error("token " + r.status); }
      return r.json();
    }).then(function (j) {
      return new Promise(function (ok, bad) {
        var url = j.url + "&token=" + encodeURIComponent(j.token) + "&audio_format=pcm_" + c.rate + (c.lang ? "&language_code=" + c.lang : "");
        var ws = c.ws = new WebSocket(url), started = false;
        var t = setTimeout(function () { bad(new Error("no session")); try { ws.close(); } catch (e) {} }, 7000);
        ws.onmessage = function (e) {
          var m;
          try { m = JSON.parse(e.data); } catch (err) { return; }
          var type = m.message_type || "";
          if (type === "session_started") { started = true; clearTimeout(t); return ok(c); }
          // Not fatal: a commit with no speech in it, or commits too close together.
          if (type === "insufficient_audio_activity" || type === "commit_throttled" || type === "warning") return;
          if (/error|exceeded|terms|limited|overflow|exhausted/.test(type)) {
            if (window.console) console.warn("Scribe:", type, m.error || "");
            problem("scribe_failed", type + (m.error ? ": " + m.error : ""));
            // The account can't listen (key, credit, terms, limits): Chrome's recognizer from now on.
            if (/auth|quota|terms|rate_limited|exhausted/.test(type)) cloudBroken = true;
            if (c.onFail) c.onFail(type);
            try { ws.close(); } catch (err) {}
            return;
          }
          if (c.onMessage) c.onMessage(m);
        };
        ws.onerror = function () { clearTimeout(t); if (!started) { problem("scribe_failed", "couldn't connect"); bad(new Error("socket")); } };
        ws.onclose = function () { clearTimeout(t); if (cloud === c) cloud = null; clearInterval(c.keep); if (started && c.onFail) c.onFail("closed"); };
      });
    });
    // While the assistant speaks nothing is sent; Scribe closes a quiet
    // connection after 15 s, so a tenth of a second of silence keeps it open.
    c.keep = setInterval(function () { if (!c.sending && c.ws && c.ws.readyState === 1 && Date.now() - c.lastSent > 9000) send(new Int16Array(c.rate / 10), false); }, 3000);
    return c.opening;
  }
  // ---------- talking over the answer, with Scribe ----------
  // The mic keeps streaming to Scribe while the answer is spoken. The
  // device's echo cancellation and the near-voice gate keep most of the
  // answer's own sound out; what still gets through is judged like the
  // browser's talk-over: only words that aren't the answer's own (or "wait",
  // "ruko") count as the customer. Then the voice stops, the assistant keeps
  // only what was heard, and their words become the next question.
  var cloudWatch = null, cloudKeepGate = false, cloudPrefix = "";
  // The first half of a question they carried on from: its bubble stays and becomes the whole question.
  var carried = null;
  // The customer typed in the box themselves (the mic's words are put there by code).
  var typed = false;
  // Not on iPhones: there the mic is let go while the assistant speaks (micAway), so they tap to interrupt.
  function cloudBargeOn() { return cfg.cloudTalkOver && useCloud() && (!IOS || IOS_TALKOVER); }
  function stopCloudWatch(keepSending) {
    var w = cloudWatch;
    cloudWatch = null;
    if (w && w.c && w.c.onMessage === w.handler) { w.c.onMessage = null; w.c.onFail = null; if (!keepSending) w.c.sending = false; }
  }
  // Text that starts with a run of the answer's own words (3 or more in its
  // order): the echo heard just before the customer spoke. The rest is theirs.
  function dropEchoStart(text, replyText) {
    var raw = String(text).trim().split(/\s+/), sw = words(speakable(replyText || "")), pairs = {}, n = 0;
    sw.forEach(function (x, i) { if (i) pairs[sw[i - 1] + " " + x] = 1; });
    var norm = raw.map(function (x) { return words(x)[0] || ""; });
    while (n + 1 < norm.length && pairs[norm[n] + " " + norm[n + 1]]) n++;
    return n >= 2 ? raw.slice(n + 1).join(" ") : String(text).trim();
  }
  // What the mic heard while a turn was being judged, as one message: the
  // finished words (each turn once; Scribe sends it with and without
  // timestamps), or else the words still coming.
  function heldTurn(held) {
    var done = [], partial = "";
    (held || []).forEach(function (m) {
      var t = (m.text || "").trim();
      if (/^committed_transcript/.test(m.message_type)) { if (t && done[done.length - 1] !== t) done.push(t); partial = ""; }
      else partial = t;
    });
    return done.length ? { message_type: "committed_transcript", text: done.join(" ") } : partial ? { message_type: "partial_transcript", text: partial } : null;
  }
  // beforeVoice: iPhone, listening only until the voice starts (iosHold).
  function startCloudBarge(me, beforeVoice) {
    if (!voiceMode || !(cloudBargeOn() || (beforeVoice && useCloud()))) return;
    var w = cloudWatch = { me: me, c: null, handler: null, held: [] };
    openCloud().then(function (c) {
      if (cloudWatch !== w || current !== me || !voiceMode) return;
      w.c = c;
      c.pcm = []; c.pcmLen = 0;
      c.gate = { open: false, run: 0, quiet: 0, pre: [], levels: [], faint: 0 };
      c.sending = true;
      c.onFail = function () { if (cloudWatch === w) cloudWatch = null; c.sending = false; };
      w.handler = c.onMessage = function (m) {
        if (cloudWatch !== w || current !== me) return;
        var t = (m.text || "").trim(), type = m.message_type, done = /^committed_transcript/.test(type);
        if (!t || noWords(t) || !(done || type === "partial_transcript")) return;
        // The server hasn't said yet whether the turn just sent was meant for the
        // assistant: hold this. Cutting in now would stitch other people's talk
        // onto it and send it again and again while they keep talking.
        if (!me.ready()) { w.held.push(m); return; }
        var reply = me.text();
        if (!isCustomer(t, reply)) return; // its own voice coming back
        // Nothing of the answer heard yet and it was only just sent: they hadn't finished.
        var cutOff = !!(lastTurn && me.canTakeBack());
        stopCloudWatch(true);
        me.stop(cutOff);
        stopSpeaking();
        current = null;
        echoOf = { text: reply, until: Date.now() + 1500 };
        if (cutOff) cloudPrefix = lastTurn.text;
        setStatus("Listening… go ahead");
        if (done && STOP_ONLY.test(t) && !cloudPrefix) {
          input.value = "";
          (function go(tries) {
            if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
            listen();
            setStatus("Listening… I've stopped, go ahead");
          })(0);
          return;
        }
        if (done) {
          // Scribe already ended their turn: ask it now.
          var said = dropEchoStart(t, reply);
          if (cloudPrefix) { said = cloudPrefix + " " + said; cloudPrefix = ""; }
          lastWordsAt = Date.now();
          (function go(tries) {
            if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
            lastTurn = { text: said };
            input.value = "";
            send(said, "voice");
          })(0);
          return;
        }
        // Still talking: the same connection carries on as their turn.
        input.value = dropEchoStart(t, reply);
        cloudKeepGate = true;
        (function go(tries) {
          if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
          listen();
        })(0);
      };
    }).catch(function () { if (cloudWatch === w) cloudWatch = null; });
  }

  // Debugging in a real browser: localStorage "prestige-debug" = "1" shows the
  // listening state as window.prestigeDebug() (levels, gate, connection).
  try {
    if (localStorage.getItem("prestige-debug")) window.prestigeDebug = function () {
      var r = recorder, c = cloud;
      return {
        nearOpen: nearOpen, useCloud: useCloud(), cloudOn: cloudOn, cloudBroken: cloudBroken, watch: !!cloudWatch,
        recorder: r && { rate: r.rate, state: r.ctx && r.ctx.state, stream: !!r.stream, last: r.chunks.slice(-8).map(function (x) { return +x.rms.toFixed(4); }) },
        cloud: c && { ws: c.ws && c.ws.readyState, sending: c.sending, gate: c.gate && { open: c.gate.open, run: c.gate.run, faint: +c.gate.faint.toFixed(1) } },
      };
    };
  } catch (e) {}

  function listenCloud(tries) {
    if (!voiceMode) return;
    if (busy) {
      if ((tries || 0) < 60) { setStatus("One moment…"); setTimeout(function () { listen((tries || 0) + 1); }, 150); }
      return;
    }
    stopSpeaking();
    stopBarge();
    if (!recorder) startRecorder();
    // A new turn: the language heard last time doesn't carry over (a "Hindi"
    // label stuck to the next turns and their answers came in Hindi).
    heardLang = "";
    var turn = { done: false, partial: "", idle: null, safety: null, c: null };
    listening = {
      cloud: turn,
      // Tapping the mic: "I'm done" (or put the mic away if nothing was said).
      // Tapping the mic always turns it off, at once, even with someone still
      // talking nearby (Scribe ends turns by itself, so a tap needn't mean
      // "I'm done"). Words just said are still asked, as typed text.
      finish: function () {
        var text = turn.partial && Date.now() - turn.partialAt < 2500 ? turn.partial : "";
        // The first half of a question they carried on from is asked too (its bubble stays).
        if (cloudPrefix) text = (cloudPrefix + " " + text).trim();
        var keep = carried;
        carried = null; cloudPrefix = "";
        close(); input.value = ""; setVoiceMode(false);
        carried = keep;
        if (text) send(text);
        else if (carried) { carried.el.remove(); carried = null; }
      },
      cancel: function () { close(); },
      // Let go of the mic after holding it: ask everything said while it was held.
      release: function () {
        if (turn.done) return;
        if (turn.c) turn.c.flush(true); // Scribe writes down the last words
        setTimeout(function () {
          if (turn.done) return;
          var text = ((cloudPrefix || "") + " " + (turn.partial || "")).trim();
          cloudPrefix = "";
          if (!text || noWords(text)) { turn.partial = ""; input.value = ""; setStatus("Listening… take your time"); return; }
          close(); input.value = ""; silentRetries = 0;
          lastTurn = { text: text }; lastWordsAt = Date.now();
          send(text, "voice");
        }, 700);
      },
    };
    micBtn.classList.add("live");
    setStatus("Starting the mic…");
    setMood("listen");
    function close() {
      turn.done = true;
      clearTimeout(turn.idle); clearTimeout(turn.safety); clearTimeout(turn.pendingT); clearInterval(turn.faintT);
      if (turn.c) { turn.c.sending = false; turn.c.onMessage = null; turn.c.onFail = null; }
      if (listening && listening.cloud === turn) listening = null;
    }
    function finish(text) {
      if (turn.done) return;
      // Hearing it again: what comes meanwhile is in that recording too.
      if (turn.rehearing) { turn.extra = ((turn.extra || "") + " " + text).trim(); return; }
      if (STOP_ONLY.test(text)) { turn.partial = ""; if (!cloudPrefix) input.value = ""; setStatus("Listening… I've stopped, go ahead"); return; }
      if (noWords(text)) { turn.partial = ""; if (!cloudPrefix) input.value = ""; setStatus("Listening… take your time"); return; }
      // The reply's own words heard back as it ended (speakers loud, echo
      // cancellation weak): not the customer. Keep listening.
      if (echoOf && Date.now() < echoOf.until + 4000) {
        if (isEchoRun(text, echoOf.text) || isEchoTail(text, echoOf.text)) { turn.partial = ""; input.value = ""; setStatus("Listening… take your time"); return; }
        text = dropEchoStart(text, echoOf.text);
        if (!text) return;
      }
      // Words the listener got wrong (Hindi in Urdu script, stuck on a word,
      // stray Chinese letters): hear this turn's recording again before
      // answering, never answer the garbled words. Nothing clean: ask again.
      if (turn.carriedIn === undefined) turn.carriedIn = cloudPrefix;
      var fault = !turn.reheard && turn.firstAt ? misheard(text) : "";
      if (fault) {
        var carriedIn = turn.carriedIn, garbled = text;
        turn.reheard = turn.rehearing = true;
        cloudPrefix = ""; turn.partial = ""; clearTimeout(turn.safety);
        setStatus("Listening… one moment");
        hearAgain(fault, turn.firstAt - 1500).then(function (again) {
          turn.rehearing = false;
          problem("misheard", fault + (again ? " fixed" : " not fixed") + ": " + garbled.slice(0, 80) + (again ? " -> " + again.text.slice(0, 80) : ""));
          if (turn.done) return;
          var extra = turn.extra || "";
          turn.extra = "";
          cloudPrefix = carriedIn;
          if (again) { if (again.lang) heardLang = again.lang; finish(again.text); return; }
          turn.firstAt = 0; turn.reheard = false;
          if (extra) { finish(extra); return; }
          input.value = cloudPrefix;
          setStatus("Sorry, I didn't catch that. Please say it again, or type it.");
        });
        return;
      }
      // They carried on after their question went off: the two halves are one question.
      if (cloudPrefix) { text = cloudPrefix + " " + text; cloudPrefix = ""; }
      // Holding the mic: nothing is sent until they let go. A sentence left
      // unfinished ("...कुकर के बारे में और", "for my...") waits up to 4 s for the rest.
      // Part of a phone number waits longer, and again for each part (up to four).
      var number = !holdTalk && numberGoingOn(text) && (turn.numberWaits || 0) < 4;
      if (holdTalk || number || (unfinished(text) && !turn.waited)) {
        if (number) turn.numberWaits = (turn.numberWaits || 0) + 1;
        else turn.waited = !holdTalk;
        cloudPrefix = text; input.value = text; turn.partial = "";
        clearTimeout(turn.safety);
        if (!holdTalk) turn.safety = setTimeout(function () { if (!turn.done && !turn.partial) askCarried(); }, number ? 5000 : 4000);
        setStatus(holdTalk ? "Listening… let go when you're done" : "Listening… go on");
        return;
      }
      lastWordsAt = turn.partialAt || Date.now();
      // How loud this turn was: learnt as the customer's level once the answer
      // shows it was meant for the assistant (send()).
      var lv = turn.c ? turn.c.gate.levels.slice().sort(function (x, y) { return x - y; }) : [];
      pendingLevel = lv.length >= 4 ? lv[Math.floor(lv.length / 2)] : 0;
      close();
      input.value = "";
      silentRetries = 0;
      lastTurn = { text: text };
      send(text, "voice");
    }
    function fallBack() {
      if (turn.done) return;
      close();
      cloudBroken = true;
      if (voiceMode) listen();
    }
    function askCarried() {
      if (!cloudPrefix || turn.done || holdTalk) return false;
      var p = cloudPrefix;
      cloudPrefix = "";
      close();
      input.value = "";
      lastTurn = { text: p };
      lastWordsAt = Date.now();
      send(p, "voice");
      return true;
    }
    turn.idle = setTimeout(function () {
      if (turn.done || turn.partial || askCarried()) return;
      close();
      setVoiceMode(false);
      setStatus("The mic went to sleep after a quiet minute. Tap it to talk again.");
    }, 60000);
    // Words carried over from cutting into the answer: if nothing more comes,
    // they don't stay in the box as if the customer had typed them.
    // And half a question they were cut off in (cloudPrefix) is asked as it is:
    // a stray "hmm" after it must never leave it unanswered.
    if (input.value || cloudPrefix) turn.safety = setTimeout(function () { if (!turn.done && !turn.partial && !askCarried()) input.value = ""; }, 4000);
    openCloud().then(function (c) {
      if (turn.done) return;
      turn.c = c;
      // Carrying straight on from listening while it spoke: the audio already on its way stays.
      if (!cloudKeepGate) { c.pcm = []; c.pcmLen = 0; c.gate = { open: false, run: 0, quiet: 0, pre: [], levels: [], faint: 0 }; }
      cloudKeepGate = false;
      c.sending = true;
      turn.faintT = setInterval(function () {
        if (!turn.done && !turn.partial && c.gate.faint > 4) { c.gate.faint = 0; setStatus("Listening… if you're speaking, come a little closer to the mic"); }
      }, 1000);
      setStatus("Listening… take your time");
      // A dropped connection reopens; dropping again and again means Chrome's recognizer is safer.
      c.onFail = function (why) {
        cloudDrops = cloudDrops.filter(function (t) { return t > Date.now() - 60000; }).concat(Date.now());
        if (why === "closed" && !cloudBroken && cloudDrops.length < 3) { close(); if (voiceMode) listen(); } else fallBack();
      };
      c.onMessage = function (m) {
        if (turn.done) return;
        var type = m.message_type;
        if (type === "partial_transcript") {
          var np = (m.text || "").trim(), bare = function (x) { return x.replace(/[.,!?।\s]+/g, " ").trim(); };
          if (noWords(np)) return;
          // New words (not just punctuation added a moment later): when the customer last spoke.
          if (bare(np) !== bare(turn.partial)) turn.partialAt = Date.now();
          if (!turn.firstAt) turn.firstAt = performance.now();
          turn.partial = np;
          input.value = echoOf && Date.now() < echoOf.until + 4000 ? dropEchoStart(np, echoOf.text) : np;
          if (turn.partial) {
            setStatus("Listening… go on");
            clearTimeout(turn.idle);
            // Scribe commits by itself when they've finished; if it hasn't 3 s
            // after the words stopped changing, ask it to.
            clearTimeout(turn.safety);
            turn.safety = setTimeout(function () {
              if (turn.done || !turn.c) return;
              turn.c.flush(true);
              // Nothing came of it (a stray "hmm" from across the room): clear the box and keep listening.
              var was = turn.partial;
              turn.safety = setTimeout(function () {
                if (turn.done || turn.partial !== was) return;
                if (askCarried()) return;
                turn.partial = ""; input.value = "";
                setStatus("Listening… take your time");
              }, 1500);
            }, 3000);
          }
          return;
        }
        if (type === "committed_transcript_with_timestamps" || type === "committed_transcript") {
          var text = (m.text || "").trim();
          if (m.language_code) heardLang = ISO[String(m.language_code).toLowerCase()] || "";
          if (!text) return;
          // The plain version can come just before the one with the language: wait a moment for it.
          if (type === "committed_transcript") { clearTimeout(turn.pendingT); turn.pendingT = setTimeout(function () { finish(text); }, 300); return; }
          clearTimeout(turn.pendingT);
          finish(text);
        }
      };
    }).catch(fallBack);
  }

  function listen(tries) {
    micBack();
    if (useCloud()) return listenCloud(tries);
    if (phoneMode()) return listenPhone();
    if (!canListen || !voiceMode) return;
    // An answer is still arriving: wait for it rather than leave a lit mic that isn't listening.
    if (busy) {
      if ((tries || 0) < 60) { setStatus("One moment…"); setTimeout(function () { listen((tries || 0) + 1); }, 150); }
      return;
    }
    stopBarge();
    stopSpeaking();
    learnPause(pauseWait - 40);
    learnCheck(checkDelay - 20);
    heardLang = "";
    var turn = { text: "", done: false, rec: null, idle: null, ready: false, failures: 0, quickEnds: 0 };
    listening = turn;
    micBtn.classList.add("live");
    // "Listening" only once the recognizer really hears (it takes a moment,
    // longer the first time), so the customer's first words aren't lost.
    setStatus("Starting the mic…");
    setMood("listen");
    function close() {
      turn.done = true;
      clearTimeout(turn.idle);
      if (listening === turn) listening = null;
      if (turn.rec) { turn.rec.onend = turn.rec.onresult = turn.rec.onerror = null; try { turn.rec.abort(); } catch (e) {} }
      recognition = null;
    }
    turn.ender = turnEnder("", function (text, ready) {
      if (turn.done) return ready && ready.drop();
      // Began while the speakers' sound could still be coming back, and is
      // nothing but the reply's own words: it was the echo. Listen again.
      if (turn.firstAt && echoOf && turn.firstAt < echoOf.until + 1500 && (isEchoRun(text, echoOf.text) || isEchoTail(text, echoOf.text))) {
        if (ready && ready.drop) ready.drop();
        close();
        input.value = "";
        if (voiceMode) listen();
        return;
      }
      close();
      micBtn.classList.toggle("live", voiceMode);
      silentRetries = 0;
      input.value = "";
      lastTurn = { text: text };
      send(text, "voice", ready);
    });
    // The Whisper clip starts after the assistant's voice stopped, so its echo isn't in it.
    turn.ender.clipFloor = speechEndAt ? speechEndAt + 200 : 0;
    // Tapping the mic: "I'm done" (or put the mic away if nothing was said).
    turn.finish = function () {
      if (turn.text) return turn.ender.finishNow();
      turn.cancel();
      setVoiceMode(false);
    };
    turn.cancel = function () { turn.ender.cancel(); close(); };
    // Nothing said for a whole minute: put the mic away, and say so.
    turn.idle = setTimeout(function () {
      if (turn.text) return turn.ender.finishNow();
      turn.cancel();
      setVoiceMode(false);
      setStatus("The mic went to sleep after a quiet minute. Tap it to talk again.");
    }, 60000);
    function run() {
      if (turn.done) return;
      var rec = new SR();
      turn.rec = recognition = rec;
      rec.lang = recLang();
      rec.interimResults = true;
      rec.continuous = !IOS;
      var before = turn.text; // words from earlier sessions of this turn
      var startedAt = Date.now(), heardHere = false;
      // "Listening" once the recognizer says it started (Safari on iPhone
      // doesn't always say it hears audio), or after 1.5 s without an error.
      function ready() {
        if (turn.ready || turn.done) return;
        turn.ready = true;
        if (!turn.text) setStatus("Listening… take your time");
      }
      rec.onstart = ready;
      rec.onaudiostart = function () { turn.failures = 0; ready(); };
      setTimeout(function () { if (!turn.failures && turn.rec === rec) ready(); }, 1500);
      rec.onresult = function (e) {
        heardHere = true;
        turn.quickEnds = 0;
        var now = "";
        for (var i = 0; i < e.results.length; i++) now += e.results[i][0].transcript + " ";
        // The tail of the assistant's own voice, heard just after it stopped: ignore it.
        // Only a run of its words counts; a short answer ("gas", "haan") always gets through.
        if (!before && echoOf && Date.now() < echoOf.until && isEchoRun(now, echoOf.text)) return;
        turn.text = (before + " " + now).replace(/\s+/g, " ").trim();
        if (!turn.firstAt) turn.firstAt = Date.now();
        input.value = turn.text;
        clearTimeout(turn.idle);
        turn.ender.heard(turn.text, e.results[e.results.length - 1].isFinal);
      };
      rec.onerror = function (e) {
        turn.lastError = e.error;
        if (!/no-speech|aborted/.test(e.error)) problem("recognizer_error", e.error);
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          turn.cancel();
          setVoiceMode(false);
          // On an iPhone, "service-not-allowed" means Dictation is switched off.
          if (IOS && e.error === "service-not-allowed") setStatus("Speech recognition is off on this iPhone: turn on Settings › General › Keyboard › Enable Dictation, or type your question.");
          else micRefused({ name: "NotAllowedError" });
          return;
        }
        // No microphone, or Chrome's speech service unreachable (it runs on
        // Google's servers; some office networks block it): say so instead of
        // looking like it listens.
        if (e.error === "audio-capture" || e.error === "network") {
          if (++turn.failures < 3) return;
          turn.cancel();
          setVoiceMode(false);
          setStatus(e.error === "network" ? "Voice can't reach the speech service from this network. Please type your question." : "No microphone found. Plug one in, or type your question.");
        }
      };
      // Restart at once, so words said while Chrome resets aren't lost.
      rec.onend = function () {
        if (turn.done) return;
        // Stopping again and again the moment it starts: it isn't working on
        // this phone. Say why, instead of looking like it listens.
        if (!heardHere && Date.now() - startedAt < 700) {
          if (++turn.quickEnds >= 5) {
            turn.cancel();
            setVoiceMode(false);
            setStatus("The mic isn't starting in this browser" + (turn.lastError ? " (" + turn.lastError + ")" : "") + ". Check that the browser may use the microphone and speech recognition, or type your question.");
            return;
          }
        }
        setTimeout(run, turn.failures > 1 ? 300 * (turn.failures - 1) : turn.quickEnds > 1 ? 250 : 0);
      };
      try { rec.start(); } catch (e) { setTimeout(run, 150); }
    }
    run();
  }

  function setVoiceMode(on) {
    voiceMode = on;
    if (micBtn) micBtn.classList.toggle("live", on);
    panel.classList.toggle("voice", on);
    // The mic turned on (a tap): a fresh start for "lots of talking nearby".
    if (on) { notForMeRun = 0; startRecorder(); }
    else { cancelPhone(); stopRecorder(); }
    if (!on) {
      if (!busy) setMood("");
      closeCloud();
      if (listening) listening.cancel();
      // Half a question that will now never be finished: it wasn't asked.
      if (carried) { carried.el.remove(); carried = null; cloudPrefix = ""; }
      // Words the mic was still writing in the box aren't something they typed.
      if (!typed) input.value = "";
      if (recognition) { recognition.onend = recognition.onresult = null; try { recognition.abort(); } catch (e) {} recognition = null; }
      stopBarge();
      setStatus("");
    }
  }

  // Phones: the panel fills the part of the screen the keyboard leaves free,
  // so the box stays above the keyboard and the chat above it still scrolls.
  // (On a phone the page itself doesn't shrink when the keyboard opens.)
  // When the keyboard closes (tapping the mic with it open, QA 08-12 #6) an
  // iPhone reports the new size before it has scrolled back, so a panel placed
  // by the old offset sat lower than the screen and the shop page showed above
  // the header. Now: keyboard closed means simply full screen; it's fitted
  // again while the keyboard animates; and a white cover behind the panel
  // keeps the page hidden even for a moment.
  function fitScreen() {
    var vv = window.visualViewport, phone = window.innerWidth <= 480 && panel.classList.contains("open");
    cover.classList.toggle("on", phone);
    if (!vv || !phone) { panel.style.height = panel.style.top = panel.style.bottom = ""; return; }
    if (vv.height >= window.innerHeight - 80 && vv.offsetTop < 2) panel.style.height = panel.style.top = panel.style.bottom = "";
    else { panel.style.top = vv.offsetTop + "px"; panel.style.bottom = "auto"; panel.style.height = vv.height + "px"; }
    if (pinned) msgsEl.scrollTop = msgsEl.scrollHeight;
  }
  var fitTimers = [];
  function fitSoon() {
    fitScreen();
    fitTimers.forEach(clearTimeout);
    fitTimers = [120, 350, 700, 1200].map(function (ms) { return setTimeout(fitScreen, ms); });
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", fitSoon);
    window.visualViewport.addEventListener("scroll", fitSoon);
  }
  input.addEventListener("focus", fitSoon);
  input.addEventListener("blur", fitSoon);
  // An iPhone scrolls the page back after the keyboard closes: fit again then too.
  window.addEventListener("scroll", function () { if (panel.classList.contains("open") && window.innerWidth <= 480) fitSoon(); }, { passive: true });
  window.addEventListener("orientationchange", function () { setTimeout(fitScreen, 300); });

  // Leaving the page (another app, the phone locked, another tab): the mic
  // stops and the voice goes quiet. The answer still arrives on screen, and
  // the mic stays off until they tap it again.
  function goneAway() {
    var was = voiceMode;
    if (!was && !playing && !current) return;
    stopCloudWatch();
    if (current && current.mute) current.mute();
    stopSpeaking();
    if (was) {
      setVoiceMode(false);
      setStatus("Mic off while you were away. Tap the mic to talk again.");
    }
  }
  document.addEventListener("visibilitychange", function () { if (document.hidden) goneAway(); });
  window.addEventListener("pagehide", goneAway);

  // ---------- WhatsApp number check ----------
  // A number, then the 6-digit code sent to it on WhatsApp; done() once confirmed.
  var waiting = null; // the question and reply bubbles of a question waiting for the check
  function verifyCard(done) {
    var old = msgsEl.querySelector(".verify");
    if (old) old.remove();
    var box = document.createElement("div");
    box.className = "verify";
    msgsEl.appendChild(box);
    var phone = "";
    function post(path, data) {
      return fetch(cfg.server + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
        .then(function (r) { return r.json(); })
        .catch(function () { return { error: "Couldn't connect. Please check your internet and try again." }; });
    }
    function numberStep(err) {
      box.innerHTML = "<b>Your WhatsApp number</b>" +
        '<div class="vr"><span class="cc">+91</span><input type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="10-digit mobile number"><button>Send code</button></div>' +
        '<div class="err">' + esc(err || "") + '</div><div class="note">Used only to confirm it\'s you. We send one WhatsApp message with the code.</div>';
      var inp = box.querySelector("input"), btn = box.querySelector("button");
      inp.value = phone;
      function go() {
        if (btn.disabled) return;
        phone = inp.value.trim();
        btn.disabled = true;
        post("/api/verify/send", { phone: phone, visitor: visitor }).then(function (r) { r.ok ? codeStep() : numberStep(r.error); });
      }
      btn.onclick = go;
      inp.onkeydown = function (e) { if (e.key === "Enter") go(); };
      follow();
      inp.focus();
    }
    function codeStep(err) {
      box.innerHTML = "<b>Enter the code sent to +91 " + esc(phone.replace(/\D/g, "").slice(-10)) + " on WhatsApp</b>" +
        '<div class="vr"><input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code"><button>Confirm</button></div>' +
        '<div class="err">' + esc(err || "") + '</div><button class="lnk">Change number or send again</button>';
      var inp = box.querySelector("input"), btn = box.querySelector("button");
      function go() {
        if (btn.disabled) return;
        btn.disabled = true;
        post("/api/verify/confirm", { phone: phone, code: inp.value.trim(), visitor: visitor }).then(function (r) {
          if (!r.token) return codeStep(r.error);
          verified = r.token;
          try { localStorage.setItem("prestige-chat-verified", r.token); } catch (e) {}
          box.remove();
          done();
        });
      }
      btn.onclick = go;
      inp.oninput = function () { if (/^\d{6}$/.test(inp.value.trim())) go(); };
      inp.onkeydown = function (e) { if (e.key === "Enter") go(); };
      box.querySelector(".lnk").onclick = function () { numberStep(); };
      follow();
      inp.focus();
    }
    numberStep();
  }

  // ---------- chat ----------
  // ready: an answer prepared while the customer paused (prepareAnswer).
  async function send(text, mode, ready) {
    typed = false;
    text = text.trim();
    if (!text || busy) { if (ready) ready.drop(); return; }
    if (isNote(text)) { if (ready) ready.drop(); return takeNote(text, mode); }
    stopNote = false;
    var forMe = forMeNext;
    forMeNext = false;
    busy = true;
    sendBtn.disabled = true;
    chipsEl.innerHTML = "";
    clearTimeout(nudgeTimer);
    var resumed = history.length && history[history.length - 1].old;
    // The turn before, for the failure flags (asked again, "no, I said...").
    var before = context().slice(-2), prevAsked = before[0] && before[0].role === "user" ? before[0].content : "", prevReply = before[1] && before[1].role === "assistant" ? before[1].content : "";
    history.push({ role: "user", content: text });
    save();
    if (resumed) renderAll();
    var userEl;
    if (resumed) userEl = [].slice.call(msgsEl.querySelectorAll(".m.user")).pop();
    else if (carried && carried.el.parentNode && text.indexOf(carried.text) === 0) { userEl = carried.el; userEl.innerHTML = esc(text); follow(true); }
    else userEl = bubble("user", text);
    if (carried && carried.el !== userEl) carried.el.remove();
    carried = null;

    var el = bubble("assistant", "");
    el.innerHTML = '<span class="thinking">' + cooker("think") + "</span>";
    setStatus(mode === "voice" ? "Thinking…" : "");
    setMood("think");

    var shouldSpeak = mode === "voice" || speakReplies;
    // The reply text, then optionally \u001e + JSON product cards at the very end.
    var raw = "", full = "", found = null, gated = false, failed = false, goAhead = mode !== "voice", notForMe = false, ackWaiting = false, turnLevel = mode === "voice" ? pendingLevel : 0, spokenUpTo = 0, spokenBefore = "", streamDone = false, stopped = false, joined = false, sentAt = Date.now(), shownCards = [];
    var aborter = ready ? ready.aborter : window.AbortController ? new AbortController() : null;
    // Nothing back at all after 40 s: stop waiting rather than sit on "Thinking…".
    var timedOut = false, slowT = setTimeout(function () { if (!raw.replace(/[\u0000-\u001f]/g, "").trim() && !stopped && aborter) { timedOut = true; aborter.abort(); } }, 40000);
    // Timing for the pilot report (voice turns): when the customer's last word
    // was heard (Scribe tells us; otherwise unknown), when the question went
    // off, when the first sound came back, and whether they cut in.
    var clock = mode === "voice" ? { said: lastWordsAt && Date.now() - lastWordsAt < 15000 ? lastWordsAt : 0, sent: Date.now(), sound: 0, stt: sttNow(), cutIn: 0 } : null;
    lastWordsAt = 0;
    pendingLevel = 0;
    // What has been read out: sentences of `full` as [from, to), finished up
    // to heardTo; the one playing now began at chunkAt.
    var chunks = [], heardTo = 0, chunkAt = 0, reported = false;
    var me = {
      heardFrom: function () { if (clock && !clock.sound) clock.sound = Date.now(); if (!chunkAt && chunks.length) chunkAt = Date.now(); },
      // What the customer has actually heard of the answer: the finished
      // sentences, and of the one playing, about 2.5 words a second.
      heard: function () {
        var done = full.slice(0, heardTo), next = chunks.filter(function (c) { return c.from >= heardTo; })[0];
        if (!next || !chunkAt) return done.trim();
        var ws = full.slice(next.from, next.to).trim().split(/\s+/), n = Math.min(ws.length, Math.floor((Date.now() - chunkAt) / 400));
        return (done + " " + ws.slice(0, n).join(" ")).trim();
      },
      // Everything read aloud so far, including words said before a lookup
      // cleared the text, so the mic doesn't mistake their echo for the customer.
      text: function () { return spokenBefore + " " + full; },
      // The customer talked over this reply: stop reading and stop fetching it.
      canTakeBack: function () { return (!streamDone || !(clock && clock.sound)) && (spokenUpTo === 0 || Date.now() - sentAt < TAKE_BACK_MS); },
      stop: function (cutOff) {
        stopped = true;
        clearTimeout(ackTimer);
        stopHolds();
        joined = !!cutOff;
        if (aborter) aborter.abort();
        if (clock && !clock.cutIn) clock.cutIn = Date.now();
        // Already fully received and only being read out: the assistant
        // remembers only what the customer heard, so it doesn't assume the rest.
        var h = history[history.length - 1];
        if (cutOff && streamDone) {
          // The whole answer had come but none of it was heard (an iPhone waits
          // a moment before speaking): take it back with the half question.
          el.remove();
          shownCards.forEach(function (x) { x.remove(); });
          if (carried && carried.el !== userEl) carried.el.remove();
          carried = { el: userEl, text: text };
          if (h && h.role === "assistant") history.pop();
          if (history.length && history[history.length - 1].role === "user") history.pop();
          save();
          busy = false;
          if (current === me) current = null;
        } else if (streamDone && h && h.role === "assistant") { if (!h.shown) h.shown = h.content + " …"; h.content = heardNote(me.heard()); save(); }
        if (!cutOff) report("interrupted");
      },
      mute: function () { shouldSpeak = false; clearTimeout(ackTimer); stopHolds(); ackWaiting = false; if (streamDone && current === me) current = null; },
      // The server has said whether these words were meant for the assistant.
      ready: function () { return goAhead || !!full || stopped; },
    };
    current = me;
    if (mode === "voice") {
      if (cloudBargeOn()) startCloudBarge(me);
      else if (IOS && useCloud()) { iosHold = (lastWordsAt || Date.now()) + IOS_WAIT_MS; startCloudBarge(me, true); }
      else startBarge();
    }
    // The answer is slow to start: say "one second" the way a person would.
    var acked = false;
    // Only once the server says the words were meant for the assistant: no
    // "one second" to someone on a phone call nearby.
    function sayAck() {
      if (full || stopped || current !== me || !shouldSpeak || ackedLast) { ackedLast = false; return; }
      var a = ackFor(text);
      acked = ackedLast = true;
      spokenBefore += " " + a;
      speak(a, afterSpeech);
    }
    var ackTimer = mode === "voice" && shouldSpeak && setTimeout(function () { if (goAhead) sayAck(); else ackWaiting = true; }, 700);
    // Still nothing about 2.5 s after that: a holding line, at most twice.
    var holdTimers = mode === "voice" && shouldSpeak ? [3200, 5700].map(function (ms, n) {
      return setTimeout(function () {
        if (full || stopped || current !== me || !goAhead || !shouldSpeak) return;
        var h = holdFor(text, n);
        spokenBefore += " " + h;
        speak(h, afterSpeech);
      }, ms);
    }) : [];
    function stopHolds() { (holdTimers || []).forEach(clearTimeout); }

    // Speak finished sentences while the rest is still streaming in.
    function speakReady(final) {
      if (!shouldSpeak) return;
      var rest = full.slice(spokenUpTo);
      var cut = final ? rest.length : (function () {
        var m, last = -1, re = /[.!?।](\s|$)|\n/g;
        while ((m = re.exec(rest))) last = m.index + 1;
        return last;
      })();
      if (cut > 0) {
        var chunk = rest.slice(0, cut);
        if (acked && spokenUpTo === 0) chunk = dropOpener(chunk);
        var to = spokenUpTo + cut;
        chunks.push({ from: spokenUpTo, to: to });
        spokenUpTo = to;
        // A "one second" line already playing: this sentence starts about now.
        if (!chunkAt && clock && clock.sound) chunkAt = Date.now();
        speak(chunk, function () { heardTo = Math.max(heardTo, to); chunkAt = Date.now(); afterSpeech(); });
      } else if (final) {
        afterSpeech();
      }
    }
    function afterSpeech() {
      if (stopped || current !== me) return;
      if (streamDone && speakQueue === 0) {
        report("done");
        current = null;
        micBack(); // iPhone: the whole answer has been read, so the mic comes back
        // The voice may still be in the room for a moment after it stops.
        echoOf = { text: me.text(), until: Date.now() + 2500 };
        speechEndAt = performance.now();
        setStatus("");
        setMood("");
        // The mic that listened for interruptions carries straight on as their turn.
        // Without talking-over, listen again once the speakers' sound has died away.
        if (voiceMode) { if (barge && !barge.triggered) barge.handOver(); else if (cloudWatch && cloudWatch.me === me) { cloudKeepGate = true; stopCloudWatch(true); listen(); } else if (bargeOn()) listen(); else setTimeout(function () { if (voiceMode && !current && !listening) listen(); }, 900); }
      }
    }

    function keepOnly(words) {
      words = words.trim();
      if (!words || words === text) return;
      for (var i = history.length - 1; i >= 0; i--) if (history[i].role === "user") { if (history[i].content === text) history[i].content = words; break; }
      save();
      if (userEl) userEl.innerHTML = esc(words);
      if (lastTurn && lastTurn.text === text) lastTurn.text = words;
      text = words;
      turnLevel = 0; // others were talking over them: not a clean measure of their voice
    }
    // The words were meant for the assistant: this is the customer's voice level.
    function confirmed() {
      if (goAhead && !turnLevel) return;
      goAhead = true;
      notForMeRun = 0;
      if (turnLevel) { customerLevel = turnLevel; nearOpen = Math.max(0.005, Math.min(0.02, turnLevel * 0.45)); turnLevel = 0; }
      if (ackWaiting) { ackWaiting = false; sayAck(); }
      // What the mic heard while the server was deciding: a reply to this turn can be cut into now.
      var w = cloudWatch;
      if (w && w.me === me && w.held.length) { var h = heldTurn(w.held); w.held = []; if (h && w.handler) w.handler(h); }
    }
    function take(piece) {
      raw += piece;
      // \u0018: someone else talking nearby, not the customer: no answer.
      if (raw.indexOf("\u0018") >= 0) { notForMe = true; stopped = true; raw = raw.replace(/\u0018/g, ""); return; }
      // \u0012<words>\u0011: their question was inside other people's talk; only
      // those words are answered, shown and remembered.
      var q = raw.indexOf("\u0012");
      if (q >= 0) {
        var qe = raw.indexOf("\u0011", q);
        if (qe < 0) return; // the rest of it is still on its way
        keepOnly(raw.slice(q + 1, qe));
        raw = raw.slice(0, q) + raw.slice(qe + 1);
        confirmed();
      }
      // \u0011: meant for the assistant; the answer is being written.
      if (raw.indexOf("\u0011") >= 0) { raw = raw.replace(/\u0011/g, ""); confirmed(); }
      // \u0007: the free questions are used up; ask for a WhatsApp number.
      if (raw.indexOf("\u0007") >= 0) { gated = true; raw = raw.replace("\u0007", ""); }
      // \u001f: the assistant looked something up; drop what it wrote before.
      var clear = raw.lastIndexOf("\u001f");
      if (clear >= 0) { spokenBefore += " " + full.slice(0, spokenUpTo); raw = raw.slice(clear + 1); spokenUpTo = 0; chunks = []; heardTo = 0; chunkAt = 0; }
      full = raw.split("\u001e")[0];
      if (full) { confirmed(); clearTimeout(ackTimer); stopHolds(); }
      el.innerHTML = md(full);
      if (full && mood !== "talk" && mood !== "sync") setMood("talk");
      follow();
      speakReady(false);
    }
    try {
      var reader = null, dec = null;
      if (ready) {
        reader = ready.reader;
        dec = ready.dec;
      } else {
        var res = await fetch(cfg.server + "/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: context(), mode: mode, visitor: visitor, verified: verified, page: pageUrl(), spoken: mode === "voice" ? heardLang || undefined : undefined, lang: chosenLang.name || undefined, focus: focusUrl(), shown: shownUrls(), forMe: forMe || undefined, tester: tester || undefined }),
          signal: aborter ? aborter.signal : undefined,
        });
        if (!res.ok || !res.body) { full = (await res.text()) || "Sorry, something went wrong. Please try again."; failed = true; problem("chat_failed", "status " + res.status + ": " + full.slice(0, 120)); }
        else { noteLang(res); reader = res.body.getReader(); dec = new TextDecoder(); }
      }
      if (reader) {
        if (mode === "voice") setStatus(bargeOn() || cloudBargeOn() ? "Speaking… say \"stop\" or tap ■" : "Speaking… tap ■ or here to stop");
        if (ready && ready.leftover) take(ready.leftover);
        while (!stopped) {
          var r = await reader.read();
          if (r.done) break;
          take(dec.decode(r.value, { stream: true }));
        }
      }
    } catch (e) {
      // Cancelled because the customer carried on talking: stop quietly, it's not an error.
      if (e && e.name === "AbortError" && !timedOut) stopped = true;
      else if (!stopped) { problem("chat_failed", timedOut ? "timed out" : (e && (e.name || "") + ": " + (e.message || ""))); full = timedOut ? "Sorry, I couldn't connect. That took too long, please ask me again." : "Sorry, I couldn't connect. Please check your internet and try again."; failed = true; }
    }

    clearTimeout(slowT);
    if (notForMe) {
      // Not the customer: take the words back, answer nothing, keep listening.
      // They can still send them with "That was me".
      reported = true;
      clearTimeout(ackTimer);
      stopHolds();
      el.remove();
      userEl.remove();
      if (history.length && history[history.length - 1].role === "user") history.pop();
      save();
      busy = false;
      if (current === me) current = null;
      setMood("");
      // Quieter than the customer: the gate rises above that voice.
      if (turnLevel && customerLevel && turnLevel < customerLevel * 0.75) nearOpen = Math.min(customerLevel * 0.6, Math.max(nearOpen, turnLevel * 1.15));
      showThatWasMe(text);
      if (++notForMeRun >= 3) {
        stopCloudWatch();
        if (listening && listening.cancel) listening.cancel();
        setVoiceMode(false);
        setStatus("There's a lot of talking nearby, so I've stopped listening. Tap the mic when you want to ask me something.");
      } else if (voiceMode) {
        // What the mic heard while the server was deciding is a turn of its own:
        // finished words are asked now, words still coming carry on as the next turn.
        var w = cloudWatch && cloudWatch.me === me ? cloudWatch : null, h = w ? heldTurn(w.held) : null;
        // Still talking: carry on with the same connection, but their loudness isn't the customer's.
        if (w) { if (w.c) w.c.gate.levels = []; cloudKeepGate = true; stopCloudWatch(true); }
        if (h && h.message_type === "committed_transcript") {
          lastWordsAt = Date.now();
          lastTurn = { text: h.text };
          send(h.text, "voice");
        } else {
          // Set first, so the new turn clears it if nothing more comes.
          if (h) input.value = h.text;
          if (!listening) listen();
        }
      }
      return;
    }
    if (stopped && joined) {
      // They were cut off mid-sentence: take back this half question and the
      // start of the reply; the whole sentence is sent once they finish.
      reported = true; // half a question: the whole one is timed when it's sent
      el.remove();
      // Their words stay on screen (not vanish and come back): the whole
      // sentence replaces them when it's sent.
      if (carried && carried.el !== userEl) carried.el.remove();
      carried = { el: userEl, text: text };
      if (history.length && history[history.length - 1].role === "user") history.pop();
      save();
      busy = false;
      if (mood !== "listen") setMood("");
      if (current === me) current = null;
      return;
    }
    if (stopped) {
      // Keep what was shown, and tell the assistant where the customer cut in,
      // so it doesn't assume they heard the rest.
      el.innerHTML = md(full) + (full ? " …" : "");
      if (!full) el.remove();
      else {
        history.push({ role: "assistant", content: heardNote(me.heard()), shown: full + " …" });
        save();
      }
      report("interrupted");
      busy = false;
      if (mood !== "listen") setMood("");
      sendBtn.disabled = !input.value.trim();
      if (current === me) current = null;
      return;
    }

    if (gated) {
      // Not an answer: the question waits, unanswered, until the number is confirmed.
      el.innerHTML = md(full);
      history.pop();
      save();
      busy = false;
      setMood("");
      sendBtn.disabled = !input.value.trim();
      streamDone = true;
      var wasVoice = voiceMode;
      if (voiceMode) setVoiceMode(false);
      // Asked again before confirming: only the latest waiting question stays.
      if (waiting) waiting.forEach(function (n) { n.remove(); });
      waiting = [userEl, el];
      verifyCard(function () {
        waiting = null;
        userEl.remove();
        el.remove();
        if (wasVoice) setVoiceMode(true);
        send(text, mode);
      });
      if (shouldSpeak) speakReady(true);
      else if (current === me) current = null;
      return;
    }
    var cut = raw.indexOf("\u001e");
    if (cut >= 0) try { found = JSON.parse(raw.slice(cut + 1)); } catch (e) {}
    el.innerHTML = md(full);
    shownCards = cards(found) || [];
    if (found && found.length && mode !== "voice" && !failed) scheduleNudge(found[0]);
    follow();
    // An error message isn't part of the conversation: it's shown, not
    // spoken (the mic would hear it) and not sent back to the assistant.
    if (failed) {
      shouldSpeak = false;
      history.pop();
      report("error");
    } else {
      history.push(found ? { role: "assistant", content: full, cards: found } : { role: "assistant", content: full });
      if (tester) rateRow(el, { q: text, reply: full });
    }
    save();
    busy = false;
    sendBtn.disabled = !input.value.trim();
    streamDone = true;
    if (shouldSpeak) speakReady(true);
    else {
      report("done");
      if (current === me) current = null;
      setMood("");
      if (voiceMode) listen();
      else setStatus("");
    }

    function report(how) {
      if (!clock || reported) return;
      reported = true;
      sendTurn({ clock: clock, how: how, said: text, reply: full, acked: acked, failed: failed, prevAsked: prevAsked, prevReply: prevReply });
    }
  }

  // ---------- events ----------
  launcher.onclick = function () {
    var open = panel.classList.toggle("open");
    launcher.innerHTML = open ? icon("close") : cooker();
    launcher.classList.toggle("open", open);
    ui.open = open; ui.resume = false; saveUi();
    fitScreen();
    nudge.classList.remove("on");
    // Opening the chat is a tap: let the page play sound now, not in the mic
    // tap, where on an iPhone it can stop the recognizer from starting.
    if (open) { unlockAudio(); track("open"); renderAll(); setTimeout(function () { input.focus(); }, 50); }
    else { setVoiceMode(false); stopSpeaking(); }
  };
  // Reopen as the shopper left it on the previous page.
  if (ui.big) setBig(true);
  if (ui.open) {
    launcher.onclick();
    if (ui.side === "checkout" && onStore) openCheckout();
    else if (ui.side === "cart" && onStore) openCart();
    else if (ui.product) openProduct(ui.product);
  } else if (history.length && (ui.resume || ui.open === undefined)) {
    // Back on the store (after buying, a new tab or another day) with a saved chat.
    setTimeout(function () { nudge.classList.add("on"); }, 1200);
  }
  nudge.onclick = function () { launcher.onclick(); };
  nudge.onkeydown = function (e) { if (e.key === "Enter") launcher.onclick(); };
  $(".nudge .x").onclick = function (e) {
    e.stopPropagation();
    nudge.classList.remove("on");
    ui.open = false; ui.resume = false; saveUi();
  };
  // Keep tabs in step: a message sent in one tab shows up in the others.
  window.addEventListener("storage", function (e) {
    if (e.key !== STORE_KEY || busy) return;
    history = load();
    if (panel.classList.contains("open")) renderAll();
  });
  $(".close").onclick = function () { launcher.onclick(); };
  $(".back").onclick = closeProduct;
  if (cartBtn) {
    cartBtn.onclick = openCart;
    cart.load().catch(function () {});
  }
  if (expandBtn) expandBtn.onclick = function () { setBig(!panel.classList.contains("big")); };
  // Product links and cards open inside the chat instead of leaving it.
  msgsEl.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a");
    if (!a || !/^https:\/\/shop\.ttkprestige\.com\/[^?#]+\.html$/.test(a.href)) return;
    e.preventDefault();
    openProduct(a.href);
  });
  root.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && pv.classList.contains("on")) closeProduct();
    else if (e.key === "Escape" && current) stopAnswer(true);
  });
  $(".reset").onclick = function () {
    setVoiceMode(false); stopSpeaking();
    history = []; chatLang = ""; heardLang = ""; save(); renderAll(); // a new chat starts its language afresh
  };
  if (speakerBtn) speakerBtn.onclick = function () {
    unlockAudio();
    speakReplies = !speakReplies;
    speakerBtn.classList.toggle("off", !speakReplies);
    if (!speakReplies) stopSpeaking();
  };
  // The mic is an on/off switch. On a computer the customer interrupts by
  // just talking, so a tap during a reply turns voice off; on a phone (no
  // talking over it) that tap means "let me talk".
  function micOff() {
    if (current) { current.stop(); current = null; }
    stopSpeaking();
    setVoiceMode(false);
    setMood("");
    setStatus("Mic off. Tap the mic to talk again.");
  }
  // Hold the mic to talk as long as you like: pauses don't send it, letting go does.
  var holdTalk = false, holdTimer = null, skipClick = false;
  if (micBtn) {
    micBtn.addEventListener("pointerdown", function () {
      if (!useCloud()) return;
      unlockAudio();
      clearTimeout(holdTimer);
      holdTimer = setTimeout(function () {
        holdTimer = null;
        holdTalk = true; skipClick = true;
        micBtn.classList.add("hold");
        if (current) { current.stop(); current = null; stopBarge(); stopCloudWatch(); stopSpeaking(); }
        if (!voiceMode) setVoiceMode(true);
        if (!listening) listen();
        setStatus("Listening… let go when you're done");
      }, 450);
    });
    var letGo = function () {
      clearTimeout(holdTimer); holdTimer = null;
      if (!holdTalk) return;
      holdTalk = false;
      micBtn.classList.remove("hold");
      if (listening && listening.release) listening.release();
    };
    micBtn.addEventListener("pointerup", letGo);
    micBtn.addEventListener("pointercancel", letGo);
    micBtn.addEventListener("pointerleave", letGo);
    micBtn.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  }
  var stageEl = $(".stage");
  if (stageEl) stageEl.onclick = function () { if (current && voiceMode && micBtn) micBtn.onclick(); };
  if (micBtn) micBtn.onclick = function () {
    if (skipClick) { skipClick = false; return; }
    if (root.activeElement === input && window.innerWidth <= 480) input.blur();
    if (current && voiceMode && bargeOn()) return micOff();
    // Tapping the mic while the assistant is answering means "let me talk".
    if (current) {
      unlockAudio();
      current.stop();
      current = null;
      stopBarge();
      stopCloudWatch();
      stopSpeaking();
      if (!voiceMode) setVoiceMode(true);
      silentRetries = 0;
      (function go(tries) {
        if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
        listen();
      })(0);
      return;
    }
    // Tapping while it listens: "I'm done, answer me" (or put the mic away if nothing was said).
    if (listening) { listening.finish(); if (!voiceMode) setStatus("Mic off. Tap the mic to talk again."); return; }
    if (voiceMode) return micOff();
    if (!canListen && !phoneMode()) { setStatus("Talking isn't available in this browser yet. Please type your question."); return; }
    unlockAudio();
    setVoiceMode(true);
    silentRetries = 0;
    listen();
  };
  input.oninput = function () {
    typed = !!input.value;
    fitInput();
    // While an answer is coming the button is Stop and must stay usable: typing
    // used to grey it out until the next check, so Enter right after typing did nothing.
    sendBtn.disabled = !current && (busy || !input.value.trim());
    clearTimeout(nudgeTimer);
    // Starting to type while the assistant is talking: stop talking, switch to text.
    // (Words the mic hears are put in the box by code, which fires no input event.)
    if (input.value) {
      if (current) current.mute();
      stopSpeaking();
      if (voiceMode) setVoiceMode(false);
    }
  };
  form.onsubmit = function (e) {
    e.preventDefault();
    unlockAudio();
    var t = input.value;
    // Answering: the button is Stop. Stopped at once, and a new question typed meanwhile is asked.
    if (current) {
      stopAnswer(!t.trim());
      if (!t.trim()) return;
      input.value = "";
      (function go(tries) {
        if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
        send(t, "text");
      })(0);
      return;
    }
    input.value = "";
    sendBtn.disabled = true;
    send(t, "text");
  };

  // ---------- stop ----------
  // While an answer is written or read out, the send button is a Stop button
  // (Esc too): the text stops where it is, the voice stops, the server stops
  // writing. In a voice chat the mic then listens for what they want instead.
  function stopAnswer(listenAfter) {
    if (!current) return;
    var wasVoice = voiceMode;
    current.stop();
    current = null;
    stopBarge();
    stopCloudWatch();
    stopSpeaking();
    setMood("");
    if (wasVoice && listenAfter) {
      silentRetries = 0;
      stopNote = true;
      (function go(tries) {
        if (busy && tries < 30) return setTimeout(function () { go(tries + 1); }, 100);
        if (!voiceMode || current) return;
        if (!listening) listen();
        setStatus("Listening… I've stopped, go ahead");
      })(0);
    } else {
      if (wasVoice) setVoiceMode(false);
      setStatus("Stopped.");
    }
    syncStop();
  }
  var stopShown = false, stopNote = false;
  function syncStop() {
    var on = !!current;
    if (on !== stopShown) {
      stopShown = on;
      sendBtn.classList.toggle("stopnow", on);
      sendBtn.innerHTML = icon(on ? "stop" : "send");
      sendBtn.setAttribute("aria-label", on ? "Stop" : "Send");
      sendBtn.title = on ? "Stop" : "";
      if (!on) sendBtn.disabled = busy || !input.value.trim();
    }
    if (on) sendBtn.disabled = false;
  }
  setInterval(syncStop, 120);

  // The mascot: a smiling Prestige cooker. Its class (listen, think, talk, yay) sets the animation.
  function cooker(cls) {
    return '<svg class="ck ' + (cls || "") + '" viewBox="-4 -10 108 108" aria-hidden="true">' +
      '<circle class="rg" cx="50" cy="62" r="44" fill="none" stroke="#1D9E75" stroke-width="3"/>' +
      '<circle class="sm" cx="50" cy="4" r="6" fill="#c9c9cc"/><circle class="sm s2" cx="43" cy="4" r="5" fill="#c9c9cc"/><circle class="sm s3" cx="57" cy="4" r="5.5" fill="#c9c9cc"/>' +
      '<g class="bd"><g class="lid">' +
      '<rect class="wh" x="44" y="14" width="12" height="15" rx="3" fill="#444441"/>' +
      '<path d="M14 45 Q50 21 86 45 Z" fill="#8d8d92"/><rect x="83" y="39" width="18" height="7" rx="3.5" fill="#2c2c2a"/></g>' +
      '<rect x="18" y="45" width="64" height="42" rx="10" fill="#c9c9cc"/><rect x="14" y="83" width="72" height="7" rx="3.5" fill="#6b6b70"/>' +
      '<ellipse class="eye" cx="40" cy="62" rx="4" ry="5" fill="#2c2c2a"/><ellipse class="eye" cx="60" cy="62" rx="4" ry="5" fill="#2c2c2a"/>' +
      '<path d="M43 73 Q50 79 57 73" fill="none" stroke="#2c2c2a" stroke-width="2.6" stroke-linecap="round"/>' +
      '<circle cx="31" cy="71" r="3.5" fill="#f0997b"/><circle cx="69" cy="71" r="3.5" fill="#f0997b"/></g></svg>';
  }

  function icon(name) {
    var p = {
      chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M9 11h.01M12 11h.01M15 11h.01" stroke-width="3"/>',
      close: '<path d="M18 6 6 18M6 6l12 12"/>',
      mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
      send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z"/>',
      stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
      speaker: '<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
      reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
      expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
      shrink: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
      back: '<path d="M15 18l-6-6 6-6"/>',
      cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a1.5 1.5 0 0 0 1.5 1.1h8.6a1.5 1.5 0 0 0 1.5-1.1L21 7H6"/>',
    }[name];
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + "</svg>";
  }
})();
