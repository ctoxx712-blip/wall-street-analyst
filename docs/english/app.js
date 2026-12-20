/* Daily English: app logic. Plain script, no build step. */
{
const D = window.EN_DATA;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (key, n) => { const [y, m, d] = key.split("-").map(Number); return dayKey(new Date(y, m - 1, d + n)); };
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = a => a[Math.floor(Math.random() * a.length)];
const LEVELS = ["A2", "B1", "B2", "C1"];
const INT = [0, 1, 3, 7, 14, 30, 60];     // days until next review, by box
const NEW_PER_DAY = 10;
const SPK = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';
const sayBtn = (text, label) => `<button class="icon" data-say="${esc(text)}" aria-label="${esc(label || "Listen: " + text)}">${SPK}</button>`;

/* ---------------- saved progress ---------------- */
const KEY = "dailyEnglish.v1";
const blank = () => ({ v: 1, xp: 0, goal: 30, zh: true, rate: 0.9, days: {}, srs: {}, quiz: { right: 0, total: 0 }, topics: [], read: {}, aiRead: [], stories: {}, updated: 0 });
let S = blank();
try { const raw = localStorage.getItem(KEY); if (raw) S = Object.assign(blank(), JSON.parse(raw)); } catch (e) { /* storage unavailable */ }

const today = () => { const k = dayKey(); return S.days[k] || (S.days[k] = { xp: 0, cards: 0, quiz: 0, listen: 0, speak: 0, tutor: 0, newc: 0 }); };
let cloud = null, pushTimer = 0, pushing = Promise.resolve();
function persistLocal() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }
function save() {
  S.updated = Date.now();
  persistLocal();
  if (cloud) { clearTimeout(pushTimer); pushTimer = setTimeout(push, 1500); }
}
function push() {
  if (!cloud) return;
  const copy = JSON.parse(JSON.stringify(S));
  pushing = pushing.then(() => cloud.set(copy)).then(() => { $("saveState").textContent = "Synced to your Claude account"; }).catch(() => { $("saveState").textContent = "Saved on this device"; });
}
function award(xp, field) {
  const t = today();
  t.xp += xp; S.xp += xp;
  if (field) t[field] = (t[field] || 0) + 1;
  save(); renderStats();
}
function streak() {
  let k = dayKey(), n = 0;
  if (!(S.days[k]?.xp > 0)) k = addDays(k, -1);
  while (S.days[k]?.xp > 0) { n++; k = addDays(k, -1); }
  return n;
}
const knownCount = () => Object.values(S.srs).filter(s => s.b >= 3).length;

/* ---------------- toast ---------------- */
const toastEl = document.createElement("div");
toastEl.setAttribute("role", "status");
toastEl.style.cssText = "position:fixed;left:50%;bottom:calc(var(--navh,0px) + max(20px,env(safe-area-inset-bottom,0px)));transform:translateX(-50%);background:#16130f;color:#fff;padding:12px 18px;border-radius:12px;font-weight:600;z-index:20;max-width:calc(100% - 32px);display:none";
document.body.appendChild(toastEl);
let toastT = 0;
function toast(msg) { toastEl.textContent = msg; toastEl.style.display = "block"; clearTimeout(toastT); toastT = setTimeout(() => { toastEl.style.display = "none"; }, 3200); }

/* ---------------- keep the big card words on one line ---------------- */
// Shrinks each visible .icard .word until it fits its line (never below 18px).
function fitWords() {
  document.querySelectorAll(".icard .word").forEach(el => {
    el.style.fontSize = "";
    if (!el.clientWidth) return;                 // hidden view: fitted when shown
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && size > 18) { size -= 2; el.style.fontSize = size + "px"; }
  });
}
let fitT = 0;
addEventListener("resize", () => { clearTimeout(fitT); fitT = setTimeout(fitWords, 100); });
document.fonts?.ready?.then(fitWords);
// the serif web font can arrive after a card is drawn: measure again when it does
document.fonts?.addEventListener?.("loadingdone", () => { clearTimeout(fitT); fitT = setTimeout(fitWords, 30); });
if (window.ResizeObserver) { const ro = new ResizeObserver(() => { clearTimeout(fitT); fitT = setTimeout(fitWords, 60); }); document.querySelectorAll(".icard").forEach(c => ro.observe(c)); }

/* ---------------- Claude capabilities (when hosted on claude.ai) ---------------- */
const inClaude = !!(window.claude && typeof window.claude.use === "function");
const cap = { sample: undefined, tts: null, dict: null };
let aiDeclined = false;
if (inClaude) {
  claude.use("tts").then(t => {
    cap.tts = t;
    t?.onLine?.(({ id }) => markPara(id || null));
    t?.onState?.(({ state }) => { if (state === "idle") markPara(null); });
  }).catch(() => {});
  claude.use("dictation").then(d => { cap.dict = d; setupMic(); }).catch(() => {});
  claude.use("sample").then(s => { cap.sample = s; updateGate(); }).catch(() => { cap.sample = null; updateGate(); });
  Promise.all([claude.use("db"), claude.use("user")]).then(([db, user]) => initCloud(db, user)).catch(() => {});
} else {
  cap.sample = null;
}

async function initCloud(db, user) {
  if (!db || !user) return;
  let id;
  try { id = await user.id(); } catch (e) { return; }
  if (!id) return;
  const ref = db.doc("data/users/" + id + "/progress");
  try {
    const snap = await ref.get();
    cloud = ref;
    if (snap.exists) {
      const remote = snap.data();
      if ((remote.updated || 0) > (S.updated || 0)) {
        S = Object.assign(blank(), JSON.parse(JSON.stringify(remote)));
        persistLocal(); Q = null; renderAll();
      } else if ((S.updated || 0) > (remote.updated || 0)) push();
    } else if (!snap.metadata?.fromCache && S.updated) push();
    $("saveState").textContent = "Synced to your Claude account";
  } catch (e) { /* stay local */ }
}

/* ---------------- speech out ---------------- */
let voice = null;
function pickVoice() {
  const ss = window.speechSynthesis; if (!ss) return null;
  const vs = ss.getVoices().filter(v => /^en[-_]/i.test(v.lang));
  return vs.find(v => /natural|samantha|google us|jenny|aria/i.test(v.name) && /en[-_]US/i.test(v.lang)) || vs.find(v => /en[-_]US/i.test(v.lang)) || vs[0] || null;
}
if (window.speechSynthesis) { voice = pickVoice(); speechSynthesis.onvoiceschanged = () => { voice = pickVoice(); }; }
function webSpeak(text, rate) {
  const ss = window.speechSynthesis;
  if (!ss) { toast("Audio isn't available in this browser."); return; }
  ss.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US"; u.rate = rate; if (voice) u.voice = voice;
  ss.speak(u);
}
async function speak(text, slow) {
  const rate = slow ? 0.7 : Number(S.rate) || 0.9;
  if (cap.tts) {
    try { await cap.tts.speak(text, { language: "en", rate }); return; }
    catch (e) {
      if (e?.code === "not_granted") cap.tts = null;
      else if (e?.code !== "rate_limited") return;   // replaced or stopped by the viewer
    }
  }
  webSpeak(text, rate);
}
// Read several paragraphs in a row, highlighting each one as it is spoken.
function markPara(id) {
  document.querySelectorAll(".para.now, .sline.now").forEach(p => p.classList.remove("now"));
  if (!id || !/^(rp|sl)-\d+$/.test(id)) return;
  $(id)?.classList.add("now");
  if (id.startsWith("sl-") && ST.state !== "idle") { ST.line = Number(id.slice(3)); paintPlayer(); }
}
function speakLong(paras) {
  const rate = Number(S.rate) || 0.9;
  if (cap.tts) {
    cap.tts.speak(paras.map((text, i) => ({ text, id: "rp-" + i, language: "en", rate }))).catch(e => {
      if (e?.code === "not_granted") { cap.tts = null; webLong(paras, rate); }
    });
    return;
  }
  webLong(paras, rate);
}
function webLong(paras, rate) {
  const ss = window.speechSynthesis;
  if (!ss) { toast("Audio isn't available in this browser."); return; }
  ss.cancel();
  paras.forEach((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US"; u.rate = rate; if (voice) u.voice = voice;
    u.onstart = () => markPara("rp-" + i);
    if (i === paras.length - 1) u.onend = () => markPara(null);
    ss.speak(u);
  });
}
function stopSpeech() {
  ST.tok++;
  if (ST.state !== "idle") { ST.state = "idle"; ST.line = -1; paintPlayer(); }
  try { cap.tts?.stop?.(); } catch (e) { /* ignore */ }
  window.speechSynthesis?.cancel();
  markPara(null);
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-say]");
  if (b) speak(b.dataset.say, b.hasAttribute("data-slow"));
});

