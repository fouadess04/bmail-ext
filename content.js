(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const DEFAULT_MIN_WORD_KEEP =
    typeof BCRConfig !== "undefined" ? BCRConfig.DEFAULT_MIN_WORD_KEEP : 80;

  // Gmail compose body selectors
  const BODY_SEL =
    'div[aria-label="Message Body"][contenteditable="true"], div[g_editable="true"][role="textbox"]';
  // Everything from the first match onward (Gmail signature, quoted reply) is left untouched
  const KEEP_SEL =
    '.gmail_signature, [data-smartmail="gmail_signature"], .gmail_quote, .gmail_quote_container, blockquote.gmail_quote';
  const SUBJECT_SEL = 'input[name="subjectbox"]';

  const DEFAULT_SIGNATURE_URL =
    typeof BCRConfig !== "undefined"
      ? BCRConfig.DEFAULT_SIGNATURE_URL
      : "https://bpublic.vercel.app/Signature/signature-black-bg.gif";
  const DEFAULT_SIGNATURE_ALT =
    typeof BCRConfig !== "undefined" ? BCRConfig.DEFAULT_SIGNATURE_ALT : "Essaidi Fouad";

  function getSenderTokens(cfg) {
    if (typeof BCRConfig !== "undefined" && typeof BCRConfig.getSenderTokens === "function") {
      return BCRConfig.getSenderTokens(cfg);
    }
    return new Set(["essaidi", "fouad", "bigovi", "aka"]);
  }

  function getSigConfig(cfg = {}) {
    return {
      enabled: Boolean(cfg.signatureEnabled),
      imageUrl: typeof cfg.signatureImageUrl === "string" ? cfg.signatureImageUrl.trim() : DEFAULT_SIGNATURE_URL,
      altName: typeof cfg.signatureAltName === "string" ? cfg.signatureAltName.trim() : DEFAULT_SIGNATURE_ALT,
      width: Number.isFinite(Number(cfg.signatureWidth))
        ? Math.min(420, Math.max(60, Math.round(Number(cfg.signatureWidth))))
        : 180,
      text: typeof cfg.signatureText === "string" ? cfg.signatureText.trim() : "",
      filter: typeof cfg.signatureFilter === "string" ? cfg.signatureFilter.trim() : ""
    };
  }

  // ---------- design tokens (config-driven with Bigovi defaults) ----------
  const DEFAULT_T = {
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
    accents: ["#14161F", "#5B4B8A", "#8A5B3D", "#3F6B5E", "#7A6A3A"],
    sansFont: "'Inter', Arial, sans-serif",
    serifFont: "'Source Serif 4', Georgia, serif",
    cardTitleUsesSerif: false
  };
  let T = { ...DEFAULT_T };
  let SANS = DEFAULT_T.sansFont;
  let SERIF = DEFAULT_T.serifFont;

  function applyThemeFromConfig(cfg) {
    const next =
      typeof BCRConfig !== "undefined" && typeof BCRConfig.normalizeTheme === "function"
        ? BCRConfig.normalizeTheme(cfg?.theme)
        : DEFAULT_T;
    T = next;
    SANS = next.sansFont || DEFAULT_T.sansFont;
    SERIF = next.serifFont || DEFAULT_T.serifFont;
  }

  // ---------- sanitizer (allowlist, no external library) ----------
  const FULL_TAGS = new Set([
    "A", "B", "BR", "CENTER", "DIV", "EM", "H1", "H2", "H3", "H4", "HR", "I", "IMG", "LI", "OL", "P", "SPAN",
    "STRONG", "SUB", "SUP", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "U", "UL", "BLOCKQUOTE"
  ]);
  const FULL_ATTRS = new Set([
    "style", "href", "src", "alt", "width", "height", "colspan", "rowspan", "align", "valign", "bgcolor",
    "cellpadding", "cellspacing", "border", "target", "dir", "title", "role",
    "data-bcr-shell", "data-bcr-zone"
  ]);
  const MIN_TAGS = new Set([
    "A", "B", "STRONG", "EM", "I", "U", "BR", "P", "DIV", "SPAN", "UL", "OL", "LI", "H1", "H2", "H3", "BLOCKQUOTE"
  ]);
  const MIN_ATTRS = new Set(["href", "dir"]);
  const INLINE_TAGS = new Set(["A", "B", "STRONG", "EM", "I", "U", "BR", "SPAN"]);
  const DROP = new Set([
    "SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "FORM", "INPUT", "BUTTON", "SVG"
  ]);

  function cleanStyle(v) {
    return v
      .split(";")
      .map(d => d.trim())
      .filter(d => {
        const i = d.indexOf(":");
        if (i < 0) return false;
        const prop = d.slice(0, i).trim().toLowerCase();
        const val = d.slice(i + 1).toLowerCase();
        if (/radius|shadow/.test(prop)) return false;
        if (/gradient|expression\s*\(|javascript:|url\s*\(|@import/.test(val)) return false;
        return true;
      })
      .join(";");
  }

  function sanitize(html, tags = FULL_TAGS, attrs = FULL_ATTRS) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    (function walk(node) {
      for (const child of [...node.children]) {
        const tag = child.tagName.toUpperCase();
        if (!tags.has(tag)) {
          if (DROP.has(tag)) child.remove();
          else {
            walk(child);
            child.replaceWith(...child.childNodes);
          }
          continue;
        }
        for (const attr of [...child.attributes]) {
          const name = attr.name.toLowerCase();
          const val = attr.value;
          if (!attrs.has(name)) {
            child.removeAttribute(attr.name);
            continue;
          }
          if (name === "href" && !/^(https?:|mailto:|tel:)/i.test(val.trim())) {
            child.removeAttribute(attr.name);
          }
          if (name === "src" && !/^(https:|data:image\/)/i.test(val.trim())) {
            child.removeAttribute(attr.name);
          }
          if (name === "style") {
            const c = cleanStyle(val);
            if (c) child.setAttribute("style", c);
            else child.removeAttribute("style");
          }
        }
        if (tag === "A" && attrs.has("target")) child.setAttribute("target", "_blank");
        walk(child);
      }
    })(doc.body);
    return doc.body;
  }

  // ---------- renderer: blocks -> fixed-style inline HTML ----------
  const esc = s =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const escBr = s => esc(s).replace(/\r?\n/g, "<br>");

  function inline(html) {
    const body = sanitize(String(html ?? ""), INLINE_TAGS, MIN_ATTRS);
    body.querySelectorAll("a").forEach(a =>
      a.setAttribute("style", `color:${T.ink};text-decoration:underline;`)
    );
    return body.innerHTML;
  }

  const safeHref = h =>
    /^(https?:|mailto:|tel:)/i.test(String(h || "").trim()) ? esc(String(h).trim()) : "";

  const safeImgSrc = s => (/^(https:|data:image\/)/i.test(String(s || "").trim()) ? esc(String(s).trim()) : "");

  function buildHeaderInnerHtml(subject, eyebrow) {
    if (!subject) return "";
    const eyebrowColor = T.headerEyebrowColor || T.muted;
    return (
      (eyebrow
        ? `<p style="font-family:${SANS};font-size:11px;letter-spacing:3px;text-transform:uppercase;color:${eyebrowColor};margin:0 0 12px 0;font-weight:600;">${esc(eyebrow)}</p>`
        : "") +
      `<p style="font-family:${SERIF};font-size:25px;line-height:1.35;color:#FFFFFF;margin:0;font-weight:700;">${esc(subject)}</p>`
    );
  }

  function buildSignatureInnerHtml(signoff = "", sigCfg = {}) {
    const enabled = Boolean(sigCfg.enabled);
    const imgSrc = enabled ? safeImgSrc(sigCfg.imageUrl) : "";
    const alt = esc(sigCfg.altName || "");
    const width = Number(sigCfg.width) || 180;
    const filterRule = sigCfg.filter ? `filter:${esc(sigCfg.filter)};` : "";
    const rawLines = enabled && sigCfg.text
      ? String(sigCfg.text).split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      : [];

    let html = "";
    if (signoff) {
      html += `<p style="font-family:${SANS};font-size:14px;line-height:1.7;color:${T.body};margin:0 0 ${rawLines.length || imgSrc ? "10px" : "0"} 0;">${signoff}</p>`;
    }
    if (rawLines.length) {
      const firstLine = `<strong style="color:${T.ink};font-size:13.5px;">${esc(rawLines[0])}</strong>`;
      const restLines = rawLines.slice(1).map(l => esc(l)).join("<br>");
      html += `<p style="font-family:${SANS};font-size:12.5px;line-height:1.55;color:${T.desc};margin:0 0 ${imgSrc ? "8px" : "0"} 0;">${firstLine}${restLines ? "<br>" + restLines : ""}</p>`;
    }
    if (imgSrc) {
      html += `<p style="margin:0;"><img src="${imgSrc}" alt="${alt}" width="${width}" style="display:block;margin-top:4px;mix-blend-mode:exclusion;${filterRule}"></p>`;
    }
    return html;
  }

  function wrapBigoviChrome({ innerBodyHtml, signoff = "", subject = "", eyebrow = "", rtl = false, showDivider = true, sigCfg = {} }) {
    const headerInner = buildHeaderInnerHtml(subject, eyebrow);
    const header = headerInner
      ? `<tr><td data-bcr-zone="header" style="background-color:${T.ink};padding:38px 36px 32px 36px;">${headerInner}</td></tr>`
      : "";

    const divider = showDivider
      ? `<hr style="height:1px;background-color:${T.divider};margin:28px 0;border:none;">`
      : "";

    const sigInner = buildSignatureInnerHtml(signoff, sigCfg);
    const footer = sigInner
      ? `<tr><td data-bcr-zone="signature" style="font-family:${SANS};padding:6px 36px 32px 36px;">${sigInner}</td></tr>`
      : `<tr><td data-bcr-zone="signature" style="font-family:${SANS};padding:0 36px 24px 36px;"></td></tr>`;

    return (
      `<div data-bcr-shell="1" dir="${rtl ? "rtl" : "ltr"}" style="background-color:${T.bgPage};padding:32px 12px;">` +
      `<table role="presentation" dir="${rtl ? "rtl" : "ltr"}" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background-color:${T.bgContainer};border:1px solid ${T.border};">` +
      header +
      `<tr><td data-bcr-zone="content" style="font-family:${SANS};padding:34px 36px 4px 36px;">${innerBodyHtml}${divider}</td></tr>` +
      footer +
      `</table></div>`
    );
  }

  function renderBlocksContent(blocks, dir, renderWarnings = []) {
    const rtl = dir === "rtl";
    const side = rtl ? "right" : "left";
    let body = "";
    let signoff = "";
    let cardCount = 0;
    let paragraphs = 0;
    let adjustedUnknownBlock = false;

    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      switch (b.type) {
        case "greeting":
          if (b.text) {
            body += `<p style="font-family:${SERIF};font-size:19px;color:${T.ink};margin:0 0 16px 0;font-weight:600;">${escBr(b.text)}</p>`;
          }
          break;
        case "paragraph": {
            const content = inline(b.html ?? esc(b.text ?? ""));
            if (content.trim()) {
              paragraphs++;
              body += `<p style="font-family:${SANS};font-size:14.5px;line-height:1.7;color:${T.body};margin:0 0 24px 0;">${content}</p>`;
            }
          }
          break;
        case "list":
          if (Array.isArray(b.items) && b.items.length) {
            body +=
              `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px 0;">` +
              b.items
                .map(
                  it =>
                    `<tr><td style="font-family:${SANS};font-size:14.5px;line-height:1.8;color:${T.muted};padding:4px ${rtl ? "0" : "10px"} 4px ${rtl ? "10px" : "0"};width:14px;vertical-align:top;">&mdash;</td>` +
                    `<td style="font-family:${SANS};font-size:14.5px;line-height:1.8;color:${T.body};padding:4px 0;">${inline(it)}</td></tr>`
                )
                .join("") +
              `</table>`;
          }
          break;
        case "cards":
          for (const it of b.items || []) {
            if (!it) continue;
            const acc = T.accents[cardCount % T.accents.length];
            cardCount++;
            const idx = String(cardCount).padStart(2, "0") + (it.label ? ` &middot; ${esc(it.label)}` : "");
            const href = safeHref(it.href);
            const titleStyle = T.cardTitleUsesSerif
              ? `font-family:${SERIF};font-size:17px;font-weight:700;color:${T.ink};margin:0 0 6px 0;`
              : `font-size:16px;font-weight:700;color:${T.ink};margin:0 0 6px 0;`;
            body +=
              `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 14px 0;"><tr>` +
              `<td style="font-family:${SANS};border:1px solid ${T.border};border-${side}:3px solid ${acc};padding:20px 20px 22px 20px;background-color:${T.cardBg};">` +
              `<p style="font-size:11px;font-weight:700;letter-spacing:1px;color:${T.muted};margin:0 0 6px 0;text-transform:uppercase;">${idx}</p>` +
              `<p style="${titleStyle}">${esc(it.title || it.cta || "Resource")}</p>` +
              (it.desc
                ? `<p style="font-size:13.5px;line-height:1.6;color:${T.desc};margin:0 0 14px 0;">${inline(it.desc)}</p>`
                : "") +
              (href
                ? `<a href="${href}" target="_blank" style="display:inline-block;font-size:12.5px;font-weight:600;text-decoration:none;padding:9px 18px;color:#FFFFFF;background-color:${acc};">${esc(it.cta || it.href)} &rarr;</a>`
                : "") +
              `</td></tr></table>`;
          }
          break;
        case "copybox":
          if (b.text) {
            body +=
              `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 24px 0;border:1px solid ${T.border};border-${side}:3px solid ${T.ink};background-color:${T.cardBg};">` +
              (b.label
                ? `<tr><td style="font-family:${SANS};padding:14px 18px;border-bottom:1px solid ${T.border};font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${T.muted};">${esc(b.label)}</td></tr>`
                : "") +
              `<tr><td style="font-family:${SANS};padding:20px 18px;font-size:13.5px;line-height:1.7;color:${T.copy};white-space:pre-wrap;">${esc(b.text)}</td></tr></table>`;
          }
          break;
        case "cta": {
          const href = safeHref(b.href);
          if (!href) {
            renderWarnings.push("A button block had no valid URL and was kept as plain text.");
            const fallbackLabel = inline(b.html ?? esc(b.label || b.text || ""));
            if (fallbackLabel.trim()) {
              body += `<p style="font-family:${SANS};font-size:14.5px;font-weight:600;color:${T.ink};margin:0 0 18px 0;">${fallbackLabel}</p>`;
            }
            break;
          }
          body += `<p style="margin:6px 0 22px 0;"><a href="${href}" target="_blank" style="display:inline-block;font-family:${SANS};font-size:13px;font-weight:600;text-decoration:none;padding:12px 26px;color:#FFFFFF;background-color:${T.ink};">${esc(b.label || b.href)} &rarr;</a></p>`;
          break;
        }
        case "signoff":
          signoff = escBr(b.text);
          break;
        default: {
          adjustedUnknownBlock = true;
          if (b.type === "divider" || b.type === "hr") {
            body += `<hr style="height:1px;background-color:${T.divider};margin:20px 0;border:none;">`;
          } else {
            const fallbackHtml = inline(b.html ?? esc(b.text || b.title || ""));
            if (fallbackHtml.trim()) {
              paragraphs++;
              body += `<p style="font-family:${SANS};font-size:14.5px;line-height:1.7;color:${T.body};margin:0 0 24px 0;">${fallbackHtml}</p>`;
            }
          }
          break;
        }
      }
    }

    if (adjustedUnknownBlock) {
      renderWarnings.push("Adapted an unsupported AI block type into standard Bigovi formatting.");
    }

    return {
      innerBodyHtml: body,
      signoff,
      rtl,
      showDivider: Boolean(signoff || paragraphs > 1 || cardCount)
    };
  }

  function render(blocks, subject, eyebrow, dir, renderWarnings = [], sigCfg = {}) {
    const parts = renderBlocksContent(blocks, dir, renderWarnings);
    return wrapBigoviChrome({
      ...parts,
      subject,
      eyebrow,
      sigCfg
    });
  }

  function detectLocalDir(text) {
    return /[\u0590-\u08FF]/.test(String(text || "")) ? "rtl" : "ltr";
  }

  function isGreetingLine(text) {
    const t = String(text || "").trim();
    if (!t || t.length > 64 || /https?:\/\//i.test(t)) return false;
    return /^(hi|hello|hey|dear|good\s+(?:morning|afternoon|evening)|bonjour|bonsoir|salut|coucou|cher|chère|chères|chers|hola|buenos\s+d[ií]as|hallo|guten\s+tag|salve|ciao|مرحبا|السلام)/i.test(t);
  }

  function isSignoffLine(text) {
    const t = String(text || "").trim();
    if (!t || t.length > 64 || /https?:\/\//i.test(t)) return false;
    return /^(best(?:\s+regards)?|kind\s+regards|warm\s+regards|regards|sincerely|cheers|thanks(?:\s+in\s+advance)?|thank\s+you|cordialement|bien\s+[àa]\s+vous|merci(?:\s+d'avance)?|salutations|saludos(?:\s+cordiales)?|mit\s+freundlichen\s+gr[üu]ßen|مع\s+خالص\s+التحية)/i.test(t);
  }

  function stripSenderNameFromSignoff(text, senderTokens) {
    const tokens = senderTokens || getSenderTokens();
    const lines = String(text || "")
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .filter(l => {
        const toks = words(l);
        return !(toks.length > 0 && toks.every(w => tokens.has(w)));
      });
    return lines.join("\n");
  }

  function parseHtmlBody(html) {
    return new DOMParser().parseFromString(String(html || ""), "text/html").body;
  }

  function setParsedHtml(el, html) {
    el.replaceChildren(...parseHtmlBody(html).childNodes);
  }

  function buildLocalBlocks(draftRoot, senderTokens) {
    const blocks = [];
    const container = sanitize(draftRoot.innerHTML, MIN_TAGS, MIN_ATTRS);

    const pushParagraphHtml = htmlStr => {
      const probe = parseHtmlBody(htmlStr);
      const plain = textOf(probe).trim();
      if (!plain && !probe.querySelector("a[href]")) return;

      // Standalone single link line -> render as a clean CTA button
      const links = [...probe.querySelectorAll("a[href]")];
      if (links.length === 1) {
        const a = links[0];
        const href = a.getAttribute("href") || "";
        const remainingText = plain.replace(a.textContent.trim(), "").trim();
        if (!remainingText && /^(https?:)/i.test(href)) {
          const anchorTxt = a.textContent.trim();
          const label = /^\s*(https?:\/\/|www\.)/i.test(anchorTxt) || anchorTxt.length > 36
            ? "Open link"
            : anchorTxt;
          blocks.push({ type: "cta", label, href });
          return;
        }
      }
      blocks.push({ type: "paragraph", html: htmlStr });
    };

    const extractFromNode = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.nodeValue.trim();
        if (txt) pushParagraphHtml(esc(txt));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toUpperCase();

      if (tag === "UL" || tag === "OL") {
        const items = [...node.querySelectorAll(":scope > li")]
          .map(li => li.innerHTML.trim())
          .filter(Boolean);
        if (items.length) blocks.push({ type: "list", items });
        return;
      }

      if (tag === "P" || tag === "DIV" || tag === "BLOCKQUOTE" || /^H[1-6]$/.test(tag)) {
        const hasBlockChildren = [...node.children].some(c =>
          /^(P|DIV|UL|OL|BLOCKQUOTE|H[1-6])$/i.test(c.tagName)
        );
        if (hasBlockChildren) {
          for (const child of node.childNodes) extractFromNode(child);
        } else {
          pushParagraphHtml(node.innerHTML.trim());
        }
        return;
      }

      if (tag === "BR") return;
      pushParagraphHtml(node.outerHTML);
    };

    for (const child of container.childNodes) {
      extractFromNode(child);
    }

    if (blocks.length > 0 && blocks[0].type === "paragraph") {
      const probe = parseHtmlBody(blocks[0].html);
      const firstPlain = textOf(probe).trim();
      if (!probe.querySelector("a") && isGreetingLine(firstPlain)) {
        blocks[0] = { type: "greeting", text: firstPlain };
      }
    }

    if (blocks.length > 1 && blocks[blocks.length - 1].type === "paragraph") {
      const probe = parseHtmlBody(blocks[blocks.length - 1].html);
      const lastPlain = textOf(probe).trim();
      if (!probe.querySelector("a") && isSignoffLine(lastPlain)) {
        const cleaned = stripSenderNameFromSignoff(lastPlain, senderTokens);
        if (cleaned) {
          blocks[blocks.length - 1] = { type: "signoff", text: cleaned };
        } else {
          blocks.pop();
        }
      }
    }

    return {
      blocks,
      dir: detectLocalDir(textOf(container))
    };
  }

  function parseBlocks(text) {
    const m = String(text || "").match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const j = JSON.parse(m[0]);
      if (!Array.isArray(j.blocks) || !j.blocks.length) return null;
      return { blocks: j.blocks, dir: j.dir === "rtl" ? "rtl" : "ltr" };
    } catch {
      return null;
    }
  }

  function buildRecoveredLinksHtml(missingHrefs) {
    const items = missingHrefs
      .map(h => {
        const safe = safeHref(h);
        if (!safe) return "";
        return (
          `<p style="margin:6px 0 10px 0;">` +
          `<a href="${safe}" target="_blank" style="display:inline-block;font-family:${SANS};font-size:12.5px;font-weight:600;text-decoration:none;padding:9px 18px;color:#FFFFFF;background-color:${T.ink};">${esc(h)} &rarr;</a>` +
          `</p>`
        );
      })
      .filter(Boolean)
      .join("");
    if (!items) return "";
    return (
      `<div style="max-width:600px;margin:14px auto 0 auto;padding:14px 18px;border:1px solid ${T.border};background-color:${T.bgContainer};font-family:${SANS};">` +
      `<p style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${T.muted};margin:0 0 8px 0;">Referenced Links</p>` +
      items +
      `</div>`
    );
  }

  // ---------- links ----------
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  const normHref = h => String(h).trim().toLowerCase().replace(/[\/#]+$/, "");

  function splitUrl(m) {
    let url = m;
    let tail = "";
    while (/[.,;:!?)\]»”']$/.test(url)) {
      tail = url.slice(-1) + tail;
      url = url.slice(0, -1);
    }
    return [url, tail];
  }

  function linkify(root) {
    const doc = root.ownerDocument;
    const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (w.nextNode()) {
      if (!w.currentNode.parentElement?.closest("a")) nodes.push(w.currentNode);
    }
    for (const n of nodes) {
      const t = n.nodeValue;
      URL_RE.lastIndex = 0;
      if (!URL_RE.test(t)) continue;
      URL_RE.lastIndex = 0;
      const frag = doc.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = URL_RE.exec(t))) {
        const [url, tail] = splitUrl(m[0]);
        frag.append(t.slice(last, m.index));
        const a = doc.createElement("a");
        a.setAttribute("href", /^www\./i.test(url) ? "https://" + url : url);
        a.textContent = url;
        frag.append(a, tail);
        last = m.index + m[0].length;
      }
      frag.append(t.slice(last));
      n.replaceWith(frag);
    }
  }

  const hrefsOf = root =>
    [...root.querySelectorAll("a[href]")]
      .map(a => a.getAttribute("href"))
      .filter(h => /^(https?:|mailto:|tel:)/i.test(String(h).trim()));

  function checkTextOf(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll("a").forEach(a => {
      if (/^\s*(https?:\/\/|www\.)/i.test(a.textContent)) a.remove();
    });
    return textOf(clone);
  }

  // ---------- text checks ----------
  function textOf(root) {
    const w = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const parts = [];
    while (w.nextNode()) parts.push(w.currentNode.nodeValue);
    return parts.join(" ");
  }

  const words = t => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

  function wordKeepRatio(before, after, senderTokens) {
    const tokens = senderTokens || getSenderTokens();
    const b = words(before).filter(w => !tokens.has(w));
    if (!b.length) return 1;
    const pool = new Map();
    for (const w of words(after)) pool.set(w, (pool.get(w) || 0) + 1);
    let kept = 0;
    for (const w of b) {
      const n = pool.get(w) || 0;
      if (n > 0) {
        kept++;
        pool.set(w, n - 1);
      }
    }
    return kept / b.length;
  }

  function splitBody(body) {
    let el = body.querySelector(KEEP_SEL);
    while (el && el.parentElement !== body) el = el.parentElement;
    const kids = [...body.childNodes];
    const idx = el ? kids.indexOf(el) : kids.length;
    return { mine: kids.slice(0, idx), rest: kids.slice(idx) };
  }

  // ---------- Shadow DOM UI (Compose Action Pill + Multi-Variant Toast) ----------
  const SHADOW_CSS = `
    :host {
      all: initial;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .bcr-bar {
      position: absolute;
      top: 44px;
      right: 12px;
      z-index: 99998;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      pointer-events: auto;
    }
    .bcr-bar[hidden] {
      display: none !important;
    }
    .bcr-restyle {
      width: 34px;
      height: 34px;
      padding: 0;
      border-radius: 999px;
      border: 1px solid rgba(20, 22, 31, 0.14);
      background: #ffffff;
      color: #14161f;
      box-shadow: 0 2px 8px rgba(20, 22, 31, 0.08);
      display: inline-grid;
      place-items: center;
      cursor: pointer;
      transition: background 150ms ease, color 150ms ease, border-color 150ms ease, transform 120ms ease, box-shadow 150ms ease;
    }
    .bcr-restyle:hover:not(:disabled) {
      background: var(--bcr-ink, #14161f);
      color: #ffffff;
      border-color: var(--bcr-ink, #14161f);
      box-shadow: 0 4px 12px rgba(20, 22, 31, 0.18);
    }
    .bcr-restyle:active:not(:disabled) {
      transform: scale(0.95);
    }
    .bcr-restyle:disabled {
      cursor: default;
      background: var(--bcr-ink, #14161f);
      color: #ffffff;
      border-color: var(--bcr-ink, #14161f);
    }
    .bcr-restyle svg {
      width: 16px;
      height: 16px;
      display: block;
    }
    .bcr-restyle .bcr-spinner {
      display: none;
      width: 17px;
      height: 17px;
      animation: bcr-spin 0.8s linear infinite;
    }
    .bcr-restyle.is-loading .bcr-sparkle {
      display: none;
    }
    .bcr-restyle.is-loading .bcr-spinner {
      display: block;
    }
    @keyframes bcr-spin {
      to { transform: rotate(360deg); }
    }
    .bcr-undo {
      height: 32px;
      padding: 0 11px;
      border-radius: 999px;
      border: 1px solid rgba(20, 22, 31, 0.14);
      background: rgba(255, 255, 255, 0.96);
      color: #30323a;
      box-shadow: 0 2px 8px rgba(20, 22, 31, 0.07);
      font: 600 12px/1 inherit;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      transition: background 140ms ease, border-color 140ms ease;
    }
    .bcr-undo[hidden] {
      display: none !important;
    }
    .bcr-undo:hover {
      background: #f4f5f7;
      border-color: rgba(20, 22, 31, 0.28);
    }
    .bcr-undo svg {
      width: 13px;
      height: 13px;
    }
    .bcr-toast {
      position: absolute;
      left: 14px;
      bottom: 58px;
      z-index: 99999;
      width: max-content;
      max-width: min(368px, calc(100% - 28px));
      border-radius: 12px;
      padding: 11px 13px;
      background: #181a22;
      color: #f9fafb;
      border: 1px solid rgba(255, 255, 255, 0.10);
      box-shadow: 0 10px 28px rgba(15, 17, 26, 0.28);
      font-size: 12.5px;
      line-height: 1.45;
      pointer-events: auto;
      animation: bcr-fade-up 160ms ease-out;
    }
    .bcr-toast[hidden] {
      display: none !important;
    }
    .bcr-toast.is-success {
      border-left: 3.5px solid #22c55e;
    }
    .bcr-toast.is-warning {
      background: #1f1b16;
      border-color: rgba(245, 158, 11, 0.28);
      border-left: 3.5px solid #f59e0b;
    }
    .bcr-toast.is-error {
      background: #231619;
      border-color: rgba(239, 68, 68, 0.28);
      border-left: 3.5px solid #ef4444;
    }
    @keyframes bcr-fade-up {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .bcr-toast-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .bcr-toast-title {
      font-weight: 650;
      color: #ffffff;
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .bcr-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
      background: #22c55e;
    }
    .bcr-toast.is-warning .bcr-dot { background: #f59e0b; }
    .bcr-toast.is-error .bcr-dot { background: #ef4444; }
    .bcr-toast-close {
      background: transparent;
      border: 0;
      color: rgba(255, 255, 255, 0.58);
      cursor: pointer;
      padding: 0 2px;
      font-size: 15px;
      line-height: 1;
    }
    .bcr-toast-close:hover { color: #ffffff; }
    .bcr-toast-list {
      margin: 6px 0 0 0;
      padding-left: 16px;
      color: rgba(255, 255, 255, 0.84);
      font-size: 11.8px;
    }
    .bcr-toast-list li + li {
      margin-top: 3px;
    }
    .bcr-toast-actions {
      display: flex;
      gap: 6px;
      margin-top: 8px;
    }
    .bcr-toast-btn {
      height: 25px;
      padding: 0 10px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.2);
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
      font: 600 11.5px/1 inherit;
      cursor: pointer;
    }
    .bcr-toast-btn:hover {
      background: rgba(255, 255, 255, 0.16);
    }
    .bcr-restyle[hidden] {
      display: none !important;
    }
    .bcr-refine {
      height: 32px;
      padding: 0 11px;
      border-radius: 999px;
      border: 1px solid rgba(20, 22, 31, 0.14);
      background: rgba(255, 255, 255, 0.96);
      color: #14161f;
      box-shadow: 0 2px 8px rgba(20, 22, 31, 0.07);
      font: 600 12px/1 inherit;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      transition: background 140ms ease, border-color 140ms ease;
    }
    .bcr-refine[hidden] {
      display: none !important;
    }
    .bcr-refine:hover:not(:disabled) {
      background: #f4f5f7;
      border-color: rgba(20, 22, 31, 0.28);
    }
    .bcr-refine:disabled {
      cursor: default;
      background: #14161f;
      color: #ffffff;
      border-color: #14161f;
    }
    .bcr-refine svg {
      width: 13px;
      height: 13px;
      display: block;
    }
    .bcr-refine .bcr-spinner {
      display: none;
      width: 14px;
      height: 14px;
      animation: bcr-spin 0.8s linear infinite;
    }
    .bcr-refine.is-loading .bcr-refine-icon {
      display: none;
    }
    .bcr-refine.is-loading .bcr-spinner {
      display: block;
    }
    .bcr-popover {
      position: absolute;
      top: 84px;
      right: 12px;
      z-index: 99999;
      width: 268px;
      padding: 11px;
      border-radius: 12px;
      background: #ffffff;
      border: 1px solid rgba(20, 22, 31, 0.14);
      box-shadow: 0 12px 30px rgba(20, 22, 31, 0.16);
      color: #14161f;
      font-size: 12px;
      pointer-events: auto;
      animation: bcr-fade-up 140ms ease-out;
    }
    .bcr-popover[hidden] {
      display: none !important;
    }
    .bcr-pop-title {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #7c8294;
      margin: 0 0 8px 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .bcr-pop-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-bottom: 9px;
    }
    .bcr-pop-chip {
      height: 26px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid #e2e4ec;
      background: #f8f9fb;
      color: #14161f;
      font: 600 11.5px/1 inherit;
      cursor: pointer;
      transition: all 120ms ease;
    }
    .bcr-pop-chip:hover {
      background: var(--bcr-ink, #14161f);
      border-color: var(--bcr-ink, #14161f);
      color: #ffffff;
    }
    .bcr-pop-row {
      display: flex;
      gap: 5px;
      margin-bottom: 8px;
    }
    .bcr-pop-input {
      flex: 1;
      height: 30px;
      padding: 0 9px;
      border-radius: 8px;
      border: 1px solid #dce0ea;
      font-family: inherit;
      font-size: 12px;
      color: #14161f;
      outline: none;
    }
    .bcr-pop-input:focus {
      border-color: #14161f;
    }
    .bcr-pop-apply {
      height: 30px;
      padding: 0 10px;
      border: 0;
      border-radius: 8px;
      background: var(--bcr-ink, #14161f);
      color: #ffffff;
      font: 650 11.5px/1 inherit;
      cursor: pointer;
    }
    .bcr-pop-apply:hover {
      background: #2b2f3c;
    }
    .bcr-pop-foot {
      display: flex;
      justify-content: space-between;
      gap: 6px;
      padding-top: 7px;
      border-top: 1px solid #eff1f5;
    }
    .bcr-pop-link {
      border: 0;
      background: transparent;
      color: #4a4e5c;
      font: 600 11px/1 inherit;
      padding: 4px 2px;
      cursor: pointer;
    }
    .bcr-pop-link:hover {
      color: #14161f;
      text-decoration: underline;
    }
  `;

  const SPARKLE_SVG = `
    <svg class="bcr-sparkle" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M11 2.5c.35 4.2 2.3 6.15 6.5 6.5-4.2.35-6.15 2.3-6.5 6.5-.35-4.2-2.3-6.15-6.5-6.5 4.2-.35 6.15-2.3 6.5-6.5Z"/>
      <path d="M18.5 14c.2 2.15 1.15 3.1 3.3 3.3-2.15.2-3.1 1.15-3.3 3.3-.2-2.15-1.15-3.1-3.3-3.3 2.15-.2 3.1-1.15 3.3-3.3Z"/>
    </svg>
  `;

  const SPINNER_SVG = `
    <svg class="bcr-spinner" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-opacity="0.24" stroke-width="2.5"/>
      <path d="M20.5 12a8.5 8.5 0 0 0-8.5-8.5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
    </svg>
  `;

  const UNDO_SVG = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 14 4 9l5-5"/>
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>
    </svg>
  `;

  const REFINE_SVG = `
    <svg class="bcr-refine-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
      <path d="M21 3v6h-6"/>
    </svg>
  `;

  const uiMap = new WeakMap();
  const sessionStore = new WeakMap();

  function showToast(ui, { variant = "success", title = "", items = [], showUndo = false, showSettings = false }) {
    const { toastEl, onUndo } = ui;
    clearTimeout(toastEl._timer);
    toastEl.className = `bcr-toast is-${variant}`;
    toastEl.hidden = false;
    toastEl.replaceChildren();

    const head = document.createElement("div");
    head.className = "bcr-toast-head";

    const titleEl = document.createElement("div");
    titleEl.className = "bcr-toast-title";
    const dot = document.createElement("span");
    dot.className = "bcr-dot";
    const textSpan = document.createElement("span");
    textSpan.textContent = title;
    titleEl.append(dot, textSpan);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "bcr-toast-close";
    closeBtn.setAttribute("aria-label", "Dismiss");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => {
      clearTimeout(toastEl._timer);
      toastEl.hidden = true;
    });

    head.append(titleEl, closeBtn);
    toastEl.appendChild(head);

    const uniqueItems = [...new Set((items || []).map(s => String(s || "").trim()).filter(Boolean))];
    if (uniqueItems.length) {
      const ul = document.createElement("ul");
      ul.className = "bcr-toast-list";
      for (const line of uniqueItems) {
        const li = document.createElement("li");
        li.textContent = line;
        ul.appendChild(li);
      }
      toastEl.appendChild(ul);
    }

    if (showUndo || showSettings) {
      const actions = document.createElement("div");
      actions.className = "bcr-toast-actions";
      if (showUndo) {
        const uBtn = document.createElement("button");
        uBtn.type = "button";
        uBtn.className = "bcr-toast-btn";
        uBtn.textContent = "Undo";
        uBtn.addEventListener("mousedown", e => e.preventDefault());
        uBtn.addEventListener("click", () => onUndo());
        actions.appendChild(uBtn);
      }
      if (showSettings) {
        const sBtn = document.createElement("button");
        sBtn.type = "button";
        sBtn.className = "bcr-toast-btn";
        sBtn.textContent = "Open Settings";
        sBtn.addEventListener("click", () => {
          api.runtime.sendMessage({ type: "open-options" });
          toastEl.hidden = true;
        });
        actions.appendChild(sBtn);
      }
      toastEl.appendChild(actions);
    }

    const duration = variant === "warning" ? 10000 : variant === "error" ? 8000 : 5500;
    const armTimer = () => {
      clearTimeout(toastEl._timer);
      toastEl._timer = setTimeout(() => {
        toastEl.hidden = true;
      }, duration);
    };
    toastEl.onmouseenter = () => clearTimeout(toastEl._timer);
    toastEl.onmouseleave = armTimer;
    armTimer();
  }

  function setLoadingState(ui, loading) {
    const { restyleBtn, refineBtn, popoverEl } = ui;
    restyleBtn.disabled = loading;
    restyleBtn.classList.toggle("is-loading", loading);
    restyleBtn.setAttribute("aria-busy", loading ? "true" : "false");
    restyleBtn.title = loading ? "Generating BMail…" : "Generate BMail";
    if (refineBtn) {
      refineBtn.disabled = loading;
      refineBtn.classList.toggle("is-loading", loading);
      refineBtn.setAttribute("aria-busy", loading ? "true" : "false");
    }
    if (loading && popoverEl) popoverEl.hidden = true;
  }

  function isLanguageOverrideNote(text) {
    return /\b(translate|tradu[ic]\w*|french|fran[çc]ais|english|anglais|spanish|espa[ñn]ol|german|deutsch|arabic|arabe|italian|italien|portuguese|dutch|chinese|japanese|korean|turkish|russian)\b/i.test(
      String(text || "")
    );
  }

  function findZones(body) {
    let shell = body.querySelector('[data-bcr-shell="1"]');
    if (shell) {
      return {
        shell,
        headerTd: shell.querySelector('[data-bcr-zone="header"]'),
        contentTd: shell.querySelector('[data-bcr-zone="content"]'),
        signatureTd: shell.querySelector('[data-bcr-zone="signature"]')
      };
    }

    // Structural fallback: Gmail strips unknown data-* attributes when saving/re-rendering compose HTML.
    // Detect our 600px Bigovi layout table even without data-bcr-* attributes!
    const tables = [...body.querySelectorAll("table")];
    const cardTable = tables.find(tbl => {
      if (tbl.closest(KEEP_SEL)) return false;
      const st = (tbl.getAttribute("style") || "").toLowerCase();
      return /max-width\s*:\s*600px/.test(st) && (/margin\s*:\s*0\s+auto/.test(st) || tbl.getAttribute("role") === "presentation");
    });
    if (!cardTable) {
      return { shell: null, headerTd: null, contentTd: null, signatureTd: null };
    }

    const parentDiv = cardTable.parentElement;
    shell =
      parentDiv &&
      parentDiv !== body &&
      parentDiv.tagName === "DIV" &&
      /background-color\s*:\s*(#f4f5f7|rgb\(244,\s*245,\s*247\))/i.test(parentDiv.getAttribute("style") || "")
        ? parentDiv
        : cardTable;

    const tbody = cardTable.querySelector(":scope > tbody") || cardTable;
    const rows = [...tbody.querySelectorAll(":scope > tr")];
    let headerTd = null;
    let contentTd = null;
    let signatureTd = null;

    for (let i = 0; i < rows.length; i++) {
      const td = rows[i].querySelector(":scope > td");
      if (!td) continue;
      const st = (td.getAttribute("style") || "").toLowerCase();
      const isDarkHeader =
        i === 0 &&
        (/background-color\s*:\s*(#14161f|rgb\(20,\s*22,\s*31\))/.test(st) ||
          /padding\s*:\s*38px\s+36px\s+32px/.test(st));
      const isLastSig =
        i === rows.length - 1 &&
        rows.length >= 2 &&
        (Boolean(td.querySelector('img[style*="mix-blend-mode"], img[src*="signature"]')) ||
          /padding\s*:\s*(6px|0)\s+36px\s+(32px|24px)/.test(st));

      if (isDarkHeader && !headerTd) headerTd = td;
      else if (isLastSig && !signatureTd) signatureTd = td;
      else if (!contentTd) contentTd = td;
    }

    if (!contentTd) {
      return { shell: null, headerTd: null, contentTd: null, signatureTd: null };
    }

    // Re-attach markers in live DOM for fast subsequent lookups
    shell.setAttribute("data-bcr-shell", "1");
    if (headerTd) headerTd.setAttribute("data-bcr-zone", "header");
    contentTd.setAttribute("data-bcr-zone", "content");
    if (signatureTd) signatureTd.setAttribute("data-bcr-zone", "signature");

    return { shell, headerTd, contentTd, signatureTd };
  }

  function syncToolbarVisibility(body, ui) {
    const session = sessionStore.get(body);
    const { shell } = findZones(body);
    const hasHistory = Boolean(session && session.history.length > 0);
    const hasShell = Boolean(shell);
    ui.undoBtn.hidden = !hasHistory;
    ui.restyleBtn.hidden = hasShell;
    if (ui.refineBtn) ui.refineBtn.hidden = !hasShell;
    if (!hasShell && ui.popoverEl) ui.popoverEl.hidden = true;
  }

  function syncStaticZones(body, host, cfg, signoffOverride) {
    applyThemeFromConfig(cfg);
    const { shell, headerTd, signatureTd } = findZones(body);
    if (!shell) return false;
    const subject = (host.querySelector(SUBJECT_SEL)?.value || "").trim();
    const eyebrow = String(cfg.eyebrow || "").trim();
    const sigCfg = getSigConfig(cfg);
    const table = shell.querySelector("table");

    // 1. Static Header sync
    const newHeaderInner = buildHeaderInnerHtml(subject, eyebrow);
    if (headerTd) {
      if (newHeaderInner) {
        headerTd.setAttribute("style", `background-color:${T.ink};padding:38px 36px 32px 36px;`);
        headerTd.replaceChildren(...sanitize(newHeaderInner).childNodes);
      } else {
        headerTd.closest("tr")?.remove();
      }
    } else if (newHeaderInner && table) {
      const tbody = table.querySelector("tbody") || table;
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.setAttribute("data-bcr-zone", "header");
      td.setAttribute("style", `background-color:${T.ink};padding:38px 36px 32px 36px;`);
      td.replaceChildren(...sanitize(newHeaderInner).childNodes);
      tr.appendChild(td);
      tbody.prepend(tr);
    }

    // 2. Static Signature sync
    if (signatureTd) {
      let existingSignoff = "";
      if (signoffOverride === undefined) {
        const clone = signatureTd.cloneNode(true);
        clone.querySelectorAll("img, span").forEach(el => el.remove());
        existingSignoff = escBr(textOf(clone).trim());
      } else {
        existingSignoff = signoffOverride;
      }
      const newSigInner = buildSignatureInnerHtml(existingSignoff, sigCfg);
      if (newSigInner) {
        signatureTd.replaceChildren(...sanitize(newSigInner).childNodes);
      } else {
        signatureTd.replaceChildren();
      }
    }
    return true;
  }

  // ---------- actions ----------
  async function runRegenerateContent(body, host, ui, opts = {}) {
    const zones = findZones(body);
    if (!zones.shell || !zones.contentTd) {
      return runRestyle(body, host, ui, opts);
    }

    setLoadingState(ui, true);
    const localWarnings = [];
    try {
      const cfg =
        typeof BCRConfig !== "undefined"
          ? await BCRConfig.getConfig()
          : await api.storage.local.get({ eyebrow: "", minWordKeep: DEFAULT_MIN_WORD_KEEP });
      applyThemeFromConfig(cfg);
      const senderTokens = getSenderTokens(cfg);

      // Extract current editable content from Content Zone (respecting user's manual edits)
      const currentClone = zones.contentTd.cloneNode(true);
      currentClone.querySelectorAll("hr").forEach(hr => hr.remove());
      linkify(currentClone);

      const currentSimplified = sanitize(currentClone.innerHTML, MIN_TAGS, MIN_ATTRS).innerHTML;
      const currentHrefs = hrefsOf(currentClone);
      const currentPlain = checkTextOf(currentClone);

      let session = sessionStore.get(body);
      if (!session) {
        session = {
          originalHtml: currentSimplified,
          originalText: currentPlain,
          origHrefs: currentHrefs,
          history: [],
          iteration: 1
        };
        sessionStore.set(body, session);
      }

      const nextIter = (session.iteration || 1) + 1;
      const effectiveAiFn = opts.aiFunction || (opts.tone ? "reformulate" : cfg.aiFunction);
      const effectiveTone = opts.tone || cfg.aiTone;

      let res;
      try {
        res = await api.runtime.sendMessage({
          type: "restyle",
          regenerate: true,
          html: currentSimplified,
          context: {
            originalHtml: session.originalHtml || currentSimplified,
            currentHtml: currentSimplified,
            tone: effectiveTone,
            aiFunction: effectiveAiFn,
            instruction: opts.instruction || "",
            iteration: nextIter
          }
        });
      } catch (err) {
        res = {
          ok: true,
          mode: "local-fallback",
          regenerateFailed: true,
          warnings: [`AI service unreachable (${err?.message || "offline"}) — kept your current styled content.`],
          meta: { provider: "local" }
        };
      }

      if (!res || !res.ok) {
        showToast(ui, {
          variant: "warning",
          title: "Could not regenerate with AI",
          items: [(res && res.error) || "Kept your current styled content untouched."],
          showSettings: /api key/i.test(res?.error || "")
        });
        return;
      }

      const backendWarnings = Array.isArray(res.warnings) ? res.warnings : [];
      if (res.regenerateFailed || res.mode === "local-fallback") {
        // Still sync static header/signature in case Subject/Config changed, without overwriting content
        syncStaticZones(body, host, cfg);
        showToast(ui, {
          variant: "warning",
          title: "AI regeneration unavailable",
          items: backendWarnings.length ? backendWarnings : ["Add an API key in Settings to regenerate content with AI."],
          showSettings: backendWarnings.some(w => /api key/i.test(w))
        });
        return;
      }

      let innerBodyHtml = "";
      let signoffHtml = undefined;
      let showDivider = true;

      const parsed = res.mode === "bigovi" ? parseBlocks(res.text) : null;
      if (parsed) {
        const parts = renderBlocksContent(parsed.blocks, parsed.dir, localWarnings);
        innerBodyHtml = parts.innerBodyHtml;
        signoffHtml = parts.signoff;
        showDivider = parts.showDivider;
        zones.shell.setAttribute("dir", parts.rtl ? "rtl" : "ltr");
        const tbl = zones.shell.querySelector("table");
        if (tbl) tbl.setAttribute("dir", parts.rtl ? "rtl" : "ltr");
      } else {
        localWarnings.push("Model returned direct HTML — patched inside Content Zone.");
        innerBodyHtml = sanitize(res.text, FULL_TAGS, FULL_ATTRS).innerHTML;
      }

      const dividerHtml = showDivider
        ? `<hr style="height:1px;background-color:${T.divider};margin:28px 0;border:none;">`
        : "";
      const cleanContent = sanitize(`${innerBodyHtml}${dividerHtml}`);
      const newText = textOf(cleanContent);
      if (!newText.trim()) {
        throw new Error("Regenerated content was empty — kept current version.");
      }

      const wantsTranslate = isLanguageOverrideNote(opts.instruction || cfg.customInstructions);
      if (effectiveAiFn !== "reformulate" && !wantsTranslate) {
        const minimumKeep =
          Math.min(100, Math.max(50, Number(cfg.minWordKeep) || DEFAULT_MIN_WORD_KEEP)) / 100;
        const ratio = wordKeepRatio(session.originalText || currentPlain, newText, senderTokens);
        if (ratio < minimumKeep) {
          localWarnings.push(
            `AI kept ${Math.round(ratio * 100)}% of original wording (below your ${Math.round(minimumKeep * 100)}% target).`
          );
        }
      }

      // Preserve any link from original draft OR current content if omitted
      const allExpectedHrefs = [...new Set([...(session.origHrefs || []), ...currentHrefs])];
      const outHrefs = new Set(hrefsOf(cleanContent).map(normHref));
      const seenMissing = new Set();
      const missing = [];
      for (const h of allExpectedHrefs) {
        const key = normHref(h);
        if (!outHrefs.has(key) && !seenMissing.has(key)) {
          seenMissing.add(key);
          missing.push(h);
        }
      }
      if (missing.length) {
        const recFrag = sanitize(buildRecoveredLinksHtml(missing));
        cleanContent.append(...recFrag.childNodes);
        localWarnings.push(
          `AI omitted ${missing.length} link${missing.length > 1 ? "s" : ""} — preserved automatically.`
        );
      }

      // Save current snapshot to history stack BEFORE patching in-place
      session.history.push(body.innerHTML);
      if (session.history.length > 12) session.history.shift();
      session.iteration = nextIter;

      zones.contentTd.replaceChildren(...cleanContent.childNodes);
      syncStaticZones(body, host, cfg, signoffHtml);
      body.dispatchEvent(new InputEvent("input", { bubbles: true }));
      syncToolbarVisibility(body, ui);

      const allWarnings = [...backendWarnings, ...localWarnings];
      const meta = res.meta || null;
      const modelLabel =
        meta && typeof BCRConfig !== "undefined" ? ` · ${BCRConfig.shortModelName(meta.model)}` : "";
      if (allWarnings.length) {
        showToast(ui, {
          variant: "warning",
          title: `Content updated (v${session.iteration}) with warnings`,
          items: allWarnings,
          showUndo: true
        });
      } else {
        showToast(ui, {
          variant: "success",
          title: `Content updated (v${session.iteration})${modelLabel}`,
          showUndo: true
        });
      }
    } catch (e) {
      showToast(ui, {
        variant: "error",
        title: e?.message || "Could not regenerate content."
      });
    } finally {
      setLoadingState(ui, false);
    }
  }

  async function runRestyle(body, host, ui, opts = {}) {
    const { restyleBtn } = ui;
    if (restyleBtn.disabled) return;

    // If already wrapped in our 3-zone shell, regenerate ONLY the Content Zone in-place!
    const existingZones = findZones(body);
    if (existingZones.shell && existingZones.contentTd) {
      return runRegenerateContent(body, host, ui, opts);
    }

    const { mine } = splitBody(body);
    const draft = document.createElement("div");
    mine.forEach(n => draft.appendChild(n.cloneNode(true)));

    setLoadingState(ui, true);
    const localWarnings = [];

    try {
      const cfg =
        typeof BCRConfig !== "undefined"
          ? await BCRConfig.getConfig()
          : await api.storage.local.get({ setupCompleted: false, eyebrow: "", minWordKeep: DEFAULT_MIN_WORD_KEEP });

      if (!cfg.setupCompleted) {
        showToast(ui, {
          variant: "warning",
          title: "Upload a .bmail config first",
          items: ["No default config is loaded. Upload your config.bmail (e.g. bigovi.bmail or fiminine.bmail) in Settings."],
          showSettings: true
        });
        return;
      }

      applyThemeFromConfig(cfg);
      if (ui.mount) ui.mount.style.setProperty("--bcr-ink", T.ink);
      const senderTokens = getSenderTokens(cfg);
      const sigCfg = getSigConfig(cfg);

      draft.querySelectorAll("img[data-emoji]").forEach(i =>
        i.replaceWith(document.createTextNode(i.getAttribute("alt") || ""))
      );

      // Preserve tables and non-emoji images instead of failing generation
      const preservedNodes = [];
      for (const el of [...draft.querySelectorAll("table, img:not([data-emoji])")]) {
        if (el.parentElement && el.parentElement.closest("table")) continue;
        const cleanWrapper = sanitize(el.outerHTML, FULL_TAGS, FULL_ATTRS);
        if (cleanWrapper.firstElementChild) {
          preservedNodes.push(cleanWrapper.firstElementChild.cloneNode(true));
        }
        el.remove();
      }
      if (preservedNodes.length) {
        localWarnings.push(
          `Preserved ${preservedNodes.length} table/image element${preservedNodes.length > 1 ? "s" : ""} alongside the restyled text.`
        );
      }

      linkify(draft);
      const plainDraftText = textOf(draft).trim();
      if (!plainDraftText && !preservedNodes.length) {
        throw new Error("Compose body is empty — write a draft first.");
      }

      const origHrefs = hrefsOf(draft);
      const originalText = checkTextOf(draft);
      const simplified = sanitize(draft.innerHTML, MIN_TAGS, MIN_ATTRS).innerHTML;

      let clean;
      let backendWarnings = [];
      let meta = null;

      if (plainDraftText) {
        let res;
        try {
          res = await api.runtime.sendMessage({ type: "restyle", html: simplified });
        } catch (sendErr) {
          localWarnings.push(`AI service unreachable (${sendErr?.message || "offline"}) — formatted locally with target theme, header & signature.`);
          res = { ok: true, mode: "local-fallback", text: "", warnings: [], meta: { provider: "local" } };
        }
        if (!res || !res.ok) {
          localWarnings.push(`${(res && res.error) || "AI unavailable"} — formatted locally with target theme, header & signature.`);
          res = { ok: true, mode: "local-fallback", text: "", warnings: [], meta: { provider: "local" } };
        }
        backendWarnings = Array.isArray(res.warnings) ? res.warnings : [];
        meta = res.meta || null;

        const subject = (host.querySelector(SUBJECT_SEL)?.value || "").trim();
        const eyebrow = String(cfg.eyebrow || "").trim();

        let html = res.text;
        if (res.mode === "local-fallback") {
          const localParsed = buildLocalBlocks(draft, senderTokens);
          html = render(localParsed.blocks, subject, eyebrow, localParsed.dir, localWarnings, sigCfg);
        } else if (res.mode === "bigovi") {
          const parsed = parseBlocks(res.text);
          if (parsed) {
            html = render(parsed.blocks, subject, eyebrow, parsed.dir, localWarnings, sigCfg);
          } else {
            localWarnings.push("Model returned non-JSON formatting — wrapped in Bigovi layout.");
            const safeFallback = sanitize(res.text, FULL_TAGS, FULL_ATTRS).innerHTML;
            html = wrapBigoviChrome({
              innerBodyHtml: safeFallback,
              subject,
              eyebrow,
              rtl: false,
              showDivider: true,
              sigCfg
            });
          }
        } else if (res.mode === "bigovi-html-fallback") {
          const safeFallback = sanitize(res.text, FULL_TAGS, FULL_ATTRS).innerHTML;
          html = wrapBigoviChrome({
            innerBodyHtml: safeFallback,
            subject,
            eyebrow,
            rtl: false,
            showDivider: true,
            sigCfg
          });
        }

        clean = sanitize(html);
        const newText = textOf(clean);
        if (!newText.trim() && !preservedNodes.length) {
          throw new Error("Restyled result was empty. Your draft was left untouched.");
        }

        const wantsTranslate = isLanguageOverrideNote(cfg.customInstructions);
        if (cfg.aiFunction !== "reformulate" && !wantsTranslate) {
          const minimumKeep =
            Math.min(100, Math.max(50, Number(cfg.minWordKeep) || DEFAULT_MIN_WORD_KEEP)) / 100;
          const ratio = wordKeepRatio(originalText, newText, senderTokens);
          if (ratio < minimumKeep) {
            localWarnings.push(
              `AI kept ${Math.round(ratio * 100)}% of original wording (below your ${Math.round(minimumKeep * 100)}% target).`
            );
          }
        }

        // Recover any omitted links instead of aborting generation
        const outHrefs = new Set(hrefsOf(clean).map(normHref));
        const seenMissing = new Set();
        const missing = [];
        for (const h of origHrefs) {
          const key = normHref(h);
          if (!outHrefs.has(key) && !seenMissing.has(key)) {
            seenMissing.add(key);
            missing.push(h);
          }
        }

        if (missing.length) {
          const recFrag = sanitize(buildRecoveredLinksHtml(missing));
          clean.append(...recFrag.childNodes);
          localWarnings.push(
            `AI omitted ${missing.length} link${missing.length > 1 ? "s" : ""} — preserved automatically at the bottom.`
          );
        }
      } else {
        clean = document.createElement("div");
      }

      if (preservedNodes.length) {
        const mediaWrap = document.createElement("div");
        mediaWrap.setAttribute("style", "max-width:600px;margin:14px auto 0 auto;");
        preservedNodes.forEach(n => mediaWrap.appendChild(n));
        clean.appendChild(mediaWrap);
      }

      sessionStore.set(body, {
        originalHtml: simplified,
        originalText,
        origHrefs,
        history: [body.innerHTML],
        iteration: 1
      });

      mine.forEach(n => n.remove());
      body.prepend(...clean.childNodes);
      body.dispatchEvent(new InputEvent("input", { bubbles: true }));
      syncToolbarVisibility(body, ui);

      const allWarnings = [...backendWarnings, ...localWarnings];
      if (allWarnings.length) {
        showToast(ui, {
          variant: "warning",
          title: "Restyled with warnings",
          items: allWarnings,
          showUndo: true
        });
      } else {
        const modelLabel =
          meta?.provider === "local"
            ? " · Local Theme"
            : meta && typeof BCRConfig !== "undefined"
              ? ` · ${BCRConfig.shortModelName(meta.model)}`
              : "";
        showToast(ui, {
          variant: "success",
          title: `Draft formatted${modelLabel}`,
          showUndo: true
        });
      }
    } catch (e) {
      const needsKey = e?.code === "NO_API_KEY" || /api key/i.test(e?.message || "");
      showToast(ui, {
        variant: "error",
        title: e?.message || "Could not restyle draft.",
        showSettings: needsKey
      });
    } finally {
      setLoadingState(ui, false);
    }
  }

  function runUndo(body, ui) {
    const session = sessionStore.get(body);
    if (!session || !session.history.length) return;
    const prev = session.history.pop();
    session.iteration = Math.max(0, session.iteration - 1);

    const doc = new DOMParser().parseFromString(prev, "text/html");
    body.replaceChildren(...doc.body.childNodes);
    body.dispatchEvent(new InputEvent("input", { bubbles: true }));

    const isBackToOriginal = session.history.length === 0;
    if (isBackToOriginal) {
      sessionStore.delete(body);
    }
    syncToolbarVisibility(body, ui);
    showToast(ui, {
      variant: "success",
      title: isBackToOriginal ? "Original draft restored." : `Reverted to v${session.iteration}.`,
      showUndo: !isBackToOriginal
    });
  }

  function attach(body) {
    if (uiMap.has(body) && body.dataset.bcrAttached === "1") return uiMap.get(body);
    const host = body.closest('div[role="dialog"]') || body.closest("form") || body.parentElement;
    if (!host) return null;
    body.dataset.bcrAttached = "1";
    if (getComputedStyle(host).position === "static") host.style.position = "relative";

    const mount = document.createElement("div");
    mount.className = "bcr-shadow-host";
    const shadow = mount.attachShadow({ mode: "open" });

    const styleEl = document.createElement("style");
    styleEl.textContent = SHADOW_CSS;

    const bar = document.createElement("div");
    bar.className = "bcr-bar";

    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "bcr-undo";
    undoBtn.hidden = true;
    setParsedHtml(undoBtn, `${UNDO_SVG}<span>Undo</span>`);
    undoBtn.addEventListener("mousedown", e => e.preventDefault());

    const hasExistingShell = Boolean(findZones(body).shell);

    const refineBtn = document.createElement("button");
    refineBtn.type = "button";
    refineBtn.className = "bcr-refine";
    refineBtn.hidden = !hasExistingShell;
    refineBtn.title = "Refine content only (keeps static header & signature)";
    setParsedHtml(refineBtn, `${REFINE_SVG}${SPINNER_SVG}<span>Refine ▾</span>`);
    refineBtn.addEventListener("mousedown", e => e.preventDefault());

    const restyleBtn = document.createElement("button");
    restyleBtn.type = "button";
    restyleBtn.className = "bcr-restyle";
    restyleBtn.hidden = hasExistingShell;
    restyleBtn.title = "Generate BMail";
    restyleBtn.setAttribute("aria-label", "Generate BMail");
    setParsedHtml(restyleBtn, `${SPARKLE_SVG}${SPINNER_SVG}`);
    restyleBtn.addEventListener("mousedown", e => e.preventDefault());

    // Floating Tone & Regenerate Popover
    const popoverEl = document.createElement("div");
    popoverEl.className = "bcr-popover";
    popoverEl.hidden = true;
    setParsedHtml(popoverEl, `
      <div class="bcr-pop-title">
        <span>Regenerate Content Only</span>
        <span>AI Context</span>
      </div>
      <div class="bcr-pop-chips">
        <button class="bcr-pop-chip" type="button" data-fn="reformulate" data-tone="professional">More formal</button>
        <button class="bcr-pop-chip" type="button" data-fn="reformulate" data-tone="executive">Pro / Executive</button>
        <button class="bcr-pop-chip" type="button" data-fn="reformulate" data-tone="warm">Warmer</button>
        <button class="bcr-pop-chip" type="button" data-fn="reformulate" data-tone="concise">Shorter</button>
        <button class="bcr-pop-chip" type="button" data-fn="style" data-tone="">Style only</button>
      </div>
      <div class="bcr-pop-row">
        <input class="bcr-pop-input" type="text" placeholder="e.g. emphasize Friday deadline…">
        <button class="bcr-pop-apply" type="button">Apply</button>
      </div>
      <div class="bcr-pop-foot">
        <button class="bcr-pop-link" type="button" data-action="quick-regen">↻ Quick regenerate</button>
        <button class="bcr-pop-link" type="button" data-action="sync-static">Sync header &amp; sig</button>
      </div>
    `);

    const toastEl = document.createElement("div");
    toastEl.className = "bcr-toast";
    toastEl.hidden = true;

    const ui = {
      mount,
      shadow,
      restyleBtn,
      refineBtn,
      popoverEl,
      undoBtn,
      toastEl,
      onUndo: () => runUndo(body, ui)
    };

    restyleBtn.addEventListener("click", () => {
      if (findZones(body).shell) return;
      popoverEl.hidden = true;
      runRestyle(body, host, ui);
    });
    undoBtn.addEventListener("click", () => {
      popoverEl.hidden = true;
      runUndo(body, ui);
    });
    refineBtn.addEventListener("click", () => {
      popoverEl.hidden = !popoverEl.hidden;
    });

    popoverEl.querySelectorAll(".bcr-pop-chip").forEach(chip => {
      chip.addEventListener("mousedown", e => e.preventDefault());
      chip.addEventListener("click", () => {
        popoverEl.hidden = true;
        runRegenerateContent(body, host, ui, {
          aiFunction: chip.dataset.fn,
          tone: chip.dataset.tone || undefined
        });
      });
    });

    const customInput = popoverEl.querySelector(".bcr-pop-input");
    const applyCustom = () => {
      const note = customInput.value.trim();
      customInput.value = "";
      popoverEl.hidden = true;
      runRegenerateContent(body, host, ui, {
        aiFunction: "reformulate",
        instruction: note
      });
    };
    popoverEl.querySelector(".bcr-pop-apply").addEventListener("click", applyCustom);
    customInput.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyCustom();
      }
    });

    popoverEl.querySelector('[data-action="quick-regen"]').addEventListener("click", () => {
      popoverEl.hidden = true;
      runRegenerateContent(body, host, ui);
    });
    popoverEl.querySelector('[data-action="sync-static"]').addEventListener("click", async () => {
      popoverEl.hidden = true;
      const cfg = typeof BCRConfig !== "undefined" ? await BCRConfig.getConfig() : {};
      if (syncStaticZones(body, host, cfg)) {
        body.dispatchEvent(new InputEvent("input", { bubbles: true }));
        showToast(ui, { variant: "success", title: "Header & signature synced from config." });
      }
    });

    bar.append(undoBtn, refineBtn, restyleBtn);
    shadow.append(styleEl, bar, popoverEl, toastEl);
    host.appendChild(mount);
    uiMap.set(body, ui);
    const applyGate = cfg => {
      const ready = Boolean(cfg && cfg.setupCompleted);
      bar.hidden = !ready;
      if (!ready) popoverEl.hidden = true;
      if (cfg?.theme?.ink) mount.style.setProperty("--bcr-ink", cfg.theme.ink);
    };
    if (typeof BCRConfig !== "undefined") {
      BCRConfig.getConfig().then(applyGate);
      BCRConfig.onConfigChanged(applyGate);
    }
    return ui;
  }

  function scan() {
    document.querySelectorAll(BODY_SEL).forEach(attach);
  }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });

  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== "open-restyle") return false;

    const body = document.querySelector(BODY_SEL);
    if (!body) {
      sendResponse({ ok: false, error: "Open a Gmail compose window first." });
      return false;
    }

    const start = async () => {
      if (typeof msg.customInstructions === "string" && typeof BCRConfig !== "undefined") {
        await BCRConfig.updateConfig({ customInstructions: msg.customInstructions });
      } else if (typeof msg.customInstructions === "string") {
        await api.storage.local.set({ customInstructions: msg.customInstructions });
      }
      const host = body.closest('div[role="dialog"]') || body.closest("form") || body.parentElement;
      const ui = attach(body);
      if (ui && host) {
        const custom = typeof msg.customInstructions === "string" ? msg.customInstructions.trim() : "";
        runRestyle(body, host, ui, custom ? { instruction: custom } : {});
      }
      sendResponse({ ok: true });
    };

    start();
    return true;
  });

  scan();
})();
