"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildRehearsalCues,
  rehearsalLineId,
  rehearsalSceneId,
  type RehearsalCue,
} from "../lib/buildRehearsalCues";
import type { PlayEntry } from "../lib/isScene";
import type { RoleInterface } from "../interfaces/RoleInterface";
import {
  ensurePiperVoice,
  getPiperStatus,
  getPiperVoiceId,
  isPiperReady,
  piperVoiceLabel,
  preloadPiperVoice,
  unlockPiperAudio,
  cancelPiperSpeech,
  PIPER_VOICE_ID,
  type PiperVoiceId,
} from "../lib/piperTts";
import {
  cancelSpeech,
  hasSpeechSynthesis,
  loadSpeechVoices,
  pickLocalRussianVoice,
  resolveRussianVoice,
  speakRu,
} from "../lib/speechSynthesisRu";

export type RehearsalPhase = "idle" | "speaking" | "waiting" | "paused" | "done";

export type RehearsalFocus =
  | { kind: "scene"; groupIndex: number }
  | { kind: "line"; groupIndex: number; lineIndex: number }
  | null;

function focusFromCue(cue: RehearsalCue): RehearsalFocus {
  if (cue.type === "scene") {
    return { kind: "scene", groupIndex: cue.groupIndex };
  }
  return {
    kind: "line",
    groupIndex: cue.groupIndex,
    lineIndex: cue.lineIndex,
  };
}

function focusDomId(focus: RehearsalFocus): string | null {
  if (!focus) return null;
  if (focus.kind === "scene") return rehearsalSceneId(focus.groupIndex);
  return rehearsalLineId(focus.groupIndex, focus.lineIndex);
}

function findLineCueIndex(
  cues: RehearsalCue[],
  groupIndex: number,
  lineIndex: number,
): number {
  return cues.findIndex(
    (cue) =>
      cue.type !== "scene" &&
      cue.groupIndex === groupIndex &&
      cue.lineIndex === lineIndex,
  );
}

function findSceneCueIndex(cues: RehearsalCue[], groupIndex: number): number {
  return cues.findIndex(
    (cue) => cue.type === "scene" && cue.groupIndex === groupIndex,
  );
}

function piperReadyHint(voiceId: PiperVoiceId): string {
  return `Голос: Piper, ${piperVoiceLabel(voiceId)}.`;
}