/* ---------------- speech in (microphone) ---------------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let micH = null, rec = null;
function micAvailable() { return !!cap.dict || (!inClaude && !!SR); }
function setupMic() {
  if (cap.dict) {
    cap.dict.onPartial(({ text }) => micH?.partial?.(text));
    cap.dict.onFinal(({ text }) => micH?.final?.(text));
    cap.dict.onState(({ state }) => {
      if (state === "idle" && micH) { const h = micH; micH = null; h.end?.(); }
    });
  }
  refreshMicUI();
}
function startMic(h) {
  if (micH) { stopMic(); return; }
  micH = h;
  h.start?.();
  if (cap.dict) {
    cap.dict.start().catch(e => {
      const x = micH; micH = null; x?.end?.(e?.code);
      if (e?.code === "not_granted") { cap.dict = null; refreshMicUI(); toast("Microphone access was declined."); }
    });
    return;
  }
  const r = new SR();
  r.lang = "en-US"; r.interimResults = true; r.continuous = false;
  r.onresult = ev => {
    let fin = "", mid = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const t = ev.results[i][0].transcript;
      if (ev.results[i].isFinal) fin += t; else mid += t;
    }
    if (mid) micH?.partial?.(mid);
    if (fin) micH?.final?.(fin);
  };
  r.onerror = ev => { if (ev.error === "not-allowed") toast("Microphone access was blocked."); };
  r.onend = () => { const x = micH; micH = null; rec = null; x?.end?.(); };
  rec = r;
  try { r.start(); } catch (e) { micH = null; h.end?.(); }
}
function stopMic() { if (cap.dict) cap.dict.stop().catch(() => {}); else if (rec) rec.stop(); }
function refreshMicUI() {
  const ok = micAvailable();
  $("chatMic").classList.toggle("hide", !ok);
  $("sMic").classList.toggle("hide", !ok);
  $("sSelf").classList.toggle("hide", ok);
  $("sNote").textContent = ok
    ? 'Tip: speak at a natural pace and link words together, as in "I\'d like to" rather than "I. Would. Like. To."'
    : "The microphone isn't available here, so listen to the sentence, say it aloud a few times, and rate yourself.";
}

/* ---------------- word matching ---------------- */
const NUM = { "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine", "10": "ten" };
const norm = w => { const x = w.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9']/g, ""); return NUM[x] || x; };
const tokens = s => s.split(/\s+/).filter(Boolean);
// Align target words with attempt words (longest common subsequence). Returns ops: [type, word]
function align(target, attempt) {
  const T = tokens(target), U = tokens(attempt).filter(w => norm(w));
  const a = T.map(norm), b = U.map(norm);
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push(["ok", T[i]]); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { ops.push(["bad", U[j]]); j++; }
    else { ops.push(["miss", T[i]]); i++; }
  }
  const hits = ops.filter(o => o[0] === "ok").length;
  return { ops, score: n ? hits / n : 0, extra: ops.filter(o => o[0] === "bad").length };
}

