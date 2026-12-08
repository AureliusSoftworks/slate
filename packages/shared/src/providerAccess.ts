/** Remote prose providers. The local deterministic composer is not one of these. */
export const SLATE_MODEL_PROVIDERS = ["openai", "anthropic"] as const;
export type SlateModelProvider = (typeof SLATE_MODEL_PROVIDERS)[number];

export const SLATE_PROVIDER_ACCESS_MODES = ["api_key", "subscription"] as const;
export type SlateProviderAccessMode = (typeof SLATE_PROVIDER_ACCESS_MODES)[number];

/** Floor already used when a key is stored. Shorter values are rejected. */
export const SLATE_PROVIDER_SECRET_MIN_LENGTH = 12;

/** Public view of provider access. It never includes a key or a session. */
export interface SlateProviderAccess {
  provider: SlateModelProvider;
  apiKeyConfigured: boolean;
  subscriptionSignedIn: boolean;
}

export class SlateProviderAccessError extends Error {
  readonly code = "provider_access_required";

  constructor(provider: SlateModelProvider) {
    super(`${provider} needs an API key or a subscription sign-in before a model call.`);
    this.name = "SlateProviderAccessError";
  }
}

export function isSlateModelProvider(value: string): value is SlateModelProvider {
  return (SLATE_MODEL_PROVIDERS as readonly string[]).includes(value);
}

/**
 * A remote model call is refused until the writer has stored an API key
 * or signed in to that provider's subscription.
 */
export function assertSlateProviderAccess(access: SlateProviderAccess): void {
  if (!access.apiKeyConfigured && !access.subscriptionSignedIn) {
    throw new SlateProviderAccessError(access.provider);
  }
}

/** Replace stored secrets in a manuscript, export, or transcript. */
export function redactSlateSecrets(text: string, secrets: readonly string[]): string {
  let redacted = text;
  const unique = [...new Set(secrets.map((secret) => secret.trim()).filter((secret) => secret.length >= 8))];
  unique.sort((left, right) => right.length - left.length);
  for (const secret of unique) {
    redacted = redacted.split(secret).join("[redacted]");
  }
  return redacted;
}
