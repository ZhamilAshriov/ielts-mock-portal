// Finds likely mistakes in an essay. It runs on the teacher's own computer: the text is not sent anywhere.
import { LocalLinter, Dialect } from "../vendor/harper/index.js";
import { slimBinary } from "../vendor/harper/slimBinary.js";

const make = (dialect) => new LocalLinter({ binary: slimBinary, dialect });
const british = make(Dialect.British), american = make(Dialect.American);
const skip = new Set(["Style", "Enhancement", "Readability", "Regionalism"]); // advice, not mistakes

// Common learner mistakes that the checker does not know: [pattern, explanation]
const extra = [
  [/\b(?:should|must|can|could|may|might|would|will|can ?not) to (?=[a-z])/gi, "No “to” after this verb."],
  [/\b(?:many|some|most|other|these|those|all|young|old) peoples\b/gi, "Use “people”."],
  [/\bpeoples (?:is|are|was|were|have|has|do|does|think|thinks|want|wants|can|will|should|must|need|needs)\b/gi, "Use “people” with a plural verb."],
  [/\b(?:informations|advices|equipments|furnitures|knowledges|homeworks|luggages)\b/gi, "This noun has no plural form."],
  [/\bmore (?:better|worse|easier|harder|cheaper|bigger|smaller|higher|lower|faster|healthier)\b/gi, "Do not use “more” with this form."],
  [/\bthere is (?:many|several|two|three|four|five)\b/gi, "Use “there are”."],
  [/\b(?:people|children|men|women|students) which\b/gi, "Use “who” for people."],
];

async function find(text) {
  const opt = { language: "plaintext" };
  const [uk, us] = [await british.lint(text, opt), await american.lint(text, opt)];
  const read = (l) => { const s = l.span(); return { from: s.start, to: s.end, spelling: l.lint_kind() === "Spelling", kind: l.lint_kind(), message: l.message(), fixes: l.suggestions().map((x) => x.get_replacement_text()).filter((x) => x.trim()).slice(0, 3) }; };
  const list = uk.map(read).filter((x) => !skip.has(x.kind) && !/hedging/i.test(x.message));
  // IELTS accepts British and American spelling, so a word is wrong only if it is wrong in both.
  const usWrong = new Set(us.map(read).filter((x) => x.spelling).map((x) => x.from));
  const found = list.filter((x) => !x.spelling || usWrong.has(x.from)).map((x) => {
    const word = text.slice(x.from, x.to);
    if (x.spelling) x.message = /^\p{Lu}/u.test(word) && !/(^|[.!?\n])\s*$/.test(text.slice(0, x.from)) ? "Not in the dictionary. It is fine if it is a name." : "Check the spelling.";
    return x;
  });
  for (const [re, message] of extra) for (const m of text.matchAll(re)) found.push({ from: m.index, to: m.index + m[0].trimEnd().length, spelling: false, message, fixes: [] });
  // Underlines cannot overlap: the first one stays, and of two at one place the shorter.
  found.sort((a, b) => a.from - b.from || a.to - b.to);
  let end = 0;
  return found.filter((x) => x.to > x.from && x.from >= end && (end = x.to)).map(({ from, to, spelling, message, fixes }) => ({ from, to, spelling, message, fixes }));
}

let queue = Promise.resolve();
onmessage = ({ data: { id, text } }) => {
  queue = queue.then(async () => { try { postMessage({ id, found: await find(text) }); } catch (e) { postMessage({ id, error: String(e?.message || e) }); } });
};
