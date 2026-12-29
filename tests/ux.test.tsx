import { test as nodeTest, beforeEach, afterEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import request from "supertest";
import { createApp } from "../server/app";
import { Store } from "../server/db";
import { importTelegramAds } from "../server/import-telegram";
import { confirmTelegramLogin } from "../server/telegram-app-login";
import {
  selectTelegramAds,
  TELEGRAM_GROUP_ID,
} from "../server/telegram-export";
const test = (name: string, fn: () => Promise<void>) =>
  nodeTest(name, { timeout: 20000 }, fn);

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://blizu.test",
});
after(() => dom.window.close());
for (const name of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "HTMLDialogElement",
  "HTMLCanvasElement",
  "Element",
  "Node",
  "MutationObserver",
  "localStorage",
  "sessionStorage",
  "FormData",
] as const)
  Object.defineProperty(globalThis, name, {
    value: dom.window[name],
    configurable: true,
  });
Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
  value: true,
  writable: true,
});
const media = (query: string) => ({
  matches: query.includes("prefers-reduced-motion"),
  media: query,
  onchange: null,
  addListener() {},
  removeListener() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => true,
});
Object.defineProperty(window, "matchMedia", {
  value: media,
  configurable: true,
});
Object.defineProperty(globalThis, "matchMedia", {
  value: media,
  configurable: true,
});
class VisibilityObserver {
  constructor(private callback: (entries: unknown[]) => void) {}
  observe(target: unknown) {
    this.callback([{ isIntersecting: true, target }]);
  }
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, "IntersectionObserver", {
  value: VisibilityObserver,
});
window.scrollTo = () => {};
Element.prototype.scrollIntoView = () => {};
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext;

const React = await import("react");
const { render, screen, within, fireEvent, waitFor, cleanup, configure } =
  await import("@testing-library/react");
configure({ asyncUtilTimeout: 5000 });
const { MemoryRouter } = await import("react-router-dom");
const { QueryClient, QueryClientProvider } = await import(
  "@tanstack/react-query"
);
const { AuthProvider, ToastProvider, I18nProvider } = await import(
  "../src/lib"
);
const { MarketProvider } = await import("../src/market-state");
const { default: App } = await import("../src/App");
const { AdriaticLight } = await import("../src/components/AdriaticLight");
const noWebGL = HTMLCanvasElement.prototype.getContext;
let fixture: ReturnType<typeof createApp>,
  dir: string,
  agent: ReturnType<typeof request.agent>,
  client: InstanceType<typeof QueryClient>;
const inflight = new Set<Promise<unknown>>();
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  dir = mkdtempSync(join(tmpdir(), "blizu-ux-"));
  fixture = createApp({
    store: new Store(":memory:"),
    demo: true,
    deliveryEnabled: true,
    dataDir: dir,
    origin: "http://blizu.test",
  });
  agent = request.agent(fixture.app);
  client = new QueryClient({
    defaultOptions: {
      mutations: { gcTime: 0, retry: false },
      queries: { retry: false, gcTime: 0, refetchOnWindowFocus: false },
    },
  });
  globalThis.fetch = (input, init = {}) => {
    const url = new URL(String(input), "http://blizu.test");
    const method = (init.method || "GET").toLowerCase() as
      | "get"
      | "post"
      | "put"
      | "patch";
    let operation = agent[method](url.pathname + url.search).set(
      "Origin",
      "http://blizu.test",
    );
    if (init.body) operation = operation.send(JSON.parse(String(init.body)));
    const promise = operation.then((response) => {
      return new Response(JSON.stringify(response.body), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      });
    });
    inflight.add(promise);
    promise.finally(() => inflight.delete(promise));
    return promise;
  };
});
afterEach(async () => {
  cleanup();
  Object.defineProperty(globalThis, "matchMedia", {
    value: media,
    configurable: true,
  });
  Object.defineProperty(window, "matchMedia", {
    value: media,
    configurable: true,
  });
  HTMLCanvasElement.prototype.getContext = noWebGL;
  Reflect.deleteProperty(navigator, "connection");
  Reflect.deleteProperty(document, "visibilityState");
  client.clear();
  await Promise.allSettled([...inflight]);
  fixture.store.close();
  rmSync(dir, { recursive: true, force: true });
});
function mount(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <I18nProvider>
          <ToastProvider>
            <AuthProvider>
              <MarketProvider>
                <App />
              </MarketProvider>
            </AuthProvider>
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
async function cards(count = 12) {
  await waitFor(() => assert.equal(screen.getAllByRole("article").length, count));
  return screen.getAllByRole("article");
}
function header() {
  return within(screen.getByRole("banner"));
}

test("the guest assistant streams a reply without leaving the current page", async () => {
  const baseFetch = globalThis.fetch;
  let chatStream!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  globalThis.fetch = async (input, init) => {
    if (input === "/api/meta") {
      const meta = await (await baseFetch(input, init)).json();
      return Response.json({ ...meta, assistantEnabled: true });
    }
    if (input === "/api/assistant/chat") {
      assert.equal(JSON.parse(String(init?.body)).message, "Где мои заказы?");
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          chatStream = controller;
          const first = encoder.encode('{"delta":"Откройте "}\n');
          controller.enqueue(first.slice(0, 11));
          controller.enqueue(first.slice(11));
        },
      }), { headers: { "Content-Type": "application/x-ndjson" } });
    }
    return baseFetch(input, init);
  };
  mount("/requests");
  const pageHeading = await screen.findByRole("heading", { level: 1 });
  const launcher = await screen.findByRole("button", { name: "AI ассистент" });
  fireEvent.click(launcher);
  const dialog = screen.getByRole("dialog", { name: "AI ассистент" });
  assert.equal(screen.getByRole("heading", { level: 1 }), pageHeading);
  fireEvent.change(await screen.findByRole("textbox", { name: "Ваш вопрос" }), {
    target: { value: "Где мои заказы?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Отправить" }));
  const transcript = await screen.findByRole("log");
  assert.ok(await within(transcript).findByText("Откройте"));
  chatStream.enqueue(encoder.encode('{"delta":"раздел «Мои заказы»."}\n{"done":true}\n'));
  chatStream.close();
  assert.ok(await within(transcript).findByText("Откройте раздел «Мои заказы»."));
  fireEvent.keyDown(dialog, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog", { name: "AI ассистент" }), null);
  fireEvent.click(launcher);
  assert.ok(await screen.findByText("Откройте раздел «Мои заказы»."));
});

for (const kind of ["delta", "catalog"] as const) {
  test(`the assistant types a ${kind} reply progressively`, async () => {
    Object.defineProperty(window, "matchMedia", {
      value: (query: string) => ({ ...media(query), matches: false }),
      configurable: true,
    });
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    const answer = kind === "catalog"
      ? "Нашёл подходящие объявления в каталоге."
      : "Откройте страницу объявления и выберите способ связи с автором.";
    const baseFetch = globalThis.fetch;
    let source!: ReadableStreamDefaultController<Uint8Array>;
    globalThis.fetch = async (input, init) => {
      if (input === "/api/meta") {
        const meta = await (await baseFetch(input, init)).json();
        return Response.json({ ...meta, assistantEnabled: true });
      }
      if (input === "/api/assistant/chat") {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              source = controller;
            },
          }),
          { headers: { "Content-Type": "application/x-ndjson" } },
        );
      }
      return baseFetch(input, init);
    };
    try {
      mount("/requests");
      fireEvent.click(await screen.findByRole("button", { name: "AI ассистент" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Где посмотреть мои заказы?" }),
      );
      const dialog = screen.getByRole("dialog", { name: "AI ассистент" });
      assert.ok(within(dialog).getByRole("status"));
      const frames = new Set<string>();
      const observer = new MutationObserver(() => {
        const reply = dialog.querySelector(
          ".assistant-answer:not(.assistant-waiting)",
        )?.textContent;
        if (reply) frames.add(reply);
      });
      observer.observe(dialog, { childList: true, characterData: true, subtree: true });
      try {
        const event = kind === "catalog"
          ? {
              result: {
                answer,
                action: {
                  kind: "catalog",
                  filters: { category: "repair" },
                  total: 1,
                  listings: [{ id: "l-repair", title: "Кондиционер", city: "Бар", price: 35 }],
                },
              },
            }
          : { delta: answer };
        source.enqueue(
          new TextEncoder().encode(JSON.stringify(event) + '\n{"done":true}\n'),
        );
        source.close();
        const caret = await waitFor(() => {
          const node = dialog.querySelector(".assistant-caret");
          if (!node) throw new Error("Typing caret has not appeared");
          return node;
        });
        assert.ok(caret.parentElement!.textContent!.length < answer.length);
        const card = kind === "catalog"
          ? within(dialog).getByRole("link", { name: /Кондиционер/ })
          : null;
        await within(dialog).findByText(answer);
        assert.ok(frames.size >= 8);
        assert.ok([...frames].every((frame) => answer.startsWith(frame)));
        assert.equal(dialog.querySelector(".assistant-caret"), null);
        assert.equal(within(dialog).queryByRole("status"), null);
        if (card) assert.equal(within(dialog).getByRole("link", { name: /Кондиционер/ }), card);
      } finally {
        observer.disconnect();
      }
    } finally {
      Reflect.deleteProperty(document, "hidden");
    }
  });
}

