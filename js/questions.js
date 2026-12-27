// Draws a variant's texts and questions. The format is described in README.md.
import { h } from "./db.js";
import { FIELD, protectField } from "./guard.js";

const bold = (text) => String(text).split(/\*\*(.+?)\*\*/).map((t, i) => (i % 2 ? h("strong", t) : t));

/** Turns text into paragraphs: "# " heading, "- " bullet, [[14]] a gap for question 14. */
export function rich(text, gap = () => null) {
  const inline = (line) => line.split(/\[\[(\d+)\]\]/).map((t, i) => (i % 2 ? gap(+t) : bold(t)));
  return String(text).split("\n").filter((l) => l.trim()).map((l) =>
    l.startsWith("# ") ? h("h3", inline(l.slice(2)))
      : l.startsWith("- ") ? h("p.bullet", inline(l.slice(2)))
      : h("p", inline(l)));
}

export function numbersIn(part) {
  const out = [];
  for (const g of part.groups || []) {
    const text = [g.text, ...(g.table || []).flat()].filter(Boolean).join("\n");
    for (const m of text.matchAll(/\[\[(\d+)\]\]/g)) out.push(+m[1]);
    if (g.type === "multi") out.push(...g.numbers);
    else for (const q of g.questions || []) out.push(q.n);
  }
  return out.sort((a, b) => a - b);
}

/** `ctx`: {answers, set(n, value), warn(text)} */
export function drawGroup(g, ctx) {
  const { answers, set, warn } = ctx;
  const gap = (n) => {
    const el = h("input.gap", { ...FIELD, type: "text", id: `q${n}`, "aria-label": `Question ${n}`, maxlength: "60", value: answers[n] || "" });
    protectField(el, (v) => set(n, v), warn);
    return h("span.gapbox", h("b", String(n)), el);
  };
  const radios = (n, options) => options.map(([value, label]) => h("label.choice",
    h("input", { type: "radio", name: `q${n}`, value, checked: answers[n] === value, onchange: () => set(n, value) }),
    h("span", bold(label))));
  const asked = (q, ...kids) => h("div.question", { id: `q${q.n}` }, h("p.ask", h("b.num", String(q.n)), " ", bold(q.text || "")), kids);
  const letters = (options) => options.map((o, i) => [String.fromCharCode(65 + i), o]);
  let body = [];
  if (g.type === "gap") {
    body = [rich(g.text || "", gap)];
    if (g.table) body.push(h("table.sheet", g.table.map((row, r) => h("tr", row.map((c) => h(r ? "td" : "th", rich(c, gap)))))));
  } else if (g.type === "tfng" || g.type === "ynng") {
    const words = g.type === "tfng" ? ["TRUE", "FALSE", "NOT GIVEN"] : ["YES", "NO", "NOT GIVEN"];
    body = g.questions.map((q) => asked(q, h("div.row", radios(q.n, words.map((w) => [w, w])))));
  } else if (g.type === "single") {
    body = g.questions.map((q) => asked(q, radios(q.n, letters(q.options).map(([l, t]) => [l, `**${l}** ${t}`]))));
  } else if (g.type === "multi") {
    const first = g.numbers[0];
    const picked = new Set(answers[first] || []);
    const boxes = letters(g.options).map(([l, t]) => h("label.choice",
      h("input", { type: "checkbox", value: l, checked: picked.has(l), onchange: (e) => {
        if (e.target.checked && picked.size >= g.numbers.length) { e.target.checked = false; return; }
        e.target.checked ? picked.add(l) : picked.delete(l);
        set(first, [...picked].sort());
      } }), h("span", bold(`**${l}** ${t}`))));
    body = [h("div.question", { id: `q${first}` }, h("p.ask", h("b.num", g.numbers.join("–").replace(/–.*–/, "–")), " ", bold(g.question || "")), boxes)];
  } else if (g.type === "match") {
    const ids = g.options.map((o) => o.id);
    body = [
      g.options.some((o) => o.text) && h("div.bank", g.optionsTitle && h("b", g.optionsTitle), g.options.map((o) => h("p", h("b", o.id), " ", bold(o.text || "")))),
      g.questions.map((q) => h("div.question.line", { id: `q${q.n}` }, h("b.num", String(q.n)), h("span", bold(q.text || "")),
        h("select", { "aria-label": `Question ${q.n}`, onchange: (e) => set(q.n, e.target.value) },
          h("option", { value: "" }, "Choose"), ids.map((id) => h("option", { value: id, selected: answers[q.n] === id }, id)))))
    ];
  }
  return h("section.group",
    g.instruction && h("div.instruction", rich(g.instruction)),
    g.image && h("img.figure", { src: g.image, alt: "Picture for these questions" }), body);
}

/** Checks an uploaded variant. Returns a list of problems in plain words. */
export function problems(v) {
  const bad = [];
  if (!v || typeof v !== "object") return ["The file is not a variant."];
  if (!["listening", "reading", "writing"].includes(v.section)) bad.push('"section" must be listening, reading or writing.');
  if (!v.title) bad.push('"title" is missing.');
  if (!(v.durationMin > 0)) bad.push('"durationMin" is missing (section length in minutes).');
  if (!Array.isArray(v.parts) || !v.parts.length) return [...bad, '"parts" is missing or empty.'];
  if (v.section === "listening" && !v.audio) bad.push('"audio" is missing (address of the sound file).');
  if (v.section === "writing") return bad;
  const types = ["gap", "tfng", "ynng", "single", "multi", "match"];
  for (const [i, p] of v.parts.entries()) for (const g of p.groups || []) {
    if (!types.includes(g.type)) bad.push(`Part ${i + 1}: unknown question type "${g.type}".`);
    else if (g.type === "multi" ? !g.numbers || !g.options : g.type !== "gap" && !g.questions) bad.push(`Part ${i + 1}: a "${g.type}" group is incomplete.`);
    else if (g.type === "match" && !g.options) bad.push(`Part ${i + 1}: a "match" group has no options.`);
    else if (g.type === "single" && g.questions.some((q) => !q.options)) bad.push(`Part ${i + 1}: a "single" question has no options.`);
  }
  if (bad.length) return bad;
  const asked = v.parts.flatMap(numbersIn);
  const keyed = Object.entries(v.key || {}).flatMap(([n, k]) => (k.multi ? k.numbers || [] : [+n]));
  const twice = asked.filter((n, i) => asked.indexOf(n) !== i);
  if (twice.length) bad.push(`Question numbers used twice: ${twice.join(", ")}.`);
  const noKey = asked.filter((n) => !keyed.includes(n)), noQ = keyed.filter((n) => !asked.includes(n));
  if (noKey.length) bad.push(`No answer in the key for: ${noKey.join(", ")}.`);
  if (noQ.length) bad.push(`The key has answers for questions that do not exist: ${noQ.join(", ")}.`);
  return bad;
}
