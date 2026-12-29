"use client";

import { useEffect, useState } from "react";

export function Line({
  id,
  roleIds,
  roleLabel,
  line,
  highlighted,
  spoiler = false,
  spoilerEpoch = 0,
  rehearsalCurrent = false,
  rehearsalWaiting = false,
  rehearsalSeekable = false,
  onSpoilerReveal,
  onRehearsalActivate,
}: {
  id?: string;
  roleIds: number[];
  roleLabel: string;
  highlighted: boolean;
  spoiler?: boolean;
  spoilerEpoch?: number;
  rehearsalCurrent?: boolean;
  rehearsalWaiting?: boolean;
  rehearsalSeekable?: boolean;
  onSpoilerReveal?: () => void;
  onRehearsalActivate?: () => void;
  line: Array<{
    s: string;
    action?: boolean;
  }>;
}) {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [spoiler, spoilerEpoch]);

  const hidden = spoiler && !revealed;
  const rowClass =
    "play-line flex w-full flex-row p-2" +
    (highlighted ? " highlight-role" : "") +
    (rehearsalCurrent ? " play-line-rehearsal" : "") +
    (rehearsalSeekable ? " play-line-rehearsal-seek" : "");

  const rehearsalSpoilerContinues = rehearsalWaiting || rehearsalSeekable;

  const revealFromSpoiler = (open: boolean) => {
    setRevealed(open);
  };

  const continueFromActorSpoiler = () => {
    setRevealed(true);
    onSpoilerReveal?.();
  };

  const activateRehearsal = () => {
    if (!rehearsalSeekable) return;
    onRehearsalActivate?.();
  };

  return (
    <div
      id={id}
      className={rowClass}
      data-line-roles={roleIds.join(",")}
      onClick={rehearsalSeekable ? activateRehearsal : undefined}
    >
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
            const speechClick = () => {
              if (spoiler && isSpeech && rehearsalSpoilerContinues) {
                continueFromActorSpoiler();
                return;
              }
              if (rehearsalSeekable) return;
              if (spoiler && isSpeech) {
                revealFromSpoiler(!revealed);
              }
            };
            return (
              <span
                key={index}
                role={covered || rehearsalSeekable ? "button" : undefined}
                tabIndex={covered || rehearsalSeekable ? 0 : undefined}
                aria-label={
                  covered && rehearsalSpoilerContinues
                    ? "Показать реплику и продолжить репетицию"
                    : rehearsalSeekable
                      ? "Перейти к этой реплике репетиции"
                      : covered
                        ? "Показать реплику"
                        : undefined
                }
                aria-expanded={spoiler && isSpeech ? revealed : undefined}
                className={
                  "play-line-text " +
                  (text.action ? "italic play-line-action " : " ") +
                  (covered ? "play-line-spoiler " : "")
                }
                onClick={
                  (spoiler && isSpeech) || rehearsalSeekable
                    ? (event) => {
                        if (spoiler && isSpeech && rehearsalSpoilerContinues) {
                          event.stopPropagation();
                          speechClick();
                          return;
                        }
                        if (rehearsalSeekable) {
                          return;
                        }
                        speechClick();
                      }
                    : undefined
                }
                onKeyDown={
                  covered || rehearsalSeekable
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          if (spoiler && isSpeech && rehearsalSpoilerContinues) {
                            continueFromActorSpoiler();
                            return;
                          }
                          if (rehearsalSeekable) {
                            activateRehearsal();
                            return;
                          }
                          if (covered) revealFromSpoiler(true);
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