test("guest assistant links to catalog matches and opens an explicit match", async () => {
  const filters = { category: "auto" };
  const { body } = await agent.get("/api/listings?category=auto").expect(200);
  const listing = body.items[0];
  assert.ok(listing);
  const { id, title, city, price } = listing;
  const baseFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (input === "/api/meta") {
      const meta = await (await baseFetch(input, init)).json();
      return Response.json({ ...meta, assistantEnabled: true });
    }
    if (input === "/api/assistant/chat") {
      const result = {
        answer: "Нашёл подходящие объявления в каталоге.",
        action: {
          kind: "catalog",
          filters,
          total: 1,
          listings: [{ id, title, city, price }],
        },
      };
      return new Response(JSON.stringify({ result }) + '\n{"done":true}\n', {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    }
    return baseFetch(input, init);
  };
  mount("/requests");
  const page = await screen.findByRole("heading", { level: 1 });
  fireEvent.click(await screen.findByRole("button", { name: "AI ассистент" }));
  fireEvent.click(screen.getByRole("button", { name: "Найди объявление по авто" }));
  const chat = within(screen.getByRole("dialog", { name: "AI ассистент" }));
  const result = await chat.findByRole("link", { name: (name) => name.startsWith(title) });
  assert.equal(result.getAttribute("href"), '/listings/' + encodeURIComponent(id));
  assert.equal(chat.getByRole("link", { name: "Открыть каталог" }).getAttribute("href"), "/?category=auto#catalog");
  assert.equal(screen.getByRole("heading", { level: 1 }), page);
  fireEvent.change(chat.getByRole("textbox", { name: "Ваш вопрос" }), {
    target: { value: "Открой объявления по авто" },
  });
  fireEvent.click(chat.getByRole("button", { name: "Отправить" }));
  await screen.findByRole("heading", { name: title, level: 1 });
  assert.equal(screen.queryByRole("dialog", { name: "AI ассистент" }), null);
});

test("an arbiter can publish a listing prepared by the assistant", async () => {
  await agent.post("/api/auth/demo").send({ role: "arbiter" }).expect(200);
  const draft = {
    title: "Велосипед для города",
    description: "Продаю велосипед в хорошем состоянии, есть подножка.",
    category: "goods",
    city: "Бар",
    price: 120,
    unit: "товар",
  };
  const baseFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (input === "/api/meta") {
      const meta = await (await baseFetch(input, init)).json();
      return Response.json({ ...meta, assistantEnabled: true });
    }
    if (input === "/api/assistant/chat") {
      return new Response([
        JSON.stringify({ result: {
          answer: "Подготовил черновик.",
          action: { kind: "listingDraft", draft, id: "test-draft" },
        } }),
        JSON.stringify({ done: true }),
      ].join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson" } });
    }
    return baseFetch(input, init);
  };
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "AI ассистент" }));
  fireEvent.click(screen.getByRole("button", { name: "Хочу разместить объявление" }));
  fireEvent.click(await screen.findByRole("button", { name: "Проверить и опубликовать" }));
  const form = await screen.findByRole("dialog");
  for (const key of ["title", "description"]) {
    const field = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${key}"]`);
    assert.equal(field?.value, String(draft[key as keyof typeof draft]));
  }
  fireEvent.click(within(form).getByRole("button", { name: "Продолжить" }));
  for (const key of ["category", "city"]) {
    const field = form.querySelector<HTMLSelectElement | HTMLInputElement>(`[name="${key}"]`);
    assert.equal(field?.value, String(draft[key as keyof typeof draft]));
  }
  fireEvent.click(within(form).getByRole("button", { name: "Продолжить" }));
  for (const key of ["price", "unit"]) {
    const field = form.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${key}"]`);
    assert.equal(field?.value, String(draft[key as keyof typeof draft]));
  }
  assert.equal(fixture.store.get("SELECT id FROM listings WHERE title=?", draft.title), undefined);
  fireEvent.click(within(form).getByRole("button", { name: "Опубликовать предложение", exact: true }));
  await screen.findByRole("heading", { name: draft.title, level: 1 });
  const published = fixture.store.get<{ providerId: string }>(
    "SELECT providerId FROM listings WHERE title=?",
    draft.title,
  );
  assert.equal(published?.providerId, "demo-arbiter");
});

test("a multiline chat request survives guest sign-in and publishes as a customer", async () => {
  const message = "Создай заявку на ремонт крана.\nВ Будве, бюджет 45 евро.";
  const draft = {
    title: "Ремонт крана в Будве",
    description: "Нужно устранить течь.\nМастер может приехать завтра после обеда.",
    category: "repair",
    city: "Будва",
    budget: 45,
  };
  const baseFetch = globalThis.fetch;
  let submitted = "";
  globalThis.fetch = async (input, init) => {
    if (input === "/api/meta") {
      const meta = await (await baseFetch(input, init)).json();
      return Response.json({ ...meta, assistantEnabled: true });
    }
    if (input === "/api/assistant/chat") {
      submitted = JSON.parse(String(init?.body)).message;
      const result = {
        answer: "Подготовил черновик заявки.",
        action: { kind: "requestDraft", id: "test-request", draft },
      };
      return new Response(JSON.stringify({ result }) + '\n{"done":true}\n', {
        headers: { "Content-Type": "application/x-ndjson" },
      });
    }
    return baseFetch(input, init);
  };

  mount("/requests");
  fireEvent.click(await screen.findByRole("button", { name: "AI ассистент" }));
  const assistant = within(screen.getByRole("dialog", { name: "AI ассистент" }));
  const input = assistant.getByRole("textbox", { name: "Ваш вопрос" }) as HTMLTextAreaElement;
  assert.equal(input.tagName, "TEXTAREA");
  assert.equal(assistant.queryByText(/Enter — новая строка/), null);
  const lineBreak = message.indexOf("\n");
  fireEvent.change(input, { target: { value: message.replace("\n", " ") } });
  input.setSelectionRange(lineBreak, lineBreak + 1);
  fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
  assert.equal(input.value, message);
  assert.equal(submitted, "");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  assert.equal(submitted, "");
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.click(await assistant.findByRole("button", { name: "Проверить заявку" }));
  assert.equal(submitted, message);
  const auth = within(await screen.findByRole("dialog", { name: "С возвращением" }));
  fireEvent.click(await auth.findByRole("button", { name: "Заказчик", exact: true }));
  const form = await screen.findByRole("dialog", { name: "Что нужно сделать?" });
  for (const [name, value] of Object.entries(draft)) {
    const field = form.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      `[name="${name}"]`,
    );
    assert.equal(field?.value, String(value));
  }
  assert.equal(fixture.store.get("SELECT id FROM requests WHERE title=?", draft.title), undefined);
  fireEvent.click(within(form).getByRole("button", { name: "Создать заявку", exact: true }));
  await screen.findByRole("heading", { name: draft.title, level: 1 });
  assert.deepEqual(
    { ...fixture.store.get("SELECT budget,customerId FROM requests WHERE title=?", draft.title) },
    { budget: 45, customerId: "demo-customer" },
  );
});

test("the hero keeps a decorative contour background with reduced motion and leaves its title and search usable", async () => {
  const { container } = mount();
  await cards();
  const host = container.querySelector(".adriatic-light");
  assert.ok(host?.querySelector("svg path"));
  assert.equal(host.getAttribute("data-renderer"), "static");
  assert.equal(host.getAttribute("aria-hidden"), "true");
  assert.ok(host.hasAttribute("inert"));
  assert.ok(!host.querySelector("canvas"));
  assert.ok(
    screen.getByRole("heading", {
      level: 1,
      name: "Всё нужное. Совсем рядом.",
    }),
  );
  assert.ok(screen.getByLabelText("Что вы ищете?"));
});

test("Save Data keeps the hero contours without creating a WebGL context", async () => {
  Object.defineProperty(globalThis, "matchMedia", {
    value: (query: string) => ({ ...media(query), matches: false }),
    configurable: true,
  });
  Object.defineProperty(navigator, "connection", {
    value: Object.assign(new window.EventTarget(), { saveData: true }),
    configurable: true,
  });
  Object.defineProperty(document, "visibilityState", {
    value: "visible",
    configurable: true,
  });
  let probes = 0;
  HTMLCanvasElement.prototype.getContext = (() => {
    probes++;
    return null;
  }) as typeof noWebGL;
  const { container } = render(<AdriaticLight />);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.ok(container.querySelector(".adriatic-light svg path"));
  assert.equal(probes, 0);
  assert.ok(!container.querySelector("canvas"));
});

test("unsupported WebGL 2 preserves the hero contours instead of leaving an empty background", async () => {
  Object.defineProperty(globalThis, "matchMedia", {
    value: (query: string) => ({ ...media(query), matches: false }),
    configurable: true,
  });
  Object.defineProperty(document, "visibilityState", {
    value: "visible",
    configurable: true,
  });
  const probes: string[] = [];
  HTMLCanvasElement.prototype.getContext = ((type: string) => {
    probes.push(type);
    return null;
  }) as typeof noWebGL;
  const { container } = render(<AdriaticLight />);
  await waitFor(() => {
    if (!probes.includes("webgl2"))
      throw new Error("Waiting for the WebGL 2 capability check");
  });
  assert.ok(!probes.includes("webgl"));
  assert.ok(container.querySelector(".adriatic-light svg path"));
  assert.equal(
    container.querySelector(".adriatic-light")?.getAttribute("data-renderer"),
    "static",
  );
});

