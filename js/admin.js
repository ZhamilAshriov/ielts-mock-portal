import {
  $, h, fill, act, toast, ref, col, db, requireRole, topbar, dateText, cleanName, nameKey, randomText, createAccount, SECTIONS, TITLE,
  getDoc, getDocs, updateDoc, writeBatch, doc, query, where
} from "./db.js";
import { cabinets } from "./config.js";
import { problems } from "./questions.js";

const user = await requireRole("admin");
const app = $("#app");
const links = [["Control", "teacher.html"], ["Admin", "admin.html"]];
const TABS = { Students: students, Exams: exams, Variants: variantsTab, Teachers: teachers };
const view = h("div");
const tabs = h("div.toolbar", Object.keys(TABS).map((t) => h("button.tab", { onclick: () => show(t) }, t)));
fill(app, topbar(user, links), h("main.page.wide", h("h1", "Admin"), tabs, view));
const show = act2(async (name) => {
  [...tabs.children].forEach((b) => b.setAttribute("aria-pressed", String(b.textContent === name)));
  await TABS[name]();
});
function act2(fn) { return (x) => act(() => fn(x))(); }
const all = async (name) => (await getDocs(col(name))).docs.map((d) => ({ id: d.id, ...d.data() }));

/* ---------- accounts ---------- */
async function freeName(name) {
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${name} ${i}`, key = await nameKey(n);
    if (!(await getDoc(ref("logins", key))).exists()) return [n, key];
  }
}
async function addPerson(wanted, role) {
  const [name, key] = await freeName(cleanName(wanted));
  const password = randomText(8);
  const { uid, email } = await createAccount(password);
  const b = writeBatch(db), student = role === "student" ? doc(col("students")).id : null;
  b.set(ref("users", uid), { role, name, loginKey: key, active: true, ...(student ? { studentId: student } : {}) });
  b.set(ref("logins", key), { email });
  if (student) b.set(ref("students", student), { name, uid, loginKey: key, createdAt: Date.now() });
  await b.commit();
  return { name, password };
}
/** A browser cannot change someone's password, so the person gets a new hidden account under the same name. */
async function newPassword(oldUid, person) {
  const password = randomText(8);
  const { uid, email } = await createAccount(password);
  const old = (await getDoc(ref("users", oldUid))).data();
  const b = writeBatch(db);
  b.set(ref("users", uid), old);
  b.update(ref("users", oldUid), { active: false });
  b.set(ref("logins", person.loginKey), { email });
  if (old.studentId) {
    b.update(ref("students", old.studentId), { uid });
    for (const name of ["entries", "marks"]) (await getDocs(query(col(name), where("studentId", "==", old.studentId)))).forEach((d) => b.update(d.ref, { uid }));
  }
  await b.commit();
  return { name: person.name, password };
}
function slips(list) {
  return h("section.panel.slips", h("div.toolbar.noprint", h("h2", "New passwords"), h("span.grow"),
    h("button", { onclick: act(async () => { await navigator.clipboard.writeText(list.map((p) => `${p.name}\t${p.password}`).join("\n")); toast("Copied."); }) }, "Copy"),
    h("button", { onclick: () => print() }, "Print")),
    h("p.warning.noprint", "Copy or print these now. For safety they are not stored and cannot be shown again."),
    h("div.sliplist", list.map((p) => h("div.slip", h("b", p.name), h("span", "Password: ", h("code", p.password))))));
}
async function addMany(text, role, out) {
  const names = text.split("\n").map(cleanName).filter(Boolean), made = [];
  for (const n of names) {
    fill(out, h("p", `Adding ${made.length + 1} of ${names.length}…`));
    try { made.push(await addPerson(n, role)); } catch (e) {
      toast(e.code === "auth/too-many-requests" ? `Added ${made.length}. Firebase limits new accounts per hour: add the rest later, from ${n}.` : `Stopped at ${n}: ${e.message}`, true);
      break;
    }
  }
  return made;
}

async function students(made) {
  const [list, users] = await Promise.all([all("students"), all("users")]);
  const byUid = Object.fromEntries(users.map((u) => [u.id, u]));
  const area = h("textarea", { rows: "5", placeholder: "One full name per line", "aria-label": "Full names" }), out = h("div");
  fill(view, made?.length && slips(made),
    h("section.panel", h("h2", "Add students"), h("p.note", "Paste a list with one full name per line. Each student gets a permanent personal password."), area,
      h("button.main", { onclick: act(async () => { const m = await addMany(area.value, "student", out); if (m.length) await students(m); }) }, "Add students"), out),
    h("section.panel", h("h2", `Students (${list.length})`), h("div.scroll", h("table",
      list.sort((a, b) => a.name.localeCompare(b.name)).map((s) => { const active = byUid[s.uid]?.active; return h("tr", { class: active ? "" : "banned" }, h("td", h("b", s.name)), h("td", active ? "" : "Blocked"), h("td.actions",
        h("button.small", { onclick: act(async () => { if (confirm(`Give ${s.name} a new password? The old one stops working.`)) await students([await newPassword(s.uid, s)]); }) }, "New password"),
        h("button.small", { onclick: act(async () => { await updateDoc(ref("users", s.uid), { active: !active }); await students(); }) }, active ? "Block" : "Unblock"))); })))));
}
async function teachers(made) {
  const list = (await all("users")).filter((u) => u.role !== "student" && u.active);
  const area = h("textarea", { rows: "3", placeholder: "One full name per line", "aria-label": "Full names" }), out = h("div");
  fill(view, made?.length && slips(made),
    h("section.panel", h("h2", "Add teachers"), h("p.note", "Teachers can run exams, give extra time, ban students and mark. They cannot add students or delete results."), area,
      h("button.main", { onclick: act(async () => { const m = await addMany(area.value, "teacher", out); if (m.length) await teachers(m); }) }, "Add teachers"), out),
    h("section.panel", h("h2", "Teachers"), h("table", list.map((t) => h("tr", h("td", h("b", t.name)), h("td", t.role === "admin" ? "Admin" : "Teacher"), h("td.actions", t.role === "teacher" && [
      h("button.small", { onclick: act(async () => { if (confirm(`Give ${t.name} a new password?`)) await teachers([await newPassword(t.id, t)]); }) }, "New password"),
      h("button.small", { onclick: act(async () => { if (!confirm(`Remove ${t.name}?`)) return; const b = writeBatch(db); b.update(ref("users", t.id), { active: false }); b.delete(ref("logins", t.loginKey)); await b.commit(); await teachers(); }) }, "Remove")]))))));
}

/* ---------- exams ---------- */
const YEAR = 365 * 86400000;
async function removeExam(id) {
  const found = await getDocs(query(col("entries"), where("examId", "==", id)));
  const gone = [];
  for (const e of found.docs) gone.push(...SECTIONS.map((s) => ref("entries", e.id, "answers", s)), ref("marks", e.id), e.ref);
  gone.push(...(await getDocs(col(`exams/${id}/rooms`))).docs.map((d) => d.ref), ref("exams", id, "private", "code"), ref("exams", id));
  for (let i = 0; i < gone.length; i += 400) { const b = writeBatch(db); gone.slice(i, i + 400).forEach((r) => b.delete(r)); await b.commit(); }
}
async function exams() {
  const [list, vars] = await Promise.all([all("exams"), all("variants")]);
  const of = (s) => vars.filter((v) => v.section === s).sort((a, b) => a.title.localeCompare(b.title));
  const old = list.filter((e) => e.date < Date.now() - YEAR);
  const names = { upcoming: "Planned", open: "Open", finished: "Finished" };
  const missing = SECTIONS.filter((s) => !of(s).length);
  // Variants whose title starts with "Practice" are kept apart, so a practice exam never shows the real test.
  const isPractice = (v) => /^practice/i.test(v.title);
  const canPractise = SECTIONS.every((s) => of(s).some(isPractice));
  const preselect = (practice) => {
    for (const box of form.querySelectorAll("[name=reading], [name=writing]")) box.checked = isPractice(vars.find((v) => v.id === box.value)) === practice;
    for (const list of form.querySelectorAll("[name^=listen]")) list.value = (of("listening").find((v) => isPractice(v) === practice) || of("listening")[0]).id;
  };
  const form = h("form", { onsubmit: act(async (ev) => {
    ev.preventDefault();
    const f = new FormData(form), id = doc(col("exams")).id, b = writeBatch(db);
    const chosen = { reading: f.getAll("reading"), writing: f.getAll("writing") };
    if (!chosen.reading.length || !chosen.writing.length) throw new Error("Choose at least one Reading and one Writing variant.");
    const used = [...chosen.reading, ...chosen.writing, ...cabinets.map((c) => f.get(`listen${c.id}`))].map((v) => isPractice(vars.find((x) => x.id === v)));
    if (used.includes(true) && used.includes(false)) throw new Error("This exam mixes practice variants with real ones. Choose only one kind, and check Listening in every cabinet.");
    b.set(ref("exams", id), { title: f.get("title").trim(), date: new Date(f.get("date")).getTime(), status: "upcoming", variants: chosen });
    b.set(ref("exams", id, "private", "code"), { code: randomText(6, "23456789") });
    for (const c of cabinets) b.set(ref("exams", id, "rooms", c.id), { name: c.name, audio: f.get(`audio${c.id}`), listeningVariant: f.get(`listen${c.id}`), section: null, state: "waiting", startedAt: null, durationMin: 0, done: [] });
    await b.commit(); toast("Exam created. Students can see it on their page."); await exams();
  }) },
    h("label", "Title", h("input", { name: "title", required: true, placeholder: "January mock test" })), h("label", "Date and time", h("input", { name: "date", type: "datetime-local", required: true })),
    canPractise && h("label.choice", h("input", { type: "checkbox", name: "practice", onchange: (e) => preselect(e.target.checked) }), h("span", h("b", "Practice exam"), " (uses only the practice variants, not the real test)")),
    ["reading", "writing"].map((s) => h("fieldset", h("legend", `${TITLE[s]} variants students may choose`), of(s).map((v) => h("label.choice", h("input", { type: "checkbox", name: s, value: v.id, checked: true }), h("span", v.title))))),
    h("fieldset", h("legend", "Cabinets"), cabinets.map((c) => h("div.cabinet", h("b", c.name),
      h("select", { name: `audio${c.id}`, "aria-label": `${c.name} sound` }, ["headphones", "speakers"].map((a) => h("option", { value: a, selected: a === c.audio }, a === "headphones" ? "Headphones" : "Speakers"))),
      h("select", { name: `listen${c.id}`, "aria-label": `${c.name} listening variant` }, of("listening").map((v) => h("option", { value: v.id }, v.title)))))),
    h("button.main", "Create exam"));
  if (!missing.length) preselect(false);
  fill(view,
    old.length && h("section.panel", h("p", `${old.length} exam(s) are older than 12 months.`), h("button", { onclick: act(async () => { if (!confirm(`Delete ${old.length} old exam(s) with all answers and results? This cannot be undone.`)) return; for (const e of old) await removeExam(e.id); await exams(); }) }, "Delete them")),
    h("section.panel", h("h2", "New exam"), missing.length ? h("p.warning", `First add a variant for: ${missing.map((s) => TITLE[s]).join(", ")}.`) : form),
    h("section.panel", h("h2", "Exams"), h("table", list.sort((a, b) => b.date - a.date).map((e) => h("tr", h("td", h("b", e.title)), h("td", dateText(e.date)), h("td", names[e.status]), h("td.actions",
      h("button.small", { onclick: act(async () => { if (!confirm(`Delete "${e.title}" with all its answers and results? This cannot be undone.`)) return; await removeExam(e.id); await exams(); }) }, "Delete")))))));
}

/* ---------- variants ---------- */
async function variantsTab() {
  const list = await all("variants"), out = h("div");
  const file = h("input", { type: "file", accept: ".json,application/json", multiple: true, "aria-label": "Variant files" });
  fill(view, h("section.panel", h("h2", "Add variants"), h("p.note", "Choose one or more .json files. The answer key inside is stored separately, where students cannot read it."), file,
    h("button.main", { onclick: act(async () => {
      const notes = [];
      for (const f of file.files) {
        let v; try { v = JSON.parse(await f.text()); } catch { notes.push(h("p.bad", `${f.name}: this is not a valid JSON file.`)); continue; }
        const bad = problems(v);
        if (bad.length) { notes.push(h("div.bad", h("b", f.name), bad.map((x) => h("p", x)))); continue; }
        const { key, title, section, durationMin, ...rest } = v, content = JSON.stringify(rest);
        if (new Blob([content]).size > 1000000) { notes.push(h("p.bad", `${f.name}: too large. Put its pictures in the img folder and use their addresses.`)); continue; }
        const same = list.find((x) => x.title === title && x.section === section);
        if (same && !confirm(`Replace "${title}"?`)) continue;
        const id = same?.id || doc(col("variants")).id, b = writeBatch(db);
        b.set(ref("variants", id), { title, section, durationMin });
        b.set(ref("variants", id, "private", "content"), { json: content });
        b.set(ref("variants", id, "private", "key"), { json: JSON.stringify(key || {}) });
        await b.commit(); notes.push(h("p.good", `${title}: added.`));
      }
      await variantsTab(); view.querySelector(".panel").append(...notes);
    }) }, "Upload"), out),
    SECTIONS.map((s) => h("section.panel", h("h2", TITLE[s]), h("table", list.filter((v) => v.section === s).map((v) => h("tr", h("td", h("b", v.title)), h("td", `${v.durationMin} min`), h("td.actions",
      h("button.small", { onclick: act(async () => { if (!confirm(`Delete "${v.title}"? Old exams that used it can no longer be marked.`)) return; const b = writeBatch(db); ["content", "key"].forEach((d) => b.delete(ref("variants", v.id, "private", d))); b.delete(ref("variants", v.id)); await b.commit(); await variantsTab(); }) }, "Delete"))))))));
}

show("Students");
