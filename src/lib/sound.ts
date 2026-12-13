/**
 * Real studio-recorded acoustic wooden chess sounds (Lichess Standard pack:
 * Move.mp3, Capture.mp3, Confirmation.mp3, Error.mp3) decoded into Web Audio API
 * AudioBuffers for zero-latency playback. Strictly acoustic wood — zero harsh alarms.
 */

export type ChessSoundKind =
  | 'move'
  | 'capture'
  | 'check'
  | 'checkmate'
  | 'castle'
  | 'success'
  | 'error';

const SOUND_FILES: Record<'move' | 'capture' | 'success' | 'error', string> = {
  move: 'sounds/Move.mp3',
  capture: 'sounds/Capture.mp3',
  success: 'sounds/Confirmation.mp3',
  error: 'sounds/Error.mp3',
};

let audioCtx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer>();
const loadingPromises = new Map<string, Promise<AudioBuffer | null>>();
let soundEnabledFlag = true;

export function setSoundEnabled(enabled: boolean) {
  soundEnabledFlag = enabled;
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

async function loadBuffer(key: keyof typeof SOUND_FILES): Promise<AudioBuffer | null> {
  const existing = buffers.get(key);
  if (existing) return existing;

  const inflight = loadingPromises.get(key);
  if (inflight) return inflight;

  const p = (async () => {
    try {
      const ac = getContext();
      if (!ac) return null;
      const url = new URL(SOUND_FILES[key], document.baseURI).toString();
      const res = await fetch(url);
      if (!res.ok) return null;
      const arrayBuf = await res.arrayBuffer();
      const decoded = await ac.decodeAudioData(arrayBuf.slice(0));
      buffers.set(key, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      loadingPromises.delete(key);
    }
  })();

  loadingPromises.set(key, p);
  return p;
}

export function preloadChessSounds(): void {
  if (typeof window === 'undefined') return;
  (Object.keys(SOUND_FILES) as Array<keyof typeof SOUND_FILES>).forEach((k) => {
    loadBuffer(k).catch(() => {});
  });
}

function playDecoded(
  key: keyof typeof SOUND_FILES,
  opts?: { volume?: number; delaySec?: number; rate?: number }
) {
  const ac = getContext();
  if (!ac) return;
  const volume = opts?.volume ?? 0.78;
  const delaySec = opts?.delaySec ?? 0;
  const rate = opts?.rate ?? 1;

  const trigger = (buf: AudioBuffer | null) => {
    if (!buf) return;
    try {
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const gain = ac.createGain();
      gain.gain.value = volume;
      src.connect(gain);
      gain.connect(ac.destination);
      src.start(ac.currentTime + delaySec);
    } catch {
      // ignore playback error
    }
  };

  const cached = buffers.get(key);
  if (cached) {
    trigger(cached);
  } else {
    loadBuffer(key).then(trigger);
  }
}

export function playChessSound(
  kind: ChessSoundKind = 'move',
  opts?: { soft?: boolean }
): void {
  if (!soundEnabledFlag) return;
  const volScale = opts?.soft ? 0.52 : 1.0;

  switch (kind) {
    case 'move':
      playDecoded('move', { volume: 0.78 * volScale, rate: 0.98 + Math.random() * 0.04 });
      break;
    case 'capture':
      playDecoded('capture', { volume: 0.85 * volScale, rate: 0.98 + Math.random() * 0.04 });
      break;
    case 'castle':
      // Authentic double acoustic wooden move tap for king + rook
      playDecoded('move', { volume: 0.72 * volScale, delaySec: 0, rate: 0.97 });
      playDecoded('move', { volume: 0.82 * volScale, delaySec: 0.09, rate: 1.03 });
      break;
    case 'check':
      // Crisp, firm wooden piece strike (pure wood, slightly sharper transient)
      playDecoded('capture', { volume: 0.84 * volScale, delaySec: 0, rate: 1.2 });
      playDecoded('move', { volume: 0.52 * volScale, delaySec: 0.036, rate: 1.32 });
      break;
    case 'checkmate':
      // Firm decisive double wood clack + subtle calm warm confirmation
      playDecoded('capture', { volume: 0.9 * volScale, delaySec: 0, rate: 1.15 });
      playDecoded('move', { volume: 0.65 * volScale, delaySec: 0.045, rate: 1.26 });
      playDecoded('success', { volume: 0.44 * volScale, delaySec: 0.14, rate: 0.96 });
      break;
    case 'success':
      playDecoded('success', { volume: 0.6 * volScale });
      break;
    case 'error':
      playDecoded('error', { volume: 0.55 * volScale });
      break;
  }
}
