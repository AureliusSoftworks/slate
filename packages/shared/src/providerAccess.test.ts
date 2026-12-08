import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SlateProviderAccessError,
  assertSlateProviderAccess,
  redactSlateSecrets,
} from "./providerAccess.js";

describe("provider access", () => {
  it("refuses a model call until a key or a subscription is stored", () => {
    assert.throws(
      () =>
        assertSlateProviderAccess({
          provider: "openai",
          apiKeyConfigured: false,
          subscriptionSignedIn: false,
        }),
      SlateProviderAccessError,
    );
    assert.doesNotThrow(() =>
      assertSlateProviderAccess({
        provider: "anthropic",
        apiKeyConfigured: true,
        subscriptionSignedIn: false,
      }),
    );
    assert.doesNotThrow(() =>
      assertSlateProviderAccess({
        provider: "openai",
        apiKeyConfigured: false,
        subscriptionSignedIn: true,
      }),
    );
  });

  it("strips secrets from manuscript and transcript text", () => {
    const secret = "sk-test-secret-value";
    const text = `The note said ${secret} and then stopped.`;
    assert.equal(redactSlateSecrets(text, [secret, "short"]), "The note said [redacted] and then stopped.");
    assert.equal(text.includes(secret), true);
  });
});
