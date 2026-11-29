import { writeFileSync, readFileSync } from 'node:fs';
// Requires geckodriver on 127.0.0.1:4444 and a fresh synthetic VFS.
const base='http://127.0.0.1:4444';
const page=(process.env.FILES_UI_URL || 'http://127.0.0.1:8813/').replace(/\/?$/, '/');
const caps={capabilities:{alwaysMatch:{browserName:'firefox','moz:firefoxOptions':{args:['-headless']}}}};
const create=await fetch(base+'/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(caps)});
const created=await create.json();
if(!created.value?.sessionId) { console.error('session failed',created); process.exit(1); }
const sid=created.value.sessionId;
const cmd=async(path,method='GET',body)=>{const r=await fetch(`${base}/session/${sid}${path}`,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined}); const v=await r.json(); if(v.value?.error) throw new Error(`${path}: ${v.value.error}`); return v.value};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const exec=async(script,args=[])=>cmd('/execute/sync','POST',{script,args});
const waitFor=async(script,args=[],timeout=5000)=>{const start=Date.now(); while(Date.now()-start<timeout){try{const value=await exec(script,args); if(value) return value;}catch{} await sleep(120);} throw new Error('timeout: '+script)};
const text=async()=>exec('return document.body.innerText');
const shot=async(path)=>writeFileSync(path,Buffer.from(await cmd('/screenshot'),'base64'));
const keys=(el,value)=>{const id=typeof el==='string'?el:el['element-6066-11e4-a52e-4f735466cecf']; return cmd(`/element/${id}/value`,'POST',{text:value,value:[...value]});};
const element=async(css)=>cmd('/element','POST',{using:'css selector',value:css});
const click=async(css)=>{const el=await element(css); await cmd(`/element/${el['element-6066-11e4-a52e-4f735466cecf']}/click`,'POST',{})};
const goto=async(url)=>{await cmd('/url','POST',{url}); await sleep(700)};
const assert=(ok,msg)=>{if(!ok) throw new Error(msg); console.log('ok -',msg)};

const geometry = async () => exec(`
  const rect = (el) => { const r = el.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,scrollW:el.scrollWidth,clientW:el.clientWidth}; };
  const head = [...document.querySelectorAll('.list-head span')].filter((el) => el.offsetWidth || el.offsetHeight).map(rect);
  const rows = [...document.querySelectorAll('#list-rows .row')].slice(0, 8).map((row) => ({
    row: rect(row), check: rect(row.querySelector('.row-check')), main: rect(row.querySelector('.row-main')),
    name: rect(row.querySelector('.row-name')), size: rect(row.querySelector('.row-size')),
    date: rect(row.querySelector('.row-date')), menu: rect(row.querySelector('.row-menu')),
    nameText: row.querySelector('.row-name')?.textContent, dateText: row.querySelector('.row-date')?.textContent
  }));
  return {bodyOverflow: document.documentElement.scrollWidth > innerWidth, head, rows};
`);

