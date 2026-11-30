const KEY = "mcs.history.v1";
const MAX_CONVOS = 200;
const MAX_MSGS = 400;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = (all) => {
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, MAX_CONVOS))); }
  catch { write(all.slice(0, Math.floor(all.length / 2))); }
};

export function listConversations() {
  return read().sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ id, title, mode, updatedAt }) => ({ id, title, mode, updatedAt }));
}

export function createConversation(mode) {
  const c = { id: crypto.randomUUID(), title: "New chat", mode,
              createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  const all = read(); all.unshift(c); write(all); return c;
}

export const loadConversation = (id) => read().find(c => c.id === id) || null;
export const deleteConversation = (id) => write(read().filter(c => c.id !== id));

export function renameConversation(id, title) {
  const all = read(); const c = all.find(x => x.id === id);
  if (c) { c.title = title.slice(0, 80); c.updatedAt = Date.now(); write(all); }
}

let timer = null;
export function appendMessage(id, role, content) {
  const all = read(); const c = all.find(x => x.id === id);
  if (!c) return;
  c.messages.push({ role, content, ts: Date.now() });
  if (c.messages.length > MAX_MSGS) c.messages.splice(0, c.messages.length - MAX_MSGS);
  if (c.title === "New chat" && role === "user") c.title = content.slice(0, 60);
  c.updatedAt = Date.now();
  write(all);
  clearTimeout(timer); timer = setTimeout(() => write(read()), 400);
}

export function exportAll() {
  const blob = new Blob([JSON.stringify(read(), null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `my-cloud-space-history-${Date.now()}.json`;
  a.click();
}

export function importAll(file) {
  return file.text().then(t => {
    const byId = new Map(read().map(c => [c.id, c]));
    JSON.parse(t).forEach(c => byId.set(c.id, c));
    write([...byId.values()]);
  });
}
