import type { LineInterface } from "../interfaces/LineInterface";
import type { RoleGender, RoleInterface } from "../interfaces/RoleInterface";
import { isScene, type PlayEntry } from "./isScene";
import { lineRoleIds } from "./lineRoleIds";
import { prepareSpokenFragment } from "./normalizeSpeechRu";
import {
  PIPER_VOICE_ID,
  piperVoiceForGender,
  type PiperVoiceId,
} from "./piperTts";

/**
 * Очередь репетиции. Ремарки (`action`) и сценические ремарки сцены не читаются:
 * бот произносит только заголовки сцен и речевые фрагменты чужих ролей.
 */
export type RehearsalCue =
  | {
      type: "scene";
      groupIndex: number;
      text: string;
      voiceId: PiperVoiceId;
    }
  | {
      type: "bot";
      groupIndex: number;
      lineIndex: number;
      fragments: string[];
      voiceId: PiperVoiceId;
    }
  | {
      type: "actor";
      groupIndex: number;
      lineIndex: number;
    };

export function rehearsalLineId(groupIndex: number, lineIndex: number): string {
  return `play-line-${groupIndex}-${lineIndex}`;
}

export function rehearsalSceneId(groupIndex: number): string {
  return `play-scene-${groupIndex}`;
}

function speechFragments(line: LineInterface): string[] {
  return (line.line ?? [])
    .filter((part) => part.s && !part.action)
    .map((part) => prepareSpokenFragment(part.s))
    .filter(Boolean);
}

function actorOwnsLine(line: LineInterface, selected: Set<number>): boolean {
  const ids = lineRoleIds(line);
  return ids.length > 0 && ids.some((id) => selected.has(id));
}

function roleGenderMap(roles: RoleInterface[]): Map<number, RoleGender> {
  const map = new Map<number, RoleGender>();
  for (const role of roles) {
    if (role.gender === "male" || role.gender === "female") {
      map.set(role.id, role.gender);
    }
  }
  return map;
}

/** Один голос, если все роли реплики одного пола; иначе Руслан. */
export function voiceForLineRoles(
  line: LineInterface,
  genders: Map<number, RoleGender>,
): PiperVoiceId {
  const ids = lineRoleIds(line);
  if (ids.length === 0) return PIPER_VOICE_ID;
  const found = ids.map((id) => genders.get(id) ?? null);
  const first = found[0];
  if (!first || found.some((gender) => gender !== first)) {
    return PIPER_VOICE_ID;
  }
  return piperVoiceForGender(first);
}

export function buildRehearsalCues(
  entries: PlayEntry[],
  selectedRoleIds: Set<number>,
  roles: RoleInterface[] = [],
): RehearsalCue[] {
  const genders = roleGenderMap(roles);
  const cues: RehearsalCue[] = [];
  let groupIndex = -1;
  let lineIndex = 0;
  let inGroup = false;

  const ensureGroup = () => {
    if (!inGroup) {
      groupIndex += 1;
      lineIndex = 0;
      inGroup = true;
    }
  };

  for (const entry of entries ?? []) {
    if (isScene(entry)) {
      groupIndex += 1;
      lineIndex = 0;
      inGroup = true;
      const title = entry.scene.title?.trim();
      const text = title
        ? `Сцена ${entry.scene.n}. ${title}`
        : `Сцена ${entry.scene.n}`;
      cues.push({ type: "scene", groupIndex, text, voiceId: PIPER_VOICE_ID });
      continue;
    }

    ensureGroup();
    const fragments = speechFragments(entry);
    if (actorOwnsLine(entry, selectedRoleIds)) {
      if (fragments.length > 0) {
        cues.push({ type: "actor", groupIndex, lineIndex });
      }
    } else if (fragments.length > 0) {
      cues.push({
        type: "bot",
        groupIndex,
        lineIndex,
        fragments,
        voiceId: voiceForLineRoles(entry, genders),
      });
    }
    lineIndex += 1;
  }

  return cues;
}