await cmd('/window/rect','POST',{width:1440,height:1000});
await goto(page+'?desktop=personal');
await waitFor("return document.querySelectorAll('#list-rows .row').length");
let body=await text();
assert(body.includes('Documents') && body.includes('Photos') && body.includes('Projects'), 'root shows real folders');
assert(!body.includes('desktop.json'), 'root metadata is hidden from the browser list');
assert(body.includes('Personal Workspace') && body.includes('FPL'), 'desktop sidebar came from the VFS');
let layout = await geometry();
assert(!layout.bodyOverflow, 'wide Files page has no horizontal overflow');
assert(layout.rows.length > 0 && layout.rows.every((r) => r.row.h >= 36 && r.row.h <= 44), 'wide rows stay in the 36-44px band');
assert(layout.rows.every((r) => Math.abs(r.check.y + r.check.h / 2 - (r.row.y + r.row.h / 2)) < 2), 'checkbox is vertically centered on the row');
assert(layout.rows.every((r) => Math.abs(r.menu.y + r.menu.h / 2 - (r.row.y + r.row.h / 2)) < 2 && r.menu.right <= r.row.right), 'overflow menu stays on the row at the right edge');
assert(layout.rows.every((r) => r.main.x > r.check.right && r.main.x < r.size.x && r.size.x < r.date.x && r.date.x < r.menu.x), 'row columns run checkbox, name, size, modified, menu');
assert(layout.rows.every((r) => r.name.scrollW <= r.name.clientW && r.date.scrollW <= r.date.clientW), 'wide rows do not clip names or dates');
assert(layout.head.length === 5 && layout.head[1].x <= layout.rows[0].name.x && Math.abs(layout.head[2].x - layout.rows[0].size.x) < 2 && Math.abs(layout.head[3].x - layout.rows[0].date.x) < 2, 'size and modified headers align with their columns');
if (await exec('return document.documentElement.scrollHeight > innerHeight')) {
  await exec('window.scrollTo(0, 420)');
  await sleep(150);
  const stickyTop = await exec("return document.querySelector('.list-head').getBoundingClientRect().top");
  assert(stickyTop >= 63 && stickyTop <= 65, 'list header stays sticky below the top bar');
  await exec('window.scrollTo(0, 0)');
}
await shot('/tmp/files-ui-e2e-root.png');

// Open a folder via the UI and use the breadcrumb.
await click('#list-rows .row[data-relative="Documents"] .row-main');
await waitFor("return document.querySelector('#selection-bar').innerText.includes('Documents')");
await exec("[...document.querySelectorAll('#selection-actions button')].find(b=>b.textContent.includes('Open'))?.click()");
await waitFor("return document.querySelector('#crumbs').innerText.includes('Documents')");
await sleep(300);
body=await text();
assert(body.includes('notes.md') && body.includes('Invoices'), 'folder listing is immediate children');
await shot('/tmp/files-ui-e2e-documents.png');
await exec("document.querySelector('#crumbs .crumb:not(.current)').click()");
await waitFor("return document.querySelector('#crumbs').innerText.trim() === 'My files'");

// Empty state is an honest state, not a blank pane.
await waitFor("return document.querySelector('#list-rows .row[data-relative=\"EmptyFolder\"]')");
await click('#list-rows .row[data-relative="EmptyFolder"] .row-main');
await waitFor("return document.querySelector('#selection-bar').innerText.includes('EmptyFolder')");
await exec("[...document.querySelectorAll('#selection-actions button')].find(b=>b.textContent.includes('Open'))?.click()");
await waitFor("return document.querySelector('#empty') && !document.querySelector('#empty').hidden && document.body.innerText.includes('This folder is empty')");
assert(true, 'empty folder uses the empty state');
await exec("document.querySelector('#crumbs .crumb:not(.current)').click()");
await waitFor("return document.querySelector('#crumbs').innerText.trim() === 'My files'");

// Keyboard: focus a row, Enter opens it through the same action path.
await waitFor("return document.querySelector('#list-rows .row[data-relative=\"Projects\"]')");
await exec("const row=document.querySelector('#list-rows .row[data-relative=\"Projects\"]'); row.focus(); row.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));");
await waitFor("return document.querySelector('#crumbs').innerText.includes('Projects')");
await exec("document.querySelector('#crumbs .crumb:not(.current)').click()");
await waitFor("return document.querySelector('#crumbs').innerText.trim() === 'My files'");

// Search, clear, grid view.
await exec("const i=document.querySelector('#search'); i.value='documents'; i.dispatchEvent(new Event('input',{bubbles:true}));");
await waitFor("return document.querySelectorAll('#list-rows .row').length === 1");
assert((await text()).includes('Documents'), 'search filters the current folder');
await exec("const i=document.querySelector('#search'); i.value=''; i.dispatchEvent(new Event('input',{bubbles:true}));");
await click('#view-grid');
await waitFor("return !document.querySelector('#grid-view').hidden && document.querySelectorAll('#grid-view .card').length > 0");
await shot('/tmp/files-ui-e2e-grid.png');
await click('#view-list');

