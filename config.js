(() => {
  const api = typeof browser !== "undefined" ? browser : typeof chrome !== "undefined" ? chrome : null;

  const DEFAULT_MIN_WORD_KEEP = 80;
  const DEFAULT_OR_MODEL = "openrouter/auto";
  const DEFAULT_OR_FREE_MODEL = "openrouter/free";
  const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
  const DEFAULT_SIGNATURE_URL = "";
  const DEFAULT_SIGNATURE_ALT = "";
  const DEFAULT_SIGNATURE_WIDTH = 180;
  const DEFAULT_STYLE =
    "Clean, modern, readable. Light background, dark text, one accent colour for links and headings, generous spacing.";

  const DEFAULT_THEME = Object.freeze({
    bgPage: "#F4F5F7",
    bgContainer: "#FFFFFF",
    border: "#E7E8ED",
    divider: "#ECEDF1",
    ink: "#14161F",
    headerEyebrowColor: "#9AA0B4",
    body: "#4A4E5C",
    muted: "#9AA0B4",
    desc: "#5B5F70",
    cardBg: "#FAFAFB",
    copy: "#31333F",
    accents: Object.freeze(["#14161F", "#5B4B8A", "#8A5B3D", "#3F6B5E", "#7A6A3A"]),
    sansFont: "'Inter', Arial, sans-serif",
    serifFont: "'Source Serif 4', Georgia, serif",
    cardTitleUsesSerif: false
  });

  const DEFAULTS = Object.freeze({
    setupCompleted: false,
    configName: "",
    generationMode: "ai", // "ai" | "offline"
    aiFunction: "style", // "style" | "reformulate"
    aiTone: "professional", // "professional" | "warm" | "concise" | "executive" | "friendly"
    provider: "openrouter", // "openrouter" | "gemini"
    allowProviderFallback: true,
    openrouterAutoMode: "smart", // "smart" | "free" | "balanced" | "manual"
    openrouterAutoResolved: false,
    openrouterKeys: [],
    openrouterModels: [DEFAULT_OR_MODEL],
    geminiKeys: [],
    geminiModels: [DEFAULT_GEMINI_MODEL],
    styleMode: "bigovi", // "bigovi" | "custom"
    eyebrow: "",
    theme: DEFAULT_THEME,
    signatureEnabled: false,
    signatureImageUrl: DEFAULT_SIGNATURE_URL,
    signatureAltName: DEFAULT_SIGNATURE_ALT,
    signatureWidth: DEFAULT_SIGNATURE_WIDTH,
    signatureText: "",
    signatureFilter: "",
    customInstructions: "",
    minWordKeep: DEFAULT_MIN_WORD_KEEP,
    style: DEFAULT_STYLE
  });

  const STORAGE_KEYS = [
    ...Object.keys(DEFAULTS),
    // Legacy single-value keys for seamless migration
    "openrouterKey",
    "openrouterModel",
    "geminiKey",
    "geminiModel"
  ];

  const ROTATION_DEFAULTS = Object.freeze({
    openrouterKeyIdx: 0,
    openrouterModelIdx: 0,
    geminiKeyIdx: 0,
    geminiModelIdx: 0,
    lastRun: null
  });

  const CATALOG_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

  function parseListInput(input) {
    if (Array.isArray(input)) {
      const seen = new Set();
      const out = [];
      for (const raw of input) {
        for (const part of String(raw ?? "").split(/[\r\n,]+/)) {
          const item = part.trim();
          if (item && !seen.has(item)) {
            seen.add(item);
            out.push(item);
          }
        }
      }
      return out;
    }
    if (typeof input === "string") {
      return parseListInput(input.split(/[\r\n,]+/));
    }
    return [];
  }

  function clampWordKeep(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return DEFAULT_MIN_WORD_KEEP;
    return Math.min(100, Math.max(50, Math.round(num)));
  }

  function safeHex(val, fallback) {
    const s = String(val || "").trim();
    return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(s) ? s.toUpperCase() : fallback;
  }

  function safeFontStack(val, fallback) {
    const s = String(val || "").trim();
    if (!s || /[;{}<>]|url\s*\(|javascript:/i.test(s)) return fallback;
    return s;
  }

  function safeCssFilter(val) {
    const s = String(val || "").trim();
    if (!s || /[;{}<>]|url\s*\(|javascript:|expression\s*\(/i.test(s)) return "";
    return s;
  }

  function normalizeTheme(rawTheme = {}) {
    const t = rawTheme && typeof rawTheme === "object" ? rawTheme : {};
    const rawAccents = Array.isArray(t.accents) ? t.accents : [];
    const cleanAccents = rawAccents
      .map(c => safeHex(c, ""))
      .filter(Boolean);
    const muted = safeHex(t.muted, DEFAULT_THEME.muted);
    return {
      bgPage: safeHex(t.bgPage, DEFAULT_THEME.bgPage),
      bgContainer: safeHex(t.bgContainer, DEFAULT_THEME.bgContainer),
      border: safeHex(t.border, DEFAULT_THEME.border),
      divider: safeHex(t.divider, DEFAULT_THEME.divider),
      ink: safeHex(t.ink, DEFAULT_THEME.ink),
      headerEyebrowColor: safeHex(t.headerEyebrowColor, muted),
      body: safeHex(t.body, DEFAULT_THEME.body),
      muted,
      desc: safeHex(t.desc, DEFAULT_THEME.desc),
      cardBg: safeHex(t.cardBg, DEFAULT_THEME.cardBg),
      copy: safeHex(t.copy, DEFAULT_THEME.copy),
      accents: cleanAccents.length ? cleanAccents : [...DEFAULT_THEME.accents],
      sansFont: safeFontStack(t.sansFont, DEFAULT_THEME.sansFont),
      serifFont: safeFontStack(t.serifFont, DEFAULT_THEME.serifFont),
      cardTitleUsesSerif: Boolean(t.cardTitleUsesSerif)
    };
  }

  function normalizeConfig(raw = {}) {
    const setupCompleted = Boolean(raw.setupCompleted);
    const configName = typeof raw.configName === "string" ? raw.configName.trim() : "";
    const generationMode = raw.generationMode === "offline" ? "offline" : "ai";
    const aiFunction = raw.aiFunction === "reformulate" ? "reformulate" : "style";
    const validTones = new Set(["professional", "warm", "concise", "executive", "friendly"]);
    const aiTone = validTones.has(raw.aiTone) ? raw.aiTone : "professional";
    const provider = raw.provider === "gemini" ? "gemini" : "openrouter";
    const allowProviderFallback = raw.allowProviderFallback !== false;
    const validAutoModes = new Set(["smart", "free", "balanced", "manual"]);
    const openrouterAutoMode = validAutoModes.has(raw.openrouterAutoMode) ? raw.openrouterAutoMode : "smart";

    const openrouterKeys = Array.isArray(raw.openrouterKeys)
      ? parseListInput(raw.openrouterKeys)
      : parseListInput(raw.openrouterKey || "");

    const geminiKeys = Array.isArray(raw.geminiKeys)
      ? parseListInput(raw.geminiKeys)
      : parseListInput(raw.geminiKey || "");

    let openrouterModels;
    if (Array.isArray(raw.openrouterModels)) {
      openrouterModels = parseListInput(raw.openrouterModels);
    } else if (typeof raw.openrouterModel === "string") {
      openrouterModels = parseListInput(raw.openrouterModel);
    } else {
      openrouterModels = [DEFAULT_OR_MODEL];
    }

    let geminiModels;
    if (Array.isArray(raw.geminiModels)) {
      geminiModels = parseListInput(raw.geminiModels).map(m => m.replace(/^models\//, ""));
    } else if (typeof raw.geminiModel === "string") {
      geminiModels = parseListInput(raw.geminiModel).map(m => m.replace(/^models\//, ""));
    } else {
      geminiModels = [DEFAULT_GEMINI_MODEL];
    }

    const styleMode = raw.styleMode === "custom" ? "custom" : "bigovi";
    const eyebrow = typeof raw.eyebrow === "string" ? raw.eyebrow.trim() : "";
    const theme = normalizeTheme(raw.theme);
    const signatureEnabled = Boolean(raw.signatureEnabled);
    const signatureImageUrl =
      typeof raw.signatureImageUrl === "string" ? raw.signatureImageUrl.trim() : DEFAULT_SIGNATURE_URL;
    const signatureAltName =
      typeof raw.signatureAltName === "string" ? raw.signatureAltName.trim() : DEFAULT_SIGNATURE_ALT;
    const rawSigW = Number(raw.signatureWidth);
    const signatureWidth = Number.isFinite(rawSigW)
      ? Math.min(420, Math.max(60, Math.round(rawSigW)))
      : DEFAULT_SIGNATURE_WIDTH;
    const signatureText = typeof raw.signatureText === "string" ? raw.signatureText.trim() : "";
    const signatureFilter = safeCssFilter(raw.signatureFilter);
    const customInstructions = typeof raw.customInstructions === "string" ? raw.customInstructions : "";
    const minWordKeep = clampWordKeep(raw.minWordKeep ?? DEFAULT_MIN_WORD_KEEP);
    const style = typeof raw.style === "string" ? raw.style : DEFAULT_STYLE;
    const openrouterAutoResolved = Boolean(raw.openrouterAutoResolved);

    return {
      setupCompleted,
      configName,
      generationMode,
      aiFunction,
      aiTone,
      provider,
      allowProviderFallback,
      openrouterAutoMode,
      openrouterAutoResolved,
      openrouterKeys,
      openrouterModels,
      geminiKeys,
      geminiModels,
      styleMode,
      eyebrow,
      theme,
      signatureEnabled,
      signatureImageUrl,
      signatureAltName,
      signatureWidth,
      signatureText,
      signatureFilter,
      customInstructions,
      minWordKeep,
      style
    };
  }

  async function getRawConfig() {
    if (!api?.storage?.local) return {};
    return (await api.storage.local.get(STORAGE_KEYS)) || {};
  }

  async function getConfig() {
    const raw = await getRawConfig();
    return normalizeConfig(raw);
  }

  let writeQueue = Promise.resolve();

  function updateConfig(patchOrUpdater) {
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      const raw = await getRawConfig();
      const current = normalizeConfig(raw);
      const patch = typeof patchOrUpdater === "function" ? await patchOrUpdater(current) : patchOrUpdater || {};
      const next = normalizeConfig({ ...current, ...patch });

      const payload = {
        ...next,
        // Keep legacy mirrors aligned so nothing resurrects deleted values
        openrouterKey: next.openrouterKeys[0] || "",
        openrouterModel: next.openrouterModels[0] || "",
        geminiKey: next.geminiKeys[0] || "",
        geminiModel: next.geminiModels[0] || ""
      };

      if (api?.storage?.local) {
        await api.storage.local.set(payload);
      }
      return next;
    });
    return writeQueue;
  }

  async function resolveForGeneration(rawInput) {
    const raw = rawInput || (await getRawConfig());
    const config = normalizeConfig(raw);
    const warnings = [];

    if (raw.provider && raw.provider !== "openrouter" && raw.provider !== "gemini") {
      warnings.push(`Unknown provider "${raw.provider}" — defaulted to OpenRouter.`);
    }

    if (raw.minWordKeep !== undefined && raw.minWordKeep !== "" && raw.minWordKeep !== null) {
      const n = Number(raw.minWordKeep);
      if (!Number.isFinite(n) || n < 50 || n > 100) {
        warnings.push(`Wording retention parameter was invalid — adjusted to ${config.minWordKeep}%.`);
      }
    }

    if (config.styleMode === "custom" && !config.style.trim()) {
      config.style = DEFAULT_STYLE;
      warnings.push("Custom style direction wasn't set — applied the default clean style.");
    } else if (!config.style.trim()) {
      config.style = DEFAULT_STYLE;
    }

    let activeProvider = config.provider;
    const hasOrKey = config.openrouterKeys.length > 0;
    const hasGemKey = config.geminiKeys.length > 0;

    if (activeProvider === "openrouter" && !hasOrKey && hasGemKey) {
      activeProvider = "gemini";
      warnings.push("No OpenRouter API key set — switched to your Gemini key automatically.");
    } else if (activeProvider === "gemini" && !hasGemKey && hasOrKey) {
      activeProvider = "openrouter";
      warnings.push("No Gemini API key set — switched to your OpenRouter key automatically.");
    }
    config.provider = activeProvider;

    let needsOpenRouterAutoSelect = false;
    if (!config.openrouterModels.length) {
      needsOpenRouterAutoSelect = true;
      config.openrouterModels = [DEFAULT_OR_FREE_MODEL, DEFAULT_OR_MODEL];
      if (activeProvider === "openrouter" || (hasOrKey && config.allowProviderFallback)) {
        warnings.push("No OpenRouter model was configured — auto-selected available models.");
      }
    } else if (
      config.openrouterAutoMode !== "manual" &&
      !config.openrouterAutoResolved &&
      config.openrouterModels.length === 1 &&
      config.openrouterModels[0] === DEFAULT_OR_MODEL
    ) {
      needsOpenRouterAutoSelect = true;
    }

    if (!config.geminiModels.length) {
      config.geminiModels = [DEFAULT_GEMINI_MODEL];
      if (activeProvider === "gemini" || (hasGemKey && config.allowProviderFallback)) {
        warnings.push(`No Gemini model was configured — used default "${DEFAULT_GEMINI_MODEL}".`);
      }
    }

    return {
      config,
      warnings,
      needsOpenRouterAutoSelect,
      hasAnyKey: hasOrKey || hasGemKey
    };
  }

  async function getRotationState() {
    if (!api?.storage?.local) return { ...ROTATION_DEFAULTS };
    const { rotationState } = await api.storage.local.get({ rotationState: ROTATION_DEFAULTS });
    return { ...ROTATION_DEFAULTS, ...(rotationState || {}) };
  }

  async function saveRotationState(patch) {
    const current = await getRotationState();
    const next = { ...current, ...(patch || {}) };
    if (api?.storage?.local) {
      await api.storage.local.set({ rotationState: next });
    }
    return next;
  }

  async function resetRotationState() {
    if (api?.storage?.local) {
      await api.storage.local.set({ rotationState: { ...ROTATION_DEFAULTS } });
    }
    return { ...ROTATION_DEFAULTS };
  }

  function onConfigChanged(callback) {
    if (!api?.storage?.onChanged) return () => {};
    const watched = new Set([...STORAGE_KEYS, "rotationState"]);
    const listener = (changes, area) => {
      if (area !== "local") return;
      if (!Object.keys(changes).some(k => watched.has(k))) return;
      getConfig().then(cfg => callback(cfg, changes));
    };
    api.storage.onChanged.addListener(listener);
    return () => api.storage.onChanged.removeListener(listener);
  }

  // ---------- OpenRouter Model Lookup & Key-Aware Auto-Select ----------

  function normalizeOpenRouterModel(m) {
    if (!m || typeof m.id !== "string") return null;
    const id = m.id.trim();
    if (!id) return null;
    const name = String(m.name || id).trim();
    const contextLength = Number(m.context_length || m.top_provider?.context_length || 0);
    const promptRaw = m.pricing?.prompt !== undefined ? Number(m.pricing.prompt) : NaN;
    const compRaw = m.pricing?.completion !== undefined ? Number(m.pricing.completion) : NaN;
    const reqRaw = m.pricing?.request !== undefined ? Number(m.pricing.request) : 0;

    const isDynamicRouter = id === DEFAULT_OR_MODEL || id === DEFAULT_OR_FREE_MODEL || promptRaw < 0;
    const isFree =
      id === DEFAULT_OR_FREE_MODEL ||
      id.endsWith(":free") ||
      (!isDynamicRouter &&
        Number.isFinite(promptRaw) &&
        Number.isFinite(compRaw) &&
        promptRaw === 0 &&
        compRaw === 0 &&
        (!Number.isFinite(reqRaw) || reqRaw === 0));

    const promptCostPerM =
      Number.isFinite(promptRaw) && promptRaw >= 0 ? Math.round(promptRaw * 1_000_000 * 1000) / 1000 : null;
    const completionCostPerM =
      Number.isFinite(compRaw) && compRaw >= 0 ? Math.round(compRaw * 1_000_000 * 1000) / 1000 : null;

    const supportedParams = Array.isArray(m.supported_parameters) ? m.supported_parameters : [];
    const supportsJson =
      id === DEFAULT_OR_FREE_MODEL ||
      id === DEFAULT_OR_MODEL ||
      supportedParams.includes("response_format") ||
      supportedParams.includes("structured_outputs");

    const outMods = Array.isArray(m.architecture?.output_modalities) ? m.architecture.output_modalities : [];
    const modality = String(m.architecture?.modality || "").toLowerCase();
    const textCapable = outMods.length > 0 ? outMods.includes("text") : !modality || modality.includes("text");
    const nonChatPattern =
      /\b(embed|embedding|moderation|rerank|guard|whisper|tts|speech|flux|stable-diffusion|dall-e|imagen)\b/i;
    const isTextChat = textCapable && !nonChatPattern.test(id);

    return {
      id,
      name,
      contextLength,
      isFree,
      isDynamicRouter,
      promptCostPerM,
      completionCostPerM,
      supportsJson,
      isTextChat,
      created: Number(m.created || 0)
    };
  }

  function scoreOpenRouterModel(item, tier) {
    if (!item || !item.isTextChat) return -9999;
    if (!item.isDynamicRouter && item.contextLength > 0 && item.contextLength < 16000) return -9999;
    if (/\b(roleplay|uncensored|heretic|venice|mythomax|airoboros)\b/i.test(item.id)) return -9999;

    let score = 0;
    const id = item.id.toLowerCase();

    if (item.supportsJson) score += 42;
    if (item.contextLength >= 128000) score += 22;
    else if (item.contextLength >= 64000) score += 15;
    else if (item.contextLength >= 32000) score += 8;

    // Penalize pure heavy-thinking models that spend output tokens on reasoning traces
    if (/(?:^|\/|-)(r1|qwq|o1|o3|thinking|reasoner)(?:$|-|:)/i.test(id)) score -= 38;
    // Penalize ultra-small parameter models (<4B) when larger ones exist
    if (/(?:^|-)(0\.5b|1b|1\.5b|2b|3b)(?:$|-|:)/i.test(id)) score -= 30;
    // Penalize vision-specialist models slightly for pure HTML/JSON text tasks
    if (/(?:^|-)(vl|vision|pixtral)(?:$|-|:)/i.test(id)) score -= 12;

    // Proven fast structured-instruction model families
    if (/google\/gemini-2\.5-flash(?!-lite)/.test(id)) score += 58;
    else if (/google\/gemini-2\.5-flash-lite/.test(id)) score += 50;
    else if (/google\/gemini-2\.0-flash/.test(id)) score += 48;
    else if (/openai\/gpt-4\.1-mini/.test(id)) score += 55;
    else if (/openai\/gpt-4o-mini/.test(id)) score += 52;
    else if (/anthropic\/claude-3[.-]5-haiku|anthropic\/claude-haiku/.test(id)) score += 49;
    else if (/meta-llama\/llama-3\.3-70b-instruct/.test(id)) score += 50;
    else if (/qwen\/qwen-?2\.5-72b-instruct|qwen\/qwen3-(?:30b|32b|235b)/.test(id)) score += 45;
    else if (/deepseek\/deepseek-chat/.test(id)) score += 46;
    else if (/mistralai\/mistral-small|mistralai\/mistral-nemo/.test(id)) score += 40;
    else if (/google\/gemma-3-27b-it/.test(id)) score += 38;
    else if (/microsoft\/phi-4/.test(id)) score += 32;

    if (tier === "balanced") {
      const cost = item.promptCostPerM;
      if (cost !== null) {
        if (cost > 0 && cost <= 0.6) score += 30;
        else if (cost > 0.6 && cost <= 1.5) score += 16;
        else if (cost > 3.0) score -= 45;
      }
    }

    return score;
  }

  function autoSelectOpenRouterModels(catalog = [], { mode = "smart", isFreeTier = true, count = 5 } = {}) {
    const effectiveTier = mode === "free" ? "free" : mode === "balanced" ? "balanced" : isFreeTier ? "free" : "balanced";
    const items = Array.isArray(catalog) ? catalog : [];

    if (effectiveTier === "free") {
      const candidates = items
        .filter(m => m && m.isFree && m.id !== DEFAULT_OR_FREE_MODEL)
        .map(m => ({ model: m, score: scoreOpenRouterModel(m, "free") }))
        .filter(x => x.score > -1000)
        .sort((a, b) => b.score - a.score || b.model.contextLength - a.model.contextLength);

      const picked = [];
      const vendorCount = new Map();
      for (const { model } of candidates) {
        if (picked.length >= Math.max(1, count - 1)) break;
        const vendor = model.id.split("/")[0] || model.id;
        const used = vendorCount.get(vendor) || 0;
        if (used >= 2) continue;
        vendorCount.set(vendor, used + 1);
        picked.push(model.id);
      }
      if (!picked.includes(DEFAULT_OR_FREE_MODEL)) {
        picked.push(DEFAULT_OR_FREE_MODEL);
      }
      return { models: picked, tier: "free" };
    }

    // Balanced (funded account): fast, low-cost JSON-capable models + dynamic routers
    const paidCandidates = items
      .filter(m => m && !m.isFree && !m.isDynamicRouter && (m.promptCostPerM ?? 99) <= 2.5)
      .map(m => ({ model: m, score: scoreOpenRouterModel(m, "balanced") }))
      .filter(x => x.score > 20)
      .sort((a, b) => b.score - a.score);

    const picked = [];
    const seenVendors = new Set();
    for (const { model } of paidCandidates) {
      if (picked.length >= 3) break;
      const vendor = model.id.split("/")[0] || model.id;
      if (seenVendors.has(vendor)) continue;
      seenVendors.add(vendor);
      picked.push(model.id);
    }

    if (!picked.length) {
      picked.push("google/gemini-2.5-flash", "openai/gpt-4o-mini");
    }
    if (!picked.includes(DEFAULT_OR_MODEL)) picked.push(DEFAULT_OR_MODEL);
    if (!picked.includes(DEFAULT_OR_FREE_MODEL)) picked.push(DEFAULT_OR_FREE_MODEL);

    return { models: picked.slice(0, count), tier: "balanced" };
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function inspectOpenRouterKey(apiKey) {
    const clean = String(apiKey || "").trim();
    if (!clean) return { ok: false, isFreeTier: true, reason: "empty" };
    try {
      const res = await fetchWithTimeout(
        "https://openrouter.ai/api/v1/key",
        { headers: { Authorization: `Bearer ${clean}` } },
        6500
      );
      if (!res.ok) {
        return { ok: false, status: res.status, isFreeTier: true };
      }
      const json = await res.json();
      const data = json?.data || json || {};
      const limitRemaining = typeof data.limit_remaining === "number" ? data.limit_remaining : null;
      const isFreeTier = Boolean(data.is_free_tier) || (limitRemaining !== null && limitRemaining <= 0);
      return {
        ok: true,
        isFreeTier,
        label: data.label || "",
        limitRemaining,
        usage: typeof data.usage === "number" ? data.usage : null
      };
    } catch (err) {
      return { ok: false, isFreeTier: true, error: err?.message || "Network error" };
    }
  }

  async function fetchOpenRouterCatalog({ force = false, apiKey = "" } = {}) {
    if (!force && api?.storage?.local) {
      const { orCatalogCache } = await api.storage.local.get({ orCatalogCache: null });
      if (
        orCatalogCache &&
        Array.isArray(orCatalogCache.items) &&
        orCatalogCache.items.length > 0 &&
        Date.now() - (orCatalogCache.updatedAt || 0) < CATALOG_TTL_MS
      ) {
        return orCatalogCache.items;
      }
    }

    const headers = {};
    if (apiKey && String(apiKey).trim()) {
      headers.Authorization = `Bearer ${String(apiKey).trim()}`;
    }
    const res = await fetchWithTimeout("https://openrouter.ai/api/v1/models", { headers }, 12000);
    if (!res.ok) throw new Error(`OpenRouter catalog HTTP ${res.status}`);
    const body = await res.json();
    const rawList = Array.isArray(body?.data) ? body.data : [];

    const builtins = [
      normalizeOpenRouterModel({
        id: DEFAULT_OR_FREE_MODEL,
        name: "OpenRouter Free Router (Auto Free)",
        context_length: 131072,
        pricing: { prompt: "0", completion: "0" },
        supported_parameters: ["response_format"]
      }),
      normalizeOpenRouterModel({
        id: DEFAULT_OR_MODEL,
        name: "OpenRouter Auto Router",
        context_length: 131072,
        pricing: { prompt: "-1", completion: "-1" },
        supported_parameters: ["response_format"]
      })
    ];

    const seen = new Set();
    const items = [];
    for (const entry of [...builtins, ...rawList.map(normalizeOpenRouterModel)]) {
      if (!entry || !entry.isTextChat || seen.has(entry.id)) continue;
      seen.add(entry.id);
      items.push(entry);
    }

    if (api?.storage?.local && items.length) {
      await api.storage.local.set({
        orCatalogCache: { updatedAt: Date.now(), items }
      });
    }
    return items;
  }

  async function fetchGeminiCatalog({ apiKey = "", force = false } = {}) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      throw new Error("Add at least one Gemini API key first to load Gemini models.");
    }
    if (!force && api?.storage?.local) {
      const { geminiCatalogCache } = await api.storage.local.get({ geminiCatalogCache: null });
      if (
        geminiCatalogCache &&
        Array.isArray(geminiCatalogCache.items) &&
        geminiCatalogCache.items.length > 0 &&
        Date.now() - (geminiCatalogCache.updatedAt || 0) < CATALOG_TTL_MS
      ) {
        return geminiCatalogCache.items;
      }
    }

    const res = await fetchWithTimeout(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
      { headers: { "x-goog-api-key": cleanKey } },
      10000
    );
    if (!res.ok) throw new Error(`Gemini catalog HTTP ${res.status}`);
    const data = await res.json();
    const items = (data?.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map(m => {
        const id = String(m.name || "").replace(/^models\//, "");
        return {
          id,
          name: m.displayName || id,
          contextLength: Number(m.inputTokenLimit || 0),
          isFree: /flash/i.test(id),
          isDynamicRouter: false,
          promptCostPerM: null,
          completionCostPerM: null,
          supportsJson: true,
          isTextChat: !/\b(embedding|imagen|veo|aqa|tts)\b/i.test(id)
        };
      })
      .filter(m => m.id && m.isTextChat)
      .sort((a, b) => a.id.localeCompare(b.id));

    if (api?.storage?.local && items.length) {
      await api.storage.local.set({
        geminiCatalogCache: { updatedAt: Date.now(), items }
      });
    }
    return items;
  }

  // ---------- UI Formatting Helpers ----------

  function maskKey(key) {
    const clean = String(key || "").trim();
    if (!clean) return "";
    if (clean.length <= 10) return `${clean.slice(0, 3)}••••${clean.slice(-2)}`;
    return `${clean.slice(0, 7)}••••${clean.slice(-4)}`;
  }

  function shortModelName(modelId) {
    const raw = String(modelId || "").trim();
    if (!raw) return "Auto";
    if (raw === DEFAULT_OR_FREE_MODEL) return "OpenRouter Free (Auto)";
    if (raw === DEFAULT_OR_MODEL) return "OpenRouter Auto";
    const slug = raw.split("/").pop() || raw;
    const isFree = slug.endsWith(":free");
    const clean = slug.replace(/:free$/i, "").replace(/[-_]+/g, " ");
    const titled = clean
      .replace(/\b[a-z]/g, ch => ch.toUpperCase())
      .replace(/\b(\d+)([bmk])\b/gi, (_, d, u) => d + u.toUpperCase())
      .replace(/\bGpt\b/g, "GPT")
      .replace(/\bIt\b/g, "IT");
    return isFree ? `${titled} (Free)` : titled;
  }

  function formatContextLength(tokens) {
    const n = Number(tokens || 0);
    if (!n) return "";
    if (n >= 1_000_000) return `${Math.round((n / 1_000_000) * 10) / 10}M`;
    if (n >= 1000) return `${Math.round(n / 1024)}K`;
    return `${n}`;
  }

  function formatPriceBadge(item) {
    if (!item) return "";
    if (item.isFree) return "FREE";
    if (item.isDynamicRouter) return "AUTO";
    if (item.promptCostPerM !== null) {
      return item.promptCostPerM < 0.01 ? "<$0.01/M" : `$${item.promptCostPerM}/M`;
    }
    return "";
  }

  function exportConfigPayload(cfg, { includeKeys = false } = {}) {
    const c = normalizeConfig(cfg);
    const payload = {
      schema: "bmail-config-v1",
      name: c.configName || "Custom BMail Config",
      exportedAt: new Date().toISOString(),
      theme: c.theme,
      signature: {
        enabled: c.signatureEnabled,
        imageUrl: c.signatureImageUrl,
        altName: c.signatureAltName,
        width: c.signatureWidth,
        text: c.signatureText,
        filter: c.signatureFilter
      },
      defaults: {
        generationMode: c.generationMode,
        aiFunction: c.aiFunction,
        aiTone: c.aiTone,
        provider: c.provider,
        allowProviderFallback: c.allowProviderFallback,
        openrouterAutoMode: c.openrouterAutoMode,
        openrouterModels: c.openrouterModels,
        geminiModels: c.geminiModels,
        styleMode: c.styleMode,
        eyebrow: c.eyebrow,
        customInstructions: c.customInstructions,
        minWordKeep: c.minWordKeep,
        style: c.style
      }
    };
    if (includeKeys) {
      payload.keys = {
        openrouterKeys: c.openrouterKeys,
        geminiKeys: c.geminiKeys
      };
    }
    return payload;
  }

  async function importConfigPayload(input) {
    const parsed = typeof input === "string" ? JSON.parse(input) : input;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid .bmail config: expected a JSON object.");
    }

    const d = parsed.defaults && typeof parsed.defaults === "object" ? parsed.defaults : parsed;
    const sig = parsed.signature && typeof parsed.signature === "object" ? parsed.signature : parsed;
    const k = parsed.keys && typeof parsed.keys === "object" ? parsed.keys : parsed;

    const patch = { setupCompleted: true };

    if (typeof parsed.name === "string" && parsed.name.trim()) {
      patch.configName = parsed.name.trim();
    }

    if (parsed.theme && typeof parsed.theme === "object") {
      patch.theme = normalizeTheme(parsed.theme);
    }

    if ("enabled" in sig || "signatureEnabled" in sig) {
      patch.signatureEnabled = Boolean(sig.enabled ?? sig.signatureEnabled);
    }
    if ("imageUrl" in sig || "signatureImageUrl" in sig) {
      patch.signatureImageUrl = sig.imageUrl ?? sig.signatureImageUrl;
    }
    if ("altName" in sig || "signatureAltName" in sig) {
      patch.signatureAltName = sig.altName ?? sig.signatureAltName;
    }
    if ("width" in sig || "signatureWidth" in sig) {
      patch.signatureWidth = sig.width ?? sig.signatureWidth;
    }
    if ("text" in sig || "signatureText" in sig) {
      patch.signatureText = sig.text ?? sig.signatureText;
    }
    if ("filter" in sig || "signatureFilter" in sig) {
      patch.signatureFilter = sig.filter ?? sig.signatureFilter;
    }

    const defaultFields = [
      "generationMode",
      "aiFunction",
      "aiTone",
      "provider",
      "allowProviderFallback",
      "openrouterAutoMode",
      "openrouterModels",
      "geminiModels",
      "styleMode",
      "eyebrow",
      "customInstructions",
      "minWordKeep",
      "style"
    ];
    for (const f of defaultFields) {
      if (d[f] !== undefined) patch[f] = d[f];
    }

    // Only overwrite API keys if explicitly provided & non-empty in uploaded config
    if (Array.isArray(k.openrouterKeys) && k.openrouterKeys.length) {
      patch.openrouterKeys = k.openrouterKeys;
    } else if (typeof k.openrouterKey === "string" && k.openrouterKey.trim()) {
      patch.openrouterKeys = [k.openrouterKey.trim()];
    }
    if (Array.isArray(k.geminiKeys) && k.geminiKeys.length) {
      patch.geminiKeys = k.geminiKeys;
    } else if (typeof k.geminiKey === "string" && k.geminiKey.trim()) {
      patch.geminiKeys = [k.geminiKey.trim()];
    }

    if (Array.isArray(patch.openrouterModels) && patch.openrouterModels.length) {
      patch.openrouterAutoResolved = true;
    }

    return updateConfig(patch);
  }

  function applyUiTheme(cfg, rootEl) {
    const target = rootEl || (typeof document !== "undefined" ? document.documentElement : null);
    if (!target || !target.style) return;
    const t = normalizeTheme(cfg?.theme);
    target.style.setProperty("--bg", t.bgPage);
    target.style.setProperty("--card", t.bgContainer);
    target.style.setProperty("--ink", t.ink);
    target.style.setProperty("--ink-soft", (t.accents && t.accents[1]) || t.ink);
    target.style.setProperty("--body", t.body);
    target.style.setProperty("--muted", t.desc || t.muted);
    target.style.setProperty("--border", t.border);
    target.style.setProperty("--border-strong", t.muted || t.border);
    target.style.setProperty("--card-tint", t.cardBg);
  }

  function getSenderTokens(cfg) {
    const tokens = new Set(["bigovi", "aka"]);
    const alt = String(cfg?.signatureAltName || "").toLowerCase();
    for (const w of alt.match(/[\p{L}\p{N}]+/gu) || []) {
      if (w.length >= 2) tokens.add(w);
    }
    return tokens;
  }

  globalThis.BCRConfig = {
    DEFAULTS,
    DEFAULT_MIN_WORD_KEEP,
    DEFAULT_OR_MODEL,
    DEFAULT_OR_FREE_MODEL,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_SIGNATURE_URL,
    DEFAULT_SIGNATURE_ALT,
    DEFAULT_SIGNATURE_WIDTH,
    DEFAULT_THEME,
    DEFAULT_STYLE,
    ROTATION_DEFAULTS,
    parseListInput,
    clampWordKeep,
    normalizeTheme,
    normalizeConfig,
    exportConfigPayload,
    importConfigPayload,
    applyUiTheme,
    getRawConfig,
    getConfig,
    updateConfig,
    resolveForGeneration,
    getRotationState,
    saveRotationState,
    resetRotationState,
    onConfigChanged,
    getSenderTokens,
    maskKey,
    shortModelName,
    formatContextLength,
    formatPriceBadge,
    openrouter: {
      normalizeModel: normalizeOpenRouterModel,
      scoreModel: scoreOpenRouterModel,
      autoSelectModels: autoSelectOpenRouterModels,
      inspectKey: inspectOpenRouterKey,
      fetchCatalog: fetchOpenRouterCatalog
    },
    gemini: {
      fetchCatalog: fetchGeminiCatalog
    }
  };
})();
