const api = typeof browser !== "undefined" ? browser : chrome;
const $ = id => document.getElementById(id);

let state = null;
let orCatalog = [];
let gemCatalog = [];
let orFilter = "all";
const revealedKeys = new Set();
let syncTimer = null;

function flashSynced(label = "Saved automatically") {
  $("syncText").textContent = label;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    $("syncText").textContent = "All changes auto-saved";
  }, 2200);
}

function setLoading(btn, loading) {
  btn.disabled = loading;
  btn.classList.toggle("is-loading", loading);
}

function showMsg(id, text, kind = "ok") {
  const el = $(id);
  if (!text) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.className = `inline-msg is-${kind}`;
  el.textContent = text;
}

async function renderAll(cfg) {
  state = cfg;
  BCRConfig.applyUiTheme(cfg);
  const rot = await BCRConfig.getRotationState();

  $("generationModeSelect").value = cfg.generationMode;
  $("aiFunctionSelect").value = cfg.aiFunction;
  $("aiToneSelect").value = cfg.aiTone;
  $("optAiFunctionBlock").hidden = cfg.generationMode === "offline";
  $("optAiToneBlock").hidden = cfg.generationMode === "offline" || cfg.aiFunction !== "reformulate";

  $("providerSelect").value = cfg.provider;
  $("allowProviderFallback").checked = cfg.allowProviderFallback;

  const isOrPrimary = cfg.provider === "openrouter";
  $("orCard").classList.toggle("is-primary", isOrPrimary);
  $("gemCard").classList.toggle("is-primary", !isOrPrimary);
  $("orActiveBadge").textContent = isOrPrimary ? "Primary" : cfg.allowProviderFallback ? "Failover" : "Standby";
  $("orActiveBadge").classList.toggle("is-active", isOrPrimary);
  $("gemActiveBadge").textContent = !isOrPrimary ? "Primary" : cfg.allowProviderFallback ? "Failover" : "Standby";
  $("gemActiveBadge").classList.toggle("is-active", !isOrPrimary);

  // Rotation cursor info
  const orK = cfg.openrouterKeys.length ? (rot.openrouterKeyIdx % cfg.openrouterKeys.length) + 1 : 0;
  const orM = cfg.openrouterModels.length ? (rot.openrouterModelIdx % cfg.openrouterModels.length) + 1 : 0;
  const gmK = cfg.geminiKeys.length ? (rot.geminiKeyIdx % cfg.geminiKeys.length) + 1 : 0;
  const gmM = cfg.geminiModels.length ? (rot.geminiModelIdx % cfg.geminiModels.length) + 1 : 0;
  $("rotationCursorInfo").textContent =
    `Next round-robin slot — OpenRouter: Key #${orK}/${cfg.openrouterKeys.length}, Model #${orM}/${cfg.openrouterModels.length} · Gemini: Key #${gmK}/${cfg.geminiKeys.length}, Model #${gmM}/${cfg.geminiModels.length}`;

  if (rot.lastRun) {
    const provName = rot.lastRun.provider === "gemini" ? "Gemini" : "OpenRouter";
    $("lastRunInfo").textContent = `Last generation: ${provName} · ${BCRConfig.shortModelName(rot.lastRun.model)} (Key #${rot.lastRun.keySlot})`;
  } else {
    $("lastRunInfo").textContent = "No generations recorded yet";
  }

  // OpenRouter section
  $("orKeyCount").textContent = `${cfg.openrouterKeys.length} key${cfg.openrouterKeys.length === 1 ? "" : "s"}`;
  $("orModelCount").textContent = `${cfg.openrouterModels.length} in rotation`;
  $("orAutoMode").value = cfg.openrouterAutoMode;
  renderKeyPool("orKeyList", cfg.openrouterKeys, "openrouter");
  renderModelPool("orModelList", cfg.openrouterModels, "openrouter");
  if (!$("orCatalogList").hidden) renderCatalog("openrouter");

  // Gemini section
  $("gemKeyCount").textContent = `${cfg.geminiKeys.length} key${cfg.geminiKeys.length === 1 ? "" : "s"}`;
  $("gemModelCount").textContent = `${cfg.geminiModels.length} in rotation`;
  renderKeyPool("gemKeyList", cfg.geminiKeys, "gemini");
  renderModelPool("gemModelList", cfg.geminiModels, "gemini");
  if (!$("gemCatalogList").hidden) renderCatalog("gemini");

  // Design & Guardrails
  $("styleMode").value = cfg.styleMode;
  if (document.activeElement !== $("eyebrow")) $("eyebrow").value = cfg.eyebrow || "";
  if (document.activeElement !== $("customInstructions")) $("customInstructions").value = cfg.customInstructions || "";
  if (document.activeElement !== $("stylePrompt")) $("stylePrompt").value = cfg.style || "";
  $("minWordKeep").value = cfg.minWordKeep;
  $("minWordKeepLabel").textContent = `${cfg.minWordKeep}%`;

  // First-time Welcome Banner
  const isWelcomeParam = new URLSearchParams(location.search).get("welcome") === "1";
  $("welcomeCard").hidden = Boolean(cfg.setupCompleted && !isWelcomeParam);

  // Theme Swatches
  const theme = cfg.theme || BCRConfig.DEFAULT_THEME;
  const setSwatch = (id, hex) => {
    const val = String(hex || "#14161F").toUpperCase();
    $(id).value = val;
    $(`${id}Hex`).textContent = val;
  };
  setSwatch("themeInk", theme.ink);
  setSwatch("themeBgPage", theme.bgPage);
  setSwatch("themeBgContainer", theme.bgContainer);
  setSwatch("themeBody", theme.body);
  setSwatch("themeBorder", theme.border);
  setSwatch("themeAccent", (theme.accents && theme.accents[1]) || "#5B4B8A");

  // Static Signature
  $("signatureEnabled").checked = cfg.signatureEnabled;
  $("optSigFields").hidden = !cfg.signatureEnabled;
  if (document.activeElement !== $("signatureAltName")) $("signatureAltName").value = cfg.signatureAltName || "";
  if (document.activeElement !== $("signatureImageUrl")) $("signatureImageUrl").value = cfg.signatureImageUrl || "";
  if (document.activeElement !== $("signatureText")) $("signatureText").value = cfg.signatureText || "";
  $("signatureWidth").value = cfg.signatureWidth;
  $("signatureWidthLabel").textContent = `${cfg.signatureWidth}px`;
}

