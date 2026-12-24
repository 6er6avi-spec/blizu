// Sends browser errors to the server log (PM-82): a page that does not open or a button that
// does nothing often never reaches the server on its own.
type ClientError = {
  kind: "script" | "promise" | "render" | "resource" | "network" | "response";
  message: string;
  place?: string;
};
type Queued = Required<ClientError> & { path: string; at: number };

const RETRY_MS = 30_000;
const MAX_QUEUE = 20;
// Kept in the browser, because people reload a page that does not work before the error is sent.
const STORAGE_KEY = "blizu-unsent-errors";
let queue: Queued[] = [];
function save() {
  try {
    if (queue.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be switched off: the errors then wait only in memory.
  }
}
function restore() {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (Array.isArray(saved)) queue = [...saved.slice(0, MAX_QUEUE), ...queue];
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
}
let sending = false;
let retry: number | undefined;

async function flush() {
  if (sending) return;
  sending = true;
  window.clearTimeout(retry);
  try {
    while (queue.length) {
      const { at, ...error } = queue[0];
      const response = await fetch("/api/client-errors", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...error, delaySeconds: Math.min(86400, Math.round((Date.now() - at) / 1000)) }),
        keepalive: true,
      });
      if (response.status >= 500 || response.status === 429) throw new Error("Try later");
      queue.shift();
      save();
    }
  } catch {
    // The server is not reachable now: keep the errors and try again.
    retry = window.setTimeout(() => void flush(), RETRY_MS);
  } finally {
    sending = false;
  }
}

export function reportClientError({ kind, message, place = "" }: ClientError) {
  const path = window.location.pathname.slice(0, 200);
  const text = message.slice(0, 1000);
  // One broken component can fail on every render.
  if (queue.length >= MAX_QUEUE || queue.some((e) => e.kind === kind && e.message === text && e.path === path)) return;
  queue.push({ kind, message: text, place: place.slice(0, 200), path, at: Date.now() });
  save();
  void flush();
}

const describe = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : "Неизвестная ошибка");
const fileOf = (url: string) => url.split(/[?#]/)[0].split("/").pop() ?? "";

export function reportRenderError(error: unknown) {
  reportClientError({ kind: "render", message: describe(error) });
}

export function watchClientErrors() {
  restore();
  if (queue.length) void flush();
  window.addEventListener(
    "error",
    (event) => {
      const target = event.target;
      if (target instanceof HTMLScriptElement || target instanceof HTMLLinkElement) {
        const url = target instanceof HTMLScriptElement ? target.src : target.href;
        reportClientError({ kind: "resource", message: "Не загрузился файл сайта", place: fileOf(url) });
      } else if (event instanceof ErrorEvent)
        reportClientError({
          kind: "script",
          message: event.error ? describe(event.error) : event.message,
          place: event.filename ? `${fileOf(event.filename)}:${event.lineno}:${event.colno}` : "",
        });
    },
    true,
  );
  window.addEventListener("unhandledrejection", (event) => {
    reportClientError({ kind: "promise", message: describe(event.reason) });
  });
  window.addEventListener("online", () => void flush());
}