export function usePlayRehearsal({
  entries,
  roles,
  selectedRoleIds,
  studyMode,
  setStudyMode,
}: {
  entries: PlayEntry[];
  roles: RoleInterface[];
  selectedRoleIds: Set<number>;
  studyMode: boolean;
  setStudyMode: (on: boolean) => void;
}) {
  const [phase, setPhase] = useState<RehearsalPhase>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [voiceHint, setVoiceHint] = useState<string | null>(null);
  const [focus, setFocus] = useState<RehearsalFocus>(null);
  const [spoilerEpoch, setSpoilerEpoch] = useState(0);
  const [cursorIndex, setCursorIndex] = useState<number | null>(null);

  const phaseRef = useRef<RehearsalPhase>("idle");
  const runTokenRef = useRef(0);
  const cuesRef = useRef<RehearsalCue[]>([]);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const piperReadyRef = useRef(false);
  const usingPiperRef = useRef(false);
  const waitingIndexRef = useRef<number | null>(null);
  const cursorIndexRef = useRef<number | null>(null);
  const fragmentIndexRef = useRef(0);
  const pausePlaceRef = useRef<{ cueIndex: number; fragmentIndex: number } | null>(
    null,
  );
  const selectedRoleIdsRef = useRef(selectedRoleIds);
  const entriesRef = useRef(entries);
  const rolesRef = useRef(roles);

  selectedRoleIdsRef.current = selectedRoleIds;
  entriesRef.current = entries;
  rolesRef.current = roles;

  const setPhaseSafe = useCallback((next: RehearsalPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const setCursor = useCallback((index: number | null) => {
    cursorIndexRef.current = index;
    setCursorIndex(index);
  }, []);

  const halt = useCallback(
    (nextPhase: RehearsalPhase, nextMessage: string | null) => {
      runTokenRef.current += 1;
      waitingIndexRef.current = null;
      fragmentIndexRef.current = 0;
      pausePlaceRef.current = null;
      setCursor(null);
      cancelSpeech();
      setFocus(null);
      setPhaseSafe(nextPhase);
      setMessage(nextMessage);
    },
    [setCursor, setPhaseSafe],
  );

  const stop = useCallback(() => {
    halt("idle", null);
    setSpoilerEpoch((n) => n + 1);
  }, [halt]);

  const runFrom = useCallback(
    async (startIndex: number, startFragment = 0) => {
      const token = runTokenRef.current;
      const cues = cuesRef.current;
      const voice = voiceRef.current;
      if (!voice && !usingPiperRef.current) return;

      for (let i = startIndex; i < cues.length; i += 1) {
        if (token !== runTokenRef.current) return;
        const cue = cues[i];
        setCursor(i);
        setFocus(focusFromCue(cue));

        if (cue.type === "actor") {
          waitingIndexRef.current = i;
          fragmentIndexRef.current = 0;
          setPhaseSafe("waiting");
          setMessage("Ваша реплика. Нажмите спойлер, чтобы продолжить.");
          return;
        }

        setPhaseSafe("speaking");
        setMessage(
          cue.type === "scene"
            ? usingPiperRef.current
              ? "Бот объявляет сцену голосом Piper…"
              : "Бот объявляет сцену…"
            : usingPiperRef.current
              ? "Бот читает голосом Piper…"
              : "Бот читает…",
        );

        const fragments = cue.type === "scene" ? [cue.text] : cue.fragments;
        const cueVoiceId = cue.voiceId;
        const fromFragment = i === startIndex ? startFragment : 0;
        // Реплика из нескольких строк уходит в синтез целиком: пофрагментное
        // чтение давало паузу около секунды между строками.
        const spoken = fragments
          .slice(fromFragment)
          .map((part) => part.trim())
          .filter(Boolean)
          .join(" ");
        if (!spoken) continue;
        if (token !== runTokenRef.current) return;
        fragmentIndexRef.current = fromFragment;
        if (usingPiperRef.current) {
          if (getPiperVoiceId() !== cueVoiceId) {
            cancelPiperSpeech();
          }
          const ok = await ensurePiperVoice(cueVoiceId);
          if (token !== runTokenRef.current) return;
          usingPiperRef.current = ok && isPiperReady();
          piperReadyRef.current = usingPiperRef.current;
          if (usingPiperRef.current) {
            setVoiceHint(piperReadyHint(cueVoiceId));
          }
        }
        const result = await speakRu(spoken, voice);
        if (token !== runTokenRef.current) return;
        if (result === "canceled") {
          halt("idle", null);
          return;
        }
        fragmentIndexRef.current = fragments.length;
      }

      if (token !== runTokenRef.current) return;
      waitingIndexRef.current = null;
      pausePlaceRef.current = null;
      setCursor(null);
      setFocus(null);
      setPhaseSafe("done");
      setMessage("Репетиция закончена.");
    },
    [halt, setCursor, setPhaseSafe],
  );

  const pause = useCallback(() => {
    if (phaseRef.current !== "speaking") return;
    const cueIndex = cursorIndexRef.current;
    if (cueIndex == null) return;
    pausePlaceRef.current = {
      cueIndex,
      fragmentIndex: fragmentIndexRef.current,
    };
    runTokenRef.current += 1;
    cancelSpeech();
    setPhaseSafe("paused");
    setMessage("Пауза. Нажмите «Продолжить», чтобы читать дальше.");
  }, [setPhaseSafe]);

  const resume = useCallback(() => {
    if (phaseRef.current !== "paused") return;
    const place = pausePlaceRef.current;
    if (!place) return;
    pausePlaceRef.current = null;
    runTokenRef.current += 1;
    setPhaseSafe("speaking");
    void runFrom(place.cueIndex, place.fragmentIndex);
  }, [runFrom, setPhaseSafe]);

  const togglePause = useCallback(() => {
    if (phaseRef.current === "speaking") {
      pause();
      return;
    }
    if (phaseRef.current === "paused") {
      resume();
    }
  }, [pause, resume]);

  const seekTo = useCallback(
    (targetIndex: number) => {
      if (
        phaseRef.current !== "speaking" &&
        phaseRef.current !== "waiting" &&
        phaseRef.current !== "paused"
      ) {
        return;
      }
      const current = cursorIndexRef.current;
      if (current == null) return;
      if (targetIndex >= cuesRef.current.length) return;

      let nextIndex = targetIndex;
      if (targetIndex === current) {
        if (phaseRef.current === "waiting") return;
        const cue = cuesRef.current[current];
        if (!cue || cue.type === "actor") return;
        nextIndex = current + 1;
      }

      waitingIndexRef.current = null;
      pausePlaceRef.current = null;
      runTokenRef.current += 1;
      cancelSpeech();

      if (nextIndex >= cuesRef.current.length) {
        setCursor(null);
        setFocus(null);
        setPhaseSafe("done");
        setMessage("Репетиция закончена.");
        return;
      }

      void runFrom(nextIndex);
    },
    [runFrom, setCursor, setPhaseSafe],
  );

  const activateLine = useCallback(
    (groupIndex: number, lineIndex: number) => {
      const index = findLineCueIndex(cuesRef.current, groupIndex, lineIndex);
      if (index < 0) return;
      seekTo(index);
    },
    [seekTo],
  );

  const activateScene = useCallback(
    (groupIndex: number) => {
      const index = findSceneCueIndex(cuesRef.current, groupIndex);
      if (index < 0) return;
      seekTo(index);
    },
    [seekTo],
  );

  const canSeekToLine = useCallback(
    (groupIndex: number, lineIndex: number) => {
      if (phase !== "speaking" && phase !== "waiting" && phase !== "paused") {
        return false;
      }
      if (cursorIndex == null) return false;
      const index = findLineCueIndex(cuesRef.current, groupIndex, lineIndex);
      if (index < 0) return false;
      if (index !== cursorIndex) return true;
      if (phase === "waiting") return false;
      const cue = cuesRef.current[index];
      return Boolean(cue && cue.type !== "actor");
    },
    [cursorIndex, phase],
  );

  const canSeekToScene = useCallback(
    (groupIndex: number) => {
      if (phase !== "speaking" && phase !== "waiting" && phase !== "paused") {
        return false;
      }
      if (cursorIndex == null) return false;
      const index = findSceneCueIndex(cuesRef.current, groupIndex);
      if (index < 0) return false;
      if (index !== cursorIndex) return true;
      return phase !== "waiting";
    },
    [cursorIndex, phase],
  );

  const continueAfterActor = useCallback(
    (groupIndex: number, lineIndex: number) => {
      if (
        phaseRef.current !== "speaking" &&
        phaseRef.current !== "waiting" &&
        phaseRef.current !== "paused"
      ) {
        return;
      }
      const current = cursorIndexRef.current;
      if (current == null) return;

      const index = findLineCueIndex(cuesRef.current, groupIndex, lineIndex);
      if (index < 0) return;

      const cue = cuesRef.current[index];
      if (!cue || cue.type !== "actor") return;

      if (index < current) {
        seekTo(index);
        return;
      }

      if (index === current) {
        if (phaseRef.current !== "waiting") return;
        const waitingIndex = waitingIndexRef.current;
        if (waitingIndex !== current) return;
      }

      waitingIndexRef.current = null;
      pausePlaceRef.current = null;
      runTokenRef.current += 1;
      cancelSpeech();

      const nextIndex = index + 1;
      if (nextIndex >= cuesRef.current.length) {
        setCursor(null);
        setFocus(null);
        setPhaseSafe("done");
        setMessage("Репетиция закончена.");
        return;
      }

      setPhaseSafe("speaking");
      void runFrom(nextIndex);
    },
    [runFrom, seekTo, setCursor, setPhaseSafe],
  );

  const beginWithVoice = useCallback(
    (voice: SpeechSynthesisVoice | null, piper: boolean) => {
      const cues = buildRehearsalCues(
        entriesRef.current,
        selectedRoleIdsRef.current,
        rolesRef.current,
      );
      cuesRef.current = cues;
      voiceRef.current = voice;
      usingPiperRef.current = piper;
      waitingIndexRef.current = null;
      pausePlaceRef.current = null;
      fragmentIndexRef.current = 0;
      setCursor(null);
      runTokenRef.current += 1;
      cancelSpeech();
      setSpoilerEpoch((n) => n + 1);
      setPhaseSafe("speaking");
      setMessage(piper ? "Бот читает голосом Piper…" : "Бот читает…");

      if (cues.length === 0) {
        setFocus(null);
        setPhaseSafe("done");
        setMessage("В пьесе нет реплик для репетиции.");
        return;
      }

      void runFrom(0);
    },
    [runFrom, setCursor, setPhaseSafe],
  );

  const startSystemVoice = useCallback(
    (fallbackNote: string | null) => {
      if (!hasSpeechSynthesis()) {
        setMessage(
          fallbackNote
            ? `${fallbackNote} Этот браузер не поддерживает синтез речи.`
            : "Этот браузер не поддерживает синтез речи.",
        );
        return;
      }

      const begin = (voice: SpeechSynthesisVoice) => {
        if (fallbackNote) setVoiceHint(fallbackNote);
        beginWithVoice(voice, false);
        if (fallbackNote) setMessage(fallbackNote);
      };

      const readyVoice = pickLocalRussianVoice(window.speechSynthesis.getVoices());
      if (readyVoice) {
        begin(readyVoice);
        return;
      }

      // Ожидание списка голосов снимает жест клика; короткий вызов оставляет право говорить.
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));

      void (async () => {
        const voice = await resolveRussianVoice();
        if (!voice) {
          if (!hasSpeechSynthesis()) {
            setMessage("Этот браузер не поддерживает синтез речи.");
            return;
          }
          setMessage(
            window.speechSynthesis.getVoices().length === 0
              ? "Не удалось получить голоса синтеза речи. Нажмите «Репетиция» ещё раз."
              : "Не найден русский голос синтеза речи. Установите русский голос в системе.",
          );
          return;
        }
        begin(voice);
      })();
    },
    [beginWithVoice],
  );

  const start = useCallback(() => {
    setMessage(null);

    if (selectedRoleIdsRef.current.size === 0) {
      setMessage("Выберите роль, чтобы начать репетицию.");
      return;
    }
    if (!studyMode) {
      setStudyMode(true);
    }

    void unlockPiperAudio();

    if (isPiperReady()) {
      piperReadyRef.current = true;
      setVoiceHint(piperReadyHint(getPiperVoiceId()));
      const fallbackVoice = hasSpeechSynthesis()
        ? pickLocalRussianVoice(window.speechSynthesis.getVoices())
        : null;
      beginWithVoice(fallbackVoice, true);
      return;
    }

    if (getPiperStatus() === "failed") {
      startSystemVoice(
        "Голос Piper недоступен, репетиция читает системным голосом.",
      );
      return;
    }

    setMessage("Загружается голос Piper…");
    void (async () => {
      const ok = await preloadPiperVoice((loaded, total) => {
        if (total > 0) {
          const pct = Math.min(100, Math.round((loaded / total) * 100));
          setMessage(`Загружается голос Piper… ${pct}%`);
        }
      });
      if (ok) {
        piperReadyRef.current = true;
        setVoiceHint(piperReadyHint(getPiperVoiceId()));
        const fallbackVoice = hasSpeechSynthesis()
          ? pickLocalRussianVoice(window.speechSynthesis.getVoices())
          : null;
        beginWithVoice(fallbackVoice, true);
        return;
      }
      startSystemVoice(
        "Голос Piper недоступен, репетиция читает системным голосом.",
      );
    })();
  }, [beginWithVoice, setStudyMode, startSystemVoice, studyMode]);

  useEffect(() => {
    if (!hasSpeechSynthesis()) return;
    void loadSpeechVoices();
  }, []);

  useEffect(() => {
    let cancelled = false;
    piperReadyRef.current = false;
    setVoiceHint("Загружается голос Piper…");
    void preloadPiperVoice((loaded, total) => {
      if (cancelled || total <= 0) return;
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      setVoiceHint(`Загружается голос Piper… ${pct}%`);
    }).then((ok) => {
      if (cancelled) return;
      piperReadyRef.current = ok;
      if (ok) {
        setVoiceHint(piperReadyHint(PIPER_VOICE_ID));
        return;
      }
      setVoiceHint(
        "Голос Piper недоступен, запасной вариант — системный синтез.",
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "speaking" && phase !== "waiting" && phase !== "paused") return;
    const id = focusDomId(focus);
    if (!id) return;
    document.getElementById(id)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [focus, phase]);

  useEffect(() => {
    if (phase !== "speaking" || usingPiperRef.current) return;
    const id = window.setInterval(() => {
      if (window.speechSynthesis.speaking) {
        window.speechSynthesis.resume();
      }
    }, 5000);
    return () => window.clearInterval(id);
  }, [phase]);

  const selectedKey = Array.from(selectedRoleIds)
    .sort((a, b) => a - b)
    .join(",");

  useEffect(() => {
    if (phaseRef.current === "idle" || phaseRef.current === "done") return;
    halt("idle", null);
  }, [selectedKey, halt]);

  useEffect(() => {
    return () => {
      runTokenRef.current += 1;
      cancelSpeech();
    };
  }, []);

  const active = phase === "speaking" || phase === "waiting" || phase === "paused";
  const canPause = phase === "speaking" || phase === "paused";

  return {
    phase,
    active,
    canPause,
    message,
    voiceHint,
    focus,
    spoilerEpoch,
    start,
    stop,
    togglePause,
    continueAfterActor,
    activateLine,
    activateScene,
    canSeekToLine,
    canSeekToScene,
  };
}