function renderKeyPool(targetId, keys, provider) {
  const ul = $(targetId);
  ul.replaceChildren();
  if (!keys.length) {
    const empty = document.createElement("li");
    empty.className = "empty-note";
    empty.textContent = "No API keys added yet.";
    ul.appendChild(empty);
    return;
  }

  keys.forEach((key, idx) => {
    const sig = `${provider}:${key}`;
    const isShown = revealedKeys.has(sig);

    const li = document.createElement("li");
    li.className = "pool-row";

    const left = document.createElement("div");
    left.className = "pool-left";
    const num = document.createElement("span");
    num.className = "slot-num";
    num.textContent = `Key #${idx + 1}`;
    const txt = document.createElement("span");
    txt.className = "mono-text";
    txt.textContent = isShown ? key : BCRConfig.maskKey(key);
    left.append(num, txt);

    const btns = document.createElement("div");
    btns.className = "row-btns";

    const visBtn = document.createElement("button");
    visBtn.type = "button";
    visBtn.className = "icon-sm";
    visBtn.textContent = isShown ? "Hide" : "Show";
    visBtn.addEventListener("click", () => {
      if (revealedKeys.has(sig)) revealedKeys.delete(sig);
      else revealedKeys.add(sig);
      renderKeyPool(targetId, keys, provider);
    });
    btns.appendChild(visBtn);

    if (idx > 0) {
      const up = document.createElement("button");
      up.type = "button";
      up.className = "icon-sm";
      up.title = "Move up";
      up.textContent = "↑";
      up.addEventListener("click", async () => {
        const next = [...keys];
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        await updatePool(provider, "keys", next);
      });
      btns.appendChild(up);
    }

    if (idx < keys.length - 1) {
      const down = document.createElement("button");
      down.type = "button";
      down.className = "icon-sm";
      down.title = "Move down";
      down.textContent = "↓";
      down.addEventListener("click", async () => {
        const next = [...keys];
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        await updatePool(provider, "keys", next);
      });
      btns.appendChild(down);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-sm";
    del.title = "Remove key";
    del.textContent = "×";
    del.addEventListener("click", async () => {
      revealedKeys.delete(sig);
      await updatePool(provider, "keys", keys.filter((_, i) => i !== idx));
    });
    btns.appendChild(del);

    li.append(left, btns);
    ul.appendChild(li);
  });
}

function renderModelPool(targetId, models, provider) {
  const ul = $(targetId);
  ul.replaceChildren();
  if (!models.length) {
    const empty = document.createElement("li");
    empty.className = "empty-note";
    empty.textContent = "Queue is empty — default/auto model will run automatically with a warning.";
    ul.appendChild(empty);
    return;
  }

  models.forEach((model, idx) => {
    const li = document.createElement("li");
    li.className = "pool-row";

    const left = document.createElement("div");
    left.className = "pool-left";
    const num = document.createElement("span");
    num.className = "slot-num";
    num.textContent = `${idx + 1}`;
    const txt = document.createElement("span");
    txt.className = "mono-text";
    txt.title = model;
    txt.textContent = model;
    left.append(num, txt);

    const btns = document.createElement("div");
    btns.className = "row-btns";

    if (idx > 0) {
      const up = document.createElement("button");
      up.type = "button";
      up.className = "icon-sm";
      up.title = "Move earlier";
      up.textContent = "↑";
      up.addEventListener("click", async () => {
        const next = [...models];
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        await updatePool(provider, "models", next, true);
      });
      btns.appendChild(up);
    }

    if (idx < models.length - 1) {
      const down = document.createElement("button");
      down.type = "button";
      down.className = "icon-sm";
      down.title = "Move later";
      down.textContent = "↓";
      down.addEventListener("click", async () => {
        const next = [...models];
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        await updatePool(provider, "models", next, true);
      });
      btns.appendChild(down);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "icon-sm";
    del.title = "Remove model";
    del.textContent = "×";
    del.addEventListener("click", async () => {
      await updatePool(provider, "models", models.filter((_, i) => i !== idx), true);
    });
    btns.appendChild(del);

    li.append(left, btns);
    ul.appendChild(li);
  });
}

async function updatePool(provider, kind, list, manualEdit = false) {
  const patch = {};
  if (kind === "keys") {
    if (provider === "gemini") patch.geminiKeys = list;
    else patch.openrouterKeys = list;
  } else {
    if (provider === "gemini") patch.geminiModels = list;
    else {
      patch.openrouterModels = list;
      if (manualEdit) patch.openrouterAutoResolved = true;
    }
  }
  const updated = await BCRConfig.updateConfig(patch);
  flashSynced();
  await renderAll(updated);
}

function renderCatalog(provider) {
  const isOr = provider === "openrouter";
  const box = $(isOr ? "orCatalogList" : "gemCatalogList");
  const query = $(isOr ? "orSearch" : "gemSearch").value.trim().toLowerCase();
  const source = isOr ? orCatalog : gemCatalog;
  const activeSet = new Set(isOr ? state.openrouterModels : state.geminiModels);

  const filtered = source.filter(item => {
    if (isOr) {
      if (orFilter === "free" && !item.isFree) return false;
      if (orFilter === "json" && !item.supportsJson) return false;
      if (orFilter === "fast" && !item.isFree && (item.promptCostPerM === null || item.promptCostPerM > 0.8)) {
        return false;
      }
    }
    if (!query) return true;
    return item.id.toLowerCase().includes(query) || item.name.toLowerCase().includes(query);
  });

  box.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty-note";
    empty.style.padding = "12px";
    empty.textContent = "No models matched your filter. Use '+ Add ID' to add a custom model ID.";
    box.appendChild(empty);
    return;
  }

  for (const item of filtered.slice(0, 80)) {
    const inPool = activeSet.has(item.id);
    const row = document.createElement("div");
    row.className = `cat-item${inPool ? " in-pool" : ""}`;

    const info = document.createElement("div");
    info.className = "cat-info";
    const name = document.createElement("div");
    name.className = "cat-name";
    name.textContent = item.name || item.id;
    const slug = document.createElement("div");
    slug.className = "cat-slug";
    slug.textContent = item.id;
    info.append(name, slug);

    const tags = document.createElement("div");
    tags.className = "cat-tags";

    const price = BCRConfig.formatPriceBadge(item);
    if (price) {
      const p = document.createElement("span");
      p.className = `tag ${item.isFree ? "tag-free" : "tag-paid"}`;
      p.textContent = price;
      tags.appendChild(p);
    }
    if (item.supportsJson) {
      const j = document.createElement("span");
      j.className = "tag tag-json";
      j.textContent = "JSON";
      tags.appendChild(j);
    }
    const ctx = BCRConfig.formatContextLength(item.contextLength);
    if (ctx) {
      const c = document.createElement("span");
      c.className = "tag tag-ctx";
      c.textContent = ctx;
      tags.appendChild(c);
    }

    const addPill = document.createElement("span");
    addPill.className = "add-pill";
    addPill.textContent = inPool ? "✓ Added" : "+ Add";
    tags.appendChild(addPill);

    row.append(info, tags);
    row.addEventListener("click", async () => {
      const current = isOr ? state.openrouterModels : state.geminiModels;
      const next = current.includes(item.id)
        ? current.filter(x => x !== item.id)
        : [...current, item.id];
      await updatePool(provider, "models", next, true);
    });
    box.appendChild(row);
  }
}

// ---------- Controls & Listeners ----------

$("generationModeSelect").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ generationMode: e.target.value });
  flashSynced();
  await renderAll(updated);
});

