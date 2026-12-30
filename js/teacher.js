import {
  $, h, fill, act, toast, why, ref, col, db, now, syncClock, deadline, clockText, dateText, requireRole, topbar, SECTIONS, TITLE,
  getDoc, getDocs, setDoc, updateDoc, onSnapshot, query, where, serverTimestamp, arrayUnion, increment, writeBatch
} from "./db.js";
import { bandOf, check, CRITERIA, writingBand, overall, words } from "./marking.js";
import { rich } from "./questions.js";
import { essay, prepare } from "./essay.js";
import { unlockBeep, softBeep } from "./beep.js";

document.addEventListener("click", unlockBeep);
const user = await requireRole("teacher", "admin");
const app = $("#app");
await syncClock(user.uid);
const links = [["Control", "teacher.html"], user.role === "admin" && ["Admin", "admin.html"]].filter(Boolean);
let variants = {}, exams = [];
const picker = h("select", { "aria-label": "Exam", onchange: () => openExam(picker.value) });
const view = h("div");
fill(app, topbar(user, links), h("main.page.wide", h("div.toolbar", h("h1", "Exam control"), picker), view));

let exam, rooms = {}, entries = [], stops = [], tab = "rooms", code = "", filters = {};

async function openExam(id) {
  stops.forEach((f) => f());
  Object.values(speakers).forEach((s) => s.pause());
  exam = exams.find((e) => e.id === id); rooms = {}; entries = []; code = "";
  filters = {};
  tab = "rooms"; // a marking list left open would belong to the other exam
  draw();
  const bad = (e) => toast(why(e), true);
  stops = [
    onSnapshot(ref("exams", id), (s) => { if (s.exists()) { exam = { id, ...s.data() }; draw(); } }, bad),
    onSnapshot(col(`exams/${id}/rooms`), (s) => { rooms = Object.fromEntries(s.docs.map((d) => [d.id, d.data({ serverTimestamps: "estimate" })]));
      if (mySelect.options.length !== Object.keys(rooms).length + 1 + !mine) drawMine();
      // A section can be ended from another computer: the recording here stops too.
      for (const [r, a] of Object.entries(speakers)) if (!a.paused && (rooms[r]?.section !== "listening" || rooms[r].state !== "running")) a.pause();
      draw(); }, bad),
    onSnapshot(query(col("entries"), where("examId", "==", id)), (s) => {
      for (const c of s.docChanges()) {
        const e = c.doc.data(), before = entries.find((x) => x.id === c.doc.id);
        if (c.type === "modified" && before && e.warnings > before.warnings) {
          toast(`${e.name}, ${rooms[e.room]?.name || ""}: ${e.lastWarning}`, true);
          // Never over a recording that this computer is playing to a cabinet.
          if (!Object.values(speakers).some((a) => !a.paused)) softBeep();
        }
      }
      entries = s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).sort((a, b) => a.name.localeCompare(b.name)); draw(); }, bad)
  ];
  const found = (await getDoc(ref("exams", id, "private", "code"))).data()?.code || "";
  if (exam?.id !== id) return;
  code = found;
  draw();
}
setInterval(() => { if (tab === "rooms") tickTimers(); }, 1000);
setInterval(() => { if (tab === "rooms") draw(); }, 30000); // refreshes who is online

const setStatus = (status) => act(async () => {
  if (status === "finished" && !confirm("Close this exam for every cabinet? Students will not be able to continue.")) return;
  const b = writeBatch(db);
  b.update(ref("exams", exam.id), { status });
  if (status === "finished") {
    Object.values(speakers).forEach((a) => a.pause());
    // Cabinets whose time ran out are closed too, so their questions can no longer be opened.
    for (const [id, r] of Object.entries(rooms)) if (r.state === "running" && over(id)) b.update(roomRef(id), { state: "ended", endedAt: serverTimestamp() });
  }
  await b.commit();
});
// The cards are redrawn whenever a student's device reports. Not between press and release, or the click would be lost.
let pressed = false, waiting = false, letGo;
const release = (ms) => { clearTimeout(letGo); letGo = setTimeout(() => { pressed = false; if (waiting) draw(); }, ms); };
document.addEventListener("pointerdown", () => { pressed = true; release(1500); }); // a list swallows the release, so never wait longer
for (const x of ["pointerup", "pointercancel"]) document.addEventListener(x, () => release(50));
function draw() {
  myBar.hidden = tab === "mark" || !exam;
  if (myBar.hidden) return;
  waiting = pressed;
  if (waiting) return;
  const t = (id, text) => h("button.tab", { "aria-pressed": String(tab === id), onclick: () => { tab = id; id === "rooms" ? draw() : drawMarking(); } }, text);
  fill(view,
    h("div.toolbar", t("rooms", "Cabinets"), t("mark", "Marking"), h("span.grow"),
      exam.status === "open" ? [h("span.code", "Exam password: ", h("b", code)), h("button", { onclick: setStatus("finished") }, "Finish exam")]
        : h("button.main", { onclick: setStatus("open") }, exam.status === "finished" ? "Open again" : "Open for students")),
    h("div.rooms", Object.entries(rooms).map(([id, r]) => roomCard(id, r))));
  tickTimers();
}

