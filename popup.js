const api = typeof browser !== "undefined" ? browser : chrome;
const $ = id => document.getElementById(id);

let currentConfig = null;
let catalogItems = [];
let catalogProvider = "";
let activeFilter = "all";
let saveBadgeTimer = null;

function flashSaved() {
  const badge = $("saveBadge");
  badge.hidden = false;
  clearTimeout(saveBadgeTimer);
  saveBadgeTimer = setTimeout(() => {
    badge.hidden = true;
  }, 1800);
}

function showBanner(id, text, kind = "ok") {
  const el = $(id);
  if (!text) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.className = `banner is-${kind}`;
  el.textContent = text;
}

function setBtnLoading(btn, loading) {
  btn.disabled = loading;
  btn.classList.toggle("is-loading", loading);
}

function switchTab(tabName) {
  document.querySelectorAll(".tab").forEach(t => {
    t.classList.toggle("active", t.dataset.tab === tabName);
  });
  document.querySelectorAll(".panel").forEach(p => {
    p.classList.toggle("active", p.id === tabName);
  });
}

function getProviderKeys(cfg, prov = cfg.provider) {
  return prov === "gemini" ? cfg.geminiKeys : cfg.openrouterKeys;
}

function getProviderModels(cfg, prov = cfg.provider) {
  return prov === "gemini" ? cfg.geminiModels : cfg.openrouterModels;
}

async function renderUI(cfg) {
  currentConfig = cfg;
  BCRConfig.applyUiTheme(cfg);
  const prov = cfg.provider;
  const provLabel = prov === "gemini" ? "Gemini" : "OpenRouter";
  const otherProv = prov === "gemini" ? "openrouter" : "gemini";
  const keys = getProviderKeys(cfg, prov);
  const otherKeys = getProviderKeys(cfg, otherProv);
  const models = getProviderModels(cfg, prov);

  // Readiness Pill
  const pill = $("readinessPill");
  pill.classList.remove("is-warn", "is-err");
  if (!cfg.setupCompleted) {
    pill.classList.add("is-warn");
    $("statusLine").textContent = "Setup needed · Upload a .bmail config";
  } else if (cfg.generationMode === "offline") {
    const themeLabel = cfg.configName || "Local theme";
    $("statusLine").textContent = `Offline · ${themeLabel}`;
  } else if (keys.length > 0) {
    const modelTotal = models.length || 1;
    $("statusLine").textContent = `AI Assisted · ${keys.length} key${keys.length > 1 ? "s" : ""} · ${modelTotal} model${modelTotal > 1 ? "s" : ""}`;
  } else if (otherKeys.length > 0) {
    pill.classList.add("is-warn");
    $("statusLine").textContent = `No ${provLabel} key · Will fallback to ${otherProv === "gemini" ? "Gemini" : "OpenRouter"}`;
  } else {
    pill.classList.add("is-warn");
    $("statusLine").textContent = "Offline theme ready · Add API key for AI";
  }

  // First-time onboarding strip (gate generation until a .bmail config is uploaded/set)
  $("onboardStrip").hidden = Boolean(cfg.setupCompleted);
  $("generate").disabled = !cfg.setupCompleted;

  // Sync Custom Instructions & Tone Chips without interrupting typing
  if (document.activeElement !== $("instructions")) {
    $("instructions").value = cfg.customInstructions || "";
  }
  document.querySelectorAll(".tone-chip").forEach(chip => {
    chip.classList.toggle("active", (cfg.customInstructions || "").includes(chip.dataset.tone));
  });

  // Configure Tab Controls
  document.querySelectorAll("[data-gen-mode]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.genMode === cfg.generationMode);
  });
  document.querySelectorAll("[data-ai-fn]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.aiFn === cfg.aiFunction);
  });
  $("aiFunctionWrap").hidden = cfg.generationMode === "offline";
  $("aiToneWrap").hidden = cfg.aiFunction !== "reformulate";
  $("aiTone").value = cfg.aiTone;

  $("allowProviderFallback").checked = cfg.allowProviderFallback;
  document.querySelectorAll("[data-provider]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.provider === prov);
  });

  $("keyPoolLabel").textContent = provLabel;
  $("modelPoolLabel").textContent = provLabel;
  $("keyCountHint").textContent = `${keys.length} key${keys.length === 1 ? "" : "s"}`;
  $("modelCountHint").textContent = `${models.length} in rotation`;

  $("orAutoBar").hidden = prov !== "openrouter";
  $("orAutoMode").value = cfg.openrouterAutoMode;

  renderKeyList(keys, prov);
  renderModelPoolList(models, prov);

  if (catalogProvider && catalogProvider !== prov) {
    catalogItems = [];
    catalogProvider = "";
    $("catalogResults").hidden = true;
    $("catalogFilters").hidden = true;
  } else if (!$("catalogResults").hidden) {
    renderCatalogResults();
  }
}

