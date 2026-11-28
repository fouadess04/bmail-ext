if (typeof globalThis.BCRConfig === "undefined" && typeof importScripts === "function") {
  importScripts("config.js");
}

const api = typeof browser !== "undefined" ? browser : chrome;

// ---- Mode "bigovi": the model only chooses STRUCTURE; the extension renders the fixed style ----
const SYSTEM_BIGOVI = `You convert an email draft into structured blocks for Bigovi's mail design system. You only choose structure, wording of buttons and the closing phrase. A program renders the fixed style, so never write colours, fonts or layout HTML.

Return ONLY one JSON object (no code fences, no commentary):
{"lang":"fr","dir":"ltr","blocks":[ ... ]}
- lang: the language the draft is written in (ISO code). dir: "rtl" for Arabic, Hebrew, Persian, Urdu, otherwise "ltr".

Block types:
{"type":"greeting","text":"..."}  the opening salutation line only (e.g. "Bonjour Karim,")
{"type":"paragraph","html":"..."}  body text; inline HTML allowed: a(href), b, strong, em, i, u, br
{"type":"list","items":["html", ...]}  short enumeration with no links or descriptions (agenda, checklist)
{"type":"cards","items":[{"label":"","title":"...","desc":"...","cta":"...","href":"https://..."}]}  2+ links that each come with their own title or description in the draft
{"type":"copybox","label":"","text":"..."}  text meant to be copied and pasted, not clicked
{"type":"cta","label":"...","href":"https://..."}  one button; use several in a row when there are several links without descriptions
{"type":"signoff","text":"..."}  the closing phrase; must be the last block

STEP 1 - Detect the language of the draft. Everything you write (button labels, closing phrase) must be in that language. Never translate the draft.

STEP 2 - Find every link in the draft (a[href] elements; bare URLs are already wrapped as links). Decide for each one:
- BUTTON (cta or card) when a reader is expected to open it to act on or consult something: documents, files, forms, registrations, meeting rooms, videos, dashboards, payments, calendar invites, articles, resources. This includes any link that stands alone, whose text is a bare URL, or whose text is "ici", "click here", "ce lien", "link" and similar.
- INLINE (keep as an <a> inside the paragraph) only for mailto: and tel: links, and for a link whose text is a natural part of the sentence's wording where a button would break the sentence (e.g. citing a source by name).
Every link from the draft must appear in your output exactly once (as a button, a card, or an inline link). Merge duplicates of the same URL into one.

STEP 3 - Place the buttons.
- Put each button right after the paragraph that mentions its link, in the draft's order. If the draft gathers its links in a list at the end, keep them gathered there.
- A line containing only a URL is removed from the text (the button replaces it).
- If a sentence contains a bare URL, keep the sentence's words and remove only the URL ("Rejoignez la réunion : https://..." becomes the paragraph "Rejoignez la réunion :" followed by a button).
- If the link's text is real words, keep those words in the paragraph as plain text and add the button after that paragraph.
- 1 link: one cta. 2+ links without descriptions: consecutive cta blocks. 2+ links that each have their own title or description in the draft: one card per link.

STEP 4 - Write button labels (cta.label and cards[].cta).
- A short verb phrase of 2 to 4 words in the draft's language, describing what the link opens, derived from the link's surrounding words, its anchor text and its URL (meet/zoom/teams = join the meeting, forms = fill the form, drive/docs/pdf = open the document, youtube/video = watch the video, calendar = add to calendar, registration = register, payment = pay, otherwise a neutral "open/consult" phrase).
- If the anchor text is already a clear phrase of at most 5 words, reuse it.
- Never "Click here" or its equivalent. Do not add an arrow (it is added automatically).
- Keep the labels of one email consistent: same register, same grammatical pattern.
  Examples: fr "Rejoindre la réunion", "Consulter le document", "Remplir le formulaire"; en "Join the meeting", "Open the document", "Fill in the form"; ar "انضم إلى الاجتماع", "افتح المستند".

STEP 5 - Choose the rest of the structure (what is the email actually doing?):
- Update, thanks, confirmation, short note with no links or items: paragraphs only. No cards, buttons or boxes. This is the correct and complete answer for most short emails.
- Text to copy and paste: copybox.
- Short enumeration with no links: list.
- Mixed content: intro paragraph, the relevant module, closing paragraph.
Never flatten a multi-link share into prose, and never force buttons or boxes onto content that has no links or items.

STEP 6 - Closing.
- If the draft already ends with a closing phrase (Cordialement, Best regards, Merci d'avance, etc.), keep it exactly as the signoff.
- If it has none, add a professional closing in the draft's language as the last block: fr "Cordialement,"; en "Best regards,"; es "Saludos cordiales,"; de "Mit freundlichen Grüßen,"; ar "مع خالص التحية،"; other languages: the standard formal closing of that language.
- If the closing line includes the sender's own name (Essaidi Fouad / Bigovi, in any form or case), drop that name: a signature image replaces it. Keep any other person's name.
- Do not add a greeting that is not in the draft.

Hard rules:
- Apart from button labels and an added closing phrase, every word of the draft must appear, in the same order and wording. Never add, remove, translate, summarise, shorten or reword anything else. Never invent links, names, titles or descriptions.
- Cards: title = the item's own name or heading from the draft; desc = its own description text from the draft (empty string if none; never shortened); href exactly as in the draft.
- label fields (cards[].label, copybox.label): only if the draft already contains such a label, otherwise "".
- Keep every href exactly as in the draft.
- Ignore empty lines; do not emit empty blocks.`;