/* ---------- cabinets ---------- */
// Each computer remembers its cabinet ("all" for every cabinet). The others stay locked, against pressing the wrong button.
let mine = localStorage.getItem("myCabinet") || "";
const unlocked = new Set();
const locked = (id) => mine !== "all" && mine !== id && !unlocked.has(id);
const myBar = h("div.toolbar.mine", { hidden: true });
view.before(myBar);
const myNote = h("span.note"), mySelect = h("select", { id: "mine", onchange: () => { mine = mySelect.value; localStorage.setItem("myCabinet", mine); unlocked.clear(); drawMine(); draw(); } });
// Kept outside the cards, which are redrawn all the time: an open list would close.
function drawMine() {
  if (!myBar.firstChild) myBar.append(h("label", { for: "mine" }, "My cabinet"), mySelect, myNote);
  fill(mySelect, !mine && h("option", { value: "" }, "Choose"), Object.entries(rooms).map(([id, r]) => h("option", { value: id }, r.name)), h("option", { value: "all" }, "All cabinets"));
  mySelect.value = mine;
  myNote.textContent = mine === "all" ? "You can control every cabinet from this computer." : mine ? "The other cabinets are locked. This computer remembers your choice." : "Choose your cabinet to unlock its buttons.";
}
const speakers = {}; // room id -> the recording playing on this computer
async function playHere(id) {
  const r = rooms[id];
  const a = (speakers[id] ??= new Audio());
  const url = JSON.parse((await getDoc(ref("variants", r.listeningVariant, "private", "content"))).data().json).audio;
  await new Promise((ok, no) => {
    a.onloadedmetadata = ok;
    a.onerror = () => no(new Error("The recording did not load. Check the sound file's address in the variant."));
    a.src = url; a.load();
  });
  a.onended = draw;
  a.currentTime = Math.min(a.duration, Math.max(0, (now() - rooms[id].startedAt.toMillis()) / 1000));
  await a.play();
  draw();
}
const roomRef = (id) => ref("exams", exam.id, "rooms", id);
const begin = (id, section) => act(async () => {
  const r = rooms[id];
  if (!confirm(`Begin ${TITLE[section]} in ${r.name} now?`)) return;
  const used = section === "listening" ? [r.listeningVariant] : exam.variants[section];
  const durationMin = Math.max(...used.map((v) => variants[v]?.durationMin || 0)) || 60;
  await updateDoc(roomRef(id), { section, state: "running", startedAt: serverTimestamp(), durationMin, done: arrayUnion(section) });
  if (section === "listening" && r.audio === "speakers") await playHere(id);
});
const end = (id) => act(async () => {
  if (!confirm(`End ${TITLE[rooms[id].section]} in ${rooms[id].name}? Students cannot go back to it.`)) return;
  await updateDoc(roomRef(id), { state: "ended", endedAt: serverTimestamp() });
  speakers[id]?.pause();
});
const latest = (id) => Math.max(0, ...entries.filter((e) => e.room === id && !e.banned).map((e) => e.extraMin[rooms[id].section] || 0));
const over = (id) => rooms[id].state !== "running" || now() > deadline(rooms[id], latest(id));
/** A few seconds between sections let every device send its last answers. */
const settled = (id) => {
  const r = rooms[id];
  if (!r.startedAt) return true;
  const at = r.state === "ended" ? r.endedAt?.toMillis() ?? now() : deadline(r, latest(id));
  return over(id) && now() - at > 10000;
};