function renderKeyList(keys, prov) {
  const ul = $("keyList");
  ul.replaceChildren();
  if (!keys.length) {
    const empty = document.createElement("li");
    empty.className = "pool-empty";
    empty.textContent = `No ${prov === "gemini" ? "Gemini" : "OpenRouter"} keys added yet.`;
    ul.appendChild(empty);
    return;
  }
  keys.forEach((k, idx) => {
    const li = document.createElement("li");
    li.className = "pool-item";

    const left = document.createElement("div");
    left.className = "pool-left";
    const badge = document.createElement("span");
    badge.className = "pool-idx";
    badge.textContent = `#${idx + 1}`;
    const label = document.createElement("span");
    label.className = "pool-label";
    label.textContent = BCRConfig.maskKey(k);
    left.append(badge, label);

    const actions = document.createElement("div");
    actions.className = "pool-actions";
    if (idx > 0) {
      const up = document.createElement("button");
      up.type = "button";
      up.className = "mini-btn";
      up.title = "Move up";
      up.textContent = "↑";
      up.addEventListener("click", async () => {
        const next = [...keys];
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        await saveProviderList("keys", prov, next);
      });
      actions.appendChild(up);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "mini-btn";
    del.title = "Remove key";
    del.textContent = "×";
    del.addEventListener("click", async () => {
      const next = keys.filter((_, i) => i !== idx);
      await saveProviderList("keys", prov, next);
    });
    actions.appendChild(del);

    li.append(left, actions);
    ul.appendChild(li);
  });
}

function renderModelPoolList(models, prov) {
  const ul = $("modelPoolList");
  ul.replaceChildren();
  if (!models.length) {
    const empty = document.createElement("li");
    empty.className = "pool-empty";
    empty.textContent = "No models set — default/auto fallback will run with a warning.";
    ul.appendChild(empty);
    return;
  }
  models.forEach((m, idx) => {
    const li = document.createElement("li");
    li.className = "pool-item";

    const left = document.createElement("div");
    left.className = "pool-left";
    const badge = document.createElement("span");
    badge.className = "pool-idx";
    badge.textContent = `${idx + 1}`;
    const label = document.createElement("span");
    label.className = "pool-label";
    label.title = m;
    label.textContent = m;
    left.append(badge, label);

    const actions = document.createElement("div");
    actions.className = "pool-actions";
    if (idx > 0) {
      const up = document.createElement("button");
      up.type = "button";
      up.className = "mini-btn";
      up.title = "Move earlier in rotation";
      up.textContent = "↑";
      up.addEventListener("click", async () => {
        const next = [...models];
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        await saveProviderList("models", prov, next, true);
      });
      actions.appendChild(up);
    }
    if (idx < models.length - 1) {
      const down = document.createElement("button");
      down.type = "button";
      down.className = "mini-btn";
      down.title = "Move later in rotation";
      down.textContent = "↓";
      down.addEventListener("click", async () => {
        const next = [...models];
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        await saveProviderList("models", prov, next, true);
      });
      actions.appendChild(down);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "mini-btn";
    del.title = "Remove model";
    del.textContent = "×";
    del.addEventListener("click", async () => {
      const next = models.filter((_, i) => i !== idx);
      await saveProviderList("models", prov, next, true);
    });
    actions.appendChild(del);

    li.append(left, actions);
    ul.appendChild(li);
  });
}

async function saveProviderList(kind, prov, list, markManual = false) {
  const patch = {};
  if (kind === "keys") {
    if (prov === "gemini") patch.geminiKeys = list;
    else patch.openrouterKeys = list;
  } else {
    if (prov === "gemini") patch.geminiModels = list;
    else {
      patch.openrouterModels = list;
      if (markManual) patch.openrouterAutoResolved = true;
    }
  }
  const updated = await BCRConfig.updateConfig(patch);
  flashSaved();
  await renderUI(updated);
}

function renderCatalogResults() {
  const box = $("catalogResults");
  const query = $("modelSearch").value.trim().toLowerCase();
  const activeModels = new Set(getProviderModels(currentConfig));

  const filtered = catalogItems.filter(item => {
    if (activeFilter === "free" && !item.isFree) return false;
    if (activeFilter === "json" && !item.supportsJson) return false;
    if (activeFilter === "fast" && !item.isFree && (item.promptCostPerM === null || item.promptCostPerM > 0.8)) {
      return false;
    }
    if (!query) return true;
    return item.id.toLowerCase().includes(query) || item.name.toLowerCase().includes(query);
  });

  box.replaceChildren();
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "pool-empty";
    empty.style.padding = "10px";
    empty.textContent = "No matching models. Click '+' to add a custom ID directly.";
    box.appendChild(empty);
    return;
  }

  for (const item of filtered.slice(0, 60)) {
    const inPool = activeModels.has(item.id);
    const row = document.createElement("div");
    row.className = `cat-row${inPool ? " in-pool" : ""}`;

    const main = document.createElement("div");
    main.className = "cat-main";
    const title = document.createElement("div");
    title.className = "cat-title";
    title.textContent = item.name || item.id;
    const sub = document.createElement("div");
    sub.className = "cat-id";
    sub.textContent = item.id;
    main.append(title, sub);

    const meta = document.createElement("div");
    meta.className = "cat-meta";

    const priceLabel = BCRConfig.formatPriceBadge(item);
    if (priceLabel) {
      const pTag = document.createElement("span");
      pTag.className = `tag ${item.isFree ? "tag-free" : "tag-paid"}`;
      pTag.textContent = priceLabel;
      meta.appendChild(pTag);
    }
    if (item.supportsJson) {
      const jTag = document.createElement("span");
      jTag.className = "tag tag-json";
      jTag.textContent = "JSON";
      meta.appendChild(jTag);
    }
    const ctx = BCRConfig.formatContextLength(item.contextLength);
    if (ctx) {
      const cTag = document.createElement("span");
      cTag.className = "tag tag-ctx";
      cTag.textContent = ctx;
      meta.appendChild(cTag);
    }

    const toggle = document.createElement("span");
    toggle.className = "cat-toggle";
    toggle.textContent = inPool ? "✓" : "+";
    meta.appendChild(toggle);

    row.append(main, meta);
    row.addEventListener("click", async () => {
      const prov = currentConfig.provider;
      const list = [...getProviderModels(currentConfig, prov)];
      const next = list.includes(item.id) ? list.filter(x => x !== item.id) : [...list, item.id];
      await saveProviderList("models", prov, next, true);
    });
    box.appendChild(row);
  }
}

// ---------- Event Wiring ----------

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => switchTab(tab.dataset.tab));
}

