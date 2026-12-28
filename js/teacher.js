import {
  $, h, fill, act, toast, why, ref, col, db, now, syncClock, deadline, clockText, dateText, requireRole, topbar, SECTIONS, TITLE,
  getDoc, getDocs, setDoc, updateDoc, onSnapshot, query, where, serverTimestamp, arrayUnion, increment, writeBatch
} from "./db.js";
import { bandOf, check, CRITERIA, writingBand, overall, words } from "./marking.js";
import { rich } from "./questions.js";
import { unlockSiren, startSiren } from "./siren.js";

document.addEventListener("click", unlockSiren);
const user = await requireRole("teacher", "admin");
const app = $("#app");
await syncClock(user.uid);
const links = [["Control", "teacher.html"], user.role === "admin" && ["Admin", "admin.html"]].filter(Boolean);
let variants = {}, exams = [];
const picker = h("select", { "aria-label": "Exam", onchange: () => openExam(picker.value) });
const view = h("div");
fill(app, topbar(user, links), h("main.page.wide", h("div.toolbar", h("h1", "Exam control"), picker), view));

let exam, rooms = {}, entries = [], stops = [], tab = "rooms", code = "";

async function openExam(id) {
  stops.forEach((f) => f());
  Object.values(speakers).forEach((s) => s.pause());
  exam = exams.find((e) => e.id === id); rooms = {}; entries = [];
  const bad = (e) => toast(why(e), true);
  stops = [
    onSnapshot(ref("exams", id), (s) => { if (s.exists()) { exam = { id, ...s.data() }; draw(); } }, bad),
    onSnapshot(col(`exams/${id}/rooms`), (s) => { rooms = Object.fromEntries(s.docs.map((d) => [d.id, d.data({ serverTimestamps: "estimate" })])); draw(); }, bad),
    onSnapshot(query(col("entries"), where("examId", "==", id)), (s) => {
      for (const c of s.docChanges()) {
        const e = c.doc.data(), before = entries.find((x) => x.id === c.doc.id);
        if (c.type === "modified" && before && e.warnings > before.warnings) {
          toast(`${e.name}, ${rooms[e.room]?.name || ""}: ${e.lastWarning}`, true);
          // Never over a recording that this computer is playing to a cabinet.
          if (!Object.values(speakers).some((a) => !a.paused)) startSiren(1, 0.5);
        }
      }
      entries = s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).sort((a, b) => a.name.localeCompare(b.name)); draw(); }, bad)
  ];
  code = (await getDoc(ref("exams", id, "private", "code"))).data()?.code || "";
  draw();
}
setInterval(() => { if (tab === "rooms") tickTimers(); }, 1000);
setInterval(() => { if (tab === "rooms") draw(); }, 30000); // refreshes who is online

const setStatus = (status) => act(async () => {
  if (status === "finished" && !confirm("Close this exam for every cabinet? Students will not be able to continue.")) return;
  await updateDoc(ref("exams", exam.id), { status });
});
function draw() {
  if (tab === "mark" || !exam) return;
  const t = (id, text) => h("button.tab", { "aria-pressed": String(tab === id), onclick: () => { tab = id; id === "rooms" ? draw() : drawMarking(); } }, text);
  fill(view,
    h("div.toolbar", t("rooms", "Cabinets"), t("mark", "Marking"), h("span.grow"),
      exam.status === "open" ? [h("span.code", "Exam password: ", h("b", code)), h("button", { onclick: setStatus("finished") }, "Finish exam")]
        : h("button.main", { onclick: setStatus("open") }, exam.status === "finished" ? "Open again" : "Open for students")),
    h("div.rooms", Object.entries(rooms).map(([id, r]) => roomCard(id, r))));
  tickTimers();
}

