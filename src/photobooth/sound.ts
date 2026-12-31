/**
 * Photobooth sound effects, all synthesized with WebAudio — there are no audio files.
 *
 * Every visit starts with sound ON (there is no persisted mute). The audio graph is only created
 * after the first user gesture (`unlock()`), which the app wires to the first pointer/key event.
 * The master chain adds a warm analog character: gentle band-limiting, tape-style saturation,
 * a short room slap and a compressor before the output gain.
 */

const LEGACY_MUTE_KEY = "vpb.muted";
let ctx: AudioContext | null = null;
let bus: GainNode | null = null;
let master: GainNode | null = null;
let muted = false;
let unlocked = false;

try {
  // older builds persisted a mute choice; every visit now starts with sound enabled
  localStorage.removeItem(LEGACY_MUTE_KEY);
} catch {
  /* storage unavailable */
}

function saturationCurve(amount = 1.7): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const k = Math.tanh(amount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(amount * x) / k;
  }
  return curve;
}

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();

      // input bus → highpass → lowpass (warm top roll-off) → soft saturation → glue compressor
      bus = ctx.createGain();
      bus.gain.value = 0.9;

      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 75;
      hp.Q.value = 0.5;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 5200;
      lp.Q.value = 0.4;

      const shaper = ctx.createWaveShaper();
      shaper.curve = saturationCurve(1.7);
      shaper.oversample = "2x";

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;

      // a tiny tape/room slap so everything sits in the same booth
      const slap = ctx.createDelay(0.12);
      slap.delayTime.value = 0.034;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.14;
      const wet = ctx.createGain();
      wet.gain.value = 0.16;
      const dry = ctx.createGain();
      dry.gain.value = 1;

      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;

      bus.connect(hp).connect(lp).connect(shaper).connect(comp);
      comp.connect(dry).connect(master);
      comp.connect(slap);
      slap.connect(feedback).connect(slap);
      slap.connect(wet).connect(master);
      master.connect(ctx.destination);
    }
    return ctx;
  } catch {
    return null;
  }
}

const armed = () => unlocked && !muted && audio() !== null && bus !== null;

type ToneOpts = {
  /** seconds from now */
  at?: number;
  type?: OscillatorType;
  gain?: number;
  /** glide to this frequency across the note */
  to?: number;
  /** add a second oscillator an octave-ish above for a reedier analog tone */
  detune?: number;
};

function tone(freq: number, dur: number, o: ToneOpts = {}) {
  const ac = audio();
  if (!ac || !bus) return;
  const t = ac.currentTime + (o.at ?? 0);
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(freq, t);
  if (o.detune) osc.detune.setValueAtTime(o.detune, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + dur);
  g.gain.setValueAtTime(1e-4, t);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.12, t + 0.006);
  g.gain.exponentialRampToValueAtTime(1e-4, t + dur);
  osc.connect(g).connect(bus);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

type NoiseOpts = {
  at?: number;
  dur: number;
  type?: BiquadFilterType;
  freq?: number;
  /** sweep the filter to this frequency over `dur` */
  freqTo?: number;
  q?: number;
  gain?: number;
  attack?: number;
  release?: number;
};

function noise(o: NoiseOpts) {
  const ac = audio();
  if (!ac || !bus) return;
  const at = o.at ?? 0;
  const attack = o.attack ?? 0.012;
  const release = o.release ?? 0.06;
  const t = ac.currentTime + at;
  const len = Math.max(0.03, attack + o.dur + release);
  const buf = ac.createBuffer(1, Math.ceil(ac.sampleRate * len), ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = o.type ?? "bandpass";
  filter.Q.value = o.q ?? 0.8;
  filter.frequency.setValueAtTime(Math.max(20, o.freq ?? 1000), t);
  if (o.freqTo) filter.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqTo), t + attack + o.dur);
  const g = ac.createGain();
  const peak = o.gain ?? 0.2;
  g.gain.setValueAtTime(1e-4, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + o.dur);
  g.gain.exponentialRampToValueAtTime(1e-4, t + attack + o.dur + release);
  src.connect(filter).connect(g).connect(bus);
  src.start(t);
  src.stop(t + len + 0.03);
}

/** A tiny solenoid/relay "tk" used by mechanical controls. */
function relay(at: number, gain = 0.1) {
  noise({ at, dur: 0.012, type: "bandpass", freq: 2600, q: 2.2, gain, release: 0.025 });
  tone(210, 0.035, { at, type: "square", gain: gain * 0.35, to: 120 });
}

