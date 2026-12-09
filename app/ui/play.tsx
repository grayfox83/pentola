"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BackNavLink } from "./BackNavLink";
import { Line } from "./line";
import type { LineInterface } from "../interfaces/LineInterface";
import type { RoleInterface } from "../interfaces/RoleInterface";
import type { SceneInterface } from "../interfaces/SceneInterface";
import { isScene, type PlayEntry } from "../lib/isScene";
import { lineRoleIds } from "../lib/lineRoleIds";

const LS_KEY_PREFIX = "pentola:play:selectedRoles:";
const LS_STUDY_PREFIX = "pentola:play:studyMode:";

function loadRoleSelection(slug: string, validIds: Set<number>): Set<number> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(LS_KEY_PREFIX + slug);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    const next = new Set<number>();
    for (const x of parsed) {
      if (typeof x === "number" && Number.isInteger(x) && validIds.has(x)) {
        next.add(x);
      }
    }
    return next;
  } catch {
    return new Set();
  }
}

function saveRoleSelection(slug: string, ids: Set<number>) {
  if (typeof window === "undefined") return;
  try {
    const sorted = Array.from(ids).sort((a, b) => a - b);
    window.localStorage.setItem(
      LS_KEY_PREFIX + slug,
      JSON.stringify(sorted),
    );
  } catch {
    /* quota / private mode */
  }
}

function loadStudyMode(slug: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(LS_STUDY_PREFIX + slug) === "1";
  } catch {
    return false;
  }
}

function saveStudyMode(slug: string, on: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LS_STUDY_PREFIX + slug, on ? "1" : "0");
  } catch {
    /* quota / private mode */
  }
}

function lineRoleLabel(ids: number[], roles: Record<number, string>): string {
  return ids.map((id) => roles[id] ?? "—").join(" / ");
}

function groupEntries(entries: PlayEntry[]) {
  const groups: { scene: SceneInterface | null; lines: LineInterface[] }[] = [];
  for (const entry of entries) {
    if (isScene(entry)) {
      groups.push({ scene: entry, lines: [] });
      continue;
    }
    if (groups.length === 0) {
      groups.push({ scene: null, lines: [] });
    }
    groups[groups.length - 1].lines.push(entry);
  }
  return groups;
}

export function Play({
  play,
  playSlug,
}: {
  play: {
    title: string;
    roles: RoleInterface[];
    lines: PlayEntry[];
  };
  /** Slug из URL (`?name=…`); без него выбор в localStorage не сохраняется. */
  playSlug?: string;
}) {
  const validRoleIds = useMemo(
    () => new Set(play.roles.map((r) => r.id)),
    [play.roles],
  );

  const [selectedRoleIds, setSelectedRoleIds] = useState<Set<number>>(() => {
    if (!playSlug) return new Set();
    return loadRoleSelection(playSlug, validRoleIds);
  });
  const [studyMode, setStudyMode] = useState(() =>
    playSlug ? loadStudyMode(playSlug) : false,
  );

  useEffect(() => {
    if (!playSlug) return;
    saveRoleSelection(playSlug, selectedRoleIds);
  }, [playSlug, selectedRoleIds]);

  useEffect(() => {
    if (!playSlug) return;
    saveStudyMode(playSlug, studyMode);
  }, [playSlug, studyMode]);

  const toggleRoleSelection = useCallback((roleId: number) => {
    setSelectedRoleIds((prev) => {
      const next = new Set(prev);
      if (next.has(roleId)) next.delete(roleId);
      else next.add(roleId);
      return next;
    });
  }, []);

  const resetSelection = useCallback(() => {
    setSelectedRoleIds(new Set());
  }, []);

  const roles =
    play.roles?.reduce<Record<number, string>>((acc, role) => {
      acc[role.id] = role.name;
      return acc;
    }, {}) ?? {};

  const lineHighlighted = useCallback(
    (ids: number[]) =>
      ids.length > 0 && ids.some((id) => selectedRoleIds.has(id)),
    [selectedRoleIds],
  );

  return (
    <div className={"flex w-9/10 flex-col justify-center"}>
      <div className="mb-1 ml-3 mr-3 mt-3 flex items-center justify-between gap-3">
        <BackNavLink />
        <label
          className="inline-flex cursor-pointer items-center gap-2 hover:opacity-75"
          title="Скрывает текст выбранных ролей. Клик по реплике показывает её."
        >
          <span className="relative inline-flex h-[26px] w-[26px] shrink-0">
            <input
              type="checkbox"
              className={
                "h-[26px] w-[26px] cursor-pointer appearance-none rounded-md border shadow-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 " +
                (studyMode
                  ? "border-green-800 bg-green-800 hover:bg-green-900"
                  : "border-white/25 bg-black/35 hover:bg-black/50")
              }
              checked={studyMode}
              onChange={(e) => setStudyMode(e.target.checked)}
            />
            {studyMode ? (
              <svg
                viewBox="0 0 24 24"
                aria-hidden
                className="pointer-events-none absolute inset-0 m-auto h-5 w-5 text-white"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M5 13l5 5L20 7" />
              </svg>
            ) : null}
          </span>
          Учить
        </label>
      </div>
      <h1 className={"mb-3 mt-3 flex justify-center p-3 text-2xl"}>
        {play.title}:
      </h1>
      <div className={"roles inline-block"}>
        {play.roles
          .filter((role) => role.name)
          .map((role) => {
            const on = selectedRoleIds.has(role.id);
            return (
              <div
                className={
                  "role inline-block cursor-pointer hover:opacity-75" +
                  (on ? " highlight-role" : "")
                }
                key={role.id}
              >
                <div onClick={() => toggleRoleSelection(role.id)}>
                  [{role.name}]
                </div>
              </div>
            );
          })}
        <div
          className={"role inline-block cursor-pointer hover:opacity-75"}
          onClick={resetSelection}
        >
          [X]
        </div>
      </div>
      <div className={"flex flex-col justify-center"}>
        {groupEntries(play.lines ?? []).map((group, groupIndex) => (
          <section className="play-scene" key={"scene_" + groupIndex}>
            {group.scene ? (
              <header className="play-scene-head">
                <div className="play-scene-index">
                  Сцена {group.scene.scene.n}
                </div>
                {group.scene.scene.title ? (
                  <div className="play-scene-title">{group.scene.scene.title}</div>
                ) : null}
              </header>
            ) : null}
            {group.scene?.action?.map((text, actionIndex) => (
              <div className="play-scene-action" key={"act_" + actionIndex}>
                {text}
              </div>
            ))}
            <div className="play-scene-lines flex flex-col">
              {group.lines.map((line, index) => {
                const ids = lineRoleIds(line);
                return (
                  <Line
                    key={"line_" + groupIndex + "_" + index}
                    roleIds={ids}
                    roleLabel={lineRoleLabel(ids, roles)}
                    line={line.line}
                    highlighted={lineHighlighted(ids)}
                    spoiler={studyMode && lineHighlighted(ids)}
                  />
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