$("aiFunctionSelect").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ aiFunction: e.target.value });
  flashSynced();
  await renderAll(updated);
});

$("aiToneSelect").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ aiTone: e.target.value });
  flashSynced();
  await renderAll(updated);
});

$("providerSelect").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ provider: e.target.value });
  flashSynced();
  await renderAll(updated);
});

$("allowProviderFallback").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ allowProviderFallback: e.target.checked });
  flashSynced();
  await renderAll(updated);
});

$("resetRotationBtn").addEventListener("click", async () => {
  await BCRConfig.resetRotationState();
  flashSynced("Rotation counters reset");
  await renderAll(await BCRConfig.getConfig());
});

// Config Upload / Export & First-Time Setup
function triggerUploadPicker() {
  $("configFileInput").value = "";
  $("configFileInput").click();
}

$("uploadConfigBtn").addEventListener("click", triggerUploadPicker);
$("welcomeUploadBtn").addEventListener("click", triggerUploadPicker);

$("welcomeDoneBtn").addEventListener("click", async () => {
  const updated = await BCRConfig.updateConfig({ setupCompleted: true });
  if (location.search.includes("welcome=1")) {
    history.replaceState(null, "", location.pathname);
  }
  flashSynced("Setup saved");
  await renderAll(updated);
});

