/**
 * Zero-dependency Web Audio API sound synthesizer for the 3D Aim Lab.
 * Works instantaneously offline with zero external audio downloads.
 */

export interface LabAudioSettings {
  muted: boolean;
  volume: number; // 0..1
  hitSound: boolean;
  missSound: boolean;
}

export const DEFAULT_LAB_AUDIO: LabAudioSettings = {
  muted: false,
  volume: 0.45,
  hitSound: true,
  missSound: true,
};

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

function gainLevel(settings: LabAudioSettings, scale: number): number {
  if (settings.muted || settings.volume <= 0) return 0;
  return Math.max(0, Math.min(1, settings.volume * scale));
}

/** Crisp tactical headshot / hit confirm ping. */
export function playHitSound(settings: LabAudioSettings) {
  if (!settings.hitSound) return;
  const level = gainLevel(settings, 0.28);
  const ctx = getCtx();
  if (!ctx || level <= 0) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const overtone = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "triangle";
  osc.frequency.setValueAtTime(1180, now);
  osc.frequency.exponentialRampToValueAtTime(1760, now + 0.045);

  overtone.type = "sine";
  overtone.frequency.setValueAtTime(2480, now);
  overtone.frequency.exponentialRampToValueAtTime(1820, now + 0.07);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(level, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

  osc.connect(gain);
  overtone.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  overtone.start(now);
  osc.stop(now + 0.12);
  overtone.stop(now + 0.12);
}

/** Distinct crisp low buzzer/clack for a missed shot (audible on all speakers). */
export function playMissSound(settings: LabAudioSettings) {
  if (!settings.missSound) return;
  const level = gainLevel(settings, 0.24);
  const ctx = getCtx();
  if (!ctx || level <= 0) return;

  const now = ctx.currentTime;
  const oscA = ctx.createOscillator();
  const oscB = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  oscA.type = "sawtooth";
  oscA.frequency.setValueAtTime(240, now);
  oscA.frequency.exponentialRampToValueAtTime(145, now + 0.13);

  oscB.type = "square";
  oscB.frequency.setValueAtTime(185, now);
  oscB.frequency.exponentialRampToValueAtTime(112, now + 0.13);

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(620, now);
  filter.frequency.exponentialRampToValueAtTime(240, now + 0.13);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(level, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);

  oscA.connect(filter);
  oscB.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  oscA.start(now);
  oscB.start(now);
  oscA.stop(now + 0.16);
  oscB.stop(now + 0.16);
}

/** Subtle neutral tap when centering on the gold orb to spawn the next target. */
export function playRecenterCue(settings: LabAudioSettings) {
  const level = gainLevel(settings, 0.12);
  const ctx = getCtx();
  if (!ctx || level <= 0) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(640, now + 0.04);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(level, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.06);
}

/** Clean double cue when a trial or block starts. */
export function playStartCue(settings: LabAudioSettings) {
  const level = gainLevel(settings, 0.14);
  const ctx = getCtx();
  if (!ctx || level <= 0) return;

  const now = ctx.currentTime;
  for (const offset of [0, 0.085]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(offset === 0 ? 660 : 880, now + offset);
    gain.gain.setValueAtTime(0.0001, now + offset);
    gain.gain.linearRampToValueAtTime(level, now + offset + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + offset);
    osc.stop(now + offset + 0.085);
  }
}

/** Subtle rising 3-note chime on block completion. */
export function playCompleteCue(settings: LabAudioSettings) {
  const level = gainLevel(settings, 0.18);
  const ctx = getCtx();
  if (!ctx || level <= 0) return;

  const now = ctx.currentTime;
  const freqs = [523.25, 659.25, 783.99];
  freqs.forEach((f, idx) => {
    const start = now + idx * 0.075;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(f, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.26);
  });
}
