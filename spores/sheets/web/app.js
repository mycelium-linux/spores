(function () {
  "use strict";

  const state = {
    desktop: "",
    current: null,
    saveTimer: null,
    sheetTimers: new Map(),
  };

  const $ = (selector) => document.querySelector(selector);
  const statusEl = $("#status");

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
      history.replaceState(null, "", "#" + encodeURIComponent(doc.id));
      renderDoc(doc);
      await loadList();
      setStatus("Saved " + shortId(doc.content_id), "ok");
    } catch (error) {
      setStatus(error.status === 404 ? "Not found" : "Open failed", "err");
      console.error(error);
    }
  }

  function renderDoc(doc) {
    $("#empty").hidden = true;
    $("#doc").hidden = false;
    $("#doc-title").textContent = doc.title;
    $("#doc-title-label").textContent = doc.title || "Untitled";
    $("#doc-id").textContent = doc.id;
    const blocks = $("#blocks");
    blocks.replaceChildren();
    for (const block of doc.blocks || []) blocks.append(renderBlock(block));
    if (!doc.blocks || !doc.blocks.length) {
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "This document has no blocks yet.";
      blocks.append(note);
    }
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

    const cells = workbook.cells || {};
    const values = workbook.values || {};
    let maxRow = 6;
    let maxCol = 4;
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
        const input = document.createElement("input");
        input.className = "cell-input";
        input.dataset.address = address;
        input.value = cells[address] || "";
        input.setAttribute("aria-label", address);
        input.spellcheck = false;
        const value = document.createElement("div");
        value.className = "cell-value" + (typeof values[address] === "string" ? " text" : "");
        value.dataset.valueFor = address;
        value.textContent = displayValue(values[address]);
        input.addEventListener("input", () => {
          workbook.cells[address] = input.value;
          scheduleSheetSave(block.sheet_ref, workbook);
        });
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            input.blur();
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
    wrapper.append(head, scroll);
    return wrapper;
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
      for (const valueEl of document.querySelectorAll("[data-value-for]")) {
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
