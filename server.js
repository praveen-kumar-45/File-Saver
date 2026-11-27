// CXG Dashboard server - no external packages needed (only Node.js built-ins)
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { exec } = require("child_process");

const PORT = process.env.PORT || 3005;
const HOST = process.env.HOST || "0.0.0.0"; // 0.0.0.0 = reachable from other computers on the network

// Optional login: set CXG_PASSWORD (and optionally CXG_USER) before starting to require a password
const AUTH_USER = process.env.CXG_USER || "admin";
const AUTH_PASS = process.env.CXG_PASSWORD || "";
const ROOT = path.join(__dirname, "Documents"); // main folder; each sub folder shows in the sidebar
const PUBLIC = path.join(__dirname, "public");

if (!fs.existsSync(ROOT)) fs.mkdirSync(ROOT, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".txt": "text/plain; charset=utf-8",
};

const TYPES = {
  ".xlsx": "EXCEL", ".xls": "EXCEL", ".csv": "EXCEL",
  ".pptx": "PPT", ".ppt": "PPT",
  ".docx": "WORD", ".doc": "WORD",
  ".pdf": "PDF",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

// Resolve a path inside ROOT only (blocks ../ tricks)
function safePath(...parts) {
  const full = path.resolve(ROOT, ...parts);
  return full.startsWith(ROOT + path.sep) ? full : null;
}

// Read a JSON request body
function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch (e) { reject(e); }
    });
  });
}

// Project (folder) names: letters, numbers, space and  _ . ( ) & -   (no slashes, cannot start with a dot)
const VALID_NAME = /^[A-Za-z0-9 _.()&-]{1,60}$/;
function validName(name) {
  return VALID_NAME.test(name) && !name.startsWith(".");
}

// Existing folder name -> full path (blocks slashes, hidden folders and ../ tricks)
function folderPath(name) {
  if (!name || /[\\/]/.test(name) || name.startsWith(".")) return null;
  return safePath(name);
}

// Existing file -> full path (file must sit directly inside the project folder)
function filePathOf(folder, file) {
  const dir = folderPath(folder);
  if (!dir || !file || /[\\/]/.test(file) || file.startsWith(".")) return null;
  const full = safePath(folder, file);
  return full && fs.existsSync(full) && fs.statSync(full).isFile() ? full : null;
}

// If "report.pdf" already exists, save the new one as "report (1).pdf"
function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let p = path.join(dir, name);
  let i = 1;
  while (fs.existsSync(p)) p = path.join(dir, `${base} (${i++})${ext}`);
  return p;
}

const MAX_UPLOAD = 500 * 1024 * 1024; // 500 MB per file

function getFolders() {
  return fs.readdirSync(ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));
}

