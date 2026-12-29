import { initializeApp } from "../vendor/firebase-app.js";
import {
  getAuth, connectAuthEmulator, setPersistence, browserSessionPersistence, onAuthStateChanged,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut
} from "../vendor/firebase-auth.js";
import * as fs from "../vendor/firebase-firestore.js";
import { firebaseConfig, emulator } from "./config.js";

export * from "../vendor/firebase-firestore.js";
export const configured = firebaseConfig.apiKey !== "PASTE-HERE";

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = fs.getFirestore(app);
if (emulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  fs.connectFirestoreEmulator(db, "127.0.0.1", 8080);
}
export const ref = (...path) => fs.doc(db, path.join("/"));
export const col = (path) => fs.collection(db, path);

export const SECTIONS = ["listening", "reading", "writing"];
export const TITLE = { listening: "Listening", reading: "Reading", writing: "Writing" };

/* ---------- names, passwords, login ---------- */
export const cleanName = (s) => s.normalize("NFKC").trim().replace(/\s+/g, " ");
export async function nameKey(name) {
  const norm = cleanName(name).toLowerCase().replace(/ё/g, "е");
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(norm));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function randomText(length, alphabet = "abcdefghjkmnpqrstuvwxyz23456789") {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const n of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (n < limit && out.length < length) out += alphabet[n % alphabet.length];
    }
  }
  return out;
}

export async function login(name, password) {
  await setPersistence(auth, browserSessionPersistence);
  let email = name.trim();
  if (!email.includes("@")) {
    const found = await fs.getDoc(ref("logins", await nameKey(name)));
    if (!found.exists()) throw { code: "auth/invalid-credential" };
    email = found.data().email;
  }
  await signInWithEmailAndPassword(auth, email, password);
}
export const signOutHere = () => signOut(auth);
export const logout = () => signOut(auth).then(() => location.replace("index.html"));

/** Creates an account without signing the admin out. */
let maker;
export async function createAccount(password) {
  if (!maker) {
    maker = getAuth(initializeApp(firebaseConfig, "maker"));
    if (emulator) connectAuthEmulator(maker, "http://127.0.0.1:9099", { disableWarnings: true });
  }
  const email = randomText(20) + "@login.example.com"; // never receives mail
  const { user } = await createUserWithEmailAndPassword(maker, email, password);
  await signOut(maker);
  return { uid: user.uid, email };
}

const HOME = { student: "hub.html", teacher: "teacher.html", admin: "admin.html" };
export const homeOf = (user) => HOME[user.role];
/** Explains what is wrong with a hand-made account record, or returns null when it is fine. */
export const recordProblem = (user) =>
  !user ? "Your account has no record in Firestore. In the users collection, the Document ID must be your User UID."
    : !homeOf(user) ? `The role in your Firestore record is "${user.role ?? "missing"}". It must be exactly admin, teacher or student, without spaces.`
    : user.active === false ? "This account is closed. Ask your teacher."
    : user.active !== true ? "In your Firestore record, active must be a boolean with the value true."
    : null;

/** Resolves with the signed-in user, or sends the visitor where they belong. */
export function requireRole(...roles) {
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, async (u) => {
      stop();
      if (!u) return location.replace("index.html");
      let snap;
      try { snap = await fs.getDoc(ref("users", u.uid)); } catch (e) {
        return fill($("#app"), h("main.card", h("h1", "The page did not open"), h("p", why(e)), h("button.main", { onclick: () => location.reload() }, "Try again")));
      }
      const user = snap.exists() ? { uid: u.uid, ...snap.data() } : null;
      if (recordProblem(user)) return logout();
      if (!roles.includes(user.role)) return location.replace(homeOf(user));
      resolve(user);
    });
  });
}

/* ---------- one clock for everybody ---------- */
let offset = 0;
export const now = () => Date.now() + offset;
/** Measures how far this device's clock is from the server's, so a wrong clock changes no timer. */
export async function syncClock(uid) {
  const before = Date.now();
  await fs.updateDoc(ref("users", uid), { clock: fs.serverTimestamp() });
  const after = Date.now();
  const snap = await fs.getDocFromServer(ref("users", uid));
  offset = snap.data().clock.toMillis() - (before + after) / 2;
}
export const deadline = (room, extraMin = 0) =>
  room.startedAt ? room.startedAt.toMillis() + (room.durationMin + extraMin) * 60000 : Infinity;

/* ---------- page building ---------- */
/** h("p.note", {onclick}, "text", child) builds an element. Text is never treated as HTML. */
export function h(tag, ...rest) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(" ");
  if (rest[0] && typeof rest[0] === "object" && !(rest[0] instanceof Node) && !Array.isArray(rest[0])) {
    for (const [k, v] of Object.entries(rest.shift())) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== "string") el[k] = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  el.append(...rest.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
export const $ = (sel) => document.querySelector(sel);
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(Boolean));
export const clockText = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const dateText = (ms) => new Date(ms).toLocaleString("en-GB", {
  weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
});
let toastTimer;
export function toast(text, bad = false) {
  let t = $("#toast");
  if (!t) document.body.append((t = h("div", { id: "toast", role: "status" })));
  t.textContent = text;
  t.className = bad ? "show bad" : "show";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), 6000);
}
const REASONS = {
  "permission-denied": "This action is not allowed for your account.",
  "auth/invalid-credential": "The name or password is not correct.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/network-request-failed": "There is no internet connection.",
  "unavailable": "There is no internet connection."
};
export const why = (e) => REASONS[e.code] || e.message || String(e);
/** Wraps a click handler: the button is off while it works, and errors are shown. */
export const act = (fn) => async (ev) => {
  const at = ev?.currentTarget, b = at?.tagName === "FORM" ? at.querySelector("button.main") : at; // a form must not be sent twice
  if (b) b.disabled = true;
  try { await fn(ev); } catch (e) { console.error(e); toast(why(e), true); } finally { if (b) b.disabled = false; }
};
export function topbar(user, links = []) {
  return h("header.topbar",
    h("img", { src: "img/logo.png", alt: "High Score Educational Center" }),
    h("nav", links.map(([text, href]) => h("a", { href, ...(location.pathname.endsWith(href) ? { "aria-current": "page" } : {}) }, text))),
    h("span.who", user.name),
    h("button.quiet", { onclick: logout }, "Log out"));
}