test("imported Telegram ads keep provenance and ambiguous prices and link to the author instead of creating an order", async () => {
  const ads = selectTelegramAds({
    id: TELEGRAM_GROUP_ID,
    type: "public_supergroup",
    messages: [
      {
        id: 900,
        type: "message",
        date_unixtime: "1793966400",
        from: "Автор Telegram",
        from_id: "private-test-id",
        text: "Продам мебель в Будве. Стол 50 евро, два стула по 15 евро.",
      },
    ],
  });
  importTelegramAds(fixture.store, ads, dir, dir);
  mount("/?source=telegram&sort=newest");
  await waitFor(() => assert.equal(screen.getAllByRole("article").length, 1));
  const card = within(screen.getByRole("article"));
  assert.ok(card.getByText("Цены в объявлении"));
  assert.ok(card.getByText("Автор Telegram"));
  assert.ok(!card.queryByText("0,0"));
  assert.ok(!card.queryByText("0 €"));
  fireEvent.click(card.getByRole("link", { name: ads[0].title, exact: true }));
  await screen.findByRole("heading", { name: "Описание объявления" });
  const contact = screen.getByRole("link", { name: "Открыть в Telegram" });
  assert.equal(contact.getAttribute("href"), "https://t.me/montenegrobye/900");
  assert.ok(screen.getByRole("link", { name: "Оригинал объявления" }));
  assert.ok(
    !within(contact.closest("aside")!).queryByRole("button", {
      name: "Создать заявку",
      exact: true,
    }),
  );
  assert.ok(!document.body.textContent?.includes("private-test-id"));
});

test("catalogue and detail galleries support manual photos, enlargement, and shared favorite state", async () => {
  const ads = selectTelegramAds({
    id: TELEGRAM_GROUP_ID,
    type: "public_supergroup",
    messages: [
      {
        id: 950,
        type: "message",
        date_unixtime: "1793966400",
        from: "Автор альбома",
        from_id: "synthetic-album-author",
        text: "Продам письменный стол в Будве, цена 25 евро.",
      },
    ],
  });
  importTelegramAds(fixture.store, ads, dir, dir);
  fixture.store.run(
    "UPDATE listing_sources SET photos=? WHERE listingId=?",
    JSON.stringify(["/images/home.jpg", "/images/food.jpg"]),
    "tg-montenegrobye-950",
  );
  fixture.store.run(
    "UPDATE listings SET image=? WHERE id=?",
    "/images/home.jpg",
    "tg-montenegrobye-950",
  );
  mount("/?source=telegram");
  await waitFor(() => assert.equal(screen.getAllByRole("article").length, 1));
  const article = screen.getByRole("article"),
    card = within(article);
  const image = article.querySelector(".listing-image img")!;
  assert.equal(image.getAttribute("src"), "/images/home.jpg");
  fireEvent.click(card.getByRole("button", { name: /^Следующее фото:/ }));
  assert.equal(image.getAttribute("src"), "/images/food.jpg");
  assert.ok(card.getByText("2 / 2"));
  fireEvent.click(card.getByRole("button", { name: /^Предыдущее фото:/ }));
  assert.equal(image.getAttribute("src"), "/images/home.jpg");
  fireEvent.click(
    card.getByRole("button", { name: "В избранное", exact: true }),
  );
  assert.equal(
    card
      .getByRole("button", { name: "Убрать из избранного" })
      .getAttribute("aria-pressed"),
    "true",
  );
  fireEvent.click(card.getByRole("button", { name: /^Сравнить:/ }));
  assert.equal(
    card
      .getByRole("button", { name: /^Убрать из сравнения:/ })
      .getAttribute("aria-pressed"),
    "true",
  );
  fireEvent.error(image);
  assert.equal(image.getAttribute("src"), "/images/telegram-placeholder.svg");
  fireEvent.click(card.getByRole("link", { name: ads[0].title, exact: true }));
  await screen.findByRole("heading", { level: 1, name: ads[0].title });
  const gallery = within(
    screen.getByRole("region", { name: "Фотографии объявления" }),
  );
  const expand = gallery.getByRole("button", { name: "Увеличить фото" });
  const touch = {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientY: 80,
  };
  fireEvent(
    expand,
    Object.assign(new window.Event("pointerdown", { bubbles: true }), touch, {
      clientX: 130,
    }),
  );
  fireEvent(
    expand,
    Object.assign(new window.Event("pointerup", { bubbles: true }), touch, {
      clientX: 55,
    }),
  );
  assert.equal(
    gallery.getByRole("img").getAttribute("src"),
    "/images/food.jpg",
  );
  fireEvent.click(expand, { detail: 1 });
  assert.ok(!screen.queryByRole("dialog"));
  fireEvent.click(gallery.getByRole("button", { name: "Показать фото 2" }));
  assert.equal(
    gallery.getByRole("img").getAttribute("src"),
    "/images/food.jpg",
  );
  fireEvent.click(gallery.getByRole("button", { name: "Увеличить фото" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "Фотографии объявления" }),
  );
  assert.equal(dialog.getByRole("img").getAttribute("src"), "/images/food.jpg");
  fireEvent.keyDown(dialog.getByRole("button", { name: "Закрыть" }), {
    key: "ArrowLeft",
  });
  assert.equal(dialog.getByRole("img").getAttribute("src"), "/images/home.jpg");
  fireEvent.click(dialog.getByRole("button", { name: "Закрыть" }));
  assert.ok(!screen.queryByRole("dialog"));
  assert.equal(
    gallery.getByRole("img").getAttribute("src"),
    "/images/home.jpg",
  );
  const actions = within(
    screen.getByRole("complementary", { name: "Цена и связь с автором" }),
  );
  const saved = actions.getByRole("button", { name: "Убрать из избранного" });
  assert.equal(saved.getAttribute("aria-pressed"), "true");
  fireEvent.click(saved);
  assert.equal(
    actions
      .getByRole("button", { name: "В избранное" })
      .getAttribute("aria-pressed"),
    "false",
  );
});

test("catalog applies bookmarked search, city and budget through the real API", async () => {
  mount("/?q=Кондиционер&city=Бар&maxPrice=40&sort=price");
  await waitFor(() => assert.equal(screen.getAllByRole("article").length, 1));
  assert.equal(
    (screen.getByLabelText("Что вы ищете?") as HTMLInputElement).value,
    "Кондиционер",
  );
  assert.ok(screen.getByRole("button", { name: "Город поиска — Бар" }));
  assert.equal(
    (screen.getByLabelText("Максимальная цена") as HTMLInputElement).value,
    "40",
  );
  assert.match(
    screen.getAllByRole("article")[0].textContent || "",
    /Кондиционер/,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Убрать фильтр: до 40 €" }),
  );
  await waitFor(() =>
    assert.equal(
      (screen.getByLabelText("Максимальная цена") as HTMLInputElement).value,
      "",
    ),
  );
  const filters = within(screen.getByRole("complementary", { name: "Фильтры каталога" }));
  fireEvent.click(filters.getByRole("button", { name: "Город в фильтрах каталога — Бар" }));
  const cities = within(filters.getByRole("group", { name: "Город в фильтрах каталога" }));
  fireEvent.click(cities.getByLabelText("Будва"));
  fireEvent.click(cities.getByRole("button", { name: "Применить фильтры" }));
  await screen.findByRole("button", { name: "Убрать фильтр: Будва" });
  const applied = within(screen.getByRole("group", { name: "Применённые фильтры" }));
  fireEvent.click(applied.getByRole("button", { name: "Очистить фильтры" }));
  await filters.findByRole("button", { name: "Город в фильтрах каталога — Вся Черногория" });
  assert.equal((screen.getByLabelText("Что вы ищете?") as HTMLInputElement).value, "Кондиционер");
  assert.equal((screen.getByLabelText("Сортировка предложений") as HTMLSelectElement).value, "price");
  assert.equal(applied.queryByRole("button", { name: "Очистить фильтры" }), null);
});

test("header city picker supports keyboard navigation, dismissal and catalogue filtering", async () => {
  mount("/?city=Бар");
  const trigger = await screen.findByRole("button", { name: "Ваш город: Бар" });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const options = within(
    screen.getByRole("listbox", { name: "Города Черногории" }),
  );
  const bar = options.getByRole("option", { name: "Бар", selected: true });
  assert.ok(document.activeElement === bar, "Selected city receives focus");
  fireEvent.keyDown(bar, { key: "ArrowDown" });
  const budva = options.getByRole("option", { name: "Будва" });
  assert.ok(
    document.activeElement === budva,
    "Arrow moves focus to the next city",
  );
  fireEvent.keyDown(budva, { key: "Escape" });
  assert.ok(!screen.queryByRole("listbox", { name: "Города Черногории" }));
  assert.ok(
    document.activeElement === trigger,
    "Escape returns focus to the trigger",
  );
  fireEvent.click(trigger);
  fireEvent.click(
    within(
      screen.getByRole("listbox", { name: "Города Черногории" }),
    ).getByRole("option", { name: "Будва" }),
  );
  await screen.findByRole("button", { name: "Ваш город: Будва" });
  assert.ok(screen.getByRole("button", { name: "Город поиска — Будва" }));
});

