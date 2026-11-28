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
for (const id of ['list-rows', 'grid-view', 'search', 'new-folder', 'upload-button', 'modal', 'preview-dialog']) {
  require(html.includes(`id="${id}"`), `missing UI id: ${id}`);
}
for (const endpoint of ['desktops', 'list', 'read', 'raw', 'write', 'mkdir', 'rename']) {
  require(js.includes(`request('${endpoint}'`) || js.includes(`apiUrl('${endpoint}'`), `missing API endpoint: ${endpoint}`);
}
for (const unsupported of ['share', 'starred', 'trash', 'version history']) {
  require(!new RegExp(`id=["'][^"']*${unsupported}`, 'i').test(html), `rendered an unsupported ${unsupported} control`);
}
require(manifest.includes('entry = "web/drive.html"'), 'manifest does not point at the Drive surface');
require(manifest.includes('"soil:vfs-mut"'), 'manifest does not declare the required mutation grant');
require(css.includes('prefers-reduced-motion'), 'missing reduced-motion handling');
require(js.includes('upload.onprogress'), 'missing upload progress handling');
require(js.includes("method: 'POST'") && js.includes("xhr.open('PUT'"), 'missing real mutation methods');
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('drive contract: ok');
