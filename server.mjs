import { createServer } from "node:http";
import { createReadStream, mkdirSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";

const scrypt = promisify(scryptCallback);
const root = dirname(fileURLToPath(import.meta.url));
const publicDir = join(root, "public");
const databasePath = resolve(process.env.NOTES_DB_PATH || join(root, "data", "notes.db"));
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

mkdirSync(dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);
db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolveBody, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) {
        reject(Object.assign(new Error("Request body is too large"), { status: 413 }));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolveBody(JSON.parse(body || "{}"));
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    request.on("error", reject);
  });
}

function sessionCookie(token, request) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionLifetime / 1000}${secure}`;
}

function getUser(request) {
  const cookie = request.headers.cookie || "";
  const token = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("session="))?.slice(8);
  if (!token) return null;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const session = db.prepare(`
    SELECT users.id, users.email, sessions.token_hash
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(tokenHash, Date.now());
  return session || null;
}

function createSession(userId) {
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(createHash("sha256").update(token).digest("hex"), userId, Date.now() + sessionLifetime);
  return token;
}

async function handleApi(request, response, url) {
  const { pathname } = url;

  if (request.method === "POST" && pathname === "/api/register") {
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return sendJson(response, 400, { error: "Enter a valid email address." });
    }
    if (password.length < 8 || password.length > 128) {
      return sendJson(response, 400, { error: "Password must be between 8 and 128 characters." });
    }
    const salt = randomBytes(16).toString("hex");
    const passwordHash = (await scrypt(password, salt, 64)).toString("hex");
    try {
      const result = db.prepare("INSERT INTO users (email, salt, password_hash) VALUES (?, ?, ?)")
        .run(email, salt, passwordHash);
      const token = createSession(Number(result.lastInsertRowid));
      return sendJson(response, 201, { user: { id: Number(result.lastInsertRowid), email } }, {
        "Set-Cookie": sessionCookie(token, request),
      });
    } catch (error) {
      if (error.errcode === 2067) {
        return sendJson(response, 409, { error: "An account with that email already exists." });
      }
      throw error;
    }
  }

  if (request.method === "POST" && pathname === "/api/login") {
    const body = await readJson(request);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const user = db.prepare("SELECT id, email, salt, password_hash FROM users WHERE email = ?").get(email);
    if (!user || password.length > 128) {
      return sendJson(response, 401, { error: "Email or password is incorrect." });
    }
    const candidate = await scrypt(password, user.salt, 64);
    if (!timingSafeEqual(candidate, Buffer.from(user.password_hash, "hex"))) {
      return sendJson(response, 401, { error: "Email or password is incorrect." });
    }
    const token = createSession(user.id);
    return sendJson(response, 200, { user: { id: user.id, email: user.email } }, {
      "Set-Cookie": sessionCookie(token, request),
    });
  }

  if (request.method === "POST" && pathname === "/api/logout") {
    const user = getUser(request);
    if (user) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(user.token_hash);
    return sendJson(response, 200, { ok: true }, {
      "Set-Cookie": "session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
    });
  }

  if (request.method === "GET" && pathname === "/api/me") {
    const user = getUser(request);
    return user
      ? sendJson(response, 200, { user: { id: user.id, email: user.email } })
      : sendJson(response, 401, { error: "Please sign in." });
  }

  const user = getUser(request);
  if (!user) return sendJson(response, 401, { error: "Please sign in." });

  if (request.method === "GET" && pathname === "/api/notes") {
    const notes = db.prepare(`
      SELECT id, title, content, created_at AS createdAt, updated_at AS updatedAt
      FROM notes WHERE user_id = ? ORDER BY updated_at DESC
    `).all(user.id);
    return sendJson(response, 200, { notes });
  }

  if (request.method === "POST" && pathname === "/api/notes") {
    const body = await readJson(request);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const content = typeof body.content === "string" ? body.content : "";
    if (!title || title.length > 120 || content.length > 20000) {
      return sendJson(response, 400, { error: "Add a title (up to 120 characters) and keep notes under 20,000 characters." });
    }
    const now = Date.now();
    const result = db.prepare(`
      INSERT INTO notes (user_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    `).run(user.id, title, content, now, now);
    return sendJson(response, 201, { id: Number(result.lastInsertRowid) });
  }

  const noteMatch = pathname.match(/^\/api\/notes\/(\d+)$/);
  if (noteMatch && (request.method === "PUT" || request.method === "DELETE")) {
    const noteId = Number(noteMatch[1]);
    if (request.method === "DELETE") {
      const result = db.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").run(noteId, user.id);
      return result.changes ? sendJson(response, 200, { ok: true }) : sendJson(response, 404, { error: "Note not found." });
    }
    const body = await readJson(request);
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const content = typeof body.content === "string" ? body.content : "";
    if (!title || title.length > 120 || content.length > 20000) {
      return sendJson(response, 400, { error: "Add a title (up to 120 characters) and keep notes under 20,000 characters." });
    }
    const result = db.prepare(`
      UPDATE notes SET title = ?, content = ?, updated_at = ? WHERE id = ? AND user_id = ?
    `).run(title, content, Date.now(), noteId, user.id);
    return result.changes ? sendJson(response, 200, { ok: true }) : sendJson(response, 404, { error: "Note not found." });
  }

  return sendJson(response, 404, { error: "Not found." });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return sendJson(response, 405, { error: "Method not allowed." });
    }
    const fileName = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (!["index.html", "styles.css", "app.js"].includes(fileName)) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    response.writeHead(200, { "Content-Type": mimeTypes[extname(fileName)] });
    if (request.method === "HEAD") return response.end();
    createReadStream(join(publicDir, fileName)).pipe(response);
  } catch (error) {
    if (response.headersSent || response.destroyed) return;
    if (error.status) return sendJson(response, error.status, { error: error.message });
    console.error(error);
    sendJson(response, 500, { error: "Something went wrong. Please try again." });
  }
});

const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);
server.listen(port, () => console.log(`Notes app running at http://localhost:${server.address().port}`));
