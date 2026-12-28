// Protection against browser translation, automatic correction, pasting and leaving the page.
// A website cannot switch an extension off. It can refuse the text, notice the change, and tell the teacher.
export const isYandex = () => /YaBrowser/i.test(navigator.userAgent);

export const FIELD = {
  spellcheck: "false", autocomplete: "off", autocorrect: "off", autocapitalize: "off", translate: "no",
  "data-gramm": "false", "data-gramm_editor": "false", "data-enable-grammarly": "false", "data-lt-active": "false"
};
const REFUSED = ["insertReplacementText", "insertFromPaste", "insertFromDrop", "insertFromYank"];
const BIG_JUMP = 25; // more characters than this in one step is not typing

/** How many new characters one step brought in, also when they replaced selected text. */
function added(before, after) {
  const most = Math.min(before.length, after.length);
  let a = 0, z = 0;
  while (a < most && before[a] === after[a]) a++;
  while (z < most - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  return after.length - a - z;
}

/** Makes a text field accept typing only. `onType(value)` runs after each accepted change. */
export function protectField(el, onType, warn) {
  let last = el.value;
  const accepted = new Set([last]); // what the field has held, so that undo can bring back only the student's own text
  el.addEventListener("beforeinput", (e) => {
    if (REFUSED.includes(e.inputType)) { e.preventDefault(); warn("Paste or automatic correction blocked"); }
  });
  for (const t of ["paste", "drop", "copy", "cut"]) el.addEventListener(t, (e) => e.preventDefault());
  el.addEventListener("input", (e) => {
    // Undo may bring back a whole essay that was deleted by mistake, but nothing the field has not held before.
    const undo = /^history(Undo|Redo)$/.test(e.inputType);
    if (undo && !accepted.has(el.value)) { el.value = last; return; }
    if (!e.isTrusted || (!undo && added(last, el.value) > BIG_JUMP)) {
      el.value = last;
      warn("An extension tried to insert text");
      return;
    }
    last = el.value;
    accepted.add(last);
    if (accepted.size > 10000) accepted.delete(accepted.values().next().value);
    onType(last);
  });
}

let observer, root;
const looksTranslated = () =>
  /\btranslated-(ltr|rtl)\b/.test(document.documentElement.className);
/** Watches `el` for text changed by anything except this portal. */
export function watchText(el, onTranslated) {
  observer?.disconnect();
  root = el;
  observer = new MutationObserver((list) => {
    const changed = list.some((m) => m.type === "characterData" ||
      [...m.addedNodes].some((n) => n.nodeName === "FONT" || n.querySelector?.("font")));
    if (changed || looksTranslated()) onTranslated();
  });
  observer.observe(el, { subtree: true, childList: true, characterData: true });
}
/** Runs the portal's own change to the watched text without raising the alarm. */
export function ownChange(fn) {
  const out = fn();
  observer?.takeRecords();
  return out;
}

/** Blocks copying and printing, and reports leaving the exam. Returns a function that stops it. */
export function watchLeaving(warn) {
  const block = (e) => e.preventDefault();
  const keys = (e) => {
    const k = (e.key || "").toLowerCase();
    if ((e.ctrlKey || e.metaKey) && ["c", "x", "v", "p", "s", "f", "u"].includes(k)) e.preventDefault();
    if (k === "f12" || k === "f3") e.preventDefault();
  };
  let lastAt = 0;
  const left = (text) => { if (Date.now() - lastAt > 2000) { lastAt = Date.now(); warn(text); } };
  const vis = () => document.hidden && left("Left the exam page");
  const blur = () => setTimeout(() => !document.hasFocus() && left("Clicked outside the exam"), 300);
  const full = () => !document.fullscreenElement && left("Closed full screen");
  const all = [[document, "contextmenu", block], [document, "copy", block], [document, "cut", block],
    [document, "keydown", keys], [document, "visibilitychange", vis], [window, "blur", blur], [document, "fullscreenchange", full]];
  all.forEach(([t, n, f]) => t.addEventListener(n, f));
  return () => all.forEach(([t, n, f]) => t.removeEventListener(n, f));
}
export const needsFullscreen = () => !!document.fullscreenEnabled && !document.fullscreenElement;
export async function goFullscreen() {
  try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.(); } catch { /* not supported here */ }
}