$("configFileInput").addEventListener("change", async e => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const updated = await BCRConfig.importConfigPayload(text);
    if (location.search.includes("welcome=1")) {
      history.replaceState(null, "", location.pathname);
    }
    showMsg("configIoMsg", `Loaded "${updated.configName || file.name}" — Theme, Signature & Defaults synced with UI.`, "ok");
    flashSynced("Config loaded");
    await renderAll(updated);
  } catch (err) {
    showMsg("configIoMsg", `Could not load .bmail config: ${err.message}`, "err");
  }
});

$("exportConfigBtn").addEventListener("click", async () => {
  const cfg = await BCRConfig.getConfig();
  const includeKeys = Boolean($("exportIncludeKeys").checked);
  const payload = BCRConfig.exportConfigPayload(cfg, { includeKeys });
  const slug = String(cfg.configName || "config")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "config";
  const filename = `${slug}.bmail`;
  const blob = new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showMsg(
    "configIoMsg",
    includeKeys
      ? `Exported ${filename} (including API keys — keep private).`
      : `Exported ${filename} (Theme, Signature & Defaults; API keys excluded).`,
    "ok"
  );
});

// Theme Swatch Handlers
async function saveThemePatch() {
  const cur = (state && state.theme) || BCRConfig.DEFAULT_THEME;
  const accents = Array.isArray(cur.accents) ? [...cur.accents] : [...BCRConfig.DEFAULT_THEME.accents];
  accents[0] = $("themeInk").value.toUpperCase();
  accents[1] = $("themeAccent").value.toUpperCase();
  const nextTheme = {
    ...cur,
    ink: $("themeInk").value.toUpperCase(),
    bgPage: $("themeBgPage").value.toUpperCase(),
    bgContainer: $("themeBgContainer").value.toUpperCase(),
    body: $("themeBody").value.toUpperCase(),
    border: $("themeBorder").value.toUpperCase(),
    accents
  };
  const updated = await BCRConfig.updateConfig({ theme: nextTheme, setupCompleted: true });
  flashSynced("Theme saved");
  await renderAll(updated);
}

