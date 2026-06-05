const state = {
  sessions: [],
  detail: null,
  liveSessions: [],
  activeLiveSessionId: "",
  liveStream: null,
  terminalOutput: "",
  appStatus: null,
  utilityView: ""
};

const elements = {
  body: document.body,
  fileMenuButton: document.getElementById("file-menu-button"),
  fileMenu: document.getElementById("file-menu"),
  menuNewChat: document.getElementById("menu-new-chat"),
  menuResumeChat: document.getElementById("menu-resume-chat"),
  menuForkChat: document.getElementById("menu-fork-chat"),
  menuRefresh: document.getElementById("menu-refresh"),
  menuSaveCapsule: document.getElementById("menu-save-capsule"),
  menuRestart: document.getElementById("menu-restart"),
  menuStop: document.getElementById("menu-stop"),
  toggleLeftButton: document.getElementById("toggle-left-button"),
  toggleRightButton: document.getElementById("toggle-right-button"),
  refreshButton: document.getElementById("refresh-button"),
  restartAppButton: document.getElementById("restart-app-button"),
  stopAppButton: document.getElementById("stop-app-button"),
  archiveButton: document.getElementById("archive-button"),
  startNewButton: document.getElementById("start-new-button"),
  launchChatButton: document.getElementById("launch-chat-button"),
  resumeSelectedButton: document.getElementById("resume-selected-button"),
  forkSelectedButton: document.getElementById("fork-selected-button"),
  automationsButton: document.getElementById("automations-button"),
  pluginsButton: document.getElementById("plugins-button"),
  utilityPanel: document.getElementById("utility-panel"),
  searchInput: document.getElementById("search-input"),
  projectThreadList: document.getElementById("project-thread-list"),
  sessionCountBadge: document.getElementById("session-count-badge"),
  archiveCountLeft: document.getElementById("archive-count-left"),
  archiveListLeft: document.getElementById("archive-list-left"),
  detailTitle: document.getElementById("detail-title"),
  selectedSessionBadge: document.getElementById("selected-session-badge"),
  terminalOutput: document.getElementById("terminal-output"),
  conversationList: document.getElementById("conversation-list"),
  cwdInput: document.getElementById("cwd-input"),
  cwdSuggestions: document.getElementById("cwd-suggestions"),
  browseFolderButton: document.getElementById("browse-folder-button"),
  promptInput: document.getElementById("prompt-input"),
  applyProjectButton: document.getElementById("apply-project-button"),
  liveSessionSelect: document.getElementById("live-session-select"),
  stopLiveButton: document.getElementById("stop-live-button"),
  terminalInput: document.getElementById("terminal-input"),
  sendInputButton: document.getElementById("send-input-button"),
  sendEnterButton: document.getElementById("send-enter-button"),
  openFolderButton: document.getElementById("open-folder-button"),
  workspacePath: document.getElementById("workspace-path"),
  workingFileList: document.getElementById("working-file-list"),
  detailMeta: document.getElementById("detail-meta"),
  indexTimestamp: document.getElementById("index-timestamp"),
  liveCountBadge: document.getElementById("live-count-badge"),
  archiveCountBadge: document.getElementById("archive-count-badge"),
  appStatusBadge: document.getElementById("app-status-badge"),
  archiveState: document.getElementById("archive-state"),
  archiveSummary: document.getElementById("archive-summary"),
  archiveFiles: document.getElementById("archive-files"),
  fileMentions: document.getElementById("file-mentions")
};

