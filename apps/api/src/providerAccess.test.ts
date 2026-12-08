import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openSlateDatabase } from "./db.js";
import { SlateHttpError } from "./errors.js";
import {
  allowProofreading,
  assistantTurn,
  authorFromComposer,
  createProject,
  createProposal,
  getProject,
  listProviderAccess,
  prepareRemoteModelCall,
  proofreadSectionSelection,
  redactOwnedSecrets,
  saveProviderSecret,
  saveSectionProse,
} from "./store.js";

const SECRET = "sk-slate-test-secret-value";

describe("provider access storage", () => {
  it("stores a key and a subscription without returning either", () => {
    const db = openSlateDatabase(":memory:");
    const saved = saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    assert.throws(
      () => saveProviderSecret(db, "author-a", "anthropic", "subscription", "session-token-value-1"),
      (error: unknown) => error instanceof SlateHttpError && error.code === "subscription_paste_rejected",
    );
    const encoded = JSON.stringify({ saved, projects: listProviderAccess(db, "author-a") });
    assert.equal(encoded.includes(SECRET), false);
    assert.equal(encoded.includes("session-token-value-1"), false);
    assert.equal(saved.find((item) => item.provider === "openai")?.apiKeyConfigured, true);
    assert.equal(
      listProviderAccess(db, "author-a").find((item) => item.provider === "anthropic")
        ?.subscriptionSignedIn,
      false,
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

  it("fails the Author in the open when no provider is stored, and writes resolved prose when one is", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    assert.throws(
      () =>
        authorFromComposer(db, "author-a", project.id, {
          sectionId: scene.id,
          composer: "She set {OBJECT} down",
        }),
      (error: unknown) =>
        error instanceof SlateHttpError && error.code === "provider_access_required",
    );
    assert.equal(
      getProject(db, "author-a", project.id).sections.find((section) => section.id === scene.id)?.prose,
      scene.prose,
    );
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const written = authorFromComposer(db, "author-a", project.id, {
      sectionId: scene.id,
      composer: "She set {OBJECT} down",
    });
    assert.equal(written.result.kind, "prose");
    const prose = written.project.sections.find((section) => section.id === scene.id)?.prose ?? "";
    assert.match(prose, /She set a brass key down\./);
    assert.equal(prose.includes("holds still long enough"), false);
    const asked = authorFromComposer(db, "author-a", project.id, {
      sectionId: scene.id,
      composer: "the harbor or the station",
    });
    assert.equal(asked.result.kind, "question");
    assert.equal(
      asked.project.sections.find((section) => section.id === scene.id)?.revision,
      written.project.sections.find((section) => section.id === scene.id)?.revision,
    );
  });

  it("keeps a proofreading correction as a proposal until it is allowed", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose: "She lost teh key in the hall.",
    });
    const current = getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)!;
    assert.throws(
      () =>
        proofreadSectionSelection(db, "author-a", project.id, {
          sectionId: scene.id,
          selection: "teh key",
        }),
      (error: unknown) => error instanceof SlateHttpError && error.code === "provider_access_required",
    );
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const reading = proofreadSectionSelection(db, "author-a", project.id, {
      sectionId: scene.id,
      selection: "teh key",
    });
    assert.equal(reading.applied, false);
    assert.equal(reading.reading.lane, "recommender");
    assert.equal(
      getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)?.prose,
      current.prose,
    );
    const allowed = allowProofreading(db, "author-a", project.id, {
      sectionId: scene.id,
      from: "teh",
      to: "the",
      permission: "allow",
    });
    assert.match(
      allowed.sections.find((item) => item.id === scene.id)?.prose ?? "",
      /She lost the key/,
    );
  });

  it("lets the assistant ask and remember without editing the manuscript", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose: "She lost teh key.",
    });
    const followed = assistantTurn(db, "author-a", project.id, {
      sectionId: scene.id,
      message: "Where are we?",
      selection: "teh key",
      previousReply: "",
    });
    assert.match(followed.reply, /teh key/);
    assert.equal(followed.showKeys, false);
    const remembered = assistantTurn(db, "author-a", project.id, {
      sectionId: scene.id,
      message: "Save that to memory",
      selection: "",
      previousReply: followed.reply,
    });
    assert.equal(remembered.rules.length, 1);
    const after = getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id);
    assert.equal(after?.prose, "She lost teh key.");
  });
});
