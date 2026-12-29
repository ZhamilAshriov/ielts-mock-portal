import {
  $, h, fill, act, toast, why, ref, col, db, now, syncClock, deadline, clockText, requireRole, SECTIONS, TITLE,
  getDoc, getDocs, setDoc, updateDoc, onSnapshot, query, where, serverTimestamp, writeBatch
} from "./db.js";
import { FIELD, isYandex, protectField, watchText, ownChange, watchLeaving, goFullscreen, needsFullscreen } from "./guard.js";
import { drawGroup, numbersIn, rich } from "./questions.js";
import { words } from "./marking.js";
import { unlockBeep, softBeep } from "./beep.js";

const app = $("#app");
const user = await requireRole("student");
const examId = new URLSearchParams(location.search).get("e");
const entryId = `${examId}_${user.studentId}`;
let exam, entry, room, armed = false, stopGuard;
let live = null; // the section on screen: {section, content, answers, marks, notes, part, dirty}

if (!examId) location.replace("hub.html");
else if (isYandex()) fill(app, card("Please use another browser",
  h("p", "Yandex Browser translates and corrects text, so it cannot be used for the exam."),
  h("p", "Open this site in Chrome, Edge, Firefox or Safari.")));
else start().catch((e) => fill(app, card("The exam did not open", h("p", why(e)), h("button", { onclick: () => location.reload() }, "Try again"))));

function card(title, ...kids) { return h("main.card", h("h1", title), kids); }

async function start() {
  await syncClock(user.uid);
  const snap = await getDoc(ref("exams", examId));
  if (!snap.exists()) throw new Error("This exam no longer exists.");
  exam = snap.data();
  const mine = await getDocs(query(col("entries"), where("uid", "==", user.uid)));
  const here = mine.docs.find((d) => d.id === entryId);
  if (here) return enter();
  if (exam.status !== "open") return fill(app, card(exam.title, h("p", "This exam is not open yet. Your teacher will open it."), h("a", { href: "hub.html" }, "Back")));
  await joinForm(new Set(mine.docs.flatMap((d) => Object.values(d.data().variants))));
}

/* ---------- joining ---------- */
async function joinForm(taken) {
  const [rooms, variants] = await Promise.all([getDocs(col(`exams/${examId}/rooms`)), getDocs(col("variants"))]);
  const title = Object.fromEntries(variants.docs.map((d) => [d.id, d.data().title]));
  const pick = (section) => {
    const open = exam.variants[section];
    const fresh = open.filter((v) => !taken.has(v));
    return h("fieldset", h("legend", `${TITLE[section]} variant`),
      fresh.length ? fresh.map((v) => h("label.choice", h("input", { type: "radio", name: section, value: v, required: true }), h("span", title[v] || v)))
        : h("p.bad", "You have already taken every open variant. Ask your teacher."));
  };
  const form = h("form", { onsubmit: act(async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const r = rooms.docs.find((d) => d.id === f.get("room"));
    const batch = writeBatch(db);
    batch.set(ref("entries", entryId), {
      examId, studentId: user.studentId, uid: user.uid, name: user.name, room: r.id, code: f.get("code").trim(),
      variants: { listening: r.data().listeningVariant, reading: f.get("reading"), writing: f.get("writing") },
      extraMin: { listening: 0, reading: 0, writing: 0 }, banned: false, warnings: 0, answered: 0, ready: false,
      createdAt: serverTimestamp(), lastSeen: serverTimestamp()
    });
    batch.update(ref("users", user.uid), { activeEntry: entryId });
    try { await batch.commit(); } catch (err) {
      if (err.code === "permission-denied") throw new Error("The exam password is not correct, or the exam has closed.");
      throw err;
    }
    armed = true;
    unlockSound();
    goFullscreen();
    enter();
  }) },
    h("label", "Exam password from your teacher", h("input", { ...FIELD, name: "code", required: true })),
    h("fieldset", h("legend", "Your cabinet"), rooms.docs.map((d) => h("label.choice", h("input", { type: "radio", name: "room", value: d.id, required: true }), h("span", d.data().name)))),
    pick("reading"), pick("writing"),
    h("p.note", "You cannot change the variants after you enter."),
    h("button.main", "Enter the exam"));
  fill(app, card(exam.title, form));
}