async function request(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Request failed: ${response.status}`);
  }
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    return response.json();
  }
  return response.text();
}

function formatDate(value) {
  if (!value) {
    return "unknown";
  }
  return new Date(value).toLocaleString();
}

function summarizePath(pathValue) {
  if (!pathValue) {
    return "unknown";
  }
  return pathValue.split("/").filter(Boolean).slice(-2).join("/");
}

function threadTitle(session) {
  const rawTitle = session.title || session.firstPrompt || session.lastPrompt || "Untitled chat";
  const generic = new Set(["exit", "continue", "commence", "sure", "ls", "now?"]);
  const title =
    generic.has(String(rawTitle).trim().toLowerCase()) && session.firstPrompt
      ? session.firstPrompt
      : rawTitle;
  return title.length > 68 ? `${title.slice(0, 67).trimEnd()}…` : title;
}

function threadSubtitle(session) {
  const subtitle = session.lastPrompt || session.firstPrompt || summarizePath(session.cwd);
  return subtitle.length > 84 ? `${subtitle.slice(0, 83).trimEnd()}…` : subtitle;
}

function toggleSidebar(side) {
  const key = side === "left" ? "leftCollapsed" : "rightCollapsed";
  elements.body.dataset[key] = elements.body.dataset[key] === "true" ? "false" : "true";
}

function toggleFileMenu() {
  elements.fileMenu.classList.toggle("hidden");
}

function closeFileMenu() {
  elements.fileMenu.classList.add("hidden");
}

function groupSessionsByProject() {
  const grouped = new Map();
  for (const session of state.sessions) {
    const key = session.cwd || "unknown";
    if (!grouped.has(key)) {
      grouped.set(key, {
        cwd: key,
        projectName: summarizePath(key) || "Unknown Project",
        sessions: []
      });
    }
    grouped.get(key).sessions.push(session);
  }
  return Array.from(grouped.values()).sort((a, b) => {
    const aTime = new Date(a.sessions[0]?.updatedAt || 0).getTime();
    const bTime = new Date(b.sessions[0]?.updatedAt || 0).getTime();
    return bTime - aTime;
  });
}

function renderUtilityPanel() {
  if (!state.utilityView) {
    elements.utilityPanel.classList.add("hidden");
    elements.utilityPanel.innerHTML = "";
    return;
  }

  elements.utilityPanel.classList.remove("hidden");
  if (state.utilityView === "automations") {
    elements.utilityPanel.innerHTML = `
      <div class="utility-card">
        <strong>Automations</strong>
        <p class="muted">Useful one-click actions for AI-Joe Desktop.</p>
      </div>
      <button id="automation-refresh" class="shortcut-card">Refresh Index</button>
      <button id="automation-save" class="shortcut-card">Save Capsule</button>
      <button id="automation-restart" class="shortcut-card">Restart App</button>
    `;
    document.getElementById("automation-refresh").addEventListener("click", () => refreshIndex().catch(showError));
    document.getElementById("automation-save").addEventListener("click", () => saveArchive().catch(showError));
    document.getElementById("automation-restart").addEventListener("click", () => restartApp().catch(showError));
    return;
  }

  elements.utilityPanel.innerHTML = `
    <div class="utility-card">
      <strong>Plugins</strong>
      <p class="muted">Backend: Codex CLI session manager</p>
      <p class="muted">Desktop: file and folder open hooks enabled</p>
      <p class="muted">Capsules: session summaries and working-file previews enabled</p>
    </div>
  `;
}

function renderProjectThreads() {
  const groups = groupSessionsByProject();
  elements.projectThreadList.innerHTML = "";
  elements.sessionCountBadge.textContent = `${state.sessions.length}`;

  for (const group of groups) {
    const section = document.createElement("section");
    section.className = "project-group";

    const header = document.createElement("div");
    header.className = "project-header";
    header.innerHTML = `
      <h3>${group.projectName}</h3>
      <p class="muted">${group.sessions.length} conversations · newest first</p>
    `;
    section.appendChild(header);

    const list = document.createElement("div");
    list.className = "thread-list";
    for (const session of group.sessions) {
      const button = document.createElement("button");
      button.className = `thread-item ${state.detail?.sessionId === session.sessionId ? "active" : ""}`;
      button.title = `Open conversation: ${threadTitle(session)}`;
      button.innerHTML = `
        <h4>${threadTitle(session)}</h4>
        <p class="muted">${threadSubtitle(session)}</p>
        <p class="muted">${formatDate(session.updatedAt)}</p>
      `;
      button.addEventListener("click", async () => {
        await loadDetail(session.sessionId);
        renderProjectThreads();
      });
      list.appendChild(button);
    }
    section.appendChild(list);
    elements.projectThreadList.appendChild(section);
  }
}

function renderArchiveListLeft() {
  elements.archiveListLeft.innerHTML = "";
  elements.archiveCountLeft.textContent = `${state.archives.length}`;
  elements.archiveCountBadge.textContent = `${state.archives.length}`;

  if (!state.archives.length) {
    const empty = document.createElement("div");
    empty.className = "file-card";
    empty.innerHTML = "<h4>No saved capsules yet</h4><p class='muted'>Use Save Capsule on a selected conversation.</p>";
    elements.archiveListLeft.appendChild(empty);
    return;
  }

  for (const archive of state.archives) {
    const button = document.createElement("button");
    button.className = "thread-item";
    button.innerHTML = `
      <h4>${archive.title}</h4>
      <p class="muted">${archive.projectName}</p>
      <p class="muted">${formatDate(archive.archiveGeneratedAt)}</p>
    `;
    button.addEventListener("click", async () => {
      await loadDetail(archive.sessionId);
      renderProjectThreads();
    });
    elements.archiveListLeft.appendChild(button);
  }
}

function renderCwdSuggestions() {
  const values = new Set();
  elements.cwdSuggestions.innerHTML = "";
  for (const session of state.sessions) {
    if (session.cwd && !values.has(session.cwd)) {
      values.add(session.cwd);
      const option = document.createElement("option");
      option.value = session.cwd;
      elements.cwdSuggestions.appendChild(option);
    }
  }
}

function renderConversation(detail) {
  elements.conversationList.innerHTML = "";
  const messages = detail?.messages || [];
  if (!messages.length) {
    const empty = document.createElement("article");
    empty.className = "conversation-card";
    empty.innerHTML = "<h3>No saved thread messages yet</h3><p class='muted'>Live CLI output appears above. Historical messages appear here when available.</p>";
    elements.conversationList.appendChild(empty);
    return;
  }

  for (const message of messages) {
    const card = document.createElement("article");
    card.className = `conversation-card ${message.role || "assistant"}`;
    card.innerHTML = `
      <div class="conversation-meta">
        <strong>${message.role === "user" ? "You" : "AI-Joe"}</strong>
        <span>${formatDate(message.timestamp)}</span>
      </div>
      <p>${message.text}</p>
    `;
    elements.conversationList.appendChild(card);
  }
}

function renderMeta(detail) {
  const rows = [
    ["Session", detail.sessionId],
    ["Project", summarizePath(detail.cwd)],
    ["Created", formatDate(detail.createdAt)],
    ["Updated", formatDate(detail.updatedAt)],
    ["Prompts", String(detail.promptCount)],
    ["Messages", String(detail.messageCount)]
  ];
  elements.detailMeta.innerHTML = rows
    .map(
      ([label, value]) => `
        <div class="meta-card">
          <span>${label}</span>
          <strong>${value}</strong>
        </div>
      `
    )
    .join("");
}

function renderWorkingFiles(detail) {
  elements.workspacePath.textContent = detail?.cwd || "No folder selected";
  elements.workingFileList.innerHTML = "";
  const files = detail?.workingFiles || [];

  if (!detail?.cwd) {
    return;
  }

  if (!files.length) {
    const empty = document.createElement("div");
    empty.className = "file-card";
    empty.innerHTML = "<h4>No working files found</h4><p class='muted'>AI-Joe has not detected active source files in this folder yet.</p>";
    elements.workingFileList.appendChild(empty);
    return;
  }

  for (const file of files) {
    const fullPath = `${detail.cwd}/${file.path}`.replace(/\/+/g, "/");
    const card = document.createElement("div");
    card.className = "file-card";
    card.innerHTML = `
      <h4>${file.path}</h4>
      <p class="muted">${formatDate(file.mtime)} · ${file.sha}</p>
      <div class="file-card-actions">
        <a class="file-link" href="/api/file/read?path=${encodeURIComponent(fullPath)}" target="_blank" title="View file contents in the browser">View</a>
        <button class="inline-button open-file-button" data-path="${fullPath}" title="Open this file on the desktop">Open</button>
      </div>
    `;
    elements.workingFileList.appendChild(card);
  }

  for (const button of elements.workingFileList.querySelectorAll(".open-file-button")) {
    button.addEventListener("click", () => openPath(button.dataset.path).catch(showError));
  }
}

function renderArchiveInspector(detail) {
  elements.archiveFiles.innerHTML = "";
  elements.fileMentions.innerHTML = "";

  for (const mention of detail?.fileMentions || []) {
    const chip = document.createElement("div");
    chip.className = "chip";
    chip.textContent = mention;
    elements.fileMentions.appendChild(chip);
  }

  if (!detail?.archive) {
    elements.archiveState.textContent = "Not saved";
    elements.archiveState.className = "pill muted-pill";
    elements.archiveSummary.textContent =
      "Save Capsule stores compact context and recent file fingerprints instead of massive transcript dumps.";
    return;
  }

  const archive = detail.archive;
  elements.archiveState.textContent = `Saved ${formatDate(archive.generatedAt)}`;
  elements.archiveState.className = "pill";
  elements.archiveSummary.textContent =
    `Capsule contains ${archive.prompts.length} prompt digests, ${archive.transcriptDigest.length} transcript entries, and ${archive.projectFiles.length} project file hashes.`;

  for (const file of archive.projectFiles || []) {
    const chip = document.createElement("div");
    chip.className = "chip";
    chip.textContent = `${file.path} · ${file.sha}`;
    elements.archiveFiles.appendChild(chip);
  }
}

function renderDetail() {
  const detail = state.detail;
  if (!detail) {
    elements.detailTitle.textContent = "Select a conversation or start a new chat";
    elements.selectedSessionBadge.textContent = "None";
    elements.detailMeta.innerHTML = "";
    elements.workspacePath.textContent = "No folder selected";
    elements.workingFileList.innerHTML = "";
    renderConversation(null);
    renderArchiveInspector(null);
    return;
  }

  elements.detailTitle.textContent = threadTitle(detail);
  elements.selectedSessionBadge.textContent = detail.sessionId.slice(0, 8);
  renderMeta(detail);
  renderWorkingFiles(detail);
  renderConversation(detail);
  renderArchiveInspector(detail);
}

function renderLiveSessions() {
  elements.liveSessionSelect.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = state.liveSessions.length ? "Select live session" : "No live sessions";
  elements.liveSessionSelect.appendChild(placeholder);

  for (const session of state.liveSessions) {
    const option = document.createElement("option");
    option.value = session.liveSessionId;
    option.textContent = `${session.label} · ${session.status}`;
    option.selected = state.activeLiveSessionId === session.liveSessionId;
    elements.liveSessionSelect.appendChild(option);
  }

  elements.liveCountBadge.textContent = `${state.liveSessions.length}`;
}

function bindLiveStream(liveSessionId) {
  if (state.liveStream) {
    state.liveStream.close();
    state.liveStream = null;
  }
  state.activeLiveSessionId = liveSessionId;
  renderLiveSessions();

  if (!liveSessionId) {
    state.terminalOutput = "";
    elements.terminalOutput.textContent = "";
    return;
  }

  state.liveStream = new EventSource(`/api/live/${liveSessionId}/stream`);
  state.liveStream.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (payload.type === "snapshot") {
      state.terminalOutput = payload.output || "";
    } else if (payload.type === "output") {
      state.terminalOutput += payload.chunk;
    }
    elements.terminalOutput.textContent = state.terminalOutput;
    elements.terminalOutput.scrollTop = elements.terminalOutput.scrollHeight;
  };
}

async function loadSessions() {
  const query = encodeURIComponent(elements.searchInput.value.trim());
  const payload = await request(`/api/sessions?query=${query}`);
  state.sessions = payload.sessions.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  elements.indexTimestamp.textContent = payload.generatedAt ? formatDate(payload.generatedAt) : "No index";
  renderCwdSuggestions();
  if (!state.sessions.find((session) => session.sessionId === state.detail?.sessionId)) {
    const nextSessionId = state.sessions[0]?.sessionId || null;
    if (nextSessionId) {
      await loadDetail(nextSessionId);
    } else {
      state.detail = null;
      renderDetail();
    }
  }
  renderProjectThreads();
}

async function loadArchives() {
  const payload = await request("/api/archives");
  state.archives = payload.archives;
  renderArchiveListLeft();
}

async function loadDetail(sessionId) {
  state.detail = await request(`/api/sessions/${encodeURIComponent(sessionId)}`);
  elements.cwdInput.value = state.detail.cwd || "";
  renderDetail();
}

async function loadLiveSessions() {
  const payload = await request("/api/live");
  state.liveSessions = payload.sessions;
  if (!state.liveSessions.find((session) => session.liveSessionId === state.activeLiveSessionId)) {
    state.activeLiveSessionId = state.liveSessions[0]?.liveSessionId || "";
    bindLiveStream(state.activeLiveSessionId);
  } else {
    renderLiveSessions();
  }
}

async function loadAppStatus() {
  state.appStatus = await request("/api/app/status");
  elements.appStatusBadge.textContent = `Online · ${state.appStatus.port}`;
}

async function startLiveSession(mode) {
  const body = {
    mode,
    cwd: elements.cwdInput.value.trim()
  };
  if (mode === "new") {
    if (!body.cwd) {
      const picked = await pickWorkingFolder();
      if (!picked) {
        throw new Error("Choose a working folder first");
      }
      body.cwd = picked;
      elements.cwdInput.value = picked;
    }
    if (!elements.promptInput.value.trim()) {
      throw new Error("Enter a prompt before launching a new chat");
    }
    body.prompt = elements.promptInput.value.trim();
  } else {
    if (!state.detail?.sessionId) {
      throw new Error("Select a conversation first");
    }
    body.sessionId = state.detail.sessionId;
  }
  const payload = await request("/api/live/new", {
    method: "POST",
    body: JSON.stringify(body)
  });
  elements.promptInput.value = "";
  await loadLiveSessions();
  bindLiveStream(payload.liveSession.liveSessionId);
}

async function saveArchive() {
  if (!state.detail?.sessionId) {
    throw new Error("Select a conversation first");
  }
  await request(`/api/sessions/${encodeURIComponent(state.detail.sessionId)}/archive`, {
    method: "POST",
    body: JSON.stringify({})
  });
  await loadDetail(state.detail.sessionId);
  await loadArchives();
}

async function sendTerminalInput(input) {
  if (!state.activeLiveSessionId) {
    throw new Error("Start or select a live session first");
  }
  await request(`/api/live/${encodeURIComponent(state.activeLiveSessionId)}/input`, {
    method: "POST",
    body: JSON.stringify({ input })
  });
}

async function openPath(pathValue) {
  await request("/api/open-path", {
    method: "POST",
    body: JSON.stringify({ path: pathValue })
  });
}

async function pickWorkingFolder() {
  const payload = await request("/api/pick-folder", {
    method: "POST",
    body: JSON.stringify({ initialPath: elements.cwdInput.value.trim() || state.detail?.cwd || "" })
  });
  if (!payload.ok) {
    return "";
  }
  return payload.path || "";
}

async function refreshIndex() {
  await request("/api/index/rebuild", { method: "POST", body: JSON.stringify({}) });
  await loadSessions();
  await loadArchives();
  await loadAppStatus();
}

async function restartApp() {
  await request("/api/app/restart", {
    method: "POST",
    body: JSON.stringify({})
  });
  elements.appStatusBadge.textContent = "Restarting";
  window.setTimeout(() => window.location.reload(), 1800);
}

async function stopApp() {
  await request("/api/app/stop", {
    method: "POST",
    body: JSON.stringify({})
  });
  elements.appStatusBadge.textContent = "Stopped";
  elements.detailTitle.textContent = "AI-Joe Desktop stopped. Relaunch it from the desktop shortcut.";
}

function showError(error) {
  window.alert(error.message || String(error));
}

elements.fileMenuButton.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleFileMenu();
});
document.addEventListener("click", () => closeFileMenu());
elements.toggleLeftButton.addEventListener("click", () => toggleSidebar("left"));
elements.toggleRightButton.addEventListener("click", () => toggleSidebar("right"));
elements.refreshButton.addEventListener("click", () => refreshIndex().catch(showError));
elements.restartAppButton.addEventListener("click", () => restartApp().catch(showError));
elements.stopAppButton.addEventListener("click", () => stopApp().catch(showError));
elements.archiveButton.addEventListener("click", () => saveArchive().catch(showError));
elements.startNewButton.addEventListener("click", async () => {
  try {
    const picked = await pickWorkingFolder();
    if (picked) {
      elements.cwdInput.value = picked;
      elements.promptInput.focus();
    }
  } catch (error) {
    showError(error);
  }
});
elements.launchChatButton.addEventListener("click", () => startLiveSession("new").catch(showError));
elements.resumeSelectedButton.addEventListener("click", () => startLiveSession("resume").catch(showError));
elements.forkSelectedButton.addEventListener("click", () => startLiveSession("fork").catch(showError));
elements.searchInput.addEventListener("input", () => loadSessions().catch(showError));
elements.automationsButton.addEventListener("click", () => {
  state.utilityView = state.utilityView === "automations" ? "" : "automations";
  renderUtilityPanel();
});
elements.pluginsButton.addEventListener("click", () => {
  state.utilityView = state.utilityView === "plugins" ? "" : "plugins";
  renderUtilityPanel();
});
elements.liveSessionSelect.addEventListener("change", (event) => bindLiveStream(event.target.value));
elements.stopLiveButton.addEventListener("click", async () => {
  if (!state.activeLiveSessionId) {
    return;
  }
  await request(`/api/live/${encodeURIComponent(state.activeLiveSessionId)}/stop`, {
    method: "POST",
    body: JSON.stringify({})
  });
});
elements.sendInputButton.addEventListener("click", async () => {
  try {
    await sendTerminalInput(elements.terminalInput.value);
    elements.terminalInput.value = "";
  } catch (error) {
    showError(error);
  }
});
elements.sendEnterButton.addEventListener("click", () => sendTerminalInput("\n").catch(showError));
elements.browseFolderButton.addEventListener("click", async () => {
  try {
    const picked = await pickWorkingFolder();
    if (picked) {
      elements.cwdInput.value = picked;
    }
  } catch (error) {
    showError(error);
  }
});
elements.applyProjectButton.addEventListener("click", () => {
  if (state.detail?.cwd) {
    elements.cwdInput.value = state.detail.cwd;
  }
});
elements.openFolderButton.addEventListener("click", () => {
  if (state.detail?.cwd) {
    openPath(state.detail.cwd).catch(showError);
  }
});

elements.menuNewChat.addEventListener("click", async () => {
  try {
    const picked = await pickWorkingFolder();
    if (picked) {
      elements.cwdInput.value = picked;
      elements.promptInput.focus();
    }
  } catch (error) {
    showError(error);
  }
});
elements.menuResumeChat.addEventListener("click", () => startLiveSession("resume").catch(showError));
elements.menuForkChat.addEventListener("click", () => startLiveSession("fork").catch(showError));
elements.menuRefresh.addEventListener("click", () => refreshIndex().catch(showError));
elements.menuSaveCapsule.addEventListener("click", () => saveArchive().catch(showError));
elements.menuRestart.addEventListener("click", () => restartApp().catch(showError));
elements.menuStop.addEventListener("click", () => stopApp().catch(showError));

async function bootstrap() {
  const config = await request("/api/config");
  elements.cwdInput.value = config.rootDir || "";
  await loadSessions();
  await loadArchives();
  await loadLiveSessions();
  await loadAppStatus();
  renderUtilityPanel();
  window.setInterval(() => {
    loadLiveSessions().catch(() => {});
    loadAppStatus().catch(() => {});
  }, 8000);
}

bootstrap().catch(showError);
