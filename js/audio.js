/**
 * 離線裁判哨音與蜂鳴器引擎（純 Web Audio API，不需網路或音檔）
 */

let audioCtx = null;

function ensureAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * 合成擬真滾珠裁判哨音（雙頻正弦波 + 滾珠顫音調變）
 */
function playWhistleBlast(startOffset, durationSec) {
  const ctx = ensureAudio();
  if (!ctx) return;

  const now = ctx.currentTime + startOffset;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.42, now + 0.02);
  master.gain.setValueAtTime(0.38, now + Math.max(0.04, durationSec - 0.04));
  master.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  master.connect(ctx.destination);

  // Main whistle tone (~2750 Hz) + harmonic (~5500 Hz)
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  osc1.type = 'sine';
  osc2.type = 'triangle';
  osc1.frequency.setValueAtTime(2720, now);
  osc2.frequency.setValueAtTime(5440, now);

  // Pea-whistle trill LFO (~38 Hz modulation)
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.setValueAtTime(38, now);
  lfoGain.gain.setValueAtTime(115, now);
  lfo.connect(lfoGain);
  lfoGain.connect(osc1.frequency);

  const g2 = ctx.createGain();
  g2.gain.setValueAtTime(0.14, now);

  osc1.connect(master);
  osc2.connect(g2);
  g2.connect(master);

  osc1.start(now);
  osc2.start(now);
  lfo.start(now);
  osc1.stop(now + durationSec + 0.02);
  osc2.stop(now + durationSec + 0.02);
  lfo.stop(now + durationSec + 0.02);
}

export function playShortWhistle() {
  playWhistleBlast(0, 0.28);
}

export function playLongWhistle() {
  playWhistleBlast(0, 0.85);
}

export function playTripleWhistle() {
  playWhistleBlast(0, 0.18);
  playWhistleBlast(0.24, 0.18);
  playWhistleBlast(0.48, 0.52);
}

export function playBuzzer() {
  const ctx = ensureAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.32, now + 0.02);
  gain.gain.setValueAtTime(0.3, now + 0.85);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
  gain.connect(ctx.destination);

  [146, 220, 293].forEach((freq) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 1.08);
  });
}

export function playScoreTick(up = true) {
  const ctx = ensureAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(up ? 660 : 420, now);
  osc.frequency.exponentialRampToValueAtTime(up ? 880 : 320, now + 0.07);
  gain.gain.setValueAtTime(0.14, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.09);
}
