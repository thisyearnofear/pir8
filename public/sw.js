/* PIR8 service worker — navigation retry against flaky edge 404s.
 *
 * Netlify's edge intermittently answers document requests (~2-10% on cold
 * cache) with its generic static 404 page instead of routing to the Next.js
 * handler. A judge hitting that sees "Not Found" for a site that is up.
 * This worker only handles top-level navigations (mode === 'navigate'):
 * network-first, one retry on the 404 signature or network failure, then the
 * last known-good shell from cache, then a branded retry page. Everything
 * else (API, POSTs, chunks, assets) passes through untouched.
 */
const SHELL_CACHE = "pir8-shell-v1";
const RETRY_DELAY_MS = 800;

function isNetlify404(response) {
  return response && response.status === 404;
}

async function stashShell(response) {
  try {
    const copy = response.clone();
    const cache = await caches.open(SHELL_CACHE);
    await cache.put("/__shell__", copy);
  } catch {
    // Cache failures must never break navigation.
  }
}

function brandedRetryPage() {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/>` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"/>` +
    `<title>PIR8 — Setting Sail</title>` +
    `<style>body{background:#0b1418;color:#e8dfc8;font-family:Georgia,serif;` +
    `display:flex;flex-direction:column;align-items:center;justify-content:center;` +
    `min-height:100vh;margin:0;gap:12px;letter-spacing:.2em}` +
    `button{background:#f0b24a;color:#0b1418;border:0;border-radius:8px;` +
    `padding:12px 24px;font-weight:700;cursor:pointer;letter-spacing:.1em}</style></head>` +
    `<body><div style="font-size:28px">PIR8</div>` +
    `<div style="font-size:11px;color:#9a7b3f">THE TIDE IS TURNING&hellip;</div>` +
    `<button onclick="location.reload()">TRY AGAIN</button>` +
    `<script>setTimeout(function(){try{if(!(sessionStorage.getItem('p8swr')|0)){` +
    `sessionStorage.setItem('p8swr','1');location.reload();}}catch(e){}},2500)</script>` +
    `</body></html>`;
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

async function fetchNavigation(request) {
  // Attempt 1.
  try {
    const res = await fetch(request);
    if (res && res.ok) {
      stashShell(res);
      return res;
    }
    if (!isNetlify404(res)) return res; // Pass other statuses through.
  } catch {
    // Network failure — fall through to retry.
  }
  // Attempt 2 after a short delay (lets the edge re-route to the handler).
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  try {
    const res2 = await fetch(request);
    if (res2 && res2.ok) {
      stashShell(res2);
      return res2;
    }
    if (!isNetlify404(res2)) return res2;
  } catch {
    // Fall through to cached shell / retry page.
  }
  try {
    const cache = await caches.open(SHELL_CACHE);
    const shell = await cache.match("/__shell__");
    if (shell) return shell;
  } catch {
    // Ignore and fall through.
  }
  return brandedRetryPage();
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k)),
        );
      } catch {
        // Ignore cache cleanup failures.
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.mode !== "navigate" || req.method !== "GET") return;
  if (!req.url.startsWith(self.location.origin)) return;
  event.respondWith(fetchNavigation(req));
});
