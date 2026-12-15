// Service worker blizu: уже открытое приложение запускается и без сети.
// Данные API (/api/) никогда не кэшируются — они всегда свежие с сервера.
// Страницы: сначала сеть, сохранённая копия — только когда сети нет.
// Файлы сборки, шрифты и иконки: из кэша (у файлов сборки в имени хеш, они не меняются).
// При изменении логики этого файла увеличить номер версии в CACHE.
const CACHE = "blizu-v2";
const CACHE_PREFIX = "blizu-";
const SHELL = "/index.html";
const STATIC = ["/assets/", "/fonts/", "/icons/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(SHELL, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

const save = (key, response) => {
  if (response.ok) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(key, copy));
  }
  return response;
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    // Страницы приложения (без расширения) отдают index.html — его и обновляем.
    const isAppPage = !/\\.\\w+$/.test(url.pathname);
    event.respondWith(
      fetch(request)
        .then((response) => (isAppPage ? save(SHELL, response) : response))
        .catch(() => caches.match(SHELL).then((cached) => cached || Response.error())),
    );
    return;
  }

  if (STATIC.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => save(request, response))),
    );
  }
});
