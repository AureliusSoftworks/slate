/**
 * Limits from the Slate product brief. Later slices (recovery generations,
 * Review Circle, routine context packing) must use these names.
 */

/** Routine Continuity context budget. Retrieval never injects the whole corpus. */
export const SLATE_CONTEXT_TOKEN_BUDGET = 8_192;

/** Returning after about this many hours starts a return session. */
export const SLATE_RETURN_SESSION_HOURS = 12;

/** External recovery retention. */
export const SLATE_RECOVERY_FIVE_MINUTE_GENERATIONS = 12;
export const SLATE_RECOVERY_HOURLY_GENERATIONS = 24;
export const SLATE_RECOVERY_DAILY_GENERATIONS = 30;
export const SLATE_RECOVERY_MONTHLY_GENERATIONS = 12;

/** A project may remember up to three invited readers and one optional guest. */
export const SLATE_REVIEW_READER_CAP = 3;
export const SLATE_REVIEW_GUEST_CAP = 1;

/** Advisory margin keeps only the latest three messages. */
export const SLATE_ADVISORY_MESSAGE_CAP = 3;

/** Writer-facing Continuity capability stays here until the three proofs exist. */
export const SLATE_CONTINUITY_CAPABILITY_VERSION = "v0.0";

export const SLATE_PROJECT_ARCHIVE_FORMAT = "slate-project-v2";
export const SLATE_REVIEW_EXPORT_FORMAT = "slate-review-v1";

/** Editable direction scopes. Explicit length wins, then this scope. */
export const SLATE_SCOPE_WORD_TARGETS = Object.freeze({
  beat: 180,
  passage: 500,
  scene: 1_200,
});

export type SlateDirectionScope = keyof typeof SLATE_SCOPE_WORD_TARGETS;

/** Bracketed recommender edits stay at or under this many characters. Longer selections go to the proofreader. */
export const SLATE_RECOMMENDER_MAX_CHARACTERS = 80;

export const SLATE_LOCAL_OWNER_ID = "local-operator";

/** Deterministic composer identity for this session. Not an auxiliary model. */
export const SLATE_DETERMINISTIC_PROVIDER = "local";
export const SLATE_DETERMINISTIC_MODEL = "slate-deterministic-composer";

/**
 * Model ids for the Author call and the Proofreader call.
 * Spark and voice do not use these.
 * OpenAI's small previous id retires in January 2027; this is the replacement that
 * still answers a chat completion. Anthropic is the current fast Haiku id.
 */
export const SLATE_AUTHOR_MODELS = Object.freeze({
  openai: "gpt-6-luna",
  anthropic: "claude-haiku-5-5",
});

/** Stop waiting on the Author provider after this many milliseconds. */
export const SLATE_AUTHOR_CALL_TIMEOUT_MS = 20_000;

/** Cap on the Author draft. Anthropic counts this as max_tokens; OpenAI as max_completion_tokens. */
export const SLATE_AUTHOR_MAX_OUTPUT_TOKENS = 1_024;

export const SLATE_FULL_BOOK_PAGE_CHARACTERS = 1_800;
