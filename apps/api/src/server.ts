import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  SLATE_CONTINUITY_CAPABILITY_VERSION,
  SLATE_LOCAL_OWNER_ID,
  isSlateModelProvider,
  parseSlateDeviceSignIn,
  parseSlateProofDefault,
  slateLoginStatusSignedIn,
  slateSubscriptionSignIn,
  SLATE_APP_VERSION,
  SLATE_RELEASE_APPS,
  slateInstalledChannel,
  slateReleaseChannel,
  slateUpdateOffer,
} from "@slate/shared";
import { openSlateDatabase } from "./db.js";
import { SlateHttpError } from "./errors.js";
import {
  addCharacter,
  addThread,
  allowProofreading,
  assistantTurn,
  authorFromComposer,
  clearProviderSecret,
  createProject,
  createProposal,
  getProject,
  listProjects,
  listProviderAccess,
  prepareRemoteModelCall,
  projectContracts,
  setVoiceEnabled,
  voiceStatus,
  acceptSparkDirection,
  createShelfSession,
  listShelfSessions,
  listWorkflowCommands,
  saveWorkflowCommand,
  setShelfSessionCollapsed,
  sparkState,
  sparkTalk,
  talkOnShelf,
  saveContractFact,
  saveContractFile,
  recordExternalSubscription,
  proofreadSectionSelection,
  resolveProposal,
  saveProviderSecret,
  saveSectionProse,
  setDirectionScope,
  updateShape,
  type SlateProseMode,
  type SlateSourceLane,
} from "./store.js";

const HOST = "127.0.0.1";
let openaiSignIn: ChildProcess | null = null;

function readCommand(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    child.on("error", () => resolve(""));
    child.on("close", () => resolve(text));
  });
}

function startOpenAiDeviceSignIn(): Promise<
  { started: true; url: string; userCode: string } | { started: false; message: string }
> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn("codex", ["login", "--device-auth"], { stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      resolve({
        started: false,
        message: "OpenAI sign-in cannot be completed from this local app yet.",
      });
      return;
    }
    let text = "";
    const finish = (result: { started: true; url: string; userCode: string } | { started: false; message: string }) => {
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({
        started: false,
        message: "OpenAI sign-in did not start, so no token was stored.",
      });
    }, 8_000);
    const onData = (chunk: Buffer) => {
      text += chunk.toString();
      const parsed = parseSlateDeviceSignIn(text);
      if (!parsed) return;
      clearTimeout(timer);
      openaiSignIn = child;
      finish({ started: true, url: parsed.url, userCode: parsed.userCode });
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", () => {
      clearTimeout(timer);
      finish({
        started: false,
        message: "OpenAI sign-in cannot be completed from this local app yet.",
      });
    });
  });
}
const PORT = Number(process.env.SLATE_API_PORT ?? 3848);
const MAX_BODY_BYTES = 2_000_000;

function ownerId(request: IncomingMessage): string {
  const header = request.headers["x-slate-owner"];
  const value = Array.isArray(header) ? header[0] : header;
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : SLATE_LOCAL_OWNER_ID;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new SlateHttpError(413, "body_too_large", "Request body is too large.");
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new SlateHttpError(400, "invalid_json", "Request body must be JSON.");
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new SlateHttpError(400, "invalid_body", "Expected a JSON object.");
}

function databasePath(): string {
  const configured = process.env.SLATE_DB_PATH;
  if (configured) {
    if (configured !== ":memory:") mkdirSync(path.dirname(configured), { recursive: true });
    return configured;
  }
  const dir = path.resolve(process.cwd(), "data");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "slate.sqlite");
}

function bundledChannel(): string | undefined {
  try {
    return readFileSync(path.resolve(process.cwd(), "packaging", "installed-channel"), "utf8");
  } catch {
    return undefined;
  }
}

