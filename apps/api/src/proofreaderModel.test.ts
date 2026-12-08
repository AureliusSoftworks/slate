import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
  SLATE_AUTHOR_MODELS,
  SLATE_PROVIDER_SECRET_MIN_LENGTH,
} from "@slate/shared";
import { SlateHttpError } from "./errors.js";
import { callSlateProofreaderModel } from "./proofreaderModel.js";

const SECRET = "sk-slate-test-secret-value";
const PASSAGE = `${"The hall was quiet. ".repeat(6)}She lost teh key.`;

describe("callSlateProofreaderModel", () => {
  it("rejects a credential shorter than the store already allows, and does not call", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response("nope");
    };
    await assert.rejects(
      () =>
        callSlateProofreaderModel(
          {
            provider: "openai",
            apiKey: "x".repeat(SLATE_PROVIDER_SECRET_MIN_LENGTH - 1),
            passage: PASSAGE,
          },
          fetchImpl,
        ),
      (error: unknown) => error instanceof SlateHttpError && error.code === "invalid_secret",
    );
    assert.equal(called, false);
  });

  it("sends the long selection to OpenAI once and returns the correction", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push({ url: String(url), init: init ?? {} });
      return jsonResponse({
        choices: [{ finish_reason: "stop", message: { content: "She lost the key near the door." } }],
      });
    };
    const correction = await callSlateProofreaderModel(
      { provider: "openai", apiKey: SECRET, passage: PASSAGE },
      fetchImpl,
    );
    assert.equal(correction, "She lost the key near the door.");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.url, "https://api.openai.com/v1/chat/completions");
    const headers = headersOf(seen[0]!.init);
    assert.equal(headers.authorization, `Bearer ${SECRET}`);
    const body = JSON.parse(String(seen[0]!.init.body)) as {
      model: string;
      max_completion_tokens: number;
      reasoning_effort: string;
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(body.model, SLATE_AUTHOR_MODELS.openai);
    assert.equal(body.max_completion_tokens, SLATE_AUTHOR_MAX_OUTPUT_TOKENS);
    assert.equal(body.reasoning_effort, "none");
    assert.equal(body.messages.find((message) => message.role === "user")?.content, PASSAGE.trim());
    assert.equal(JSON.stringify(body).includes(SECRET), false);
    assert.ok(seen[0]!.init.signal);
  });

  it("reads an Anthropic text block and ignores a thinking block", async () => {
    const fetchImpl: typeof fetch = async (url, init) => {
      assert.equal(String(url), "https://api.anthropic.com/v1/messages");
      const headers = headersOf(init ?? {});
      assert.equal(headers["x-api-key"], SECRET);
      const body = JSON.parse(String(init?.body)) as { model: string; messages: Array<{ content: string }> };
      assert.equal(body.model, SLATE_AUTHOR_MODELS.anthropic);
      assert.equal(body.messages[0]?.content, PASSAGE.trim());
      assert.equal(JSON.stringify(body).includes(SECRET), false);
      return jsonResponse({
        content: [
          { type: "thinking", thinking: "not the correction" },
          { type: "text", text: "She lost the key near the door." },
        ],
        stop_reason: "end_turn",
      });
    };
    const correction = await callSlateProofreaderModel(
      { provider: "anthropic", apiKey: SECRET, passage: PASSAGE },
      fetchImpl,
    );
    assert.equal(correction, "She lost the key near the door.");
  });

  it("surfaces a failed response and redacts the key", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse({ error: `refused ${SECRET}` }, 500);
    await assert.rejects(
      () => callSlateProofreaderModel({ provider: "openai", apiKey: SECRET, passage: PASSAGE }, fetchImpl),
      (error: unknown) => {
        assert.ok(error instanceof SlateHttpError);
        assert.equal(error.code, "proofreader_model_failed");
        assert.equal(error.message.includes(SECRET), false);
        assert.match(error.message, /manuscript was not changed/);
        return true;
      },
    );
  });

  it("surfaces a timeout and does not return a correction", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    await assert.rejects(
      () => callSlateProofreaderModel({ provider: "anthropic", apiKey: SECRET, passage: PASSAGE }, fetchImpl),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "proofreader_model_timeout" &&
        error.message.includes("manuscript was not changed"),
    );
  });

  it("rejects an empty model body instead of inventing a correction", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse({ choices: [{ message: { content: "  " } }] });
    await assert.rejects(
      () => callSlateProofreaderModel({ provider: "openai", apiKey: SECRET, passage: PASSAGE }, fetchImpl),
      (error: unknown) => error instanceof SlateHttpError && error.code === "proofreader_model_failed",
    );
  });

  it("rejects a cut-off correction instead of returning a partial passage", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        choices: [{ finish_reason: "length", message: { content: "She lost the" } }],
      });
    await assert.rejects(
      () => callSlateProofreaderModel({ provider: "openai", apiKey: SECRET, passage: PASSAGE }, fetchImpl),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "proofreader_model_failed" &&
        error.message.includes("cut off"),
    );
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function headersOf(init: RequestInit): Record<string, string> {
  const headers = new Headers(init.headers);
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    record[key.toLowerCase()] = value;
  });
  return record;
}
