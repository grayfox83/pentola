/** Браузерный Piper: фонемизация espeak-ng и синтез ONNX без своего сервера. */

export const PIPER_VOICE_MALE = "ru_RU-ruslan-medium";
export const PIPER_VOICE_FEMALE = "ru_RU-natasha-medium";
/** Заголовки сцен и реплики без пола читает Руслан. */
export const PIPER_VOICE_ID = PIPER_VOICE_MALE;
export const PIPER_SAMPLE_RATE = 22050;
/** Обычная скорость модели Piper. */
export const PIPER_LENGTH_SCALE = 1;

export const PIPER_VOICES = [
  { id: PIPER_VOICE_MALE, label: "Руслан" },
  { id: PIPER_VOICE_FEMALE, label: "Наташа" },
] as const;

export type PiperVoiceId = (typeof PIPER_VOICES)[number]["id"];

const IDB_NAME = "pentola-piper";
const IDB_STORE = "files";

export function isPiperVoiceId(value: string): value is PiperVoiceId {
  return PIPER_VOICES.some((voice) => voice.id === value);
}

export function piperVoiceLabel(id: PiperVoiceId): string {
  return PIPER_VOICES.find((voice) => voice.id === id)?.label ?? "Руслан";
}

export function piperVoiceForGender(
  gender: "male" | "female" | null | undefined,
): PiperVoiceId {
  return gender === "female" ? PIPER_VOICE_FEMALE : PIPER_VOICE_MALE;
}

function modelFile(id: PiperVoiceId): string {
  return `${id}.onnx`;
}

function configFile(id: PiperVoiceId): string {
  return `${id}.onnx.json`;
}

function modelCacheKey(id: PiperVoiceId): string {
  return `voices/${modelFile(id)}`;
}

function configCacheKey(id: PiperVoiceId): string {
  return `voices/${configFile(id)}`;
}

export type PiperStatus = "idle" | "loading" | "ready" | "failed";

export type PiperDebugState = {
  engine: "piper" | "system" | "loading" | "failed" | "idle";
  status: PiperStatus;
  lastSampleCount: number;
  lastSampleRate: number;
  lastPeak: number;
  lastLengthScale: number;
  lastText: string;
  lastVoiceId: string;
  speaking: boolean;
  error: string | null;
};

type PiperConfig = {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: {
    noise_scale: number;
    length_scale: number;
    noise_w: number;
  };
};

type PiperPhonemizeModule = {
  callMain: (args: string[]) => void;
};

type CreatePiperPhonemize = (opts: {
  print?: (data: string) => void;
  printErr?: (message: string) => void;
  locateFile?: (file: string) => string;
}) => Promise<PiperPhonemizeModule>;

type OrtModule = typeof import("onnxruntime-web/wasm");
type OrtTensor = InstanceType<OrtModule["Tensor"]>;
type OrtSession = InstanceType<OrtModule["InferenceSession"]>;

type ProgressFn = (loaded: number, total: number) => void;

declare global {
  interface Window {
    createPiperPhonemize?: CreatePiperPhonemize;
    __pentolaSpeech?: PiperDebugState;
  }
}

let status: PiperStatus = "idle";
let loadPromise: Promise<boolean> | null = null;
let loadGeneration = 0;
let loadingVoiceId: PiperVoiceId | null = null;
let currentVoiceId: PiperVoiceId = PIPER_VOICE_ID;
let loadedVoiceId: PiperVoiceId | null = null;
let lastError: string | null = null;
let ortMod: OrtModule | null = null;
let session: OrtSession | null = null;
let config: PiperConfig | null = null;
let audioCtx: AudioContext | null = null;
let currentSource: AudioBufferSourceNode | null = null;
let speakGeneration = 0;
let speaking = false;
let lastSampleCount = 0;
let lastSampleRate = 0;
let lastPeak = 0;
let lastLengthScale = PIPER_LENGTH_SCALE;
let lastText = "";
let lastVoiceId = "";
let phonemizeChain: Promise<unknown> = Promise.resolve();
const voiceCache = new Map<
  PiperVoiceId,
  { session: OrtSession; config: PiperConfig }
>();

