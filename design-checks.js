// ============================================================
// Design Craft & Anti-Slop Engine (v0.2.3)
// Works inside A11y-Analyzer extension (top page or iframe) AND Playwright CLI
// ============================================================
(function () {
  "use strict";

  const PENALTY = { blocker: 12, critical: 8, warning: 4, tip: 1 };

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) {
      return false;
    }
    if (cs.clip === "rect(0px, 0px, 0px, 0px)" || cs.clipPath === "inset(50%)") {
      return false;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1) return false;
    let parent = el.parentElement;
    while (parent && parent !== document.documentElement) {
      if (parseFloat(getComputedStyle(parent).opacity) === 0) return false;
      parent = parent.parentElement;
    }
    return r.width > 0 && r.height > 0;
  }

  function shortSelector(el) {
    if (!el) return "unknown";
    if (el.id) return `#${el.id}`;
    const tag = el.tagName.toLowerCase();
    const classes = [...el.classList]
      .filter((c) => !c.includes(":") && !c.includes("[") && c.length < 28)
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join("");
    const label = (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return `${tag}${classes}${label ? ` ("${label}")` : ""}`;
  }

  function isOff4pxGrid(val) {
    if (val <= 2) return false; // allow 1px/2px hairlines
    const rem = Math.abs(val % 4);
    return rem > 0.5 && Math.abs(rem - 4) > 0.5;
  }

  function getColorAlpha(color) {
    if (!color) return 0;
    const t = color.trim().toLowerCase();
    if (!t || t === "transparent" || t === "none") return 0;

    if (t.startsWith("#")) {
      if (t.length === 5) return parseInt(t[4] + t[4], 16) / 255;
      if (t.length === 9) return parseInt(t.slice(7, 9), 16) / 255;
      return 1;
    }

    const fnMatch = t.match(/^[a-z-]+\(([\s\S]*)\)$/);
    if (fnMatch) {
      const args = fnMatch[1];
      const slashIdx = args.lastIndexOf("/");
      if (slashIdx !== -1) {
        const rhs = args.slice(slashIdx + 1).trim();
        if (rhs === "none") return 0;
        const val = parseFloat(rhs);
        if (Number.isNaN(val)) return 0;
        return Math.max(0, Math.min(1, rhs.endsWith("%") ? val / 100 : val));
      }

      const parts = args.split(",").map((s) => s.trim());
      if (parts.length >= 4 && /^(rgba?|hsla?)\(/.test(t)) {
        const rhs = parts[3];
        if (rhs === "none") return 0;
        const val = parseFloat(rhs);
        if (Number.isNaN(val)) return 0;
        return Math.max(0, Math.min(1, rhs.endsWith("%") ? val / 100 : val));
      }
      return 1;
    }

    return 1;
  }

  function isTransparent(color) {
    return getColorAlpha(color) <= 0.01;
  }

  function scoreIssues(issues) {
    const penalty = issues.reduce((sum, i) => sum + (PENALTY[i.severity] || 0), 0);
    return Math.max(0, 100 - penalty);
  }

  // 1. Typography (Skill Cat 1)
  function checkTypography() {
    const issues = [];
    const families = new Set();
    const smallText = [];
    const badLineHeight = [];
    const ignoreFont = /mono|code|courier|menlo|consolas|phosphor|awesome|material|lucide|system-ui|-apple-system|sans-serif|serif/i;

    document.querySelectorAll("body *").forEach((el) => {
      if (el.closest("script, style, noscript, svg, code, pre, kbd")) return;
      const hasDirectText = [...el.childNodes].some(
        (n) => n.nodeType === 3 && n.textContent.trim().length > 1
      );
      if (!hasDirectText || !isVisible(el)) return;

      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const fontSize = parseFloat(cs.fontSize);
      const primaryFont = cs.fontFamily.split(",")[0].replace(/['"]/g, "").trim();

      if (primaryFont && !ignoreFont.test(primaryFont)) {
        families.add(primaryFont.toLowerCase());
      }

      if (fontSize > 0 && fontSize < 12 && el.tagName !== "SUP" && el.tagName !== "SUB" && smallText.length < 5) {
        smallText.push({
          id: "cat1-font-too-small",
          skillCat: 1,
          category: "typography",
          severity: "critical",
          selector: shortSelector(el),
          summary: "Text below 12px readability floor",
          computed: `${fontSize.toFixed(1)}px`,
          expected: ">= 12px (14px+ for body copy)",
        });
      }

      const textLen = (el.innerText || "").trim().length;
      const contentHeight =
        rect.height -
        (parseFloat(cs.paddingTop) || 0) -
        (parseFloat(cs.paddingBottom) || 0) -
        (parseFloat(cs.borderTopWidth) || 0) -
        (parseFloat(cs.borderBottomWidth) || 0);
      const isActionControl = el.tagName === "BUTTON" || el.tagName === "A" || el.getAttribute("role") === "button";
      if (!isActionControl && fontSize >= 13 && fontSize <= 20 && textLen >= 60 && contentHeight > fontSize * 1.8) {
        const lhPx = cs.lineHeight === "normal" ? fontSize * 1.2 : parseFloat(cs.lineHeight);
        const ratio = lhPx / fontSize;
        if ((ratio < 1.35 || ratio > 1.85) && badLineHeight.length < 4) {
          badLineHeight.push({
            id: "cat1-line-height",
            skillCat: 1,
            category: "typography",
            severity: "warning",
            selector: shortSelector(el),
            summary: ratio < 1.35 ? "Cramped body line-height" : "Overly loose body line-height",
            computed: `${ratio.toFixed(2)} (${cs.lineHeight})`,
            expected: "1.4 to 1.7 for body copy",
          });
        }
      }
    });

    if (families.size > 2) {
      issues.push({
        id: "cat1-too-many-fonts",
        skillCat: 1,
        category: "typography",
        severity: families.size > 3 ? "critical" : "warning",
        selector: "body",
        summary: `Too many active font families (${families.size})`,
        computed: [...families].join(", "),
        expected: "max 2 font families",
      });
    }

    const all = [...issues, ...smallText, ...badLineHeight];
    return { score: scoreIssues(all), issues: all };
  }

  // 2. 4px / 8px Spacing Grid & Horizontal Overflow (Skill Cat 3 & Cat 10)
  function checkSpacing() {
    const issues = [];
    const seen = new Set();
    const props = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "rowGap", "columnGap"];

    if (document.documentElement.scrollWidth > window.innerWidth + 2) {
      issues.push({
        id: "cat10-horizontal-overflow",
        skillCat: 10,
        category: "spacing",
        severity: "critical",
        selector: "html",
        summary: "Horizontal overflow at current viewport",
        computed: `scrollWidth ${document.documentElement.scrollWidth}px > innerWidth ${window.innerWidth}px`,
        expected: "no horizontal scrollbar (scrollWidth <= innerWidth)",
      });
    }

    document.querySelectorAll("div, section, main, article, header, footer, aside, nav, form, button, input").forEach((el) => {
      if (issues.length >= 13 || !isVisible(el)) return;
      const cs = getComputedStyle(el);
      if (
        !["block", "flex", "inline-flex", "grid", "inline-grid"].includes(cs.display) &&
        el.tagName !== "BUTTON" &&
        el.tagName !== "INPUT"
      ) {
        return;
      }

      for (const prop of props) {
        const val = parseFloat(cs[prop]);
        if (!Number.isNaN(val) && isOff4pxGrid(val)) {
          const rounded = Math.round(val);
          const nearest = Math.round(rounded / 4) * 4;
          const key = `${prop}:${rounded}`;
          if (seen.has(key)) continue;
          seen.add(key);

          issues.push({
            id: "cat3-off-grid-spacing",
            skillCat: 3,
            category: "spacing",
            severity: "warning",
            selector: shortSelector(el),
            summary: `Off-grid ${prop} (${rounded}px)`,
            computed: `${prop}: ${rounded}px`,
            expected: `multiple of 4px (try ${nearest}px)`,
          });
          break;
        }
      }
    });

    return { score: scoreIssues(issues), issues };
  }

  // 3. Nested Corner Radius & Radius Scale (Skill Cat 5)
  function checkCornerRadius() {
    const issues = [];
    const distinctRadii = new Set();
    const seenMismatch = new Set();
    const isPill = (r, rect) => r >= Math.min(rect.width, rect.height) / 2 - 1;

    document.querySelectorAll("div, section, article, aside, form, button, a, input, img, figure").forEach((el) => {
      if (!isVisible(el)) return;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const innerR = parseFloat(cs.borderTopLeftRadius);
      if (!innerR || innerR <= 0 || isPill(innerR, rect)) return;

      distinctRadii.add(Math.round(innerR));

      let parent = el.parentElement;
      for (let depth = 0; depth < 2 && parent && issues.length < 11; depth++, parent = parent.parentElement) {
        if (!isVisible(parent)) continue;
        const pCs = getComputedStyle(parent);
        const pRect = parent.getBoundingClientRect();
        const outerR = parseFloat(pCs.borderTopLeftRadius);
        if (!outerR || outerR <= 0 || isPill(outerR, pRect)) continue;

        const padTop = parseFloat(pCs.paddingTop) || 0;
        const padLeft = parseFloat(pCs.paddingLeft) || 0;
        const pad = Math.min(padTop, padLeft);
        if (pad <= 0) continue;

        const nearCorner =
          Math.abs(rect.left - (pRect.left + padLeft)) <= 4 &&
          Math.abs(rect.top - (pRect.top + padTop)) <= 4;

        if (nearCorner && Math.abs(outerR - (innerR + pad)) > 2) {
          const sig = `${Math.round(outerR)}|${Math.round(pad)}|${Math.round(innerR)}`;
          if (seenMismatch.has(sig)) break;
          seenMismatch.add(sig);

          const idealInner = Math.max(0, Math.round(outerR - pad));
          issues.push({
            id: "cat5-nested-radius-mismatch",
            skillCat: 5,
            category: "cornerRadius",
            severity: "warning",
            selector: shortSelector(el),
            summary: "Nested corner radius mismatch (Outer != Inner + Padding)",
            computed: `outer ${Math.round(outerR)}px, pad ${Math.round(pad)}px, inner ${Math.round(innerR)}px`,
            expected: `inner ~${idealInner}px (or outer ~${Math.round(innerR + pad)}px)`,
          });
          break;
        }
      }
    });

    if (distinctRadii.size > 4) {
      issues.push({
        id: "cat5-too-many-radii",
        skillCat: 5,
        category: "cornerRadius",
        severity: distinctRadii.size >= 7 ? "critical" : "warning",
        selector: "body",
        summary: `Inconsistent corner radius scale (${distinctRadii.size} values)`,
        computed: [...distinctRadii].sort((a, b) => a - b).map((r) => `${r}px`).join(", "),
        expected: "max 4 non-pill radius tokens (e.g., 4, 8, 12, 16px)",
      });
    }

    return { score: scoreIssues(issues), issues };
  }

  // 4. Overchoice & Shady UX Signals (Skill Cat 4 & Cat 18)
  function checkEthicsAndHierarchy() {
    const issues = [];

    // 4a. Overchoice Paradox (4+ identical sibling CTA buttons — exempts footers, navs, toolbars, and filter/link lists)
    const listLikeRe = /(^|[-_\s])(list|links?|legal|footer|social|reports?|downloads?|archive|items?|rows?|nav|menu|breadcrumb|pagination|directory|feed|toc|sitemap|filters?|chips?|tags?|calendar|datepicker|toolbar|segmented)($|[-_\s])/i;

    function looksLikeCtaButton(el) {
      if (el.tagName === "BUTTON" || el.getAttribute("role") === "button") return true;
      const cs = getComputedStyle(el);
      const hasBg = !isTransparent(cs.backgroundColor) || /gradient\(/i.test(cs.backgroundImage || "");
      const hasFullBorder =
        parseFloat(cs.borderTopWidth) > 0 &&
        parseFloat(cs.borderRightWidth) > 0 &&
        parseFloat(cs.borderBottomWidth) > 0 &&
        parseFloat(cs.borderLeftWidth) > 0 &&
        !isTransparent(cs.borderTopColor);
      return hasBg || hasFullBorder;
    }

    document.querySelectorAll("div, section, form, header").forEach((container) => {
      if (container.closest('nav, footer, table, ul, ol, [role="navigation"], [role="contentinfo"], [role="list"], [role="listbox"], [role="tablist"], [role="menu"], [role="group"], [role="radiogroup"], [role="toolbar"]')) {
        return;
      }
      const containerToken = `${container.id || ""} ${typeof container.className === "string" ? container.className : ""}`;
      if (listLikeRe.test(containerToken)) return;

      const cRect = container.getBoundingClientRect();
      const buttons = [...container.children].filter(
        (c) => (c.tagName === "BUTTON" || c.matches('a[href], [role="button"]')) && isVisible(c) && looksLikeCtaButton(c)
      );
      if (buttons.length < 4) return;

      // Skip vertically stacked full-width link rows (e.g., report/download directories)
      const allFullWidthLinks = buttons.every((b) => {
        if (b.tagName !== "A") return false;
        const r = b.getBoundingClientRect();
        return cRect.width > 0 && r.width >= cRect.width * 0.75;
      });
      if (allFullWidthLinks) return;

      const styles = buttons.map((b) => {
        const cs = getComputedStyle(b);
        return `${cs.backgroundColor}|${cs.borderColor}|${cs.fontWeight}`;
      });
      const counts = styles.reduce((acc, s) => ((acc[s] = (acc[s] || 0) + 1), acc), {});
      const maxSame = Math.max(...Object.values(counts));

      if (maxSame >= 4) {
        issues.push({
          id: "cat4-overchoice",
          skillCat: 4,
          category: "ethics",
          severity: maxSame >= 6 ? "critical" : "warning",
          selector: shortSelector(container),
          summary: `${maxSame} equal-weight competing sibling CTAs with no clear primary action`,
          computed: `${maxSame} visually identical buttons`,
          expected: "1 primary CTA + clear secondary hierarchy (max 3 sibling actions)",
        });
      }
    });

    // 4b. Pre-checked marketing/consent checkboxes (EN + KR)
    const consentRe = /newsletter|marketing|promo|offers|updates|consent|subscribe|마케팅|수신|동의|광고/i;
    document.querySelectorAll('input[type="checkbox"]:checked').forEach((cb) => {
      if (!isVisible(cb)) return;
      const forLabel = cb.id ? document.querySelector(`label[for="${CSS.escape(cb.id)}"]`) : null;
      const ownLabel = forLabel || cb.closest("label");
      const contextText = (
        ownLabel?.innerText ||
        cb.parentElement?.innerText ||
        cb.closest("div, form")?.innerText ||
        ""
      ).slice(0, 200);
      if (consentRe.test(contextText)) {
        issues.push({
          id: "cat18-prechecked-consent",
          skillCat: 18,
          category: "ethics",
          severity: "blocker",
          selector: shortSelector(cb),
          summary: "Pre-checked marketing or consent checkbox",
          computed: "checked=true by default",
          expected: "unchecked by default (explicit opt-in required)",
          legalBasis: "GDPR / PECR",
        });
      }
    });

    // 4c. Cookie banner CTA weight inversion (Accept vs Reject)
    const bannerRe = /cookie|consent|privacy|쿠키|개인정보/i;
    const acceptRe = /\b(accept|allow|agree)\b|모두\s*허용|동의/i;
    const rejectRe = /\b(reject|decline|deny|necessary\s+only)\b|거부|필수만/i;
    const processedCookieBoxes = [];

    document.querySelectorAll('[role="dialog"], [class*="cookie" i], [id*="cookie" i], [class*="consent" i]').forEach((box) => {
      if (box === document.body || box === document.documentElement) return;
      if (processedCookieBoxes.some((p) => p.contains(box) || box.contains(p))) return;
      if (!isVisible(box) || !bannerRe.test(box.innerText || "")) return;

      const actions = [...box.querySelectorAll('button, a[href], [role="button"]')].filter(isVisible);
      const accept = actions.find((a) => acceptRe.test(a.innerText || ""));
      const reject = actions.find((a) => rejectRe.test(a.innerText || ""));

      if (accept && reject) {
        processedCookieBoxes.push(box);
        const aRect = accept.getBoundingClientRect();
        const rRect = reject.getBoundingClientRect();
        const aArea = aRect.width * aRect.height;
        const rArea = rRect.width * rRect.height;
        const aCs = getComputedStyle(accept);
        const rCs = getComputedStyle(reject);
        const aFilled = !isTransparent(aCs.backgroundColor) || /gradient\(/i.test(aCs.backgroundImage || "");
        const rFilled = !isTransparent(rCs.backgroundColor) || /gradient\(/i.test(rCs.backgroundImage || "");

        if ((aFilled && !rFilled) || aArea > rArea * 1.35) {
          issues.push({
            id: "cat18-cta-inversion",
            skillCat: 18,
            category: "ethics",
            severity: "blocker",
            selector: shortSelector(box),
            summary: 'Cookie banner makes "Accept" visually heavier than "Reject"',
            computed: `Accept ${Math.round(aArea)}px² (${aFilled ? "filled" : "text"}) vs Reject ${Math.round(rArea)}px² (${rFilled ? "filled" : "text"})`,
            expected: "Equal visual weight for Accept and Reject",
            legalBasis: "GDPR / PECR",
          });
        }
      }
    });

    return { score: scoreIssues(issues), issues };
  }

  // 5. Text Over Image / Missing or Weak Scrim Detector (Skill Cat 2 — Color & Contrast)
  function checkTextOverImage() {
    const issues = [];

    // Estimate the weakest opacity stop inside a CSS gradient string.
    // A bottom-only scrim like linear-gradient(transparent, rgba(0,0,0,0.6)) returns 0 (does not protect top text).
    function getGradientMinAlpha(bgImg) {
      if (!bgImg || !/gradient\(/i.test(bgImg)) return 0;
      const layers = bgImg.split(/,\s*(?=(?:url|linear-gradient|radial-gradient|conic-gradient|repeating-))/i);
      const gradParts = [];
      for (const layer of layers) {
        if (/url\(/i.test(layer)) break; // Stop at the underlying photo layer
        if (/gradient\(/i.test(layer)) gradParts.push(layer);
      }
      const gradStr = gradParts.length ? gradParts.join(" ") : bgImg;
      const alphas = [];
      if (/\btransparent\b/i.test(gradStr)) alphas.push(0);

      const fnRe = /(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\([^()]*\)/gi;
      let m;
      while ((m = fnRe.exec(gradStr)) !== null) {
        alphas.push(getColorAlpha(m[0]));
      }

      const hexRe = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/gi;
      while ((m = hexRe.exec(gradStr)) !== null) {
        alphas.push(getColorAlpha(m[0]));
      }

      return alphas.length ? Math.min(...alphas) : 0;
    }

    function hasStrongBackdropFilter(cs) {
      const backdrop = cs.backdropFilter || cs.webkitBackdropFilter || "";
      return /blur\(\s*[4-9]|blur\(\s*\d{2,}|brightness\(\s*0?\.[0-6]/i.test(backdrop);
    }

    function isProtectiveSurface(cs, isMediaNode) {
      const bgImg = cs.backgroundImage || "";
      const hasUrl = /url\(/i.test(bgImg);
      const gradMinAlpha = getGradientMinAlpha(bgImg);
      const bgAlpha = getColorAlpha(cs.backgroundColor);

      if (hasStrongBackdropFilter(cs)) return true;
      if (gradMinAlpha >= 0.45) return true;
      // Only trust solid/semi-opaque backgroundColor when the element itself isn't the photo container
      if (!isMediaNode && !hasUrl && bgAlpha >= 0.5) return true;
      return false;
    }

    function hasStrongPseudoScrim(node) {
      if (!node || node.nodeType !== 1) return false;
      for (const pseudo of ["::before", "::after"]) {
        try {
          const pcs = getComputedStyle(node, pseudo);
          if (!pcs || pcs.content === "none" || pcs.content === "normal") continue;
          const bgA = getColorAlpha(pcs.backgroundColor);
          const gradMinA = getGradientMinAlpha(pcs.backgroundImage || "");
          if (bgA >= 0.45 || gradMinA >= 0.45 || hasStrongBackdropFilter(pcs)) {
            const w = parseFloat(pcs.width) || 0;
            const h = parseFloat(pcs.height) || 0;
            if (pcs.position === "absolute" || pcs.position === "fixed" || (w >= 120 && h >= 60)) {
              return true;
            }
          }
        } catch (_) {}
      }
      return false;
    }

    function isMediaDarkened(cs) {
      const opacity = parseFloat(cs.opacity);
      if (!Number.isNaN(opacity) && opacity <= 0.55) return true;
      const filter = cs.filter || "";
      const bMatch = filter.match(/brightness\(\s*(\d*\.?\d+)(%?)\s*\)/i);
      if (bMatch) {
        const val = parseFloat(bMatch[1]);
        const norm = bMatch[2] === "%" ? val / 100 : val;
        if (norm <= 0.65) return true;
      }
      return false;
    }

    function getLowestCommonAncestor(a, b) {
      const seen = new Set();
      let cur = a;
      while (cur) {
        seen.add(cur);
        cur = cur.parentElement;
      }
      cur = b;
      while (cur) {
        if (seen.has(cur)) return cur;
        cur = cur.parentElement;
      }
      return document.body;
    }

    function getStackInfo(el, stopAt) {
      let cur = el;
      let positioned = false;
      let z = 0;
      while (cur && cur !== stopAt) {
        const cs = getComputedStyle(cur);
        if (cs.position !== "static") {
          positioned = true;
          const parsed = parseInt(cs.zIndex, 10);
          if (!Number.isNaN(parsed)) {
            z = parsed;
            break;
          }
        }
        cur = cur.parentElement;
      }
      return { positioned, z };
    }

    function isPaintedAbove(frontEl, backEl, lca) {
      if (backEl.contains(frontEl)) return true;
      const f = getStackInfo(frontEl, lca);
      const b = getStackInfo(backEl, lca);
      if (f.z !== b.z) return f.z > b.z;
      if (f.positioned && !b.positioned) return true;
      if (!f.positioned && b.positioned) return false;
      return Boolean(backEl.compareDocumentPosition(frontEl) & Node.DOCUMENT_POSITION_FOLLOWING);
    }

    // Collect large visible media backdrops (<img>, <video>, or background-image: url(...))
    const mediaLayers = [];
    const scrimLayers = [];

    document.querySelectorAll("body, img, video, div, section, header, main, article, figure, aside").forEach((el) => {
      if (!isVisible(el)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) return;

      const tag = el.tagName;
      const cs = getComputedStyle(el);

      if (tag === "IMG" || tag === "VIDEO") {
        if (isMediaDarkened(cs)) return;
        mediaLayers.push({ el, rect, kind: tag.toLowerCase(), hasWeakGrad: false });
        return;
      }

      const bgImg = cs.backgroundImage || "";
      const hasUrl = /url\(/i.test(bgImg);
      const hasGrad = /gradient\(/i.test(bgImg);

      if (hasUrl && !isMediaDarkened(cs)) {
        const gradMinA = getGradientMinAlpha(bgImg);
        if (gradMinA < 0.45) {
          mediaLayers.push({ el, rect, kind: "bg-image", hasWeakGrad: hasGrad });
        }
      } else if (!hasUrl && tag !== "BODY" && tag !== "HTML") {
        const bgA = getColorAlpha(cs.backgroundColor);
        const gradMinA = getGradientMinAlpha(bgImg);
        const hasStrong = bgA >= 0.45 || gradMinA >= 0.45 || hasStrongBackdropFilter(cs);
        if (hasStrong) {
          scrimLayers.push({ el, rect });
        }
      }
    });

    if (mediaLayers.length === 0) return { score: 100, issues };

    const hitsByMedia = new Map();

    document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, a, button, span, li, label").forEach((el) => {
      if (el.closest("script, style, noscript, svg")) return;
      const hasDirectText = [...el.childNodes].some(
        (n) => n.nodeType === 3 && n.textContent.trim().length > 1
      );
      if (!hasDirectText || !isVisible(el)) return;

      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      for (const media of mediaLayers) {
        if (media.el === el || el.contains(media.el)) continue;
        const mr = media.rect;
        if (cx < mr.left || cx > mr.right || cy < mr.top || cy > mr.bottom) continue;

        const isAncestorMedia = media.el.contains(el);
        const lca = isAncestorMedia ? media.el : getLowestCommonAncestor(el, media.el);

        if (!isAncestorMedia && !isPaintedAbove(el, media.el, lca)) continue;

        // Check if text or any ancestor strictly inside LCA has a solid surface or strong uniform scrim
        let protectedByAncestor = false;
        let cur = el;
        while (cur && cur !== lca && cur !== document.body) {
          if (isProtectiveSurface(getComputedStyle(cur), false)) {
            protectedByAncestor = true;
            break;
          }
          cur = cur.parentElement;
        }
        if (protectedByAncestor) continue;

        // Check strong pseudo-element scrims on media, media's parent, or LCA
        if (hasStrongPseudoScrim(media.el) || hasStrongPseudoScrim(media.el.parentElement) || hasStrongPseudoScrim(lca)) {
          continue;
        }

        // Check strong sibling overlay scrim layers sitting between media and text
        const protectedByOverlay = scrimLayers.some((s) => {
          if (s.el === el || s.el === media.el || s.el.contains(media.el)) return false;
          if (!lca.contains(s.el)) return false;
          const sr = s.rect;
          if (cx < sr.left || cx > sr.right || cy < sr.top || cy > sr.bottom) return false;
          return isPaintedAbove(s.el, media.el, lca) && isPaintedAbove(el, s.el, lca);
        });
        if (protectedByOverlay) continue;

        if (!hitsByMedia.has(media.el)) {
          hitsByMedia.set(media.el, { media, examples: [], count: 0 });
        }
        const entry = hitsByMedia.get(media.el);
        entry.count++;
        const sel = shortSelector(el);
        if (entry.examples.length < 3 && !entry.examples.includes(sel)) {
          entry.examples.push(sel);
        }
        break;
      }
    });

    let emitted = 0;
    for (const { media, examples, count } of hitsByMedia.values()) {
      if (emitted >= 13) break;
      emitted++;
      const mediaSel = shortSelector(media.el);
      const scrimNote = media.hasWeakGrad
        ? "weak or partial gradient scrim"
        : "no protective scrim";
      issues.push({
        id: "cat2-text-over-image",
        skillCat: 2,
        category: "mediaContrast",
        severity: "warning",
        selector: mediaSel,
        summary: `Text rendered over image/media with ${scrimNote} (DOM contrast unreliable — verify in screenshot)`,
        computed: `${count} text element${count > 1 ? "s" : ""} over ${media.kind} (e.g., ${examples.join(", ")})`,
        expected: "Add a uniform dark scrim (>= 45% opacity) or backdrop blur behind text, and verify >= 4.5:1 contrast visually",
      });
    }

    return { score: scoreIssues(issues), issues };
  }

  function runDesignChecks() {
    const typography = checkTypography();
    const spacing = checkSpacing();
    const cornerRadius = checkCornerRadius();
    const ethics = checkEthicsAndHierarchy();
    const mediaContrast = checkTextOverImage();

    const issues = [
      ...typography.issues,
      ...spacing.issues,
      ...cornerRadius.issues,
      ...ethics.issues,
      ...mediaContrast.issues,
    ];

    const counts = { blocker: 0, critical: 0, warning: 0, tip: 0 };
    issues.forEach((i) => counts[i.severity]++);

    return {
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      isIframe: window !== window.top,
      overall: scoreIssues(issues),
      rlGatePassed: counts.blocker === 0 && counts.critical === 0,
      scores: {
        typography: typography.score,
        spacing: spacing.score,
        cornerRadius: cornerRadius.score,
        ethics: ethics.score,
        mediaContrast: mediaContrast.score,
      },
      counts,
      issues,
    };
  }

  window.runDesignChecks = runDesignChecks;
})();
