const fs = require("fs");
const fsp = require("fs/promises");
const http = require("http");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { execFile } = require("child_process");
const { URL } = require("url");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "3017", 10);
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const APP_DATA_DIR = path.join(ROOT_DIR, "tracker-data");
const ARCHIVE_DIR = path.join(APP_DATA_DIR, "archives");
const HOME_DIR = os.homedir();
const CODEX_DIR = path.join(HOME_DIR, ".codex");
const SESSIONS_ROOT = path.join(CODEX_DIR, "sessions");
const HISTORY_PATH = path.join(CODEX_DIR, "history.jsonl");
const INDEX_CACHE_PATH = path.join(APP_DATA_DIR, "session-index.json");
const APP_LOG_PATH = "/tmp/joedex-desktop.log";
const MAX_TRANSCRIPT_CHARS = 18000;
const MAX_ARCHIVE_TEXT = 12000;
const MAX_ARCHIVE_FILES = 24;
const MAX_PROJECT_SCAN = 350;
const MAX_OUTPUT_BUFFER = 240000;
const LIVE_IDLE_TIMEOUT_MS = 1000 * 60 * 60 * 8;
const FILE_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  "coverage"
]);
const SOURCE_EXTENSIONS = new Set([
  ".js",
  ".cjs",
  ".mjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".json",
  ".css",
  ".html",
  ".md",
  ".py",
  ".sh",
  ".toml",
  ".yaml",
  ".yml",
  ".rs",
  ".go",
  ".java",
  ".txt"
]);

const liveSessions = new Map();

async function ensureAppDirs() {
  await fsp.mkdir(ARCHIVE_DIR, { recursive: true });
}

function json(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function sendText(response, statusCode, payload, contentType = "text/plain; charset=utf-8") {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  });
  response.end(payload);
}

function notFound(response) {
  json(response, 404, { error: "Not found" });
}

function isSafeExistingPath(targetPath) {
  if (!targetPath) {
    return false;
  }
  if (!path.isAbsolute(targetPath)) {
    return false;
  }
  return true;
}

function sanitizeInline(text, maxLength = 280) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function shorten(text, maxLength) {
  const value = String(text || "").trim();
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function stripAnsi(text) {
  return String(text || "")
    .replace(/\u001b\][^\u0007]*\u0007/g, "")
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r/g, "")
    .replace(/\u0008/g, "");
}

function slugFromPrompt(prompt) {
  const cleaned = sanitizeInline(prompt, 80).toLowerCase();
  return cleaned.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "new-codex-session";
}

function shellEscape(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error("Request body too large"));
      }
    });
    request.on("end", () => {
      if (!body.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error("Invalid JSON body"));
      }
    });
    request.on("error", reject);
  });
}