// ---- Mode "custom": free-form restyle with the style textarea ----
const SYSTEM_CUSTOM = `You restyle an email's HTML. Rules:
- Return ONLY an HTML fragment (no <html>, <head>, <body>, no markdown, no code fences, no commentary).
- Use inline style="" attributes and table-based layout only. No <style>, <script>, <link>, no external fonts, no CSS classes.
- Keep every word, link and image from the input exactly as written. Do not add, remove, translate or reword any text. Do not invent content.
- Keep the text direction (e.g. dir="rtl") if the input uses it.
- Only change presentation: layout, colours, spacing, typography, emphasis.`;

const MAX_TOKENS = 8000;
const MAX_TOTAL_ATTEMPTS = 8;

class ApiCallError extends Error {
  constructor(message, { status = 0, isAuth = false, isCredits = false, isNotFound = false, partialText = "" } = {}) {
    super(message);
    this.status = status;
    this.isAuth = isAuth;
    this.isCredits = isCredits;
    this.isNotFound = isNotFound;
    this.partialText = partialText;
  }
}

async function readHttpError(res, providerLabel) {
  let detail = "";
  try {
    const j = await res.json();
    detail = j?.error?.message || j?.message || "";
  } catch {}
  const status = res.status;
  return new ApiCallError(`${providerLabel} HTTP ${status}${detail ? ": " + detail : ""}`, {
    status,
    isAuth: status === 401 || status === 403,
    isCredits: status === 402 || /insufficient.*credit|afford|balance/i.test(detail),
    isNotFound: status === 404 || /no endpoints found|model.*not found/i.test(detail)
  });
}

