(function () {
  "use strict";

  const GRID_ROWS = 18;
  const GRID_COLS = 8;
  const state = {
    desktop: "",
    current: null,
    saveTimer: null,
    sheetTimers: new Map(),
    grid: null,
    mode: "write",
  };

  const $ = (selector) => document.querySelector(selector);
  const statusEl = $("#status");
  const THEME_KEY = "mycelium.docs.theme";

  function preferredTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const button = $("#theme-toggle");
    if (button) button.textContent = theme === "dark" ? "☼" : "◐";
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = "status" + (kind ? " " + kind : "");
  }

  async function api(path, options) {
    const init = Object.assign({ method: "GET" }, options || {});
    const headers = Object.assign({}, init.headers || {});
    if (state.desktop) headers["X-Fungos-Desktop"] = state.desktop;
    if (init.body && typeof init.body !== "string") {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(init.body);
    }
    init.headers = headers;
    const response = await fetch(path, init);
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) { body = { error: text }; }
    if (!response.ok) {
      const error = new Error(body && body.error ? body.error : "request failed");
      error.status = response.status;
      error.body = body;
      throw error;
    }
    return body;
  }

  async function boot() {
    applyTheme(preferredTheme());
    try {
      const config = await api("/api/config");
      state.desktop = config.desktop || "";
      $("#desktop-label").textContent = state.desktop || "no desktop scope";
      await loadList();
      const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
      if (hash) await openDoc(hash);
    } catch (error) {
      setStatus("Unavailable", "err");
      console.error(error);
    }
  }

  async function loadList() {
    const payload = await api("/api/docs");
    const list = $("#doc-list");
    list.replaceChildren();
    for (const doc of payload.documents || []) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.id = doc.id;
      button.setAttribute("aria-current", state.current && state.current.id === doc.id ? "true" : "false");
      const title = document.createElement("strong");
      title.textContent = doc.title || "Untitled document";
      const meta = document.createElement("span");
      meta.textContent = doc.error ? "needs attention" : shortId(doc.id);
      button.append(title, meta);
      button.addEventListener("click", () => openDoc(doc.id));
      list.append(button);
    }
    if (!(payload.documents || []).length) {
      const note = document.createElement("p");
      note.className = "empty-list";
      note.textContent = "No documents yet. Start with the revenue tracker.";
      list.append(note);
    }
  }

  function shortId(id) {
    return id.length > 18 ? id.slice(0, 9) + "…" + id.slice(-5) : id;
  }

  async function openDoc(id) {
    try {
      const doc = await api("/api/docs/" + encodeURIComponent(id));
      state.current = doc;
      state.grid = null;
      state.mode = "write";
      history.replaceState(null, "", "#" + encodeURIComponent(doc.id));
      renderDoc(doc);
      await loadList();
      setStatus("Saved " + shortId(doc.content_id), "ok");
    } catch (error) {
      setStatus(error.status === 404 ? "Not found" : "Open failed", "err");
      console.error(error);
    }
  }

  function setMode(mode) {
    if (mode !== "write" && mode !== "markdown") return;
    if (state.mode === "markdown" && mode === "write" && state.current) {
      const parsed = markdownToBlocks($("#markdown-editor").value, state.current.blocks || []);
      if (parsed) {
        state.current.blocks = parsed;
        scheduleDocSave();
      }
    }
    state.mode = mode;
    if (state.current) renderDoc(state.current);
  }

  function updateModeButtons() {
    $("#mode-write").setAttribute("aria-pressed", state.mode === "write" ? "true" : "false");
    $("#mode-markdown").setAttribute("aria-pressed", state.mode === "markdown" ? "true" : "false");
  }

  function renderDoc(doc) {
    $("#empty").hidden = true;
    $("#doc").hidden = false;
    $("#doc-title").textContent = doc.title;
    $("#doc-title-label").textContent = doc.title || "Untitled";
    $("#doc-id").textContent = doc.id;
    updateModeButtons();
    const markdown = $("#markdown-editor");
    const blocks = $("#blocks");
    if (state.mode === "markdown") {
      blocks.hidden = true;
      markdown.hidden = false;
      markdown.value = docToMarkdown(doc);
      return;
    }
    markdown.hidden = true;
    blocks.hidden = false;
    blocks.replaceChildren();
    for (const block of doc.blocks || []) blocks.append(renderBlock(block));
    if (!doc.blocks || !doc.blocks.length) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "This document has no blocks yet.";
      blocks.append(note);
    }
  }

  function blockId(type) {
    return type + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6);
  }

  function renderBlock(block) {
    if (block.type === "sheet") return renderSheetBlock(block);
    const wrapper = document.createElement("div");
    wrapper.className = "block";
    wrapper.dataset.kind = block.type;
    wrapper.dataset.blockId = block.id;
    const text = document.createElement("div");
    text.className = "text";
    text.contentEditable = "true";
    text.spellcheck = false;
    text.dataset.placeholder = block.type === "heading" ? "Heading" : "Write something…";
    text.textContent = block.text || "";
    text.addEventListener("input", () => {
      const target = (state.current.blocks || []).find((item) => item.id === block.id);
      if (!target) return;
      target.text = text.textContent || "";
      scheduleDocSave();
    });
    const tag = document.createElement("span");
    tag.className = "block-tag";
    tag.textContent = block.type === "heading" ? "H" + (block.level || 1) : "P";
    wrapper.append(text, tag);
    return wrapper;
  }

  function renderSheetBlock(block) {
    const workbook = (state.current.sheets || {})[block.sheet_ref];
    const wrapper = document.createElement("section");
    wrapper.className = "block sheet-block";
    wrapper.dataset.kind = "sheet";
    wrapper.dataset.blockId = block.id;
    wrapper.dataset.sheetRef = block.sheet_ref;

    const head = document.createElement("div");
    head.className = "sheet-head";
    const title = document.createElement("span");
    title.className = "sheet-title";
    title.textContent = (workbook && workbook.title) || block.title || "Sheet";
    const ref = document.createElement("span");
    ref.className = "sheet-ref";
    ref.textContent = block.sheet_ref;
    head.append(title, ref);

    if (!workbook) {
      const error = document.createElement("p");
      error.className = "muted";
      error.style.padding = "12px";
      error.textContent = "This workbook reference could not be loaded.";
      wrapper.append(head, error);
      return wrapper;
    }

    const tools = document.createElement("div");
    tools.className = "sheet-tools";
    const cellName = document.createElement("span");
    cellName.className = "cell-name";
    cellName.textContent = "A1";
    const formula = document.createElement("input");
    formula.className = "formula-input";
    formula.type = "text";
    formula.spellcheck = false;
    formula.setAttribute("aria-label", "Formula bar");
    formula.placeholder = "Select a cell to edit its value";
    const hint = document.createElement("span");
    hint.className = "sheet-hint";
    hint.textContent = "⇧ click range · ⌘C/⌘V TSV · ⏎/Tab move";
    tools.append(cellName, formula, hint);
    wrapper._formula = formula;
    wrapper._cellName = cellName;

    const cells = workbook.cells || {};
    const values = workbook.values || {};
    let maxRow = GRID_ROWS;
    let maxCol = GRID_COLS;
    for (const address of Object.keys(cells)) {
      const match = /^([A-Z]+)([0-9]+)$/.exec(address);
      if (!match) continue;
      maxRow = Math.max(maxRow, Number(match[2]));
      maxCol = Math.max(maxCol, columnNumber(match[1]));
    }
    const table = document.createElement("table");
    table.className = "sheet";
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    headerRow.append(th("", "rowno"));
    for (let col = 1; col <= maxCol; col++) headerRow.append(th(columnName(col)));
    thead.append(headerRow);
    table.append(thead);
    const tbody = document.createElement("tbody");
    for (let row = 1; row <= maxRow; row++) {
      const tr = document.createElement("tr");
      const rowHead = document.createElement("td");
      rowHead.className = "rowno";
      rowHead.textContent = String(row);
      tr.append(rowHead);
      for (let col = 1; col <= maxCol; col++) {
        const address = columnName(col) + row;
        const td = document.createElement("td");
        td.dataset.address = address;
        const input = document.createElement("input");
        input.className = "cell-input";
        input.dataset.address = address;
        input.dataset.sheetRef = block.sheet_ref;
        input.value = cells[address] || "";
        input.setAttribute("aria-label", address);
        input.spellcheck = false;
        const value = document.createElement("div");
        value.className = "cell-value" + (typeof values[address] === "string" ? " text" : "");
        value.dataset.valueFor = address;
        value.dataset.sheetRef = block.sheet_ref;
        value.textContent = displayValue(values[address]);
        input.addEventListener("input", () => {
          workbook.cells[address] = input.value;
          if (state.grid && state.grid.sheetRef === block.sheet_ref && state.grid.focus === address) {
            formula.value = input.value;
          }
          scheduleSheetSave(block.sheet_ref, workbook);
        });
        input.addEventListener("focus", () => {
          if (!state.grid || state.grid.sheetRef !== block.sheet_ref || state.grid.focus !== address) {
            selectCell(wrapper, block.sheet_ref, address, false, false);
          }
        });
        input.addEventListener("mousedown", (event) => {
          if (event.shiftKey) {
            event.preventDefault();
            selectCell(wrapper, block.sheet_ref, address, true, true);
          }
        });
        input.addEventListener("keydown", (event) => onCellKeyDown(event, wrapper, block, workbook));
        input.addEventListener("copy", (event) => onCellCopy(event, wrapper, workbook));
        input.addEventListener("paste", (event) => onCellPaste(event, wrapper, block, workbook));
        td.addEventListener("mousedown", (event) => {
          if (event.target !== input) {
            event.preventDefault();
            selectCell(wrapper, block.sheet_ref, address, event.shiftKey, true);
          }
        });
        td.append(input, value);
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(tbody);
    const scroll = document.createElement("div");
    scroll.className = "sheet-wrap";
    scroll.append(table);
    wrapper.append(head, tools, scroll);

    formula.addEventListener("input", () => {
      if (!state.grid || state.grid.sheetRef !== block.sheet_ref) return;
      const address = state.grid.focus;
      workbook.cells[address] = formula.value;
      const input = cellInput(wrapper, address);
      if (input) input.value = formula.value;
      scheduleSheetSave(block.sheet_ref, workbook);
    });

    if (state.grid && state.grid.sheetRef === block.sheet_ref) {
      paintSelection(wrapper);
      syncSheetTools(wrapper, workbook);
    }
    return wrapper;
  }

  function cellInput(wrapper, address) {
    return wrapper.querySelector('.cell-input[data-address="' + address + '"]');
  }

  function cellRect() {
    const grid = state.grid;
    if (!grid) return null;
    const anchor = addressParts(grid.anchor);
    const focus = addressParts(grid.focus);
    if (!anchor || !focus) return null;
    return {
      top: Math.min(anchor.row, focus.row),
      bottom: Math.max(anchor.row, focus.row),
      left: Math.min(anchor.col, focus.col),
      right: Math.max(anchor.col, focus.col),
    };
  }

  function selectCell(wrapper, sheetRef, address, extend, focusInput) {
    if (extend && state.grid && state.grid.sheetRef === sheetRef) {
      state.grid.focus = address;
    } else {
      state.grid = { sheetRef, anchor: address, focus: address };
    }
    paintSelection(wrapper);
    const workbook = state.current.sheets[sheetRef];
    if (workbook) syncSheetTools(wrapper, workbook);
    if (focusInput) {
      const input = cellInput(wrapper, address);
      if (input) input.focus();
    }
  }

  function paintSelection(wrapper) {
    const rect = cellRect();
    const selectedSheet = state.grid && state.grid.sheetRef === wrapper.dataset.sheetRef;
    for (const td of wrapper.querySelectorAll("td[data-address]")) {
      const parts = addressParts(td.dataset.address);
      const inRange = selectedSheet && rect && parts.row >= rect.top && parts.row <= rect.bottom && parts.col >= rect.left && parts.col <= rect.right;
      td.classList.toggle("selected", Boolean(inRange));
      td.classList.toggle("active", Boolean(selectedSheet && parts.row === addressParts(state.grid.focus).row && parts.col === addressParts(state.grid.focus).col));
    }
  }

  function syncSheetTools(wrapper, workbook) {
    if (!state.grid || state.grid.sheetRef !== wrapper.dataset.sheetRef) return;
    const address = state.grid.focus;
    wrapper._cellName.textContent = address;
    wrapper._formula.value = (workbook.cells || {})[address] || "";
  }

  function moveSelection(wrapper, block, workbook, rowDelta, colDelta, extend) {
    if (!state.grid || state.grid.sheetRef !== block.sheet_ref) return;
    const current = addressParts(state.grid.focus);
    if (!current) return;
    const rows = wrapper.querySelectorAll("tbody tr").length;
    const cols = wrapper.querySelectorAll("thead th").length - 1;
    const row = Math.min(Math.max(current.row + rowDelta, 1), rows);
    const col = Math.min(Math.max(current.col + colDelta, 1), cols);
    const address = columnName(col) + row;
    selectCell(wrapper, block.sheet_ref, address, extend, true);
    const input = cellInput(wrapper, address);
    if (input) input.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function onCellKeyDown(event, wrapper, block, workbook) {
    if (event.key === "Enter") {
      event.preventDefault();
      moveSelection(wrapper, block, workbook, event.shiftKey ? -1 : 1, 0, false);
    } else if (event.key === "Tab") {
      event.preventDefault();
      moveSelection(wrapper, block, workbook, 0, event.shiftKey ? -1 : 1, false);
    } else if (event.altKey && event.key.startsWith("Arrow")) {
      event.preventDefault();
      const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
      const move = moves[event.key];
      if (move) moveSelection(wrapper, block, workbook, move[0], move[1], event.shiftKey);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.target.blur();
    }
  }

  function onCellCopy(event, wrapper, workbook) {
    const rect = cellRect();
    if (!rect || !state.grid || state.grid.sheetRef !== wrapper.dataset.sheetRef) return;
    if (rect.top === rect.bottom && rect.left === rect.right) return;
    const lines = [];
    for (let row = rect.top; row <= rect.bottom; row++) {
      const line = [];
      for (let col = rect.left; col <= rect.right; col++) {
        line.push((workbook.cells || {})[columnName(col) + row] || "");
      }
      lines.push(line.join("\t"));
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", lines.join("\n"));
    setStatus("Copied " + (rect.bottom - rect.top + 1) + "×" + (rect.right - rect.left + 1), "ok");
  }

  function onCellPaste(event, wrapper, block, workbook) {
    const rect = cellRect();
    if (!rect || !state.grid || state.grid.sheetRef !== block.sheet_ref) return;
    const text = event.clipboardData.getData("text/plain");
    if (!text.includes("\t") && !text.includes("\n")) return;
    event.preventDefault();
    const rows = text.replace(/\r\n/g, "\n").split("\n");
    const start = { row: rect.top, col: rect.left };
    const rowsCount = wrapper.querySelectorAll("tbody tr").length;
    const colsCount = wrapper.querySelectorAll("thead th").length - 1;
    for (let row = 0; row < rows.length; row++) {
      const cells = rows[row].split("\t");
      for (let col = 0; col < cells.length; col++) {
        const targetRow = start.row + row;
        const targetCol = start.col + col;
        if (targetRow > rowsCount || targetCol > colsCount) continue;
        const address = columnName(targetCol) + targetRow;
        workbook.cells[address] = cells[col];
        const input = cellInput(wrapper, address);
        if (input) input.value = cells[col];
      }
    }
    state.grid.anchor = columnName(start.col) + start.row;
    state.grid.focus = columnName(Math.min(start.col + rows[0].split("\t").length - 1, colsCount)) + Math.min(start.row + rows.length - 1, rowsCount);
    paintSelection(wrapper);
    syncSheetTools(wrapper, workbook);
    scheduleSheetSave(block.sheet_ref, workbook);
    setStatus("Pasted TSV", "ok");
  }

  function addressParts(address) {
    const match = /^([A-Z]+)([0-9]+)$/.exec(address || "");
    if (!match) return null;
    return { row: Number(match[2]), col: columnNumber(match[1]) };
  }

  function docToMarkdown(doc) {
    return (doc.blocks || []).map((block) => {
      if (block.type === "heading") {
        return "#".repeat(Math.min(Math.max(block.level || 1, 1), 6)) + " " + (block.text || "").replace(/\s+/g, " ");
      }
      if (block.type === "sheet") {
        return "```sheet\n" + JSON.stringify({ id: block.id, sheet_ref: block.sheet_ref, title: block.title || "" }) + "\n```";
      }
      return (block.text || "").split("\n").map((line) => /^[#`]/.test(line) ? "\\" + line : line).join("\n");
    }).join("\n\n");
  }

  function markdownToBlocks(markdown, existing) {
    const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
    const blocks = [];
    let paragraph = [];
    let index = 0;
    const previous = (type) => existing[index] && existing[index].type === type ? existing[index] : null;
    const flush = () => {
      if (!paragraph.length) return;
      const text = paragraph.map((line) => line.replace(/^\\([#`])/, "$1")).join("\n").replace(/\s+$/, "");
      const old = previous("paragraph");
      blocks.push({ id: old ? old.id : blockId("paragraph"), type: "paragraph", text });
      index += 1;
      paragraph = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "```sheet") {
        flush();
        const body = [];
        i += 1;
        while (i < lines.length && lines[i].trim() !== "```") body.push(lines[i++]);
        try {
          const meta = JSON.parse(body.join("\n"));
          if (!meta.sheet_ref) throw new Error("missing sheet_ref");
          const old = existing[index] && existing[index].type === "sheet" ? existing[index] : null;
          blocks.push({
            id: meta.id || (old ? old.id : blockId("sheet")),
            type: "sheet",
            sheet_ref: meta.sheet_ref,
            title: meta.title || "Sheet",
          });
          index += 1;
        } catch (_) {
          paragraph.push("```sheet", ...body, "```");
        }
      } else if (/^#{1,6}\s+/.test(line)) {
        flush();
        const match = /^(#{1,6})\s+(.*)$/.exec(line);
        const old = previous("heading");
        blocks.push({ id: old ? old.id : blockId("heading"), type: "heading", level: match[1].length, text: match[2] });
        index += 1;
      } else if (line.trim() === "") {
        flush();
      } else {
        paragraph.push(line);
      }
    }
    flush();
    return blocks;
  }

  function th(text) {
    const cell = document.createElement("th");
    cell.textContent = text;
    return cell;
  }

  function columnNumber(name) {
    let value = 0;
    for (const letter of name) value = value * 26 + (letter.charCodeAt(0) - 64);
    return value;
  }

  function columnName(value) {
    let name = "";
    while (value > 0) {
      const remainder = (value - 1) % 26;
      name = String.fromCharCode(65 + remainder) + name;
      value = Math.floor((value - 1) / 26);
    }
    return name;
  }

  function displayValue(value) {
    if (value === null || value === undefined || value === "") return "";
    if (typeof value === "number") return String(value);
    return String(value);
  }

  function scheduleDocSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => saveDoc(true), 550);
  }

  function scheduleSheetSave(sheetRef, workbook) {
    const previous = state.sheetTimers.get(sheetRef);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => saveSheet(sheetRef, workbook), 350);
    state.sheetTimers.set(sheetRef, timer);
  }

  async function saveDoc(auto) {
    if (!state.current) return;
    clearTimeout(state.saveTimer);
    const doc = state.current;
    const body = {
      base_content_id: doc.content_id,
      doc: {
        schema: "fungos.doc/browser@1",
        id: doc.id,
        title: $("#doc-title").textContent.trim() || "Untitled document",
        blocks: doc.blocks,
        updated_at_ms: doc.updated_at_ms || 0,
      },
    };
    try {
      const saved = await api("/api/docs/" + encodeURIComponent(doc.id), { method: "PUT", body });
      state.current = saved;
      $("#doc-id").textContent = saved.id;
      $("#doc-title-label").textContent = saved.title;
      setStatus(auto ? "Autosaved" : "Saved", "ok");
      await loadList();
    } catch (error) {
      if (error.status === 409) {
        setStatus("Conflict — reload", "err");
      } else {
        setStatus(auto ? "Save failed" : error.message, "err");
      }
      console.error(error);
    }
  }

  async function saveSheet(sheetRef, workbook) {
    if (!state.current) return;
    const current = state.current.sheets[sheetRef];
    if (!current) return;
    try {
      const saved = await api(
        "/api/docs/" + encodeURIComponent(state.current.id) + "/sheet",
        {
          method: "POST",
          body: {
            sheet_ref: sheetRef,
            base_content_id: current.content_id,
            cells: workbook.cells,
          },
        }
      );
      state.current.sheets[sheetRef] = saved;
      for (const valueEl of document.querySelectorAll('[data-value-for][data-sheet-ref="' + sheetRef + '"]')) {
        const address = valueEl.dataset.valueFor;
        const value = saved.values[address];
        valueEl.textContent = displayValue(value);
        valueEl.classList.toggle("text", typeof value === "string");
      }
      setStatus("Sheet recalculated", "ok");
    } catch (error) {
      if (error.status === 409) setStatus("Sheet conflict — reload", "err");
      else setStatus("Sheet save failed", "err");
      console.error(error);
    }
  }

  async function createDoc() {
    try {
      const doc = await api("/api/docs", { method: "POST", body: { title: "Untitled document" } });
      await openDoc(doc.id);
    } catch (error) {
      setStatus("Create failed", "err");
      console.error(error);
    }
  }

  async function createSample() {
    try {
      setStatus("Building sample…");
      const doc = await api("/api/sample", { method: "POST" });
      await openDoc(doc.id);
      setStatus("Sample ready", "ok");
    } catch (error) {
      setStatus("Sample failed", "err");
      console.error(error);
    }
  }

  async function addBlock(kind) {
    if (!state.current) return;
    const id = kind + "-" + Date.now().toString(36);
    state.current.blocks.push(
      kind === "heading"
        ? { id, type: "heading", level: 1, text: "New heading" }
        : { id, type: "paragraph", text: "" }
    );
    renderDoc(state.current);
    await saveDoc(false);
  }

  async function addSheet() {
    if (!state.current) return;
    const name = "workbook-" + Date.now().toString(36);
    const ref = "sheets/" + state.current.id + "/" + name + ".json";
    const id = "sheet-" + Date.now().toString(36);
    state.current.blocks.push({ id, type: "sheet", sheet_ref: ref, title: "New sheet" });
    renderDoc(state.current);
    await saveDoc(false);
    try {
      const sheet = await api(
        "/api/docs/" + encodeURIComponent(state.current.id) + "/sheet",
        {
          method: "POST",
          body: {
            sheet_ref: ref,
            base_content_id: null,
            cells: { A1: "1", A2: "1", A3: "=SUM(A1:A2)" },
          },
        }
      );
      state.current.sheets[ref] = sheet;
      await openDoc(state.current.id);
    } catch (error) {
      setStatus("Insert sheet failed", "err");
      console.error(error);
    }
  }

  $("#new-doc").addEventListener("click", createDoc);
  $("#new-sample").addEventListener("click", createSample);
  $("#empty-sample").addEventListener("click", createSample);
  $("#save").addEventListener("click", () => saveDoc(false));
  $("#reload").addEventListener("click", () => {
    if (state.current) openDoc(state.current.id);
    else location.reload();
  });
  $("#theme-toggle").addEventListener("click", toggleTheme);
  $("#mode-write").addEventListener("click", () => setMode("write"));
  $("#mode-markdown").addEventListener("click", () => setMode("markdown"));
  $("#markdown-editor").addEventListener("input", () => {
    if (!state.current || state.mode !== "markdown") return;
    const parsed = markdownToBlocks($("#markdown-editor").value, state.current.blocks || []);
    if (parsed) {
      state.current.blocks = parsed;
      scheduleDocSave();
    }
  });
  $("#add-sheet").addEventListener("click", addSheet);
  document.querySelectorAll("[data-add]").forEach((button) => {
    button.addEventListener("click", () => addBlock(button.dataset.add));
  });
  $("#doc-title").addEventListener("input", () => {
    if (!state.current) return;
    state.current.title = $("#doc-title").textContent || "";
    $("#doc-title-label").textContent = state.current.title || "Untitled";
    scheduleDocSave();
  });

  boot();
})();