function publishDebug(engine?: PiperDebugState["engine"]) {
  if (typeof window === "undefined") return;
  const nextEngine =
    engine ??
    (status === "ready"
      ? "piper"
      : status === "loading"
        ? "loading"
        : status === "failed"
          ? "failed"
          : "idle");
  window.__pentolaSpeech = {
    engine: nextEngine,
    status,
    lastSampleCount,
    lastSampleRate,
    lastPeak,
    lastLengthScale,
    lastText,
    lastVoiceId,
    speaking,
    error: lastError,
  };
}

function assetUrl(path: string): string {
  return new URL(path, window.location.href).href;
}

function loadScript(src: string): Promise<void> {
  const existing = document.querySelector(`script[data-pentola-src="${src}"]`);
  if (existing) {
    if (window.createPiperPhonemize) return Promise.resolve();
    return new Promise((resolve, reject) => {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Не удалось загрузить фонемизатор Piper.")),
        { once: true },
      );
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.pentolaSrc = src;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error("Не удалось загрузить фонемизатор Piper."));
    document.head.appendChild(script);
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB"));
  });
}

async function idbGet(key: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const request = tx.objectStore(IDB_STORE).get(key);
      request.onsuccess = () => {
        const value = request.result;
        resolve(value instanceof ArrayBuffer ? value : null);
      };
      request.onerror = () => reject(request.error ?? new Error("IndexedDB"));
    });
  } catch {
    return null;
  }
}

async function idbSet(key: string, value: ArrayBuffer): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB"));
      tx.objectStore(IDB_STORE).put(value, key);
    });
  } catch {
    /* квота или приватный режим: повторная загрузка допустима */
  }
}