async function pathExists(targetPath) {
  try {
    await fsp.access(targetPath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function discoverSessionFiles(rootDir) {
  const discovered = [];

  async function walk(dirPath) {
    let entries = [];
    try {
      entries = await fsp.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const absolute = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else if (entry.isFile() && absolute.endsWith(".jsonl")) {
        discovered.push(absolute);
      }
    }
  }

  await walk(rootDir);
  discovered.sort();
  return discovered;
}

async function parseHistory() {
  const sessions = new Map();
  if (!(await pathExists(HISTORY_PATH))) {
    return sessions;
  }
  const content = await fsp.readFile(HISTORY_PATH, "utf8");
  for (const line of content.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    try {
      const entry = JSON.parse(line);
      if (!entry.session_id || !entry.text) {
        continue;
      }
      if (!sessions.has(entry.session_id)) {
        sessions.set(entry.session_id, []);
      }
      sessions.get(entry.session_id).push({
        ts: entry.ts || 0,
        text: String(entry.text)
      });
    } catch {
      continue;
    }
  }
  for (const prompts of sessions.values()) {
    prompts.sort((a, b) => a.ts - b.ts);
  }
  return sessions;
}

function collectMessageText(contentItems) {
  if (!Array.isArray(contentItems)) {
    return "";
  }
  return contentItems
    .map((item) => item?.text || item?.input_text || item?.output_text || "")
    .join("\n")
    .trim();
}

function extractFileMentions(text) {
  const matches = String(text || "").match(/(?:\/[A-Za-z0-9._\-]+)+/g) || [];
  const unique = [];
  const seen = new Set();
  for (const match of matches) {
    if (seen.has(match)) {
      continue;
    }
    seen.add(match);
    unique.push(match);
    if (unique.length >= 20) {
      break;
    }
  }
  return unique;
}

async function readSessionFile(sessionFile) {
  const content = await fsp.readFile(sessionFile, "utf8");
  const lines = content.split("\n").filter(Boolean);
  const messages = [];
  const fileMentions = new Set();
  let meta = null;

  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.type === "session_meta") {
      meta = entry.payload || null;
      continue;
    }

    if (entry.type !== "response_item") {
      continue;
    }

    const payload = entry.payload || {};
    if (payload.type !== "message") {
      continue;
    }

    const role = payload.role || "assistant";
    if (role !== "user" && role !== "assistant") {
      continue;
    }

    const text = collectMessageText(payload.content);
    if (!text) {
      continue;
    }
    for (const mention of extractFileMentions(text)) {
      fileMentions.add(mention);
    }
    messages.push({
      role,
      timestamp: entry.timestamp || null,
      text
    });
  }

  const stats = await fsp.stat(sessionFile);
  return {
    sessionFile,
    stats,
    meta,
    messages,
    fileMentions: Array.from(fileMentions)
  };
}

function sessionTitleFromPrompts(prompts, fallbackName) {
  const firstText = prompts[0]?.text || fallbackName || "Untitled Codex session";
  return shorten(sanitizeInline(firstText, 120), 74);
}

function sessionSortKey(session) {
  return new Date(session.updatedAt || session.createdAt || 0).getTime();
}

async function readArchive(sessionId) {
  const archivePath = path.join(ARCHIVE_DIR, `${sessionId}.json`);
  if (!(await pathExists(archivePath))) {
    return null;
  }
  try {
    const payload = JSON.parse(await fsp.readFile(archivePath, "utf8"));
    return payload;
  } catch {
    return null;
  }
}

async function summarizeProjectFiles(cwd) {
  if (!cwd || !(await pathExists(cwd))) {
    return [];
  }

  let scanned = 0;
  const collected = [];

  async function walk(relativeDir) {
    if (scanned >= MAX_PROJECT_SCAN) {
      return;
    }
    const absoluteDir = path.join(cwd, relativeDir);
    let entries = [];
    try {
      entries = await fsp.readdir(absoluteDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (scanned >= MAX_PROJECT_SCAN) {
        return;
      }
      if (FILE_SKIP_DIRS.has(entry.name)) {
        continue;
      }
      const nextRelative = path.join(relativeDir, entry.name);
      const absolutePath = path.join(cwd, nextRelative);
      if (entry.isDirectory()) {
        await walk(nextRelative);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      scanned += 1;
      const extension = path.extname(entry.name).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(extension)) {
        continue;
      }
      try {
        const stats = await fsp.stat(absolutePath);
        const sha = await quickHashFile(absolutePath);
        collected.push({
          path: nextRelative || entry.name,
          size: stats.size,
          mtime: stats.mtime.toISOString(),
          sha
        });
      } catch {
        continue;
      }
    }
  }

  await walk("");
  collected.sort((a, b) => {
    if (a.mtime === b.mtime) {
      return a.path.localeCompare(b.path);
    }
    return a.mtime < b.mtime ? 1 : -1;
  });
  return collected.slice(0, MAX_ARCHIVE_FILES);
}

async function quickHashFile(filePath) {
  const hash = crypto.createHash("sha1");
  const handle = await fsp.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    hash.update(buffer.subarray(0, bytesRead));
    return hash.digest("hex").slice(0, 12);
  } finally {
    await handle.close();
  }
}

async function buildArchive(detail) {
  const transcriptDigest = [];
  let transcriptChars = 0;
  for (const message of detail.messages.slice(-18)) {
    const trimmed = shorten(message.text, 900);
    const candidate = {
      role: message.role,
      timestamp: message.timestamp,
      text: trimmed
    };
    transcriptChars += candidate.text.length;
    if (transcriptChars > MAX_ARCHIVE_TEXT) {
      break;
    }
    transcriptDigest.push(candidate);
  }

  const projectFiles = await summarizeProjectFiles(detail.cwd);
  const archive = {
    sessionId: detail.sessionId,
    title: detail.title,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    cwd: detail.cwd,
    model: detail.model,
    promptCount: detail.prompts.length,
    prompts: detail.prompts.slice(0, 8).map((prompt) => ({
      ts: prompt.ts,
      text: shorten(prompt.text, 280)
    })),
    firstPrompt: shorten(detail.prompts[0]?.text || "", 500),
    lastPrompt: shorten(detail.prompts[detail.prompts.length - 1]?.text || "", 500),
    transcriptDigest,
    fileMentions: detail.fileMentions.slice(0, 20),
    projectFiles,
    storagePolicy: {
      transcriptDigestMaxChars: MAX_ARCHIVE_TEXT,
      projectFilesMaxEntries: MAX_ARCHIVE_FILES,
      fullTranscriptCopied: false,
      fullSourceCopied: false
    },
    generatedAt: new Date().toISOString()
  };

  const archivePath = path.join(ARCHIVE_DIR, `${detail.sessionId}.json`);
  await fsp.writeFile(archivePath, JSON.stringify(archive, null, 2));
  return archive;
}

async function buildSessionIndex() {
  await ensureAppDirs();
  const [historyMap, sessionFiles] = await Promise.all([
    parseHistory(),
    discoverSessionFiles(SESSIONS_ROOT)
  ]);

  const detailedSessions = [];
  for (const sessionFile of sessionFiles) {
    const parsed = await readSessionFile(sessionFile);
    const sessionId =
      parsed.meta?.id ||
      path.basename(sessionFile).match(/[0-9a-f-]{36}/)?.[0] ||
      path.basename(sessionFile, ".jsonl");
    const prompts = historyMap.get(sessionId) || [];
    const title = sessionTitleFromPrompts(prompts, path.basename(sessionFile, ".jsonl"));
    const transcriptPreview = parsed.messages
      .slice(-12)
      .map((message) => `${message.role}: ${message.text}`)
      .join("\n\n");
    const archive = await readArchive(sessionId);

    detailedSessions.push({
      sessionId,
      title,
      cwd: parsed.meta?.cwd || "",
      createdAt: parsed.meta?.timestamp || parsed.stats.birthtime.toISOString(),
      updatedAt: parsed.stats.mtime.toISOString(),
      cliVersion: parsed.meta?.cli_version || "",
      model: parsed.meta?.model_provider || "",
      sessionFile,
      prompts,
      messages: parsed.messages,
      promptCount: prompts.length,
      messageCount: parsed.messages.length,
      transcriptPreview: shorten(transcriptPreview, MAX_TRANSCRIPT_CHARS),
      firstPrompt: sanitizeInline(prompts[0]?.text || "", 200),
      lastPrompt: sanitizeInline(prompts[prompts.length - 1]?.text || "", 200),
      fileMentions: parsed.fileMentions,
      archive
    });
  }

  detailedSessions.sort((a, b) => sessionSortKey(b) - sessionSortKey(a));

  const summary = detailedSessions.map((session) => ({
    sessionId: session.sessionId,
    title: session.title,
    cwd: session.cwd,
    projectName: path.basename(session.cwd || "") || "unknown-project",
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    promptCount: session.promptCount,
    messageCount: session.messageCount,
    firstPrompt: session.firstPrompt,
    lastPrompt: session.lastPrompt,
    fileMentions: session.fileMentions,
    hasArchive: Boolean(session.archive),
    archiveGeneratedAt: session.archive?.generatedAt || null
  }));

  const groupedProjects = Object.values(
    summary.reduce((accumulator, session) => {
      const key = session.cwd || "unknown";
      if (!accumulator[key]) {
        accumulator[key] = {
          cwd: key,
          projectName: session.projectName,
          sessionCount: 0,
          lastUpdatedAt: session.updatedAt
        };
      }
      accumulator[key].sessionCount += 1;
      if (accumulator[key].lastUpdatedAt < session.updatedAt) {
        accumulator[key].lastUpdatedAt = session.updatedAt;
      }
      return accumulator;
    }, {})
  ).sort((a, b) => (a.lastUpdatedAt < b.lastUpdatedAt ? 1 : -1));

  const cachePayload = {
    generatedAt: new Date().toISOString(),
    summary,
    groupedProjects
  };
  await fsp.writeFile(INDEX_CACHE_PATH, JSON.stringify(cachePayload, null, 2));

  return { detailedSessions, summary, groupedProjects, generatedAt: cachePayload.generatedAt };
}

let indexStatePromise = null;
let indexState = {
  detailedSessions: [],
  summary: [],
  groupedProjects: [],
  generatedAt: null
};

async function refreshIndex(force = false) {
  if (indexStatePromise && !force) {
    return indexStatePromise;
  }
  indexStatePromise = buildSessionIndex()
    .then((nextState) => {
      indexState = nextState;
      return nextState;
    })
    .finally(() => {
      indexStatePromise = null;
    });
  return indexStatePromise;
}

function getSessionSummary(sessionId) {
  return indexState.summary.find((session) => session.sessionId === sessionId) || null;
}

function getSessionDetail(sessionId) {
  return indexState.detailedSessions.find((session) => session.sessionId === sessionId) || null;
}

function getArchiveSummaries() {
  return indexState.summary
    .filter((session) => session.hasArchive)
    .map((session) => ({
      sessionId: session.sessionId,
      title: session.title,
      cwd: session.cwd,
      archiveGeneratedAt: session.archiveGeneratedAt,
      projectName: session.projectName
    }));
}

function buildDetailResponse(detail) {
  return {
    sessionId: detail.sessionId,
    title: detail.title,
    cwd: detail.cwd,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    promptCount: detail.promptCount,
    messageCount: detail.messageCount,
    cliVersion: detail.cliVersion,
    model: detail.model,
    sessionFile: detail.sessionFile,
    prompts: detail.prompts.slice(0, 24),
    transcriptPreview: detail.transcriptPreview,
    messages: detail.messages.slice(-24).map((message) => ({
      role: message.role,
      timestamp: message.timestamp,
      text: shorten(message.text, 2000)
    })),
    fileMentions: detail.fileMentions,
    archive: detail.archive
  };
}

function openDesktopPath(targetPath) {
  spawn("xdg-open", [targetPath], {
    detached: true,
    stdio: "ignore"
  }).unref();
}

async function pickFolder(initialPath) {
  const args = ["--file-selection", "--directory", "--title=Select Working Folder"];
  if (initialPath && path.isAbsolute(initialPath)) {
    args.push(`--filename=${initialPath.endsWith("/") ? initialPath : `${initialPath}/`}`);
  }
  const { stdout } = await execFileAsync("zenity", args);
  return String(stdout || "").trim();
}

function makeLiveEvent(session, event) {
  const payload = JSON.stringify(event);
  const frame = `data: ${payload}\n\n`;
  for (const client of session.clients) {
    client.write(frame);
  }
}

function recordLiveOutput(session, chunk) {
  session.output += chunk;
  if (session.output.length > MAX_OUTPUT_BUFFER) {
    session.output = session.output.slice(-MAX_OUTPUT_BUFFER);
  }
  session.lastActivityAt = new Date().toISOString();
  makeLiveEvent(session, {
    type: "output",
    liveSessionId: session.liveSessionId,
    chunk
  });
}

function makeLiveSnapshot(session) {
  return {
    liveSessionId: session.liveSessionId,
    label: session.label,
    cwd: session.cwd,
    createdAt: session.createdAt,
    lastActivityAt: session.lastActivityAt,
    status: session.status,
    command: session.command,
    attachedSessionId: session.attachedSessionId || null
  };
}

function buildAppStatus() {
  return {
    ok: true,
    host: HOST,
    port: PORT,
    rootDir: ROOT_DIR,
    appLogPath: APP_LOG_PATH,
    generatedAt: indexState.generatedAt,
    sessionCount: indexState.summary.length,
    projectCount: indexState.groupedProjects.length,
    archivedCount: getArchiveSummaries().length,
    liveSessionCount: liveSessions.size,
    startedAt: process.uptime()
  };
}

async function pruneIdleLiveSessions() {
  const now = Date.now();
  for (const [liveSessionId, session] of liveSessions.entries()) {
    const age = now - new Date(session.lastActivityAt || session.createdAt).getTime();
    if (session.status !== "running" && age > LIVE_IDLE_TIMEOUT_MS) {
      for (const client of session.clients) {
        client.end();
      }
      liveSessions.delete(liveSessionId);
    }
  }
}

function createLiveSession(mode, options) {
  const cwd = options.cwd || ROOT_DIR;
  const liveSessionId = crypto.randomUUID();
  const prompt = String(options.prompt || "");
  const attachedSessionId = options.sessionId || null;
  const commandParts = [
    "codex",
    "--no-alt-screen",
    "-a",
    "never",
    "-s",
    "workspace-write",
    "-C",
    shellEscape(cwd)
  ];

  if (mode === "resume") {
    commandParts.push("resume", shellEscape(attachedSessionId));
  } else if (mode === "fork") {
    commandParts.push("fork", shellEscape(attachedSessionId));
  } else {
    if (prompt) {
      commandParts.push(shellEscape(prompt));
    }
  }

  const command = commandParts.join(" ");
  const child = spawn("script", ["-q", "-f", "/dev/null", "-c", command], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"]
  });

  const liveSession = {
    liveSessionId,
    label:
      mode === "new"
        ? slugFromPrompt(prompt)
        : `${mode}-${attachedSessionId || "session"}`,
    cwd,
    createdAt: new Date().toISOString(),
    lastActivityAt: new Date().toISOString(),
    command,
    status: "running",
    attachedSessionId,
    mode,
    output: "",
    child,
    clients: new Set()
  };

  liveSessions.set(liveSessionId, liveSession);

  child.stdout.on("data", (chunk) => {
    recordLiveOutput(liveSession, stripAnsi(chunk.toString("utf8")));
  });
  child.stderr.on("data", (chunk) => {
    recordLiveOutput(liveSession, stripAnsi(chunk.toString("utf8")));
  });
  child.on("exit", async (code, signal) => {
    liveSession.status = "exited";
    liveSession.lastActivityAt = new Date().toISOString();
    makeLiveEvent(liveSession, {
      type: "status",
      liveSessionId,
      status: liveSession.status,
      code,
      signal
    });
    await refreshIndex(true);
  });
  child.on("error", (error) => {
    recordLiveOutput(liveSession, `\n[tracker] ${error.message}\n`);
    liveSession.status = "error";
  });

  return liveSession;
}

