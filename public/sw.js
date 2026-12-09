/* Кэш оболочки сайта и пьес. После одного визита с сетью страницы открываются офлайн. */
const CACHE = "pentola-offline-v1";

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

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const key = cacheKey(request);
  try {
    const fresh = await fetch(request.url, {
      cache: "reload",
      credentials: "same-origin",
      redirect: "follow",
    });
    if (fresh.ok) {
      try {
        await cache.put(key, fresh.clone());
      } catch {
        /* см. cacheFirst */
      }
    }
    return fresh;
  } catch (error) {
    const hit = (await cache.match(key)) || (await cache.match(request));
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (isHashedStatic(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(networkFirst(request));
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