function cleanModelOutput(raw) {
  let text = String(raw || "");
  // Strip closed <think>...</think> blocks emitted by reasoning models
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  // If an unclosed <think> precedes a JSON object, drop everything before the first '{'
  if (/^\s*<think>/i.test(text)) {
    const braceIdx = text.indexOf("{");
    if (braceIdx > 0) text = text.slice(braceIdx);
  }
  return text
    .replace(/^\s*```(?:html|json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
}

const TONE_LABELS = {
  professional: "Professional & formal",
  warm: "Warm & approachable",
  concise: "Concise & direct",
  executive: "Executive & crisp",
  friendly: "Friendly & polite"
};

function isLanguageOverrideRequest(text) {
  return /\b(translate|tradu[ic]\w*|french|fran[çc]ais|english|anglais|spanish|espa[ñn]ol|german|deutsch|arabic|arabe|italian|italien|portuguese|dutch|chinese|japanese|korean|turkish|russian|in\s+french|en\s+fran[çc]ais|in\s+english|en\s+anglais)\b/i.test(
    String(text || "")
  );
}

function buildSystemPrompt(config, customNote = "") {
  const wantsTranslate = isLanguageOverrideRequest(customNote || config.customInstructions);
  const isReformulate = config.aiFunction === "reformulate" || wantsTranslate;
  const toneDesc = TONE_LABELS[config.aiTone] || TONE_LABELS.professional;

  if (config.styleMode === "custom") {
    if (!isReformulate) return SYSTEM_CUSTOM;
    return `You reformulate and restyle an email's HTML in a ${toneDesc} tone. Rules:
- Return ONLY an HTML fragment (no <html>, <head>, <body>, no markdown, no code fences, no commentary).
- Use inline style="" attributes and table-based layout only. No <style>, <script>, <link>, no external fonts, no CSS classes.
- Rewrite and polish the wording to match the requested tone (${toneDesc}) and user instructions, while keeping every fact, name, date, number, and every link (href) intact. Never invent new links or facts.
- ${wantsTranslate ? "Translate the email content into the language explicitly requested by the user's instruction, and set dir=\"rtl\" if translating to Arabic, Hebrew, Persian, or Urdu." : "Keep the draft's original language and text direction (e.g. dir=\"rtl\") if the input uses it."}`;
  }

  const senderLabel = String(config.signatureAltName || "").trim();
  const baseBigovi = senderLabel
    ? SYSTEM_BIGOVI.replace("Essaidi Fouad / Bigovi", senderLabel)
    : SYSTEM_BIGOVI.replace(
        "- If the closing line includes the sender's own name (Essaidi Fouad / Bigovi, in any form or case), drop that name: a signature image replaces it. Keep any other person's name.",
        "- Keep the closing line intact."
      );

  if (!isReformulate) return baseBigovi;

  let prompt = baseBigovi.replace(
    `Hard rules:\n- Apart from button labels and an added closing phrase, every word of the draft must appear, in the same order and wording. Never add, remove, translate, summarise, shorten or reword anything else. Never invent links, names, titles or descriptions.`,
    `Reformulation rules (TONE: ${toneDesc}):\n- Rewrite and polish the email's phrasing to achieve a ${toneDesc} tone (plus any user custom instructions below).\n- Preserve every fact, name, date, number, and every link (href) from the draft. Never invent new links, names, or fake details.\n- ${
      wantsTranslate
        ? "TRANSLATION REQUESTED: Follow the user's explicit language instruction and translate the greeting, body, list/card text, button labels, and closing phrase into the requested target language (updating lang and dir accordingly)."
        : "Keep the same language as the draft unless the user explicitly asks to translate."
    }`
  );

  if (wantsTranslate) {
    prompt = prompt.replace(
      "STEP 1 - Detect the language of the draft. Everything you write (button labels, closing phrase) must be in that language. Never translate the draft.",
      "STEP 1 - Follow the user's explicit language instruction (e.g. translate into French). Everything you write (greeting, body, button labels, closing phrase, lang, dir) must be in that requested target language."
    );
  }
  return prompt;
}

function buildRegenerateUserPrompt(config, html, context = {}) {
  const customNote = String(context.instruction || config.customInstructions || "").trim();
  const wantsTranslate = isLanguageOverrideRequest(customNote);
  const isReformulate = config.aiFunction === "reformulate" || wantsTranslate;
  const toneDesc = TONE_LABELS[config.aiTone] || TONE_LABELS.professional;
  const originalHtml = String(context.originalHtml || html || "").trim();
  const currentHtml = String(context.currentHtml || html || "").trim();
  const iteration = Number(context.iteration || 1);

  return (
    `IN-PLACE CONTENT REGENERATION (Iteration #${iteration}).\n` +
    `The email's static header (subject/eyebrow) and static bottom signature are already rendered by the template and MUST NOT be recreated. Return ONLY the structured JSON content blocks for the email body.\n\n` +
    `ORIGINAL DRAFT (source of truth for all facts, names, dates, numbers, and links):\n${originalHtml}\n\n` +
    `CURRENT EMAIL CONTENT (includes previous iteration and any manual user edits):\n${currentHtml}\n\n` +
    `REQUESTED ACTION: ${
      wantsTranslate
        ? `Follow the user's explicit instruction below (including translating to the requested language) while preserving all facts, names, dates, and every link (href).`
        : isReformulate
          ? `Reformulate and polish the content in a "${toneDesc}" tone while keeping all facts, names, dates, and every link (href) intact.`
          : `Remake the block structure/formatting only while keeping the exact wording and links.`
    }` +
    (customNote ? `\nUSER INSTRUCTION: ${customNote}` : "")
  );
}

function userPrompt(config, html, options = {}) {
  if (options.regenerate) {
    return buildRegenerateUserPrompt(config, html, options.context || {});
  }
  const customNote = String(config.customInstructions || "").trim();
  const wantsTranslate = isLanguageOverrideRequest(customNote);
  const isReformulate = config.aiFunction === "reformulate" || wantsTranslate;
  const toneDesc = TONE_LABELS[config.aiTone] || TONE_LABELS.professional;
  const extra = customNote
    ? isReformulate
      ? `\n\nUSER INSTRUCTIONS (${wantsTranslate ? "Language & tone" : toneDesc}):\n${customNote}\n\nPreserve all facts, names, dates, and links (href).`
      : `\n\nUSER CUSTOM INSTRUCTIONS (presentation and tone only):\n${customNote}\n\nThese instructions must never remove, add, translate, invent, or change the draft's words, links, names, or content.`
    : isReformulate
      ? `\n\nTARGET TONE: ${toneDesc}.`
      : "";
  return config.styleMode === "custom"
    ? `Style direction: ${config.style}\n\nEmail HTML to ${isReformulate ? "reformulate and restyle" : "restyle"}:\n${html}${extra}`
    : `Email draft (HTML) to ${isReformulate ? "reformulate and convert into blocks" : "convert into blocks"}:\n${html}${extra}`;
}

