const authView = document.querySelector("#auth-view");
const notesView = document.querySelector("#notes-view");
const logoutButton = document.querySelector("#logout-button");
const authForm = document.querySelector("#auth-form");
const authError = document.querySelector("#auth-error");
const noteForm = document.querySelector("#note-form");
const noteError = document.querySelector("#note-error");
const notesList = document.querySelector("#notes-list");
const titleInput = document.querySelector("#note-title");
const contentInput = document.querySelector("#note-content");
const saveButton = document.querySelector("#save-note");
const cancelButton = document.querySelector("#cancel-edit");

let authMode = "login";
let editingId = null;
let notes = [];

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function showAuth() {
  authView.classList.remove("hidden");
  notesView.classList.add("hidden");
  logoutButton.classList.add("hidden");
}

async function showNotes(user) {
  authView.classList.add("hidden");
  notesView.classList.remove("hidden");
  logoutButton.classList.remove("hidden");
  document.querySelector("#welcome-message").textContent = `A fresh page, ${user.email}.`;
  await loadNotes();
}

function setAuthMode(mode) {
  authMode = mode;
  const registering = mode === "register";
  document.querySelector("#login-tab").classList.toggle("active", !registering);
  document.querySelector("#register-tab").classList.toggle("active", registering);
  document.querySelector("#login-tab").setAttribute("aria-selected", String(!registering));
  document.querySelector("#register-tab").setAttribute("aria-selected", String(registering));
  document.querySelector("#auth-title").textContent = registering ? "Let's get started." : "Good to see you.";
  document.querySelector("#auth-subtitle").textContent = registering
    ? "Create an account to keep your notes safe."
    : "Sign in to pick up where you left off.";
  document.querySelector("#auth-submit").innerHTML = registering
    ? 'Create account <span aria-hidden="true">→</span>'
    : 'Sign in <span aria-hidden="true">→</span>';
  document.querySelector("#password").autocomplete = registering ? "new-password" : "current-password";
  authError.textContent = "";
}

function resetEditor() {
  editingId = null;
  noteForm.reset();
  document.querySelector("#editor-label").textContent = "A NEW THOUGHT";
  saveButton.innerHTML = 'Save note <span aria-hidden="true">↗</span>';
  cancelButton.classList.add("hidden");
  noteError.textContent = "";
}

function renderNotes() {
  document.querySelector("#note-count").textContent = `${notes.length} ${notes.length === 1 ? "NOTE" : "NOTES"}`;
  notesList.replaceChildren();
  if (notes.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Nothing here just yet. Save a thought to get started.";
    notesList.append(empty);
    return;
  }

  for (const note of notes) {
    const card = document.createElement("article");
    card.className = "note-card";
    const title = document.createElement("h3");
    title.textContent = note.title;
    const content = document.createElement("p");
    content.textContent = note.content || "No details added.";
    const footer = document.createElement("footer");
    const date = document.createElement("time");
    date.dateTime = new Date(note.updatedAt).toISOString();
    date.textContent = new Date(note.updatedAt).toLocaleDateString(undefined, {
      month: "short", day: "numeric", year: "numeric",
    });
    const actions = document.createElement("div");
    actions.className = "note-actions";
    const edit = document.createElement("button");
    edit.className = "text-button";
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => beginEdit(note));
    const remove = document.createElement("button");
    remove.className = "text-button delete";
    remove.type = "button";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => deleteNote(note.id));
    actions.append(edit, remove);
    footer.append(date, actions);
    card.append(title, content, footer);
    notesList.append(card);
  }
}

async function loadNotes() {
  const data = await api("/api/notes");
  notes = data.notes;
  renderNotes();
}

function beginEdit(note) {
  editingId = note.id;
  titleInput.value = note.title;
  contentInput.value = note.content;
  document.querySelector("#editor-label").textContent = "EDIT YOUR THOUGHT";
  saveButton.innerHTML = 'Update note <span aria-hidden="true">↗</span>';
  cancelButton.classList.remove("hidden");
  titleInput.focus();
}

async function deleteNote(id) {
  try {
    await api(`/api/notes/${id}`, { method: "DELETE" });
    if (editingId === id) resetEditor();
    await loadNotes();
  } catch (error) {
    noteError.textContent = error.message;
  }
}

document.querySelector("#login-tab").addEventListener("click", () => setAuthMode("login"));
document.querySelector("#register-tab").addEventListener("click", () => setAuthMode("register"));

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authError.textContent = "";
  const submit = document.querySelector("#auth-submit");
  submit.disabled = true;
  try {
    const data = await api(`/api/${authMode === "register" ? "register" : "login"}`, {
      method: "POST",
      body: JSON.stringify({
        email: document.querySelector("#email").value,
        password: document.querySelector("#password").value,
      }),
    });
    authForm.reset();
    await showNotes(data.user);
  } catch (error) {
    authError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST" });
    resetEditor();
    showAuth();
  } catch (error) {
    noteError.textContent = error.message;
  }
});

noteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  noteError.textContent = "";
  saveButton.disabled = true;
  const payload = JSON.stringify({ title: titleInput.value, content: contentInput.value });
  try {
    await api(editingId ? `/api/notes/${editingId}` : "/api/notes", {
      method: editingId ? "PUT" : "POST",
      body: payload,
    });
    resetEditor();
    await loadNotes();
  } catch (error) {
    noteError.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
});

cancelButton.addEventListener("click", resetEditor);

api("/api/me")
  .then(({ user }) => showNotes(user))
  .catch(() => showAuth());