async function fetchBuffer(
  url: string,
  onProgress?: ProgressFn,
): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Не удалось скачать ${url}: ${response.status}`);
  }
  const total = Number(response.headers.get("content-length") || 0);
  if (!response.body || !onProgress) {
    const buffer = await response.arrayBuffer();
    onProgress?.(buffer.byteLength, total || buffer.byteLength);
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total || loaded);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

async function loadCachedBuffer(
  cacheKey: string,
  url: string,
  onProgress?: ProgressFn,
): Promise<ArrayBuffer> {
  const cached = await idbGet(cacheKey);
  if (cached && cached.byteLength > 0) {
    onProgress?.(cached.byteLength, cached.byteLength);
    return cached;
  }
  const fresh = await fetchBuffer(url, onProgress);
  await idbSet(cacheKey, fresh.slice(0));
  return fresh;
}

async function getOrt(): Promise<OrtModule> {
  if (ortMod) return ortMod;
  const imported = (await import("onnxruntime-web/wasm")) as OrtModule & {
    default?: OrtModule;
  };
  const ort = imported.env ? imported : (imported.default as OrtModule);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const prefix = assetUrl("ort/");
  ort.env.wasm.wasmPaths = prefix;
  ortMod = ort;
  return ort;
}

async function getPhonemizeFactory(): Promise<CreatePiperPhonemize> {
  if (window.createPiperPhonemize) return window.createPiperPhonemize;
  await loadScript(assetUrl("piper/piper_phonemize.js"));
  if (!window.createPiperPhonemize) {
    throw new Error("Фонемизатор Piper не инициализировался.");
  }
  return window.createPiperPhonemize;
}

function parsePhonemeIds(raw: string): number[] {
  const parsed = JSON.parse(raw) as { phoneme_ids?: unknown };
  if (!Array.isArray(parsed.phoneme_ids)) return [];
  return parsed.phoneme_ids.map((value) => Number(value));
}

async function phonemize(text: string, voice: string): Promise<number[]> {
  const run = async () => {
    const factory = await getPhonemizeFactory();
    const ids: number[] = [];
    const phonemizer = await factory({
      print: (data) => {
        ids.push(...parsePhonemeIds(data));
      },
      printErr: (message) => {
        if (message) console.warn(message);
      },
      locateFile: (file) => {
        if (file.endsWith(".wasm")) return assetUrl("piper/piper_phonemize.wasm");
        if (file.endsWith(".data")) return assetUrl("piper/piper_phonemize.data");
        return assetUrl(`piper/${file}`);
      },
    });
    phonemizer.callMain([
      "-l",
      voice,
      "--input",
      JSON.stringify([{ text: text.trim() }]),
      "--espeak_data",
      "/espeak-ng-data",
    ]);
    return ids;
  };

  const pending = phonemizeChain.then(run, run);
  phonemizeChain = pending.then(
    () => undefined,
    () => undefined,
  );
  return pending;
}

function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.abs(samples[i] ?? 0);
    if (value > peak) peak = value;
  }
  return peak;
}

async function ensureAudioContext(): Promise<AudioContext> {
  if (!audioCtx) {
    audioCtx = new AudioContext();
  }
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }
  return audioCtx;
}

export function getPiperStatus(): PiperStatus {
  return status;
}

export function getPiperVoiceId(): PiperVoiceId {
  return currentVoiceId;
}

function activateCachedVoice(id: PiperVoiceId): boolean {
  const cached = voiceCache.get(id);
  if (!cached) return false;
  session = cached.session;
  config = cached.config;
  loadedVoiceId = id;
  status = "ready";
  lastError = null;
  publishDebug("piper");
  return true;
}

export function setPiperVoiceId(id: PiperVoiceId): void {
  if (!isPiperVoiceId(id) || currentVoiceId === id) return;
  currentVoiceId = id;
  lastError = null;
  if (activateCachedVoice(id)) return;
  session = null;
  config = null;
  loadedVoiceId = null;
  status = "idle";
  publishDebug("idle");
}

export function isPiperReady(): boolean {
  return (
    status === "ready" &&
    session !== null &&
    config !== null &&
    loadedVoiceId === currentVoiceId
  );
}

export function getPiperError(): string | null {
  return lastError;
}

export async function unlockPiperAudio(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await ensureAudioContext();
  } catch {
    /* автозапуск может подождать следующего жеста */
  }
}

export function cancelPiperSpeech(): void {
  speakGeneration += 1;
  speaking = false;
  if (currentSource) {
    try {
      currentSource.stop();
    } catch {
      /* уже остановлен */
    }
    currentSource.disconnect();
    currentSource = null;
  }
  publishDebug(status === "ready" ? "piper" : undefined);
}

function releaseSession(target: OrtSession | null) {
  if (!target) return;
  const releasable = target as OrtSession & { release?: () => Promise<void> };
  if (typeof releasable.release === "function") {
    void releasable.release();
  }
}

export async function ensurePiperVoice(
  id: PiperVoiceId,
  onProgress?: ProgressFn,
): Promise<boolean> {
  setPiperVoiceId(id);
  return preloadPiperVoice(onProgress);
}

export async function preloadPiperVoice(
  onProgress?: ProgressFn,
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const voiceId = currentVoiceId;
  if (isPiperReady()) return true;
  if (activateCachedVoice(voiceId)) return true;
  if (loadPromise && loadingVoiceId === voiceId) return loadPromise;

  const generation = ++loadGeneration;
  loadingVoiceId = voiceId;
  status = "loading";
  lastError = null;
  publishDebug("loading");

  loadPromise = (async () => {
    try {
      const configBuffer = await loadCachedBuffer(
        configCacheKey(voiceId),
        assetUrl(`voices/${configFile(voiceId)}`),
      );
      const loadedConfig = JSON.parse(
        new TextDecoder().decode(configBuffer),
      ) as PiperConfig;
      const modelBuffer = await loadCachedBuffer(
        modelCacheKey(voiceId),
        assetUrl(`voices/${modelFile(voiceId)}`),
        onProgress,
      );
      if (modelBuffer.byteLength < 1_000_000) {
        throw new Error("Файл модели Piper слишком короткий.");
      }

      await getPhonemizeFactory();
      const ort = await getOrt();
      const nextSession = await ort.InferenceSession.create(
        new Uint8Array(modelBuffer),
      );
      if (generation !== loadGeneration || currentVoiceId !== voiceId) {
        const cached = voiceCache.get(voiceId);
        if (!cached) {
          voiceCache.set(voiceId, { session: nextSession, config: loadedConfig });
        } else if (cached.session !== nextSession) {
          releaseSession(nextSession);
        }
        return isPiperReady();
      }
      const previousCached = voiceCache.get(voiceId);
      if (previousCached && previousCached.session !== nextSession) {
        releaseSession(previousCached.session);
      }
      voiceCache.set(voiceId, { session: nextSession, config: loadedConfig });
      session = nextSession;
      config = loadedConfig;
      loadedVoiceId = voiceId;
      status = "ready";
      publishDebug("piper");
      return true;
    } catch (error) {
      if (generation !== loadGeneration || currentVoiceId !== voiceId) {
        return isPiperReady();
      }
      const cached = voiceCache.get(voiceId);
      if (cached) {
        releaseSession(cached.session);
        voiceCache.delete(voiceId);
      }
      session = null;
      config = null;
      loadedVoiceId = null;
      status = "failed";
      lastError = error instanceof Error ? error.message : String(error);
      publishDebug("failed");
      loadPromise = null;
      loadingVoiceId = null;
      return false;
    }
  })();

  return loadPromise;
}

async function synthesize(text: string): Promise<Float32Array> {
  const activeSession = session;
  const activeConfig = config;
  if (!activeSession || !activeConfig || !ortMod) {
    throw new Error("Piper ещё не готов.");
  }
  lastText = text;
  lastVoiceId = loadedVoiceId ?? currentVoiceId;
  const ids = await phonemize(text, activeConfig.espeak.voice);
  if (ids.length === 0) {
    throw new Error("Piper не получил фонемы.");
  }

  const ort = ortMod;
  const feeds: Record<string, OrtTensor> = {
    input: new ort.Tensor(
      "int64",
      BigInt64Array.from(ids, (value) => BigInt(value)),
      [1, ids.length],
    ),
    input_lengths: new ort.Tensor(
      "int64",
      BigInt64Array.from([BigInt(ids.length)]),
      [1],
    ),
    scales: new ort.Tensor(
      "float32",
      Float32Array.from([
        activeConfig.inference.noise_scale,
        PIPER_LENGTH_SCALE,
        activeConfig.inference.noise_w,
      ]),
      [3],
    ),
  };

  const output = await activeSession.run(feeds);
  const tensor = output.output ?? output[Object.keys(output)[0] ?? ""];
  if (!tensor) {
    throw new Error("Piper не вернул аудио.");
  }
  const data = tensor.data;
  const samples =
    data instanceof Float32Array ? data : Float32Array.from(data as ArrayLike<number>);
  lastSampleCount = samples.length;
  lastSampleRate = activeConfig.audio.sample_rate || PIPER_SAMPLE_RATE;
  lastPeak = peakOf(samples);
  lastLengthScale = PIPER_LENGTH_SCALE;
  lastVoiceId = loadedVoiceId ?? currentVoiceId;
  publishDebug("piper");
  return samples;
}

export async function speakPiper(
  text: string,
): Promise<"ended" | "canceled"> {
  const generation = speakGeneration;
  const trimmed = text.trim();
  if (!trimmed) return "ended";

  const ready = await preloadPiperVoice();
  if (!ready || !isPiperReady()) {
    throw new Error(lastError ?? "Piper ещё не готов.");
  }
  if (generation !== speakGeneration) return "canceled";

  const samples = await synthesize(trimmed);
  if (generation !== speakGeneration) return "canceled";
  if (samples.length === 0) {
    throw new Error("Piper вернул пустой аудиобуфер.");
  }

  const ctx = await ensureAudioContext();
  if (generation !== speakGeneration) return "canceled";

  const sampleRate = config?.audio.sample_rate || PIPER_SAMPLE_RATE;
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);

  return await new Promise((resolve) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    currentSource = source;
    speaking = true;
    publishDebug("piper");

    let settled = false;
    const settle = (reason: "ended" | "canceled") => {
      if (settled) return;
      settled = true;
      if (currentSource === source) currentSource = null;
      speaking = false;
      publishDebug("piper");
      resolve(reason);
    };

    source.onended = () => {
      settle(generation !== speakGeneration ? "canceled" : "ended");
    };
    source.start();
  });
}

publishDebug();
