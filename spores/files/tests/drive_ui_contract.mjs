// Static contract checks for the Files web surface. These run without a host;
// the browser E2E in drive_e2e.mjs verifies the live VFS behavior.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const html = readFileSync(join(root, 'web/drive.html'), 'utf8');
const js = readFileSync(join(root, 'web/drive.js'), 'utf8');
const css = readFileSync(join(root, 'web/drive.css'), 'utf8');
const manifest = readFileSync(join(root, 'spore.toml'), 'utf8');
const problems = [];
const require = (condition, message) => { if (!condition) problems.push(message); };

for (const ref of [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1])) {
  if (ref.startsWith('http') || ref.startsWith('#') || ref.startsWith('/api/')) continue;
  const path = ref.startsWith('/') ? join(root, 'web', ref) : join(root, 'web', ref);
  require(existsSync(path), `missing static asset: ${ref}`);
}
for (const id of ['list-rows', 'grid-view', 'search', 'new-folder', 'upload-button', 'upload-folder', 'folder-input', 'organize-button', 'modal', 'preview-dialog', 'transfer-dialog', 'organize-dialog', 'transfer-policy']) {
  require(html.includes(`id="${id}"`), `missing UI id: ${id}`);
}
for (const endpoint of ['desktops', 'list', 'read', 'raw', 'write', 'mkdir', 'rename', 'batch']) {
  require(js.includes(`request('${endpoint}'`) || js.includes(`apiUrl('${endpoint}'`), `missing API endpoint: ${endpoint}`);
}
for (const unsupported of ['share', 'starred', 'trash', 'version history']) {
  require(!new RegExp(`id=["'][^"']*${unsupported}`, 'i').test(html), `rendered an unsupported ${unsupported} control`);
}
require(manifest.includes('entry = "web/drive.html"'), 'manifest does not point at the Drive surface');
require(manifest.includes('"soil:vfs-mut"'), 'manifest does not declare the required mutation grant');
require(css.includes('prefers-reduced-motion'), 'missing reduced-motion handling');
require(js.includes('upload.onprogress'), 'missing upload progress handling');
require(js.includes('webkitGetAsEntry'), 'missing recursive directory drop handling');
require(html.includes('webkitdirectory'), 'missing directory picker');
require(js.includes('retryUpload'), 'missing per-file retry');
require(js.includes('checkedEntries') && js.includes('row-check'), 'missing multi-select selection');
require(js.includes('parseOrganize') && js.includes('runBatch'), 'missing organization planner/batch');
require(js.includes("policy: 'keep-both'"), 'missing explicit keep-both conflict policy');
require(js.includes('undoLastBatch'), 'missing move undo');
require(css.includes('grid-template-columns: 24px minmax(0, 1fr) 116px 124px 36px'), 'row and header must use the same five-column geometry');
require(css.includes('min-height: 42px'), 'list rows must keep the compact 36-44px target');
require(!css.includes('.row-check { width: 16px; height: 16px; margin: 0 .35rem'), 'row checkbox must not add a second horizontal offset');
require(html.includes('class="head-check"') && html.includes('class="head-size"') && html.includes('class="head-date"'), 'header must expose the checkbox, size and modified columns');
require(js.includes("event.target.closest('.row-check')"), 'row keyboard handling must not swallow checkbox Space');
require(js.includes("method: 'POST'") && js.includes("xhr.open('PUT'"), 'missing real mutation methods');
require(js.includes('renderTranscriptPreview') && js.includes('Open in Scribe'), 'missing Scribe transcript rich preview and open link');
require(js.includes('transcriptSpeaker') && js.includes('tp-turn'), 'missing transcript speaker/timestamp rendering');
require(js.includes('MODEL_FORMATS') && js.includes("'step'") && js.includes("'dxf'") && js.includes("'svg'") && js.includes('modelViewerUrl'), 'missing model format detection/viewer URL');
require(js.includes('Open in Model Viewer') && js.includes('renderModelPreview') && js.includes('modelThumbnail'), 'missing model open action/thumbnail/preview');
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('drive contract: ok');
