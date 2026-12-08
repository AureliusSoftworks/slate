import {
  SLATE_AUTHOR_CALL_TIMEOUT_MS,
  SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
  SLATE_AUTHOR_MODELS,
  SLATE_PROVIDER_SECRET_MIN_LENGTH,
  type SlateModelProvider,
} from "@slate/shared";
import { SlateHttpError } from "./errors.js";

const SLATE_PROOFREADER_INSTRUCTION =
  "Proofread this passage for spelling, direction, and loopholes. Return only the corrected passage, with no title and no commentary. If nothing should change, return the passage unchanged.";

/** Chat Completions reasoning models return visible prose when effort is none. */
const OPENAI_REASONING_EFFORT = "none";

/** Messages API version header. It is not a model id. */
const ANTHROPIC_API_VERSION = "2023-06-01";

/** Haiku thinks unless this is set. The correction is the text block, not the thinking. */
const ANTHROPIC_THINKING_DISABLED = "disabled";

const PROOFREADER_ENDPOINTS = Object.freeze({
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
});

const FAILURE_TEXT_LIMIT = 240;

export interface SlateProofreaderModelCall {
  provider: SlateModelProvider;
  apiKey: string;
  /** The long selection. A short selection never reaches this call. */
  passage: string;
}

/**
 * One Proofreader completion against the stored provider.
 * A failure, an empty body, a cut-off body, or a timeout throws.
 * This does not invent a correction.
 */
export async function callSlateProofreaderModel(
  input: SlateProofreaderModelCall,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const apiKey = input.apiKey.trim();
  if (apiKey.length < SLATE_PROVIDER_SECRET_MIN_LENGTH) {
    throw new SlateHttpError(400, "invalid_secret", "That credential is too short to store.");
  }
  const passage = input.passage.trim();
  if (!passage) {
    throw new SlateHttpError(
      400,
      "empty_proofreader_passage",
      "The Proofreader had no passage to read. The manuscript was not changed.",
    );
  }
  switch (input.provider) {
    case "openai":
      return requestOpenAi(apiKey, passage, fetchImpl);
    case "anthropic":
      return requestAnthropic(apiKey, passage, fetchImpl);
    default: {
      const unknown: never = input.provider;
      throw new SlateHttpError(400, "invalid_provider", `Unknown provider ${String(unknown)}.`);
    }
  }
}

async function requestOpenAi(apiKey: string, passage: string, fetchImpl: typeof fetch): Promise<string> {
  const body = await postJson(
    PROOFREADER_ENDPOINTS.openai,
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
        { role: "system", content: SLATE_PROOFREADER_INSTRUCTION },
        { role: "user", content: passage },
      ],
    },
    fetchImpl,
  );
  return readCorrection(body, readOpenAiCorrection, apiKey, "openai");
}

async function requestAnthropic(
  apiKey: string,
  passage: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  const body = await postJson(
    PROOFREADER_ENDPOINTS.anthropic,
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
      system: SLATE_PROOFREADER_INSTRUCTION,
      messages: [{ role: "user", content: passage }],
    },
    fetchImpl,
  );
  return readCorrection(body, readAnthropicCorrection, apiKey, "anthropic");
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
        "proofreader_model_timeout",
        "The Proofreader model call timed out. The manuscript was not changed.",
      );
    }
    const message = error instanceof Error ? error.message : "The Proofreader model call failed.";
    throw new SlateHttpError(
      502,
      "proofreader_model_failed",
      `${redact(apiKey, message)} The manuscript was not changed.`,
    );
  }
  const text = await response.text();
  if (!response.ok) {
    throw new SlateHttpError(
      502,
      "proofreader_model_failed",
      `The Proofreader model call failed (${response.status}). ${redact(apiKey, text)} The manuscript was not changed.`,
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SlateHttpError(
      502,
      "proofreader_model_failed",
      "The Proofreader model call returned an unreadable response. The manuscript was not changed.",
    );
  }
}

function readCorrection(
  body: unknown,
  read: (body: unknown) => string,
  apiKey: string,
  provider: SlateModelProvider,
): string {
  assertNotCutOff(body, provider);
  try {
    const correction = read(body).trim();
    if (!correction) {
      throw new Error("empty");
    }
    return correction.split(apiKey).join("[redacted]");
  } catch (error) {
    if (error instanceof SlateHttpError) throw error;
    throw new SlateHttpError(
      502,
      "proofreader_model_failed",
      "The Proofreader model call returned no correction. The manuscript was not changed.",
    );
  }
}

/** A cut-off passage must not replace the selection. */
function assertNotCutOff(body: unknown, provider: SlateModelProvider): void {
  let cutOff = false;
  switch (provider) {
    case "openai":
      cutOff = openAiCutOff(body);
      break;
    case "anthropic":
      cutOff = anthropicCutOff(body);
      break;
    default: {
      const unknown: never = provider;
      throw new SlateHttpError(400, "invalid_provider", `Unknown provider ${String(unknown)}.`);
    }
  }
  if (!cutOff) return;
  throw new SlateHttpError(
    502,
    "proofreader_model_failed",
    "The Proofreader model call was cut off. The manuscript was not changed.",
  );
}

function openAiCutOff(body: unknown): boolean {
  if (!isRecord(body) || !Array.isArray(body.choices) || body.choices.length === 0) return false;
  const choice = body.choices[0];
  return isRecord(choice) && choice.finish_reason === "length";
}

function anthropicCutOff(body: unknown): boolean {
  return isRecord(body) && body.stop_reason === "max_tokens";
}

function readOpenAiCorrection(body: unknown): string {
  if (!isRecord(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
    throw new Error("missing choices");
  }
  const choice = body.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw new Error("missing message");
  }
  return textFromContent(choice.message.content);
}

function readAnthropicCorrection(body: unknown): string {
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
