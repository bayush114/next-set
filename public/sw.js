const CACHE = "next-set-shell-v3";
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      await self.clients.claim();
    })(),
  ),
);

function asset(url) {
  return (
    url.origin === self.location.origin &&
    /\.(js|css|svg|woff2)$/.test(url.pathname) &&
    !/^\/(api|signin-with-chatgpt|signout-with-chatgpt|callback)(\/|$)/.test(
      url.pathname,
    )
  );
}

async function warm(urls) {
  const cache = await caches.open(CACHE);
  const assets = [...new Set(urls)].filter((value) => {
    try {
      return asset(new URL(value));
    } catch {
      return false;
    }
  });
  if (!assets.some((url) => new URL(url).pathname.endsWith(".js")))
    return false;
  await Promise.all(
    assets.map(async (url) => {
      if (await cache.match(url)) return;
      const result = await fetch(url);
      if (
        !result.ok ||
        result.redirected ||
        result.headers.get("content-type")?.includes("text/html")
      ) {
        throw Error("Unavailable asset");
      }
      await cache.put(url, result);
    }),
  );
  // Only replace the last usable document once this page's resources are cached.
  const response = await fetch("/", { cache: "no-store" });
  if (
    !response.ok ||
    response.redirected ||
    !(await response.clone().text()).includes('id="next-set-shell"')
  )
    return false;
  await cache.put("/", response);
  for (const key of await caches.keys()) {
    if (key.startsWith("next-set-shell-") && key !== CACHE)
      await caches.delete(key);
  }
  return true;
}

self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_ASSETS") return;
  event.waitUntil(
    warm(event.data.urls)
      .catch(() => false)
      .then((ready) => event.ports[0]?.postMessage({ ready })),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE);
        return (
          (await cache.match("/")) ||
          new Response("Open Next Set online once before using it offline.", {
            status: 503,
          })
        );
      }),
    );
  } else if (asset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const result = await fetch(request);
        if (
          result.ok &&
          !result.redirected &&
          !result.headers.get("content-type")?.includes("text/html")
        ) {
          await cache.put(request, result.clone()).catch(() => {});
        }
        return result;
      })(),
    );
  }
});