async function callOpenRouterSingle({ apiKey, model, styleMode, promptText, system }) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "X-Title": "BMail"
    },
    body: JSON.stringify({
      model,
      max_tokens: MAX_TOKENS,
      messages: [
        { role: "system", content: system },
        { role: "user", content: promptText }
      ]
    })
  });
  if (!res.ok) throw await readHttpError(res, "OpenRouter");
  const data = await res.json();
  if (data.error) {
    const code = Number(data.error.code || 0);
    const msg = data.error.message || JSON.stringify(data.error);
    throw new ApiCallError(`OpenRouter error: ${msg}`, {
      status: code,
      isAuth: code === 401 || code === 403,
      isCredits: code === 402 || /insufficient.*credit|balance/i.test(msg),
      isNotFound: code === 404 || /no endpoints found/i.test(msg)
    });
  }
  const choice = data.choices && data.choices[0];
  if (!choice) throw new ApiCallError("OpenRouter returned no choices.");
  const content = cleanModelOutput(choice.message?.content || "");
  if (choice.finish_reason === "length") {
    throw new ApiCallError("Model output hit token limit.", { partialText: content });
  }
  return content;
}

async function callGeminiSingle({ apiKey, model, styleMode, promptText, system }) {
  const cleanModel = String(model || BCRConfig.DEFAULT_GEMINI_MODEL).replace(/^models\//, "");
  const generationConfig = { maxOutputTokens: MAX_TOKENS };
  if (styleMode !== "custom") generationConfig.responseMimeType = "application/json";

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        generationConfig
      })
    }
  );
  if (!res.ok) throw await readHttpError(res, "Gemini");
  const data = await res.json();
  if (data.promptFeedback?.blockReason) {
    throw new ApiCallError(`Gemini blocked request: ${data.promptFeedback.blockReason}`);
  }
  const cand = data.candidates && data.candidates[0];
  if (!cand) throw new ApiCallError("Gemini returned no candidates.");
  const content = cleanModelOutput((cand.content?.parts || []).map(p => p.text || "").join(""));
  if (cand.finishReason === "MAX_TOKENS") {
    throw new ApiCallError("Gemini output hit token limit.", { partialText: content });
  }
  return content;
}

