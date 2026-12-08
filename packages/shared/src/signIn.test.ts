import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseSlateDeviceSignIn,
  slateLoginStatusSignedIn,
  slateSubscriptionSignIn,
} from "./signIn.js";

describe("subscription sign-in", () => {
  it("does not invent a token when a provider cannot sign in locally", () => {
    const anthropic = slateSubscriptionSignIn("anthropic");
    assert.equal(anthropic.available, false);
    if (anthropic.available) return;
    assert.match(anthropic.message, /cannot be completed/);
    assert.equal(slateLoginStatusSignedIn("Not logged in"), false);
  });

  it("reads a real device prompt without storing it as a secret", () => {
    const parsed = parseSlateDeviceSignIn(
      "Open https://auth.openai.com/codex/device and enter ABCD-EFGHJ",
    );
    assert.deepEqual(parsed, {
      url: "https://auth.openai.com/codex/device",
      userCode: "ABCD-EFGHJ",
    });
    assert.equal(slateLoginStatusSignedIn("Logged in using ChatGPT"), true);
  });
});
