import {
  SLATE_AUTHOR_CALL_TIMEOUT_MS,
  SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
  SLATE_AUTHOR_MODELS,
  SLATE_PROVIDER_SECRET_MIN_LENGTH,
  type SlateModelProvider,
} from "@slate/shared";
import { SlateHttpError } from "./errors.js";

const SLATE_AUTHOR_INSTRUCTION =
  "Write the canvas prose for this brain-dump. Return only the prose, with no title and no commentary.";

/** Chat Completions reasoning models return visible prose when effort is none. */
const OPENAI_REASONING_EFFORT = "none";

/** Messages API version header. It is not a model id. */
const ANTHROPIC_API_VERSION = "2023-06-01";

/** Haiku thinks unless this is set. The draft is the text block, not the thinking. */
const ANTHROPIC_THINKING_DISABLED = "disabled";

const AUTHOR_ENDPOINTS = Object.freeze({
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
});

const FAILURE_TEXT_LIMIT = 240;

export interface SlateAuthorModelCall {
  provider: SlateModelProvider;
  apiKey: string;
  /** Brain-dump with known tokens already resolved. */
  prompt: string;
}

/**
 * One Author completion against the stored provider.
 * A failure, an empty body, or a timeout throws. This does not invent a draft.
 */
export async function callSlateAuthorModel(
  input: SlateAuthorModelCall,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const apiKey = input.apiKey.trim();
  if (apiKey.length < SLATE_PROVIDER_SECRET_MIN_LENGTH) {
    throw new SlateHttpError(400, "invalid_secret", "That credential is too short to store.");
  }
  const prompt = input.prompt.trim();
  if (!prompt) {
    throw new SlateHttpError(
      400,
      "empty_author_prompt",
      "The Author had no resolved prose to send. The manuscript was not changed.",
    );
  }
  switch (input.provider) {
    case "openai":
      return requestOpenAi(apiKey, prompt, fetchImpl);
    case "anthropic":
      return requestAnthropic(apiKey, prompt, fetchImpl);
    default: {
      const unknown: never = input.provider;
      throw new SlateHttpError(400, "invalid_provider", `Unknown provider ${String(unknown)}.`);
    }
  }
}

async function requestOpenAi(apiKey: string, prompt: string, fetchImpl: typeof fetch): Promise<string> {
  const body = await postJson(
    AUTHOR_ENDPOINTS.openai,
    apiKey,
    {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    {
      model: SLATE_AUTHOR_MODELS.openai,
      reasoning_effort: OPENAI_REASONING_EFFORT,
      max_completion_tokens: SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
      messages: [
        { role: "system", content: SLATE_AUTHOR_INSTRUCTION },
        { role: "user", content: prompt },
      ],
    },
    fetchImpl,
  );
  return readDraft(body, readOpenAiDraft, apiKey);
}

async function requestAnthropic(
  apiKey: string,
  prompt: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const body = await postJson(
    AUTHOR_ENDPOINTS.anthropic,
    apiKey,
    {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_API_VERSION,
      "content-type": "application/json",
    },
    {
      model: SLATE_AUTHOR_MODELS.anthropic,
      max_tokens: SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
      thinking: { type: ANTHROPIC_THINKING_DISABLED },
      system: SLATE_AUTHOR_INSTRUCTION,
      messages: [{ role: "user", content: prompt }],
    },
    fetchImpl,
  );
  return readDraft(body, readAnthropicDraft, apiKey);
}

async function postJson(
  url: string,
  apiKey: string,
  headers: Record<string, string>,
  payload: unknown,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SLATE_AUTHOR_CALL_TIMEOUT_MS),
    });
  } catch (error) {
    if (isTimeout(error)) {
      throw new SlateHttpError(
        504,
        "author_model_timeout",
        "The Author model call timed out. The manuscript was not changed.",
      );
    }
    const message = error instanceof Error ? error.message : "The Author model call failed.";
    throw new SlateHttpError(
      502,
      "author_model_failed",
      `${redact(apiKey, message)} The manuscript was not changed.`,
    );
  }
  const text = await response.text();
  if (!response.ok) {
    throw new SlateHttpError(
      502,
      "author_model_failed",
      `The Author model call failed (${response.status}). ${redact(apiKey, text)} The manuscript was not changed.`,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SlateHttpError(
      502,
      "author_model_failed",
      "The Author model call returned an unreadable response. The manuscript was not changed.",
    );
  }
}

function readDraft(
  body: unknown,
  read: (body: unknown) => string,
  apiKey: string,
): string {
  try {
    const draft = read(body).trim();
    if (!draft) {
      throw new Error("empty");
    }
    return draft.split(apiKey).join("[redacted]");
  } catch (error) {
    if (error instanceof SlateHttpError) throw error;
    throw new SlateHttpError(
      502,
      "author_model_failed",
      "The Author model call returned no prose. The manuscript was not changed.",
    );
  }
}

function readOpenAiDraft(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
    throw new Error("missing choices");
  }
  const choice = body.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw new Error("missing message");
  }
  return textFromContent(choice.message.content);
}

function readAnthropicDraft(body: unknown): string {
  if (!isRecord(body)) throw new Error("missing body");
  if (typeof body.content === "string") return body.content;
  if (!Array.isArray(body.content)) throw new Error("missing content");
  const parts: string[] = [];
  for (const block of body.content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("");
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      parts.push(part);
      continue;
    }
    if (isRecord(part) && typeof part.text === "string") parts.push(part.text);
  }
  return parts.join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function redact(secret: string, text: string): string {
  const cleaned = text.split(secret).join("[redacted]").replace(/\s+/gu, " ").trim();
  if (cleaned.length <= FAILURE_TEXT_LIMIT) return cleaned;
  return `${cleaned.slice(0, FAILURE_TEXT_LIMIT)}…`;
}
