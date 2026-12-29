import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import request from "supertest";
import {
  extractPerplexityOutputText,
  listingDescriptionPrompt,
  listingImprovementPrompt,
  registerListingDescriptionRoute,
} from "./perplexity-listing.js";

test("listing prompt uses only supplied facts and sets the requested language", () => {
  const prompt = listingDescriptionPrompt({
    language: "ru",
    title: "Ремонт кондиционеров",
    description: "Обслуживаю бытовые кондиционеры.",
    category: "repair",
    city: "Бар",
    price: "25",
    unit: "час",
  });
  assert.match(prompt, /Ремонт кондиционеров/);
  assert.match(prompt, /Обслуживаю бытовые кондиционеры/);
  assert.match(prompt, /Russian/);
  assert.match(prompt, /Do not browse the web/);
  assert.match(prompt, /Do not change or invent the price/);
});

test("Perplexity output parser supports output_text and structured message content", () => {
  assert.equal(
    extractPerplexityOutputText({ output_text: "  Draft text  " }),
    "Draft text",
  );
  assert.equal(
    extractPerplexityOutputText({
      output: [
        { type: "reasoning", content: [] },
        {
          type: "message",
          content: [
            { type: "output_text", text: "First sentence." },
            { type: "output_text", text: "Second sentence." },
          ],
        },
      ],
    }),
    "First sentence.\nSecond sentence.",
  );
  assert.equal(extractPerplexityOutputText({ output: [] }), "");
});

test("listing description route uses fast effort and returns the generated draft", async () => {
  const originalFetch = globalThis.fetch;
  let sentBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ output_text: "Ремонтирую бытовые кондиционеры в Баре. Обслуживаю технику по предварительной договорённости." }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const app = express();
    app.use(express.json());
    registerListingDescriptionRoute(
      app,
      "test-perplexity-key",
      (_req, _res, next) => next(),
    );
    const response = await request(app)
      .post("/api/listings/ai-description")
      .send({
        language: "ru",
        title: "Ремонт кондиционеров",
        description: "Обслуживаю бытовые кондиционеры.",
        category: "repair",
        city: "Бар",
        price: "25",
        unit: "час",
      })
      .expect(200);
    assert.equal(
      response.body.description,
      "Ремонтирую бытовые кондиционеры в Баре. Обслуживаю технику по предварительной договорённости.",
    );
    assert.equal(sentBody?.effort, "fast");
    assert.deepEqual(sentBody?.tools, []);
    assert.match(String((sentBody as { input?: unknown })?.input), /Ремонт кондиционеров/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("listing prompt does not include a city when none was selected", () => {
  const prompt = listingDescriptionPrompt({
    language: "ru",
    title: "Ремонт кондиционеров",
    description: "Обслуживаю бытовые кондиционеры.",
    category: "repair",
    city: "",
    price: "",
    unit: "услуга",
  });
  assert.doesNotMatch(prompt, /City\/service area:/);
  assert.match(prompt, /not specified/);
});

test("listing improvement prompt preserves facts and forbids invented details", () => {
  const prompt = listingImprovementPrompt({
    language: "ru",
    text: "Ремонт кондиционеров делаю быстро.",
  });
  assert.match(prompt, /Ремонт кондиционеров делаю быстро/);
  assert.match(prompt, /Do not add or infer a city, price/);
  assert.match(prompt, /Correct spelling, grammar/);
});

test("listing improvement route returns revised text using the fast Perplexity request", async () => {
  const originalFetch = globalThis.fetch;
  let sentBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(
      JSON.stringify({ output_text: "Профессионально выполняю ремонт бытовых кондиционеров." }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  try {
    const app = express();
    app.use(express.json());
    registerListingDescriptionRoute(app, "test-perplexity-key", (_req, _res, next) => next());
    const response = await request(app)
      .post("/api/listings/ai-improve")
      .send({ language: "ru", text: "Ремонт кондиционеров делаю быстро и качественно." })
      .expect(200);
    assert.equal(response.body.description, "Профессионально выполняю ремонт бытовых кондиционеров.");
    assert.equal(sentBody?.effort, "fast");
    assert.deepEqual(sentBody?.tools, []);
    assert.match(String((sentBody as { input?: unknown })?.input), /Do not add or infer a city, price/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