function getFiles(folder) {
  const dir = safePath(folder);
  if (!dir || !fs.existsSync(dir)) return null;
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.startsWith("~$") && !f.name.startsWith("."))
    .map((f) => {
      const ext = path.extname(f.name).toLowerCase();
      return {
        name: f.name,
        ext,
        type: TYPES[ext] || "OTHER",
        size: fs.statSync(path.join(dir, f.name)).size,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Open a file with the default app (Word, Excel, PowerPoint, PDF reader...)
function openOnComputer(filePath) {
  let cmd;
  if (process.platform === "win32") cmd = `start "" "${filePath}"`;
  else if (process.platform === "darwin") cmd = `open "${filePath}"`;
  else cmd = `xdg-open "${filePath}"`;
  exec(cmd);
}

function isLocalRequest(req) {
  const ip = req.socket.remoteAddress || "";
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function authorized(req) {
  if (!AUTH_PASS) return true;
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  const [user, ...rest] = Buffer.from(header.slice(6), "base64").toString().split(":");
  return user === AUTH_USER && rest.join(":") === AUTH_PASS;
}

const server = http.createServer((req, res) => {
  if (!authorized(req)) {
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="CXG Dashboard"' });
    return res.end("Login required");
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = decodeURIComponent(url.pathname);

  // ---- API ----
  if (pathname === "/api/folders" && req.method === "GET") {
    return send(res, 200, getFolders());
  }

  // Add project: creates a new sub folder
  if (pathname === "/api/folders" && req.method === "POST") {
    readJson(req)
      .then((data) => {
        const name = String(data.name || "").trim();
        if (!validName(name)) {
          return send(res, 400, { error: "Use only letters, numbers, spaces and - _ . ( ) & in the name." });
        }
        const dir = safePath(name);
        if (!dir) return send(res, 400, { error: "Invalid name." });
        if (fs.existsSync(dir)) return send(res, 409, { error: "A project with this name already exists." });
        fs.mkdirSync(dir);
        send(res, 201, { ok: true, name });
      })
      .catch(() => send(res, 400, { error: "Bad request" }));
    return;
  }

  // Delete project: moves the folder to Documents/.trash (nothing is permanently erased)
  if (pathname === "/api/folders" && req.method === "DELETE") {
    const name = url.searchParams.get("name") || "";
    const dir = folderPath(name);
    if (!dir || !fs.existsSync(dir)) return send(res, 404, { error: "Project not found." });
    try {
      const trash = path.join(ROOT, ".trash");
      fs.mkdirSync(trash, { recursive: true });
      fs.renameSync(dir, path.join(trash, `${name}-${Date.now()}`));
      send(res, 200, { ok: true });
    } catch {
      send(res, 500, { error: "Could not delete. Close any open files from this project and try again." });
    }
    return;
  }

  if (pathname === "/api/files" && req.method === "GET") {
    const files = getFiles(url.searchParams.get("folder") || "");
    return files ? send(res, 200, files) : send(res, 404, { error: "Folder not found" });
  }

  if (pathname === "/api/open" && req.method === "POST") {
    // Launching apps only makes sense on the server PC itself, never for remote visitors
    if (!isLocalRequest(req)) return send(res, 403, { error: "Open is only available on the server computer." });
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        const { folder, file } = JSON.parse(body);
        const full = safePath(folder, file);
        if (!full || !fs.existsSync(full)) return send(res, 404, { error: "File not found" });
        openOnComputer(full);
        send(res, 200, { ok: true });
      } catch {
        send(res, 400, { error: "Bad request" });
      }
    });
    return;
  }

  // Delete file: moves it to Documents/.trash (nothing is permanently erased)
  if (pathname === "/api/files" && req.method === "DELETE") {
    const folder = url.searchParams.get("folder") || "";
    const file = url.searchParams.get("file") || "";
    const full = filePathOf(folder, file);
    if (!full) return send(res, 404, { error: "File not found." });
    try {
      const trash = path.join(ROOT, ".trash", "files-" + folder);
      fs.mkdirSync(trash, { recursive: true });
      const ext = path.extname(file);
      fs.renameSync(full, path.join(trash, `${path.basename(file, ext)}-${Date.now()}${ext}`));
      send(res, 200, { ok: true });
    } catch {
      send(res, 500, { error: "Could not delete. Close the file if it is open and try again." });
    }
    return;
  }

  // Import file: the browser sends the raw file; the file name is in the query string
  if (pathname === "/api/upload" && req.method === "POST") {
    const dir = folderPath(url.searchParams.get("folder") || "");
    const name = path
      .basename(url.searchParams.get("name") || "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .trim();
    if (!dir || !fs.existsSync(dir)) return send(res, 404, { error: "Project not found." });
    if (!name || name.startsWith(".")) return send(res, 400, { error: "Invalid file name." });

    const target = uniquePath(dir, name);
    const out = fs.createWriteStream(target);
    let size = 0;
    let rejected = false;

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_UPLOAD && !rejected) {
        rejected = true;
        req.unpipe(out);
        out.destroy();
        fs.unlink(target, () => {});
        send(res, 413, { error: "File is too large (limit 500 MB)." });
      }
    });
    req.pipe(out);
    out.on("finish", () => {
      if (!rejected) send(res, 201, { ok: true, name: path.basename(target) });
    });
    out.on("error", () => {
      if (!rejected) send(res, 500, { error: "Could not save the file." });
    });
    return;
  }

  // Download file
  if (pathname === "/api/download" && req.method === "GET") {
    const file = url.searchParams.get("file") || "";
    const full = filePathOf(url.searchParams.get("folder") || "", file);
    if (!full) return send(res, 404, { error: "File not found." });
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream",
      "Content-Length": fs.statSync(full).size,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file)}`,
    });
    return fs.createReadStream(full).pipe(res);
  }

  // ---- Serve the document itself (used for PDF preview / download) ----
  if (pathname.startsWith("/files/")) {
    const [folder, ...rest] = pathname.replace("/files/", "").split("/");
    const full = safePath(folder, rest.join("/"));
    if (!full || !fs.existsSync(full)) return send(res, 404, "Not found", "text/plain");
    const type = MIME[path.extname(full).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    return fs.createReadStream(full).pipe(res);
  }

  // ---- Static front-end ----
  const file = pathname === "/" ? "index.html" : pathname.slice(1);
  const full = path.resolve(PUBLIC, file);
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    return send(res, 404, "Not found", "text/plain");
  }
  send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] || "application/octet-stream");
});

server.listen(PORT, HOST, () => {
  console.log("CXG Dashboard is running");
  console.log(`  On this computer : http://localhost:${PORT}`);
  Object.values(os.networkInterfaces()).flat()
    .filter((n) => n.family === "IPv4" && !n.internal)
    .forEach((n) => console.log(`  From other PCs   : http://${n.address}:${PORT}`));
  console.log(`  Login required   : ${AUTH_PASS ? "yes (user: " + AUTH_USER + ")" : "no"}`);
  console.log(`Reading folders from: ${ROOT}`);
});