/* ================= TODAY ================= */
function renderStats() {
  const st = streak();
  $("hdrStreak").textContent = `${st}-day streak`;
  $("hdrXp").textContent = `${S.xp} XP`;
  if (current === "today") renderToday();
}
function hashOf(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
function wordCard(w, kick) {
  return `<p class="kick">${esc(kick)}</p>
    <div class="row" style="justify-content:space-between;flex-wrap:nowrap"><p class="word">${esc(w.w)}</p>${sayBtn(w.w)}</div>
    <p class="ipa">${esc(w.ipa)} · ${esc(w.p)} <span class="lvl">${esc(w.lv)}</span></p>
    <p class="def">${esc(w.d)}</p>
    <div class="row" style="flex-wrap:nowrap;align-items:flex-start"><p class="ex" style="flex:1">“${esc(w.e)}”</p>${sayBtn(w.e, "Listen to the example")}</div>
    ${S.zh ? `<p class="zh">${esc(w.zh)}</p>` : ""}`;
}
function dueInfo() {
  const t = dayKey();
  const due = D.words.filter(w => S.srs[w.w] && S.srs[w.w].due <= t).length;
  const fresh = Math.min(D.words.filter(w => !S.srs[w.w]).length, Math.max(0, NEW_PER_DAY - (today().newc || 0)));
  return { due, fresh };
}
function renderToday() {
  const t = today(), goal = Number(S.goal) || 30, now = new Date();
  $("todayDate").textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const h = now.getHours();
  $("greet").textContent = h < 12 ? "Good morning. Ready to learn?" : h < 18 ? "Good afternoon. Time for English." : "Good evening. A little practice tonight?";
  const pct = Math.min(1, t.xp / goal), C = 2 * Math.PI * 50;
  $("ring").innerHTML = `<circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="13"/>
    <circle cx="60" cy="60" r="50" fill="none" stroke="#ffc93c" stroke-width="13" stroke-linecap="${pct > 0 ? "round" : "butt"}" stroke-dasharray="${(C * pct).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 60 60)"/>
    <text x="60" y="58" text-anchor="middle" fill="#fff" font-size="26">${Math.round(pct * 100)}%</text>
    <text x="60" y="80" text-anchor="middle" fill="#fff" font-size="12" opacity=".85">of daily goal</text>`;
  $("goalText").textContent = pct >= 1 ? `Goal reached: ${t.xp} XP today` : `${t.xp} of ${goal} XP today`;
  $("goalSel").value = String(goal);
  $("fStreak").textContent = streak();
  $("fKnown").textContent = knownCount();
  $("fXp").textContent = S.xp;
  const w = D.words[hashOf(dayKey()) % D.words.length];
  $("wotd").innerHTML = wordCard(w, "Word of the day");
  fitWords();

  const { due, fresh } = dueInfo();
  const tasks = [
    { href: "#words", title: "Review flashcards", sub: due + fresh ? `${due} to review, ${fresh} new` : "All caught up", done: t.cards >= 10 || (t.cards > 0 && due + fresh === 0) },
    { href: "#read", title: "Read a passage", sub: "Answer its questions", done: (t.read || 0) >= 1 },
    { href: "#grammar", title: "Finish a quiz round", sub: `${Math.min(t.quiz, 8)} of 8 questions`, done: t.quiz >= 8 },
    { href: "#listen", title: "Listening practice", sub: "A dictation or an audio story", done: t.listen >= 1 },
    { href: "#speak", title: "Say a sentence aloud", sub: "Practise pronunciation", done: t.speak >= 1 },
    { href: "#tutor", title: "Talk with the AI tutor", sub: "Send one message or check your writing", done: t.tutor >= 1 }
  ];
  $("plan").innerHTML = tasks.map(k => `<a class="task${k.done ? " done" : ""}" href="${k.href}">
      <span class="tick">${k.done ? '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round"/></svg>' : ""}</span>
      <span><b>${esc(k.title)}</b><span class="muted small">${esc(k.done ? "Done" : k.sub)}</span></span></a>`).join("");

  const days = Array.from({ length: 7 }, (_, i) => addDays(dayKey(), i - 6));
  const vals = days.map(k => S.days[k]?.xp || 0);
  const max = Math.max(goal, ...vals);
  $("week").innerHTML = days.map((k, i) => {
    const [y, m, d] = k.split("-").map(Number);
    const lab = new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short" });
    return `<div class="${i === 6 ? "today" : ""}"><span>${vals[i]}</span><i style="height:${Math.max(2, vals[i] / max * 100)}%"></i><span>${lab}</span></div>`;
  }).join("");
  $("zhToggle").checked = !!S.zh;
  $("rateSel").value = String(S.rate);
}
$("goalSel").addEventListener("change", e => { S.goal = Number(e.target.value); save(); renderToday(); });
$("zhToggle").addEventListener("change", e => { S.zh = e.target.checked; save(); renderToday(); });
$("rateSel").addEventListener("change", e => { S.rate = Number(e.target.value); save(); });

/* ================= WORDS (flashcards) ================= */
let Q = null;
function buildQueue(extraNew = 0) {
  const t = dayKey();
  const due = D.words.filter(w => S.srs[w.w] && S.srs[w.w].due <= t);
  const pool = D.words.filter(w => !S.srs[w.w] && (!S.topics.length || S.topics.includes(w.t)))
    .map((w, i) => [w, i]).sort((x, y) => LEVELS.indexOf(x[0].lv) - LEVELS.indexOf(y[0].lv) || x[1] - y[1]).map(x => x[0]);
  const nNew = Math.max(0, NEW_PER_DAY - (today().newc || 0)) + extraNew;
  Q = { queue: [...shuffle(due), ...pool.slice(0, nNew)], done: 0, cur: null, flipped: false, poolLeft: pool.length };
  nextCard();
}
function nextCard() { Q.cur = Q.queue.shift() || null; Q.flipped = false; renderCard(); }
function nextLabel(g) {
  const b = S.srs[Q.cur.w]?.b || 0;
  const days = g === 1 ? 0 : g === 2 ? 1 : INT[Math.min(6, b + (g === 3 ? 1 : 2))];
  return days === 0 ? "again soon" : days === 1 ? "1 day" : `${days} days`;
}
function renderCard() { drawCard(); fitWords(); }
function drawCard() {
  const total = Q.done + Q.queue.length + (Q.cur ? 1 : 0);
  $("studyBar").style.width = total ? `${Q.done / total * 100}%` : "100%";
  const c = Q.cur;
  if (!c) {
    const more = D.words.filter(w => !S.srs[w.w] && (!S.topics.length || S.topics.includes(w.t))).length;
    $("studyInfo").textContent = Q.done ? `Session complete: ${Q.done} cards reviewed.` : "Nothing is due right now.";
    $("studyCard").innerHTML = `<p class="kick">All caught up</p><p class="word" style="font-size:40px">Nice work!</p>
      <p class="def">Come back tomorrow for your next reviews. Cards you found hard will be waiting.</p>
      <p class="ex">${knownCount()} words known · ${Object.keys(S.srs).length} of ${D.words.length} words started</p>`;
    $("studyActions").innerHTML = more ? `<div class="row" style="margin-top:18px"><button class="btn sun" id="moreNew">Learn 5 more new words</button></div>` : "";
    if (more) $("moreNew").onclick = () => buildQueue(5);
    return;
  }
  const isNew = !S.srs[c.w];
  $("studyInfo").textContent = `${Q.queue.length + 1} card${Q.queue.length ? "s" : ""} left in this session.`;
  if (!Q.flipped) {
    $("studyCard").innerHTML = `<p class="kick">${isNew ? "New word" : "Review"} · ${esc(c.t)}</p>
      <div class="row" style="justify-content:space-between;flex-wrap:nowrap"><p class="word">${esc(c.w)}</p>${sayBtn(c.w)}</div>
      <p class="ipa">${esc(c.ipa)} · ${esc(c.p)} <span class="lvl">${esc(c.lv)}</span></p>
      <p class="def" style="margin-top:auto;color:#6b625b">Do you know what it means? Say it in your head, then check.</p>`;
    $("studyActions").innerHTML = `<div class="row" style="margin-top:18px"><button class="btn sun" id="flip" style="flex:1">Show answer</button></div>`;
    $("flip").onclick = flip;
    if (isNew) speak(c.w);
  } else {
    $("studyCard").innerHTML = wordCard(c, (isNew ? "New word" : "Review") + " · " + c.t);
    $("studyActions").innerHTML = `<div class="grade">
      <button class="g1" data-g="1">Again<small>${nextLabel(1)}</small></button>
      <button class="g2" data-g="2">Hard<small>${nextLabel(2)}</small></button>
      <button class="g3" data-g="3">Good<small>${nextLabel(3)}</small></button>
      <button class="g4" data-g="4">Easy<small>${nextLabel(4)}</small></button></div>`;
    $("studyActions").querySelectorAll("[data-g]").forEach(b => { b.onclick = () => grade(Number(b.dataset.g)); });
  }
}
function flip() { if (Q?.cur && !Q.flipped) { Q.flipped = true; renderCard(); } }
function grade(g) {
  const c = Q.cur; if (!c || !Q.flipped) return;
  const old = S.srs[c.w], isNew = !old;
  let b = old?.b || 0, days;
  if (g === 1) { b = 0; days = 0; }
  else if (g === 2) { b = Math.max(1, b); days = 1; }
  else { b = Math.min(6, b + (g === 3 ? 1 : 2)); days = INT[b]; }
  S.srs[c.w] = { b, due: addDays(dayKey(), days) };
  if (isNew) today().newc = (today().newc || 0) + 1;
  award(2, "cards");
  if (g === 1) Q.queue.push(c);
  Q.done++;
  nextCard();
  renderWordList();
}
function renderTopics() {
  const all = !S.topics.length;
  $("topicChips").innerHTML = `<button class="chip${all ? " on" : ""}" data-t="">All topics</button>` +
    D.topics.map(t => `<button class="chip${S.topics.includes(t) ? " on" : ""}" data-t="${esc(t)}">${esc(t)}</button>`).join("");
}
$("topicChips").addEventListener("click", e => {
  const b = e.target.closest("[data-t]"); if (!b) return;
  const t = b.dataset.t;
  if (!t) S.topics = [];
  else S.topics = S.topics.includes(t) ? S.topics.filter(x => x !== t) : [...S.topics, t];
  save(); renderTopics(); buildQueue();
});
let listRows = [];
function renderWordList() {
  const q = $("wordSearch").value.trim().toLowerCase();
  const t = dayKey();
  listRows = D.words.filter(w => !q || w.w.toLowerCase().includes(q) || w.d.toLowerCase().includes(q) || w.zh.includes(q)).map(w => {
    const s = S.srs[w.w];
    const st = !s ? ["New", ""] : s.b >= 3 ? ["Known", "known"] : ["Learning", "learning"];
    return { w, st, due: s && s.due <= t };
  });
  $("listCount").textContent = `${listRows.length} of ${D.words.length} words · ${knownCount()} known`;
  $("wordTable").tBodies[0].innerHTML = listRows.map(({ w, st }) => `<tr>
    <td><b>${esc(w.w)}</b><br><span class="muted small">${esc(w.ipa)}</span></td>
    <td>${esc(w.d)}${S.zh ? `<br><span class="small" style="color:var(--red)">${esc(w.zh)}</span>` : ""}</td>
    <td>${esc(w.lv)}</td>
    <td><span class="status ${st[1]}">${st[0]}</span></td>
    <td>${sayBtn(w.w)}</td></tr>`).join("");
}
$("wordSearch").addEventListener("input", renderWordList);
addEventListener("claude:export", e => e.detail?.setRows?.("#wordTable", D.words.map(w => ({
  Word: w.w, Pronunciation: w.ipa, "Part of speech": w.p, Meaning: w.d, Example: w.e, Chinese: w.zh, Level: w.lv, Topic: w.t,
  Status: !S.srs[w.w] ? "New" : S.srs[w.w].b >= 3 ? "Known" : "Learning"
}))));

/* ================= QUIZ ================= */
let QZ = null, quizMode = "grammar";
function distract(w, key, n) {
  const same = shuffle(D.words.filter(x => x !== w && x.p === w.p));
  const rest = shuffle(D.words.filter(x => x !== w && x.p !== w.p));
  return [...same, ...rest].slice(0, n).map(x => x[key]);
}
function newQuiz() {
  let items;
  if (quizMode === "grammar") {
    items = shuffle(D.grammar).slice(0, 8).map(g => ({ q: g.q, correct: g.o[g.a], opts: shuffle(g.o), why: g.why }));
  } else {
    items = shuffle(D.words).slice(0, 8).map(w => quizMode === "vocab"
      ? { q: `What does “${w.w}” mean?`, say: w.w, correct: w.d, opts: shuffle([w.d, ...distract(w, "d", 3)]), why: `“${w.e}”${S.zh ? "  " + w.zh : ""}` }
      : { q: `Which word means “${w.d}”?`, correct: w.w, say: w.w, opts: shuffle([w.w, ...distract(w, "w", 3)]), why: `${w.w} ${w.ipa}: “${w.e}”${S.zh ? "  " + w.zh : ""}` });
  }
  QZ = { items, i: 0, right: 0, answered: false, misses: [] };
  renderQuiz();
}
function renderQuiz() {
  const box = $("quizBox");
  if (QZ.i >= QZ.items.length) {
    const pct = Math.round(QZ.right / QZ.items.length * 100);
    box.innerHTML = `<p class="muted">Round complete</p><p class="score" style="margin-top:8px">${QZ.right}/${QZ.items.length}</p>
      <p class="big" style="margin-top:8px">${pct >= 85 ? "Excellent work!" : pct >= 60 ? "Good job. Keep going!" : "Keep practising. You'll get there."}</p>
      ${QZ.misses.length ? `<h3 style="margin-top:22px">Review your mistakes</h3><div class="issues">${QZ.misses.map(m => `<div class="issue"><b>${esc(m.q)}</b><br>Answer: <ins>${esc(m.correct)}</ins><br><span class="muted small">${esc(m.why)}</span></div>`).join("")}</div>` : ""}
      <div class="row" style="margin-top:22px"><button class="btn red" id="qAgain">Play another round</button></div>`;
    $("qAgain").onclick = newQuiz;
    return;
  }
  const it = QZ.items[QZ.i];
  const qHtml = esc(it.q).replace("___", '<span style="display:inline-block;min-width:3.2em;border-bottom:3px solid var(--red)">&nbsp;</span>');
  box.innerHTML = `<div class="row" style="justify-content:space-between"><p class="muted">Question ${QZ.i + 1} of ${QZ.items.length}</p>${it.say ? sayBtn(it.say) : ""}</div>
    <p class="qtext">${qHtml}</p>
    <div class="opts">${it.opts.map((o, k) => `<button class="opt" data-k="${k}"><span class="muted small">${k + 1}</span>&nbsp; ${esc(o)}</button>`).join("")}</div>
    <div id="qWhy"></div>`;
  box.querySelectorAll(".opt").forEach(b => { b.onclick = () => answer(Number(b.dataset.k)); });
  QZ.answered = false;
}
function answer(k) {
  if (!QZ || QZ.answered || QZ.i >= QZ.items.length) return;
  QZ.answered = true;
  const it = QZ.items[QZ.i], ok = it.opts[k] === it.correct;
  $("quizBox").querySelectorAll(".opt").forEach((b, j) => {
    b.disabled = true;
    if (it.opts[j] === it.correct) b.classList.add("right");
    else if (j === k) b.classList.add("wrong");
  });
  if (ok) QZ.right++; else QZ.misses.push(it);
  S.quiz.total++; if (ok) S.quiz.right++;
  award(ok ? 3 : 1, "quiz");
  renderQuizStats();
  $("qWhy").innerHTML = `<div class="why"><b style="color:${ok ? "var(--ok)" : "var(--bad)"}">${ok ? "Correct!" : "Not quite."}</b> ${esc(it.why)}</div>
    <div class="row" style="margin-top:14px"><button class="btn red" id="qNext">${QZ.i + 1 < QZ.items.length ? "Next question" : "See results"}</button></div>`;
  $("qNext").onclick = () => { QZ.i++; renderQuiz(); };
  $("qNext").focus();
}
function renderQuizStats() {
  $("quizStats").textContent = S.quiz.total ? `${Math.round(S.quiz.right / S.quiz.total * 100)}% correct (${S.quiz.right} of ${S.quiz.total})` : "No answers yet";
}
$("quizMode").addEventListener("click", e => {
  const b = e.target.closest("[data-m]"); if (!b) return;
  quizMode = b.dataset.m;
  $("quizMode").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b));
  newQuiz();
});