/* ---------- following the teacher ---------- */
let lastWarn = 0;
function enter() {
  updateDoc(ref("users", user.uid), { activeEntry: entryId }).catch(() => {});
  onSnapshot(ref("entries", entryId), (s) => {
    const first = !entry;
    entry = s.data({ serverTimestamps: "estimate" });
    if (!entry) return location.replace("hub.html");
    if (first) {
      onSnapshot(ref("exams", examId, "rooms", entry.room), (r) => { room = r.data({ serverTimestamps: "estimate" }); update(); }, lost);
      setInterval(heartbeat, 60000);
    }
    if (room) update();
  }, lost);
  onSnapshot(ref("exams", examId), (s) => { exam = s.data(); if (!exam) return location.replace("hub.html"); if (room) update(); }, lost);
  setInterval(tick, 500);
}
const lost = (e) => { console.error(e); toast(why(e), true); };
const heartbeat = () => {
  if (!entry || entry.banned) return;
  updateDoc(ref("entries", entryId), { lastSeen: serverTimestamp(), answered: live ? answeredCount() : 0 }).catch(() => {});
};
function warn(text) {
  if (!entry || entry.banned || Date.now() - lastWarn < 3000) return;
  lastWarn = Date.now();
  updateDoc(ref("entries", entryId), { warnings: (entry.warnings || 0) + 1, lastWarning: text }).catch(() => {});
}

/* ---------- the red screen ---------- */
let alarm = null;
/** Leaving counts only while a section is running. The clock does not stop. */
function left(text) {
  if (!live) return;
  warn(text);
  if (!alarm) softBeep();
  raiseAlarm("You left the exam", `${text}. This has been reported to your teacher.`);
}
function raiseAlarm(title, text) {
  if (alarm) return;
  app.inert = true; // nothing can be typed or clicked behind the red screen
  alarm = h("div.alarm", { role: "alertdialog", "aria-label": title }, h("div",
    h("h1", title), h("p", text), h("p", "Your time is still running."),
    h("button", { onclick: async () => { await goFullscreen(); clearAlarm(); } }, "Return to the exam")));
  document.body.append(alarm);
  alarm.querySelector("button").focus();
}
function clearAlarm() { alarm?.remove(); alarm = null; app.inert = false; }

function update() {
  if (entry.banned) { close(); return fill(app, card("You have been removed from this exam", h("p", "Please speak to your teacher."))); }
  if (exam.status === "finished") { close(); stopGuard?.(); stopGuard = null; return fill(app, card("The exam is over", h("p", "Your answers are saved. Your teacher will publish the results."), h("a.button.main", { href: "hub.html" }, "Go to my page"))); }
  if (!armed) return armScreen();
  const running = room.state === "running" && now() < deadline(room, entry.extraMin[room.section]);
  if (running && live?.section !== room.section) { close(); open(room.section); }
  else if (!running) { if (live) close(); waiting(); }
}

function armScreen() {
  fill(app, card(exam.title, h("p", h("b", entry.name), `, ${room.name}`),
    h("p", "Press the button to continue. The exam opens in full screen."),
    h("button.main", { onclick: () => { armed = true; unlockSound(); goFullscreen(); update(); } }, "Continue")));
}

function waiting() {
  const done = room.done || [];
  const all = SECTIONS.every((s) => done.includes(s));
  stopGuard ??= watchLeaving(left);
  const phones = room.audio === "headphones" && !done.includes("listening");
  fill(app, card(all ? "You have finished all sections" : "Please wait for your teacher",
    h("p", h("b", entry.name), `, ${room.name}`),
    h("ul.steps", SECTIONS.map((s) => h("li", { class: done.includes(s) ? "done" : "" }, TITLE[s], done.includes(s) ? ": finished" : ""))),
    phones && h("div.soundcheck", h("p", "Put on your headphones and check the sound now."),
      h("button", { onclick: () => testSound() }, "Play test sound"),
      h("button.main", { onclick: act(async () => { await updateDoc(ref("entries", entryId), { ready: true }); toast("Thank you. Your teacher can see that your sound works."); }) },
        entry.ready ? "Sound works ✓" : "I can hear it")),
    h("p.note", all ? "Stay in your place until your teacher closes the exam." : "The next section opens by itself when your teacher starts it. Do not close this page.")));
}

