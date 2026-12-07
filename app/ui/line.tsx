"use client";

import { useEffect, useState } from "react";

export function Line({
  roleIds,
  roleLabel,
  line,
  highlighted,
  spoiler = false,
}: {
  roleIds: number[];
  roleLabel: string;
  highlighted: boolean;
  spoiler?: boolean;
  line: Array<{
    s: string;
    action?: boolean;
  }>;
}) {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [spoiler]);

  const hidden = spoiler && !revealed;
  const rowClass =
    "play-line flex w-full flex-row p-2" +
    (highlighted ? " highlight-role" : "");

  return (
    <div className={rowClass} data-line-roles={roleIds.join(",")}>
      <div
        className={
          "box-border w-1/4 shrink-0 pr-2 text-left text-sm leading-snug md:w-52 md:pr-3 md:text-base"
        }
      >
        <span className="block break-words">{roleLabel}</span>
      </div>
      <div className={"min-w-0 flex-1 flex flex-col"}>
        {line
          .filter((text) => text.s)
          .map((text, index) => {
            const isSpeech = !text.action;
            const covered = hidden && isSpeech;
            return (
              <span
                key={index}
                role={covered ? "button" : undefined}
                tabIndex={covered ? 0 : undefined}
                aria-label={covered ? "Показать реплику" : undefined}
                aria-expanded={spoiler && isSpeech ? revealed : undefined}
                className={
                  "play-line-text " +
                  (text.action ? "italic play-line-action " : " ") +
                  (covered ? "play-line-spoiler " : "")
                }
                onClick={
                  spoiler && isSpeech
                    ? () => setRevealed((open) => !open)
                    : undefined
                }
                onKeyDown={
                  covered
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setRevealed(true);
                        }
                      }
                    : undefined
                }
              >
                {text.s}
              </span>
            );
          })}
      </div>
    </div>
  );
}
