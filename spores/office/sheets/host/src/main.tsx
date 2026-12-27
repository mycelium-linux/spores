// The host shell is deliberately small: it owns VFS open/save and version
// fencing around the pinned IronCalc workbook component. The workbook engine,
// formatting, formulas and XLSX codec remain upstream.
import { StrictMode, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
// init MUST come from @ironcalc/workbook, not @ironcalc/wasm-xlsx: the
// workbook init also initializes its internal i18next instance. Bypassing
// it leaves useTranslation() suspended forever (loading DOM kept, no error).
import { IronCalc, init } from "@ironcalc/workbook";
import "@ironcalc/workbook/style.css";
import { Model } from "@ironcalc/wasm-xlsx";
import "./style.css";

type Entry = { relative?: string; path: string; version: number };
type List = { entries?: Entry[] };

const DEFAULT_FILE = new URLSearchParams(location.search).get("file") || "benign.xlsx";

async function list(): Promise<List> {
  const response = await fetch("/api/vfs/list?path=");
  if (!response.ok) throw new Error(`VFS list failed: ${response.status}`);
  return response.json();
}

async function openBytes(path: string): Promise<Uint8Array> {
  const response = await fetch(`/api/vfs/raw?path=${encodeURIComponent(path)}`);
  if (!response.ok) throw new Error(`VFS open failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function versionOf(path: string): Promise<number | null> {
  const body = await list();
  const entry = (body.entries || []).find((item) => item.relative === path || item.path.endsWith(`/${path}`));
  return entry ? entry.version : null;
}

async function saveBytes(path: string, bytes: Uint8Array, expectedVersion: number) {
  const response = await fetch(
    `/api/vfs/write?path=${encodeURIComponent(path)}&expected_version=${expectedVersion}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      body: bytes,
    },
  );
  if (!response.ok) throw new Error(`VFS save failed: ${response.status} ${await response.text()}`);
  return response.json();
}

function App() {
  const [path, setPath] = useState(DEFAULT_FILE);
  const [model, setModel] = useState<Model | null>(null);
  const [status, setStatus] = useState("Loading IronCalc…");
  const [version, setVersion] = useState<number | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const workbookRef = useRef(null);

  async function open(next: string) {
    try {
      setStatus(`Opening ${next}…`);
      const [bytes, openedVersion, listing] = await Promise.all([openBytes(next), versionOf(next), list()]);
      const nextModel = Model.fromXlsx(bytes, next, "en", "UTC", "en");
      setPath(next);
      setVersion(openedVersion);
      setFiles((listing.entries || []).filter((item) => item.path.endsWith(".xlsx")).map((item) => item.relative || item.path));
      setModel(nextModel);
      window.history.replaceState(null, "", `?file=${encodeURIComponent(next)}`);
      setStatus(`Opened ${next}`);
    } catch (error) {
      setStatus(String((error as Error).message || error));
    }
  }

  useEffect(() => {
    init().then(() => open(DEFAULT_FILE)).catch((error) => setStatus(String(error)));
  }, []);

  async function save() {
    if (!model) return;
    try {
      setStatus("Saving…");
      const saved = await saveBytes(path, model.toXlsx(), version as number);
      setVersion(saved.version);
      setStatus(`Saved ${path} · v${saved.version}`);
    } catch (error) {
      setStatus(String((error as Error).message || error));
    }
  }

  if (!model) return <div className="host-loading">{status}</div>;

  return (
    <div className="host-shell">
      <header className="host-bar">
        <span className="host-brand">Sheets</span>
        <select value={path} onChange={(event) => open(event.target.value)} aria-label="Open workbook">
          {files.length === 0 ? <option value={path}>{path}</option> : files.map((file) => <option key={file} value={file}>{file}</option>)}
        </select>
        <span className="host-status">{status}</span>
        <button type="button" onClick={save}>Save</button>
      </header>
      <div className="host-workbook">
        <Suspense fallback={<div className="host-loading">{status}</div>}>
          <IronCalc ref={workbookRef} model={model as never} />
        </Suspense>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