/* ---------- cabinets ---------- */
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
  const busy = !over(id);
  const playing = speakers[id] && !speakers[id].paused;
  return h("section.panel.room",
    h("div.toolbar", h("h2", r.name), h("span.note", r.audio === "speakers" ? "Speakers" : "Headphones"), h("span.grow"),
      r.section ? h("span.now", TITLE[r.section], " ", h("b", { "data-timer": id })) : h("span.note", "Not started")),
    h("div.toolbar",
      left.map((s) => h("button", { class: "main", "data-begin": id, disabled: exam.status !== "open" || !settled(id), onclick: begin(id, s) }, `Begin ${s}`)),
      !left.length && !busy && h("span.note", "All sections are finished"),
      busy && [h("button", { onclick: act(() => updateDoc(roomRef(id), { durationMin: increment(5) })) }, "+5 min for all"), h("button", { onclick: end(id) }, "End section")],
      busy && r.section === "listening" && r.audio === "speakers" && (playing ? h("span.note", "Recording is playing on this computer") : h("button", { onclick: act(() => playHere(id)) }, "Play recording here"))),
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
      r.section && h("button.small", { onclick: change({ [`extraMin.${r.section}`]: increment(5) }) }, "+5 min", e.extraMin[r.section] ? ` (${e.extraMin[r.section]})` : ""),
      h("button.small", { onclick: act(async () => { if (e.banned || confirm(`Remove ${e.name} from the exam?`)) await updateDoc(ref("entries", e.id), { banned: !e.banned }); }) }, e.banned ? "Let back in" : "Ban")));
}
function tickTimers() {
  document.querySelectorAll("[data-timer]").forEach((t) => {
    const r = rooms[t.dataset.timer];
    t.textContent = r.state === "ended" ? "ended" : now() > deadline(r) ? "time is up" : clockText(deadline(r) - now());
  });
  document.querySelectorAll("[data-begin]").forEach((b) => (b.disabled = exam.status !== "open" || !settled(b.dataset.begin)));
}

/* ---------- marking ---------- */
async function drawMarking() {
  const back = h("button", { onclick: () => { tab = "rooms"; draw(); } }, "Back to cabinets");
  fill(view, back, h("p.note", "Loading…"));
  try {
    const got = await getDocs(query(col("marks"), where("examId", "==", exam.id)));
    const marks = Object.fromEntries(got.docs.map((d) => [d.id, d.data()]));
    const n = (v) => (typeof v === "number" ? v.toFixed(1) : "–");
    const ready = entries.filter((e) => marks[e.id] && !marks[e.id].released);
    fill(view, h("div.toolbar", back, h("span.grow"),
      h("button.main", { disabled: !ready.length, onclick: act(async () => {
        if (!confirm(`Show results to ${ready.length} student(s)?`)) return;
        const b = writeBatch(db);
        ready.forEach((e) => b.update(ref("marks", e.id), { released: true }));
        await b.commit(); drawMarking();
      }) }, `Publish ${ready.length} marked result(s)`)),
    h("div.scroll", h("table", h("tr", ["Student", "Listening", "Reading", "Writing", "Speaking", "Overall", "Published", ""].map((x) => h("th", x))),
      entries.map((e) => { const m = marks[e.id] || {}; return h("tr", h("td", h("b", e.name)), [...SECTIONS, "speaking", "overall"].map((s) => h("td", n(m[s]))),
        h("td", m.released ? "Yes" : "No"), h("td", h("button.small", { onclick: act(() => markOne(e, marks[e.id])) }, marks[e.id] ? "Open" : "Mark"))); }))));
  } catch (e) { fill(view, back, h("p.bad", why(e))); }
}