/* ================= LISTEN ================= */
const L = { order: shuffle(D.sentences.map((_, i) => i)), i: 0, awarded: false };
const curSentence = () => D.sentences[L.order[L.i % L.order.length]];
function renderDictation() {
  $("dNum").textContent = `Sentence ${L.i + 1}`;
  $("dResult").innerHTML = "";
  L.awarded = false;
}
$("dPlay").onclick = () => speak(curSentence());
$("dSlow").onclick = () => speak(curSentence(), true);
$("dNext").onclick = () => { L.i++; $("dInput").value = ""; renderDictation(); speak(curSentence()); };
$("dShow").onclick = () => { $("dResult").innerHTML = `<p style="color:#16130f"><b>Answer:</b> ${esc(curSentence())}</p>`; };
$("dCheck").onclick = () => {
  const typed = $("dInput").value.trim();
  if (!typed) { toast("Type what you heard first."); return; }
  const r = align(curSentence(), typed);
  const pct = Math.round(r.score * 100);
  const perfect = pct === 100 && !r.extra;
  $("dResult").innerHTML = `<p class="big" style="color:${perfect ? "#127a3f" : "#16130f"}">${perfect ? "Perfect!" : pct + "% of words correct"}</p>
    <p class="diff" style="margin-top:6px;color:#16130f;font-size:18px">${r.ops.map(([t, w]) => `<span class="${t}">${esc(w)}</span>`).join(" ")}</p>
    ${perfect ? "" : '<p class="small" style="color:#6b625b;margin-top:6px">Highlighted words were missed; crossed-out words were not in the sentence.</p>'}`;
  if (!L.awarded) { L.awarded = true; award(Math.max(1, Math.round(r.score * 10)), "listen"); }
};
function renderPairs() {
  $("pairs").innerHTML = D.pairs.map(p => `<div class="pair"><p class="muted small">${esc(p.s)}</p>
    <div class="row" style="margin-top:8px"><button class="btn soft" data-say="${esc(p.a)}">${SPK} ${esc(p.a)}</button><button class="btn soft" data-say="${esc(p.b)}">${SPK} ${esc(p.b)}</button></div></div>`).join("");
}
let PT = null;
$("pairTest").onclick = () => { PT = { n: 0, right: 0 }; $("pairQuiz").classList.remove("hide"); pairRound(); };
function pairRound() {
  const box = $("pairQuiz");
  if (PT.n >= 8) {
    box.innerHTML = `<p class="big">You got ${PT.right} of 8 right.</p><p class="muted" style="margin-top:4px">${PT.right >= 7 ? "Great ears!" : "Listen to the pairs below a few more times, then try again."}</p>
      <div class="row" style="margin-top:14px"><button class="btn red" id="ptAgain">Try again</button><button class="btn soft" id="ptClose">Close</button></div>`;
    $("ptAgain").onclick = $("pairTest").onclick;
    $("ptClose").onclick = () => box.classList.add("hide");
    award(PT.right, "listen");
    return;
  }
  const p = pick(D.pairs), ans = Math.random() < 0.5 ? p.a : p.b;
  PT.cur = { p, ans, done: false };
  box.innerHTML = `<div class="row" style="justify-content:space-between"><p class="muted">Round ${PT.n + 1} of 8 · ${esc(p.s)}</p><button class="btn soft" id="ptPlay">${SPK} Play again</button></div>
    <p class="big" style="margin-top:10px">Which word did you hear?</p>
    <div class="opts" style="margin-top:12px"><button class="opt" data-w="${esc(p.a)}">${esc(p.a)}</button><button class="opt" data-w="${esc(p.b)}">${esc(p.b)}</button></div><div id="ptMsg"></div>`;
  $("ptPlay").onclick = () => speak(ans);
  box.querySelectorAll("[data-w]").forEach(b => {
    b.onclick = () => {
      if (PT.cur.done) return; PT.cur.done = true;
      const ok = b.dataset.w === ans; if (ok) PT.right++;
      box.querySelectorAll("[data-w]").forEach(x => { x.disabled = true; if (x.dataset.w === ans) x.classList.add("right"); else if (x === b) x.classList.add("wrong"); });
      $("ptMsg").innerHTML = `<div class="row" style="margin-top:12px"><b style="color:${ok ? "var(--ok)" : "var(--bad)"}">${ok ? "Correct!" : "It was “" + esc(ans) + "”."}</b><button class="btn red" id="ptNext">Next</button></div>`;
      $("ptNext").onclick = () => { PT.n++; pairRound(); };
    };
  });
  speak(ans);
}

/* ================= SPEAK ================= */
const SP = { order: shuffle(D.sentences.map((_, i) => i)), i: 0, heard: "", awarded: false };
const curSay = () => D.sentences[SP.order[SP.i % SP.order.length]];
function renderSpeak(result) {
  $("sNum").textContent = `Sentence ${SP.i + 1}`;
  if (!result) { $("sText").textContent = curSay(); return; }
  $("sText").innerHTML = result.ops.filter(o => o[0] !== "bad").map(([t, w]) => `<span class="${t === "ok" ? "hit" : "missw"}">${esc(w)}</span>`).join(" ");
}
function scoreSpeech() {
  if (!SP.heard.trim()) return;
  const r = align(curSay(), SP.heard);
  renderSpeak(r);
  const pct = Math.round(r.score * 100);
  $("sResult").innerHTML = `<p class="big">${pct >= 90 ? "Excellent!" : pct >= 70 ? "Good. Try once more for a perfect score." : "Keep going. Listen again, then repeat."} <span style="color:var(--red)">${pct}%</span></p>`;
  if (!SP.awarded) { SP.awarded = true; award(Math.max(1, Math.round(r.score * 10)), "speak"); }
}
$("sMic").onclick = () => {
  let finals = "";
  startMic({
    start() { $("sMic").classList.add("live"); $("sMic").setAttribute("aria-label", "Stop"); $("sHeard").textContent = "Listening…"; },
    partial(t) { $("sHeard").textContent = "You said: " + (finals + " " + t).trim(); },
    final(t) { finals = (finals + " " + t).trim(); SP.heard = finals; $("sHeard").textContent = "You said: " + finals; scoreSpeech(); },
    end(code) {
      $("sMic").classList.remove("live"); $("sMic").setAttribute("aria-label", "Start speaking");
      if (!finals) $("sHeard").textContent = code ? "" : "I didn't hear anything. Press the microphone and try again.";
    }
  });
};
$("sPlay").onclick = () => speak(curSay());
$("sNext").onclick = () => { SP.i++; SP.heard = ""; SP.awarded = false; $("sHeard").textContent = ""; $("sResult").innerHTML = ""; renderSpeak(); };
$("sSelf").addEventListener("click", e => {
  const b = e.target.closest("[data-self]"); if (!b) return;
  if (!SP.awarded) { SP.awarded = true; award(Number(b.dataset.self), "speak"); }
  $("sResult").innerHTML = `<p class="big">Saved. Try the next sentence!</p>`;
});

