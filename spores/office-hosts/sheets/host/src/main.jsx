import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { IronCalc, Model, init } from "@ironcalc/workbook";
import "@ironcalc/workbook/style.css";
import "./host.css";

const params = new URLSearchParams(location.search);
const initialFile = params.get("file") || "benign.xlsx";

async function vfsList() {
  const response = await fetch("/api/vfs/list?path=");
  if (!response.ok) throw new Error(`VFS list failed: ${response.status}`);
  return response.json();
}

async function vfsRead(file) {
  const response = await fetch(`/api/vfs/raw?path=${encodeURIComponent(file)}`);
  if (!response.ok) throw new Error(`VFS open failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function vfsVersion(file) {
  const list = await vfsList();
  const entry = (list.entries || []).find((item) => item.relative === file || item.path.endsWith(`/${file}`));
  return entry ? entry.version : null;
}

async function vfsWrite(file, bytes, expectedVersion) {
  const response = await fetch(
    `/api/vfs/write?path=${encodeURIComponent(file)}&expected_version=${expectedVersion}`,
    { method: "PUT", headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, body: bytes },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`VFS save failed: ${response.status} ${text}`);
  }
  return response.json();
}

function App() {
  const [file, setFile] = useState(initialFile);
  const [model, setModel] = useState(null);
  const [status, setStatus] = useState("Loading IronCalc…");
  const [version, setVersion] = useState(null);
  const [files, setFiles] = useState([]);
  const calcRef = useRef(null);

  async function open(nextFile) {
    try {
      setStatus(`Opening ${nextFile}…`);
      const [bytes, nextVersion, list] = await Promise.all([vfsRead(nextFile), vfsVersion(nextFile), vfsList()]);
      const opened = Model.fromXlsx(bytes, nextFile, "en", "UTC", "en");
      setFile(nextFile);
      setVersion(nextVersion);
      setFiles((list.entries || []).filter((entry) => entry.relative.endsWith(".xlsx")).map((entry) => entry.relative));
      setModel(opened);
      window.history.replaceState(null, "", `?file=${encodeURIComponent(nextFile)}`);
      setStatus(`Opened ${nextFile}`);
    } catch (error) {
      console.error(error);
      setStatus(String(error.message || error));
    }
  }

  useEffect(() => {
    init().then(() => open(initialFile)).catch((error) => setStatus(String(error)));
  }, []);

  async function save() {
    if (!model) return;
    try {
      setStatus("Saving…");
      const bytes = model.toXlsx();
      const saved = await vfsWrite(file, bytes, version);
      setVersion(saved.version);
      setStatus(`Saved ${file} · v${saved.version}`);
    } catch (error) {
      console.error(error);
      setStatus(String(error.message || error));
    }
  }

  async function choose(event) {
    const next = event.target.value;
    if (next && next !== file) await open(next);
  }

  if (!model) return <div className="host-loading">{status}</div>;

  return (
    <div className="host-shell">
      <header className="host-bar">
        <span className="host-brand">Sheets</span>
        <select value={file} onChange={choose} aria-label="Open workbook">
          {files.length === 0 ? <option value={file}>{file}</option> : files.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <span className="host-status">{status}</span>
        <button type="button" onClick={save}>Save</button>
      </header>
      <div className="host-workbook">
        <IronCalc ref={calcRef} model={model} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