/* ---------- sound ---------- */
const player = new Audio();
player.preload = "auto";
/** A short beep made here, so the check needs no file. */
function beep(seconds, volume) {
  const rate = 8000, n = rate * seconds, b = new DataView(new ArrayBuffer(44 + n));
  const str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); b.setUint32(4, 36 + n, true); str(8, "WAVEfmt "); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, rate, true); b.setUint32(28, rate, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); str(36, "data"); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128 + volume * Math.sin((i / rate) * 2 * Math.PI * 440));
  return URL.createObjectURL(new Blob([b], { type: "audio/wav" }));
}
/** Must run inside a click: after it, browsers let the listening start by itself. */
function unlockSound() { unlockBeep(); player.src = beep(0.1, 0); player.play().catch(() => {}); }
function testSound() { player.src = beep(1, 60); player.play().catch(() => toast("The sound did not play. Tell your teacher.", true)); }
let soundFor = null;
// Keyboard media keys and the browser's own media button must not pause, rewind or replay the recording.
for (const key of ["play", "pause", "stop", "seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"]) {
  try { navigator.mediaSession?.setActionHandler(key, () => {}); } catch { /* this browser does not have that key */ }
}
/** Unloads the recording completely. Pausing alone would leave it ready to be played again. */
function dropSound() {
  soundFor = null;
  player.onloadedmetadata = player.onended = player.onerror = player.onpause = null;
  player.pause();
  player.removeAttribute("src");
  player.load();
}
function playListening(url, box) {
  const startedAt = room.startedAt.toMillis();
  soundFor = url;
  const say = (...kids) => fill(box, kids);
  const finish = () => { dropSound(); say(h("span", "The recording has finished. Check your answers.")); };
  const go = async () => {
    if (soundFor !== url) return;
    const at = (now() - startedAt) / 1000;
    if (player.duration && at >= player.duration) return finish();
    if (Math.abs(player.currentTime - at) > 1.5) player.currentTime = Math.max(0, at);
    try {
      await player.play();
      if (soundFor !== url) return;
      say(h("span", "Recording is playing"), h("label.volume", "Volume",
        h("input", { type: "range", min: "0.1", max: "1", step: "0.1", value: String(player.volume), oninput: (e) => (player.volume = +e.target.value) })));
    } catch {
      if (soundFor !== url) return;
      warn("The sound did not start by itself");
      say(h("button.main", { onclick: go }, "Start the sound"));
    }
  };
  player.onloadedmetadata = go;
  player.onended = finish;
  player.onpause = () => { if (!player.ended) setTimeout(go, 300); }; // carries on from the cabinet's current moment
  player.onerror = () => {
    if (soundFor !== url) return;
    warn("The sound file did not load");
    say(h("span.bad", "The sound did not load. Raise your hand."), h("button", { onclick: () => { player.src = url; player.load(); } }, "Try again"));
  };
  say(h("span", "Loading the recording…"));
  player.src = url;
  player.load();
}

/* ---------- a section ---------- */
const storeKey = (s) => `exam:${entryId}:${s}`;
const keepLocal = () => {
  try { localStorage.setItem(storeKey(live.section), JSON.stringify({ answers: live.answers, marks: live.marks, notes: live.notes, savedAt: live.savedAt })); } catch { /* storage is full or off: answers still go to the server */ }
};
const answeredCount = () => Object.values(live.answers).filter((v) => v?.length).length;

async function open(section) {
  const mine = (live = { section, answers: {}, marks: [], notes: "", part: 0, savedAt: 0, dirty: false, loading: true });
  stopGuard ??= watchLeaving(left);
  fill(app, card(`${TITLE[section]} is opening…`));
  try {
    const [content, saved] = await Promise.all([
      getDoc(ref("variants", entry.variants[section], "private", "content")),
      getDoc(ref("entries", entryId, "answers", section))
    ]);
    if (live !== mine) return;
    live.content = JSON.parse(content.data().json);
    const server = saved.exists() ? saved.data() : null;
    const local = JSON.parse(localStorage.getItem(storeKey(section)) || "null");
    if (server) Object.assign(live, { answers: server.answers, savedAt: server.savedAt });
    if (local) {
      live.marks = local.marks; live.notes = local.notes;
      if (local.savedAt > live.savedAt) Object.assign(live, { answers: local.answers, savedAt: local.savedAt, dirty: true });
    }
    live.loading = false;
    drawSection();
    save(); heartbeat();
    if (needsFullscreen()) raiseAlarm("Open the exam in full screen", "The section has started.");
  } catch (e) {
    if (live !== mine) return;
    console.error(e);
    fill(app, card("The section did not open", h("p", why(e)), h("button.main", { onclick: () => open(section) }, "Try again")));
  }
}