test("search history and real price validation help refine or recover a search", async () => {
  mount();
  await cards();
  fireEvent.change(screen.getByLabelText("Что вы ищете?"), {
    target: { value: "кондиционер" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Найти предложения" }));
  await waitFor(() => assert.equal(screen.getAllByRole("article").length, 1));
  assert.deepEqual(JSON.parse(localStorage.getItem("blizu.search-history")!), [
    "кондиционер",
  ]);
  fireEvent.change(screen.getByLabelText("Минимальная цена"), {
    target: { value: "100" },
  });
  fireEvent.change(screen.getByLabelText("Максимальная цена"), {
    target: { value: "10" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Применить фильтры" }));
  assert.ok(
    screen.getByRole("alert").textContent?.includes("не должна быть больше"),
  );
  assert.equal(screen.getAllByRole("article").length, 1);
  fireEvent.click(
    screen.getByRole("button", { name: "Сбросить всё", exact: true }),
  );
  await cards();
  assert.equal(
    (screen.getByLabelText("Минимальная цена") as HTMLInputElement).value,
    "",
  );
  assert.equal(
    (screen.getByLabelText("Максимальная цена") as HTMLInputElement).value,
    "",
  );
});

test("a listing keeps the service area picked by button and is published online", async () => {
  await agent.post("/api/auth/demo").send({ role: "provider" }).expect(200);
  mount("/");
  fireEvent.click(await screen.findByRole("button", { name: "Добавить объявление" }));
  const form = within(await screen.findByRole("dialog"));
  fireEvent.change(form.getByLabelText("Название предложения"), {
    target: { value: "Уроки сербского по видеосвязи" },
  });
  fireEvent.change(form.getByLabelText("Расскажите о своём предложении"), {
    target: { value: "Занимаемся по видеосвязи в удобное время, материалы дам." },
  });
  fireEvent.click(form.getByRole("button", { name: "Продолжить" }));
  fireEvent.click(form.getByRole("button", { name: "Онлайн" }));
  fireEvent.click(form.getByRole("button", { name: "Продолжить" }));
  fireEvent.change(form.getByLabelText("Стоимость от, €"), { target: { value: "15" } });
  fireEvent.click(form.getByRole("button", { name: "Опубликовать предложение" }));
  await screen.findByRole("heading", { name: "Уроки сербского по видеосвязи", level: 1 });
  assert.equal(
    fixture.store.get<{ city: string }>(
      "SELECT city FROM listings WHERE title=?",
      "Уроки сербского по видеосвязи",
    )?.city,
    "Онлайн",
  );
});

test("mobile filters apply category and sort together and keep the selected city", async () => {
  mount("/?city=Бар");
  const categories = within(
    screen.getByRole("navigation", { name: "Категории предложений" }),
  );
  fireEvent.click(categories.getByRole("button", { name: "Дом и ремонт" }));
  await screen.findByRole("heading", { name: "Дом и ремонт", level: 2 });
  const filters = within(screen.getByRole("search")).getByRole("button", {
    name: /^Фильтры/,
  });
  fireEvent.click(filters);
  const dialog = within(screen.getByRole("dialog", { name: "Фильтры" }));
  assert.ok(dialog.getByRole("button", { name: "Город поиска — Бар" }));
  assert.equal(
    dialog
      .getByRole("button", { name: "Дом и ремонт" })
      .getAttribute("aria-pressed"),
    "true",
  );
  fireEvent.click(dialog.getByRole("button", { name: "Товары и магазины" }));
  fireEvent.change(dialog.getByLabelText("Сортировка"), {
    target: { value: "price" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Показать" }));
  await screen.findByRole("heading", { name: "Товары и магазины", level: 2 });
  assert.equal(filters.getAttribute("aria-expanded"), "false");
  assert.ok(screen.getByRole("button", { name: "Город поиска — Бар" }));
  fireEvent.click(filters);
  const reopened = within(screen.getByRole("dialog", { name: "Фильтры" }));
  assert.equal(
    reopened
      .getByRole("button", { name: "Товары и магазины" })
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    (reopened.getByLabelText("Сортировка") as HTMLSelectElement).value,
    "price",
  );
  fireEvent.click(reopened.getByRole("button", { name: "Сбросить" }));
  fireEvent.click(reopened.getByRole("button", { name: "Закрыть" }));
  assert.ok(
    screen.getByRole("heading", { name: "Товары и магазины", level: 2 }),
  );
});

test("mobile filter dialog applies real results and changing a city resets pagination", async () => {
  const expected = (
    await agent.get("/api/listings?city=Бар&maxPrice=20.5").expect(200)
  ).body.items;
  mount("/?page=2");
  fireEvent.click(
    screen.getByRole("button", { name: "Город поиска — Вся Черногория" }),
  );
  const cities = within(screen.getByRole("group", { name: "Город поиска" }));
  fireEvent.click(cities.getByRole("checkbox", { name: "Бар", exact: true }));
  fireEvent.click(cities.getByRole("button", { name: "Применить фильтры" }));
  await waitFor(() => assert.ok(screen.getAllByRole("article").length > 0));
  fireEvent.click(screen.getByRole("button", { name: /^Фильтры/ }));
  const dialog = within(screen.getByRole("dialog", { name: "Фильтры" }));
  const maxPrice = dialog.getByLabelText(
    "Максимальная цена",
  ) as HTMLInputElement;
  fireEvent.change(maxPrice, {
    target: { value: "20.5" },
  });
  assert.equal(maxPrice.checkValidity(), true);
  fireEvent.click(dialog.getByRole("button", { name: "Показать" }));
  await waitFor(() => {
    if (screen.queryByRole("dialog")) throw new Error("Dialog is still open");
  });
  await waitFor(() =>
    assert.equal(screen.getAllByRole("article").length, expected.length),
  );
});

test("guest favorites survive navigation and malformed storage does not break discovery", async () => {
  localStorage.setItem("blizu.guest-saved.v1", '[{}, {"id":"broken"}]');
  mount();
  const items = await cards();
  const title = within(items[0]).getAllByRole("link")[0].textContent;
  fireEvent.click(
    within(items[0]).getByRole("button", { name: "В избранное" }),
  );
  assert.equal(
    JSON.parse(localStorage.getItem("blizu.guest-saved.v1")!).length,
    1,
  );
  fireEvent.click(header().getByRole("link", { name: "Избранное" }));
  await waitFor(() => assert.equal(screen.getAllByRole("article").length, 1));
  assert.ok(screen.getByText(/сохранено на этом устройстве/));
  assert.ok(screen.getAllByRole("article")[0].textContent?.includes(title!));
});

test("comparison keeps selections across routes and recent views return on discovery", async () => {
  mount();
  const items = await cards();
  for (const item of items.slice(0, 2))
    fireEvent.click(within(item).getByRole("button", { name: /^Сравнить:/ }));
  const tray = within(
    screen.getByRole("complementary", { name: "Предложения для сравнения" }),
  );
  fireEvent.click(tray.getByRole("button", { name: "Сравнить", exact: true }));
  const dialog = within(
    screen.getByRole("dialog", { name: "Выбирайте с уверенностью" }),
  );
  assert.ok(await dialog.findByRole("table"));
  assert.ok(dialog.getByText(/разные единицы/));
  fireEvent.click(dialog.getByRole("button", { name: "Закрыть", exact: true }));
  const titleLink = within(items[0])
    .getAllByRole("link")
    .find((link) => link.classList.contains("listing-title"))!;
  fireEvent.click(titleLink);
  await waitFor(() =>
    assert.equal(
      JSON.parse(localStorage.getItem("blizu.recent.v1") || "[]").length,
      1,
    ),
  );
  assert.ok(
    screen.getByRole("complementary", { name: "Предложения для сравнения" }),
  );
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Основная навигация" }),
    ).getByRole("link", { name: "Услуги и товары" }),
  );
  assert.ok(
    await screen.findByRole("heading", { name: "Вы недавно смотрели" }),
  );
});

test("a request draft survives closing and disappears only after successful publication", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  mount();
  await cards();
  await screen.findByRole("button", { name: "Меню аккаунта" });
  function openRequestForm() {
    fireEvent.click(
      header().getByRole("button", { name: "Добавить объявление" }),
    );
    const form = within(screen.getByRole("dialog", { name: "Ваше предложение" }));
    fireEvent.click(form.getByRole("button", { name: "Заявка", exact: true }));
    return within(screen.getByRole("dialog", { name: "Что нужно сделать?" }));
  }
  let dialog = openRequestForm();
  fireEvent.change(dialog.getByLabelText("Коротко о задаче"), {
    target: { value: "Нужна помощь с квартирой" },
  });
  fireEvent.change(dialog.getByLabelText("Подробности"), {
    target: {
      value: "Нужно подготовить квартиру к заселению на следующей неделе.",
    },
  });
  fireEvent.change(dialog.getByLabelText("Категория"), {
    target: { value: "repair" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Закрыть", exact: true }));
  dialog = openRequestForm();
  assert.equal(
    (dialog.getByLabelText("Коротко о задаче") as HTMLInputElement).value,
    "Нужна помощь с квартирой",
  );
  assert.ok(
    (
      dialog.getByLabelText("Подробности") as HTMLTextAreaElement
    ).value.includes("следующей неделе"),
  );
  fireEvent.click(
    dialog.getByRole("button", { name: "Создать заявку", exact: true }),
  );
  await waitFor(() => {
    if (screen.queryByRole("dialog")) throw new Error("Dialog is still open");
  });
  assert.ok(
    await screen.findByRole("heading", {
      name: "Нужна помощь с квартирой",
      level: 1,
    }),
  );
  const key = Object.keys(sessionStorage).find((key) =>
    key.startsWith("blizu.draft."),
  )!;
  assert.equal(JSON.parse(sessionStorage.getItem(key)!).request, undefined);
});

test("guest favorites transfer into an account only after explicit action", async () => {
  mount();
  const items = await cards();
  fireEvent.click(
    within(items[0]).getByRole("button", { name: "В избранное" }),
  );
  const saved = JSON.parse(localStorage.getItem("blizu.guest-saved.v1")!);
  cleanup();
  client.clear();
  await Promise.allSettled([...inflight]);
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  mount("/favorites");
  fireEvent.click(
    await screen.findByRole("button", { name: "Перенести избранное" }),
  );
  await waitFor(() =>
    assert.deepEqual(
      JSON.parse(localStorage.getItem("blizu.guest-saved.v1")!),
      [],
    ),
  );
  await screen.findByRole("link", { name: saved[0].title, exact: true });
  const response = await agent.get("/api/favorites").expect(200);
  assert.ok(response.body.ids.includes(saved[0].id));
});

test("delivery keeps the product link and origin through guest sign-in without publishing a request", async () => {
  mount("/delivery");
  const deliveryForm = await screen.findByRole("form", {
    name: "Заявка на доставку",
  });
  const form = within(deliveryForm);
  const productUrl = "https://shop.example/product?id=2";
  fireEvent.change(form.getByLabelText("Ссылка на покупку"), {
    target: { value: productUrl },
  });
  fireEvent.change(form.getByLabelText("Страна отправления"), {
    target: { value: "Китай" },
  });
  fireEvent.submit(deliveryForm);
  const auth = within(
    await screen.findByRole("dialog", { name: "С возвращением" }),
  );
  fireEvent.click(
    await auth.findByRole("button", { name: "Заказчик", exact: true }),
  );
  const create = within(
    await screen.findByRole("dialog", { name: "Доставим то, чего не хватает" }),
  );
  assert.equal(
    (create.getByLabelText("Ссылка на товар") as HTMLInputElement).value,
    productUrl,
  );
  assert.equal(
    (create.getByLabelText("Откуда доставить") as HTMLSelectElement).value,
    "Китай",
  );
  const dashboard = await agent.get("/api/dashboard").expect(200);
  assert.ok(
    !dashboard.body.requests.some(
      (r: { productUrl: string }) => r.productUrl === productUrl,
    ),
  );
  fireEvent.click(create.getByRole("button", { name: "Закрыть", exact: true }));
  assert.equal(
    (form.getByLabelText("Ссылка на покупку") as HTMLInputElement).value,
    productUrl,
  );
});

test("orders restore filters from a link, search real orders, sort prices and recover from an empty result", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  for (const [id, title, amount, status] of [
    ["finished-order", "Уборка квартиры", 30, "completed"],
    ["disputed-order", "Ремонт техники", 90, "disputed"],
  ]) {
    fixture.store.run(
      "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      id,
      "demo-customer",
      "demo-provider",
      null,
      title,
      "service",
      "Бар",
      amount,
      status,
      "2026-01-01T10:00:00.000Z",
      "2026-01-02T10:00:00.000Z",
    );
  }
  mount("/orders?kind=delivery&phase=active");
  let list = within(
    await screen.findByRole("list", { name: "Список заказов" }),
  );
  assert.equal(list.getAllByRole("listitem").length, 1);
  assert.ok(list.getByRole("heading", { name: "Посылка из Европы в Будву" }));
  assert.ok(list.getByRole("img", { name: "Доставка: В пути. Этап 3 из 5." }));
  const phases = within(
    screen.getByRole("group", { name: "Состояние заказов" }),
  );
  assert.equal(
    phases
      .getByRole("button", { name: /^Активные/ })
      .getAttribute("aria-pressed"),
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "Сбросить фильтры" }));
  await waitFor(() =>
    assert.equal(
      within(screen.getByRole("list", { name: "Список заказов" })).getAllByRole(
        "listitem",
      ).length,
      3,
    ),
  );
  fireEvent.change(screen.getByLabelText("Сортировка заказов"), {
    target: { value: "price" },
  });
  list = within(screen.getByRole("list", { name: "Список заказов" }));
  assert.ok(
    within(list.getAllByRole("listitem")[0]).getByRole("heading", {
      name: "Уборка квартиры",
    }),
  );
  fireEvent.click(phases.getByRole("button", { name: /^Споры/ }));
  assert.ok(
    !within(screen.getByRole("list", { name: "Список заказов" })).queryByRole(
      "img",
    ),
  );
  assert.ok(
    within(screen.getByRole("list", { name: "Список заказов" })).getByRole(
      "heading",
      { name: "Ремонт техники" },
    ),
  );
  fireEvent.change(screen.getByLabelText("Поиск по заказам"), {
    target: { value: "несуществующий" },
  });
  assert.ok(screen.getByRole("heading", { name: "Таких заказов пока нет" }));
  fireEvent.click(screen.getByRole("button", { name: "Показать все заказы" }));
  fireEvent.click(phases.getByRole("button", { name: /^Завершённые/ }));
  assert.equal(
    within(screen.getByRole("list", { name: "Список заказов" })).getAllByRole(
      "listitem",
    ).length,
    1,
  );
  assert.ok(screen.getByRole("heading", { name: "Уборка квартиры" }));
  assert.ok(
    screen.getByRole("img", { name: "Услуга: Завершён. Этап 2 из 2." }),
  );
});

test("delivery progress follows receipt confirmation and never gives the customer provider actions", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  fixture.store.run("UPDATE orders SET status='arrived' WHERE id='order-demo'");
  fixture.store.event(
    "order-demo",
    "arrived",
    "Посылка прибыла в пункт выдачи.",
  );
  mount("/orders/order-demo");
  let stages = await screen.findByRole("list", { name: "Этапы заказа" });
  assert.equal(within(stages).getAllByRole("listitem").length, 5);
  assert.ok(
    stages
      .querySelector('[aria-current="step"]')
      ?.textContent?.includes("Прибыло"),
  );
  assert.ok(!screen.queryByRole("button", { name: "Посылка отправлена" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Подтвердить получение" }),
  );
  await waitFor(() => {
    if (
      !screen
        .getByRole("list", { name: "Этапы заказа" })
        .querySelector('[aria-current="step"]')
        ?.textContent?.includes("Получено")
    )
      throw new Error(
        "Receipt confirmation is not reflected in the progress yet",
      );
  });
  stages = screen.getByRole("list", { name: "Этапы заказа" });
  assert.ok(
    stages
      .querySelector('[aria-current="step"]')
      ?.textContent?.includes("Получено"),
  );
  const response = await agent.get("/api/orders/order-demo").expect(200);
  assert.equal(response.body.order.status, "completed");
});

test("workspace next steps come from real offers and a delivery awaiting the customer's confirmation", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  fixture.store.run("UPDATE orders SET status='arrived' WHERE id='order-demo'");
  mount("/dashboard");
  const attention = within(
    await screen.findByRole("region", { name: "С чего продолжить" }),
  );
  const confirm = attention.getByRole("link", {
    name: /Подтвердить получение/,
  });
  assert.equal(confirm.getAttribute("href"), "/orders/order-demo");
  assert.ok(attention.getByRole("link", { name: /Сравнить 1 отклик/ }));
  assert.ok(!attention.queryByText("Посылка отправлена"));
  fireEvent.click(confirm);
  assert.ok(
    await screen.findByRole("button", { name: "Подтвердить получение" }),
  );
});

test("an author edits a request and closes it after confirming", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  const { id } = (await agent.post("/api/requests").send({
    title: "Собрать шкаф", description: "Нужно собрать шкаф, инструкция есть.",
    category: "repair", city: "Бар", budget: 40, kind: "service",
  }).expect(201)).body;
  mount(`/requests/${id}`);
  fireEvent.click(await screen.findByRole("button", { name: "Изменить заявку" }));
  const form = within(screen.getByRole("dialog", { name: "Изменить заявку" }));
  fireEvent.change(form.getByLabelText(/^Бюджет, €/), { target: { value: "90" } });
  fireEvent.click(form.getByRole("button", { name: "Сохранить изменения" }));
  await waitFor(() => {
    if (screen.queryByRole("dialog")) throw new Error("Dialog is still open");
  });
  const saved = (await agent.get(`/api/requests/${id}`).expect(200)).body.item;
  assert.deepEqual([saved.budget, saved.title, saved.serviceCities], [90, "Собрать шкаф", ["Бар"]]);

  fireEvent.click(screen.getByRole("button", { name: "Закрыть заявку" }));
  const confirm = () => within(screen.getByRole("dialog", { name: "Закрыть заявку?" }));
  fireEvent.click(confirm().getByRole("button", { name: "Отмена" }));
  assert.equal((await agent.get(`/api/requests/${id}`).expect(200)).body.item.status, "open");
  fireEvent.click(screen.getByRole("button", { name: "Закрыть заявку" }));
  fireEvent.click(confirm().getByRole("button", { name: "Закрыть заявку" }));
  await screen.findByText("Заявка закрыта");
  assert.ok(!screen.queryByRole("button", { name: "Изменить заявку" }));
});

test("delivery answers expose their expanded state and closing a save notification keeps the favorite", async () => {
  mount("/delivery");
  const question = await screen.findByRole("button", {
    name: "Как узнать стоимость?",
  });
  const content = document.getElementById(
    question.getAttribute("aria-controls")!,
  )!;
  assert.equal(question.getAttribute("aria-expanded"), "false");
  assert.equal(content.getAttribute("aria-hidden"), "true");
  assert.ok(content.hasAttribute("inert"));
  fireEvent.click(question);
  assert.equal(question.getAttribute("aria-expanded"), "true");
  assert.equal(content.getAttribute("aria-hidden"), "false");
  assert.ok(!content.hasAttribute("inert"));
  fireEvent.click(question);
  assert.equal(content.getAttribute("aria-hidden"), "true");
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Основная навигация" }),
    ).getByRole("link", { name: "Услуги и товары" }),
  );
  const items = await cards();
  fireEvent.click(
    within(items[0]).getByRole("button", { name: "В избранное" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Закрыть уведомление" }));
  assert.ok(!screen.queryByRole("button", { name: "Закрыть уведомление" }));
  assert.equal(
    within(items[0])
      .getByRole("button", { name: "Убрать из избранного" })
      .getAttribute("aria-pressed"),
    "true",
  );
});

test("an arbiter can open the listings tab and publish from the header", async () => {
  await agent.post("/api/auth/demo").send({ role: "arbiter" }).expect(200);
  mount("/dashboard?tab=listings");
  await screen.findByRole("region", { name: "Мои объявления" });
  fireEvent.click(header().getByRole("button", { name: "Добавить объявление" }));
  const form = within(screen.getByRole("dialog", { name: "Ваше предложение" }));
  const title = "Настольная лампа для чтения";
  fireEvent.change(form.getByLabelText("Название предложения"), {
    target: { value: title },
  });
  fireEvent.change(form.getByLabelText("Расскажите о своём предложении"), {
    target: {
      value: "Продаю настольную лампу, она исправна и готова к самовывозу.",
    },
  });
  fireEvent.click(form.getByRole("button", { name: "Продолжить" }));
  fireEvent.click(form.getByRole("button", { name: "Продолжить" }));
  fireEvent.change(form.getByLabelText("Стоимость от, €"), {
    target: { value: "25" },
  });
  fireEvent.click(form.getByRole("button", { name: "Опубликовать предложение" }));
  await screen.findByRole("heading", { level: 1, name: title });
  const { listings } = (await agent.get("/api/dashboard").expect(200)).body;
  assert.ok(listings.some((item: { title: string }) => item.title === title));
});

test("a listing can be offered for exchange and found with the filter", async () => {
  await agent.post("/api/auth/demo").send({ role: "arbiter" }).expect(200);
  mount("/dashboard?tab=listings");
  await screen.findByRole("region", { name: "Мои объявления" });
  fireEvent.click(header().getByRole("button", { name: "Добавить объявление" }));
  const form = within(screen.getByRole("dialog", { name: "Ваше предложение" }));
  const title = "Велосипед в обмен на самокат";
  fireEvent.change(form.getByLabelText("Название предложения"), { target: { value: title } });
  fireEvent.change(form.getByLabelText("Расскажите о своём предложении"), {
    target: { value: "Меняю исправный велосипед на взрослый самокат." },
  });
  fireEvent.click(form.getByRole("button", { name: "Продолжить" }));
  fireEvent.click(form.getByRole("button", { name: "Продолжить" }));
  fireEvent.click(form.getByRole("radio", { name: "Обмен" }));
  assert.equal(form.queryByLabelText("Стоимость от, €"), null);
  fireEvent.click(form.getByRole("button", { name: "Опубликовать предложение" }));
  await screen.findByRole("heading", { level: 1, name: title });
  assert.ok(screen.getAllByText("Обмен").length);

  cleanup();
  mount("/?exchange=1");
  const items = await cards(1);
  assert.deepEqual(items.map((item) => within(item).getByRole("heading").textContent), [title]);
  assert.ok(within(items[0]).getByText("Обмен"));
  assert.equal(within(items[0]).queryByText(/€/), null);
});

test("a registered author can edit a listing from its primary action", async () => {
  const registration = await agent.post("/api/auth/register").send({
    name: "Владелец объявления",
    email: "listing-owner@example.test",
    password: "listing-edit-strong-password",
    city: "Бар",
    contact: "Связь через площадку",
    role: "customer",
  }).expect(201);
  const { id } = (await agent.post("/api/listings").send({
    title: "Настольная лампа в Баре",
    description: "Лампа в хорошем состоянии, забрать можно в центре города.",
    category: "goods",
    city: "Бар",
    price: 20,
    unit: "товар",
  }).expect(201)).body;

  mount(`/listings/${id}`);
  const edit = await screen.findByRole("button", {
    name: "Редактировать объявление",
  });
  assert.ok(edit.closest(".listing-primary-action"));
  fireEvent.click(edit);
  const price = await screen.findByRole("spinbutton", { name: "Цена в евро" });
  const dialog = within(screen.getByRole("dialog", {
    name: "Редактировать объявление",
  }));
  assert.equal((price as HTMLInputElement).value, "20");
  fireEvent.change(price, { target: { value: "35" } });
  fireEvent.click(dialog.getByRole("button", { name: "Сохранить изменения" }));
  await screen.findByText("Объявление обновлено");

  const { item } = (await agent.get(`/api/listings/${id}`).expect(200)).body;
  assert.equal(item.price, 35);
  assert.equal(item.providerId, registration.body.user.id);
});

test("a listing opens the chat already started with its author instead of a new message form", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  const first = mount("/listings/l-repair");
  await screen.findByRole("button", { name: "Меню аккаунта" });
  const [write] = await screen.findAllByRole("button", { name: "Написать автору" });
  fireEvent.click(write);
  fireEvent.change(await screen.findByLabelText("Ваше сообщение"), {
    target: { value: "Здравствуйте! Ещё актуально?" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Отправить сообщение" }));
  await screen.findByText("Здравствуйте! Ещё актуально?");
  first.unmount();

  mount("/listings/l-repair");
  const [open] = await screen.findAllByRole("button", { name: "Открыть переписку" });
  assert.equal(screen.queryByRole("button", { name: "Написать автору" }), null);
  fireEvent.click(open);
  await screen.findByText("Здравствуйте! Ещё актуально?");
  assert.equal(screen.queryByRole("dialog"), null);
});

test("a buyer offers a deal from a listing and the author confirms it in the chat", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  const buyerPage = mount("/listings/l-repair");
  await screen.findByRole("button", { name: "Меню аккаунта" });
  fireEvent.click(await screen.findByRole("button", { name: "Предложить сделку" }));
  const form = within(await screen.findByRole("dialog"));
  fireEvent.change(form.getByLabelText("Что нужно"), { target: { value: "Повесить три полки в спальне" } });
  fireEvent.change(form.getByLabelText("Ваша цена, €"), { target: { value: "40" } });
  fireEvent.change(form.getByLabelText("Срок"), { target: { value: "В субботу утром" } });
  fireEvent.click(form.getByRole("button", { name: "Отправить автору" }));
  await screen.findByText("Ждёт ответа автора");
  await screen.findByRole("button", { name: "Отозвать предложение" });
  assert.equal(screen.queryByRole("button", { name: "Подтвердить сделку" }), null);
  assert.equal(screen.queryByRole("button", { name: "Предложить сделку" }), null);
  buyerPage.unmount();
  client.clear();

  await agent.post("/api/auth/demo").send({ role: "provider" }).expect(200);
  const { conversationId } = fixture.store.get<{ conversationId: string }>("SELECT conversationId FROM listing_deals")!;
  mount(`/dashboard/messages/${conversationId}`);
  fireEvent.click(await screen.findByRole("button", { name: "Подтвердить сделку" }));
  fireEvent.click(await screen.findByRole("link", { name: "Открыть сделку" }));
  await screen.findByRole("button", { name: /Отметить выполнение/ });
});

test("personal workspace links to the order list and shows listings", async () => {
  await agent.post("/api/auth/demo").send({ role: "provider" }).expect(200);
  mount("/dashboard");
  await screen.findByRole("heading", { name: "Последние заказы" });
  const tabs = within(
    screen.getByRole("navigation", { name: "Разделы кабинета" }),
  );
  assert.ok(!tabs.queryByRole("button", { name: /^Споры/ }));
  assert.ok(tabs.getByRole("button", { name: /^Мои объявления/ }));
  fireEvent.click(screen.getByRole("button", { name: "Меню аккаунта" }));
  fireEvent.click(screen.getByRole("link", { name: "Мои объявления" }));
  const collection = within(
    await screen.findByRole("region", { name: "Мои объявления" }),
  );
  const response = await agent.get("/api/dashboard").expect(200);
  assert.equal(
    collection.getAllByRole("article").length,
    response.body.listings.length,
  );
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Личное пространство" }),
    ).getByRole("link", { name: "Мои заказы" }),
  );
  assert.ok(
    await screen.findByRole("heading", { level: 1, name: "Мои заказы." }),
  );
});

test("profile settings can be found in the workspace and save contact details", async () => {
  await agent.post("/api/auth/demo").send({ role: "provider" }).expect(200);
  mount("/dashboard");
  fireEvent.click(
    await screen.findByRole("link", { name: /^Профиль и контакты Имя/ }),
  );
  await screen.findByRole("heading", { name: "Профиль и контакты", level: 1 });
  const viber = await screen.findByRole("textbox", { name: "Viber" });
  const save = screen.getByRole("button", { name: "Сохранить профиль" });
  assert.equal((save as HTMLButtonElement).disabled, true);
  fireEvent.change(viber, { target: { value: "+382 (67) 123-456" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Telegram" }), {
    target: { value: "@master_profile" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /^Показывать Viber/ }));
  fireEvent.click(save);
  await screen.findByText("Профиль сохранён");
  assert.equal((viber as HTMLInputElement).value, "+38267123456");
  const { profile } = (await agent.get("/api/profile").expect(200)).body;
  assert.equal(profile.telegram, "master_profile");
  assert.equal(profile.showListingContacts, true);
});

test("signed-in users can return to their workspace from favorites", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  mount("/dashboard");
  const workspace = within(
    await screen.findByRole("navigation", { name: "Личное пространство" }),
  );
  fireEvent.click(workspace.getByRole("link", { name: "Избранное" }));
  await screen.findByRole("heading", { level: 1, name: /^Избранное/ });
  const back = screen.getByRole("link", {
    name: "В личный кабинет",
    exact: true,
  });
  fireEvent.click(back);
  await screen.findByRole("navigation", { name: "Личное пространство" });
});

test("the mobile home header shows unread messages and opens them", async () => {
  const signedIn = await agent
    .post("/api/auth/demo")
    .send({ role: "provider" })
    .expect(200);
  fixture.store.notify(
    signedIn.body.user.id,
    "Новое сообщение: Ремонт",
    "/dashboard/messages/pm-129",
  );
  const { container } = mount("/");
  // The site header is hidden on the phone home page, so it needs its own bell.
  const header = await waitFor(() => {
    const element = container.querySelector<HTMLElement>(
      ".mobile-discovery-brand .mobile-notifications",
    );
    // Not assert.ok: on Node 22 each failed attempt rereads this whole file to word its message.
    if (!element?.querySelector(".notification-badge")) throw new Error("no unread badge yet");
    return element;
  });
  fireEvent.click(within(header).getByRole("button", { name: /^Уведомления \(\d+\)$/ }));
  const message = await within(header).findByRole("link", { name: /Новое сообщение/ });
  assert.equal(message.getAttribute("href"), "/dashboard/messages/pm-129");
});

test("private orders require sign-in and arbiter workspace exposes disputes", async () => {
  mount("/orders");
  assert.ok(await screen.findByRole("button", { name: "Войти в аккаунт" }));
  assert.ok(!screen.queryByRole("list", { name: "Список заказов" }));
  cleanup();
  client.clear();
  await Promise.allSettled([...inflight]);
  await agent.post("/api/auth/demo").send({ role: "arbiter" }).expect(200);
  mount("/dashboard?tab=incidents");
  const tabs = within(
    await screen.findByRole("navigation", { name: "Разделы кабинета" }),
  );
  assert.equal(
    tabs.getByRole("button", { name: /^Мои объявления/ }).getAttribute("aria-pressed"),
    "false",
  );
  assert.equal(
    tabs.getByRole("button", { name: /^Споры/ }).getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(await screen.findByRole("region", { name: "Споры" }));
});

test("operator page denies ordinary users and moderators can hide a listing with a recorded reason", async () => {
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  mount("/operator");
  assert.ok(await screen.findByRole("heading", { name: "Доступ ограничен" }));
  assert.ok(!screen.queryByRole("navigation", { name: "Разделы панели" }));
  cleanup();
  client.clear();
  await Promise.allSettled([...inflight]);
  await agent.post("/api/auth/demo").send({ role: "operator" }).expect(200);
  mount("/operator?tab=listings&q=Кондиционер");
  const table = within(
    await screen.findByRole("table", { name: "Предложения сервиса" }),
  );
  const row = table
    .getAllByRole("row")
    .find((row) => row.textContent?.includes("Кондиционер снова как новый"))!;
  fireEvent.click(
    within(row).getByRole("button", { name: "Скрыть", exact: true }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Скрыть предложение" }),
  );
  fireEvent.change(dialog.getByLabelText("Причина решения"), {
    target: { value: "Предложение временно скрыто для проверки описания." },
  });
  fireEvent.click(
    dialog.getByRole("button", { name: "Скрыть предложение", exact: true }),
  );
  await waitFor(() => {
    if (screen.queryByRole("dialog"))
      throw new Error("Moderation is still pending");
  });
  await waitFor(() =>
    assert.ok(screen.getByText("Скрыто оператором", { exact: true })),
  );
  const response = await agent.get("/api/operator/audit").expect(200);
  assert.equal(response.body.items[0].action, "listing.hide");
  assert.match(response.body.items[0].reason, /проверки описания/);
  const publicListing = await agent
    .get("/api/listings?ids=l-repair")
    .expect(200);
  assert.equal(publicListing.body.items.length, 0);
  fireEvent.click(
    screen.getByRole("button", { name: "Снять скрытие", exact: true }),
  );
  const restore = within(screen.getByRole("dialog", { name: "Снять скрытие" }));
  fireEvent.change(restore.getByLabelText("Причина решения"), {
    target: { value: "Проверка завершена, предложение снова доступно." },
  });
  fireEvent.click(
    restore.getByRole("button", { name: "Снять скрытие", exact: true }),
  );
  await waitFor(() => {
    if (screen.queryByRole("dialog"))
      throw new Error("Restore is still pending");
  });
  await waitFor(() =>
    assert.ok(screen.getByText("В каталоге", { selector: ".operator-badge" })),
  );
});

test("a guest report resumes after sign-in and operator review hides the target and notifies its reporter", async () => {
  mount("/listings/l-repair");
  fireEvent.click(
    await screen.findByRole("button", { name: "Пожаловаться на предложение" }),
  );
  const auth = within(
    await screen.findByRole("dialog", { name: "С возвращением" }),
  );
  fireEvent.click(
    await auth.findByRole("button", { name: "Заказчик", exact: true }),
  );
  const report = within(
    await screen.findByRole("dialog", { name: "Сообщить о проблеме" }),
  );
  fireEvent.change(report.getByLabelText("Причина обращения"), {
    target: { value: "fraud" },
  });
  fireEvent.change(report.getByLabelText("Что произошло?"), {
    target: {
      value:
        "Описание предложения вводит в заблуждение, прошу проверить условия.",
    },
  });
  fireEvent.click(report.getByRole("button", { name: "Отправить обращение" }));
  await waitFor(() => {
    if (screen.queryByRole("dialog"))
      throw new Error("Report submission is pending");
  });
  cleanup();
  client.clear();
  await Promise.allSettled([...inflight]);
  await agent.post("/api/auth/demo").send({ role: "operator" }).expect(200);
  mount("/operator");
  fireEvent.click(
    await screen.findByRole("button", { name: "Рассмотреть", exact: true }),
  );
  const review = within(
    screen.getByRole("dialog", { name: "Рассмотрение обращения" }),
  );
  assert.ok(review.getByText(/вводит в заблуждение/));
  fireEvent.change(review.getByLabelText("Действие над объектом"), {
    target: { value: "hide" },
  });
  fireEvent.change(review.getByLabelText("Решение и основание"), {
    target: { value: "Предложение скрыто до уточнения указанных условий." },
  });
  fireEvent.click(review.getByRole("button", { name: "Сохранить решение" }));
  await waitFor(() => {
    if (screen.queryByRole("dialog"))
      throw new Error("Report review is pending");
  });
  const reports = await agent
    .get("/api/operator/reports?state=resolved")
    .expect(200);
  assert.equal(reports.body.items.length, 1);
  assert.equal(reports.body.items[0].status, "resolved");
  await agent.post("/api/auth/demo").send({ role: "customer" }).expect(200);
  const notifications = await agent.get("/api/notifications").expect(200);
  assert.ok(
    notifications.body.items.some((item: { text: string }) =>
      item.text.includes("Предложение скрыто до уточнения"),
    ),
  );
});

test("guest saved snapshots and recently viewed items are checked against current public visibility", async () => {
  const item = (await agent.get("/api/listings/l-repair").expect(200)).body
    .item;
  localStorage.setItem("blizu.guest-saved.v1", JSON.stringify([item]));
  localStorage.setItem("blizu.recent.v1", JSON.stringify([item]));
  await agent.post("/api/auth/demo").send({ role: "operator" }).expect(200);
  await agent
    .patch("/api/operator/listings/l-repair")
    .send({
      action: "hide",
      reason: "Предложение скрыто по результатам проверки команды.",
    })
    .expect(200);
  await agent.post("/api/auth/logout").send({}).expect(200);
  mount("/favorites");
  await screen.findByRole("heading", { name: "Сохраните полезные контакты" });
  assert.equal(screen.queryAllByRole("article").length, 0);
  assert.ok(!screen.queryByRole("link", { name: item.title, exact: true }));
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Основная навигация" }),
    ).getByRole("link", { name: "Услуги и товары" }),
  );
  await cards();
  assert.ok(!screen.queryByRole("link", { name: item.title, exact: true }));
  assert.ok(!screen.queryByRole("heading", { name: "Вы недавно смотрели" }));
});

test("operator user controls block and unblock an account and the audit tab shows both changes", async () => {
  await agent.post("/api/auth/demo").send({ role: "operator" }).expect(200);
  mount("/operator?tab=users&q=Сергей");
  const users = within(
    await screen.findByRole("table", { name: "Пользователи сервиса" }),
  );
  fireEvent.click(
    users.getByRole("button", { name: "Блокировать", exact: true }),
  );
  let dialog = within(
    screen.getByRole("dialog", { name: "Блокировать", exact: true }),
  );
  fireEvent.change(dialog.getByLabelText("Причина решения"), {
    target: { value: "Аккаунт временно заблокирован для проверки обращений." },
  });
  fireEvent.click(
    dialog.getByRole("button", { name: "Блокировать", exact: true }),
  );
  await waitFor(() => {
    if (screen.queryByRole("dialog")) throw new Error("Blocking is pending");
  });
  fireEvent.change(screen.getByLabelText("Фильтр панели"), {
    target: { value: "blocked" },
  });
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Снять блокировку",
      exact: true,
    }),
  );
  dialog = within(
    screen.getByRole("dialog", { name: "Снять блокировку", exact: true }),
  );
  fireEvent.change(dialog.getByLabelText("Причина решения"), {
    target: { value: "Проверка завершена, доступ участника восстановлен." },
  });
  fireEvent.click(
    dialog.getByRole("button", { name: "Снять блокировку", exact: true }),
  );
  await waitFor(() => {
    if (screen.queryByRole("dialog")) throw new Error("Unblocking is pending");
  });
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Разделы панели" }),
    ).getByRole("button", { name: "Журнал действий" }),
  );
  const audit = within(
    await screen.findByRole("table", { name: "Журнал действий оператора" }),
  );
  assert.ok(audit.getByText("Аккаунт заблокирован"));
  assert.ok(audit.getByText("Аккаунт разблокирован"));
  assert.ok(audit.getAllByText("Блокировка: да").length > 0);
  assert.ok(audit.getAllByText("Блокировка: нет").length > 0);
});