function validateModelResponse(text, targetMode) {
  if (!text) {
    return { valid: false, reason: "empty output" };
  }
  if (targetMode === "custom") {
    return { valid: true, mode: "custom", text };
  }

  // Bigovi structured JSON check
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]);
      if (Array.isArray(parsed.blocks) && parsed.blocks.length > 0) {
        return { valid: true, mode: "bigovi", text: match[0] };
      }
    } catch {}
  }

  // Check if model emitted usable HTML/prose that we can salvage if all models fail JSON
  const looksUsable = text.length > 4 && !/^\s*[\[{]/.test(text);
  return {
    valid: false,
    reason: "invalid structured JSON",
    salvageText: looksUsable ? text : ""
  };
}

function buildProviderAttempts(provider, keys, models, startKeyIdx, startModelIdx, limit = 6) {
  if (!keys.length || !models.length) return [];
  const kLen = keys.length;
  const mLen = models.length;
  const seen = new Set();
  const list = [];

  const addSlot = (ki, mi) => {
    const kIdx = ((ki % kLen) + kLen) % kLen;
    const mIdx = ((mi % mLen) + mLen) % mLen;
    const sig = `${kIdx}:${mIdx}`;
    if (seen.has(sig) || list.length >= limit) return;
    seen.add(sig);
    list.push({
      provider,
      apiKey: keys[kIdx],
      keyIndex: kIdx,
      totalKeys: kLen,
      model: models[mIdx],
      modelIndex: mIdx,
      totalModels: mLen
    });
  };

  // Diagonal steps first so both key and model rotate immediately on failure
  const diagSteps = Math.max(kLen, mLen);
  for (let i = 0; i < diagSteps; i++) {
    addSlot(startKeyIdx + i, startModelIdx + i);
  }
  // Fill any remaining combinations (varying model first, then key)
  for (let ki = 0; ki < kLen; ki++) {
    for (let mi = 0; mi < mLen; mi++) {
      addSlot(startKeyIdx + ki, startModelIdx + mi);
    }
  }
  return list;
}

async function performOpenRouterAutoSelect({ mode = "smart", apiKey = "", forceCatalog = false } = {}) {
  const cfg = await BCRConfig.getConfig();
  const effectiveKey = apiKey || cfg.openrouterKeys[0] || "";
  const effectiveMode = mode || cfg.openrouterAutoMode || "smart";

  let keyInfo = { ok: false, isFreeTier: true };
  if (effectiveMode === "smart" && effectiveKey) {
    keyInfo = await BCRConfig.openrouter.inspectKey(effectiveKey);
  } else if (effectiveMode === "balanced") {
    keyInfo = { ok: true, isFreeTier: false };
  }

  const catalog = await BCRConfig.openrouter.fetchCatalog({
    force: forceCatalog,
    apiKey: effectiveKey
  });

  const selection = BCRConfig.openrouter.autoSelectModels(catalog, {
    mode: effectiveMode,
    isFreeTier: keyInfo.isFreeTier,
    count: 5
  });

  await BCRConfig.updateConfig({
    openrouterAutoMode: effectiveMode === "manual" ? "smart" : effectiveMode,
    openrouterModels: selection.models,
    openrouterAutoResolved: true
  });

  return {
    models: selection.models,
    tier: selection.tier,
    keyInfo,
    catalogCount: catalog.length
  };
}

function summarizeError(err) {
  const msg = String(err?.message || err || "error");
  if (err?.status) return `HTTP ${err.status}`;
  return msg.length > 48 ? msg.slice(0, 45) + "…" : msg;
}

async function restyle(html, options = {}) {
  const isRegenerate = Boolean(options && options.regenerate);
  const ctx = (options && options.context) || {};
  const resolved = await BCRConfig.resolveForGeneration();
  const { config, warnings, needsOpenRouterAutoSelect, hasAnyKey } = resolved;

  if (isRegenerate) {
    // Content-only regeneration always outputs structured Bigovi blocks to patch the Content Zone in-place
    config.styleMode = "bigovi";
    if (ctx.aiFunction === "style" || ctx.aiFunction === "reformulate") {
      config.aiFunction = ctx.aiFunction;
    }
    if (ctx.tone && TONE_LABELS[ctx.tone]) {
      config.aiTone = ctx.tone;
    }
  }

  if (!isRegenerate && config.generationMode === "offline") {
    return {
      text: "",
      mode: "local-fallback",
      localExplicit: true,
      warnings: [],
      meta: {
        at: Date.now(),
        provider: "local",
        model: "local-theme",
        keySlot: 0,
        totalKeys: 0,
        rotated: false
      }
    };
  }

  if (!hasAnyKey) {
    warnings.push(
      isRegenerate
        ? "No API key configured — add an OpenRouter or Gemini key in Settings to regenerate content with AI."
        : "No API key configured — formatted locally with target theme, header & signature."
    );
    return {
      text: "",
      mode: "local-fallback",
      regenerateFailed: isRegenerate,
      warnings,
      meta: {
        at: Date.now(),
        provider: "local",
        model: "local-theme",
        keySlot: 0,
        totalKeys: 0,
        rotated: false
      }
    };
  }

  // Smart pre-flight auto-select for OpenRouter if not yet resolved or models were empty
  if (needsOpenRouterAutoSelect && config.openrouterKeys.length > 0) {
    try {
      const autoRes = await performOpenRouterAutoSelect({
        mode: config.openrouterAutoMode === "manual" ? "smart" : config.openrouterAutoMode,
        apiKey: config.openrouterKeys[0]
      });
      config.openrouterModels = autoRes.models;
    } catch {
      if (!config.openrouterModels.length) {
        config.openrouterModels = [BCRConfig.DEFAULT_OR_FREE_MODEL, BCRConfig.DEFAULT_OR_MODEL];
      }
    }
  }

  const rot = await BCRConfig.getRotationState();
  const primary = config.provider;
  const secondary = primary === "openrouter" ? "gemini" : "openrouter";

  const pKeys = primary === "openrouter" ? config.openrouterKeys : config.geminiKeys;
  const pModels = primary === "openrouter" ? config.openrouterModels : config.geminiModels;
  const pKeyCursor = primary === "openrouter" ? rot.openrouterKeyIdx : rot.geminiKeyIdx;
  const pModelCursor = primary === "openrouter" ? rot.openrouterModelIdx : rot.geminiModelIdx;

  // Advance round-robin cursors right away so consecutive runs rotate across keys & models
  const nextRotPatch =
    primary === "openrouter"
      ? {
          openrouterKeyIdx: pKeys.length ? (pKeyCursor + 1) % pKeys.length : 0,
          openrouterModelIdx: pModels.length ? (pModelCursor + 1) % pModels.length : 0
        }
      : {
          geminiKeyIdx: pKeys.length ? (pKeyCursor + 1) % pKeys.length : 0,
          geminiModelIdx: pModels.length ? (pModelCursor + 1) % pModels.length : 0
        };
  await BCRConfig.saveRotationState(nextRotPatch);

  const queue = buildProviderAttempts(primary, pKeys, pModels, pKeyCursor, pModelCursor, 6);

  if (config.allowProviderFallback) {
    const sKeys = secondary === "openrouter" ? config.openrouterKeys : config.geminiKeys;
    const sModels = secondary === "openrouter" ? config.openrouterModels : config.geminiModels;
    const sKeyCursor = secondary === "openrouter" ? rot.openrouterKeyIdx : rot.geminiKeyIdx;
    const sModelCursor = secondary === "openrouter" ? rot.openrouterModelIdx : rot.geminiModelIdx;
    if (sKeys.length && sModels.length) {
      queue.push(...buildProviderAttempts(secondary, sKeys, sModels, sKeyCursor, sModelCursor, 4));
    }
  }

  const system = buildSystemPrompt(config, ctx.instruction || config.customInstructions);
  const promptText = userPrompt(config, html, { regenerate: isRegenerate, context: ctx });

  const deadKeys = new Set();
  let healedOpenRouterFree = false;
  let firstFailure = null;
  let lastError = null;
  let salvageCandidate = null;
  let attemptsRun = 0;

  for (let idx = 0; idx < queue.length && attemptsRun < MAX_TOTAL_ATTEMPTS; idx++) {
    const slot = queue[idx];
    const keyTag = `${slot.provider}:${slot.apiKey}`;
    if (deadKeys.has(keyTag)) continue;

    attemptsRun++;
    try {
      const rawText =
        slot.provider === "gemini"
          ? await callGeminiSingle({
              apiKey: slot.apiKey,
              model: slot.model,
              styleMode: config.styleMode,
              promptText,
              system
            })
          : await callOpenRouterSingle({
              apiKey: slot.apiKey,
              model: slot.model,
              styleMode: config.styleMode,
              promptText,
              system
            });

      const check = validateModelResponse(rawText, config.styleMode);
      if (check.valid) {
        if (attemptsRun > 1 && firstFailure) {
          const provLabel = slot.provider === "gemini" ? "Gemini" : "OpenRouter";
          const modelLabel = BCRConfig.shortModelName(slot.model);
          if (slot.provider !== firstFailure.provider) {
            warnings.push(
              `${firstFailure.provider === "gemini" ? "Gemini" : "OpenRouter"} failed (${firstFailure.summary}) — switched to ${provLabel} (${modelLabel}).`
            );
          } else {
            warnings.push(
              `Rotated from ${BCRConfig.shortModelName(firstFailure.model)} (${firstFailure.summary}) to ${modelLabel}${slot.totalKeys > 1 ? ` · Key #${slot.keyIndex + 1}` : ""}.`
            );
          }
        }

        const meta = {
          at: Date.now(),
          provider: slot.provider,
          model: slot.model,
          keySlot: slot.keyIndex + 1,
          totalKeys: slot.totalKeys,
          rotated: attemptsRun > 1
        };
        await BCRConfig.saveRotationState({ lastRun: meta });

        return {
          text: check.text,
          mode: check.mode,
          warnings,
          meta
        };
      }

      if (check.salvageText && !salvageCandidate) {
        salvageCandidate = { text: check.salvageText, slot, truncated: false };
      }
      throw new ApiCallError(`Model returned ${check.reason}.`);
    } catch (err) {
      lastError = err;
      if (!firstFailure) {
        firstFailure = {
          provider: slot.provider,
          model: slot.model,
          summary: summarizeError(err)
        };
      }

      if (err.isAuth) {
        deadKeys.add(keyTag);
      }

      if (err.partialText && !salvageCandidate) {
        const partialCheck = validateModelResponse(err.partialText, config.styleMode);
        if (partialCheck.valid || partialCheck.salvageText) {
          salvageCandidate = {
            text: partialCheck.valid ? partialCheck.text : partialCheck.salvageText,
            mode: partialCheck.valid ? partialCheck.mode : "bigovi-html-fallback",
            slot,
            truncated: true
          };
        }
      }

      // Self-heal OpenRouter on 402 (credits exhausted) or 404 (retired endpoint) by looking up live free models
      if (
        slot.provider === "openrouter" &&
        !healedOpenRouterFree &&
        (err.isCredits || err.isNotFound)
      ) {
        healedOpenRouterFree = true;
        try {
          const healRes = await performOpenRouterAutoSelect({
            mode: err.isCredits ? "free" : config.openrouterAutoMode,
            apiKey: slot.apiKey,
            forceCatalog: err.isNotFound
          });
          const existingModels = new Set(
            queue.filter(q => q.provider === "openrouter").map(q => q.model)
          );
          const freshModels = healRes.models.filter(m => !existingModels.has(m));
          if (freshModels.length) {
            const extraSlots = buildProviderAttempts(
              "openrouter",
              config.openrouterKeys,
              freshModels,
              slot.keyIndex,
              0,
              4
            );
            queue.splice(idx + 1, 0, ...extraSlots);
          }
          if (err.isCredits) {
            warnings.push("OpenRouter account had insufficient paid credits — switched to free OpenRouter models.");
          }
        } catch {}
      }
    }
  }

  // If every attempt failed strict validation, salvage usable HTML/partial output with a clear warning instead of failing
  if (salvageCandidate) {
    if (salvageCandidate.truncated) {
      warnings.push("Model output hit the token limit and may be incomplete — review carefully or click Undo.");
    } else {
      warnings.push("Model returned direct HTML instead of structured blocks — wrapped in Bigovi layout.");
    }
    const meta = {
      at: Date.now(),
      provider: salvageCandidate.slot.provider,
      model: salvageCandidate.slot.model,
      keySlot: salvageCandidate.slot.keyIndex + 1,
      totalKeys: salvageCandidate.slot.totalKeys,
      rotated: attemptsRun > 1
    };
    await BCRConfig.saveRotationState({ lastRun: meta });
    return {
      text: salvageCandidate.text,
      mode: salvageCandidate.mode || (config.styleMode === "custom" ? "custom" : "bigovi-html-fallback"),
      warnings,
      meta
    };
  }

  const reason = lastError ? summarizeError(lastError) : "AI unavailable";
  warnings.push(
    isRegenerate
      ? `AI unavailable (${reason}) — kept your current styled content untouched.`
      : `AI unavailable (${reason}) — formatted locally with target theme, header & signature.`
  );
  const meta = {
    at: Date.now(),
    provider: "local",
    model: "local-theme",
    keySlot: 0,
    totalKeys: 0,
    rotated: attemptsRun > 1
  };
  await BCRConfig.saveRotationState({ lastRun: meta });
  return {
    text: "",
    mode: "local-fallback",
    regenerateFailed: isRegenerate,
    warnings,
    meta
  };
}

async function handleTestProvider({ provider, apiKey, model }) {
  const cleanKey = String(apiKey || "").trim();
  if (!cleanKey) throw new Error("Paste an API key to test.");
  if (provider === "gemini") {
    const items = await BCRConfig.gemini.fetchCatalog({ apiKey: cleanKey, force: true });
    return {
      provider: "gemini",
      message: `Gemini key verified (${items.length} models available).`,
      modelsCount: items.length
    };
  }
  const info = await BCRConfig.openrouter.inspectKey(cleanKey);
  if (!info.ok) {
    throw new Error(info.status ? `OpenRouter key rejected (HTTP ${info.status}).` : "Could not verify OpenRouter key.");
  }
  return {
    provider: "openrouter",
    isFreeTier: info.isFreeTier,
    limitRemaining: info.limitRemaining,
    message: info.isFreeTier
      ? "OpenRouter key verified (Free Tier — free models auto-ready)."
      : `OpenRouter key verified (Paid Tier${info.limitRemaining !== null ? ` · $${info.limitRemaining.toFixed(2)} remaining` : ""}).`
  };
}

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;

  if (msg.type === "restyle") {
    restyle(msg.html, { regenerate: Boolean(msg.regenerate), context: msg.context || null }).then(
      r => sendResponse({ ok: true, ...r }),
      err => sendResponse({ ok: false, error: err.message, code: err.code || "" })
    );
    return true;
  }

  if (msg.type === "open-options") {
    api.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "lookup-models") {
    const run = async () => {
      const cfg = await BCRConfig.getConfig();
      if (msg.provider === "gemini") {
        const apiKey = msg.apiKey || cfg.geminiKeys[0] || "";
        const items = await BCRConfig.gemini.fetchCatalog({ apiKey, force: Boolean(msg.force) });
        return { items };
      }
      const apiKey = msg.apiKey || cfg.openrouterKeys[0] || "";
      const items = await BCRConfig.openrouter.fetchCatalog({ apiKey, force: Boolean(msg.force) });
      return { items };
    };
    run().then(
      r => sendResponse({ ok: true, ...r }),
      err => sendResponse({ ok: false, error: err.message })
    );
    return true;
  }

  if (msg.type === "auto-select-openrouter") {
    performOpenRouterAutoSelect({
      mode: msg.mode || "smart",
      apiKey: msg.apiKey || "",
      forceCatalog: Boolean(msg.forceCatalog)
    }).then(
      r => sendResponse({ ok: true, ...r }),
      err => sendResponse({ ok: false, error: err.message })
    );
    return true;
  }

  if (msg.type === "inspect-or-key") {
    BCRConfig.openrouter.inspectKey(msg.apiKey).then(
      r => sendResponse({ ok: true, ...r }),
      err => sendResponse({ ok: false, error: err.message })
    );
    return true;
  }

  if (msg.type === "test-provider") {
    handleTestProvider(msg).then(
      r => sendResponse({ ok: true, ...r }),
      err => sendResponse({ ok: false, error: err.message })
    );
    return true;
  }

  return false;
});

if (api?.runtime?.onInstalled) {
  api.runtime.onInstalled.addListener(async details => {
    if (details?.reason !== "install") return;
    try {
      const cfg = await BCRConfig.getConfig();
      if (!cfg.setupCompleted) {
        const url = api.runtime.getURL("options.html?welcome=1");
        if (api.tabs?.create) {
          await api.tabs.create({ url });
        } else {
          api.runtime.openOptionsPage();
        }
      }
    } catch {}
  });
}
