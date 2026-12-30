// Lowest number of correct answers for each band. From 13 up: the centre's own table.
// From 4 to 12: published tables, https://ielts.idp.com/uae/results/scores/reading for Reading and
// https://ielts.com.au/australia/results/ielts-band-scores/listening-band-score (11-12) with
// https://examenglish.com/IELTS/IELTS_Band_Scores.html (4-10) for Listening.
// Below 4 no published table was found: 3 is band 2 and fewer is band 1, "a few isolated words".
const BANDS = {
  listening: [[39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [26, 6.5], [23, 6], [18, 5.5], [16, 5], [13, 4.5], [11, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [0, 1]],
  reading: [[39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5], [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [3, 2], [0, 1]]
};
/**
 * The band for checked answers (the rows of `check`). null when the student answered nothing: they may have been
 * absent, or their answers may not have arrived, so the examiner decides.
 */
export function bandOf(section, rows) {
  const correct = rows.filter((r) => r.ok).length;
  return correct || rows.some((r) => r.given && r.given !== "(same)") ? BANDS[section].find(([min]) => correct >= min)[1] : null;
}

const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase()
  .replace(/[‘’`´]/g, "'").replace(/[‐-–—]/g, "-").replace(/\s+/g, " ").trim().replace(/[.,;]+$/, "");

/** One row per question: {n, given, correct, ok}. `fixes` holds the examiner's corrections. */
export function check(key, answers = {}, fixes = {}) {
  const rows = [];
  for (const [n, k] of Object.entries(key)) {
    if (k.multi) {
      const right = [...k.multi];
      const picked = (answers[n] || []).slice(0, k.multi.length);
      const hits = picked.filter((x) => right.includes(x)).length;
      k.numbers.forEach((num, i) =>
        rows.push({ n: num, given: i === 0 ? picked.join(", ") : "(same)", correct: right.join(", "), ok: i < hits }));
    } else {
      const accepted = [].concat(k);
      rows.push({ n: +n, given: answers[n] || "", correct: accepted.join(" / "),
        ok: !!norm(answers[n]) && accepted.some((a) => norm(a) === norm(answers[n])) });
    }
  }
  for (const r of rows) if (r.n in fixes) r.ok = fixes[r.n];
  return rows.sort((a, b) => a.n - b.n);
}

export const CRITERIA = [
  ["ta", "Task achievement / response"], ["cc", "Coherence and cohesion"],
  ["lr", "Lexical resource"], ["gr", "Grammar"]
];
export const toHalf = (x) => Math.floor(x * 2 + 0.5) / 2;
/** Task 2 counts double. null until all eight bands are entered. */
export function writingBand(w = {}) {
  const avg = (t) => {
    const v = CRITERIA.map(([c]) => w[t]?.[c]);
    return v.every((x) => typeof x === "number") ? v.reduce((a, b) => a + b, 0) / 4 : null;
  };
  const a = avg("1"), b = avg("2");
  return a === null || b === null ? null : toHalf((a + 2 * b) / 3);
}
export function overall(m) {
  const v = [m.listening, m.reading, m.writing, m.speaking];
  return v.every((x) => typeof x === "number") ? toHalf(v.reduce((a, b) => a + b, 0) / 4) : null;
}
export const words = (s) => (String(s ?? "").match(/\S+/g) || []).length;