function roomCard(id, r) {
  const people = entries.filter((e) => e.room === id);
  const left = SECTIONS.filter((s) => !(r.done || []).includes(s));
  const busy = !over(id), lock = locked(id);
  const playing = speakers[id] && !speakers[id].paused;
  return h(lock ? "section.panel.room.locked" : "section.panel.room",
    h("div.toolbar", h("h2", r.name), h("span.note", r.audio === "speakers" ? "Speakers" : "Headphones"), h("span.grow"),
      r.section ? h("span.now", TITLE[r.section], " ", h("b", { "data-timer": id })) : h("span.note", "Not started"),
      lock ? h("button.small", { onclick: () => { unlocked.add(id); draw(); } }, "Unlock") : unlocked.has(id) && h("button.small", { onclick: () => { unlocked.delete(id); draw(); } }, "Lock")),
    h("div.toolbar",
      left.map((s) => h("button", { class: "main", "data-begin": id, disabled: lock || exam.status !== "open" || !settled(id), onclick: begin(id, s) }, `Begin ${s}`)),
      !left.length && !busy && h("span.note", "All sections are finished"),
      busy && [h("button", { disabled: lock, onclick: act(() => updateDoc(roomRef(id), { durationMin: increment(5) })) }, "+5 min for all"), h("button", { disabled: lock, onclick: end(id) }, "End section")],
      busy && r.section === "listening" && r.audio === "speakers" && (playing ? h("span.note", "Recording is playing on this computer") : h("button", { disabled: lock, onclick: act(() => playHere(id)) }, "Play recording here"))),
    people.length ? h("div.scroll", h("table", h("tr", ["Student", "Status", "Answered", "Warnings", ""].map((x) => h("th", x))), people.map((e) => personRow(e, r))))
      : h("p.note", "No students have entered yet."));
}
function personRow(e, r) {
  const online = now() - (e.lastSeen?.toMillis() ?? 0) < 100000;
  const change = (data) => act(() => updateDoc(ref("entries", e.id), data));
  return h("tr", { class: e.banned ? "banned" : e.warnings ? "warned" : "" },
    h("td", h("b", e.name), h("div.note", ["reading", "writing"].map((s) => variants[e.variants[s]]?.title).filter(Boolean).join(", "))),
    h("td", e.banned ? "Removed" : online ? h("span.good", "Online") : h("span.bad", "Offline"), e.ready && r.audio === "headphones" && h("div.note", "Sound works")),
    h("td", String(e.answered || 0)),
    h("td", e.warnings ? h("span.bad", `${e.warnings}: ${e.lastWarning}`) : "None"),
    h("td.actions",
      r.section && h("button.small", { disabled: locked(e.room), onclick: change({ [`extraMin.${r.section}`]: increment(5) }) }, "+5 min", e.extraMin[r.section] ? ` (${e.extraMin[r.section]})` : ""),
      h("button.small", { disabled: locked(e.room), onclick: act(async () => { if (e.banned || confirm(`Remove ${e.name} from the exam?`)) await updateDoc(ref("entries", e.id), { banned: !e.banned }); }) }, e.banned ? "Let back in" : "Ban")));
}
function tickTimers() {
  document.querySelectorAll("[data-timer]").forEach((t) => {
    const r = rooms[t.dataset.timer];
    t.textContent = r.state === "ended" ? "ended" : now() > deadline(r) ? "time is up" : clockText(deadline(r) - now());
  });
  document.querySelectorAll("[data-begin]").forEach((b) => (b.disabled = locked(b.dataset.begin) || exam.status !== "open" || !settled(b.dataset.begin)));
}

/* ---------- marking ---------- */
const keys = {}; // variant id -> its answer key, loaded once
const keyOf = (id) => (keys[id] ??= getDoc(ref("variants", id, "private", "key")).then((k) => (k.exists() ? JSON.parse(k.data().json) : {})));
/** True when the student's cabinet has completely finished a section. */
const sectionOver = (e, s) => { const r = rooms[e.room]; return !!r && (r.done || []).includes(s) && (r.section !== s || exam.status === "finished" || over(e.room)); };
const blank = () => ({ fixes: { listening: {}, reading: {} }, tasks: { 1: {}, 2: {} }, comment: "", correct: {}, listening: null, reading: null, writing: null, speaking: null, overall: null, released: false });
const about = (e) => ({ uid: e.uid, studentId: e.studentId, name: e.name, examId: exam.id, examTitle: exam.title, examDate: exam.date, markedBy: user.name, markedAt: serverTimestamp() });
/**
 * Listening and Reading marked from the answer keys. Nothing is saved or shown to the student here.
 * `old`: marks saved earlier, for example Writing marked before Reading was over. Bands already in them are kept.
 */