/* ================= AI TUTOR ================= */
const API_KEY_STORE = "dailyEnglish.apiKey";
const getKey = () => { try { return localStorage.getItem(API_KEY_STORE) || ""; } catch (e) { return ""; } };
function aiMode() {
  if (aiDeclined) return "off";
  if (cap.sample) return "claude";
  if (cap.sample === undefined) return "pending";
  if (!inClaude) return getKey() ? "key" : "nokey";
  return "off";
}
function updateGate() {
  const m = aiMode(), g = $("aiGate");
  const usable = m === "claude" || m === "key";
  $("chatSend").disabled = !usable || T.busy;
  $("wCheck").disabled = !usable || W.busy;
  $("genForm").classList.toggle("hide", m === "off");
  $("genBtn").disabled = m === "pending" || R.busy;
  const GN = "To write new passages, first connect the AI tutor on the AI tutor page.";
  if (m === "nokey") $("genNote").textContent = GN;
  else if ($("genNote").textContent === GN) $("genNote").textContent = "";
  g.classList.toggle("hide", m === "claude");
  if (m === "pending") g.innerHTML = "Connecting to Claude…";
  else if (m === "off") g.innerHTML = "The AI tutor isn't available in this view. Flashcards, quizzes, listening and speaking all still work.";
  else if (m === "key") {
    g.innerHTML = `<div class="row" style="justify-content:space-between"><span>Using your Anthropic API key, saved on this device only.</span><button class="btn soft" id="keyDel">Remove key</button></div>`;
    $("keyDel").onclick = () => { try { localStorage.removeItem(API_KEY_STORE); } catch (e) {} updateGate(); };
  } else if (m === "nokey") {
    g.innerHTML = `<h3>Connect the AI tutor</h3>
      <p style="margin-top:6px">This copy of the app runs on your own device. To use the tutor, paste an Anthropic API key. It is saved only in this browser and sent only to api.anthropic.com. Get a key at <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer">console.anthropic.com</a>. Usage is billed to your Anthropic account.</p>
      <form class="row" id="keyForm" style="margin-top:12px"><input type="password" id="keyIn" autocomplete="off" placeholder="sk-ant-…" aria-label="Anthropic API key" style="flex:1;min-width:220px"><button class="btn red">Save key</button></form>`;
    $("keyForm").onsubmit = e => { e.preventDefault(); const v = $("keyIn").value.trim(); if (!v) return; try { localStorage.setItem(API_KEY_STORE, v); } catch (x) {} updateGate(); };
  }
}
function parseJSON(text) {
  try { return JSON.parse(text); } catch (e) { /* fall through */ }
  const f = text.match(/```(?:json)?\s*([\s\S]*?)```/); if (f) { try { return JSON.parse(f[1]); } catch (e) { /* fall through */ } }
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { /* fall through */ } }
  throw { code: "invalid_json" };
}
function apiError(status, body) {
  const d = (body?.error?.message || "").toLowerCase();
  if (d.includes("credit balance")) return "Your Anthropic account is out of credits. Top up at console.anthropic.com.";
  if (status === 401) return "That API key isn't valid. Remove it and enter a different one.";
  if (status === 429) return "Too many requests. Wait a moment and try again.";
  if (d.includes("overloaded")) return "The service is busy. Please try again shortly.";
  return `API error (${status}). Please try again.`;
}
// Ask Claude: through claude.ai when hosted there, else with the user's own key.
async function ask(rules, turns, o = {}) {
  const m = aiMode();
  if (m === "claude") {
    const input = [{ role: "user", content: rules }, ...turns];
    const opts = { cache: false };
    if (o.signal) opts.signal = o.signal;
    if (o.onText) opts.onText = o.onText;
    if (o.json) return await cap.sample.json(input, opts);
    return (await cap.sample(input, opts)).text;
  }
  if (m === "key") {
    const msgs = turns[0]?.role === "assistant" ? [{ role: "user", content: "(Start.)" }, ...turns] : turns;
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: o.signal,
      headers: {
        "x-api-key": getKey(), "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
        "anthropic-beta": "server-side-fallback-2026-07-01",
        "content-type": "application/json"
      },
      body: JSON.stringify({ model: "claude-opus-5-5", max_tokens: 8000, system: rules, messages: msgs, output_config: { effort: o.effort || "low" }, fallbacks: "default" })
    }).catch(e => { throw e?.name === "AbortError" ? { code: "cancelled" } : { code: "network" }; });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw { code: "api", message: apiError(r.status, data) };
    if (data.stop_reason === "refusal") throw { code: "refused" };
    const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("");
    if (!text) throw { code: "empty_completion" };
    o.onText?.({ text });
    return o.json ? parseJSON(text) : text;
  }
  throw { code: "unavailable" };
}
function aiError(e) {
  switch (e?.code) {
    case "cancelled": return "";
    case "not_granted": case "sampling_disabled": aiDeclined = true; updateGate(); return "Claude access is off, so the AI tutor is unavailable for this visit.";
    case "rate_limited": return "Too many requests right now. Wait a minute and try again.";
    case "refused": return "The tutor couldn't answer that. Try saying it a different way.";
    case "invalid_json": return "The answer came back in an unexpected format. Please try again.";
    case "network": return "Couldn't reach the server. Check your connection.";
    case "api": return e.message;
    default: return "Something went wrong. Please try again.";
  }
}

/* --- conversation --- */
const T = { sc: "cafe", level: "B1", turns: [], busy: false, ctl: null };
const scen = () => D.scenarios.find(s => s.id === T.sc) || D.scenarios[0];
function resetChat() { T.turns = [{ role: "assistant", content: scen().open }]; renderChat(); }
function splitReply(text) {
  const i = text.search(/(^|\n)\s*Correction:/i);
  return i < 0 ? { main: text.trim(), fix: "" } : { main: text.slice(0, i).trim(), fix: text.slice(i).replace(/^\s*Correction:\s*/i, "").trim() };
}
function bubble(turn) {
  const el = document.createElement("div");
  el.className = "msg " + (turn.role === "user" ? "me" : "ai");
  if (turn.role === "user") { el.textContent = turn.content; return el; }
  const { main, fix } = splitReply(turn.content);
  const p = document.createElement("span"); p.textContent = main; el.appendChild(p);
  if (fix) { const f = document.createElement("span"); f.className = "fix"; const b = document.createElement("b"); b.textContent = "Better: "; f.append(b, fix); el.appendChild(f); }
  const s = document.createElement("button"); s.className = "say-btn"; s.dataset.say = main; s.innerHTML = SPK + " Listen"; el.appendChild(s);
  return el;
}
function renderChat() {
  const log = $("chatLog"); log.textContent = "";
  T.turns.forEach(t => log.appendChild(bubble(t)));
  log.scrollTop = log.scrollHeight;
  $("scenarios").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c.dataset.s === T.sc));
  $("levels").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c.dataset.l === T.level));
}
function chatRules() {
  const s = scen();
  return `You are an English conversation tutor. Role-play as ${s.role}. The learner is practising English at CEFR level ${T.level}.
Stay in character and keep the conversation going naturally. Use vocabulary and grammar suited to ${T.level}. Keep each reply to one to three short sentences, and usually end with a question so the learner can answer.
After your in-character reply, look at the learner's most recent message. If it has any grammar, word-choice or spelling mistakes, or sounds unnatural, add a new line that starts exactly with "Correction:" followed by a corrected, natural version of their sentence and a very short reason in simple English${S.zh ? ", then a brief Traditional Chinese (繁體中文) note in brackets" : ""}. If the message has no mistakes, add nothing after your reply.
Write plain text only, with no Markdown, no lists and no emoji.`;
}
async function sendChat(text) {
  if (T.busy) return;
  T.turns.push({ role: "user", content: text });
  T.turns = T.turns.slice(-30);
  renderChat();
  const live = document.createElement("div"); live.className = "msg ai"; live.textContent = "Thinking…";
  $("chatLog").appendChild(live); $("chatLog").scrollTop = $("chatLog").scrollHeight;
  T.busy = true; T.ctl = new AbortController(); updateGate(); $("chatStop").classList.remove("hide");
  try {
    const reply = await ask(chatRules(), T.turns, { signal: T.ctl.signal, onText: ({ text }) => { live.textContent = text; $("chatLog").scrollTop = $("chatLog").scrollHeight; } });
    T.turns.push({ role: "assistant", content: reply });
    award(5, "tutor");
    renderChat();
    speak(splitReply(reply).main);
  } catch (e) {
    const msg = aiError(e);
    live.textContent = msg || "Stopped.";
    live.style.opacity = ".75";
  } finally {
    T.busy = false; T.ctl = null; updateGate(); $("chatStop").classList.add("hide");
  }
}
$("chatForm").addEventListener("submit", e => {
  e.preventDefault();
  const v = $("chatInput").value.trim();
  if (!v || T.busy) return;
  $("chatInput").value = "";
  sendChat(v);
});
$("chatInput").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("chatForm").requestSubmit(); } });
$("chatStop").onclick = () => T.ctl?.abort();
$("chatMic").onclick = () => {
  const box = $("chatInput"), base = box.value.trim();
  let finals = "";
  startMic({
    start() { $("chatMic").style.background = "var(--red)"; $("chatMic").style.color = "#fff"; },
    partial(t) { box.value = [base, finals, t].filter(Boolean).join(" "); },
    final(t) { finals = [finals, t].filter(Boolean).join(" "); box.value = [base, finals].filter(Boolean).join(" "); },
    end() { $("chatMic").style.background = ""; $("chatMic").style.color = ""; box.focus(); }
  });
};
$("scenarios").innerHTML = D.scenarios.map(s => `<button class="chip" data-s="${esc(s.id)}">${esc(s.name)}</button>`).join("");
$("scenarios").addEventListener("click", e => {
  const b = e.target.closest("[data-s]"); if (!b || T.busy) return;
  T.sc = b.dataset.s; resetChat(); speak(scen().open);
});
$("levels").addEventListener("click", e => {
  const b = e.target.closest("[data-l]"); if (!b) return;
  T.level = b.dataset.l; renderChat();
});