$("openOptions").addEventListener("click", () => api.runtime.openOptionsPage());

$("popupSetupBtn").addEventListener("click", () => api.runtime.openOptionsPage());
$("popupUploadBtn").addEventListener("click", () => {
  $("popupConfigFile").value = "";
  $("popupConfigFile").click();
});
$("popupConfigFile").addEventListener("change", async e => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const updated = await BCRConfig.importConfigPayload(text);
    flashSaved();
    await renderUI(updated);
    showBanner("genBanner", `Loaded "${updated.configName || file.name}" — Theme & Signature active.`, "ok");
  } catch (err) {
    showBanner("genBanner", `Invalid .bmail config: ${err.message}`, "err");
  }
});

document.querySelectorAll("[data-gen-mode]").forEach(btn => {
  btn.addEventListener("click", async () => {
    const updated = await BCRConfig.updateConfig({ generationMode: btn.dataset.genMode });
    flashSaved();
    await renderUI(updated);
  });
});

document.querySelectorAll("[data-ai-fn]").forEach(btn => {
  btn.addEventListener("click", async () => {
    const updated = await BCRConfig.updateConfig({ aiFunction: btn.dataset.aiFn });
    flashSaved();
    await renderUI(updated);
  });
});

$("aiTone").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ aiTone: e.target.value });
  flashSaved();
  await renderUI(updated);
});

