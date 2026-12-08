import type { SlateModelProvider } from "./providerAccess.js";

export interface SlateDeviceSignIn {
  url: string;
  userCode: string;
}

/** OpenAI can start Codex device login. Anthropic has no local sign-in we can finish. */
export function slateSubscriptionSignIn(provider: SlateModelProvider):
  | { available: true }
  | { available: false; message: string } {
  if (provider === "openai") return { available: true };
  return {
    available: false,
    message: `${provider} subscription sign-in cannot be completed from this local app yet.`,
  };
}

/** Pull the real device URL and code out of a provider login transcript. */
export function parseSlateDeviceSignIn(transcript: string): SlateDeviceSignIn | null {
  const url = transcript.match(/https:\/\/auth\.openai\.com\/codex\/device/)?.[0];
  const userCode = transcript.match(/\b[A-Z0-9]{4}-[A-Z0-9]{5}\b/)?.[0];
  if (!url || !userCode) return null;
  return { url, userCode };
}

export function slateLoginStatusSignedIn(statusText: string): boolean {
  const text = statusText.toLowerCase();
  if (text.includes("not logged in")) return false;
  return text.includes("logged in");
}
