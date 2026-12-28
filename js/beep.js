// A short, quiet beep made by the browser itself, so no sound file is needed.
let ctx;
/** Must run inside a click: browsers stay silent until then. */
export function unlockBeep() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  ctx ??= new Ctx();
  ctx.resume().catch(() => {});
}
export function softBeep() {
  if (!ctx) return;
  ctx.resume().catch(() => {});
  const tone = ctx.createOscillator(), gain = ctx.createGain(), at = ctx.currentTime;
  tone.frequency.value = 660;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.2, at + 0.03); // 20% of full volume
  gain.gain.setValueAtTime(0.2, at + 0.4);
  gain.gain.linearRampToValueAtTime(0, at + 0.5);
  tone.connect(gain).connect(ctx.destination);
  tone.start(at);
  tone.stop(at + 0.5);
}
