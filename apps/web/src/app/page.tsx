"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  SLATE_CONTINUITY_CAPABILITY_VERSION,
  SLATE_DETERMINISTIC_PROVIDER,
  SLATE_FULL_BOOK_PAGE_CHARACTERS,
  SLATE_ASSISTANT_PAUSE_MS,
  resolveSlateSpark,
  slateInputSuggestion,
  workingTitleFromSpark,
  type SlateDirectionScope,
} from "@slate/shared";
import { ManuscriptEditor } from "./editor";

type Phase = "shape" | "draft" | "refine";
type Theme = "light" | "dark" | "contrast";

interface Section {
  id: string;
  parentSectionId: string | null;
  kind: "act" | "chapter" | "scene" | "imported";
  ordinal: number;
  title: string;
  summary: string;
  locked: boolean;
  lockedRanges: Array<{ id: string; start: number; end: number; label: string }>;
  revision: number;
  prose: string;
  proseHash: string;
  status: string;
}

interface Proposal {
  id: string;
  sectionId: string;
  action: string;
  direction: string;
  scope: SlateDirectionScope;
  proposedText: string;
  status: "pending" | "accepted" | "rejected";
  provider: string;
  model: string;
  contentHash: string;
  baseRevision: number;
}

interface Source {
  id: string;
  sectionId: string;
  sourceRevision: number;
  contentHash: string;
  authority: string;
  kind: string;
}

interface Project {
  id: string;
  title: string;
  titleOrigin: string;
  sourceLane: "spark" | "import";
  sparkTemplate: string;
  sparkResolved: string;
  premise: string;
  phase: Phase;
  directionScope: SlateDirectionScope;
  planApproved: boolean;
  sections: Section[];
  proposals: Proposal[];
  sources: Source[];
  characters: Array<{ id: string; name: string; role: string }>;
  threads: Array<{ id: string; label: string; status: string }>;
}

interface ShelfCard {
  id: string;
  title: string;
  phase: string;
  updatedAt: string;
}

const DRAFT_KEY = "slate-draft-journal";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json()) as T & { message?: string; error?: string };
  if (!response.ok) {
    const error = new Error(body.message || "Request failed") as Error & {
      status?: number;
      code?: string;
    };
    error.status = response.status;
    error.code = body.error;
    throw error;
  }
  return body;
}

export default function HomePage() {
  const [projects, setProjects] = useState<ShelfCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  async function refreshShelf() {
    const body = await api<{ projects: ShelfCard[] }>("/api/projects");
    setProjects(body.projects);
  }

  useEffect(() => {
    refreshShelf().catch((reason: Error) => setError(reason.message));
  }, []);

  async function openProject(id: string) {
    setError(null);
    const body = await api<{ project: Project }>(`/api/projects/${id}`);
    setProject(body.project);
  }

  if (project) {
    return (
      <Desk
        project={project}
        onChange={setProject}
        settingsOpen={settingsOpen}
        onSettings={() => setSettingsOpen(true)}
        onCloseSettings={() => setSettingsOpen(false)}
        onClose={() => {
          setProject(null);
          refreshShelf().catch((reason: Error) => setError(reason.message));
        }}
      />
    );
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          Slate
          <small>The AI writes. The writer directs.</small>
        </div>
        <button type="button" onClick={() => setSettingsOpen(true)}>Settings</button>
      </header>
      {settingsOpen ? <SettingsPanel onClose={() => setSettingsOpen(false)} /> : null}
      <section className="shelf">
        <h1>Shelf</h1>
        <p className="lede">
          One local desk. Continuity in this session is deterministic only
          ({SLATE_CONTINUITY_CAPABILITY_VERSION}). The auxiliary model, Review
          Circle, Atmosphere, and voice-learning Mirror are not part of this
          session.
        </p>
        {error ? <p className="error">{error}</p> : null}
        {projects === null ? <p className="empty">Loading the shelf…</p> : null}
        {projects?.length === 0 ? <p className="empty">No projects yet.</p> : null}
        <div className="shelf-grid">
          <div className="cards">
            {projects?.map((card) => (
              <button key={card.id} className="card" onClick={() => openProject(card.id)}>
                <strong>{card.title}</strong>
                <span>{card.phase}</span>
              </button>
            ))}
          </div>
          <ShelfChat projects={projects ?? []} />
        </div>
        {creating ? (
          <CreateForm
            onCancel={() => setCreating(false)}
            onCreated={(next) => {
              setCreating(false);
              setProject(next);
            }}
            onError={setError}
          />
        ) : (
          <p>
            <button className="primary" onClick={() => setCreating(true)}>
              New project
            </button>
          </p>
        )}
      </section>
    </main>
  );
}