document.querySelectorAll("[data-provider]").forEach(btn => {
  btn.addEventListener("click", async () => {
    const updated = await BCRConfig.updateConfig({ provider: btn.dataset.provider });
    flashSaved();
    await renderUI(updated);
  });
});

$("allowProviderFallback").addEventListener("change", async e => {
  const updated = await BCRConfig.updateConfig({ allowProviderFallback: e.target.checked });
  flashSaved();
  await renderUI(updated);
});

$("toggleKeyVis").addEventListener("click", () => {
  const input = $("newKeyInput");
  const nextType = input.type === "password" ? "text" : "password";
  input.type = nextType;
  $("toggleKeyVis").textContent = nextType === "password" ? "Show" : "Hide";
});

async function handleAddKey() {
  const raw = $("newKeyInput").value;
  const incoming = BCRConfig.parseListInput(raw);
  if (!incoming.length) return;
  const prov = currentConfig.provider;
  const existing = getProviderKeys(currentConfig, prov);
  const wasEmpty = existing.length === 0;
  const merged = BCRConfig.parseListInput([...existing, ...incoming]);
  $("newKeyInput").value = "";
  await saveProviderList("keys", prov, merged);

  // Auto-select OpenRouter models automatically when first OpenRouter key is added!
  if (prov === "openrouter" && wasEmpty && currentConfig.openrouterAutoMode !== "manual") {
    runAutoSelect(currentConfig.openrouterAutoMode, merged[0]);
  } else {
    showBanner("cfgBanner", `Added ${incoming.length} ${prov === "gemini" ? "Gemini" : "OpenRouter"} key${incoming.length > 1 ? "s" : ""}.`, "ok");
  }
}

$("addKeyBtn").addEventListener("click", handleAddKey);
$("newKeyInput").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    handleAddKey();
  }
});

async function runAutoSelect(modeOverride, apiKeyOverride) {
  const btn = $("autoSelectBtn");
  setBtnLoading(btn, true);
  showBanner("cfgBanner", "", "ok");
  try {
    const mode = modeOverride || $("orAutoMode").value || "smart";
    const res = await api.runtime.sendMessage({
      type: "auto-select-openrouter",
      mode,
      apiKey: apiKeyOverride || "",
      forceCatalog: false
    });
    if (!res?.ok) throw new Error(res?.error || "Could not auto-select models.");
    const cfg = await BCRConfig.getConfig();
    await renderUI(cfg);
    flashSaved();
    const tierNote = res.tier === "free" ? "free ($0)" : "fast balanced";
    showBanner(
      "cfgBanner",
      `Auto-selected ${res.models.length} ${tierNote} OpenRouter models for rotation.`,
      "ok"
    );
  } catch (err) {
    showBanner("cfgBanner", err.message, "warn");
  } finally {
    setBtnLoading(btn, false);
  }
}

$("orAutoMode").addEventListener("change", async e => {
  const mode = e.target.value;
  const updated = await BCRConfig.updateConfig({ openrouterAutoMode: mode });
  flashSaved();
  await renderUI(updated);
  if (mode !== "manual") {
    await runAutoSelect(mode);
  }
});