/* --- writing check --- */
const W = { busy: false, prompt: "" };
$("prompts").innerHTML = D.prompts.map(p => `<button class="chip" data-p="${esc(p)}">${esc(p)}</button>`).join("");
$("prompts").addEventListener("click", e => {
  const b = e.target.closest("[data-p]"); if (!b) return;
  W.prompt = b.dataset.p; $("wPrompt").textContent = "Topic: " + W.prompt;
  $("prompts").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b));
  $("wInput").focus();
});
const wordCount = s => tokens(s.trim()).length;
$("wInput").addEventListener("input", () => { const n = wordCount($("wInput").value); $("wCount").textContent = `${n} word${n === 1 ? "" : "s"}`; });
$("wCheck").onclick = async () => {
  const text = $("wInput").value.trim();
  if (wordCount(text) < 5) { toast("Write at least one or two full sentences first."); return; }
  if (W.busy) return;
  W.busy = true; updateGate();
  const out = $("wResult");
  out.innerHTML = `<div class="note">Checking your writing… this can take up to a minute.</div>`;
  const rules = `You are an expert, encouraging English writing teacher. Check the learner's text below. The learner is around CEFR level ${T.level}.
Reply with only a JSON object in exactly this shape:
{"level":"B1","score":7,"summary":"one or two encouraging sentences about the overall quality","corrected":"the full text with every error fixed, keeping the learner's meaning and voice","issues":[{"original":"the exact wrong words from the text","fix":"the corrected words","why":"a short, simple explanation"${S.zh ? ',"zh":"a short Traditional Chinese explanation"' : ""}}],"upgrade":["a more natural or more advanced way to express one idea from the text"]}
"level" is your estimate of the CEFR level the text shows. "score" is 1 to 10 for accuracy and clarity. List at most 8 issues, most important first, or an empty list if there are none. Give 2 or 3 "upgrade" items.
${W.prompt ? "Topic the learner was answering: " + W.prompt + "\n" : ""}Learner's text:
"""
${text}
"""`;
  try {
    const r = await ask(rules, [{ role: "user", content: "Please check my writing now." }], { json: true, effort: "medium" });
    const issues = Array.isArray(r?.issues) ? r.issues : [];
    const ups = Array.isArray(r?.upgrade) ? r.upgrade : [];
    out.innerHTML = `<div class="panel">
      <div class="row" style="justify-content:space-between"><p class="score" style="font-size:52px">${esc(r?.score ?? "–")}<span class="muted" style="font-size:22px">/10</span></p><span class="lvl" style="font-size:16px;padding:4px 12px">Level ${esc(r?.level || "?")}</span></div>
      <p style="margin-top:8px">${esc(r?.summary || "")}</p>
      ${issues.length ? `<h3 style="margin-top:18px">What to fix</h3><div class="issues">${issues.map(i => `<div class="issue"><s>${esc(i.original)}</s> → <ins>${esc(i.fix)}</ins><br><span class="small">${esc(i.why)}</span>${S.zh && i.zh ? `<br><span class="small" style="color:var(--red)">${esc(i.zh)}</span>` : ""}</div>`).join("")}</div>` : `<p class="big" style="margin-top:14px;color:var(--ok)">No mistakes found. Well done!</p>`}
      <h3 style="margin-top:18px">Corrected version</h3>
      <p class="note" style="margin-top:8px;white-space:pre-wrap" id="wCorrected">${esc(r?.corrected || "")}</p>
      <div class="row" style="margin-top:10px"><button class="btn soft" id="wCopy">Copy</button><button class="btn soft" data-say="${esc(r?.corrected || "")}">${SPK} Listen</button></div>
      ${ups.length ? `<h3 style="margin-top:18px">Sound more natural</h3><ul>${ups.map(u => `<li style="margin-top:6px">${esc(u)}</li>`).join("")}</ul>` : ""}
    </div>`;
    $("wCopy").onclick = () => navigator.clipboard?.writeText($("wCorrected").textContent).then(() => toast("Copied"), () => toast("Couldn't copy. Select the text instead."));
    award(5, "tutor");
  } catch (e) {
    const msg = aiError(e);
    out.innerHTML = msg ? `<div class="note">${esc(msg)}</div>` : "";
  } finally { W.busy = false; updateGate(); }
};
$("tutorMode").addEventListener("click", e => {
  const b = e.target.closest("[data-m]"); if (!b) return;
  $("tutorMode").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c === b));
  $("tChat").classList.toggle("hide", b.dataset.m !== "chat");
  $("tWrite").classList.toggle("hide", b.dataset.m !== "write");
});

/* ================= shared: comprehension questions ================= */
// A block of multiple-choice questions with "Check answers". The correct option is q.o[q.a || 0].
function makeQA(el, onChecked) {
  const st = { qs: [], picks: {}, opts: {}, checked: false };
  const ans = q => q.o[q.a || 0];
  function render(qs, intro) {
    Object.assign(st, { qs, picks: {}, opts: {}, checked: false });
    qs.forEach((q, i) => { st.opts[i] = shuffle(q.o); });
    el.innerHTML = `<h3>Questions</h3><p class="muted small" style="margin-top:4px">${esc(intro)}</p>
      ${qs.map((q, i) => `<div class="qblock" data-q="${i}"><p><b>${i + 1}.</b> ${esc(q.q)}</p>
        <div class="opts">${st.opts[i].map((o, k) => `<button class="opt" data-k="${k}">${esc(o)}</button>`).join("")}</div><div class="qwhy"></div></div>`).join("")}
      <div class="row" style="margin-top:8px"><button class="btn red qa-check">Check answers</button></div>
      <div class="qa-score" style="margin-top:14px"></div>`;
    el.querySelector(".qa-check").onclick = check;
    paint();
  }
  function paint() {
    el.querySelectorAll(".qblock").forEach(blk => {
      const i = Number(blk.dataset.q), q = st.qs[i], right = ans(q);
      blk.querySelectorAll(".opt").forEach(b => {
        const k = Number(b.dataset.k), txt = st.opts[i][k];
        b.classList.toggle("picked", !st.checked && st.picks[i] === k);
        b.classList.toggle("right", st.checked && txt === right);
        b.classList.toggle("wrong", st.checked && st.picks[i] === k && txt !== right);
        b.disabled = st.checked;
      });
      const ok = st.opts[i][st.picks[i]] === right;
      blk.querySelector(".qwhy").innerHTML = st.checked
        ? `<div class="why" style="margin-top:10px"><b style="color:${ok ? "var(--ok)" : "var(--bad)"}">${ok ? "Correct." : "Answer: " + esc(right) + "."}</b> ${esc(q.why || "")}</div>` : "";
    });
    el.querySelector(".qa-check")?.classList.toggle("hide", st.checked);
  }
  function check() {
    if (st.checked) return;
    const left = st.qs.length - Object.keys(st.picks).length;
    if (left > 0) { toast(`Answer every question first (${left} left).`); return; }
    st.checked = true;
    const right = st.qs.filter((q, i) => st.opts[i][st.picks[i]] === ans(q)).length;
    paint();
    onChecked(right, st.qs.length, el.querySelector(".qa-score"));
  }
  el.addEventListener("click", e => {
    const b = e.target.closest(".opt"), blk = b?.closest(".qblock");
    if (!b || !blk || st.checked) return;
    st.picks[Number(blk.dataset.q)] = Number(b.dataset.k);
    paint();
  });
  return { render };
}
const resultHtml = (right, n, msgs, nextLabel) => `<p class="score" style="font-size:52px">${right}/${n}</p>
  <p class="big" style="margin-top:6px">${right === n ? msgs[0] : right >= n * 0.6 ? msgs[1] : msgs[2]}</p>
  <div class="row" style="margin-top:12px"><button class="btn soft qa-retry">Try again</button>${nextLabel ? `<button class="btn red qa-next">${nextLabel}</button>` : ""}</div>`;