// New folder.
await click('#new-folder');
await waitFor("return document.querySelector('#modal').open");
await exec("const i=document.querySelector('#modal-input'); i.value='Launch Notes'; i.dispatchEvent(new Event('input',{bubbles:true}));");
await click('#modal-submit');
await waitFor("return [...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='Launch Notes')");
assert((await text()).includes('Launch Notes'), 'new folder was created through the VFS');

// A folder exposes only real host actions; folder rename/move is a gap, not a fake button.
await click('#list-rows .row[data-relative="Launch Notes"] .row-menu');
await waitFor("return !document.querySelector('#menu').hidden");
const folderMenu = await exec("return document.querySelector('#menu').innerText");
assert(folderMenu.includes('Folder rename and move are not enabled') && !folderMenu.includes('Rename'), 'folder rename/move is recorded as unavailable, not faked');
await exec("document.body.click()");

// Upload a file with the real hidden file input.
const uploadPath=process.env.FILES_UI_UPLOAD || '/tmp/files-ui-upload.txt';
writeFileSync(uploadPath,'uploaded from the browser E2E\n');
await click('#upload-button');
// The file chooser is native; sendKeys is the WebDriver-supported path.
const fileInput=await element('#file-input');
await keys(fileInput,uploadPath);
await waitFor("return [...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='files-ui-upload.txt')",[],8000);
assert((await text()).includes('files-ui-upload.txt'), 'upload wrote through /api/vfs/write');

// Rename the uploaded file through the real VFS rename endpoint.
await click('#list-rows .row[data-relative="files-ui-upload.txt"] .row-menu');
await waitFor("return !document.querySelector('#menu').hidden");
await exec("[...document.querySelectorAll('#menu button')].find(b=>b.textContent.includes('Rename'))?.click()");
await waitFor("return document.querySelector('#modal').open");
await exec("const i=document.querySelector('#modal-input'); i.value='renamed-upload.txt'; i.dispatchEvent(new Event('input',{bubbles:true}));");
await click('#modal-submit');
await waitFor("return [...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='renamed-upload.txt')");
assert((await text()).includes('renamed-upload.txt'), 'file rename wrote through the VFS');

// Preview a text file.
await click('#list-rows .row[data-relative="renamed-upload.txt"] .row-menu');
await waitFor("return !document.querySelector('#menu').hidden");
await exec("[...document.querySelectorAll('#menu button')].find(b=>b.textContent.includes('Preview'))?.click()");
await waitFor("return document.querySelector('#preview-dialog').open");
await waitFor("return document.querySelector('#preview-body pre')?.textContent.includes('uploaded from')");
assert((await exec("return document.querySelector('#preview-body pre').textContent")).includes('uploaded from'), 'text preview reads the real VFS bytes');
await shot('/tmp/files-ui-e2e-preview.png');
await click('#preview-close');

// Move uploaded file into Projects (file move via rename; folders are not offered).
await click('#list-rows .row[data-relative="renamed-upload.txt"] .row-menu');
await waitFor("return !document.querySelector('#menu').hidden");
await exec("[...document.querySelectorAll('#menu button')].find(b=>b.textContent.includes('Move'))?.click()");
await waitFor("return document.querySelector('#transfer-dialog').open");
await exec("const i=document.querySelector('#transfer-destination'); i.value='Projects'; i.dispatchEvent(new Event('input',{bubbles:true}));");
await click('#transfer-submit');
await waitFor("return ![...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='renamed-upload.txt')");
assert(true, 'file move removed the row from the source folder');
await goto(page+'?desktop=personal&path=Projects');
await waitFor("return [...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='renamed-upload.txt')");
assert(true, 'moved file is present in destination folder');

