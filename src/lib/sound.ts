/**
 * Realistic wooden Staunton chess sounds synthesized cleanly via Web Audio API.
 * Layered filtered noise bursts (wood transient + hollow board resonance + low felt thump)
 * — crisp, dry, tactile, zero synthetic "beep" artifacts, 100% offline.
 */

export type ChessSoundKind = 'move' | 'capture' | 'check' | 'castle' | 'success' | 'error';

let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let soundEnabledFlag = true;

export function setSoundEnabled(enabled: boolean) {
  soundEnabledFlag = enabled;
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function getNoiseBuffer(ac: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) {
    return noiseBuffer;
  }
  const length = Math.floor(ac.sampleRate * 0.14);
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    // Exponentially shaped white noise for natural dry impact
    const t = i / length;
    data[i] = (Math.random() * 2 - 1) * Math.exp(-t * 10);
  }
  noiseBuffer = buffer;
  return buffer;
}

function triggerWoodTap(
  ac: AudioContext,
  startTime: number,
  opts: {
    bodyFreq: number;
    clickFreq: number;
    q: number;
    volume: number;
    duration: number;
    pitchDrop?: number;
  }
) {
  const { bodyFreq, clickFreq, q, volume, duration, pitchDrop = 0.55 } = opts;
  const master = ac.createGain();
  master.gain.setValueAtTime(volume, startTime);
  master.connect(ac.destination);

  // Layer 1: Woody transient click (bandpass-filtered micro noise burst)
  const noise = ac.createBufferSource();
  noise.buffer = getNoiseBuffer(ac);

  const clickFilter = ac.createBiquadFilter();
  clickFilter.type = 'bandpass';
  clickFilter.frequency.setValueAtTime(clickFreq, startTime);
  clickFilter.Q.setValueAtTime(q, startTime);

  const clickGain = ac.createGain();
  clickGain.gain.setValueAtTime(0.0001, startTime);
  clickGain.gain.linearRampToValueAtTime(1.0, startTime + 0.0025);
  clickGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration * 0.72);

  noise.connect(clickFilter);
  clickFilter.connect(clickGain);
  clickGain.connect(master);
  noise.start(startTime);
  noise.stop(startTime + duration);

  // Layer 2: Hardwood hollow resonance (tight damped sine/triangle body)
  const body = ac.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(bodyFreq, startTime);
  body.frequency.exponentialRampToValueAtTime(bodyFreq * pitchDrop, startTime + duration);

  const bodyFilter = ac.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.setValueAtTime(bodyFreq * 2.4, startTime);

  const bodyGain = ac.createGain();
  bodyGain.gain.setValueAtTime(0.0001, startTime);
  bodyGain.gain.linearRampToValueAtTime(0.68, startTime + 0.003);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  body.connect(bodyFilter);
  bodyFilter.connect(bodyGain);
  bodyGain.connect(master);
  body.start(startTime);
  body.stop(startTime + duration + 0.01);

  // Layer 3: Subtle weighted felt base thump
  const thump = ac.createOscillator();
  thump.type = 'sine';
  thump.frequency.setValueAtTime(125, startTime);
  thump.frequency.exponentialRampToValueAtTime(48, startTime + 0.036);

  const thumpGain = ac.createGain();
  thumpGain.gain.setValueAtTime(0.0001, startTime);
  thumpGain.gain.linearRampToValueAtTime(0.42, startTime + 0.003);
  thumpGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.038);

  thump.connect(thumpGain);
  thumpGain.connect(master);
  thump.start(startTime);
  thump.stop(startTime + 0.042);
}

export function playChessSound(kind: ChessSoundKind = 'move'): void {
  if (!soundEnabledFlag) return;
  const ac = getContext();
  if (!ac) return;

  const t = ac.currentTime + 0.002;
  // Tiny micro-randomization so repeated moves feel alive like real wood
  const jitter = 0.96 + Math.random() * 0.08;

  switch (kind) {
    case 'move':
      triggerWoodTap(ac, t, {
        bodyFreq: 295 * jitter,
        clickFreq: 1380 * jitter,
        q: 2.1,
        volume: 0.42,
        duration: 0.052,
      });
      break;

    case 'capture':
      // Crisp piece-on-piece clack followed 14ms later by firm landing thock
      triggerWoodTap(ac, t, {
        bodyFreq: 540 * jitter,
        clickFreq: 2450 * jitter,
        q: 2.6,
        volume: 0.34,
        duration: 0.032,
        pitchDrop: 0.7,
      });
      triggerWoodTap(ac, t + 0.016, {
        bodyFreq: 255 * jitter,
        clickFreq: 1180 * jitter,
        q: 1.8,
        volume: 0.52,
        duration: 0.068,
      });
      break;

    case 'castle':
      // Authentic two-piece king + rook wood cadence
      triggerWoodTap(ac, t, {
        bodyFreq: 290 * jitter,
        clickFreq: 1320 * jitter,
        q: 2.0,
        volume: 0.38,
        duration: 0.05,
      });
      triggerWoodTap(ac, t + 0.085, {
        bodyFreq: 325 * jitter,
        clickFreq: 1520 * jitter,
        q: 2.2,
        volume: 0.44,
        duration: 0.055,
      });
      break;

    case 'check':
      triggerWoodTap(ac, t, {
        bodyFreq: 360 * jitter,
        clickFreq: 1950 * jitter,
        q: 3.0,
        volume: 0.48,
        duration: 0.065,
      });
      // Subtle muted acoustic overtone signaling check
      {
        const ping = ac.createOscillator();
        const g = ac.createGain();
        ping.type = 'sine';
        ping.frequency.setValueAtTime(660, t + 0.005);
        ping.frequency.exponentialRampToValueAtTime(520, t + 0.13);
        g.gain.setValueAtTime(0.0001, t + 0.005);
        g.gain.linearRampToValueAtTime(0.08, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.14);
        ping.connect(g);
        g.connect(ac.destination);
        ping.start(t + 0.005);
        ping.stop(t + 0.15);
      }
      break;

    case 'success':
      triggerWoodTap(ac, t, {
        bodyFreq: 320,
        clickFreq: 1550,
        q: 2.2,
        volume: 0.36,
        duration: 0.05,
      });
      // Soft calm warm fifth chime
      [523.25, 783.99].forEach((freq, idx) => {
        const osc = ac.createOscillator();
        const g = ac.createGain();
        const st = t + 0.03 + idx * 0.06;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, st);
        g.gain.setValueAtTime(0.0001, st);
        g.gain.linearRampToValueAtTime(0.065, st + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0008, st + 0.24);
        osc.connect(g);
        g.connect(ac.destination);
        osc.start(st);
        osc.stop(st + 0.25);
      });
      break;

    case 'error':
      triggerWoodTap(ac, t, {
        bodyFreq: 145,
        clickFreq: 540,
        q: 1.4,
        volume: 0.35,
        duration: 0.065,
        pitchDrop: 0.65,
      });
      break;
  }
}