function useBotFixture() {
  fixture.store.close();
  fixture = createApp({
    store: new Store(":memory:"), demo: true, dataDir: dir, origin: "http://blizu.test",
    telegramBotToken: "test-bot-token", telegramBotUsername: "RyadomMonBot", telegramWebhookSecret: "test-secret",
  });
  agent = request.agent(fixture.app);
}
function useUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", { value, configurable: true });
  return () => Reflect.deleteProperty(navigator, "userAgent");
}
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const maria = { id: "777010", name: "Мария", username: "maria" };

test("PM-83: a phone offers the Telegram app, a code and the number login with a hint", async () => {
  useBotFixture();
  const restore = useUserAgent(iphone);
  try {
    mount();
    fireEvent.click(await header().findByRole("button", { name: "Войти" }));
    const link = await screen.findByRole("link", { name: "Войти через приложение Telegram" });
    const url = new URL(link.getAttribute("href")!);
    assert.equal(url.host + url.pathname, "t.me/RyadomMonBot");
    // One button only; the number login waits behind a link.
    assert.ok(!document.querySelector("script[data-telegram-login]"));
    fireEvent.click(screen.getByRole("button", { name: "Нет Telegram на этом телефоне?" }));
    assert.ok(screen.getByText("Кода не будет. Откройте Telegram и подтвердите вход."));
    assert.ok(document.querySelector('script[data-telegram-login="RyadomMonBot"]'), "the number login stays");
    assert.ok(!screen.queryByLabelText("Код от бота"));
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    const { code } = confirmTelegramLogin(fixture.store, url.searchParams.get("start")!, maria)!;
    fireEvent.change(screen.getByLabelText("Код от бота"), { target: { value: code } });
    fireEvent.click(screen.getByRole("button", { name: "Войти по коду" }));
    await waitFor(() => assert.ok(!screen.queryByLabelText("Код от бота")));
    assert.equal((await agent.get("/api/auth/me")).body.user.name, "Мария");
  } finally {
    restore();
  }
});

