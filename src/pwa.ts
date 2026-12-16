// Подключает service worker только в собранной версии и только там, где он поддерживается.
// Во встроенных браузерах (WebView, Telegram Mini App) его может не быть — тогда приложение
// просто работает без офлайн-режима, ошибок и сообщений пользователю нет.
export function registerServiceWorker() {
  if (!import.meta.env.PROD) return;
  try {
    if (!("serviceWorker" in navigator)) return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* PWA необязателен. */
      });
    });
  } catch {
    /* Некоторые WebView запрещают доступ к service worker. */
  }
}
