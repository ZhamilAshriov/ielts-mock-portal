// The student's essay on the marking page, with likely mistakes underlined. Bands are never changed by this.
import { h, fill } from "./db.js";

let worker, last = 0;
const waiting = new Map(), done = new Map();

/** Starts the checker early, so it is ready when an essay is opened. */
export function prepare() {
  if (worker) return;
  try {
    const w = new Worker(new URL("essay-worker.js", import.meta.url), { type: "module" });
    // After any failure this worker is dropped, so that Try again starts with a fresh one.
    const stop = () => { w.terminate(); if (worker !== w) return; worker = undefined; for (const x of waiting.values()) x.reject(new Error("The checker stopped.")); waiting.clear(); };
    w.onerror = (e) => { e.preventDefault(); stop(); };
    w.onmessage = ({ data }) => { if (data.error) return stop(); waiting.get(data.id)?.resolve(data.found); waiting.delete(data.id); };
    worker = w;
    find("Ready.").catch(() => {});
  } catch { worker = undefined; }
}

function find(text) {
  if (!done.has(text)) {
    prepare();
    if (!worker) return Promise.reject(new Error("The checker did not start."));
    const p = new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); worker.postMessage({ id: last, text }); });
    done.set(text, p); p.catch(() => done.delete(text));
  }
  return done.get(text);
}

const hint = (x) => x.message + (x.fixes.length ? ` Suggestion: ${x.fixes.join(", ")}` : "");

export function essay(text) {
  const body = h("div.essaytext", text || "No answer");
  if (!text.trim()) return body;
  const bar = h("div.checkbar.noprint", h("span.note", "Checking spelling and grammar…")), detail = h("p.fix.noprint", { "aria-live": "polite" });
  const run = () => find(text).then((found) => {
    const spelling = found.filter((x) => x.spelling).length, show = h("input", { type: "checkbox", checked: true, onchange: () => { body.classList.toggle("plain", !show.checked); detail.textContent = ""; } });
    const parts = []; let at = 0;
    for (const x of found) {
      const word = text.slice(x.from, x.to);
      parts.push(text.slice(at, x.from), h(x.spelling ? "span.slipup.spell" : "span.slipup", { title: hint(x), onclick: () => { if (show.checked) fill(detail, h("b", word), " ", hint(x)); } }, word));
      at = x.to;
    }
    fill(body, parts, text.slice(at));
    fill(bar, h("label.inline", show, "Show mistakes"), h("span", h("span.slipup.spell", "Spelling"), `: ${spelling}`), h("span", h("span.slipup", "Grammar and punctuation"), `: ${found.length - spelling}`));
    detail.textContent = found.length ? "Click an underlined word to see why. The checker can miss mistakes or be wrong, so the final decision is yours." : "The checker found nothing. It can miss mistakes, so please read the essay too.";
  }).catch(() => fill(bar, h("span.note", "Spelling and grammar could not be checked."), h("button.small", { onclick: () => { fill(bar, h("span.note", "Checking spelling and grammar…")); run(); } }, "Try again")));
  run();
  return h("div", bar, body, detail);
}
