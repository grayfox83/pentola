"use client";

import { useEffect } from "react";
import { Library } from "../lib/library";

/** Префикс GitHub Pages (`/repo`) или пусто на локальном сервере. */
function siteBase(): string {
  const src =
    document.querySelector("script[src*='/_next/']")?.getAttribute("src") ?? "";
  const marker = src.indexOf("/_next/");
  return marker > 0 ? src.slice(0, marker) : "";
}

function sameOrigin(url: string): boolean {
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * В проде регистрирует service worker и просит его сохранить оболочку и все пьесы.
 * В `next dev` не регистрируется, чтобы не перехватывать горячую перезагрузку.
 */
export function OfflineCache() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    const base = siteBase();
    const origin = window.location.origin;
    const pages = ["/", "/index.html", "/play", "/play.html"].map(
      (path) => origin + base + path,
    );
    const plays = Library().plays.map(
      (play) => `${origin}${base}/plays/${play.filename}.json`,
    );
    const assets = Array.from(
      document.querySelectorAll("script[src], link[href]"),
    )
      .map(
        (el) => el.getAttribute("src") || el.getAttribute("href") || "",
      )
      .filter(Boolean)
      .map((href) => new URL(href, window.location.href).href)
      .filter(sameOrigin);

    const urls = Array.from(new Set([...pages, ...plays, ...assets]));

    let cancelled = false;

    navigator.serviceWorker
      .register(`${base}/sw.js`, { scope: `${base}/`, updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => {
        if (cancelled) return;
        registration.active?.postMessage({ type: "precache", urls });
      })
      .catch(() => {
        /* приватный режим или запрет service worker */
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
