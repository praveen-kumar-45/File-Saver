const folderList = document.getElementById("folderList");
const fileGrid = document.getElementById("fileGrid");
const statsBox = document.getElementById("stats");
const pageTitle = document.getElementById("pageTitle");
const searchBox = document.getElementById("searchBox");

const ICONS = { EXCEL: "📊", PDF: "📕", PPT: "📽️", WORD: "📝", OTHER: "📄" };

let currentFolder = null;
let currentFiles = [];

function esc(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// ---------- Sidebar ----------
async function loadFolders(selectName) {
  const res = await fetch("/api/folders");
  const folders = await res.json();

  folderList.innerHTML = "";
  folders.forEach((name) => {
    const row = document.createElement("div");
    row.className = "folder-row";

    const btn = document.createElement("button");
    btn.className = "folder-btn";
    btn.dataset.name = name;
    btn.textContent = "📁 " + name;
    btn.addEventListener("click", () => selectFolder(name));

    const del = document.createElement("button");
    del.className = "folder-del";
    del.title = "Delete project";
    del.setAttribute("aria-label", "Delete project " + name);
    del.textContent = "🗑️";
    del.addEventListener("click", () => deleteProject(name));

    row.append(btn, del);
    folderList.appendChild(row);
  });

  if (folders.length === 0) {
    currentFolder = null;
    currentFiles = [];
    pageTitle.textContent = "No projects yet";
    statsBox.innerHTML = "";
    fileGrid.innerHTML = '<p class="empty">Click "+ Add Project" in the sidebar to create one.</p>';
    return;
  }

  selectFolder(folders.includes(selectName) ? selectName : folders[0]);
}

async function selectFolder(name) {
  document.querySelectorAll(".folder-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.name === name)
  );

  currentFolder = name;
  pageTitle.textContent = name + " Documents";
  searchBox.value = "";

  const res = await fetch("/api/files?folder=" + encodeURIComponent(name));
  currentFiles = await res.json();

  renderStats(currentFiles);
  renderFiles(currentFiles);
}

// ---------- Add project ----------
const addBtn = document.getElementById("addBtn");
const addForm = document.getElementById("addForm");
const newName = document.getElementById("newName");

function showAddForm(show) {
  addForm.hidden = !show;
  addBtn.hidden = show;
  if (show) { newName.value = ""; newName.focus(); }
}

addBtn.addEventListener("click", () => showAddForm(true));
document.getElementById("cancelAdd").addEventListener("click", () => showAddForm(false));

addForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = newName.value.trim();
  if (!name) return;

  const res = await fetch("/api/folders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const data = await res.json();
  if (!res.ok) return alert(data.error || "Could not add the project.");

  showAddForm(false);
  loadFolders(name);
});

// ---------- Delete project ----------
async function deleteProject(name) {
  const ok = confirm(
    `Delete project "${name}"?\n\nIts folder and all files inside will be moved to Documents/.trash, so you can restore them later if needed.`
  );
  if (!ok) return;

  const res = await fetch("/api/folders?name=" + encodeURIComponent(name), { method: "DELETE" });
  const data = await res.json();
  if (!res.ok) return alert(data.error || "Could not delete the project.");

  loadFolders(name === currentFolder ? null : currentFolder);
}

// ---------- Stats ----------
function renderStats(files) {
  const count = (type) => files.filter((f) => f.type === type).length;
  statsBox.innerHTML = `
    <div class="stat total"><h3>${files.length}</h3><p>Total Files</p></div>
    <div class="stat excel"><h3>${count("EXCEL")}</h3><p>Excel</p></div>
    <div class="stat pdf"><h3>${count("PDF")}</h3><p>PDF</p></div>
    <div class="stat ppt"><h3>${count("PPT")}</h3><p>PPT</p></div>
    <div class="stat word"><h3>${count("WORD")}</h3><p>Word</p></div>
  `;
}

// ---------- File cards ----------
let shown = []; // files currently displayed (cards refer to them by index)

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / (1024 * 1024 * 1024)).toFixed(1) + " GB";
}