test("PM-83: a computer also offers the Telegram app first and the number login behind a link", async () => {
  useBotFixture();
  mount();
  fireEvent.click(await header().findByRole("button", { name: "Войти" }));
  assert.ok(await screen.findByRole("link", { name: "Войти через приложение Telegram" }));
  assert.ok(!document.querySelector("script[data-telegram-login]"));
  fireEvent.click(screen.getByRole("button", { name: "Нет приложения Telegram?" }));
  assert.ok(document.querySelector('script[data-telegram-login="RyadomMonBot"]'));

  // The bot's button finishes the login in another tab of this browser; this tab follows.
  const link = screen.getByRole("link", { name: "Войти через приложение Telegram" });
  const start = new URL(link.getAttribute("href")!).searchParams.get("start")!;
  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  const { linkToken } = confirmTelegramLogin(fixture.store, start, maria)!;
  fireEvent.focus(window);
  await Promise.allSettled([...inflight]);
  assert.ok(screen.getByLabelText("Код от бота"), "not signed in yet, so the form stays");
  await agent.post("/api/auth/telegram/app/finish").set("Origin", "http://blizu.test").send({ token: linkToken }).expect(200);
  fireEvent.focus(window);
  await waitFor(() => assert.ok(!screen.queryByLabelText("Код от бота")));
});