// Multi-select and a bulk copy with keep-both conflict policy.
await exec("for (const name of ['hello.txt','renamed-upload.txt']) { const row=document.querySelector(`#list-rows .row[data-relative=\"Projects/${name}\"]`); row?.querySelector('.row-check')?.click(); }");
await waitFor("return document.querySelector('#selection-bar').innerText.includes('2 items selected')");
await exec("[...document.querySelectorAll('#selection-actions button')].find(b=>b.textContent.includes('Copy'))?.click()");
await waitFor("return document.querySelector('#transfer-dialog').open");
await exec("const i=document.querySelector('#transfer-destination'); i.value='Documents'; i.dispatchEvent(new Event('input',{bubbles:true})); const p=document.querySelector('#transfer-policy'); p.value='keep-both'; p.dispatchEvent(new Event('change',{bubbles:true}));");
await click('#transfer-submit');
await waitFor("return !document.querySelector('#transfer-dialog').open");
await goto(page+'?desktop=personal&path=Documents');
await waitFor("return [...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='hello.txt')");
assert(true, 'bulk copy wrote through the batch endpoint');

// The natural-language organizer must preview before it applies.
await click('#organize-button');
await waitFor("return document.querySelector('#organize-dialog').open");
await exec("const i=document.querySelector('#organize-request'); i.value='tidy by type'; i.dispatchEvent(new Event('input',{bubbles:true}));");
await click('#organize-plan');
await waitFor("return !document.querySelector('#organize-preview').hidden && document.querySelectorAll('#organize-preview .organize-item').length > 0");
assert((await exec("return document.querySelector('#organize-preview').innerText")).includes('Documents'), 'organizer preview names the destination');
await click('#organize-close');

// Photo preview and cross-Desktop switch.
await goto(page+'?desktop=personal&path=Photos');
await waitFor("return document.querySelectorAll('#list-rows .row').length");
await click('#list-rows .row[data-relative="Photos/sunrise.png"] .row-menu');
await waitFor("return !document.querySelector('#menu').hidden");
await exec("[...document.querySelectorAll('#menu button')].find(b=>b.textContent.includes('Preview'))?.click()");
await waitFor("return document.querySelector('#preview-dialog').open && document.querySelector('#preview-body img')");
assert(true, 'image preview loads from the authorized raw endpoint');
await shot('/tmp/files-ui-e2e-image.png');
await click('#preview-close');
await click('.desktop-item[data-desktop="fpl"]');
await waitFor("return document.querySelector('#crumbs').innerText.trim() === 'My files' && [...document.querySelectorAll('#list-rows .row-name')].some(n=>n.textContent==='Strategy')");
body=await text();
assert(body.includes('Strategy') && !body.includes('Documents'), 'Desktop switch scopes the listing to FPL');

// Raw download is an authorized read, not a public link; path escape is rejected.
const raw = await fetch(new URL('/api/vfs/raw?desktop=personal&path=Projects/hello.txt', page));
assert(raw.ok && (await raw.text()).includes('synthetic workspace'), 'download raw endpoint returns the file bytes');
const escaped = await fetch(new URL('/api/vfs/list?desktop=personal&path=../fpl', page));
assert(escaped.status === 400, 'cross-Desktop path escape is rejected');
const noDesktop = await fetch(new URL('/api/vfs/list?path=', page));
assert(noDesktop.status === 400, 'missing Desktop is rejected');

// Mobile layout and screenshot.
await cmd('/window/rect','POST',{width:390,height:844});
await goto(page+'?desktop=personal&path=Projects');
await waitFor("return document.querySelectorAll('#list-rows .row').length");
layout = await geometry();
assert(!layout.bodyOverflow, 'narrow Files page has no horizontal overflow');
assert(layout.rows.every((r) => r.row.h >= 36 && r.row.h <= 44), 'narrow rows stay in the 36-44px band');
assert(layout.rows.every((r) => r.menu.right <= r.row.right && r.menu.x > r.main.x), 'narrow overflow menu stays right of the name');
await shot('/tmp/files-ui-e2e-mobile.png');
assert((await exec("return getComputedStyle(document.querySelector('#sidebar')).position")) === 'fixed', 'mobile sidebar is off-canvas');

console.log('E2E OK');
writeFileSync('/tmp/files-ui-e2e-session.txt',sid);
await fetch(`${base}/session/${sid}`, { method: 'DELETE' });