/* ================= READ ================= */
const R = { lv: "", id: "", shown: "", busy: false };
const allPassages = () => [...(Array.isArray(S.aiRead) ? S.aiRead : []), ...D.passages];
const curPassage = () => allPassages().find(p => p.id === R.id);
const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wc = p => tokens(p.paras.join(" ")).length;
const fitsLv = p => !R.lv || p.lv === R.lv;
function defaultPassage() {
  const list = allPassages();
  const p = list.find(x => fitsLv(x) && !S.read?.[x.id]) || list.find(fitsLv) || list[0];
  return p ? p.id : "";
}
// Underline glossary words: first match of each, in plain text, never overlapping.
function glossHtml(text, gloss, used) {
  const hits = [];
  gloss.forEach((g, k) => {
    if (used.has(k) || !g?.w) return;
    const m = new RegExp(`(^|[^A-Za-z])(${escRe(String(g.w))})(?![A-Za-z])`, "i").exec(text);
    if (!m) return;
    const a = m.index + m[1].length, b = a + m[2].length;
    if (hits.some(h => a < h.b && b > h.a)) return;
    hits.push({ a, b, k }); used.add(k);
  });
  hits.sort((x, y) => x.a - y.a);
  let out = "", pos = 0;
  for (const h of hits) { out += esc(text.slice(pos, h.a)) + `<button class="gl" data-gi="${h.k}">${esc(text.slice(h.a, h.b))}</button>`; pos = h.b; }
  return out + esc(text.slice(pos));
}
function renderPassageList() {
  const list = allPassages().filter(fitsLv);
  $("plist").innerHTML = list.map(p => {
    const r = S.read?.[p.id];
    return `<button class="pcard${p.id === R.id ? " on" : ""}" data-p="${esc(p.id)}"><b>${esc(p.title)}</b>
      <span>${esc(p.lv)} · ${esc(p.t || "")}${p.ai ? " · AI" : ""}</span>
      <span>${r ? `Best score ${esc(r.best)}/${esc(r.of)}` : `${Math.max(1, Math.round(wc(p) / 120))} min read`}</span></button>`;
  }).join("") || "<p>No passages at this level yet. Try writing one with AI below.</p>";
  $("readLv").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c.dataset.l === R.lv));
}
const readQA = makeQA($("rQs"), (right, n, out) => {
  const p = curPassage(); if (!p) return;
  S.read[p.id] = { best: Math.max(right, S.read[p.id]?.best || 0), of: n };
  award(Math.max(1, right * 2), "read");
  const list = allPassages().filter(fitsLv), next = list[(list.findIndex(x => x.id === p.id) + 1) % list.length];
  out.innerHTML = resultHtml(right, n, ["Perfect! You understood everything.", "Good reading. Check the explanations above.", "Read it again slowly, then try once more."], next && next.id !== p.id ? "Next passage" : "");
  out.querySelector(".qa-retry").onclick = () => renderRead(true);
  out.querySelector(".qa-next")?.addEventListener("click", () => { selectPassage(next.id); window.scrollTo(0, 0); });
  renderPassageList();
});
function renderRead(force) {
  if (!curPassage()) R.id = defaultPassage();
  renderPassageList();
  const p = curPassage();
  if (!p) { $("reader").innerHTML = ""; $("rQs").innerHTML = ""; R.shown = ""; return; }
  if (!force && R.shown === p.id) return;   // keep answers in progress when coming back to this page
  R.shown = p.id;
  const used = new Set(), gloss = p.gloss || [];
  $("reader").innerHTML = `<p class="muted">${esc(p.lv)} · ${esc(p.t || "")} · ${wc(p)} words${p.ai ? " · written by AI" : ""}</p>
    <h2 style="margin-top:6px">${esc(p.title)}</h2>
    <div class="row" style="margin-top:14px"><button class="btn red" id="rListen">${SPK} Listen</button><button class="btn soft" id="rStop">Stop</button>
    ${p.ai ? '<button class="btn soft" id="rDel">Delete this passage</button>' : ""}</div>
    ${p.paras.map((t, i) => `<p class="para" id="rp-${i}">${glossHtml(t, gloss, used)}</p>`).join("")}
    <div class="note" id="glossBox" style="margin-top:20px">${gloss.length ? "Tap an underlined word to see what it means." : "Tap Listen to hear the passage read aloud."}</div>`;
  $("rListen").onclick = () => speakLong(p.paras);
  $("rStop").onclick = stopSpeech;
  if (p.ai) $("rDel").onclick = () => {
    S.aiRead = S.aiRead.filter(x => x.id !== p.id); delete S.read[p.id]; save();
    R.id = ""; stopSpeech(); renderRead(true); toast("Passage deleted");
  };
  readQA.render(p.qs, `Answer all ${p.qs.length}, then check. You can look back at the text.`);
}
function selectPassage(id) { stopSpeech(); R.id = id; renderRead(true); }
$("reader").addEventListener("click", e => {
  const b = e.target.closest(".gl"); if (!b) return;
  const g = curPassage()?.gloss?.[Number(b.dataset.gi)]; if (!g) return;
  document.querySelectorAll(".gl.on").forEach(x => x.classList.remove("on")); b.classList.add("on");
  $("glossBox").innerHTML = `<div class="row" style="justify-content:space-between;flex-wrap:nowrap"><p class="big">${esc(g.w)}</p>${sayBtn(g.w)}</div>
    <p style="margin-top:4px">${esc(g.d)}</p>${S.zh && g.zh ? `<p style="margin-top:4px;color:var(--red);font-weight:600">${esc(g.zh)}</p>` : ""}`;
  speak(g.w);
});
$("plist").addEventListener("click", e => { const b = e.target.closest("[data-p]"); if (b) selectPassage(b.dataset.p); });
$("readLv").addEventListener("click", e => {
  const b = e.target.closest("[data-l]"); if (!b) return;
  R.lv = b.dataset.l;
  if (!fitsLv(curPassage() || {})) selectPassage(defaultPassage()); else renderPassageList();
});
function cleanPassage(r, lv) {
  if (!r || typeof r.title !== "string" || !Array.isArray(r.paras)) return null;
  const paras = r.paras.filter(x => typeof x === "string" && x.trim()).map(x => x.trim()).slice(0, 8);
  const qs = (Array.isArray(r.qs) ? r.qs : []).filter(q => q && typeof q.q === "string" && Array.isArray(q.o) && q.o.length >= 2 && q.o.every(o => typeof o === "string"))
    .slice(0, 8).map(q => ({ q: q.q, o: q.o.slice(0, 4), why: typeof q.why === "string" ? q.why : "" }));
  const gloss = (Array.isArray(r.gloss) ? r.gloss : []).filter(g => g && typeof g.w === "string" && typeof g.d === "string")
    .slice(0, 10).map(g => ({ w: g.w, d: g.d, zh: typeof g.zh === "string" ? g.zh : "" }));
  if (!paras.length || !qs.length) return null;
  return { id: "ai-" + Date.now(), ai: true, title: r.title.slice(0, 120), lv, t: typeof r.topic === "string" ? r.topic.slice(0, 30) : "AI", paras, gloss, qs };
}
$("genForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (R.busy) return;
  const m = aiMode();
  if (m === "nokey") { location.hash = "#tutor"; return; }
  if (m !== "claude" && m !== "key") return;
  const lv = R.lv || "B1", topic = $("genTopic").value.trim().slice(0, 120);
  const len = { A2: "150 to 200", B1: "220 to 280", B2: "280 to 350", C1: "330 to 400" }[lv];
  const rules = `Write an original reading passage for an English learner at CEFR level ${lv}${topic ? ", on this topic: " + topic : ", on an interesting everyday, cultural or science topic"}.
Reply with only a JSON object in exactly this shape:
{"title":"a short title","topic":"one or two words","paras":["paragraph one","paragraph two"],"gloss":[{"w":"a word or phrase copied exactly from the text","d":"a simple English definition","zh":"Traditional Chinese translation"}],"qs":[{"q":"the question","o":["the correct answer","a wrong answer","a wrong answer","a wrong answer"],"why":"a short explanation that points to where the answer is in the text"}]}
Rules: 3 to 5 paragraphs and ${len} words in total. Make it natural and interesting, with vocabulary and grammar suited to ${lv}. Include 5 or 6 glossary items for the hardest words. Write 5 multiple-choice questions that mix main idea, detail, vocabulary in context and inference. The correct answer is always the first option, and the wrong options must be plausible. Do not state facts you are unsure of. Plain text only, no Markdown.`;
  R.busy = true; updateGate();
  $("genNote").textContent = `Writing a ${lv} passage… this can take up to a minute.`;
  try {
    const p = cleanPassage(await ask(rules, [{ role: "user", content: "Write the passage now." }], { json: true, effort: "medium" }), lv);
    if (!p) throw { code: "invalid_json" };
    S.aiRead = [p, ...(S.aiRead || [])].slice(0, 6);
    save();
    $("genTopic").value = "";
    R.busy = false;
    selectPassage(p.id);
    $("genNote").textContent = "Your new passage is ready below. It's saved with your progress (the last 6 are kept).";
  } catch (err) {
    $("genNote").textContent = aiError(err);
  } finally { R.busy = false; updateGate(); }
});

