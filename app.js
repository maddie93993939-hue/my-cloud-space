(() => {
  const STORAGE_KEY = "cloud_space_chats_v1";
  const ACTIVE_CHAT_KEY = "cloud_space_active_chat_v1";
  const MODE_KEY = "cloud_space_mode_v1";

  const appEl = document.getElementById("app");
  const menuToggleBtn = document.getElementById("menu-toggle-btn");
  const sidebarCloseBtn = document.getElementById("sidebar-close-btn");
  const sidebarBackdrop = document.getElementById("sidebar-backdrop");
  const sidebarNewChatBtn = document.getElementById("sidebar-new-chat-btn");
  const topNewChatBtn = document.getElementById("top-new-chat-btn");
  const historyListEl = document.getElementById("history-list");

  const chatScrollEl = document.getElementById("chat-scroll");
  const messagesEl = document.getElementById("messages-container");
  const chatForm = document.getElementById("chat-form");
  const promptInput = document.getElementById("prompt-input");
  const attachBtn = document.getElementById("attach-btn");
  const fileInput = document.getElementById("file-input");
  const attachmentsBar = document.getElementById("attachments-bar");

  const MODES = [
    { id: "cyber", label: "Cyber" },
    { id: "tarot", label: "Tarot" },
    { id: "general", label: "General" },
    { id: "image", label: "Image" },
  ];

  let chats = loadChats();
  let activeChatId = loadActiveChatId();
  let pendingFiles = [];
  let isGenerating = false;
  let mode = localStorage.getItem(MODE_KEY) || "general";
  let abortCtl = null;

  function loadChats() {
    try { const p = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); return Array.isArray(p) ? p : []; }
    catch { return []; }
  }
  function saveChats() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats)); }
    catch {
      chats.forEach((c) => c.messages.forEach((m) => { if (m.image && m.image.length > 200000) m.image = null; }));
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats)); } catch {}
    }
  }
  function loadActiveChatId() {
    const id = localStorage.getItem(ACTIVE_CHAT_KEY);
    return id && chats.some((c) => c.id === id) ? id : null;
  }
  function setActiveChatId(id) {
    activeChatId = id;
    if (id) localStorage.setItem(ACTIVE_CHAT_KEY, id);
    else localStorage.removeItem(ACTIVE_CHAT_KEY);
  }
  function getActiveChat() { return chats.find((c) => c.id === activeChatId) || null; }

  function setSidebarOpen(open) {
    appEl.classList.toggle("sidebar-open", open);
    menuToggleBtn.setAttribute("aria-expanded", String(open));
  }
  function toggleSidebar() { setSidebarOpen(!appEl.classList.contains("sidebar-open")); }

  function startNewChat() {
    setActiveChatId(null);
    pendingFiles = [];
    promptInput.value = "";
    autoResizeTextarea();
    renderAttachments();
    renderMessages();
    renderHistory();
    setSidebarOpen(false);
    promptInput.focus();
  }

  // ---- mode bar ----
  function buildModeBar() {
    if (document.getElementById("mode-bar")) return;
    const bar = document.createElement("div");
    bar.id = "mode-bar";
    MODES.forEach((m) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mode-chip";
      b.dataset.mode = m.id;
      b.textContent = m.label;
      b.addEventListener("click", () => setMode(m.id));
      bar.appendChild(b);
    });
    chatForm.parentNode.insertBefore(bar, chatForm);
    setMode(mode);
  }
  function setMode(id) {
    mode = id;
    localStorage.setItem(MODE_KEY, id);
    document.querySelectorAll(".mode-chip").forEach((b) =>
      b.classList.toggle("active", b.dataset.mode === id));
    promptInput.placeholder = id === "image" ? "Describe an image..." : "Ask anything...";
    if (id === "image") promptInput.placeholder = "Describe an image...";
    autoResizeTextarea();
  }

  // ---- streaming client ----
  async function streamReply(hist, onDelta) {
    abortCtl = new AbortController();
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, messages: hist }),
      signal: abortCtl.signal,
    });
    if (!res.ok || !res.body) throw new Error((await res.text().catch(() => "")) || ("HTTP " + res.status));
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split("\n\n");
      buf = parts.pop();
      for (const p of parts) {
        for (const line of p.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const d = JSON.parse(data).choices?.[0]?.delta?.content;
            if (d) onDelta(d);
          } catch {}
        }
      }
    }
  }

  async function fetchImage(prompt) {
    abortCtl = new AbortController();
    const res = await fetch("/api/image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, style: "nsfw" }),
      signal: abortCtl.signal,
    });
    const j = await res.json();
    if (j.error) throw new Error(j.error);
    return j.data_uri || j.url;
  }

  // ---- rendering ----
  function formatTime(ts) {
    try { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); }
    catch { return ""; }
  }

  function renderHistory() {
    historyListEl.innerHTML = "";
    if (chats.length === 0) {
      const empty = document.createElement("div");
      empty.className = "history-empty";
      empty.textContent = "No saved chats yet.";
      historyListEl.appendChild(empty);
      return;
    }
    chats.forEach((chat) => {
      const item = document.createElement("div");
      item.className = "history-item" + (chat.id === activeChatId ? " active" : "");
      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "history-select-btn";
      const titleEl = document.createElement("span");
      titleEl.className = "history-title";
      titleEl.textContent = chat.title || "Untitled chat";
      const metaEl = document.createElement("span");
      metaEl.className = "history-meta";
      metaEl.textContent = `${chat.messages.length} msg${chat.messages.length === 1 ? "" : "s"} · ${formatTime(chat.updatedAt)}`;
      selectBtn.appendChild(titleEl);
      selectBtn.appendChild(metaEl);
      selectBtn.addEventListener("click", () => {
        setActiveChatId(chat.id);
        renderMessages();
        renderHistory();
        setSidebarOpen(false);
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "history-delete-btn";
      delBtn.setAttribute("aria-label", "Delete chat");
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        chats = chats.filter((c) => c.id !== chat.id);
        saveChats();
        if (activeChatId === chat.id) { setActiveChatId(null); renderMessages(); }
        renderHistory();
      });
      item.appendChild(selectBtn);
      item.appendChild(delBtn);
      historyListEl.appendChild(item);
    });
  }

  function renderMessages() {
    messagesEl.innerHTML = "";
    const active = getActiveChat();
    if (!active) return;
    active.messages.forEach((msg) => {
      const row = document.createElement("div");
      row.className = `msg-row ${msg.role}`;
      if (msg.attachments && msg.attachments.length) {
        const wrap = document.createElement("div");
        wrap.className = "msg-attachments";
        msg.attachments.forEach((name) => {
          const tag = document.createElement("span");
          tag.className = "msg-attachment-tag";
          tag.textContent = name;
          wrap.appendChild(tag);
        });
        row.appendChild(wrap);
      }
      if (msg.image) {
        const img = document.createElement("img");
        img.className = "msg-image";
        img.src = msg.image;
        img.loading = "lazy";
        img.alt = msg.text || "generated image";
        row.appendChild(img);
      }
      if (msg.text) {
        const bubble = document.createElement("div");
        bubble.className = "msg-bubble";
        bubble.textContent = msg.text;
        row.appendChild(bubble);
      }
      messagesEl.appendChild(row);
    });
    scrollToBottom();
  }

  function appendTypingIndicator() {
    const row = document.createElement("div");
    row.className = "msg-row assistant";
    row.id = "typing-indicator";
    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    bubble.innerHTML = '<div class="typing-dots"><span></span><span></span><span></span></div>';
    row.appendChild(bubble);
    messagesEl.appendChild(row);
    scrollToBottom();
  }
  function removeTypingIndicator() {
    const el = document.getElementById("typing-indicator");
    if (el) el.remove();
  }

  function renderAttachments() {
    attachmentsBar.innerHTML = "";
    if (pendingFiles.length === 0) { attachmentsBar.hidden = true; return; }
    attachmentsBar.hidden = false;
    pendingFiles.forEach((file, idx) => {
      const chip = document.createElement("div");
      chip.className = "attachment-chip";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = file.name;
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "attachment-remove";
      rmBtn.setAttribute("aria-label", `Remove ${file.name}`);
      rmBtn.textContent = "×";
      rmBtn.addEventListener("click", () => { pendingFiles.splice(idx, 1); renderAttachments(); });
      chip.appendChild(nameSpan);
      chip.appendChild(rmBtn);
      attachmentsBar.appendChild(chip);
    });
  }

  function scrollToBottom() { chatScrollEl.scrollTop = chatScrollEl.scrollHeight; }
  function autoResizeTextarea() {
    promptInput.style.height = "auto";
    promptInput.style.height = Math.min(promptInput.scrollHeight, 120) + "px";
  }

  // ---- send ----
  async function handleSend() {
    if (isGenerating) { if (abortCtl) abortCtl.abort(); return; }
    const text = promptInput.value.trim();
    const attachedNames = pendingFiles.map((f) => f.name);
    if (!text && attachedNames.length === 0) return;

    const promptText = text || "(Attached file)";
    const now = Date.now();
    const useMode = mode;

    let chat = getActiveChat();
    if (!chat) {
      chat = { id: "chat_" + now + "_" + Math.random().toString(36).slice(2, 7),
               title: promptText.slice(0, 42), updatedAt: now, messages: [] };
      chats.unshift(chat);
      setActiveChatId(chat.id);
    }

    chat.messages.push({ role: "user", text: promptText, attachments: attachedNames, timestamp: now });
    chat.updatedAt = now;
    chats = [chat, ...chats.filter((c) => c.id !== chat.id)];
    saveChats();

    promptInput.value = "";
    pendingFiles = [];
    autoResizeTextarea();
    renderAttachments();
    renderMessages();
    renderHistory();

    isGenerating = true;
    appendTypingIndicator();

    const reply = { role: "assistant", text: "", attachments: [], timestamp: Date.now() };
    chat.messages.push(reply);
    let rowEl = null;
    let bubbleEl = null;

    try {
      if (useMode === "image") {
        const uri = await fetchImage(promptText);
        reply.image = uri;
        removeTypingIndicator();
        saveChats();
        renderMessages();
        renderHistory();
      } else {
        const hist = chat.messages
          .filter((m) => m !== reply && m.text)
          .map((m) => ({ role: m.role, content: m.text }));
        let started = false;
        await streamReply(hist, (delta) => {
          if (!started) {
            removeTypingIndicator();
            rowEl = document.createElement("div");
            rowEl.className = "msg-row assistant";
            bubbleEl = document.createElement("div");
            bubbleEl.className = "msg-bubble";
            rowEl.appendChild(bubbleEl);
            messagesEl.appendChild(rowEl);
            started = true;
          }
          reply.text += delta;
          bubbleEl.textContent = reply.text;
          scrollToBottom();
        });
        if (!started) {
          removeTypingIndicator();
          const r = document.createElement("div");
          r.className = "msg-row assistant";
          const b = document.createElement("div");
          b.className = "msg-bubble";
          b.textContent = reply.text || "(empty response)";
          r.appendChild(b);
          messagesEl.appendChild(r);
        }
        saveChats();
        renderHistory();
      }
    } catch (err) {
      removeTypingIndicator();
      if (err.name !== "AbortError") {
        reply.text = reply.text || `**Error:** ${err.message}`;
        const r = document.createElement("div");
        r.className = "msg-row assistant";
        const b = document.createElement("div");
        b.className = "msg-bubble";
        b.textContent = reply.text;
        r.appendChild(b);
        messagesEl.appendChild(r);
        scrollToBottom();
      }
      saveChats();
    } finally {
      removeTypingIndicator();
      isGenerating = false;
      abortCtl = null;
    }
  }

  // ---- listeners ----
  menuToggleBtn.addEventListener("click", toggleSidebar);
  sidebarCloseBtn.addEventListener("click", () => setSidebarOpen(false));
  sidebarBackdrop.addEventListener("click", () => setSidebarOpen(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setSidebarOpen(false); });
  topNewChatBtn.addEventListener("click", startNewChat);
  sidebarNewChatBtn.addEventListener("click", startNewChat);
  attachBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files.length) {
      pendingFiles.push(...Array.from(fileInput.files));
      fileInput.value = "";
      renderAttachments();
    }
  });
  promptInput.addEventListener("input", autoResizeTextarea);
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
  });
  chatForm.addEventListener("submit", (e) => { e.preventDefault(); handleSend(); });

  buildModeBar();
  renderMessages();
  renderHistory();
})();