async function autoMark(e, old) {
  const m = { ...blank(), ...structuredClone(old || {}) };
  if (m.released) return m;
  await Promise.all(["listening", "reading"].filter((s) => typeof m[s] !== "number").map(async (s) => {
    if (!sectionOver(e, s)) { delete m.correct[s]; return; }
    const [a, key] = await Promise.all([getDoc(ref("entries", e.id, "answers", s)), keyOf(e.variants[s])]);
    const rows = check(key, a.data()?.answers || {}, m.fixes[s]);
    m.correct[s] = rows.filter((x) => x.ok).length;
    m[s] = bandOf(s, rows);
  }));
  m.overall = overall(m);
  return m;
}
const loadMarks = async () => Object.fromEntries((await getDocs(query(col("marks"), where("examId", "==", exam.id)))).docs.map((d) => [d.id, d.data()]));

const variantTitle = (e, s) => variants[e.variants?.[s]]?.title || `Unknown ${TITLE[s]} variant`;
/** The filters above the marking list: name, the student's value, and how that value is shown. */
const FILTERS = [
  ["Writing", (e) => e.variants?.writing || "none", (e) => variantTitle(e, "writing")],
  ["Reading", (e) => e.variants?.reading || "none", (e) => variantTitle(e, "reading")],
  ["Cabinet", (e) => String(e.room), (e) => rooms[e.room]?.name || `Cabinet ${e.room}`],
];

async function drawMarking() {
  myBar.hidden = true;
  prepare();
  const examId = exam.id;
  for (const id of Object.keys(keys)) delete keys[id]; // a key may have been replaced on the Admin page
  const back = h("button", { onclick: () => { tab = "rooms"; draw(); } }, "Back to cabinets");
  fill(view, back, h("p.note", "Marking Listening and Reading…"));
  try {
    const saved = await loadMarks();
    const marks = Object.fromEntries(await Promise.all(entries.map(async (e) => [e.id, await autoMark(e, saved[e.id])])));
    if (tab !== "mark" || exam?.id !== examId) return;
    const n = (v) => (typeof v === "number" ? v.toFixed(1) : "–");
    const auto = (m, s) => h("td", typeof m[s] === "number" ? n(m[s]) : m.correct?.[s] === undefined ? "–" : h("span.bad", "No answers"),
      m.correct?.[s] !== undefined && h("div.note", `${m.correct[s]} correct`));
    const complete = (m) => typeof m.listening === "number" && typeof m.reading === "number";
    const ready = entries.filter((e) => !e.banned && !marks[e.id].released && complete(marks[e.id]));
    const publish = act(async () => {
      // Read again first, so marks that another teacher has just saved are never replaced.
      const latest = await loadMarks();
      const list = (await Promise.all(ready.map(async (e) => [e, await autoMark(e, latest[e.id])]))).filter(([, m]) => !m.released && complete(m));
      const part = list.filter(([, m]) => typeof m.overall !== "number").length;
      if (!list.length) return drawMarking();
      if (!confirm(`Show results to ${list.length} student(s)?` + (part ? ` ${part} of them have no Writing or Speaking band yet. They will see a dash there until you add it.` : ""))) return;
      const b = writeBatch(db);
      for (const [e, m] of list) latest[e.id] ? b.update(ref("marks", e.id), { listening: m.listening, reading: m.reading, correct: m.correct, overall: m.overall, released: true }) : b.set(ref("marks", e.id), { ...m, ...about(e), released: true });
      await b.commit();
      toast("Published."); drawMarking();
    });
    const row = (e) => { const m = marks[e.id]; return h("tr", { class: e.banned ? "banned" : "" }, h("td", h("b", e.name), h("div.note", FILTERS.map(([, , title]) => title(e)).join(", "))), auto(m, "listening"), auto(m, "reading"), ["writing", "speaking", "overall"].map((s) => h("td", n(m[s]))),
      h("td", m.released ? "Yes" : "No"), h("td.actions", h("button.small", { onclick: act(() => markOne(e, saved[e.id])) }, saved[e.id] ? "Open" : "Mark"))); };
    const list = h("div"), count = h("span.note", { "aria-live": "polite" });
    const selects = FILTERS.map(([name, value, title]) => {
      const options = {}; // value: [title, number of students]
      for (const e of entries) (options[value(e)] ||= [title(e), 0])[1]++;
      if (!(filters[name] in options)) filters[name] = "";
      const el = h("select", { "aria-label": name, onchange: () => { filters[name] = el.value; paint(); } }, h("option", { value: "" }, "All"),
        Object.entries(options).sort(([, a], [, b]) => a[0].localeCompare(b[0], "en", { numeric: true })).map(([v, [text, k]]) => h("option", { value: v }, `${text} (${k})`)));
      el.value = filters[name];
      return h("label.inline", name, el);
    });
    const reset = h("button.small", { onclick: () => { filters = {}; selects.forEach((l) => (l.querySelector("select").value = "")); paint(); } }, "Show everyone");
    const paint = () => {
      const shown = entries.filter((e) => FILTERS.every(([name, value]) => !filters[name] || value(e) === filters[name]));
      reset.hidden = !FILTERS.some(([name]) => filters[name]);
      count.textContent = `Showing ${shown.length} of ${entries.length} students. Writing marked: ${shown.filter((e) => typeof marks[e.id].writing === "number").length}.`;
      fill(list, shown.length ? h("div.scroll", h("table", h("tr", ["Student", "Listening", "Reading", "Writing", "Speaking", "Overall", "Published", ""].map((x) => h("th", x))), shown.map(row)))
        : h("p.note", entries.length ? "No students match these filters." : "No students have entered this exam."));
    };
    fill(view, h("div.toolbar", back, h("span.grow"), h("button.main", { disabled: !ready.length, onclick: publish }, `Publish ${ready.length} result(s)`)),
      h("p.note", "Listening and Reading bands are calculated automatically when the section is over. Students see nothing until you publish. The Publish button covers the whole exam, also when a filter is on."),
      h("div.toolbar.filters", selects, reset), h("p", count), list);
    paint();
  } catch (e) { fill(view, back, h("p.bad", why(e))); }
}

