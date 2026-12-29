/* Кэш оболочки и пьес.
 * Текст пьесы при сети берётся свежим; кэш — если сети нет или она не успела ответить.
 * Оболочка открывается из кэша сразу, а новая версия сохраняется вместе со своими файлами. */
const CACHE = "pentola-offline-v1";
const FRESH_WAIT_MS = 1500;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
      );
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable();
      }
      await self.clients.claim();
    })(),
  );
});

function isPlayJson(url) {
  return /\/plays\/[a-z]+\.json$/.test(url.pathname);
}

function isHashedStatic(url) {
  return url.pathname.includes("/_next/static/");
}

/** Модель и WASM голоса: после первой загрузки отдаём из кэша, без повторной сети. */
function isVoiceAsset(url) {
  return /\/(?:voices|piper|ort)\//.test(url.pathname);
}

/** Ключ без ?t= и без query у навигации: одна копия на пьесу и на страницу. */
function cacheKey(request) {
  const url = new URL(request.url);
  if (isPlayJson(url) || request.mode === "navigate") {
    url.search = "";
    return url.href;
  }
  return request;
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh.ok) {
    try {
      await cache.put(request, fresh.clone());
    } catch {
      /* ответ нельзя положить в Cache Storage */
    }
  }
  return fresh;
}

async function put(cache, key, response) {
  try {
    await cache.put(key, response);
    return true;
  } catch {
    return false;
  }
}

/** Новая оболочка не подменяет старую, пока её скрипты и стили не лежат в кэше. */
async function warmHtmlAssets(cache, html, baseUrl) {
  const assets = [];
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const raw = match[1];
    if (!raw || raw.startsWith("data:")) continue;
    const asset = new URL(raw, baseUrl);
    if (asset.origin !== self.location.origin) continue;
    if (!asset.pathname.includes("/_next/")) continue;
    assets.push(asset.href);
  }

  const results = await Promise.all(
    assets.map(async (assetUrl) => {
      if (await cache.match(assetUrl)) return true;
      try {
        const response = await fetch(assetUrl);
        if (!response.ok) return false;
        const type = response.headers.get("content-type") || "";
        if (type.includes("text/css") || assetUrl.endsWith(".css")) {
          const css = await response.clone().text();
          const stored = await put(cache, assetUrl, response);
          const fonts = [];
          for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
            const raw = match[2];
            if (!raw || raw.startsWith("data:")) continue;
            fonts.push(new URL(raw, assetUrl).href);
          }
          const fontResults = await Promise.all(
            fonts.map(async (fontUrl) => {
              if (await cache.match(fontUrl)) return true;
              try {
                const font = await fetch(fontUrl);
                return font.ok && (await put(cache, fontUrl, font));
              } catch {
                return false;
              }
            }),
          );
          return stored && fontResults.every(Boolean);
        }
        return put(cache, assetUrl, response);
      } catch {
        return false;
      }
    }),
  );
  return results.every(Boolean);
}

/** Сеть без HTTP-кэша. Ответ пишется в Cache Storage. */
function revalidate(request, preloadPromise) {
  return (async () => {
    let fresh = null;
    try {
      if (preloadPromise) fresh = await preloadPromise;
    } catch {
      fresh = null;
    }
    if (!fresh) {
      try {
        fresh = await fetch(request.url, {
          cache: "reload",
          credentials: "same-origin",
          redirect: "follow",
        });
      } catch {
        return null;
      }
    }
    if (!fresh) return null;
    if (!fresh.ok) return fresh;

    const cache = await caches.open(CACHE);
    const type = fresh.headers.get("content-type") || "";
    const html =
      request.mode === "navigate" || type.includes("text/html")
        ? await fresh.clone().text()
        : "";
    if (html) {
      const ready = await warmHtmlAssets(cache, html, fresh.url || request.url);
      if (!ready) return fresh;
    }
    await put(cache, cacheKey(request), fresh.clone());
    return fresh;
  })();
}

function offlineBody() {
  return new Response("Нет сети и нет сохранённой копии.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** Пьеса при сети ждёт свежий файл. Оболочка сразу берётся из кэша. */
function freshOrCached(request, pending) {
  return (async () => {
    const cache = await caches.open(CACHE);
    const key = cacheKey(request);
    const hit = (await cache.match(key)) || (await cache.match(request));
    const url = new URL(request.url);
    const wantFresh = isPlayJson(url) && self.navigator.onLine;

    if (hit && !wantFresh) return hit;

    if (hit && wantFresh) {
      const raced = await Promise.race([
        pending,
        new Promise((resolve) => setTimeout(() => resolve(null), FRESH_WAIT_MS)),
      ]);
      if (raced) return raced;
      return hit;
    }

    const fresh = await pending;
    if (fresh) return fresh;
    return offlineBody();
  })();
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isHashedStatic(url) || isVoiceAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  const pending = revalidate(
    request,
    request.mode === "navigate" ? event.preloadResponse : null,
  );
  event.waitUntil(pending.then(() => {}));
  event.respondWith(freshOrCached(request, pending));
});

function isSameOriginHttp(url) {
  try {
    const parsed = new URL(url, self.location.origin);
    return parsed.origin === self.location.origin && parsed.protocol.startsWith("http");
  } catch {
    return false;
  }
}

async function precache(urls) {
  const cache = await caches.open(CACHE);
  const queue = urls.filter(isSameOriginHttp);
  const seen = new Set();

  while (queue.length) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);

    try {
      const fresh = await fetch(url, {
        cache: "reload",
        credentials: "same-origin",
        redirect: "follow",
      });
      if (!fresh.ok) continue;
      const stored = fresh.clone();
      const keyUrl = new URL(url);
      if (isPlayJson(keyUrl)) keyUrl.search = "";
      try {
        await cache.put(keyUrl.href, stored);
      } catch {
        continue;
      }

      const type = fresh.headers.get("content-type") || "";
      if (!type.includes("text/css") && !keyUrl.pathname.endsWith(".css")) continue;
      const css = await fresh.text();
      for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const asset = match[2];
        if (!asset || asset.startsWith("data:")) continue;
        queue.push(new URL(asset, url).href);
      }
    } catch {
      /* сеть пропала в середине прогрева */
    }
  }
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "precache" || !Array.isArray(data.urls)) return;
  event.waitUntil(precache(data.urls));
});
