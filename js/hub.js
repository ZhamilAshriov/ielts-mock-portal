import { $, h, fill, requireRole, topbar, dateText, onSnapshot, query, where, col, why, SECTIONS, TITLE } from "./db.js";
const user = await requireRole("student");
const app = $("#app");
const band = (label, v) => h("div.band", h("span", label), h("b", typeof v === "number" ? v.toFixed(1) : "–"));
// The page follows the database, so new exams, "Enter" and results appear without a refresh.
const data = {};
const follow = (name, q) => onSnapshot(q, (s) => { data[name] = s.docs; if (data.exams && data.entries && data.marks) draw(data); }, (e) => fill(app, topbar(user), h("main.page", h("p.bad", why(e)))));
const own = (name, ...more) => query(col(name), where("uid", "==", user.uid), ...more);
follow("exams", query(col("exams"), where("status", "in", ["upcoming", "open"])));
follow("entries", own("entries"));
follow("marks", own("marks", where("released", "==", true)));

function draw({ exams, entries, marks }) {
  const joined = new Map(entries.map((d) => [d.data().examId, d.data()]));
  const next = exams.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.date - b.date);
  const results = marks.map((d) => d.data()).sort((a, b) => b.examDate - a.examDate);
  const waiting = [...joined.keys()].filter((id) => !results.some((r) => r.examId === id) && !next.some((e) => e.id === id)).length;
  fill(app, topbar(user), h("main.page",
    h("h1", "Mock tests"),
    next.length ? next.map((e) => h("section.panel.examrow", h("div", h("h2", e.title), h("p", dateText(e.date))),
      e.status === "open" && !joined.get(e.id)?.banned ? h("a.button.main", { href: `exam.html?e=${e.id}` }, joined.has(e.id) ? "Return to the exam" : "Enter") : h("span.note", e.status === "open" ? "Closed for you" : "Not open yet")))
      : h("p.note", "No mock tests are planned yet."),
    h("h1", "My results"),
    waiting > 0 && h("p.note", "Your latest test is being marked."),
    results.map((r) => h("section.panel", h("h2", r.examTitle), h("p", dateText(r.examDate)),
      h("div.bands", SECTIONS.map((s) => band(TITLE[s], r[s])), band("Speaking", r.speaking), h("div.total", band("Overall", r.overall))),
      h("p", `Correct answers: Listening ${r.correct?.listening ?? "–"}, Reading ${r.correct?.reading ?? "–"}`),
      r.comment && h("p.comment", h("b", "Examiner: "), r.comment))),
    !results.length && !waiting && h("p.note", "Your scores will appear here after your teacher publishes them.")));
}