function renderFiles(files) {
  shown = files;

  if (files.length === 0) {
    fileGrid.innerHTML = '<p class="empty">No files in this project yet. Use "Import Files" to add some.</p>';
    return;
  }

  fileGrid.innerHTML = files.map((f, i) => `
    <div class="card">
      <h3>${ICONS[f.type]} ${esc(f.name)}</h3>
      <div class="meta">
        <p>Type : ${f.type}</p>
        <p>Size : ${formatSize(f.size)}</p>
      </div>
      <div class="actions">
        <button data-action="open" data-i="${i}">Open File</button>
        <button data-action="download" data-i="${i}" class="secondary">Download</button>
        <button data-action="delete" data-i="${i}" class="danger">Delete</button>
      </div>
    </div>
  `).join("");

  fileGrid.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const file = shown[Number(btn.dataset.i)].name;
      if (btn.dataset.action === "open") openFile(file);
      if (btn.dataset.action === "download") downloadFile(file);
      if (btn.dataset.action === "delete") deleteFile(file);
    });
  });
}

async function openFile(fileName) {
  // PDFs open in a new browser tab; Office files open in their desktop app
  if (fileName.toLowerCase().endsWith(".pdf")) {
    window.open(`/files/${encodeURIComponent(currentFolder)}/${encodeURIComponent(fileName)}`, "_blank");
    return;
  }
  // Office files can't open in the browser: on another PC they are downloaded instead
  const isServerPc = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (!isServerPc) return downloadFile(fileName);

  const res = await fetch("/api/open", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folder: currentFolder, file: fileName }),
  });
  if (!res.ok) alert("Could not open the file. Check that it still exists in the folder.");
}

// ---------- Download / delete file ----------
function downloadFile(fileName) {
  const a = document.createElement("a");
  a.href = `/api/download?folder=${encodeURIComponent(currentFolder)}&file=${encodeURIComponent(fileName)}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function deleteFile(fileName) {
  const ok = confirm(
    `Delete "${fileName}"?\n\nThe file will be moved to Documents/.trash, so you can restore it later if needed.`
  );
  if (!ok) return;

  const res = await fetch(
    `/api/files?folder=${encodeURIComponent(currentFolder)}&file=${encodeURIComponent(fileName)}`,
    { method: "DELETE" }
  );
  const data = await res.json();
  if (!res.ok) return showToast(data.error || "Could not delete the file.", true);

  showToast(`Deleted ${fileName}`);
  selectFolder(currentFolder);
}

// ---------- Import files ----------
const uploadBtn = document.getElementById("uploadBtn");
const fileInput = document.getElementById("fileInput");
const toastBox = document.getElementById("toast");
let toastTimer;

function showToast(message, isError = false, keep = false) {
  clearTimeout(toastTimer);
  toastBox.textContent = message;
  toastBox.className = "toast" + (isError ? " error" : "");
  toastBox.hidden = false;
  if (!keep) toastTimer = setTimeout(() => (toastBox.hidden = true), 4000);
}

async function uploadFiles(fileList) {
  const folder = currentFolder;
  if (!folder) return showToast("Select or add a project first.", true);

  const files = Array.from(fileList);
  if (files.length === 0) return;

  let done = 0;
  let failed = 0;
  uploadBtn.disabled = true;

  for (const f of files) {
    showToast(`Uploading ${done + failed + 1} of ${files.length}: ${f.name}`, false, true);
    try {
      const res = await fetch(
        `/api/upload?folder=${encodeURIComponent(folder)}&name=${encodeURIComponent(f.name)}`,
        { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f }
      );
      res.ok ? done++ : failed++;
    } catch {
      failed++;
    }
  }

  uploadBtn.disabled = false;
  showToast(
    failed ? `${done} uploaded, ${failed} failed.` : `${done} file${done === 1 ? "" : "s"} imported.`,
    failed > 0
  );
  if (currentFolder === folder) selectFolder(folder);
}

uploadBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  uploadFiles(fileInput.files);
  fileInput.value = "";
});

// drag & drop files anywhere on the right side
const dropZone = document.querySelector(".content");
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragging");
});
dropZone.addEventListener("dragleave", (e) => {
  if (e.target === dropZone) dropZone.classList.remove("dragging");
});
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragging");
  uploadFiles(e.dataTransfer.files);
});

// ---------- Search ----------
searchBox.addEventListener("input", () => {
  const q = searchBox.value.trim().toLowerCase();
  renderFiles(currentFiles.filter((f) => f.name.toLowerCase().includes(q)));
});

loadFolders();