for (const id of ["themeInk", "themeBgPage", "themeBgContainer", "themeBody", "themeBorder", "themeAccent"]) {
  $(id).addEventListener("input", () => {
    $(`${id}Hex`).textContent = $(id).value.toUpperCase();
  });
  $(id).addEventListener("change", saveThemePatch);
}

$("resetThemeBtn").addEventListener("click", async () => {
  const updated = await BCRConfig.updateConfig({ theme: BCRConfig.DEFAULT_THEME });
  flashSynced("Theme reset to Bigovi defaults");
  await renderAll(updated);
});

// OpenRouter Key Pool
async function addOrKeys() {
  const parsed = BCRConfig.parseListInput($("orKeyInput").value);
  if (!parsed.length) return;
  const wasEmpty = state.openrouterKeys.length === 0;
  const merged = BCRConfig.parseListInput([...state.openrouterKeys, ...parsed]);
  $("orKeyInput").value = "";
  await updatePool("openrouter", "keys", merged);

  if (wasEmpty && state.openrouterAutoMode !== "manual") {
    await triggerOrAutoSelect(state.openrouterAutoMode, merged[0]);
  } else {
    showMsg("orKeyMsg", `Added ${parsed.length} OpenRouter key${parsed.length > 1 ? "s" : ""}.`, "ok");
  }
}

$("orAddKeyBtn").addEventListener("click", addOrKeys);
$("orKeyInput").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    addOrKeys();
  }
});

$("orTestKeyBtn").addEventListener("click", async () => {
  const btn = $("orTestKeyBtn");
  const candidate = $("orKeyInput").value.trim() || state.openrouterKeys[0] || "";
  if (!candidate) {
    showMsg("orKeyMsg", "Enter or add an OpenRouter API key first.", "warn");
    return;
  }
  setLoading(btn, true);
  try {
    const res = await api.runtime.sendMessage({
      type: "test-provider",
      provider: "openrouter",
      apiKey: candidate
    });
    if (!res?.ok) throw new Error(res?.error || "Verification failed.");
    showMsg("orKeyMsg", res.message, "ok");
  } catch (err) {
    showMsg("orKeyMsg", err.message, "err");
  } finally {
    setLoading(btn, false);
  }
});