/** Loopback API for the local Slate desk. It does not listen on other interfaces. */
export function startSlateApi(dbPath = databasePath()): Promise<void> {
  const db = openSlateDatabase(dbPath);
  const server = createServer((request, response) => {
    void handle(request, response);
  });

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      const url = new URL(request.url ?? "/", `http://${HOST}`);
      const owner = ownerId(request);
      const method = request.method ?? "GET";
      if (method === "GET" && url.pathname === "/health") {
        send(response, 200, {
          ok: true,
          product: "slate",
          continuity: "deterministic-only",
          continuityVersion: SLATE_CONTINUITY_CAPABILITY_VERSION,
        });
        return;
      }
      if (method === "GET" && url.pathname === "/proofreader/settings") {
        let toml = "";
        try {
          toml = readFileSync(path.resolve(process.cwd(), "custom.toml"), "utf8");
        } catch {
          toml = "";
        }
        send(response, 200, { defaultPermission: parseSlateProofDefault(toml) });
        return;
      }
      if (url.pathname === "/updates" && method === "GET") {
        const installed = slateInstalledChannel(process.env.SLATE_CHANNEL, bundledChannel());
        const app = SLATE_RELEASE_APPS[installed];
        const feedPath = path.resolve(process.cwd(), "packaging", "feeds", app.feedName);
        const feed = JSON.parse(readFileSync(feedPath, "utf8")) as {
          channel?: string;
          version?: string;
          notes?: string;
          bundleId?: string;
        };
        const offer = slateUpdateOffer({
          installed,
          feedChannel: slateReleaseChannel(feed.channel),
          installedVersion: SLATE_APP_VERSION,
          feedVersion: typeof feed.version === "string" ? feed.version : "0.0.0",
          feedBundleId: typeof feed.bundleId === "string" ? feed.bundleId : undefined,
        });
        const releaseBuild = process.env.SLATE_RELEASE === "1";
        send(response, 200, {
          app,
          version: SLATE_APP_VERSION,
          offer,
          notes: typeof feed.notes === "string" ? feed.notes : "",
          notarized: releaseBuild,
          notarizationGap: releaseBuild
            ? "Signed build. Updates stay on this app and do not replace the other one."
            : "This build was packaged without a Mac, so the DMG is not signed or notarized.",
        });
        return;
      }
      if (url.pathname === "/voice" && method === "GET") {
        send(response, 200, voiceStatus(db, owner));
        return;
      }
      if (url.pathname === "/voice" && method === "PUT") {
        const body = asRecord(await readJson(request));
        if (typeof body.enabled !== "boolean") {
          throw new SlateHttpError(400, "invalid_body", "Voice needs enabled true or false.");
        }
        send(response, 200, setVoiceEnabled(db, owner, body.enabled));
        return;
      }
      if (method === "GET" && url.pathname === "/providers") {
        send(response, 200, { providers: listProviderAccess(db, owner) });
        return;
      }
      const signInMatch = url.pathname.match(/^\/providers\/([^/]+)\/sign-in$/);
      if (signInMatch && (method === "POST" || method === "GET")) {
        const provider = decodeURIComponent(signInMatch[1]!);
        if (!isSlateModelProvider(provider)) {
          throw new SlateHttpError(400, "invalid_provider", "Unknown provider.");
        }
        const plan = slateSubscriptionSignIn(provider);
        if (!plan.available) {
          send(response, 200, {
            started: false,
            signedIn: false,
            message: plan.message,
            providers: listProviderAccess(db, owner),
          });
          return;
        }
        if (method === "GET") {
          const status = await readCommand("codex", ["login", "status"]);
          const signedIn = slateLoginStatusSignedIn(status);
          const providers = signedIn
            ? recordExternalSubscription(db, owner, provider)
            : listProviderAccess(db, owner);
          send(response, 200, {
            started: false,
            signedIn,
            message: signedIn
              ? "Signed in with the provider. No pasted token was stored."
              : "Sign-in is not finished yet.",
            providers,
          });
          return;
        }
        const started = await startOpenAiDeviceSignIn();
        send(response, 200, { ...started, providers: listProviderAccess(db, owner) });
        return;
      }
      const providerMatch = url.pathname.match(/^\/providers\/([^/]+)$/);
      if (providerMatch) {
        const provider = decodeURIComponent(providerMatch[1]!);
        if (!isSlateModelProvider(provider)) {
          throw new SlateHttpError(400, "invalid_provider", "Unknown provider.");
        }
        if (method === "PUT") {
          const body = asRecord(await readJson(request));
          const mode = body.mode === "subscription" ? "subscription" : "api_key";
          const secret = typeof body.secret === "string" ? body.secret : "";
          send(response, 200, {
            providers: saveProviderSecret(db, owner, provider, mode, secret),
          });
          return;
        }
        if (method === "DELETE") {
          const mode = url.searchParams.get("mode") === "subscription" ? "subscription" : "api_key";
          send(response, 200, {
            providers: clearProviderSecret(db, owner, provider, mode),
          });
          return;
        }
      }
      const modelCall = url.pathname.match(/^\/providers\/([^/]+)\/complete$/);
      if (modelCall && method === "POST") {
        const provider = decodeURIComponent(modelCall[1]!);
        if (!isSlateModelProvider(provider)) {
          throw new SlateHttpError(400, "invalid_provider", "Unknown provider.");
        }
        prepareRemoteModelCall(db, owner, provider);
        throw new SlateHttpError(
          409,
          "model_not_wired",
          "Access is stored. This slice does not call a model.",
        );
      }
      if (method === "GET" && url.pathname === "/workflow") {
        send(response, 200, { commands: listWorkflowCommands(db, owner) });
        return;
      }
      if (method === "PUT" && url.pathname === "/workflow") {
        const body = asRecord(await readJson(request));
        if (typeof body.name !== "string" || typeof body.body !== "string") {
          throw new SlateHttpError(400, "invalid_command", "A workflow command needs a name and text.");
        }
        send(response, 200, { command: saveWorkflowCommand(db, owner, { name: body.name, body: body.body }) });
        return;
      }
      if (method === "GET" && url.pathname === "/shelf/sessions") {
        send(response, 200, { sessions: listShelfSessions(db, owner) });
        return;
      }
      if (method === "POST" && url.pathname === "/shelf/sessions") {
        send(response, 201, { session: createShelfSession(db, owner) });
        return;
      }
      const shelfSession = url.pathname.match(/^\/shelf\/sessions\/([^/]+)$/);
      if (shelfSession && method === "PATCH") {
        const body = asRecord(await readJson(request));
        if (typeof body.collapsed !== "boolean") {
          throw new SlateHttpError(400, "invalid_body", "Say whether the session is collapsed.");
        }
        setShelfSessionCollapsed(db, owner, decodeURIComponent(shelfSession[1]!), body.collapsed);
        send(response, 200, { sessions: listShelfSessions(db, owner) });
        return;
      }
      const shelfTalk = url.pathname.match(/^\/shelf\/sessions\/([^/]+)\/messages$/);
      if (shelfTalk && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.message !== "string") {
          throw new SlateHttpError(400, "invalid_body", "The shelf chat needs a message.");
        }
        send(response, 200, {
          session: talkOnShelf(db, owner, decodeURIComponent(shelfTalk[1]!), body.message),
        });
        return;
      }
      if (method === "GET" && url.pathname === "/projects") {
        send(response, 200, { projects: listProjects(db, owner) });
        return;
      }
      if (method === "POST" && url.pathname === "/projects") {
        const body = asRecord(await readJson(request));
        const lane = body.lane === "import" ? "import" : "spark";
        const project = createProject(db, owner, {
          lane: lane as SlateSourceLane,
          title: typeof body.title === "string" ? body.title : undefined,
          sparkTemplate: typeof body.sparkTemplate === "string" ? body.sparkTemplate : "",
          wildcardRoll: typeof body.wildcardRoll === "number" ? body.wildcardRoll : 0,
          importedText: typeof body.importedText === "string" ? body.importedText : "",
          proseMode: (body.proseMode as SlateProseMode) ?? "offline",
        });
        send(response, 201, { project });
        return;
      }
      const sparkMatch = url.pathname.match(/^\/projects\/([^/]+)\/spark$/);
      if (sparkMatch && method === "GET") {
        send(response, 200, sparkState(db, owner, decodeURIComponent(sparkMatch[1]!)));
        return;
      }
      if (sparkMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.message !== "string") {
          throw new SlateHttpError(400, "invalid_body", "Spark needs a message.");
        }
        send(response, 200, sparkTalk(db, owner, decodeURIComponent(sparkMatch[1]!), body.message));
        return;
      }
      const sparkAccept = url.pathname.match(/^\/projects\/([^/]+)\/spark\/accept$/);
      if (sparkAccept && method === "POST") {
        send(response, 200, { project: acceptSparkDirection(db, owner, decodeURIComponent(sparkAccept[1]!)) });
        return;
      }
      const projectMatch = url.pathname.match(/^\/projects\/([^/]+)$/);
      if (projectMatch && method === "GET") {
        send(response, 200, { project: getProject(db, owner, decodeURIComponent(projectMatch[1]!)) });
        return;
      }
      if (projectMatch && method === "PATCH") {
        const body = asRecord(await readJson(request));
        const project = updateShape(db, owner, decodeURIComponent(projectMatch[1]!), {
          premise: typeof body.premise === "string" ? body.premise : undefined,
          title: typeof body.title === "string" ? body.title : undefined,
          sections: Array.isArray(body.sections)
            ? (body.sections as Array<{
                id: string;
                title?: string;
                summary?: string;
                locked?: boolean;
                ordinal?: number;
              }>)
            : undefined,
          approvePlan: body.approvePlan === true,
        });
        send(response, 200, { project });
        return;
      }
      const saveMatch = url.pathname.match(/^\/projects\/([^/]+)\/sections\/([^/]+)$/);
      if (saveMatch && method === "PUT") {
        const body = asRecord(await readJson(request));
        if (typeof body.expectedRevision !== "number" || typeof body.prose !== "string") {
          throw new SlateHttpError(400, "invalid_body", "expectedRevision and prose are required.");
        }
        const section = saveSectionProse(
          db,
          owner,
          decodeURIComponent(saveMatch[1]!),
          decodeURIComponent(saveMatch[2]!),
          {
            expectedRevision: body.expectedRevision,
            prose: body.prose,
            recordVoice: true,
            lockedRanges: Array.isArray(body.lockedRanges)
              ? (body.lockedRanges as never)
              : undefined,
          },
        );
        send(response, 200, { section });
        return;
      }
      const contractMatch = url.pathname.match(/^\/projects\/([^/]+)\/contracts$/);
      if (contractMatch && method === "GET") {
        const sectionId = url.searchParams.get("sectionId");
        if (!sectionId) throw new SlateHttpError(400, "invalid_body", "Contracts need a section.");
        send(response, 200, projectContracts(db, owner, decodeURIComponent(contractMatch[1]!), sectionId));
        return;
      }
      const factMatch = url.pathname.match(/^\/projects\/([^/]+)\/contracts\/facts$/);
      if (factMatch && method === "PUT") {
        const body = asRecord(await readJson(request));
        if (typeof body.key !== "string" || typeof body.value !== "string") {
          throw new SlateHttpError(400, "invalid_fact", "A contract fact needs a key and a value.");
        }
        saveContractFact(db, owner, decodeURIComponent(factMatch[1]!), {
          key: body.key,
          value: body.value,
        });
        send(response, 200, { ok: true });
        return;
      }
      const fileMatch = url.pathname.match(/^\/projects\/([^/]+)\/contracts\/files$/);
      if (fileMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.name !== "string" || typeof body.contents !== "string") {
          throw new SlateHttpError(400, "invalid_file", "A contract file needs a name and contents.");
        }
        send(response, 200, {
          file: saveContractFile(db, owner, decodeURIComponent(fileMatch[1]!), body.name, body.contents),
        });
        return;
      }
      const assistantMatch = url.pathname.match(/^\/projects\/([^/]+)\/assistant$/);
      if (assistantMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.sectionId !== "string" || typeof body.message !== "string") {
          throw new SlateHttpError(400, "invalid_body", "The assistant needs a section and a message.");
        }
        send(response, 200, assistantTurn(db, owner, decodeURIComponent(assistantMatch[1]!), {
          sectionId: body.sectionId,
          message: body.message,
          selection: typeof body.selection === "string" ? body.selection : "",
          previousReply: typeof body.previousReply === "string" ? body.previousReply : "",
        }));
        return;
      }
      const proofMatch = url.pathname.match(/^\/projects\/([^/]+)\/proofread$/);
      if (proofMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.sectionId !== "string" || typeof body.selection !== "string") {
          throw new SlateHttpError(400, "invalid_body", "Proofreading needs a section and a selection.");
        }
        send(response, 200, await proofreadSectionSelection(db, owner, decodeURIComponent(proofMatch[1]!), {
          sectionId: body.sectionId,
          selection: body.selection,
        }));
        return;
      }
      const allowMatch = url.pathname.match(/^\/projects\/([^/]+)\/proofread\/allow$/);
      if (allowMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        const permission = body.permission;
        if (
          typeof body.sectionId !== "string" ||
          typeof body.from !== "string" ||
          typeof body.to !== "string" ||
          (permission !== "ask" && permission !== "allow" && permission !== "project" && permission !== "always")
        ) {
          throw new SlateHttpError(400, "invalid_body", "Allow needs the passage and a permission.");
        }
        const project = allowProofreading(db, owner, decodeURIComponent(allowMatch[1]!), {
          sectionId: body.sectionId,
          from: body.from,
          to: body.to,
          permission: permission === "ask" ? "allow" : permission,
        });
        send(response, 200, { project });
        return;
      }
      const authorMatch = url.pathname.match(/^\/projects\/([^/]+)\/author$/);
      if (authorMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.sectionId !== "string" || typeof body.composer !== "string") {
          throw new SlateHttpError(400, "invalid_body", "Author needs a section and composer text.");
        }
        const authored = await authorFromComposer(db, owner, decodeURIComponent(authorMatch[1]!), {
          sectionId: body.sectionId,
          composer: body.composer,
        });
        send(response, 200, authored);
        return;
      }
      const proposalMatch = url.pathname.match(/^\/projects\/([^/]+)\/proposals$/);
      if (proposalMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.sectionId !== "string" || typeof body.action !== "string") {
          throw new SlateHttpError(400, "invalid_body", "sectionId and action are required.");
        }
        const proposal = createProposal(db, owner, decodeURIComponent(proposalMatch[1]!), {
          sectionId: body.sectionId,
          action: body.action as never,
          direction: typeof body.direction === "string" ? body.direction : undefined,
          scope: typeof body.scope === "string" ? (body.scope as never) : undefined,
        });
        send(response, 201, { proposal });
        return;
      }
      const resolveMatch = url.pathname.match(
        /^\/projects\/([^/]+)\/proposals\/([^/]+)\/(accept|reject)$/,
      );
      if (resolveMatch && method === "POST") {
        const project = resolveProposal(
          db,
          owner,
          decodeURIComponent(resolveMatch[1]!),
          decodeURIComponent(resolveMatch[2]!),
          resolveMatch[3] as "accept" | "reject",
        );
        send(response, 200, { project });
        return;
      }
      const characterMatch = url.pathname.match(/^\/projects\/([^/]+)\/characters$/);
      if (characterMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.name !== "string" || body.name.trim().length === 0) {
          throw new SlateHttpError(400, "invalid_body", "A character name is required.");
        }
        addCharacter(db, owner, decodeURIComponent(characterMatch[1]!), {
          name: body.name,
          role: typeof body.role === "string" ? body.role : "",
        });
        send(response, 201, { project: getProject(db, owner, decodeURIComponent(characterMatch[1]!)) });
        return;
      }
      const threadMatch = url.pathname.match(/^\/projects\/([^/]+)\/threads$/);
      if (threadMatch && method === "POST") {
        const body = asRecord(await readJson(request));
        if (typeof body.label !== "string" || body.label.trim().length === 0) {
          throw new SlateHttpError(400, "invalid_body", "A thread label is required.");
        }
        addThread(db, owner, decodeURIComponent(threadMatch[1]!), body.label);
        send(response, 201, { project: getProject(db, owner, decodeURIComponent(threadMatch[1]!)) });
        return;
      }
      const scopeMatch = url.pathname.match(/^\/projects\/([^/]+)\/scope$/);
      if (scopeMatch && method === "PUT") {
        const body = asRecord(await readJson(request));
        if (body.scope !== "beat" && body.scope !== "passage" && body.scope !== "scene") {
          throw new SlateHttpError(400, "invalid_body", "Scope must be beat, passage, or scene.");
        }
        setDirectionScope(db, owner, decodeURIComponent(scopeMatch[1]!), body.scope);
        send(response, 200, { project: getProject(db, owner, decodeURIComponent(scopeMatch[1]!)) });
        return;
      }
      send(response, 404, { error: "not_found", message: "No such route." });
    } catch (error) {
      if (error instanceof SlateHttpError) {
        send(response, error.status, {
          error: error.code,
          message: error.message,
          ...error.details,
        });
        return;
      }
      const coded = error as { status?: number; code?: string; message?: string };
      if (typeof coded.status === "number" && coded.code) {
        send(response, coded.status, { error: coded.code, message: coded.message });
        return;
      }
      console.error(error);
      send(response, 500, { error: "internal", message: "The request failed." });
    }
  }

  return new Promise<void>((resolve) => {
    server.listen(PORT, HOST, () => {
      console.log(`Slate API listening on http://${HOST}:${PORT}`);
      resolve();
    });
  });
}

const isDirect = process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]));
if (isDirect) {
  void startSlateApi();
}
