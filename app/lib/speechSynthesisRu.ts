import { normalizeSpeechRu } from "./normalizeSpeechRu";
import {
  cancelPiperSpeech,
  getPiperStatus,
  isPiperReady,
  preloadPiperVoice,
  speakPiper,
} from "./piperTts";

const VOICE_WAIT_MS = 2000;

export function hasSpeechSynthesis(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.speechSynthesis !== "undefined" &&
    typeof window.SpeechSynthesisUtterance !== "undefined"
  );
}

function isRussianLang(lang: string): boolean {
  return lang.toLowerCase().replace("_", "-").startsWith("ru");
}

function russianVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return voices.filter((voice) => isRussianLang(voice.lang));
}

/** Локальный русский голос, если он уже есть в списке. */
export function pickLocalRussianVoice(
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  return russianVoices(voices).find((voice) => voice.localService) ?? null;
}

/** Сначала локальный русский голос, иначе любой с `lang`, начинающимся с `ru`. */
export function pickRussianVoice(
  voices: SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const russian = russianVoices(voices);
  return russian.find((voice) => voice.localService) ?? russian[0] ?? null;
}

export function loadSpeechVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!hasSpeechSynthesis()) return Promise.resolve([]);
  const synth = window.speechSynthesis;
  const ready = synth.getVoices();
  if (ready.length > 0) return Promise.resolve(ready);

  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      synth.removeEventListener("voiceschanged", finish);
      window.clearTimeout(timer);
      resolve(synth.getVoices());
    };
    const timer = window.setTimeout(finish, VOICE_WAIT_MS);
    synth.addEventListener("voiceschanged", finish);
    window.setTimeout(() => {
      if (synth.getVoices().length > 0) finish();
    }, 50);
  });
}

export async function resolveRussianVoice(): Promise<SpeechSynthesisVoice | null> {
  if (!hasSpeechSynthesis()) return null;
  const immediate = pickLocalRussianVoice(window.speechSynthesis.getVoices());
  if (immediate) return immediate;
  const voices = await loadSpeechVoices();
  return pickRussianVoice(voices);
}

export function cancelSpeech(): void {
  cancelPiperSpeech();
  if (!hasSpeechSynthesis()) return;
  window.speechSynthesis.cancel();
}

function speakWithVoice(
  text: string,
  voice: SpeechSynthesisVoice,
): Promise<"ended" | "canceled"> {
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ru-RU";
    utterance.voice = voice;
    utterance.rate = 1.5;
    let settled = false;
    const settle = (reason: "ended" | "canceled") => {
      if (settled) return;
      settled = true;
      resolve(reason);
    };
    utterance.onend = () => settle("ended");
    utterance.onerror = (event) => {
      if (event.error === "canceled" || event.error === "interrupted") {
        settle("canceled");
        return;
      }
      settle("ended");
    };
    window.speechSynthesis.speak(utterance);
  });
}

export async function speakRu(
  text: string,
  voice: SpeechSynthesisVoice | null,
): Promise<"ended" | "canceled"> {
  const spoken = normalizeSpeechRu(text).trim();
  if (!spoken) return "ended";
  if (
    isPiperReady() ||
    getPiperStatus() === "loading" ||
    getPiperStatus() === "idle"
  ) {
    try {
      const ready = isPiperReady() || (await preloadPiperVoice());
      if (ready && isPiperReady()) {
        if (typeof window !== "undefined" && window.__pentolaSpeech) {
          window.__pentolaSpeech.engine = "piper";
        }
        return await speakPiper(spoken);
      }
    } catch {
      cancelPiperSpeech();
    }
  }

  if (typeof window !== "undefined" && window.__pentolaSpeech) {
    window.__pentolaSpeech.engine = "system";
  }
  if (!voice || !hasSpeechSynthesis()) return "ended";
  return speakWithVoice(spoken, voice);
}