// OpenRouter Auto-Select & Lookup
async function triggerOrAutoSelect(modeOverride, apiKeyOverride) {
  const btn = $("orAutoSelectBtn");
  setLoading(btn, true);
  try {
    const mode = modeOverride || $("orAutoMode").value || "smart";
    const res = await api.runtime.sendMessage({
      type: "auto-select-openrouter",
      mode,
      apiKey: apiKeyOverride || "",
      forceCatalog: false
    });
    if (!res?.ok) throw new Error(res?.error || "Auto-select failed.");
    flashSynced("OpenRouter models auto-selected");
    await renderAll(await BCRConfig.getConfig());
    showMsg(
      "orKeyMsg",
      `Auto-selected ${res.models.length} ${res.tier === "free" ? "free ($0)" : "fast balanced"} models (${res.catalogCount} inspected).`,
      "ok"
    );
  } catch (err) {
    showMsg("orKeyMsg", err.message, "warn");
  } finally {
    setLoading(btn, false);
  }
}

$("orAutoMode").addEventListener("change", async e => {
  const mode = e.target.value;
  const updated = await BCRConfig.updateConfig({ openrouterAutoMode: mode });
  flashSynced();
  await renderAll(updated);
  if (mode !== "manual") await triggerOrAutoSelect(mode);
});

$("orAutoSelectBtn").addEventListener("click", () => triggerOrAutoSelect());

$("orAddCustomModelBtn").addEventListener("click", async () => {
  const raw = $("orSearch").value.trim();
  if (!raw) return;
  $("orSearch").value = "";
  const merged = BCRConfig.parseListInput([...state.openrouterModels, raw]);
  await updatePool("openrouter", "models", merged, true);
});

$("orSearch").addEventListener("input", () => {
  if (!$("orCatalogList").hidden) renderCatalog("openrouter");
});

$("orLookupBtn").addEventListener("click", async () => {
  const btn = $("orLookupBtn");
  setLoading(btn, true);
  try {
    const res = await api.runtime.sendMessage({
      type: "lookup-models",
      provider: "openrouter",
      force: orCatalog.length > 0
    });
    if (!res?.ok) throw new Error(res?.error || "Could not load OpenRouter catalog.");
    orCatalog = res.items || [];
    $("orCatalogCount").textContent = `${orCatalog.length} models loaded`;
    $("orCatalogList").hidden = false;
    renderCatalog("openrouter");
  } catch (err) {
    showMsg("orKeyMsg", err.message, "warn");
  } finally {
    setLoading(btn, false);
  }
});

document.querySelectorAll("[data-or-filter]").forEach(chip => {
  chip.addEventListener("click", () => {
    orFilter = chip.dataset.orFilter;
    document.querySelectorAll("[data-or-filter]").forEach(c => c.classList.toggle("active", c === chip));
    if (orCatalog.length) {
      $("orCatalogList").hidden = false;
      renderCatalog("openrouter");
    } else {
      $("orLookupBtn").click();
    }
  });
});

// Gemini Key Pool & Lookup
async function addGemKeys() {
  const parsed = BCRConfig.parseListInput($("gemKeyInput").value);
  if (!parsed.length) return;
  const merged = BCRConfig.parseListInput([...state.geminiKeys, ...parsed]);
  $("gemKeyInput").value = "";
  await updatePool("gemini", "keys", merged);
  showMsg("gemKeyMsg", `Added ${parsed.length} Gemini key${parsed.length > 1 ? "s" : ""}.`, "ok");
}

$("gemAddKeyBtn").addEventListener("click", addGemKeys);
$("gemKeyInput").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    addGemKeys();
  }
});

$("gemTestKeyBtn").addEventListener("click", async () => {
  const btn = $("gemTestKeyBtn");
  const candidate = $("gemKeyInput").value.trim() || state.geminiKeys[0] || "";
  if (!candidate) {
    showMsg("gemKeyMsg", "Enter or add a Gemini API key first.", "warn");
    return;
  }
  setLoading(btn, true);
  try {
    const res = await api.runtime.sendMessage({
      type: "test-provider",
      provider: "gemini",
      apiKey: candidate
    });
    if (!res?.ok) throw new Error(res?.error || "Gemini key verification failed.");
    showMsg("gemKeyMsg", res.message, "ok");
  } catch (err) {
    showMsg("gemKeyMsg", err.message, "err");
  } finally {
    setLoading(btn, false);
  }
});