function ShelfChat({ projects }: { projects: ShelfCard[] }) {
  const [sessions, setSessions] = useState<
    Array<{ id: string; title: string; collapsed: boolean; messages: Array<{ role: string; text: string }> }>
  >([]);
  const [commands, setCommands] = useState<Array<{ name: string; body: string }>>([]);
  const [draft, setDraft] = useState("");
  const [commandName, setCommandName] = useState("");
  const [commandBody, setCommandBody] = useState("");

  async function load() {
    const [sessionBody, commandBody] = await Promise.all([
      api<{ sessions: typeof sessions }>("/api/shelf/sessions"),
      api<{ commands: Array<{ name: string; body: string }> }>("/api/workflow"),
    ]);
    setSessions(sessionBody.sessions);
    setCommands(commandBody.commands);
  }

  useEffect(() => {
    load().catch(() => undefined);
  }, []);

  async function startSession() {
    const body = await api<{ session: (typeof sessions)[number] }>("/api/shelf/sessions", { method: "POST" });
    setSessions((current) => [body.session, ...current]);
  }

  async function collapse(id: string, collapsed: boolean) {
    const body = await api<{ sessions: typeof sessions }>(`/api/shelf/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ collapsed }),
    });
    setSessions(body.sessions);
  }

  async function send(sessionId: string) {
    const message = draft.trim();
    if (!message) return;
    const body = await api<{ session: (typeof sessions)[number] }>(
      `/api/shelf/sessions/${sessionId}/messages`,
      { method: "POST", body: JSON.stringify({ message }) },
    );
    setDraft("");
    setSessions((current) => current.map((item) => (item.id === sessionId ? body.session : item)));
  }

  async function saveCommand(event: FormEvent) {
    event.preventDefault();
    await api("/api/workflow", {
      method: "PUT",
      body: JSON.stringify({ name: commandName, body: commandBody }),
    });
    setCommandName("");
    setCommandBody("");
    await load();
  }

  return (
    <aside className="shelf-chat" aria-label="Projects chat">
      <div className="row">
        <h2>Projects chat</h2>
        <button type="button" onClick={() => void startSession()}>New session</button>
      </div>
      <p className="empty">Ephemeral. Nothing here is written into a manuscript.</p>
      {sessions.map((session) => (
        <section key={session.id} className="shelf-session">
          <button type="button" onClick={() => void collapse(session.id, !session.collapsed)}>
            {session.collapsed ? "Expand" : "Collapse"} {session.title}
          </button>
          {session.collapsed ? null : (
            <>
              {session.messages.map((message, index) => (
                <p key={`${session.id}-${index}`} className={message.role === "chat" ? "empty" : ""}>
                  {message.text}
                </p>
              ))}
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void send(session.id);
                }}
              >
                <input
                  aria-label="Shelf message"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Ask about a project, or /rain"
                />
                <button type="submit">Send</button>
              </form>
            </>
          )}
        </section>
      ))}
      <h3>Workflow commands</h3>
      {commands.map((command) => (
        <p key={command.name} className="empty">/{command.name} — {command.body}</p>
      ))}
      <form onSubmit={(event) => void saveCommand(event)}>
        <input aria-label="Command name" value={commandName} onChange={(event) => setCommandName(event.target.value)} placeholder="rain" />
        <input aria-label="Command text" value={commandBody} onChange={(event) => setCommandBody(event.target.value)} placeholder="Short sentences and wet light." />
        <button type="submit">Save command</button>
      </form>
      <p className="empty">{projects.length} projects on the shelf.</p>
    </aside>
  );
}

function CreateForm({
  onCancel,
  onCreated,
  onError,
}: {
  onCancel: () => void;
  onCreated: (project: Project) => void;
  onError: (message: string) => void;
}) {
  const [lane, setLane] = useState<"spark" | "import">("spark");
  const [spark, setSpark] = useState("{NAME} reaches {PLACE} at {HOUR} with {OBJECT}.");
  const [roll, setRoll] = useState(0);
  const [imported, setImported] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const resolved = useMemo(() => resolveSlateSpark(spark, roll), [spark, roll]);
  const suggested =
    lane === "import" ? workingTitleFromSpark(imported) : workingTitleFromSpark(resolved.resolved);

  async function create() {
    setBusy(true);
    try {
      const body = await api<{ project: Project }>("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          lane,
          title: title.trim(),
          sparkTemplate: lane === "spark" ? spark : "",
          wildcardRoll: roll,
          importedText: lane === "import" ? imported : "",
          proseMode: "offline",
        }),
      });
      onCreated(body.project);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "Could not create the project.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="panel form"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <div className="row">
        <button type="button" className={lane === "spark" ? "primary" : ""} onClick={() => setLane("spark")}>
          Spark
        </button>
        <button type="button" className={lane === "import" ? "primary" : ""} onClick={() => setLane("import")}>
          Import
        </button>
      </div>
      {lane === "spark" ? (
        <>
          <label>
            Creative spark
            <textarea value={spark} onChange={(event) => setSpark(event.target.value)} />
          </label>
          <p>
            Resolved: {resolved.resolved}{" "}
            <button type="button" onClick={() => setRoll((value) => value + 1)}>
              Reroll wildcards
            </button>
          </p>
        </>
      ) : (
        <label>
          Imported material
          <textarea
            value={imported}
            onChange={(event) => setImported(event.target.value)}
            placeholder="Paste prose or notes. This replaces the spark."
          />
        </label>
      )}
      <label>
        Working title
        <input
          value={title}
          placeholder={suggested || "Untitled story"}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <p className="empty">
        {title.trim()
          ? "This title is yours."
          : `Confirm the working title “${suggested || "Untitled story"}”, or type your own.`}
      </p>
      <div className="row">
        <button className="primary" disabled={busy} type="submit">
          Create project
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Desk({
  project,
  onChange,
  onClose,
  settingsOpen,
  onSettings,
  onCloseSettings,
}: {
  project: Project;
  onChange: (project: Project) => void;
  onClose: () => void;
  settingsOpen: boolean;
  onSettings: () => void;
  onCloseSettings: () => void;
}) {
  const [focusId, setFocusId] = useState<string | null>(
    project.sections.find((section) => section.kind === "scene" || section.kind === "imported")
      ?.id ?? project.sections[0]?.id ?? null,
  );
  const [focusMode, setFocusMode] = useState(false);
  const [reading, setReading] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [motion, setMotion] = useState<"full" | "reduce">("full");
  const [saveState, setSaveState] = useState("Saved");
  const [conflict, setConflict] = useState<string | null>(null);
  const [direction, setDirection] = useState("");
  const [question, setQuestion] = useState<{ prompt: string; choices: string[] } | null>(null);
  const [openAnswer, setOpenAnswer] = useState("");
  const [proofDefault, setProofDefault] = useState<"ask" | "project" | "always">("ask");
  const [proof, setProof] = useState<
    | {
        sectionId: string;
        lane: "recommender" | "proofreader";
        from: string;
        to: string;
        bracket?: string;
      }
    | null
  >(null);
  const [premise, setPremise] = useState(project.premise);
  const [error, setError] = useState<string | null>(null);
  const [authorBusy, setAuthorBusy] = useState(false);
  const authorBusyRef = useRef(false);
  const [proofBusy, setProofBusy] = useState(false);
  const proofBusyRef = useRef(false);
  const [recovered, setRecovered] = useState<string | null>(null);
  const section = project.sections.find((item) => item.id === focusId) ?? null;
  const pending = project.proposals.find(
    (proposal) => proposal.sectionId === section?.id && proposal.status === "pending",
  );

  useEffect(() => {
    api<{ defaultPermission: "ask" | "project" | "always" }>("/api/proofreader/settings")
      .then((body) => setProofDefault(body.defaultPermission))
      .catch(() => setProofDefault("ask"));
  }, []);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem("slate-theme");
    const storedMotion = window.localStorage.getItem("slate-motion");
    if (storedTheme === "dark" || storedTheme === "contrast" || storedTheme === "light") {
      setTheme(storedTheme);
    }
    if (storedMotion === "reduce") setMotion("reduce");
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.motion = motion;
    window.localStorage.setItem("slate-theme", theme);
    window.localStorage.setItem("slate-motion", motion);
  }, [theme, motion]);

  useEffect(() => {
    if (!section) return;
    const raw = window.localStorage.getItem(draftKey(project.id, section.id));
    if (!raw) return;
    try {
      const journal = JSON.parse(raw) as { revision: number; prose: string };
      if (journal.revision === section.revision && journal.prose !== section.prose) {
        setRecovered(journal.prose);
      }
    } catch {
      setError("The draft journal could not be read.");
    }
  }, [project.id, section?.id, section?.revision, section?.prose]);

  async function saveProse(prose: string, expectedRevision: number) {
    if (!section) return;
    setSaveState("Saving");
    setConflict(null);
    try {
      const body = await api<{ section: Section }>(
        `/api/projects/${project.id}/sections/${section.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ expectedRevision, prose }),
        },
      );
      window.localStorage.removeItem(draftKey(project.id, section.id));
      onChange({
        ...project,
        sections: project.sections.map((item) =>
          item.id === body.section.id ? { ...item, ...body.section } : item,
        ),
      });
      setSaveState("Saved");
      setRecovered(null);
    } catch (reason) {
      const coded = reason as Error & { code?: string };
      if (coded.code === "stale_revision") {
        setSaveState("Conflict");
        setConflict("A newer revision is already saved. Your text is still in the editor.");
        return;
      }
      setSaveState("Not saved");
      setError(coded.message);
    }
  }

  async function patch(body: unknown) {
    const next = await api<{ project: Project }>(`/api/projects/${project.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    onChange(next.project);
  }

  async function checkSelection() {
    if (!section || proofBusyRef.current) return;
    const readSectionId = section.id;
    const selected = window.getSelection()?.toString() ?? "";
    const selection = selected.trim().length > 0 ? selected : section.prose;
    proofBusyRef.current = true;
    setProofBusy(true);
    setProof(null);
    setError(null);
    try {
      const body = await api<{
        reading:
          | { lane: "clear"; note?: string }
          | { lane: "recommender" | "proofreader"; from: string; to: string; bracket?: string };
        applied: boolean;
        project: Project;
      }>(`/api/projects/${project.id}/proofread`, {
        method: "POST",
        body: JSON.stringify({ sectionId: readSectionId, selection }),
      });
      onChange(body.project);
      if (body.applied || body.reading.lane === "clear") {
        setProof(null);
        if (body.reading.lane === "clear") {
          setError(body.reading.note ?? "Nothing to correct in that selection.");
        }
        return;
      }
      // The card stays with the section that was read, even if the picker moves during the call.
      setProof({ sectionId: readSectionId, ...body.reading });
    } catch (reason) {
      setProof(null);
      setError(reason instanceof Error ? reason.message : "The Proofreader could not read that selection.");
    } finally {
      proofBusyRef.current = false;
      setProofBusy(false);
    }
  }

  /** The proposal was never written. Clearing it leaves the manuscript as it is. */
  function dismissProof() {
    setProof(null);
  }

  async function allowProof(permission: "allow" | "project" | "always") {
    if (!proof || section?.id !== proof.sectionId) return;
    const next = await api<{ project: Project }>(`/api/projects/${project.id}/proofread/allow`, {
      method: "POST",
      body: JSON.stringify({
        sectionId: proof.sectionId,
        from: proof.from,
        to: proof.to,
        permission,
      }),
    });
    onChange(next.project);
    setProof(null);
  }

  async function authorWrite(composer: string) {
    if (!section || authorBusyRef.current) return;
    authorBusyRef.current = true;
    setAuthorBusy(true);
    setError(null);
    try {
      const body = await api<{
        result: { kind: "prose"; prose: string } | { kind: "question"; question: { prompt: string; choices: string[] } };
        project: Project;
      }>(`/api/projects/${project.id}/author`, {
        method: "POST",
        body: JSON.stringify({ sectionId: section.id, composer }),
      });
      onChange(body.project);
      if (body.result.kind === "question") {
        setQuestion(body.result.question);
        return;
      }
      setQuestion(null);
      setOpenAnswer("");
      setDirection("");
    } catch (reason) {
      setQuestion(null);
      setError(reason instanceof Error ? reason.message : "The Author could not write.");
    } finally {
      authorBusyRef.current = false;
      setAuthorBusy(false);
    }
  }

  async function resolve(decision: "accept" | "reject") {
    if (!pending) return;
    const next = await api<{ project: Project }>(
      `/api/projects/${project.id}/proposals/${pending.id}/${decision}`,
      { method: "POST" },
    );
    onChange(next.project);
  }

  const book = useMemo(() => paginate(project.sections), [project.sections]);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand">
          {project.title}
          <small>
            {project.phase} · {project.sourceLane} · deterministic continuity{" "}
            {SLATE_CONTINUITY_CAPABILITY_VERSION}
          </small>
        </div>
        <div className="top-actions">
          <span className={conflict ? "save-state conflict" : "save-state"}>{saveState}</span>
          <button onClick={() => setFocusMode((value) => !value)}>
            {focusMode ? "Exit focus" : "Focus"}
          </button>
          <button onClick={() => setReading((value) => !value)}>
            {reading ? "Back to desk" : "Read book"}
          </button>
          <select
            aria-label="Theme"
            value={theme}
            onChange={(event) => setTheme(event.target.value as Theme)}
          >
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="contrast">High contrast</option>
          </select>
          <button onClick={() => setMotion((value) => (value === "reduce" ? "full" : "reduce"))}>
            {motion === "reduce" ? "Motion reduced" : "Reduce motion"}
          </button>
          <button type="button" onClick={onSettings}>Settings</button>
          <button onClick={onClose}>Shelf</button>
        </div>
      </header>
      {settingsOpen ? <SettingsPanel onClose={onCloseSettings} /> : null}
      {error ? <p className="error">{error}</p> : null}
      {conflict ? <p className="error">{conflict}</p> : null}
      {reading ? (
        <div className="canvas">
          <div className="reader">
            <h1>{project.title}</h1>
            <p className="empty">A reading projection. It is not a second manuscript.</p>
            {book.map((page, index) => (
              <article key={index}>
                <div className="page-mark">Page {index + 1}</div>
                {page.map((block) => (
                  <section key={block.id}>
                    <h2>{block.title}</h2>
                    <p style={{ whiteSpace: "pre-wrap" }}>{block.text}</p>
                  </section>
                ))}
              </article>
            ))}
          </div>
        </div>
      ) : (
        <div className={`desk${focusMode ? " focus" : ""}`}>
          <section className="canvas">
            <div className="manuscript">
              <label>
                Section
                <select
                  aria-label="Section"
                  value={section?.id ?? ""}
                  onChange={(event) => setFocusId(event.target.value)}
                >
                  {project.sections
                    .slice()
                    .sort((left, right) => left.ordinal - right.ordinal)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.kind} · {item.title}
                      </option>
                    ))}
                </select>
              </label>
              {project.phase === "shape" ? (
                <label>
                  Premise
                  <textarea value={premise} onChange={(event) => setPremise(event.target.value)} />
                </label>
              ) : null}
              {section ? (
                <>
                  <p className="kind">{section.kind}{section.locked ? " · locked" : ""}</p>
                  <h1>{section.title}</h1>
                  {section.prose.trim() ? null : (
                    <SparkKick
                      projectId={project.id}
                      onAccepted={onChange}
                    />
                  )}
                  {recovered ? (
                    <p className="proposal">
                      Recovered the last unsaved window.{" "}
                      <button
                        onClick={() => {
                          void saveProse(recovered, section.revision);
                        }}
                      >
                        Keep it
                      </button>
                    </p>
                  ) : null}
                  <ManuscriptEditor
                    sectionId={section.id}
                    revision={section.revision}
                    prose={recovered ?? section.prose}
                    onDraft={(prose) => {
                      window.localStorage.setItem(
                        draftKey(project.id, section.id),
                        JSON.stringify({ revision: section.revision, prose }),
                      );
                    }}
                    onSave={(prose) => saveProse(prose, section.revision)}
                  />
                  <ContractMap projectId={project.id} sectionId={section.id} prose={section.prose} />
                  {proof && proof.sectionId === section.id ? (
                    <div className="proposal" role="group" aria-label="Proofreading proposal">
                      <h3>{proof.lane === "recommender" ? "Recommender" : "Proofreader"}</h3>
                      <p style={{ whiteSpace: "pre-wrap" }}>{proof.bracket ?? proof.to}</p>
                      <p className="empty">
                        This stays a proposal until you allow it. Decline or dismiss leaves the manuscript unchanged.
                      </p>
                      <div className="row">
                        {([
                          ["allow", "Allow"],
                          ["project", "Always this project"],
                          ["always", "Always allow"],
                        ] as const).map(([permission, label]) => (
                          <button
                            key={permission}
                            type="button"
                            className={
                              (proofDefault === "ask" && permission === "allow") ||
                              proofDefault === permission
                                ? "primary"
                                : undefined
                            }
                            onClick={() => void allowProof(permission)}
                          >
                            {label}
                          </button>
                        ))}
                        <button type="button" onClick={dismissProof}>
                          Decline
                        </button>
                        <button type="button" onClick={dismissProof}>
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {question ? (
                    <div className="proposal" role="group" aria-label="Author question">
                      <h3>Author question</h3>
                      <p>{question.prompt}</p>
                      <div className="row">
                        {question.choices.map((choice) => (
                          <button key={choice} type="button" disabled={authorBusy} onClick={() => void authorWrite(choice)}>
                            {choice}
                          </button>
                        ))}
                      </div>
                      <label>
                        Or decide in your own words
                        <input
                          value={openAnswer}
                          onChange={(event) => setOpenAnswer(event.target.value)}
                        />
                      </label>
                      <button type="button" disabled={authorBusy} onClick={() => void authorWrite(openAnswer)}>
                        Use this answer
                      </button>
                    </div>
                  ) : null}
                  {pending ? (
                    <div
                      className="proposal"
                      role="group"
                      aria-label={
                        pending.provider === SLATE_DETERMINISTIC_PROVIDER ? "Proposal" : "Author draft"
                      }
                    >
                      <h3>
                        {pending.provider === SLATE_DETERMINISTIC_PROVIDER
                          ? `Proposal · ${pending.action}`
                          : "Author draft"}
                      </h3>
                      <p style={{ whiteSpace: "pre-wrap" }}>{pending.proposedText || "(empty cut)"}</p>
                      <p className="empty">
                        {pending.provider === SLATE_DETERMINISTIC_PROVIDER
                          ? "Nothing is written into the manuscript until you accept. Decline or dismiss leaves it unchanged."
                          : "This draft stays off the manuscript until you accept. Decline or dismiss leaves it unchanged."}{" "}
                        {pending.provider} / {pending.model} · {pending.contentHash.slice(0, 12)}
                      </p>
                      <div className="row">
                        <button className="primary" onClick={() => void resolve("accept")}>
                          Accept
                        </button>
                        <button onClick={() => void resolve("reject")}>Decline</button>
                        <button onClick={() => void resolve("reject")}>Dismiss</button>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="empty">This project has no section yet.</p>
              )}
            </div>
          </section>
          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              void authorWrite(direction);
            }}
          >
            <label>
              Composer
              <textarea
                value={direction}
                onChange={(event) => setDirection(event.target.value)}
                placeholder="Brain-dump the scene. Known tokens are resolved before the Author is asked. The draft stays off the manuscript until you accept."
              />
            </label>
            <InputSuggestion value={direction} />
            <div className="row actions">
              {!project.planApproved ? (
                <button type="button" onClick={() => void patch({ premise, approvePlan: true })}>
                  Approve plan
                </button>
              ) : null}
              <button
                className="primary"
                type="submit"
                disabled={
                  authorBusy ||
                  Boolean(pending) ||
                  !section ||
                  (!project.planApproved && section?.kind !== "imported")
                }
              >
                {authorBusy
                  ? "Writing…"
                  : !project.planApproved && section?.kind !== "imported"
                    ? "Approve the plan to write"
                    : "Write"}
              </button>
              <button type="button" disabled={!section || proofBusy} onClick={() => void checkSelection()}>
                {proofBusy ? "Checking…" : "Check selection"}
              </button>
            </div>
          </form>
          <AssistantPanel projectId={project.id} section={section} />
        </div>
      )}
    </main>
  );
}

function draftKey(projectId: string, sectionId: string): string {
  return `${DRAFT_KEY}:${projectId}:${sectionId}`;
}

interface ProviderStatus {
  provider: "openai" | "anthropic";
  apiKeyConfigured: boolean;
  subscriptionSignedIn: boolean;
}

function ProviderAccess() {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  async function refresh() {
    const body = await api<{ providers: ProviderStatus[] }>("/api/providers");
    setProviders(body.providers);
  }

  useEffect(() => {
    refresh().catch((reason: Error) => setMessage(reason.message));
  }, []);

  async function save(provider: ProviderStatus["provider"], mode: "api_key" | "subscription") {
    const secret = secrets[`${provider}:${mode}`] ?? "";
    setMessage(null);
    try {
      const body = await api<{ providers: ProviderStatus[] }>(`/api/providers/${provider}`, {
        method: "PUT",
        body: JSON.stringify({ mode, secret }),
      });
      setProviders(body.providers);
      setSecrets((current) => ({ ...current, [`${provider}:${mode}`]: "" }));
      setMessage(mode === "api_key" ? "API key stored on this machine." : "Subscription sign-in stored on this machine.");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "The credential was not stored.");
    }
  }

  return (
    <div className="provider-access">
      <h3>Provider access</h3>
      <p className="empty">Store an API key or sign in before a model runs. The key stays on this machine and out of the book.</p>
      {message ? <p className="empty">{message}</p> : null}
      {(providers ?? []).map((provider) => (
        <ProviderRow
          key={provider.provider}
          provider={provider}
          reveal
          secrets={secrets}
          onSecret={(key, value) => setSecrets((current) => ({ ...current, [key]: value }))}
          onSave={(mode) => void save(provider.provider, mode)}
          onProviders={setProviders}
        />
      ))}
    </div>
  );
}

function SparkKick({
  projectId,
  onAccepted,
}: {
  projectId: string;
  onAccepted: (project: Project) => void;
}) {
  const [turns, setTurns] = useState<Array<{ role: string; text: string }>>([]);
  const [direction, setDirection] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("The page stays empty until you accept a direction.");

  useEffect(() => {
    api<{ turns: Array<{ role: string; text: string }>; direction: string | null }>(
      `/api/projects/${projectId}/spark`,
    )
      .then((body) => {
        setTurns(body.turns);
        setDirection(body.direction);
      })
      .catch(() => undefined);
  }, [projectId]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const body = await api<{ reply: string; direction: string | null; prose: string }>(
      `/api/projects/${projectId}/spark`,
      { method: "POST", body: JSON.stringify({ message: draft }) },
    );
    if (body.prose.trim()) {
      setNote("Spark wrote before acceptance. That should not happen.");
      return;
    }
    setTurns((current) => [...current, { role: "writer", text: draft }, { role: "assistant", text: body.reply }]);
    setDirection(body.direction);
    setDraft("");
    setNote("The manuscript is still empty.");
  }

  async function accept() {
    const body = await api<{ project: Project }>(`/api/projects/${projectId}/spark/accept`, { method: "POST" });
    onAccepted(body.project);
  }

  return (
    <div className="spark" aria-label="Spark">
      <h3>Spark</h3>
      <p className="empty">{note}</p>
      {turns.map((turn, index) => (
        <p key={index} className={turn.role === "assistant" ? "empty" : ""} style={{ whiteSpace: "pre-wrap" }}>
          {turn.text}
        </p>
      ))}
      <form onSubmit={(event) => void send(event)}>
        <input
          aria-label="Spark message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="I don't know what to write"
        />
        <button type="submit">Ask</button>
      </form>
      {direction ? <button type="button" onClick={() => void accept()}>Accept direction</button> : null}
    </div>
  );
}

function ContractMap({
  projectId,
  sectionId,
  prose,
}: {
  projectId: string;
  sectionId: string;
  prose: string;
}) {
  const [map, setMap] = useState<{
    chunks: Array<{ id: string; text: string }>;
    links: Array<{ from: string; to: string; reason: string }>;
    keywords: string[];
    facts: Array<{ key: string; value: string }>;
    files: Array<{ name: string; contentHash: string; dataBlock: string }>;
  } | null>(null);
  const [factKey, setFactKey] = useState("");
  const [factValue, setFactValue] = useState("");

  async function refresh() {
    const next = await api<NonNullable<typeof map>>(
      `/api/projects/${projectId}/contracts?sectionId=${encodeURIComponent(sectionId)}`,
    );
    setMap(next);
  }

  useEffect(() => {
    refresh().catch(() => setMap(null));
  }, [projectId, sectionId, prose]);

  async function saveFact(event: FormEvent) {
    event.preventDefault();
    await api(`/api/projects/${projectId}/contracts/facts`, {
      method: "PUT",
      body: JSON.stringify({ key: factKey, value: factValue }),
    });
    setFactKey("");
    setFactValue("");
    await refresh();
  }

  async function upload(file: File) {
    const contents = await file.text();
    await api(`/api/projects/${projectId}/contracts/files`, {
      method: "POST",
      body: JSON.stringify({ name: file.name, contents }),
    });
    await refresh();
  }

  if (!map) return null;
  return (
    <div className="contract-map" aria-label="Narrative contracts">
      <h3>Contracts</h3>
      <div className="contract-blocks">
        {map.chunks.length === 0 ? <p className="empty">No chunks yet.</p> : null}
        {map.chunks.map((chunk) => (
          <article key={chunk.id}>
            <span className="kind">{chunk.id}</span>
            <p>{chunk.text}</p>
          </article>
        ))}
      </div>
      {map.links.map((link) => (
        <p key={`${link.from}-${link.to}-${link.reason}`} className="empty">
          {link.from} → {link.to} · {link.reason}
        </p>
      ))}
      {map.keywords.length > 0 ? <p className="empty">Keywords: {map.keywords.join(", ")}</p> : null}
      {map.facts.map((fact) => (
        <p key={fact.key}>{fact.key}: {fact.value}</p>
      ))}
      {map.files.map((file) => (
        <p key={file.name} className="empty">{file.name}: {file.dataBlock}</p>
      ))}
      <form onSubmit={(event) => void saveFact(event)}>
        <input aria-label="Fact key" value={factKey} onChange={(event) => setFactKey(event.target.value)} placeholder="Secret murderer" />
        <input aria-label="Fact value" value={factValue} onChange={(event) => setFactValue(event.target.value)} placeholder="Nigel Simmons" />
        <button type="submit">Save fact</button>
      </form>
      <input
        aria-label="Contract file"
        type="file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
        }}
      />
    </div>
  );
}

function InputSuggestion({ value }: { value: string }) {
  const suggestion = slateInputSuggestion(value);
  if (!suggestion) return null;
  return <p className="empty">Suggestion: {suggestion}</p>;
}

function SignInButton({
  provider,
  onProviders,
}: {
  provider: "openai" | "anthropic";
  onProviders: (providers: ProviderStatus[]) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [userCode, setUserCode] = useState<string | null>(null);

  async function start() {
    setNote(null);
    const body = await api<{
      started: boolean;
      signedIn?: boolean;
      message?: string;
      url?: string;
      userCode?: string;
      providers: ProviderStatus[];
    }>(`/api/providers/${provider}/sign-in`, { method: "POST", body: "{}" });
    onProviders(body.providers);
    setNote(body.message ?? (body.started ? "Finish sign-in in the browser. No token is pasted here." : null));
    setUrl(body.url ?? null);
    setUserCode(body.userCode ?? null);
  }

  async function check() {
    const body = await api<{
      signedIn: boolean;
      message: string;
      providers: ProviderStatus[];
    }>(`/api/providers/${provider}/sign-in`);
    onProviders(body.providers);
    setNote(body.message);
  }

  return (
    <div>
      <button type="button" onClick={() => void start()}>
        Sign in
      </button>
      {url ? (
        <p className="empty">
          <a href={url} target="_blank" rel="noreferrer">{url}</a>
          {userCode ? ` · code ${userCode}` : ""}
        </p>
      ) : null}
      {note ? <p className="empty">{note}</p> : null}
      {url ? (
        <button type="button" onClick={() => void check()}>
          Check sign-in
        </button>
      ) : null}
    </div>
  );
}

function ProviderRow({
  provider,
  reveal,
  secrets,
  onSecret,
  onSave,
  onProviders,
}: {
  provider: ProviderStatus;
  reveal: boolean;
  secrets: Record<string, string>;
  onSecret: (key: string, value: string) => void;
  onSave: (mode: "api_key" | "subscription") => void;
  onProviders: (providers: ProviderStatus[]) => void;
}) {
  if (!reveal) return null;
  return (
    <div>
      <p>
        <strong>{provider.provider}</strong>
        <span className="empty">
          {" "}
          {provider.apiKeyConfigured ? "API key stored" : "No API key"}
          {" · "}
          {provider.subscriptionSignedIn ? "Signed in" : "Not signed in"}
        </span>
      </p>
      <>
          <label>
            API key
            <input
              type="password"
              autoComplete="off"
              value={secrets[`${provider.provider}:api_key`] ?? ""}
              onChange={(event) => onSecret(`${provider.provider}:api_key`, event.target.value)}
            />
          </label>
          <InputSuggestion value={secrets[`${provider.provider}:api_key`] ?? ""} />
          <button type="button" onClick={() => onSave("api_key")}>
            Save API key
          </button>
          <SignInButton provider={provider.provider} onProviders={onProviders} />
        </>
    </div>
  );
}

function AssistantPanel({
  projectId,
  section,
}: {
  projectId: string;
  section: Section | null;
}) {
  const [lines, setLines] = useState<Array<{ role: "writer" | "assistant"; text: string }>>([]);
  const [draft, setDraft] = useState("");
  const [showKeys, setShowKeys] = useState(false);
  const [whiteboard, setWhiteboard] = useState(false);
  const [board, setBoard] = useState("");
  const [nudge, setNudge] = useState<string | null>(null);
  const [rules, setRules] = useState<string[]>([]);
  const lastActivity = useRef(Date.now());

  function noteActivity() {
    lastActivity.current = Date.now();
    setNudge(null);
  }

  useEffect(() => {
    const mark = () => noteActivity();
    window.addEventListener("keydown", mark);
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivity.current >= SLATE_ASSISTANT_PAUSE_MS) {
        setNudge("A long pause. I can ask the Author or the Proofreader. I still won't edit the page.");
      }
    }, 1000);
    return () => {
      window.removeEventListener("keydown", mark);
      window.clearInterval(timer);
    };
  }, []);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!section || !draft.trim()) return;
    const message = draft.trim();
    const selection = window.getSelection()?.toString() ?? "";
    const previous = [...lines].reverse().find((line) => line.role === "assistant")?.text ?? "";
    setLines((current) => [...current, { role: "writer", text: message }]);
    setDraft("");
    noteActivity();
    try {
      const body = await api<{
        reply: string;
        showKeys: boolean;
        openWhiteboard: boolean;
        rules: string[];
      }>(`/api/projects/${projectId}/assistant`, {
        method: "POST",
        body: JSON.stringify({
          sectionId: section.id,
          message,
          selection,
          previousReply: previous,
        }),
      });
      setLines((current) => [...current, { role: "assistant", text: body.reply }]);
      setRules(body.rules);
      if (body.showKeys) setShowKeys(true);
      if (body.openWhiteboard) setWhiteboard(true);
    } catch (reason) {
      setLines((current) => [
        ...current,
        { role: "assistant", text: reason instanceof Error ? reason.message : "The assistant could not answer." },
      ]);
    }
  }

  const panel = (
    <aside className="assistant">
      <h2>Assistant</h2>
      <p className="empty">Following {section?.title ?? "the page"}. It does not edit the manuscript.</p>
      {nudge ? <p className="proposal">{nudge}</p> : null}
      <div className="assistant-log">
        {lines.map((line, index) => (
          <p key={index}>
            <span className="kind">{line.role}</span> {line.text}
          </p>
        ))}
      </div>
      {rules.length > 0 ? <p className="empty">Memory: {rules.at(-1)}</p> : null}
      {showKeys ? <ProviderAccess /> : null}
      <form onSubmit={(event) => void send(event)}>
        <label>
          Ask
          <input
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              noteActivity();
            }}
            placeholder="Ask about this page, or say save that to memory."
          />
        </label>
        <InputSuggestion value={draft} />
        <div className="row">
          <button type="submit" disabled={!section}>Send</button>
          <button type="button" onClick={() => setWhiteboard(true)}>Whiteboard</button>
        </div>
      </form>
    </aside>
  );

  if (!whiteboard) return panel;
  return (
    <div className="whiteboard">
      {panel}
      <section>
        <h2>Whiteboard</h2>
        <p className="empty">Nothing here is committed to the manuscript.</p>
        <textarea value={board} onChange={(event) => setBoard(event.target.value)} />
        <button type="button" onClick={() => setWhiteboard(false)}>Close whiteboard</button>
      </section>
    </div>
  );
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [permission, setPermission] = useState("ask");
  const [voice, setVoice] = useState<{
    enabled: boolean;
    sampleCount: number;
    projectCount: number;
    vectorStore: boolean;
    note: string;
  } | null>(null);
  useEffect(() => {
    api<{ defaultPermission: string }>("/api/proofreader/settings")
      .then((body) => setPermission(body.defaultPermission))
      .catch(() => setPermission("ask"));
    api<NonNullable<typeof voice>>("/api/voice").then(setVoice).catch(() => setVoice(null));
  }, []);

  async function toggleVoice(enabled: boolean) {
    const next = await api<NonNullable<typeof voice>>("/api/voice", {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    });
    setVoice(next);
  }

  return (
    <div className="settings" role="dialog" aria-label="Settings">
      <div className="row">
        <h2>Settings</h2>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <p className="empty">Proofreader default from custom.toml: {permission}</p>
      <label>
        <input
          type="checkbox"
          aria-label="Learn voice across projects"
          checked={voice?.enabled ?? false}
          onChange={(event) => void toggleVoice(event.target.checked)}
        />
        Learn voice across projects
      </label>
      <p className="empty">{voice?.note ?? "Voice is a local sample log."}</p>
      {voice ? (
        <p className="empty">
          {voice.sampleCount} samples · {voice.projectCount} projects · vector store {voice.vectorStore ? "yes" : "no"}
        </p>
      ) : null}
      <Updates />
      <ProviderAccess />
    </div>
  );
}

function Updates() {
  const [status, setStatus] = useState<string>("Updates stay on this app.");
  async function check() {
    const body = await api<{
      app: { appName: string; channel: string };
      version: string;
      offer: { available: boolean; version?: string; reason?: string };
      notarizationGap: string;
    }>("/api/updates");
    if (body.offer.available) {
      setStatus(`${body.app.appName} ${body.version} can update to ${body.offer.version}. ${body.notarizationGap}`);
      return;
    }
    const reason = body.offer.reason === "other_app" ? "That feed belongs to the other app." : "This app is current.";
    setStatus(`${body.app.appName} ${body.version}. ${reason} ${body.notarizationGap}`);
  }
  return (
    <section>
      <h2>Updates</h2>
      <p className="empty">{status}</p>
      <button type="button" onClick={() => void check()}>Check for updates</button>
    </section>
  );
}

function paginate(sections: Section[]): Array<Array<{ id: string; title: string; text: string }>> {
  const pages: Array<Array<{ id: string; title: string; text: string }>> = [];
  let current: Array<{ id: string; title: string; text: string }> = [];
  let used = 0;
  for (const section of [...sections].sort((a, b) => a.ordinal - b.ordinal)) {
    const text = section.prose;
    if (used > 0 && used + text.length > SLATE_FULL_BOOK_PAGE_CHARACTERS) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push({ id: section.id, title: section.title, text });
    used += text.length;
  }
  if (current.length > 0) pages.push(current);
  return pages;
}