$("autoSelectBtn").addEventListener("click", () => runAutoSelect());

$("addCustomModelBtn").addEventListener("click", async () => {
  const val = $("modelSearch").value.trim();
  if (!val) return;
  const prov = currentConfig.provider;
  const existing = getProviderModels(currentConfig, prov);
  const merged = BCRConfig.parseListInput([...existing, val]);
  $("modelSearch").value = "";
  await saveProviderList("models", prov, merged, true);
});

$("modelSearch").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (!$("catalogResults").hidden && catalogItems.length) {
      renderCatalogResults();
    } else {
      $("addCustomModelBtn").click();
    }
  }
});

$("modelSearch").addEventListener("input", () => {
  if (!$("catalogResults").hidden) renderCatalogResults();
});

$("loadModelsBtn").addEventListener("click", async () => {
  const btn = $("loadModelsBtn");
  const prov = currentConfig.provider;
  setBtnLoading(btn, true);
  showBanner("cfgBanner", "", "ok");
  try {
    const res = await api.runtime.sendMessage({
      type: "lookup-models",
      provider: prov,
      force: catalogProvider === prov && catalogItems.length > 0
    });
    if (!res?.ok) throw new Error(res?.error || "Model lookup failed.");
    catalogItems = res.items || [];
    catalogProvider = prov;
    $("catalogFilters").hidden = prov !== "openrouter";
    $("catalogResults").hidden = false;
    renderCatalogResults();
  } catch (err) {
    showBanner("cfgBanner", err.message, "warn");
  } finally {
    setBtnLoading(btn, false);
  }
});

document.querySelectorAll(".filter-pill").forEach(pill => {
  pill.addEventListener("click", () => {
    activeFilter = pill.dataset.filter;
    document.querySelectorAll(".filter-pill").forEach(p => p.classList.toggle("active", p === pill));
    renderCatalogResults();
  });
});

let textSaveTimer = null;
function scheduleTextSave(patchFn) {
  clearTimeout(textSaveTimer);
  textSaveTimer = setTimeout(async () => {
    const updated = await BCRConfig.updateConfig(patchFn());
    flashSaved();
    await renderUI(updated);
  }, 320);
}

$("instructions").addEventListener("input", () => {
  scheduleTextSave(() => ({ customInstructions: $("instructions").value }));
});

document.querySelectorAll(".tone-chip").forEach(chip => {
  chip.addEventListener("click", async () => {
    const phrase = chip.dataset.tone;
    const cur = ($("instructions").value || "").trim();
    const next = cur.includes(phrase)
      ? cur.replace(phrase, "").replace(/\s{2,}/g, " ").trim()
      : cur ? `${cur} ${phrase}` : phrase;
    $("instructions").value = next;
    const updated = await BCRConfig.updateConfig({ customInstructions: next });
    flashSaved();
    await renderUI(updated);
  });
});

$("generate").addEventListener("click", async () => {
  const btn = $("generate");
  setBtnLoading(btn, true);
  $("generateLabel").textContent = "Starting in Gmail…";
  showBanner("genBanner", "", "ok");

  const instructions = $("instructions").value.trim();
  await BCRConfig.updateConfig({ customInstructions: instructions });

  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs.find(t => t.url && t.url.startsWith("https://mail.google.com/"));
    if (!tab) throw new Error("Open a Gmail tab with a compose draft first.");

    const response = await api.tabs.sendMessage(tab.id, {
      type: "open-restyle",
      customInstructions: instructions
    });
    if (!response?.ok) throw new Error(response?.error || "Open a Gmail compose box first.");
    showBanner("genBanner", "Restyling started in Gmail — check the compose window.", "ok");
  } catch (err) {
    showBanner("genBanner", err.message, "err");
  } finally {
    setBtnLoading(btn, false);
    $("generateLabel").textContent = "Restyle in Gmail";
  }
});

BCRConfig.onConfigChanged(cfg => renderUI(cfg));
BCRConfig.getConfig().then(renderUI);