document.querySelectorAll("[data-gem-preset]").forEach(btn => {
  btn.addEventListener("click", async () => {
    const model = btn.dataset.gemPreset;
    const merged = BCRConfig.parseListInput([...state.geminiModels, model]);
    await updatePool("gemini", "models", merged);
  });
});

$("gemAddCustomModelBtn").addEventListener("click", async () => {
  const raw = $("gemSearch").value.trim().replace(/^models\//, "");
  if (!raw) return;
  $("gemSearch").value = "";
  const merged = BCRConfig.parseListInput([...state.geminiModels, raw]);
  await updatePool("gemini", "models", merged);
});

$("gemSearch").addEventListener("input", () => {
  if (!$("gemCatalogList").hidden) renderCatalog("gemini");
});

$("gemLookupBtn").addEventListener("click", async () => {
  const btn = $("gemLookupBtn");
  setLoading(btn, true);
  try {
    const apiKey = $("gemKeyInput").value.trim() || state.geminiKeys[0] || "";
    const res = await api.runtime.sendMessage({
      type: "lookup-models",
      provider: "gemini",
      apiKey,
      force: gemCatalog.length > 0
    });
    if (!res?.ok) throw new Error(res?.error || "Could not load Gemini models.");
    gemCatalog = res.items || [];
    $("gemCatalogCount").textContent = `${gemCatalog.length} models loaded`;
    $("gemCatalogList").hidden = false;
    renderCatalog("gemini");
  } catch (err) {
    showMsg("gemKeyMsg", err.message, "warn");
  } finally {
    setLoading(btn, false);
  }
});

// Design & Guardrails Auto-Save
$("styleMode").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ styleMode: e.target.value });
  flashSynced();
  await renderAll(updated);
});

let debounceTimer = null;
function debouncedSave(patchBuilder) {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(async () => {
    const updated = await BCRConfig.updateConfig(patchBuilder());
    flashSynced();
    await renderAll(updated);
  }, 320);
}

$("eyebrow").addEventListener("input", () => debouncedSave(() => ({ eyebrow: $("eyebrow").value.trim() })));
$("customInstructions").addEventListener("input", () =>
  debouncedSave(() => ({ customInstructions: $("customInstructions").value }))
);
$("stylePrompt").addEventListener("input", () => debouncedSave(() => ({ style: $("stylePrompt").value })));

$("minWordKeep").addEventListener("input", () => {
  $("minWordKeepLabel").textContent = `${$("minWordKeep").value}%`;
});
$("minWordKeep").addEventListener("change", async () => {
  const updated = await BCRConfig.updateConfig({ minWordKeep: Number($("minWordKeep").value) });
  flashSynced();
  await renderAll(updated);
});

$("signatureEnabled").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ signatureEnabled: e.target.checked });
  flashSynced();
  await renderAll(updated);
});

$("signatureAltName").addEventListener("input", () =>
  debouncedSave(() => ({ signatureAltName: $("signatureAltName").value.trim() }))
);
$("signatureImageUrl").addEventListener("input", () =>
  debouncedSave(() => ({ signatureImageUrl: $("signatureImageUrl").value.trim() }))
);
$("signatureText").addEventListener("input", () =>
  debouncedSave(() => ({ signatureText: $("signatureText").value.trim() }))
);
$("signatureWidth").addEventListener("input", () => {
  $("signatureWidthLabel").textContent = `${$("signatureWidth").value}px`;
});
$("signatureWidth").addEventListener("change", async () => {
  const updated = await BCRConfig.updateConfig({ signatureWidth: Number($("signatureWidth").value) });
  flashSynced();
  await renderAll(updated);
});

BCRConfig.onConfigChanged(cfg => renderAll(cfg));
BCRConfig.getConfig().then(renderAll);
