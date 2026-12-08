import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openSlateDatabase } from "./db.js";
import { SlateHttpError } from "./errors.js";
import {
  createProject,
  createProposal,
  getProject,
  listProviderAccess,
  prepareRemoteModelCall,
  redactOwnedSecrets,
  saveProviderSecret,
  saveSectionProse,
} from "./store.js";

const SECRET = "sk-slate-test-secret-value";

describe("provider access storage", () => {
  it("stores a key and a subscription without returning either", () => {
    const db = openSlateDatabase(":memory:");
    const saved = saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const signedIn = saveProviderSecret(
      db,
      "author-a",
      "anthropic",
      "subscription",
      "session-token-value-1",
    );
    const encoded = JSON.stringify({ saved, signedIn, projects: listProviderAccess(db, "author-a") });
    assert.equal(encoded.includes(SECRET), false);
    assert.equal(encoded.includes("session-token-value-1"), false);
    assert.equal(saved.find((item) => item.provider === "openai")?.apiKeyConfigured, true);
    assert.equal(
      signedIn.find((item) => item.provider === "anthropic")?.subscriptionSignedIn,
      true,
    );
  });

  it("refuses a remote model call until access exists, and still does not call out", () => {
    const db = openSlateDatabase(":memory:");
    assert.throws(
      () => prepareRemoteModelCall(db, "author-a", "openai"),
      (error: unknown) => error instanceof SlateHttpError && error.code === "provider_access_required",
    );
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    assert.doesNotThrow(() => prepareRemoteModelCall(db, "author-a", "openai"));
  });

  it("keeps the secret out of the manuscript, the proposal, and an export", () => {
    const db = openSlateDatabase(":memory:");
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    assert.throws(
      () =>
        saveSectionProse(db, "author-a", project.id, scene.id, {
          expectedRevision: scene.revision,
          prose: `She copied ${SECRET} into the page.`,
        }),
      (error: unknown) => error instanceof SlateHttpError && error.code === "secret_in_manuscript",
    );
    assert.throws(
      () =>
        createProposal(db, "author-a", project.id, {
          sectionId: scene.id,
          action: "draft",
          direction: SECRET,
        }),
      (error: unknown) => error instanceof SlateHttpError && error.code === "secret_in_manuscript",
    );
    const exported = redactOwnedSecrets(
      db,
      "author-a",
      JSON.stringify(getProject(db, "author-a", project.id)) + SECRET,
    );
    assert.equal(exported.includes(SECRET), false);
  });
});