function set(n, value) {
  live.answers[n] = value;
  live.savedAt = Date.now();
  live.dirty = true;
  keepLocal();
  drawNav();
}
/** Sends answers when something changed. They are also kept on this device after every key press. */
async function save() {
  if (!live?.dirty || live.loading) return;
  const l = live;
  l.dirty = false;
  status("Saving…");
  try {
    await setDoc(ref("entries", entryId, "answers", l.section), { answers: l.answers, savedAt: l.savedAt, updatedAt: serverTimestamp() });
    if (live === l) status("Saved");
  } catch (e) { l.dirty = true; console.error(e); if (live === l) status("Not saved yet"); }
}
const status = (t) => { const s = $("#saved"); if (s) s.textContent = navigator.onLine ? t : "No internet. Answers are kept on this device."; };
setInterval(save, 30000);
document.addEventListener("visibilitychange", () => document.hidden && save());
addEventListener("offline", () => status(""));
addEventListener("online", () => { status("Connected"); save(); });

function close() {
  if (!live) return;
  save();
  live = null;
  $("#pop")?.remove();
  document.querySelector(".cover")?.remove();
  covered = false;
  clearAlarm();
  dropSound();
}

function tick() {
  if (!live || live.loading || !room) return;
  const left = deadline(room, entry.extraMin[live.section]) - now();
  const t = $("#timer");
  if (t) { t.textContent = clockText(left); t.classList.toggle("low", left < 5 * 60000); }
  if (left <= 0) update();
}

function drawSection() {
  const { section, content } = live;
  const sound = h("div.sound", { id: "sound" });
  fill(app,
    h("header.exambar", h("img", { src: "img/logo.png", alt: "" }), h("div", h("b", TITLE[section]), h("span", entry.name)),
      section === "listening" && sound, h("span", { id: "timer", role: "timer" }), h("span", { id: "saved", role: "status" }),
      h("button", { onclick: toggleNotes }, "Notes")),
    h("main", { id: "stage", translate: "no" }), h("aside", { id: "notes", hidden: true }), h("footer", { id: "nav" }));
  const area = h("textarea", { ...FIELD, "aria-label": "Your notes", value: live.notes });
  protectField(area, (v) => { live.notes = v; keepLocal(); }, warn);
  $("#notes").append(h("b", "Notes"), h("p.note", "Only you can see these."), area);
  if (section === "listening") {
    if (room.audio === "headphones") playListening(content.audio, sound);
    else fill(sound, h("span", "Listen to the speakers"));
  }
  drawPart();
  tick();
}
const toggleNotes = () => { $("#notes").hidden = !$("#notes").hidden; };

function drawPart() {
  const { section, content, answers } = live;
  const stage = $("#stage"), part = content.parts[live.part];
  const ctx = { answers, set, warn };
  let left = null, right;
  if (section === "writing") {
    const count = h("span.count"), show = (v) => (count.textContent = `${words(v)} words`);
    const area = h("textarea.essay", { ...FIELD, "aria-label": `Task ${live.part + 1} answer`, value: answers[live.part + 1] || "" });
    protectField(area, (v) => { set(live.part + 1, v); show(v); }, warn);
    show(area.value);
    left = h("article.passage", h("h2", part.title || `Writing Task ${live.part + 1}`), rich(part.text), part.image && h("img.figure", { src: part.image, alt: "Picture for this task" }));
    right = h("div.answers.writing", area, count);
  } else {
    if (part.passage) left = h("article.passage", h("h2", part.title), rich(part.passage));
    right = h("div.answers", !part.passage && part.title && h("h2", part.title), part.groups.map((g) => drawGroup(g, ctx)));
  }
  stage.className = left ? "split" : "single";
  fill(stage, left, right);
  if (left) highlighter(left, live.part);
  drawNav();
  // Word counts sit inside the watched area, so only the question text itself is watched.
  watchText(left || right, translated);
}

