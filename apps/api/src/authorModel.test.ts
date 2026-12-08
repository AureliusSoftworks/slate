import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
  SLATE_AUTHOR_MODELS,
  SLATE_PROVIDER_SECRET_MIN_LENGTH,
} from "@slate/shared";
import { callSlateAuthorModel } from "./authorModel.js";
import { SlateHttpError } from "./errors.js";

const SECRET = "sk-slate-test-secret-value";
const PROMPT = "She set a brass key down.";

describe("callSlateAuthorModel", () => {
  it("rejects a credential shorter than the store already allows, and does not call", async () => {
    let called = false;
    const fetchImpl: typeof fetch = async () => {
      called = true;
      return new Response("nope");
    };
    await assert.rejects(
      () =>
        callSlateAuthorModel(
          { provider: "openai", apiKey: "x".repeat(SLATE_PROVIDER_SECRET_MIN_LENGTH - 1), prompt: PROMPT },
          fetchImpl,
        ),
      (error: unknown) => error instanceof SlateHttpError && error.code === "invalid_secret",
    );
    assert.equal(called, false);
  });

  it("sends the resolved brain-dump to OpenAI once and returns the draft", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push({ url: String(url), init: init ?? {} });
      return jsonResponse({
        choices: [{ message: { content: "The lamp stayed lit." } }],
      });
    };
    const draft = await callSlateAuthorModel(
      { provider: "openai", apiKey: SECRET, prompt: PROMPT },
      fetchImpl,
    );
    assert.equal(draft, "The lamp stayed lit.");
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
    assert.equal(body.messages.find((message) => message.role === "user")?.content, PROMPT);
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
      assert.equal(body.messages[0]?.content, PROMPT);
      assert.equal(JSON.stringify(body).includes(SECRET), false);
      return jsonResponse({
        content: [
          { type: "thinking", thinking: "not the draft" },
          { type: "text", text: "The harbor kept the key." },
        ],
      });
    };
    const draft = await callSlateAuthorModel(
      { provider: "anthropic", apiKey: SECRET, prompt: PROMPT },
      fetchImpl,
    );
    assert.equal(draft, "The harbor kept the key.");
  });

  it("surfaces a failed response and redacts the key", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({ error: `refused ${SECRET}` }, 500);
    await assert.rejects(
      () => callSlateAuthorModel({ provider: "openai", apiKey: SECRET, prompt: PROMPT }, fetchImpl),
      (error: unknown) => {
        assert.ok(error instanceof SlateHttpError);
        assert.equal(error.code, "author_model_failed");
        assert.equal(error.message.includes(SECRET), false);
        assert.match(error.message, /manuscript was not changed/);
        return true;
      },
    );
  });

  it("surfaces a timeout and does not return a draft", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    await assert.rejects(
      () => callSlateAuthorModel({ provider: "anthropic", apiKey: SECRET, prompt: PROMPT }, fetchImpl),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "author_model_timeout" &&
        error.message.includes("manuscript was not changed"),
    );
  });

  it("rejects an empty model body instead of inventing prose", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse({ choices: [{ message: { content: "  " } }] });
    await assert.rejects(
      () => callSlateAuthorModel({ provider: "openai", apiKey: SECRET, prompt: PROMPT }, fetchImpl),
      (error: unknown) => error instanceof SlateHttpError && error.code === "author_model_failed",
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