test("PM-81: the chats page links to the bot, with a QR code on a computer", async () => {
  useBotFixture();
  await agent.post("/api/auth/demo").set("Origin", "http://blizu.test").send({ role: "customer" });
  const tokens = () => fixture.store.get<{ n: number }>("SELECT COUNT(*) n FROM telegram_link_tokens")!.n;
  const first = mount("/dashboard/messages");
  assert.ok(await screen.findByRole("button", { name: "Подключить Telegram" }));
  assert.equal(tokens(), 0, "no link is made until it is needed");
  fireEvent.click(screen.getByRole("button", { name: "QR-код для телефона" }));
  assert.ok(await screen.findByRole("img", { name: "QR-код для входа в бота" }));
  assert.equal(tokens(), 1);
  assert.ok(screen.getByText("@RyadomMonBot"));
  first.unmount();
  client.clear();

  const at = new Date().toISOString();
  fixture.store.run(
    "INSERT INTO telegram_chat_links (userId,chatId,telegramUserId,linkedAt,consentAt,greetedAt) VALUES ('demo-customer','777011','777011',?,?,?)",
    at, at, at,
  );
  mount("/dashboard/messages");
  const link = await screen.findByRole("link", { name: "Открыть бота" });
  assert.equal(link.getAttribute("href"), "https://t.me/RyadomMonBot");
  assert.ok(!screen.queryByRole("button", { name: "Подключить Telegram" }));
});

