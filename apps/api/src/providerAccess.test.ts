import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SLATE_AUTHOR_MODELS } from "@slate/shared";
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
  recordExternalSubscription,
  redactOwnedSecrets,
  resolveProposal,
  saveProviderSecret,
  saveSectionProse,
  setVoiceEnabled,
} from "./store.js";

const SECRET = "sk-slate-test-secret-value";

function refuseFetch(): typeof fetch {
  return async () => {
    throw new Error("The Author called a model when it should not have.");
  };
}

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

  it("fails the Author in the open when no key is stored, and does not invent a draft", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const fetchImpl = refuseFetch();
    await assert.rejects(
      () =>
        authorFromComposer(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, composer: "She set {OBJECT} down" },
          fetchImpl,
        ),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "provider_access_required" &&
        error.message.includes("Open Settings, then Provider access, then the API key field"),
    );
    recordExternalSubscription(db, "author-a", "anthropic");
    await assert.rejects(
      () =>
        authorFromComposer(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, composer: "She set {OBJECT} down" },
          fetchImpl,
        ),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "provider_access_required" &&
        error.message.includes("Subscription sign-in does not call a model"),
    );
    const stored = getProject(db, "author-a", project.id);
    assert.equal(stored.sections.find((section) => section.id === scene.id)?.prose, scene.prose);
    assert.equal(stored.proposals.length, 0);
  });

  it("calls the stored provider once and keeps the draft off the manuscript until accept", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose: "The hall was already dark.",
    });
    const current = getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)!;
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      seen.push(String(init?.body));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "She left the brass key on the step." } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const written = await authorFromComposer(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, composer: "She set {OBJECT} down" },
      fetchImpl,
    );
    assert.equal(seen.length, 1);
    const sent = JSON.parse(seen[0]!) as { messages: Array<{ role: string; content: string }> };
    const prompt = sent.messages.find((message) => message.role === "user")?.content ?? "";
    assert.match(prompt, /She set a brass key down\./);
    assert.equal(prompt.includes("{OBJECT}"), false);
    assert.equal(written.result.kind, "prose");
    if (written.result.kind === "prose") {
      assert.equal(written.result.prose, "She left the brass key on the step.");
    }
    const afterDraft = written.project.sections.find((section) => section.id === scene.id);
    assert.equal(afterDraft?.prose, current.prose);
    assert.equal(afterDraft?.revision, current.revision);
    const pending = written.project.proposals.find((item) => item.status === "pending");
    assert.equal(pending?.proposedText, "She left the brass key on the step.");
    assert.equal(pending?.provider, "openai");
    assert.equal(pending?.model, SLATE_AUTHOR_MODELS.openai);
    const declined = resolveProposal(db, "author-a", project.id, pending!.id, "reject");
    assert.equal(
      declined.sections.find((section) => section.id === scene.id)?.prose,
      current.prose,
    );
    const again = await authorFromComposer(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, composer: "She set {OBJECT} down" },
      fetchImpl,
    );
    const draft = again.project.proposals.find((item) => item.status === "pending");
    const accepted = resolveProposal(db, "author-a", project.id, draft!.id, "accept");
    assert.equal(
      accepted.sections.find((section) => section.id === scene.id)?.prose,
      "The hall was already dark.\n\nShe left the brass key on the step.",
    );
  });

  it("keeps an ambiguous dump as a question and does not call", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const asked = await authorFromComposer(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, composer: "the harbor or the station" },
      refuseFetch(),
    );
    assert.equal(asked.result.kind, "question");
    assert.equal(asked.project.proposals.length, 0);
    assert.equal(
      asked.project.sections.find((section) => section.id === scene.id)?.prose,
      scene.prose,
    );
  });

  it("shows a failed Author call and leaves the manuscript unchanged", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    saveProviderSecret(db, "author-a", "anthropic", "api_key", SECRET);
    const fetchImpl: typeof fetch = async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    await assert.rejects(
      () =>
        authorFromComposer(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, composer: "She set {OBJECT} down" },
          fetchImpl,
        ),
      (error: unknown) => error instanceof SlateHttpError && error.code === "author_model_timeout",
    );
    const stored = getProject(db, "author-a", project.id);
    assert.equal(stored.sections.find((section) => section.id === scene.id)?.prose, scene.prose);
    assert.equal(stored.proposals.length, 0);
  });

  it("does not call the provider again while a draft is already in flight", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      await gate;
      return new Response(JSON.stringify({ choices: [{ message: { content: "One draft." } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const input = { sectionId: scene.id, composer: "She set {OBJECT} down" };
    const first = authorFromComposer(db, "author-a", project.id, input, fetchImpl);
    const second = authorFromComposer(db, "author-a", project.id, input, fetchImpl);
    await assert.rejects(
      second,
      (error: unknown) => error instanceof SlateHttpError && error.code === "author_busy",
    );
    assert.equal(calls, 1);
    release();
    const written = await first;
    assert.equal(written.project.sections.find((section) => section.id === scene.id)?.prose, scene.prose);
    assert.equal(written.project.proposals.filter((item) => item.status === "pending").length, 1);
  });

  it("applies the writer's ending punctuation to the model draft", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    setVoiceEnabled(db, "author-a", true);
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose: "She waited!",
      recordVoice: true,
    });
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const written = await authorFromComposer(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, composer: "She set {OBJECT} down" },
      async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "She left the brass key on the step." } }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    assert.equal(written.result.kind, "prose");
    if (written.result.kind === "prose") {
      assert.equal(written.result.prose, "She left the brass key on the step!");
      assert.match(written.result.voiceNote, /matched ending punctuation/);
    }
    assert.equal(
      written.project.sections.find((section) => section.id === scene.id)?.prose,
      "She waited!",
    );
    assert.equal(
      written.project.proposals.find((item) => item.status === "pending")?.proposedText,
      "She left the brass key on the step!",
    );
  });

  it("keeps a short recommender edit as a proposal and does not call a model", async () => {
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
    const fetchImpl = refuseFetch();
    await assert.rejects(
      () =>
        proofreadSectionSelection(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, selection: "teh key" },
          fetchImpl,
        ),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "provider_access_required" &&
        error.message.includes("Open Settings, then Provider access, then the API key field"),
    );
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const reading = await proofreadSectionSelection(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, selection: "teh key" },
      fetchImpl,
    );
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

  it("calls the stored provider once for a long selection and writes nothing until allow", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose = `${"The hall was quiet. ".repeat(6)}She lost teh key.`;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    const current = getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)!;
    assert.ok(prose.length > 80);
    let calls = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      calls += 1;
      assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      assert.equal(body.model, SLATE_AUTHOR_MODELS.openai);
      assert.equal(body.messages.find((message) => message.role === "user")?.content, prose);
      assert.equal(JSON.stringify(body).includes(SECRET), false);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "She lost the key near the door." } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    await assert.rejects(
      () =>
        proofreadSectionSelection(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, selection: prose },
          fetchImpl,
        ),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "provider_access_required" &&
        error.message.includes("No model was called"),
    );
    assert.equal(calls, 0);
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const reading = await proofreadSectionSelection(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, selection: prose },
      fetchImpl,
    );
    assert.equal(calls, 1);
    assert.equal(reading.applied, false);
    assert.equal(reading.reading.lane, "proofreader");
    if (reading.reading.lane === "proofreader") {
      assert.equal(reading.reading.from, prose);
      assert.equal(reading.reading.to, "She lost the key near the door.");
    }
    assert.equal(
      reading.project.sections.find((item) => item.id === scene.id)?.prose,
      current.prose,
    );
    const allowed = allowProofreading(db, "author-a", project.id, {
      sectionId: scene.id,
      from: prose,
      to: "She lost the key near the door.",
      permission: "allow",
    });
    assert.equal(
      allowed.sections.find((item) => item.id === scene.id)?.prose,
      "She lost the key near the door.",
    );
  });

  it("keeps an optional comma off the page and shows no proposal", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "North Stair",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose =
      "The night clerk found the coat on the north stair just after two, dripping onto the landing though no one had come in from the rain.";
    assert.ok(prose.length > 80);
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const cosmetic =
      "The night clerk found the coat on the north stair just after two, dripping onto the landing, though no one had come in from the rain.";
    const reading = await proofreadSectionSelection(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, selection: prose },
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: cosmetic } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    assert.equal(reading.applied, false);
    assert.equal(reading.reading.lane, "clear");
    assert.equal(
      getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)?.prose,
      prose,
    );
  });

  it("writes nothing when the model returns the passage unchanged", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose = `${"The hall was quiet. ".repeat(6)}She kept the key.`;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    const reading = await proofreadSectionSelection(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, selection: prose },
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: prose } }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    assert.equal(reading.reading.lane, "clear");
    assert.equal(reading.applied, false);
    assert.equal(reading.project.sections.find((item) => item.id === scene.id)?.prose, prose);
  });

  it("does not invent a long correction when only a subscription is stored", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose = `${"The hall was quiet. ".repeat(6)}She lost teh key.`;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    recordExternalSubscription(db, "author-a", "anthropic");
    const short = await proofreadSectionSelection(
      db,
      "author-a",
      project.id,
      { sectionId: scene.id, selection: "teh key" },
      refuseFetch(),
    );
    assert.equal(short.applied, false);
    assert.equal(short.reading.lane, "recommender");
    await assert.rejects(
      () =>
        proofreadSectionSelection(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, selection: prose },
          refuseFetch(),
        ),
      (error: unknown) =>
        error instanceof SlateHttpError &&
        error.code === "provider_access_required" &&
        error.message.includes("Subscription sign-in does not call a model"),
    );
    assert.equal(
      getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)?.prose,
      prose,
    );
  });

  it("shows a failed Proofreader call and leaves the manuscript unchanged", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose = `${"The hall was quiet. ".repeat(6)}She lost teh key.`;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    saveProviderSecret(db, "author-a", "anthropic", "api_key", SECRET);
    const fetchImpl: typeof fetch = async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    await assert.rejects(
      () =>
        proofreadSectionSelection(
          db,
          "author-a",
          project.id,
          { sectionId: scene.id, selection: prose },
          fetchImpl,
        ),
      (error: unknown) => error instanceof SlateHttpError && error.code === "proofreader_model_timeout",
    );
    const stored = getProject(db, "author-a", project.id);
    assert.equal(stored.sections.find((item) => item.id === scene.id)?.prose, prose);
  });

  it("does not call the provider again while a proofread is already in flight", async () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "The Hall",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose = `${"The hall was quiet. ".repeat(6)}She lost teh key.`;
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    saveProviderSecret(db, "author-a", "openai", "api_key", SECRET);
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      await gate;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "She lost the key near the door." } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const input = { sectionId: scene.id, selection: prose };
    const first = proofreadSectionSelection(db, "author-a", project.id, input, fetchImpl);
    const second = proofreadSectionSelection(db, "author-a", project.id, input, fetchImpl);
    await assert.rejects(
      second,
      (error: unknown) => error instanceof SlateHttpError && error.code === "proofreader_busy",
    );
    assert.equal(calls, 1);
    release();
    const written = await first;
    assert.equal(written.applied, false);
    assert.equal(written.project.sections.find((item) => item.id === scene.id)?.prose, prose);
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

  it("answers what is on the stair and leaves the manuscript unchanged", () => {
    const db = openSlateDatabase(":memory:");
    const project = createProject(db, "author-a", {
      lane: "spark",
      title: "North Stair",
      sparkTemplate: "A bell rings once.",
    });
    const scene = project.sections.find((section) => section.kind === "scene")!;
    const prose =
      "The night clerk found the coat on the north stair. It was wet through. In the pocket was a note that says the bell already rang.";
    saveSectionProse(db, "author-a", project.id, scene.id, {
      expectedRevision: scene.revision,
      prose,
    });
    const answered = assistantTurn(db, "author-a", project.id, {
      sectionId: scene.id,
      message: "What is on the stair?",
      selection: "",
      previousReply: "",
    });
    assert.match(answered.reply, /wet coat/);
    assert.match(answered.reply, /note that says the bell already rang/);
    assert.doesNotMatch(answered.reply, /Author or the Proofreader/);
    assert.equal(
      getProject(db, "author-a", project.id).sections.find((item) => item.id === scene.id)?.prose,
      prose,
    );
  });
});
