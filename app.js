(() => {
  const STORAGE_KEY = "cloud_space_chats_v1";
  const ACTIVE_CHAT_KEY = "cloud_space_active_chat_v1";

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

  let chats = loadChats();
  let activeChatId = loadActiveChatId();
  let pendingFiles = [];
  let isGenerating = false;

  // --- Persistence Helpers ---
  function loadChats() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveChats() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(chats));
  }

  function loadActiveChatId() {
    const id = localStorage.getItem(ACTIVE_CHAT_KEY);
    return id && chats.some((c) => c.id === id) ? id : null;
  }

  function setActiveChatId(id) {
    activeChatId = id;
    if (id) {
      localStorage.setItem(ACTIVE_CHAT_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_CHAT_KEY);
    }
  }

  function getActiveChat() {
    return chats.find((c) => c.id === activeChatId) || null;
  }

  // --- Sidebar Open / Close ---
  function setSidebarOpen(open) {
    appEl.classList.toggle("sidebar-open", open);
    menuToggleBtn.setAttribute("aria-expanded", String(open));
  }

  function toggleSidebar() {
    const isOpen = appEl.classList.contains("sidebar-open");
    setSidebarOpen(!isOpen);
  }

  // --- New Chat (previous chat is already auto-saved in chats[]) ---
  function startNewChat() {
    setActiveChatId(null);
    pendingFiles = [];
    promptInput.value = "";
    autoResizeTextarea();
    renderAttachments();
    renderMessages();
    renderHistory();
    setSidebarOpen(false);
  }

  // --- Demo Reply Generator (swap this function later for a live AI API) ---
  async function generateDemoReply(userText, fileNames) {
    await new Promise((r) => setTimeout(r, 550));
    const attachNote = fileNames.length
      ? `\n\nAttached reference(s): ${fileNames.join(", ")}`
      : "";
    return `Demo response (UI mode):\nYou asked: "${userText}"${attachNote}\n\nThis conversation is auto-saved to your chat history. Ready to connect a live model whenever you are.`;
  }

  // --- Rendering ---
  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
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
        if (activeChatId === chat.id) {
          setActiveChatId(null);
          renderMessages();
        }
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

      if (msg.attachments && msg.attachments.length > 0) {
        const attachWrap = document.createElement("div");
        attachWrap.className = "msg-attachments";
        msg.attachments.forEach((name) => {
          const tag = document.createElement("span");
          tag.className = "msg-attachment-tag";
          tag.textContent = name;
          attachWrap.appendChild(tag);
        });
        row.appendChild(attachWrap);
      }

      const bubble = document.createElement("div");
      bubble.className = "msg-bubble";
      bubble.textContent = msg.text;
      row.appendChild(bubble);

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
    if (pendingFiles.length === 0) {
      attachmentsBar.hidden = true;
      return;
    }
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
      rmBtn.addEventListener("click", () => {
        pendingFiles.splice(idx, 1);
        renderAttachments();
      });

      chip.appendChild(nameSpan);
      chip.appendChild(rmBtn);
      attachmentsBar.appendChild(chip);
    });
  }

  function scrollToBottom() {
    chatScrollEl.scrollTop = chatScrollEl.scrollHeight;
  }

  function autoResizeTextarea() {
    promptInput.style.height = "auto";
    promptInput.style.height = Math.min(promptInput.scrollHeight, 120) + "px";
  }

  // --- Send Flow ---
  async function handleSend() {
    if (isGenerating) return;
    const text = promptInput.value.trim();
    const attachedNames = pendingFiles.map((f) => f.name);
    if (!text && attachedNames.length === 0) return;

    const promptText = text || "(Attached file)";
    const now = Date.now();

    let chat = getActiveChat();
    if (!chat) {
      chat = {
        id: "chat_" + now + "_" + Math.random().toString(36).slice(2, 7),
        title: promptText.slice(0, 42),
        updatedAt: now,
        messages: [],
      };
      chats.unshift(chat);
      setActiveChatId(chat.id);
    }

    chat.messages.push({
      role: "user",
      text: promptText,
      attachments: attachedNames,
      timestamp: now,
    });
    chat.updatedAt = now;

    // Move updated chat to top of history and auto-save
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

    try {
      const reply = await generateDemoReply(promptText, attachedNames);
      removeTypingIndicator();

      chat.messages.push({
        role: "assistant",
        text: reply,
        attachments: [],
        timestamp: Date.now(),
      });
      chat.updatedAt = Date.now();
      saveChats();
      renderMessages();
      renderHistory();
    } finally {
      removeTypingIndicator();
      isGenerating = false;
    }
  }

  // --- Event Listeners ---
  menuToggleBtn.addEventListener("click", toggleSidebar);
  sidebarCloseBtn.addEventListener("click", () => setSidebarOpen(false));
  sidebarBackdrop.addEventListener("click", () => setSidebarOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setSidebarOpen(false);
  });

  topNewChatBtn.addEventListener("click", startNewChat);
  sidebarNewChatBtn.addEventListener("click", startNewChat);

  attachBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files.length > 0) {
      pendingFiles.push(...Array.from(fileInput.files));
      fileInput.value = "";
      renderAttachments();
    }
  });

  promptInput.addEventListener("input", autoResizeTextarea);
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });

  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    handleSend();
  });

  // Initial render
  renderMessages();
  renderHistory();
})();