/* ================= AUDIO STORIES ================= */
const ST = { lv: "", id: "", shown: "", state: "idle", mode: "", slow: false, tok: 0, line: -1, showT: false };
const curStory = () => D.stories.find(x => x.id === ST.id);
const fitsSt = x => !ST.lv || x.lv === ST.lv;
const PLAY = '<svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const PAUSE = '<svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>';
const speakerKeys = st => Object.keys(st.sp);
function renderStoryList() {
  $("slist").innerHTML = D.stories.filter(fitsSt).map(x => {
    const r = S.stories?.[x.id];
    return `<button class="pcard${x.id === ST.id ? " on" : ""}" data-st="${esc(x.id)}"><b>${esc(x.title)}</b>
      <span>${esc(x.lv)} · ${esc(x.kind)}</span><span>${r ? `Best score ${esc(r.best)}/${esc(r.of)}` : `${speakerKeys(x).length > 1 ? speakerKeys(x).length + " speakers" : "1 speaker"}`}</span></button>`;
  }).join("");
  $("storyLv").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", c.dataset.l === ST.lv));
}
function paintPlayer() {
  const x = curStory(); if (!x || !$("stPlay")) return;
  const n = x.lines.length;
  $("stPlay").innerHTML = ST.state === "playing" ? PAUSE : PLAY;
  $("stPlay").setAttribute("aria-label", ST.state === "playing" ? "Pause" : ST.state === "paused" ? "Resume" : "Play");
  $("stStatus").textContent = ST.state === "playing" ? "Playing…" : ST.state === "paused" ? "Paused" : ST.done ? "Finished. Answer the questions, or listen again." : "Ready to play";
  $("stLine").textContent = ST.line >= 0 && ST.state !== "idle" ? `Line ${ST.line + 1} of ${n}` : `${n} lines`;
  $("stTrans").classList.toggle("hide", !ST.showT);
  $("stShowT").checked = ST.showT;
  $("stSpeed").querySelectorAll(".chip").forEach(c => c.classList.toggle("on", (c.dataset.slow === "1") === ST.slow));
}
function storyEnded(tok, complete) {
  if (tok !== ST.tok) return;
  ST.state = "idle"; ST.line = -1;
  if (complete) ST.done = true;
  markPara(null); paintPlayer();
}
// Play the story from line `from`; with `only`, play just that line.
function storyPlay(from = 0, only = false) {
  const x = curStory(); if (!x) return;
  stopSpeech();
  const tok = ++ST.tok, keys = speakerKeys(x);
  const rate = ST.slow ? 0.72 : Number(S.rate) || 0.9;
  const lines = x.lines.slice(from, only ? from + 1 : undefined).map(([k, text], j) => ({ k, text, i: from + j }));
  ST.state = "playing"; ST.line = from; paintPlayer();
  if (cap.tts) {
    ST.mode = "tts";
    cap.tts.speak(lines.map(l => ({ text: l.text, voice: x.sp[l.k].v, id: "sl-" + l.i, language: "en", rate })))
      .then(() => storyEnded(tok, !only && from === 0))
      .catch(e => {
        if (e?.code === "not_granted" && tok === ST.tok) { cap.tts = null; storyPlay(from, only); }
        else storyEnded(tok, false);
      });
    return;
  }
  const ss = window.speechSynthesis;
  if (!ss) { ST.state = "idle"; paintPlayer(); toast("Audio isn't available in this browser."); return; }
  ST.mode = "web";
  const en = ss.getVoices().filter(v => /^en[-_]/i.test(v.lang));
  lines.forEach((l, j) => {
    const u = new SpeechSynthesisUtterance(l.text), si = keys.indexOf(l.k);
    u.lang = "en-US"; u.rate = rate;
    u.voice = en.length > 1 ? en[(en.indexOf(voice) + si * 2 + en.length) % en.length] : voice;   // a different voice per speaker where possible
    u.pitch = [1, 1.25, 0.85, 1.1][si % 4];
    u.onstart = () => { if (tok === ST.tok) markPara("sl-" + l.i); };
    if (j === lines.length - 1) u.onend = () => storyEnded(tok, !only && from === 0);
    ss.speak(u);
  });
}
function storyToggle() {
  if (ST.state === "idle") { storyPlay(0); return; }
  try {
    if (ST.state === "playing") { if (ST.mode === "tts") cap.tts.pause(); else speechSynthesis.pause(); ST.state = "paused"; }
    else { if (ST.mode === "tts") cap.tts.resume(); else speechSynthesis.resume(); ST.state = "playing"; }
  } catch (e) { stopSpeech(); }
  paintPlayer();
}
const storyQA = makeQA($("stQs"), (right, n, out) => {
  const x = curStory(); if (!x) return;
  S.stories = S.stories || {};
  S.stories[x.id] = { best: Math.max(right, S.stories[x.id]?.best || 0), of: n };
  award(Math.max(1, right * 2), "listen");
  ST.showT = true; paintPlayer();
  const list = D.stories.filter(fitsSt), next = list[(list.findIndex(y => y.id === x.id) + 1) % list.length];
  out.innerHTML = resultHtml(right, n, ["Perfect! Great listening.", "Good listening. The transcript is now open; replay any line.", "Listen again with the transcript, then try once more."], next && next.id !== x.id ? "Next story" : "");
  out.querySelector(".qa-retry").onclick = () => { ST.showT = false; renderStory(true); };
  out.querySelector(".qa-next")?.addEventListener("click", () => { selectStory(next.id); $("player").scrollIntoView({ block: "start" }); });
  renderStoryList();
});
function renderStory(force) {
  if (!curStory() || !fitsSt(curStory())) ST.id = (D.stories.find(x => fitsSt(x) && !S.stories?.[x.id]) || D.stories.find(fitsSt) || D.stories[0]).id;
  renderStoryList();
  const x = curStory();
  if (!force && ST.shown === x.id) { paintPlayer(); return; }
  ST.shown = x.id; ST.done = false; ST.line = -1;
  const keys = speakerKeys(x), many = keys.length > 1;
  $("player").innerHTML = `<p class="muted">${esc(x.lv)} · ${esc(x.kind)} · ${x.lines.length} lines</p>
    <h3 style="font-size:clamp(24px,3vw,30px);margin-top:6px">${esc(x.title)}</h3>
    <div class="speakers">${keys.map(k => `<span>${esc(x.sp[k].name)}${x.sp[k].role ? ", " + esc(x.sp[k].role) : ""}</span>`).join("")}</div>
    <div class="row" style="margin-top:18px;gap:16px;flex-wrap:nowrap">
      <button class="mic" id="stPlay" aria-label="Play">${PLAY}</button>
      <div><p class="big" id="stStatus">Ready to play</p><p class="muted small" id="stLine"></p></div>
    </div>
    <div class="row" style="margin-top:16px">
      <button class="btn soft" id="stRestart">Start again</button>
      <div class="chips" id="stSpeed"><button class="chip" data-slow="0">Normal speed</button><button class="chip" data-slow="1">Slow</button></div>
    </div>
    <label class="toggle" style="margin-top:6px"><input type="checkbox" id="stShowT"> Show transcript</label>
    <div id="stTrans" class="hide">${x.lines.map(([k, t], i) => `<div class="sline" id="sl-${i}">
      <p>${many ? `<span class="who">${esc(x.sp[k].name)}:</span>` : ""}${esc(t)}</p>
      <button class="icon" data-line="${i}" aria-label="Replay line ${i + 1}">${SPK}</button></div>`).join("")}</div>`;
  $("stPlay").onclick = storyToggle;
  $("stRestart").onclick = () => storyPlay(0);
  $("stSpeed").onclick = e => { const b = e.target.closest("[data-slow]"); if (!b) return; ST.slow = b.dataset.slow === "1"; paintPlayer(); if (ST.state !== "idle") storyPlay(Math.max(0, ST.line)); };
  $("stShowT").onchange = e => { ST.showT = e.target.checked; paintPlayer(); };
  $("stTrans").onclick = e => { const b = e.target.closest("[data-line]"); if (b) storyPlay(Number(b.dataset.line), true); };
  paintPlayer();
  storyQA.render(x.qs, "Read these first, then press play. You can listen as many times as you like.");
}
function selectStory(id) { stopSpeech(); ST.id = id; ST.showT = false; renderStory(true); }
$("slist").addEventListener("click", e => { const b = e.target.closest("[data-st]"); if (b) selectStory(b.dataset.st); });
$("storyLv").addEventListener("click", e => {
  const b = e.target.closest("[data-l]"); if (!b) return;
  ST.lv = b.dataset.l;
  if (!fitsSt(curStory() || {})) { stopSpeech(); ST.showT = false; renderStory(true); } else renderStoryList();
});

/* ================= routing ================= */
const VIEWS = ["today", "words", "read", "grammar", "listen", "speak", "tutor"];
let current = "";
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "today";
  if (v !== current) window.scrollTo(0, 0);
  current = v;
  VIEWS.forEach(x => $("v-" + x).classList.toggle("on", x === v));
  $("nav").querySelectorAll("a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + v));
  if (v === "today") renderToday();
  if (v === "words") { if (!Q) buildQueue(); renderWordList(); }
  fitWords();
  if (v === "grammar" && !QZ) newQuiz();
  stopSpeech();
  if (v === "read") renderRead();
  if (v === "listen") renderStory();
}
addEventListener("hashchange", route);

addEventListener("keydown", e => {
  if (e.target.closest("input,textarea,select") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (current === "words" && Q?.cur) {
    if (e.key === " ") { e.preventDefault(); flip(); }
    else if (/^[1-4]$/.test(e.key) && Q.flipped) grade(Number(e.key));
    else if (e.key.toLowerCase() === "p") speak(Q.cur.w);
  } else if (current === "grammar" && QZ && QZ.i < QZ.items.length) {
    const it = QZ.items[QZ.i];
    if (/^[1-4]$/.test(e.key) && Number(e.key) <= it.opts.length) answer(Number(e.key) - 1);
  }
});

function renderAll() {
  renderStats(); renderTopics(); renderQuizStats();
  if (current === "words") { if (!Q) buildQueue(); renderWordList(); }
  route();
}

/* ================= start ================= */
function start(saved) {
  saved = saved || {};
  if (saved.sc && D.scenarios.some(s => s.id === saved.sc)) T.sc = saved.sc;
  if (LEVELS.includes(saved.level)) T.level = saved.level;
  if (Array.isArray(saved.turns) && saved.turns.length) T.turns = saved.turns.filter(t => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string");
  if (!T.turns.length) T.turns = [{ role: "assistant", content: scen().open }];
  if (typeof saved.rid === "string") R.id = saved.rid;
  if (typeof saved.sid === "string") ST.id = saved.sid;
  if (typeof saved.w === "string") $("wInput").value = saved.w;
  if (typeof saved.d === "string") $("dInput").value = saved.d;
  $("wInput").dispatchEvent(new Event("input"));
  $("saveState").textContent = "Saved on this device";
  renderPairs(); renderDictation(); renderSpeak(); renderChat(); refreshMicUI(); updateGate();
  renderAll();
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ rid: R.id, sid: ST.id, sc: T.sc, level: T.level, turns: T.turns, w: $("wInput").value, d: $("dInput").value }));
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});

// Offline support when installed from a normal website (not inside claude.ai).
if (!inClaude && "serviceWorker" in navigator && /^https:|^http:\/\/localhost/.test(location.href)) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
}