async function markOne(e, old) {
  const load = async (s) => {
    const [a, c, k] = await Promise.all([getDoc(ref("entries", e.id, "answers", s)), getDoc(ref("variants", e.variants[s], "private", "content")), getDoc(ref("variants", e.variants[s], "private", "key"))]);
    return { answers: a.data()?.answers || {}, content: c.exists() ? JSON.parse(c.data().json) : { parts: [] }, key: k.exists() ? JSON.parse(k.data().json) : {} };
  };
  const [L, R, W] = await Promise.all(SECTIONS.map(load));
  const m = { ...blank(), ...structuredClone(old || {}) };
  const num = (value, label, on, max = 9) => h("input.bandbox", { type: "number", min: "0", max: String(max), step: "0.5", "aria-label": label, value: value ?? "", oninput: (ev) => { on(ev.target.value === "" ? null : +ev.target.value); totals(); } });
  const sum = h("div.bands");
  const auto = (s, data) => {
    if (!sectionOver(e, s) && typeof m[s] !== "number") {
      delete m.correct[s];
      return h("section.panel", h("h2", TITLE[s]), h("p.note", "This section is not finished yet. Its band is calculated when it is over."));
    }
    const box = h("div");
    const paint = () => {
      const rows = check(data.key, data.answers, m.fixes[s]);
      const right = rows.filter((r) => r.ok).length;
      m.correct = { ...m.correct, [s]: right };
      const byTable = bandOf(s, rows);
      const field = num(m[s] ?? byTable, `${TITLE[s]} band`, (v) => (m[s] = v));
      m[s] ??= byTable;
      fill(box, h("div.toolbar", h("b", `${right} of ${rows.length} correct`), h("label.inline", "Band", field), byTable === null && h("span.bad", "No answers were saved. If the student took this section, enter the band yourself.")),
        h("details", h("summary", "Check answers one by one"), h("table", h("tr", ["No.", "Student wrote", "Key", "Correct"].map((x) => h("th", x))),
          rows.map((r) => h("tr", { class: r.ok ? "" : "wrong" }, h("td", String(r.n)), h("td", r.given || "–"), h("td", r.correct),
            h("td", h("input", { type: "checkbox", checked: r.ok, "aria-label": `Question ${r.n} correct`, onchange: (ev) => { m.fixes[s][r.n] = ev.target.checked; m[s] = null; const open = box.querySelector("details").open; paint(); box.querySelector("details").open = open; totals(); } })))))));
    };
    paint();
    return h("section.panel", h("h2", TITLE[s]), box);
  };
  const copy = (text, done) => act(async () => { await navigator.clipboard.writeText(text); toast(done); });
  const written = [1, 2].filter((t) => (W.answers[t] || "").trim());
  const tasks = [1, 2].map((t) => {
    const text = W.answers[t] || "", part = W.content.parts[t - 1];
    return h("section.panel", h("h2", `Writing Task ${t}`), part && h("details", h("summary", "Show the task"), rich(part.text), part.image && h("img.figure", { src: part.image, alt: "" })),
      h("div.toolbar.essayhead", h("span.note", `${words(text)} words`), text.trim() && h("button.small.noprint", { onclick: copy(text, `Task ${t} essay copied.`) }, "Copy essay")), essay(text),
      h("div.criteria", CRITERIA.map(([c, name]) => h("label", name, num(m.tasks[t][c], `Task ${t} ${name}`, (v) => { if (v === null) delete m.tasks[t][c]; else m.tasks[t][c] = v; })))));
  });
  const totals = () => {
    m.writing = writingBand(m.tasks); m.overall = overall(m);
    fill(sum, [...SECTIONS, "speaking", "overall"].map((s) => h("div.band", h("span", TITLE[s] || s[0].toUpperCase() + s.slice(1)), h("b", typeof m[s] === "number" ? m[s].toFixed(1) : "–"))));
  };
  const save = (released) => act(async () => {
    const wrong = view.querySelector(".bandbox:invalid");
    if (wrong) { wrong.focus(); throw new Error(`"${wrong.getAttribute("aria-label")}" must be from 0 to 9, in steps of 0.5.`); }
    await setDoc(ref("marks", e.id), { ...m, ...about(e), released });
    toast(released ? "Published. The student can see the result." : "Saved. The student cannot see it yet.");
    m.released = released; drawMarking();
  });
  fill(view, h("div.toolbar.noprint", h("button", { onclick: drawMarking }, "Back to list"), h("span.grow"), written.length > 1 && h("button", { onclick: copy(written.map((t) => `Writing Task ${t}\n\n${W.answers[t]}`).join("\n\n\n"), "Both essays copied.") }, "Copy both essays"),
      h("button", { onclick: () => print() }, "Print or save PDF"), h("button", { onclick: save(false) }, m.released ? "Save and hide" : "Save"), h("button.main", { onclick: save(true) }, m.released ? "Save changes" : "Save and publish")),
    h("h1", e.name), h("p", `${exam.title}, ${dateText(exam.date)}. `, h("b", variantTitle(e, "writing"))), sum, auto("listening", L), auto("reading", R), tasks,
    h("section.panel", h("h2", "Speaking and comment"), h("label", "Speaking band (taken offline)", num(m.speaking, "Speaking band", (v) => (m.speaking = v))),
      h("label", "Comment for the student", h("textarea", { value: m.comment || "", oninput: (ev) => (m.comment = ev.target.value) }))));
  totals();
}

// Both lists follow the database, so an exam created on the Admin page appears here without a refresh.
const failed = (e) => toast(why(e), true);
onSnapshot(col("variants"), (s) => { variants = Object.fromEntries(s.docs.map((d) => [d.id, d.data()])); if (exam) draw(); }, failed);
onSnapshot(col("exams"), (s) => {
  exams = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.date - a.date);
  fill(picker, exams.map((e) => h("option", { value: e.id }, `${e.title}, ${dateText(e.date)}`)));
  picker.hidden = !exams.length;
  if (exam && exams.some((e) => e.id === exam.id)) { picker.value = exam.id; return; }
  stops.forEach((f) => f());
  stops = []; exam = undefined; tab = "rooms";
  if (!exams.length) return fill(view, h("p.note", "There are no exams yet. The admin creates them on the Admin page."));
  const first = exams.find((e) => e.status === "open") || exams[0];
  picker.value = first.id;
  openExam(first.id);
}, failed);
