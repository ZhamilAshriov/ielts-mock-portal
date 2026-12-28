// Alert sounds made by the browser itself, so no sound file is needed.
let ctx, gain;
/** Must run inside a click: browsers stay silent until then. */
export function unlockSiren() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  ctx ??= new Ctx();
  ctx.resume().catch(() => {});
}
/** Two alternating tones at full volume for `seconds`, or until stopSiren(). */
export function startSiren(seconds, volume = 1) {
  if (!ctx) return;
  stopSiren();
  ctx.resume().catch(() => {});
  const tone = ctx.createOscillator(), at = ctx.currentTime;
  gain = ctx.createGain();
  gain.gain.value = volume;
  tone.type = "square";
  for (let t = 0; t < seconds; t += 0.35) tone.frequency.setValueAtTime(Math.round(t / 0.35) % 2 ? 1250 : 850, at + t);
  tone.connect(gain).connect(ctx.destination);
  tone.start(at);
  tone.stop(at + seconds);
}
export function stopSiren() { gain?.disconnect(); gain = undefined; }