function closeLiveStreams() {
  for (const session of liveSessions.values()) {
    for (const client of session.clients) {
      client.end();
    }
    session.clients.clear();
  }
}

function scheduleStop() {
  setTimeout(() => {
    closeLiveStreams();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000);
  }, 100);
}

function scheduleRestart() {
  setTimeout(() => {
    closeLiveStreams();
    server.close(() => {
      const child = spawn(process.execPath, [path.join(ROOT_DIR, "server.js")], {
        cwd: ROOT_DIR,
        detached: true,
        stdio: "ignore"
      });
      child.unref();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 4000);
  }, 100);
}

async function serveStatic(requestPath, response) {
  const cleanedPath = requestPath === "/" ? "/index.html" : requestPath;
  const filePath = path.join(PUBLIC_DIR, path.normalize(cleanedPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    notFound(response);
    return;
  }
  try {
    const content = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8"
      }[ext] || "application/octet-stream";
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    });
    response.end(content);
  } catch {
    notFound(response);
  }
}

async function handleApi(request, response, url) {
  if (request.method === "GET" && url.pathname === "/api/health") {
    json(response, 200, {
      ok: true,
      host: HOST,
      port: PORT,
      sessionsRoot: SESSIONS_ROOT,
      generatedAt: indexState.generatedAt
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/app/status") {
    json(response, 200, buildAppStatus());
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/config") {
    json(response, 200, {
      host: HOST,
      port: PORT,
      rootDir: ROOT_DIR,
      sessionsRoot: SESSIONS_ROOT,
      historyPath: HISTORY_PATH,
      archiveDir: ARCHIVE_DIR,
      appLogPath: APP_LOG_PATH,
      appName: "AI-Joe Desktop",
      utilityPanels: ["automations", "plugins"]
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/app/restart") {
    json(response, 200, { ok: true, restarting: true });
    scheduleRestart();
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/app/stop") {
    json(response, 200, { ok: true, stopping: true });
    scheduleStop();
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/index/rebuild") {
    const nextState = await refreshIndex(true);
    json(response, 200, {
      ok: true,
      generatedAt: nextState.generatedAt,
      sessionCount: nextState.summary.length
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/sessions") {
    const query = sanitizeInline(url.searchParams.get("query") || "", 120).toLowerCase();
    const cwdFilter = url.searchParams.get("cwd") || "";
    const sessions = indexState.summary.filter((session) => {
      if (cwdFilter && session.cwd !== cwdFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        session.title,
        session.cwd,
        session.firstPrompt,
        session.lastPrompt,
        session.fileMentions.join(" ")
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
    json(response, 200, {
      generatedAt: indexState.generatedAt,
      count: sessions.length,
      projects: indexState.groupedProjects,
      sessions
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/archives") {
    json(response, 200, {
      archives: getArchiveSummaries()
    });
    return;
  }

  if (request.method === "GET" && url.pathname.startsWith("/api/sessions/")) {
    const sessionId = decodeURIComponent(url.pathname.split("/").pop());
    const detail = getSessionDetail(sessionId);
    if (!detail) {
      notFound(response);
      return;
    }
    const workingFiles = await summarizeProjectFiles(detail.cwd);
    json(response, 200, {
      ...buildDetailResponse(detail),
      workingFiles
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/open-path") {
    const body = await readJsonBody(request);
    const targetPath = String(body.path || "");
    if (!isSafeExistingPath(targetPath) || !(await pathExists(targetPath))) {
      json(response, 400, { error: "Invalid path" });
      return;
    }
    openDesktopPath(targetPath);
    json(response, 200, { ok: true });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/pick-folder") {
    const body = await readJsonBody(request);
    try {
      const selectedPath = await pickFolder(String(body.initialPath || ""));
      if (!selectedPath) {
        json(response, 200, { ok: false, cancelled: true });
        return;
      }
      json(response, 200, { ok: true, path: selectedPath });
    } catch (error) {
      json(response, 200, { ok: false, cancelled: true, error: error.message || "Folder selection cancelled" });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/file/read") {
    const targetPath = String(url.searchParams.get("path") || "");
    if (!isSafeExistingPath(targetPath) || !(await pathExists(targetPath))) {
      json(response, 400, { error: "Invalid path" });
      return;
    }
    const stats = await fsp.stat(targetPath);
    if (!stats.isFile()) {
      json(response, 400, { error: "Path is not a file" });
      return;
    }
    const content = await fsp.readFile(targetPath, "utf8");
    sendText(response, 200, content);
    return;
  }

  if (
    request.method === "POST" &&
    url.pathname.startsWith("/api/sessions/") &&
    url.pathname.endsWith("/archive")
  ) {
    const parts = url.pathname.split("/");
    const sessionId = decodeURIComponent(parts[3] || "");
    const detail = getSessionDetail(sessionId);
    if (!detail) {
      notFound(response);
      return;
    }
    const archive = await buildArchive(detail);
    detail.archive = archive;
    const summary = getSessionSummary(sessionId);
    if (summary) {
      summary.hasArchive = true;
      summary.archiveGeneratedAt = archive.generatedAt;
    }
    json(response, 200, { ok: true, archive });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/live") {
    await pruneIdleLiveSessions();
    json(response, 200, {
      sessions: Array.from(liveSessions.values()).map(makeLiveSnapshot)
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/live/new") {
    const body = await readJsonBody(request);
    const mode = body.mode || "new";
    if (!["new", "resume", "fork"].includes(mode)) {
      json(response, 400, { error: "Invalid mode" });
      return;
    }
    if ((mode === "resume" || mode === "fork") && !body.sessionId) {
      json(response, 400, { error: "sessionId is required" });
      return;
    }
    const liveSession = createLiveSession(mode, {
      cwd: body.cwd || ROOT_DIR,
      prompt: body.prompt || "",
      sessionId: body.sessionId || null
    });
    json(response, 200, {
      ok: true,
      liveSession: makeLiveSnapshot(liveSession)
    });
    return;
  }

  if (
    request.method === "POST" &&
    url.pathname.startsWith("/api/live/") &&
    url.pathname.endsWith("/input")
  ) {
    const parts = url.pathname.split("/");
    const liveSessionId = parts[3];
    const session = liveSessions.get(liveSessionId);
    if (!session) {
      notFound(response);
      return;
    }
    const body = await readJsonBody(request);
    const input = String(body.input || "");
    session.child.stdin.write(input);
    json(response, 200, { ok: true });
    return;
  }

  if (
    request.method === "POST" &&
    url.pathname.startsWith("/api/live/") &&
    url.pathname.endsWith("/stop")
  ) {
    const parts = url.pathname.split("/");
    const liveSessionId = parts[3];
    const session = liveSessions.get(liveSessionId);
    if (!session) {
      notFound(response);
      return;
    }
    session.child.stdin.write("\u0003");
    json(response, 200, { ok: true });
    return;
  }

  if (
    request.method === "GET" &&
    url.pathname.startsWith("/api/live/") &&
    url.pathname.endsWith("/stream")
  ) {
    const parts = url.pathname.split("/");
    const liveSessionId = parts[3];
    const session = liveSessions.get(liveSessionId);
    if (!session) {
      notFound(response);
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive"
    });
    response.write(`data: ${JSON.stringify({ type: "snapshot", output: session.output, session: makeLiveSnapshot(session) })}\n\n`);
    session.clients.add(response);
    request.on("close", () => {
      session.clients.delete(response);
    });
    return;
  }

  notFound(response);
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || `${HOST}:${PORT}`}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }
    await serveStatic(url.pathname, response);
  } catch (error) {
    json(response, 500, { error: error.message || "Internal server error" });
  }
});

async function start() {
  await ensureAppDirs();
  await refreshIndex(true);
  server.listen(PORT, HOST, () => {
    console.log(`Raspi Codex Tracker listening on http://${HOST}:${PORT}`);
  });
}

start().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
