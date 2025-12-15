// ---- helpers ----
const $ = (id) => document.getElementById(id);

const logBox = $("logBox");
const popupConsole = $("popupConsole");
const popupOverlay = $("popupOverlay");
const popupQueue = [];
let popupActive = false;
function log(...args) {
  const line = args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
  logBox.textContent = (logBox.textContent + line + "\n").slice(-12000);
  logBox.scrollTop = logBox.scrollHeight;
}

async function postJSON(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---- state ----
let sessionId = null;
let currentDomain = null;
let currentSlot = null;
let socket = null;
let socketInitialized = false;

function setSessionUI(id, domains) {
  sessionId = id;
  window.currentSessionId = id || null;
  $("sessionId").textContent = id || "—";
  $("activeDomains").textContent = domains ? JSON.stringify(domains) : "—";
  $("sessionStatus").textContent = id ? `session: ${id.slice(0, 8)}…` : "session: none";

  $("btnJoin").disabled = !id;
  $("btnNextQ").disabled = !id;
  $("btnAnswer").disabled = !id;
}

function setQuestionUI(domain, slot, q) {
  currentDomain = domain;
  currentSlot = slot;
  $("qMeta").textContent = `domain: ${domain || "—"} | slot: ${slot || "—"}`;
  $("questionText").textContent = q || "—";
}

function setHint(msg) {
  $("hintBox").textContent = msg || "";
}

// ---- Socket.IO ----
function initSocket() {
  if (socketInitialized) return;
  socket = io({ transports: ["websocket"] });
  socketInitialized = true;

  socket.on("connect", () => {
    $("wsStatus").textContent = "WS: connected";
    log("WS connected", socket.id);
    logPopupEvent({ event: "connect", socket_id: socket.id });
  });

  socket.on("disconnect", () => {
    $("wsStatus").textContent = "WS: disconnected";
    log("WS disconnected");
    logPopupEvent({ event: "disconnect" });
  });

  socket.on("connect_error", (err) => {
    log("WS error", err.message || String(err));
    logPopupEvent({ event: "connect_error", error: err.message || String(err) });
  });

  socket.on("server_hello", (data) => {
    log("server_hello", data);
  });

  socket.on("joined", (data) => {
    log("joined room", data);
  });

  socket.on("popup", (payload) => {
    log("popup event", payload);
    logPopupEvent({ event: "popup", payload });
    enqueuePopup(payload);
  });

  socket.onAny((event, payload) => {
    if (event === "popup") return;
    logPopupEvent({ event, payload });
  });
}

function joinSessionRoom(targetId) {
  const id = targetId || sessionId;
  if (!id) return;
  if (!socketInitialized) initSocket();
  const payload = { session_id: id };
  const emitJoin = () => {
    socket.emit("join_session", payload);
    logPopupEvent({ event: "join_session", session_id: id });
  };

  if (socket.connected) {
    emitJoin();
  } else {
    socket.once("connect", emitJoin);
  }
}

// ---- Popup rendering ----
function logPopupEvent(obj) {
  if (!popupConsole) return;
  const row = document.createElement("div");
  row.className = "row";
  row.textContent = `[${new Date().toLocaleTimeString()}] ${JSON.stringify(obj)}`;
  popupConsole.prepend(row);
  if (popupConsole.children.length > 200) {
    popupConsole.removeChild(popupConsole.lastChild);
  }
}

function enqueuePopup(payload) {
  popupQueue.push(payload);
  processPopupQueue();
}

function processPopupQueue() {
  if (popupActive || popupQueue.length === 0) return;
  popupActive = true;
  const payload = popupQueue.shift();
  showPopupCard(payload, () => {
    popupActive = false;
    processPopupQueue();
  });
}

function showPopupCard(payload, done) {
  if (!popupOverlay) {
    done?.();
    return;
  }
  popupOverlay.innerHTML = "";
  const type = payload?.type || "popup";
  const msg = payload?.message || "";
  const displayMs = 3000;

  const el = document.createElement("div");
  el.className = `popup ${escapeHTML(type)}`;
  el.innerHTML = `
    <div class="type">${escapeHTML(type)}</div>
    <div class="msg">${escapeHTML(msg)}</div>
  `;
  popupOverlay.prepend(el);

  setTimeout(() => {
    el.remove();
    done?.();
  }, displayMs);
}

function escapeHTML(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

// ---- UI actions ----
$("btnStart").addEventListener("click", async () => {
  try {
    setHint("");
    const text = $("initialText").value.trim();
    if (!text) return setHint("Please type some text first.");

    const data = await postJSON("/session/start", { text });
    log("start_session", data);

    setSessionUI(data.session_id, data.active_domains);
    joinSessionRoom(data.session_id);

  } catch (e) {
    setHint(e.message);
    log("ERROR", e.message);
  }
});

$("btnJoin").addEventListener("click", () => {
  if (!sessionId) return;
  joinSessionRoom();
});

$("btnNextQ").addEventListener("click", async () => {
  try {
    setHint("");
    if (!sessionId) return;

    const data = await postJSON(`/session/${sessionId}/next-question`, {});
    log("next_question", data);

    if (data.done) {
      setQuestionUI(null, null, "Done. Click “Start Simulation”.");
      $("btnStartSim").disabled = false;
      $("btnAnswer").disabled = true;
      return;
    }

    setQuestionUI(data.domain, data.slot, data.question);
    $("btnAnswer").disabled = false;
  } catch (e) {
    setHint(e.message);
    log("ERROR", e.message);
  }
});

$("btnAnswer").addEventListener("click", async () => {
  try {
    setHint("");
    if (!sessionId) return;

    const answer = $("answerInput").value.trim();
    if (!answer) return setHint("Please type an answer.");

    const data = await postJSON(`/session/${sessionId}/answer`, {
      answer,
      domain: currentDomain,
      slot: currentSlot,
    });

    log("answer", data);

    if (data.need_clarification) {
      setQuestionUI(data.domain, data.slot, data.question);
      setHint("Clarifier requested: answer in 2–4 words.");
      $("answerInput").value = "";
      return;
    }

    $("answerInput").value = "";
    setHint("Saved. Click Next Question.");
  } catch (e) {
    setHint(e.message);
    log("ERROR", e.message);
  }
});

$("btnStartSim").addEventListener("click", async () => {
  try {
    setHint("");
    if (!sessionId) return;

    joinSessionRoom();
    const data = await postJSON(`/session/${sessionId}/start-simulation`, {});
    log("start_simulation", data);

    setHint(`Simulation started. Scheduled popups: ${data.popups_scheduled}`);
  } catch (e) {
    setHint(e.message);
    log("ERROR", e.message);
  }
});

$("btnReset").addEventListener("click", () => {
  sessionId = null;
  window.currentSessionId = null;
  currentDomain = null;
  currentSlot = null;
  $("initialText").value = "";
  $("answerInput").value = "";
  $("btnStartSim").disabled = true;
  setHint("");
  setQuestionUI(null, null, "Click “Next Question” to begin.");
  setSessionUI(null, null);
  logBox.textContent = "";
});

initSocket();