test("PM-83: the bot button signs in at once in the same browser and asks in another one", async () => {
  useBotFixture();
  const start = async () => {
    const prepared = await agent.post("/api/auth/telegram/prepare").set("Origin", "http://blizu.test").send({});
    return confirmTelegramLogin(fixture.store, new URL(prepared.body.appUrl).searchParams.get("start")!, maria)!.linkToken;
  };
  const first = mount("/login/telegram#" + (await start()));
  await waitFor(async () => assert.equal((await agent.get("/api/auth/me")).body.user?.name, "Мария"));
  first.unmount();
  client.clear();

  agent = request.agent(fixture.app);
  const token = await start();
  agent = request.agent(fixture.app);
  mount("/login/telegram#" + token);
  assert.ok(await screen.findByText("Вы входите в Blizu как Мария."));
  assert.equal((await agent.get("/api/auth/me")).body.user, null);
  fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Войти" }));
  await waitFor(async () => assert.equal((await agent.get("/api/auth/me")).body.user?.name, "Мария"));
  cleanup();
  client.clear();

  mount("/login/telegram#" + token);
  assert.ok(await screen.findByText("Ссылка для входа устарела или уже использована. Начните вход заново."));
});

test("PM-86: the profile links Telegram through the app and offers the number behind a link", async () => {
  useBotFixture();
  await agent.post("/api/auth/demo").set("Origin", "http://blizu.test").send({ role: "customer" });
  const page = mount("/dashboard/profile");
  const link = await screen.findByRole("link", { name: "Привязать Telegram" });
  assert.equal(new URL(link.getAttribute("href")!).host, "t.me");
  assert.ok(!document.querySelector("script[data-telegram-login]"), "no phone number by default");
  fireEvent.click(screen.getByRole("button", { name: "Нет приложения Telegram?" }));
  assert.ok(document.querySelector('script[data-telegram-login="RyadomMonBot"]'));
  assert.ok(screen.getByText("Подтвердите по номеру телефона."));

  link.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(link);
  assert.equal(document.querySelectorAll("form form").length, 0);
  const viber = screen.getByLabelText("Viber");
  fireEvent.change(viber, { target: { value: "+38267000000" } });
  const start = new URL(link.getAttribute("href")!).searchParams.get("start")!;
  const { code } = confirmTelegramLogin(fixture.store, start, maria)!;
  fireEvent.change(screen.getByLabelText("Код от бота"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Привязать по коду" }));
  assert.ok(await screen.findByText("Вход через Telegram включён"));
  assert.equal((screen.getByLabelText("Viber") as HTMLInputElement).value, "+38267000000", "unsaved fields stay");
  page.unmount();
  client.clear();
});

test("PM-86: the bot button finishes linking and returns to the profile", async () => {
  useBotFixture();
  await agent.post("/api/auth/demo").set("Origin", "http://blizu.test").send({ role: "customer" });
  const prepared = await agent.post("/api/auth/telegram/prepare").set("Origin", "http://blizu.test").send({});
  const { linkToken } = confirmTelegramLogin(fixture.store, new URL(prepared.body.appUrl).searchParams.get("start")!, maria)!;
  mount("/login/telegram#" + linkToken);
  assert.ok(await screen.findByText("Вход через Telegram включён"));
  assert.equal((await agent.get("/api/auth/me")).body.user.id, "demo-customer");
});