let covered = false;
function translated() {
  if (covered || !live) return;
  covered = true;
  warn("The page was translated");
  const cover = h("div.cover", h("div.card", h("h1", "Turn off translation"),
    h("p", "Your browser or an extension changed the text of the exam. Turn it off, then continue. Your teacher has been told."),
    h("button.main", { onclick: () => {
      document.documentElement.classList.remove("translated-ltr", "translated-rtl");
      covered = false; cover.remove(); drawPart();
    } }, "I turned it off")));
  document.body.append(cover);
}

function drawNav() {
  const nav = $("#nav");
  if (!nav || !live.content) return;
  const go = (i, n) => {
    if (live.part !== i) { live.part = i; drawPart(); }
    if (n) document.getElementById(`q${n}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  fill(nav, live.content.parts.map((p, i) => {
    const here = i === live.part;
    if (live.section === "writing") return h("button", { "aria-current": here ? "true" : null, onclick: () => go(i) }, `Task ${i + 1}`);
    const nums = numbersIn(p);
    const multi = Object.fromEntries((p.groups || []).filter((g) => g.type === "multi").flatMap((g) => g.numbers.map((n, k) => [n, [g.numbers[0], k]])));
    const has = (n) => (multi[n] ? (live.answers[multi[n][0]] || []).length > multi[n][1] : !!live.answers[n]?.trim?.());
    return h("div.partnav", { class: here ? "partnav here" : "partnav" },
      h("button", { "aria-current": here ? "true" : null, onclick: () => go(i) }, `Part ${i + 1}`),
      here ? nums.map((n) => h("button.n", { class: has(n) ? "n has" : "n", "aria-label": `Question ${n}${has(n) ? ", answered" : ""}`, onclick: () => go(i, multi[n]?.[0] ?? n) }, String(n)))
        : h("span.note", `${nums.filter(has).length} of ${nums.length}`));
  }));
}

/* ---------- highlighting: select text in the passage, then choose Highlight ---------- */
function highlighter(box, part) {
  const paint = () => ownChange(() => {
    box.querySelectorAll("mark").forEach((m) => m.replaceWith(...m.childNodes));
    box.normalize();
    for (const [p, a, b] of live.marks) {
      if (p !== part) continue;
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), hit = [];
      for (let pos = 0, n; (n = walk.nextNode()); pos += n.length) {
        const from = Math.max(a - pos, 0), to = Math.min(b - pos, n.length);
        if (from < to) hit.push([n, from, to]);
      }
      for (const [n, from, to] of hit) {
        const r = document.createRange();
        r.setStart(n, from); r.setEnd(n, to);
        r.surroundContents(h("mark"));
      }
    }
  });
  paint();
  const offsetOf = (node, off) => { const r = document.createRange(); r.setStart(box, 0); r.setEnd(node, off); return r.toString().length; };
  box.addEventListener("pointerup", () => setTimeout(() => {
    $("#pop")?.remove();
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !box.contains(sel.anchorNode) || !box.contains(sel.focusNode)) return;
    const r = sel.getRangeAt(0), a = offsetOf(r.startContainer, r.startOffset), b = offsetOf(r.endContainer, r.endOffset);
    const at = r.getBoundingClientRect();
    const touches = live.marks.some(([p, x, y]) => p === part && x < b && y > a);
    const done = () => { sel.removeAllRanges(); $("#pop")?.remove(); keepLocal(); paint(); };
    const rest = () => live.marks.filter(([p, x, y]) => p !== part || x >= b || y <= a);
    const pop = h("div", { id: "pop" },
      h("button", { onclick: () => {
        const over = live.marks.filter(([p, x, y]) => p === part && x < b && y > a);
        live.marks = [...rest(), [part, Math.min(a, ...over.map((m) => m[1])), Math.max(b, ...over.map((m) => m[2]))]];
        done();
      } }, "Highlight"),
      touches && h("button", { onclick: () => { live.marks = rest(); done(); } }, "Remove"));
    pop.style.left = `${Math.max(8, Math.min(at.left, innerWidth - 220))}px`;
    pop.style.top = `${Math.max(8, at.top - 48)}px`;
    document.body.append(pop);
  }, 10));
}
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#pop")) $("#pop")?.remove(); });