async function markOne(e, old) {
  const load = async (s) => {
    const [a, c, k] = await Promise.all([getDoc(ref("entries", e.id, "answers", s)), getDoc(ref("variants", e.variants[s], "private", "content")), getDoc(ref("variants", e.variants[s], "private", "key"))]);
    return { answers: a.data()?.answers || {}, content: c.exists() ? JSON.parse(c.data().json) : { parts: [] }, key: k.exists() ? JSON.parse(k.data().json) : {} };
  };
  const [L, R, W] = await Promise.all(SECTIONS.map(load));
  const m = structuredClone(old || { fixes: { listening: {}, reading: {} }, tasks: { 1: {}, 2: {} }, comment: "", released: false });
  const num = (value, label, on, max = 9) => h("input.bandbox", { type: "number", min: "0", max: String(max), step: "0.5", "aria-label": label, value: value ?? "", oninput: (ev) => { on(ev.target.value === "" ? null : +ev.target.value); totals(); } });
  const sum = h("div.bands");
  const auto = (s, data) => {
    const box = h("div");
    const paint = () => {
      const rows = check(data.key, data.answers, m.fixes[s]);
      const right = rows.filter((r) => r.ok).length;
      m.correct = { ...m.correct, [s]: right };
      const byTable = bandOf(s, right);
      const field = num(m[s] ?? byTable, `${TITLE[s]} band`, (v) => (m[s] = v));
      m[s] ??= byTable;
      fill(box, h("div.toolbar", h("b", `${right} of ${rows.length} correct`), h("label.inline", "Band", field), byTable === null && h("span.bad", "Below your table: enter the band yourself.")),
        h("details", h("summary", "Check answers one by one"), h("table", h("tr", ["No.", "Student wrote", "Key", "Correct"].map((x) => h("th", x))),
          rows.map((r) => h("tr", { class: r.ok ? "" : "wrong" }, h("td", String(r.n)), h("td", r.given || "–"), h("td", r.correct),
            h("td", h("input", { type: "checkbox", checked: r.ok, "aria-label": `Question ${r.n} correct`, onchange: (ev) => { m.fixes[s][r.n] = ev.target.checked; m[s] = null; const open = box.querySelector("details").open; paint(); box.querySelector("details").open = open; totals(); } })))))));
    };
    paint();
    return h("section.panel", h("h2", TITLE[s]), box);
  };
  const tasks = [1, 2].map((t) => {
    const text = W.answers[t] || "", part = W.content.parts[t - 1];
    return h("section.panel", h("h2", `Writing Task ${t}`), part && h("details", h("summary", "Show the task"), rich(part.text), part.image && h("img.figure", { src: part.image, alt: "" })),
      h("p.note", `${words(text)} words`), h("div.essaytext", text || "No answer"),
      h("div.criteria", CRITERIA.map(([c, name]) => h("label", name, num(m.tasks[t][c], `Task ${t} ${name}`, (v) => { if (v === null) delete m.tasks[t][c]; else m.tasks[t][c] = v; })))));
  });
  const totals = () => {
    m.writing = writingBand(m.tasks); m.overall = overall(m);
    fill(sum, [...SECTIONS, "speaking", "overall"].map((s) => h("div.band", h("span", TITLE[s] || s[0].toUpperCase() + s.slice(1)), h("b", typeof m[s] === "number" ? m[s].toFixed(1) : "–"))));
  };
  const save = (released) => act(async () => {
    await setDoc(ref("marks", e.id), { ...m, released, uid: e.uid, studentId: e.studentId, name: e.name, examId: exam.id, examTitle: exam.title, examDate: exam.date, markedBy: user.name, markedAt: serverTimestamp() });
    toast(released ? "Published. The student can see the result." : "Saved. The student cannot see it yet.");
    m.released = released; drawMarking();
  });
  fill(view, h("div.toolbar.noprint", h("button", { onclick: drawMarking }, "Back to list"), h("span.grow"), h("button", { onclick: () => print() }, "Print or save PDF"), h("button", { onclick: save(false) }, "Save"), h("button.main", { onclick: save(true) }, "Save and publish")),
    h("h1", e.name), h("p", `${exam.title}, ${dateText(exam.date)}`), sum, auto("listening", L), auto("reading", R), tasks,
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
