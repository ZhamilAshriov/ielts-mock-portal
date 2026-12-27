import { $, h, fill, act, auth, configured, login, homeOf, getDoc, ref, recordProblem, signOutHere } from "./db.js";
const app = $("#app");
if (!configured) {
  fill(app, h("main.card", h("h1", "Almost ready"), h("p", "Connect this site to your Firebase project: follow step 2 in README.md and paste the settings into js/config.js.")));
} else {
  await auth.authStateReady();
  if (auth.currentUser) await forward().catch(() => {});
  const name = h("input", { name: "name", required: true, autocomplete: "username", spellcheck: "false" });
  const pass = h("input", { name: "pass", type: "password", required: true, autocomplete: "current-password" });
  fill(app, h("main.card.login",
    h("img", { src: "img/logo.png", alt: "High Score Educational Center" }),
    h("h1", "IELTS mock tests"),
    h("form", { onsubmit: act(async (e) => { e.preventDefault(); await login(name.value, pass.value); await forward(); }) },
      h("label", "Full name", name), h("label", "Password", pass), h("button.main", "Log in"))));
}
async function forward() {
  const s = await getDoc(ref("users", auth.currentUser.uid));
  const problem = recordProblem(s.exists() ? s.data() : null);
  if (problem) { await signOutHere(); throw new Error(problem); }
  location.replace(homeOf(s.data()));
}