export const sfx = {
  /** Call from the first click / tap / key press. */
  unlock() {
    unlocked = true;
    const ac = audio();
    if (ac && ac.state === "suspended") void ac.resume();
  },

  /** Optional per-visit mute (never persisted). */
  setMuted(m: boolean) {
    muted = m;
    if (master && ctx) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setTargetAtTime(m ? 0 : 0.9, t, 0.015);
    }
  },

  isMuted: () => muted,
  isUnlocked: () => unlocked,

  /** Small mechanical click for plaques and buttons. */
  click() {
    relay(0, 0.085);
    tone(520, 0.045, { type: "triangle", gain: 0.055, to: 330 });
  },

  /** A rotary dial detent for changing a setting. */
  dial() {
    if (!armed()) return;
    relay(0, 0.07);
    tone(880, 0.03, { type: "triangle", gain: 0.05, to: 700 });
    noise({ at: 0.02, dur: 0.018, type: "bandpass", freq: 1800, q: 2, gain: 0.06, release: 0.03 });
  },

  /** Toggle switch: two little detents. */
  toggle() {
    if (!armed()) return;
    relay(0, 0.075);
    relay(0.055, 0.06);
  },

  /** The heavy launch lever / dome: a deep clunk, spring and warm confirmation. */
  lever() {
    if (!armed()) return;
    relay(0, 0.12);
    tone(120, 0.18, { type: "triangle", gain: 0.22, to: 62 });
    noise({ at: 0.01, dur: 0.06, type: "lowpass", freq: 520, gain: 0.16, release: 0.05 });
    tone(392, 0.22, { at: 0.07, type: "triangle", gain: 0.07 });
    tone(587, 0.3, { at: 0.13, type: "triangle", gain: 0.06 });
  },

  /** The heavy red curtain sliding open on its brass rail. */
  curtain() {
    if (!armed()) return;
    noise({ dur: 1.05, type: "bandpass", freq: 420, freqTo: 1500, q: 0.6, gain: 0.17, attack: 0.2, release: 0.4 });
    noise({ dur: 0.95, type: "lowpass", freq: 240, gain: 0.12, attack: 0.22, release: 0.35 });
    // brass rings rattling along the rail
    for (let i = 0; i < 7; i++) {
      tone(1900 + Math.random() * 900, 0.05, {
        at: 0.1 + i * 0.11,
        type: "triangle",
        gain: 0.02,
      });
    }
  },

  /** Scene-change swoosh with a hint of tape hiss. */
  whoosh() {
    if (!armed()) return;
    noise({ dur: 0.5, type: "bandpass", freq: 260, freqTo: 1700, q: 0.9, gain: 0.12, attack: 0.16, release: 0.32 });
    noise({ dur: 0.22, type: "highpass", freq: 3200, gain: 0.025, attack: 0.04, release: 0.18 });
  },

  /** A footstep on the booth floor. */
  step(at = 0) {
    if (!armed()) return;
    tone(98, 0.14, { at, gain: 0.22, to: 56 });
    noise({ at, dur: 0.06, type: "lowpass", freq: 460, gain: 0.15 });
  },

  /** Countdown tick. The final second before the shutter is higher and rings longer. */
  tick(last: boolean) {
    if (!armed()) return;
    if (last) {
      tone(1040, 0.28, { type: "triangle", gain: 0.13 });
      tone(1560, 0.2, { at: 0.01, gain: 0.04 });
      relay(0, 0.05);
    } else {
      tone(660, 0.13, { type: "triangle", gain: 0.11 });
      // clockwork escapement
      noise({ dur: 0.016, type: "bandpass", freq: 2200, q: 2, gain: 0.055, release: 0.02 });
    }
  },

  /** Camera shutter: two mechanical clacks and the mirror slap. */
  shutter() {
    if (!armed()) return;
    noise({ dur: 0.02, type: "highpass", freq: 3200, gain: 0.34, release: 0.02 });
    noise({ at: 0.055, dur: 0.03, type: "bandpass", freq: 1700, q: 1.2, gain: 0.3, release: 0.03 });
    tone(175, 0.09, { at: 0.01, gain: 0.17, to: 88 });
    noise({ at: 0.012, dur: 0.07, type: "bandpass", freq: 900, gain: 0.1, release: 0.05 });
    // film advance ratchet
    for (let i = 0; i < 4; i++) {
      noise({ at: 0.11 + i * 0.032, dur: 0.01, type: "bandpass", freq: 2500, q: 2.4, gain: 0.05, release: 0.015 });
    }
  },

  /** Stepper-motor whir as the strip is fed out of the slot. Returns a stop() for early abort. */
  printer(dur: number) {
    const ac = armed() ? audio() : null;
    if (!ac || !bus) return () => {};
    const t0 = ac.currentTime;
    const end = t0 + dur;

    const osc = ac.createOscillator();
    const og = ac.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(60, t0);
    osc.frequency.linearRampToValueAtTime(74, end);
    og.gain.setValueAtTime(1e-4, t0);
    og.gain.exponentialRampToValueAtTime(0.035, t0 + 0.08);
    og.gain.setValueAtTime(0.035, end - 0.12);
    og.gain.exponentialRampToValueAtTime(1e-4, end);
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    osc.connect(lp).connect(og).connect(bus);

    const len = Math.ceil(ac.sampleRate * (dur + 0.1));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (0.6 + 0.4 * Math.sin(i * 0.002));
    const src = ac.createBufferSource();
    src.buffer = buf;
    const bp = ac.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2400;
    bp.Q.value = 0.7;
    const ng = ac.createGain();
    ng.gain.setValueAtTime(1e-4, t0);
    ng.gain.exponentialRampToValueAtTime(0.03, t0 + 0.08);
    ng.gain.setValueAtTime(0.03, end - 0.12);
    ng.gain.exponentialRampToValueAtTime(1e-4, end);
    src.connect(bp).connect(ng).connect(bus);

    osc.start(t0);
    osc.stop(end + 0.05);
    src.start(t0);
    src.stop(end + 0.05);

    // chop-chop of the stepper motor
    const steps = Math.floor(dur / 0.14);
    for (let i = 0; i < steps; i++) {
      noise({ at: i * 0.14, dur: 0.018, type: "bandpass", freq: 1300, q: 1.5, gain: 0.045, release: 0.02 });
    }

    return () => {
      try {
        const t = ac.currentTime;
        og.gain.cancelScheduledValues(t);
        ng.gain.cancelScheduledValues(t);
        og.gain.setTargetAtTime(1e-4, t, 0.03);
        ng.gain.setTargetAtTime(1e-4, t, 0.03);
        osc.stop(t + 0.3);
        src.stop(t + 0.3);
      } catch {
        /* already stopped */
      }
    };
  },

  /** The strip flopping down onto the ledge. */
  flutter() {
    if (!armed()) return;
    noise({ dur: 0.12, type: "bandpass", freq: 1100, q: 0.7, gain: 0.14, attack: 0.02, release: 0.1 });
    noise({ at: 0.16, dur: 0.1, type: "bandpass", freq: 1500, q: 0.7, gain: 0.09, attack: 0.02, release: 0.1 });
    tone(140, 0.1, { at: 0.3, gain: 0.09, to: 80 });
  },

  /** A soft brush stroke on paper. */
  brush() {
    if (!armed()) return;
    noise({ dur: 0.2, type: "bandpass", freq: 1700, freqTo: 2300, q: 0.6, gain: 0.05, attack: 0.05, release: 0.1 });
  },

  /** Bucket-fill glug: a bubbly downward sweep. */
  fill() {
    if (!armed()) return;
    tone(320, 0.2, { type: "sine", gain: 0.13, to: 130 });
    tone(480, 0.14, { at: 0.05, type: "triangle", gain: 0.06, to: 220 });
    noise({ at: 0.03, dur: 0.16, type: "bandpass", freq: 900, freqTo: 420, q: 1.1, gain: 0.06, attack: 0.03, release: 0.1 });
  },

  /** A sticker pressed onto the strip. */
  pluck() {
    if (!armed()) return;
    tone(740, 0.09, { type: "triangle", gain: 0.1 });
    tone(1110, 0.06, { at: 0.035, gain: 0.06 });
    noise({ at: 0, dur: 0.015, type: "bandpass", freq: 2600, q: 2, gain: 0.05, release: 0.02 });
  },

  /** Warm analog arpeggio when the strip is finished. */
  chime() {
    if (!armed()) return;
    const notes = [784, 988, 1175, 1568];
    notes.forEach((f, i) => {
      tone(f, 0.36, { at: i * 0.095, type: "triangle", gain: 0.085 });
      tone(f * 2, 0.18, { at: i * 0.095, type: "sine", gain: 0.025 });
    });
    tone(392, 0.62, { gain: 0.04 });
  },

  /** Something isn't possible yet: a polite two-tone brass buzz. */
  error() {
    if (!armed()) return;
    tone(170, 0.12, { type: "sawtooth", gain: 0.045 });
    tone(130, 0.16, { at: 0.1, type: "sawtooth", gain: 0.045 });
    relay(0, 0.05);
  },
};
