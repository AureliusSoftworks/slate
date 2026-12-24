# Slate

Slate is a local prose studio where the writer stays in charge.

The page is a manuscript. A canvas holds the prose, a composer sits under it, and an assistant sits beside the composer. The writer talks, dumps, and directs. The AI drafts, questions, and proposes. Nothing reaches the manuscript until the writer accepts it.

Author turns a brain-dump into canvas prose, including live tokens like {THIS}, and waits for acceptance. Proofreader suggests spelling, direction, and loophole fixes, and applies them only after approval. The assistant follows the writing, nudges a long pause, and can open a whiteboard, but it never edits the page. At the start of a project, Spark can talk through a direction the way an IDE talks through a plan, and still writes nothing until that direction is accepted.

Each project keeps its own story memory: narrative contracts, facts, keywords, and files that stay attached to the work. Voice can follow the writer across projects. Keys and sign-in stay available from the assistant or from Settings, and stay off the page.

Slate is a tool for making fiction, built to feel calm in the hand. The AI writes. The writer directs.

## This session

Slate is a local-first prose desk for one operator. This repository is the first usable session: a project shelf of cards, spark-or-import creation, a desk with a canvas, a composer under it, and an assistant beside it, a drafted scene as a proposal, accept and reject, direct autosave, and reopen.

Provider access is local. An OpenAI or Anthropic API key, or a subscription sign-in, is stored in SQLite. The Author calls the stored API key's provider once. A long Proofreader selection calls that same provider once and stays a proposal. Subscription sign-in does not call a model. Spark, voice, the shelf chat, and a short recommender edit stay local. Secrets are not returned by the API and cannot be saved into the manuscript or a proposal.

The assistant follows the open page, uses a selection when you have one, and nudges after a long pause. It can open a whiteboard that is not part of the manuscript. It asks the Author or the Proofreader and does not edit the page itself. “Save that to memory” stores a rule. API key fields stay hidden until you ask for them in the assistant, or you open Settings.

The Proofreader keeps a correction as a proposal until Allow, Always this project, or Always allow. `custom.toml` chooses which of those starts selected. A short selection is a bracketed recommender edit and does not call a model. A longer one, with a stored API key, calls that provider once. Decline or dismiss leaves the manuscript unchanged. The same suggestions show under text fields. Neither runs without a stored key or sign-in. With no stored key, the proofreader fails in the open (`provider_access_required`) and does not invent a correction. A failed or timed-out call shows the error and writes nothing.

The Author runs from the composer. A submit with a stored API key calls that provider once and shows the draft on the canvas. Nothing is written into the manuscript until you accept. Decline or dismiss leaves the manuscript unchanged. Known `{PLACE}`-style tokens still resolve locally, on the canvas as you type and again before the model sees the brain-dump. If the dump is ambiguous, the Author asks with a question card and does not call. With no stored key, that submit fails in the open (`provider_access_required`) and does not invent a draft. A failed or timed-out call shows the error and leaves the manuscript unchanged.

Each project keeps a narrative contract map on the open section. Paragraphs are chunks. Shared words and writer facts are the links. The map updates when the prose changes. A writer can store key:value facts and upload a file. The file becomes a data block, and uploading a changed file with the same name replaces that block.

Voice is a settings switch. When it is on, canvas edits and composer dumps are kept as local samples across projects. The Author copies the writer’s usual ending punctuation from those samples. The Proofreader leaves a token alone when the writer repeats it. This checkout has no vector store, and neither agent calls a style model.

At the start of an empty scene, Spark talks through a direction. The manuscript stays empty until Accept direction. The conversation is local and does not call a model.

The shelf has an ephemeral projects chat. Sessions collapse. The replies come from the project list and from `/workflow` commands the writer saves, such as a repeated style or transition. The chat does not call a model and does not write into a manuscript.

Two Mac apps install side by side: **Slate** (main) and **Slate Beta**. Each has its own bundle id and its own update feed. A beta update cannot replace main, and a main update cannot replace beta. `packaging/package-dmg.sh` builds that app, lays out a DMG with `packaging/dmg-background.png` and an Applications shortcut, then signs it on a Mac with Developer ID. It staples the notarization ticket only after Apple accepts. The packaged beta app reads the beta feed, and a feed for the other bundle is refused. Beta keeps its own library folder, so it does not write over Slate's manuscripts.

Continuity in this session is **deterministic only**. Settled prose is snapshotted, hashed, and indexed in SQLite. There is no auxiliary extraction model. Review Circle, Atmosphere cues, and voice-learning Mirror are not implemented. Do not treat this build as saga-scale memory. The writer-facing Continuity capability stays at `v0.0`.

Scene revisions from the proposal actions still come from the local deterministic composer (`slate-deterministic-composer`). They stay proposals until you accept them. An Author draft comes from the stored provider and stays off the manuscript until you accept it. A long proofreader selection comes from that same provider and stays off the manuscript until you allow it.

## Run locally

Requirements: Node.js 22.

```bash
npm install
npm test
npm run dev
```

Open [http://127.0.0.1:3847](http://127.0.0.1:3847). The API binds to `127.0.0.1:3848` only. The database is `data/slate.sqlite`. There is no telemetry.

`npm start` serves a production build after `npm run build`.

## First session

1. Create a project from a spark (with optional `{WILDCARD}` reroll) or from imported text. Import replaces the spark. Confirm the working title.
2. Shape the premise and scene plan, then approve the plan.
3. Draft a scene. Preview the proposal. Accept or reject it.
4. Edit the manuscript by hand. The desk shows Saving, then Saved. A stale save is rejected and the editor keeps your text.
5. Leave and reopen. Structure, manuscript, locks, and revision state remain.
6. A forced close can restore the last unsaved window from the browser draft journal.

## Not in this session

- Auxiliary-model extraction, reconciliation, or ONLINE escalation
- Concern loop, shadow-generation rollback, and multi-book cohesion
- Review Circle
- Atmosphere scene cues or scene plates (the theme toggle is only a readable paper surface)
- Mirror voice learning
- `.slate` archives, DOCX export, and recovery generations
