const GEM_KATEX_TEXT_CMDS = new Set([
  '\\text', '\\textbf', '\\textit', '\\textrm', '\\textsf', '\\texttt', '\\mbox', '\\hbox',
]);
const GEM_KATEX_ACCENT_WRAPPER_CMDS = new Set([
  '\\hat', '\\bar', '\\tilde', '\\vec', '\\dot', '\\ddot', '\\overline', '\\underline',
  '\\widehat', '\\widetilde', '\\mathbf', '\\mathrm', '\\mathit', '\\mathcal', '\\boldsymbol', '\\bm',
]);

function gemReadBraceOrAtom(s, idx) {
  if (idx >= s.length) return -1;
  if (s[idx] === '{') {
    let braceDepth = 0;
    for (let i = idx; i < s.length; i++) {
      if (s[i] === '\\') {
        i++;
        continue;
      }
      if (s[i] === '{') braceDepth++;
      else if (s[i] === '}' && --braceDepth === 0) return i + 1;
    }
    return -1;
  }
  if (s[idx] === '\\') {
    let j = idx + 1;
    while (j < s.length && /[a-zA-Z]/.test(s[j])) j++;
    return j > idx + 1 ? j : Math.min(s.length, idx + 2);
  }
  return idx + 1;
}

function gemRepairFailedKatexTex(tex, depth = 0) {
  if (depth > 24 || typeof tex !== 'string') return tex;
  let out = '';
  let i = 0;
  const n = tex.length;

  function consumeScriptsOnly(baseText, pos) {
    let cur = baseText;
    let hasSub = false;
    let hasSup = false;
    while (pos < n) {
      let j = pos;
      while (j < n && tex[j] === ' ') j++;
      if (j >= n) break;
      const c = tex[j];
      if (c === "'") {
        let pEnd = j;
        while (pEnd < n && tex[pEnd] === "'") pEnd++;
        if (hasSup) cur = '{' + cur + '}';
        cur += tex.slice(j, pEnd);
        hasSup = true;
        pos = pEnd;
        continue;
      }
      if (c === '_' || c === '^') {
        let k = j + 1;
        while (k < n && tex[k] === ' ') k++;
        const argEnd = gemReadBraceOrAtom(tex, k);
        if (argEnd === -1) break;
        const argRaw = tex.slice(k, argEnd);
        const arg =
          argRaw.startsWith('{') && argRaw.endsWith('}')
            ? '{' + gemRepairFailedKatexTex(argRaw.slice(1, -1), depth + 1) + '}'
            : argRaw;
        if (c === '_') {
          if (hasSub) {
            cur = '{' + cur + '}';
            hasSup = false;
          }
          cur += '_' + arg;
          hasSub = true;
        } else {
          if (hasSup) {
            cur = '{' + cur + '}';
            hasSub = false;
          }
          cur += '^' + arg;
          hasSup = true;
        }
        pos = argEnd;
        continue;
      }
      break;
    }
    return { text: cur, next: pos };
  }

  while (i < n) {
    const ch = tex[i];
    if (ch === '\\') {
      const end = gemReadBraceOrAtom(tex, i);
      const cmd = tex.slice(i, end);
      if (GEM_KATEX_TEXT_CMDS.has(cmd)) {
        out += cmd;
        i = end;
        while (i < n && tex[i] === ' ') out += tex[i++];
        if (tex[i] === '{') {
          const gEnd = gemReadBraceOrAtom(tex, i);
          if (gEnd !== -1) {
            out += tex.slice(i, gEnd);
            i = gEnd;
          }
        }
        continue;
      }
      if (GEM_KATEX_ACCENT_WRAPPER_CMDS.has(cmd)) {
        let k = end;
        while (k < n && tex[k] === ' ') k++;
        const argEnd = gemReadBraceOrAtom(tex, k);
        if (argEnd !== -1) {
          const argRaw = tex.slice(k, argEnd);
          const arg =
            argRaw.startsWith('{') && argRaw.endsWith('}')
              ? '{' + gemRepairFailedKatexTex(argRaw.slice(1, -1), depth + 1) + '}'
              : argRaw;
          const spacer = argRaw.startsWith('{') ? '' : ' ';
          const res = consumeScriptsOnly(cmd + spacer + arg, argEnd);
          out += res.text;
          i = res.next;
          continue;
        }
      }
      if (/^\\[a-zA-Z]+$/.test(cmd)) {
        const res = consumeScriptsOnly(cmd, end);
        out += res.text;
        i = res.next;
        continue;
      }
      out += cmd;
      i = end;
      continue;
    }
    if (/[A-Za-z0-9)\]]/.test(ch)) {
      const res = consumeScriptsOnly(ch, i + 1);
      out += res.text;
      i = res.next;
      continue;
    }
    if (ch === '{') {
      const gEnd = gemReadBraceOrAtom(tex, i);
      if (gEnd !== -1) {
        const inner = gemRepairFailedKatexTex(tex.slice(i + 1, gEnd - 1), depth + 1);
        const res = consumeScriptsOnly('{' + inner + '}', gEnd);
        out += res.text;
        i = res.next;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function installGeminiStreamOptimizer(pageWin) {
  if (!pageWin || typeof pageWin !== 'object') return null;
  if (typeof pageWin.__gemStreamBoostCleanup === 'function') {
    try {
      pageWin.__gemStreamBoostCleanup();
    } catch {
      // Ignore stale cleanup error.
    }
  }

  const pageDoc = pageWin.document || document;
  const pageLoc = pageWin.location || location;
  const perf = pageWin.performance || performance;
  const isMobile =
    /iPhone|iPad|iPod|Android|Mobile/i.test((pageWin.navigator && pageWin.navigator.userAgent) || '') ||
    (typeof pageWin.matchMedia === 'function' && pageWin.matchMedia('(hover: none) and (pointer: coarse)').matches);
  const KATEX_CACHE_LIMIT = isMobile ? 250 : 600;
  const VOID_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img',
    'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
  ]);
  const STANDARD_KATEX_MACROS = new Set(['\\label', '\u00b7']);
  const GEMINI_KATEX_MACROS = {
    '\\label': { tokens: [{ text: '\\relax' }], numArgs: 1 },
    '\u00b7': '\\TextOrMath{\u22c5}{\\cdotp}',
  };
  const teardowns = [];
  const cacheResetters = [];
  let stopped = false;
  let retryTimer = null;
  let idleSweepTimer = null;
  let lastHref = pageLoc.href;

  function lruGet(map, key) {
    if (!map.has(key)) return undefined;
    const val = map.get(key);
    map.delete(key);
    map.set(key, val);
    return val;
  }

  function lruSet(map, key, val, maxSize) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > maxSize) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
  }

  function checkRouteChange() {
    if (pageLoc.href === lastHref) return;
    lastHref = pageLoc.href;
    for (let i = 0; i < cacheResetters.length; i++) {
      cacheResetters[i](true);
    }
  }

  function scheduleIdleSweep() {
    if (idleSweepTimer !== null) pageWin.clearTimeout(idleSweepTimer);
    idleSweepTimer = pageWin.setTimeout(() => {
      idleSweepTimer = null;
      if (stopped) return;
      for (let i = 0; i < cacheResetters.length; i++) {
        cacheResetters[i](false);
      }
      try {
        if (perf.getEntriesByType('mark').length > 100) perf.clearMarks();
        if (perf.getEntriesByType('measure').length > 100) perf.clearMeasures();
      } catch {
        // Ignore Performance timeline API errors.
      }
    }, 10000);
  }

  function installKatexCache() {
    const katexObj = pageWin.katex;
    if (!katexObj || typeof katexObj.render !== 'function') return false;
    if (katexObj.render.__gemPatched) return true;

    const origRender = katexObj.render;
    const katexCache = new Map();
    cacheResetters.push((full) => {
      if (full) katexCache.clear();
    });

    function markTaggedInElement(root) {
      if (!root || typeof root.getElementsByClassName !== 'function') return;
      for (const cls of ['katex-tag', 'tag']) {
        const tags = root.getElementsByClassName(cls);
        for (let i = 0; i < tags.length; i++) {
          const htmlEl = tags[i].parentElement;
          if (!htmlEl || !htmlEl.classList.contains('katex-html')) continue;
          const kd = htmlEl.parentElement && htmlEl.parentElement.parentElement;
          if (!kd || !kd.classList.contains('katex-display')) continue;
          if (!kd.classList.contains('__gem-katex-tag')) {
            kd.classList.add('__gem-katex-tag');
            for (let c = htmlEl.firstElementChild; c; c = c.nextElementSibling) {
              if (
                c.classList.contains('mspace') &&
                (c.classList.contains('katex-newline') || c.classList.contains('newline'))
              ) {
                kd.classList.add('__gem-katex-newline');
                break;
              }
            }
          }
        }
      }
    }

    function renderWithTolerance(ctx, tex, el, opts) {
      const ret = origRender.call(ctx, tex, el, opts);
      if (typeof tex !== 'string' || !el || el.nodeType !== 1) return ret;
      if (!el.querySelector || !el.querySelector('.katex-error')) {
        markTaggedInElement(el);
        return ret;
      }
      const repaired = gemRepairFailedKatexTex(tex);
      if (!repaired || repaired === tex) return ret;
      const probe = pageDoc.createElement(el.tagName || 'span');
      try {
        origRender.call(ctx, repaired, probe, opts);
      } catch {
        return ret;
      }
      if (probe.childNodes.length > 0 && (!probe.querySelector || !probe.querySelector('.katex-error'))) {
        el.textContent = '';
        while (probe.firstChild) el.appendChild(probe.firstChild);
        markTaggedInElement(el);
      }
      return ret;
    }

    function isStandardMacros(macros) {
      if (!macros || typeof macros !== 'object') return true;
      for (const key in macros) {
        if (Object.prototype.hasOwnProperty.call(macros, key) && !STANDARD_KATEX_MACROS.has(key)) {
          return false;
        }
      }
      return true;
    }

    function cachedRender(tex, el, opts) {
      if (
        typeof tex !== 'string' ||
        !el ||
        el.nodeType !== 1 ||
        tex.length > 2048 ||
        (opts && !isStandardMacros(opts.macros))
      ) {
        return renderWithTolerance(this, tex, el, opts);
      }

      const key =
        `${opts && opts.displayMode ? 1 : 0}|` +
        `${opts && opts.leqno ? 1 : 0}|` +
        `${opts && opts.fleqn ? 1 : 0}|` +
        `${(opts && opts.output) || 'htmlAndMathml'}|` +
        `${(opts && opts.errorColor) || ''}|` +
        `${opts && opts.throwOnError ? 1 : 0}\0${tex}`;

      const cached = lruGet(katexCache, key);
      if (cached) {
        el.textContent = '';
        el.appendChild(cached.cloneNode(true));
        return;
      }

      renderWithTolerance(this, tex, el, opts);
      if (el.childNodes.length > 0 && (!el.querySelector || !el.querySelector('.katex-error'))) {
        const frag = pageDoc.createDocumentFragment();
        for (let n = el.firstChild; n; n = n.nextSibling) {
          frag.appendChild(n.cloneNode(true));
        }
        lruSet(katexCache, key, frag, KATEX_CACHE_LIMIT);
      }
    }

    function healExistingErrorNodes() {
      const errs = pageDoc.querySelectorAll('.math-inline[data-math] .katex-error, .math-block[data-math] .katex-error');
      const seen = new Set();
      for (let i = 0; i < errs.length; i++) {
        const host = errs[i].closest('.math-inline[data-math], .math-block[data-math]');
        if (!host || seen.has(host)) continue;
        seen.add(host);
        const tex = host.getAttribute('data-math');
        if (tex === null) continue;
        try {
          cachedRender(tex, host, {
            displayMode: host.classList.contains('math-block'),
            output: 'htmlAndMathml',
            throwOnError: false,
            errorColor: 'currentColor',
            macros: GEMINI_KATEX_MACROS,
          });
        } catch {
          // Keep existing output if repair cannot be applied.
        }
      }
    }

    cachedRender.__gemPatched = true;
    try {
      katexObj.render = cachedRender;
      teardowns.push(() => {
        if (katexObj.render === cachedRender) katexObj.render = origRender;
        katexCache.clear();
      });
      markTaggedInElement(pageDoc);
      healExistingErrorNodes();
      return true;
    } catch {
      return false;
    }
  }

  // Rehydrate dehydrated off-screen math elements on demand via page KaTeX in MAIN world.
  function onRehydrateMath(ev) {
    const root = ev && ev.target instanceof Element ? ev.target : pageDoc;
    const katexObj = pageWin.katex;
    if (!katexObj || typeof katexObj.render !== 'function') return;
    const skipFolded = root instanceof Element && root.getAttribute('data-gem-skip-folded') === '1';
    const nodes = [];
    if (root instanceof Element && root.getAttribute('data-gem-dehydrated') === '1') {
      nodes.push(root);
    }
    const desc = root.querySelectorAll('[data-gem-dehydrated="1"]');
    for (let i = 0; i < desc.length; i++) nodes.push(desc[i]);
    for (let i = 0; i < nodes.length; i++) {
      const m = nodes[i];
      if (skipFolded && m.closest('.__gem-block-folded, .__gem-li-folded')) continue;
      const tex = m.getAttribute('data-math');
      if (tex !== null) {
        try {
          katexObj.render(tex, m, {
            displayMode: m.classList.contains('math-block'),
            output: 'htmlAndMathml',
            throwOnError: false,
            errorColor: 'currentColor',
            macros: GEMINI_KATEX_MACROS,
          });
        } catch {
          // Leave text fallback if KaTeX render throws unexpectedly.
        }
      }
      delete m.dataset.gemDehydrated;
    }
  }
  pageDoc.addEventListener('__gem-rehydrate-math', onRehydrateMath, true);
  teardowns.push(() => pageDoc.removeEventListener('__gem-rehydrate-math', onRehydrateMath, true));

  function installReplaceWithFastPath() {
    const ElProto = pageWin.Element && pageWin.Element.prototype;
    if (!ElProto || typeof ElProto.replaceWith !== 'function') return;
    if (ElProto.replaceWith.__gemPatched) return;

    const origReplaceWith = ElProto.replaceWith;
    function fastReplaceWith(first) {
      if (
        arguments.length === 1 &&
        this &&
        this.isConnected &&
        first &&
        first.nodeType === 1 &&
        this.tagName === first.tagName &&
        this.classList &&
        (this.classList.contains('math-inline') || this.classList.contains('math-block')) &&
        !this.classList.contains('pending') &&
        !this.classList.contains('animating') &&
        !first.classList.contains('pending') &&
        !first.classList.contains('animating')
      ) {
        const dmA = this.getAttribute('data-math');
        if (
          dmA !== null &&
          dmA === first.getAttribute('data-math') &&
          this.getAttribute('data-index-in-node') === first.getAttribute('data-index-in-node') &&
          this.children.length === first.children.length &&
          (this.firstElementChild ? this.firstElementChild.className : '') ===
            (first.firstElementChild ? first.firstElementChild.className : '') &&
          !this.querySelector('response-element') &&
          !first.querySelector('response-element')
        ) {
          return;
        }
      }
      return origReplaceWith.apply(this, arguments);
    }

    fastReplaceWith.__gemPatched = true;
    ElProto.replaceWith = fastReplaceWith;
    teardowns.push(() => {
      if (ElProto.replaceWith === fastReplaceWith) ElProto.replaceWith = origReplaceWith;
    });
  }

  function splitTopLevelHtml(str) {
    const ends = [];
    const len = str.length;
    let i = 0;
    let depth = 0;
    let blockStart = -1;
    let lastCommitted = 0;

    while (i < len) {
      const lt = str.indexOf('<', i);
      if (lt === -1) break;
      if (str.startsWith('<!--', lt)) {
        const cEnd = str.indexOf('-->', lt + 4);
        if (cEnd === -1) return null;
        i = cEnd + 3;
        continue;
      }
      if (depth === 0 && lt > lastCommitted) {
        ends.push(lt);
        lastCommitted = lt;
      }
      const isClose = str.charCodeAt(lt + 1) === 47;
      let j = lt + (isClose ? 2 : 1);
      while (j < len) {
        const c = str.charCodeAt(j);
        if (c === 32 || c === 9 || c === 10 || c === 13 || c === 62 || c === 47) break;
        j++;
      }
      const tag = str.slice(lt + (isClose ? 2 : 1), j).toLowerCase();
      let k = j;
      let quote = 0;
      while (k < len) {
        const c = str.charCodeAt(k);
        if (quote) {
          if (c === quote) quote = 0;
        } else if (c === 34 || c === 39) {
          quote = c;
        } else if (c === 62) {
          break;
        }
        k++;
      }
      if (k >= len) return null;
      const selfClose = str.charCodeAt(k - 1) === 47 || VOID_TAGS.has(tag);
      if (!isClose && !selfClose && (tag === 'script' || tag === 'style')) {
        // RAWTEXT elements (<script>/<style>) may contain bare '<'; jump straight to closing tag.
        const closeRe = tag === 'script' ? /<\/script\s*>/gi : /<\/style\s*>/gi;
        closeRe.lastIndex = k + 1;
        const m = closeRe.exec(str);
        if (!m) return null;
        i = closeRe.lastIndex;
        if (depth === 0) {
          ends.push(i);
          lastCommitted = i;
          blockStart = -1;
        }
        continue;
      }
      if (isClose) {
        if (depth === 0) return null;
        depth--;
        if (depth === 0 && blockStart !== -1) {
          ends.push(k + 1);
          lastCommitted = k + 1;
          blockStart = -1;
        }
      } else if (tag) {
        if (depth === 0) {
          if (blockStart === -1) blockStart = lt;
          if (selfClose) {
            ends.push(k + 1);
            lastCommitted = k + 1;
            blockStart = -1;
          } else {
            depth = 1;
          }
        } else if (!selfClose) {
          depth++;
        }
      }
      i = k + 1;
    }
    if (depth !== 0) return null;
    if (lastCommitted < len) ends.push(len);
    if (ends.length === 0) return null;
    return ends;
  }

  function getTrustedPolicy() {
    if (pageWin.__gemOptTtPolicy !== undefined) return pageWin.__gemOptTtPolicy;
    let policy = null;
    try {
      if (pageWin.trustedTypes && typeof pageWin.trustedTypes.createPolicy === 'function') {
        policy = pageWin.trustedTypes.createPolicy('__gemOptSafeHtml', { createHTML: (s) => s });
      }
    } catch {
      policy = null;
    }
    pageWin.__gemOptTtPolicy = policy;
    return policy;
  }

  function createIncrementalHtmlTransform({ invokeRaw, canSkipBlock }) {
    const MAX_BLOCK_ENTRIES = isMobile ? 180 : 400;
    const MAX_BLOCK_CHARS = isMobile ? 600000 : 1500000;
    const exactCache = new Map();
    const blockCache = new Map();
    const prefixSlots = [];
    let blockChars = 0;
    let safeProto = null;
    let safeProp = null;
    let safeInitDone = false;

    cacheResetters.push((full) => {
      prefixSlots.length = 0;
      exactCache.clear();
      if (full) {
        blockCache.clear();
        blockChars = 0;
      }
    });

    function getBlockCached(key) {
      if (!blockCache.has(key)) return undefined;
      const val = blockCache.get(key);
      blockCache.delete(key);
      blockCache.set(key, val);
      return val;
    }

    function setBlockCached(key, val) {
      if (key.length > 262144 || val.length > 262144) return;
      const cost = key.length + val.length;
      if (blockCache.has(key)) {
        const prev = blockCache.get(key);
        blockChars -= key.length + prev.length;
        blockCache.delete(key);
      }
      blockCache.set(key, val);
      blockChars += cost;
      while (blockCache.size > MAX_BLOCK_ENTRIES || blockChars > MAX_BLOCK_CHARS) {
        const oldestKey = blockCache.keys().next().value;
        const oldestVal = blockCache.get(oldestKey);
        blockCache.delete(oldestKey);
        blockChars -= oldestKey.length + oldestVal.length;
      }
    }

    function inspectSafeResult(res) {
      if (safeInitDone && safeProto && safeProp) return;
      if (res && typeof res === 'object') {
        const keys = Object.keys(res);
        if (keys.length === 1) {
          safeProto = Object.getPrototypeOf(res);
          safeProp = keys[0];
          safeInitDone = true;
        }
      }
    }

    function wrapSafeHtml(htmlStr) {
      const policy = getTrustedPolicy();
      const inner = policy ? policy.createHTML(htmlStr) : htmlStr;
      if (!safeProto || !safeProp) return null;
      const obj = Object.create(safeProto);
      obj[safeProp] = inner;
      return obj;
    }

    function processBlock(ctxArgs, blockStr, passSafeObj) {
      if (canSkipBlock && canSkipBlock(blockStr)) return blockStr;
      const hit = getBlockCached(blockStr);
      if (hit !== undefined) return hit;
      const arg = passSafeObj ? wrapSafeHtml(blockStr) || blockStr : blockStr;
      const outObj = invokeRaw(ctxArgs, arg);
      inspectSafeResult(outObj);
      const outStr = String(outObj);
      setBlockCached(blockStr, outStr);
      return outStr;
    }

    function recordSlot(rawStr, ends, outBlocks) {
      prefixSlots.unshift({ rawStr, ends, outBlocks });
      if (prefixSlots.length > 2) prefixSlots.pop();
    }

    function findMatchingPrefixSlot(rawStr) {
      for (let s = 0; s < prefixSlots.length; s++) {
        const slot = prefixSlots[s];
        const ends = slot.ends;
        for (let k = ends.length - 1; k >= 0; k--) {
          const p = ends[k];
          if (p >= 512 && rawStr.length >= p && rawStr.slice(0, p) === slot.rawStr.slice(0, p)) {
            return { slot, k, p };
          }
        }
      }
      return null;
    }

    return function transform(ctxArgs, htmlInput) {
      checkRouteChange();
      const inputIsSafeObj = Boolean(htmlInput && typeof htmlInput === 'object');
      if (inputIsSafeObj) inspectSafeResult(htmlInput);
      const rawStr = typeof htmlInput === 'string' ? htmlInput : htmlInput ? String(htmlInput) : '';
      if (rawStr.length < 4096) {
        const direct = invokeRaw(ctxArgs, htmlInput);
        inspectSafeResult(direct);
        return direct;
      }

      scheduleIdleSweep();
      const exactHit = lruGet(exactCache, rawStr);
      if (exactHit !== undefined) {
        const wrapped = wrapSafeHtml(exactHit);
        if (wrapped) return wrapped;
      }

      if (!safeInitDone) {
        const direct = invokeRaw(ctxArgs, htmlInput);
        inspectSafeResult(direct);
        lruSet(exactCache, rawStr, String(direct), 4);
        return direct;
      }

      const prefixMatch = findMatchingPrefixSlot(rawStr);
      if (prefixMatch) {
        const { slot, k, p } = prefixMatch;
        const tail = rawStr.slice(p);
        const ends = slot.ends.slice(0, k + 1);
        const outBlocks = slot.outBlocks.slice(0, k + 1);
        if (tail.length > 0) {
          const tailEnds = splitTopLevelHtml(tail);
          if (!tailEnds) return invokeRaw(ctxArgs, htmlInput);
          let start = 0;
          for (let t = 0; t < tailEnds.length; t++) {
            const end = tailEnds[t];
            const blockStr = tail.slice(start, end);
            ends.push(p + end);
            outBlocks.push(processBlock(ctxArgs, blockStr, inputIsSafeObj));
            start = end;
          }
        }
        const joined = outBlocks.join('');
        recordSlot(rawStr, ends, outBlocks);
        lruSet(exactCache, rawStr, joined, 4);
        return wrapSafeHtml(joined) || invokeRaw(ctxArgs, htmlInput);
      }

      const ends = splitTopLevelHtml(rawStr);
      if (!ends || ends.length < 2) {
        const direct = invokeRaw(ctxArgs, htmlInput);
        lruSet(exactCache, rawStr, String(direct), 4);
        return direct;
      }

      const outBlocks = new Array(ends.length);
      let start = 0;
      for (let i = 0; i < ends.length; i++) {
        const end = ends[i];
        outBlocks[i] = processBlock(ctxArgs, rawStr.slice(start, end), inputIsSafeObj);
        start = end;
      }
      const joined = outBlocks.join('');
      recordSlot(rawStr, ends, outBlocks);
      lruSet(exactCache, rawStr, joined, 4);
      return wrapSafeHtml(joined) || invokeRaw(ctxArgs, htmlInput);
    };
  }

  let sanPatched = false;
  let zzfPatched = false;
  let z5bPatched = false;
  let closureScanDone = false;

  function hasSetWith(obj, a, b) {
    if (!obj || typeof obj !== 'object') return false;
    for (const k of Object.keys(obj)) {
      const sub = obj[k];
      if (!sub || typeof sub !== 'object') continue;
      for (const sk of Object.keys(sub)) {
        const val = sub[sk];
        if (val instanceof Set && val.has(a) && val.has(b)) return true;
      }
    }
    return false;
  }

  function installClosureHooks() {
    const ns = pageWin.default_BardChatUi;
    if (!ns || typeof ns !== 'object') return false;

    const keys = Object.keys(ns);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const val = ns[key];
      if (!sanPatched && val && typeof val === 'object' && typeof val.sanitize === 'function') {
        if (hasSetWith(val, 'data-math', 'data-citation-layout') && !val.sanitize.__gemPatched) {
          const origSanitize = val.sanitize;
          const incSanitize = createIncrementalHtmlTransform({
            invokeRaw: (_ctx, str) => origSanitize.call(val, str),
            canSkipBlock: null,
          });
          const wrappedSanitize = function (input) {
            return incSanitize(null, input);
          };
          wrappedSanitize.__gemPatched = true;
          val.sanitize = wrappedSanitize;
          sanPatched = true;
          teardowns.push(() => {
            if (val.sanitize === wrappedSanitize) val.sanitize = origSanitize;
          });
        }
        continue;
      }

      if (typeof val === 'function' && key.length <= 5 && (!zzfPatched || !z5bPatched)) {
        let src = '';
        try {
          src = Function.prototype.toString.call(val);
        } catch {
          continue;
        }
        if (!zzfPatched && src.includes('.math-inline[data-math]') && src.includes('.katex-mathml > math')) {
          if (!val.__gemPatched) {
            const origZZf = val;
            const incZZf = createIncrementalHtmlTransform({
              invokeRaw: (xtObj, str) => origZZf(xtObj, str),
              canSkipBlock: (block) => !block.includes('data-math'),
            });
            const wrappedZZf = function (xtObj, safeHtml) {
              return incZZf(xtObj, safeHtml);
            };
            wrappedZZf.__gemPatched = true;
            ns[key] = wrappedZZf;
            zzfPatched = true;
            teardowns.push(() => {
              if (ns[key] === wrappedZZf) ns[key] = origZZf;
            });
          }
        } else if (
          !z5bPatched &&
          src.length < 300 &&
          src.includes('requestAnimationFrame') &&
          src.includes('setTimeout') &&
          src.includes('clearTimeout')
        ) {
          if (!val.__gemPatched) {
            const origZ5b = val;
            let lastCostMs = 0;
            let heavyUntil = 0;
            let lastInputTs = 0;
            const markInput = () => {
              lastInputTs = perf.now();
            };
            pageWin.addEventListener('pointerdown', markInput, { passive: true, capture: true });
            pageWin.addEventListener('keydown', markInput, { passive: true, capture: true });
            pageWin.addEventListener('wheel', markInput, { passive: true, capture: true });

            const wrappedZ5b = function (cb) {
              const now = perf.now();
              const inHeavyStream = now < heavyUntil;
              const wrappedCb = () => {
                const t0 = perf.now();
                try {
                  cb();
                } finally {
                  lastCostMs = perf.now() - t0;
                  if (lastCostMs >= 24) heavyUntil = perf.now() + 2000;
                }
              };
              if (!inHeavyStream || lastCostMs < 24) {
                return origZ5b(wrappedCb);
              }
              const inputBoost = now - lastInputTs <= 220 ? 120 : 0;
              const delay = Math.min(280, Math.max(60, Math.round(lastCostMs * 1.5), inputBoost));
              let fired = false;
              const tid = pageWin.setTimeout(() => {
                if (fired) return;
                fired = true;
                wrappedCb();
              }, delay);
              return () => {
                if (fired) return;
                fired = true;
                pageWin.clearTimeout(tid);
              };
            };
            wrappedZ5b.__gemPatched = true;
            ns[key] = wrappedZ5b;
            z5bPatched = true;
            teardowns.push(() => {
              if (ns[key] === wrappedZ5b) ns[key] = origZ5b;
              pageWin.removeEventListener('pointerdown', markInput, { capture: true });
              pageWin.removeEventListener('keydown', markInput, { capture: true });
              pageWin.removeEventListener('wheel', markInput, { capture: true });
            });
          }
        }
      }
    }
    if (keys.length > 2000) {
      closureScanDone = true;
    }
    return (sanPatched && zzfPatched && z5bPatched) || closureScanDone;
  }

  function installLargePasteBoost() {
    const getLengthFast = (ql, q) => {
      if (q && typeof q.getLength === 'function') return q.getLength();
      return ql.children.length >= 40 ? 3000 : ql.textContent.length;
    };

    const syncSpellcheck = (ql, q) => {
      const len = getLengthFast(ql, q);
      if (len >= 2500 && ql.spellcheck) {
        ql.spellcheck = false;
      } else if (len < 1500 && !ql.spellcheck) {
        ql.spellcheck = true;
      }
    };

    const onPaste = (ev) => {
      if (!ev || ev.defaultPrevented) return;
      const target = ev.target instanceof Element ? ev.target : ev.target && ev.target.parentElement;
      const ql = target && target.closest && target.closest('div.ql-editor');
      if (!ql) return;
      const cd = ev.clipboardData;
      if (!cd) return;
      if (cd.files && cd.files.length > 0) return;
      if (cd.items) {
        for (let i = 0; i < cd.items.length; i++) {
          const item = cd.items[i];
          if (item.kind === 'file' || (item.type && item.type.indexOf('image/') === 0)) return;
        }
      }
      const rawText = cd.getData('text/plain');
      if (!rawText) return;
      let lines = 0;
      for (let i = rawText.indexOf('\n'); i !== -1; i = rawText.indexOf('\n', i + 1)) {
        lines++;
        if (lines >= 60) break;
      }
      const hasHtml = Boolean(cd.types && Array.prototype.includes.call(cd.types, 'text/html'));
      const isLargePlain = !hasHtml && (rawText.length >= 1500 || lines >= 20);
      const isHugeAny = rawText.length >= 4000 || lines >= 60;
      if (!isLargePlain && !isHugeAny) return;

      const rich = ql.closest('rich-textarea');
      const q = rich && rich.__quill;
      if (!q || typeof q.insertText !== 'function') return;
      if (typeof q.isEnabled === 'function' && !q.isEnabled()) return;

      ev.preventDefault();
      ev.stopImmediatePropagation();

      const text = rawText.replace(/\r\n?/g, '\n');
      if (text.length >= 2500 || lines >= 40) {
        ql.spellcheck = false;
      }
      const docLen = typeof q.getLength === 'function' ? q.getLength() : 1;
      const sel = (typeof q.getSelection === 'function' && q.getSelection(true)) || {
        index: Math.max(0, docLen - 1),
        length: 0,
      };
      if (sel.length > 0 && typeof q.deleteText === 'function') {
        q.deleteText(sel.index, sel.length, 'user');
      }
      q.insertText(sel.index, text, 'user');
      const newIdx = sel.index + text.length;
      if (typeof q.setSelection === 'function') {
        q.setSelection(newIdx, 0, 'silent');
      }
      ql.dispatchEvent(new Event('input', { bubbles: true }));
      if (typeof q.getLength !== 'function' || newIdx >= q.getLength() - 2) {
        ql.scrollTop = ql.scrollHeight;
      }
    };

    const onInput = (ev) => {
      const target = ev.target instanceof Element ? ev.target : ev.target && ev.target.parentElement;
      const ql = target && target.closest && target.closest('div.ql-editor');
      if (!ql) return;
      const rich = ql.closest('rich-textarea');
      syncSpellcheck(ql, rich && rich.__quill);
    };

    pageDoc.addEventListener('paste', onPaste, true);
    pageDoc.addEventListener('input', onInput, true);
    pageDoc.addEventListener('focusin', onInput, true);
    teardowns.push(() => {
      pageDoc.removeEventListener('paste', onPaste, true);
      pageDoc.removeEventListener('input', onInput, true);
      pageDoc.removeEventListener('focusin', onInput, true);
    });
  }

  let copyPatched = false;
  let detachCopyTrigger = null;
  function tryPatchCopyHtmlInliner() {
    if (copyPatched) return true;
    const ns = pageWin.default_BardChatUi;
    if (!ns || typeof ns !== 'object') return false;
    const keys = Object.keys(ns);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const val = ns[key];
      if (typeof val !== 'function' || !val.constructor || val.constructor.name !== 'AsyncFunction') continue;
      let src = '';
      try {
        src = Function.prototype.toString.call(val);
      } catch {
        continue;
      }
      if (!src.includes('bard_copy_action_id') || !src.includes('bard-copy-action-visited-styles')) continue;
      if (val.__gemPatched) {
        copyPatched = true;
        if (detachCopyTrigger) detachCopyTrigger();
        return true;
      }
      const m = src.match(/var\s+\w+\s*=\s*(\w+)\.(\w+)\s*;\s*if\(\w+\.parentElement\)/);
      const skipOptKey = m && m[2];
      if (!skipOptKey) return false;
      const origCopyHtml = val;
      const wrappedCopyHtml = async function (a, b, c) {
        const nextOpts =
          c && typeof c === 'object'
            ? Object.assign({}, c, { [skipOptKey]: true })
            : { [skipOptKey]: true };
        const res = await origCopyHtml.call(this, a, b, nextOpts);
        if (res && typeof res.querySelectorAll === 'function') {
          const folded = res.querySelectorAll('.__gem-block-folded, .__gem-li-folded');
          for (let j = 0; j < folded.length; j++) {
            folded[j].classList.remove('__gem-block-folded', '__gem-li-folded');
            folded[j].style.removeProperty('min-height');
          }
        }
        return res;
      };
      wrappedCopyHtml.__gemPatched = true;
      ns[key] = wrappedCopyHtml;
      copyPatched = true;
      if (detachCopyTrigger) detachCopyTrigger();
      teardowns.push(() => {
        if (ns[key] === wrappedCopyHtml) ns[key] = origCopyHtml;
      });
      return true;
    }
    return false;
  }

  function installCopyFastPath() {
    if (tryPatchCopyHtmlInliner()) return;
    const COPY_BTN_SEL =
      'copy-button, button[data-test-id="copy-button"], button[aria-label*="Copy"], button[aria-label*="複製"], button[aria-label*="复制"], button[aria-label*="コピー"]';
    const detach = () => {
      pageDoc.removeEventListener('pointerdown', onTrigger, true);
      pageDoc.removeEventListener('click', onTrigger, true);
      pageDoc.removeEventListener('keydown', onKeyTrigger, true);
      if (detachCopyTrigger === detach) detachCopyTrigger = null;
    };
    const onTrigger = (ev) => {
      if (copyPatched) {
        detach();
        return;
      }
      const t = ev && ev.target instanceof Element ? ev.target : ev && ev.target && ev.target.parentElement;
      if (!t || !t.closest || !t.closest(COPY_BTN_SEL)) return;
      tryPatchCopyHtmlInliner();
    };
    const onKeyTrigger = (ev) => {
      if (!ev || (ev.key !== 'Enter' && ev.key !== ' ')) return;
      onTrigger(ev);
    };
    detachCopyTrigger = detach;
    pageDoc.addEventListener('pointerdown', onTrigger, true);
    pageDoc.addEventListener('click', onTrigger, true);
    pageDoc.addEventListener('keydown', onKeyTrigger, true);
    teardowns.push(detach);
  }

  installReplaceWithFastPath();
  installLargePasteBoost();
  installCopyFastPath();
  let katexDone = installKatexCache();
  let closureDone = installClosureHooks();

  if (!katexDone || !closureDone || !copyPatched) {
    let attempts = 0;
    retryTimer = pageWin.setInterval(() => {
      if (stopped) return;
      attempts++;
      const needsKatex = !katexDone || (pageWin.katex && pageWin.katex.render && !pageWin.katex.render.__gemPatched);
      if (needsKatex) katexDone = installKatexCache();
      if (!closureDone) closureDone = installClosureHooks();
      if (!copyPatched) tryPatchCopyHtmlInliner();
      if ((katexDone && closureDone && copyPatched) || attempts >= 120) {
        pageWin.clearInterval(retryTimer);
        retryTimer = null;
      }
    }, 400);
  }

  const cleanup = () => {
    stopped = true;
    if (retryTimer !== null) {
      pageWin.clearInterval(retryTimer);
      retryTimer = null;
    }
    if (idleSweepTimer !== null) {
      pageWin.clearTimeout(idleSweepTimer);
      idleSweepTimer = null;
    }
    while (teardowns.length) {
      const fn = teardowns.pop();
      try {
        fn();
      } catch {
        // Ignore teardown error.
      }
    }
    for (let i = 0; i < cacheResetters.length; i++) {
      cacheResetters[i](true);
    }
    if (pageWin.__gemStreamBoostCleanup === cleanup) {
      delete pageWin.__gemStreamBoostCleanup;
    }
  };
  pageWin.__gemStreamBoostCleanup = cleanup;
  return cleanup;
}

function installNotebookMathBridge(pageWin) {
  if (!pageWin || typeof pageWin !== 'object') return null;
  if (typeof pageWin.__gemNbMathBridgeCleanup === 'function') {
    try {
      pageWin.__gemNbMathBridgeCleanup();
    } catch {
      // Ignore stale cleanup error.
    }
  }

  const pageDoc = pageWin.document || document;

  function renderIntoTarget(target, tex, displayMode) {
    const katexObj = pageWin.katex;
    if (!katexObj || typeof katexObj.render !== 'function') return false;
    const opts = { displayMode, throwOnError: false, output: 'html' };
    try {
      katexObj.render(tex, target, opts);
    } catch {
      target.textContent = '';
    }
    if (!target.childNodes.length || (target.querySelector && target.querySelector('.katex-error'))) {
      const repaired = gemRepairFailedKatexTex(tex);
      if (repaired && repaired !== tex) {
        const probe = pageDoc.createElement(target.tagName || 'span');
        try {
          katexObj.render(repaired, probe, opts);
        } catch {
          return true;
        }
        if (probe.childNodes.length > 0 && (!probe.querySelector || !probe.querySelector('.katex-error'))) {
          target.textContent = '';
          while (probe.firstChild) target.appendChild(probe.firstChild);
        }
      }
    }
    return true;
  }

  function onRenderNotebookMath(ev) {
    const target = ev && ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const tex = target.getAttribute('data-math');
    if (tex === null) return;
    const displayMode = target.getAttribute('data-math-block') === 'true';
    if (renderIntoTarget(target, tex, displayMode)) {
      target.dataset.gemNbRendered = '1';
    }
  }

  pageDoc.addEventListener('__gem-nb-render-math', onRenderNotebookMath, true);
  const cleanup = () => {
    pageDoc.removeEventListener('__gem-nb-render-math', onRenderNotebookMath, true);
    if (pageWin.__gemNbMathBridgeCleanup === cleanup) {
      delete pageWin.__gemNbMathBridgeCleanup;
    }
  };
  pageWin.__gemNbMathBridgeCleanup = cleanup;
  return cleanup;
}

function installComposerMathBridge(pageWin) {
  if (!pageWin || typeof pageWin !== 'object') return null;
  if (typeof pageWin.__gemComposerMathBridgeCleanup === 'function') {
    try {
      pageWin.__gemComposerMathBridgeCleanup();
    } catch {
      // Ignore stale cleanup error.
    }
  }

  const pageDoc = pageWin.document || document;
  const MACROS = {
    '\\label': { tokens: [{ text: '\\relax' }], numArgs: 1 },
    '\u00b7': '\\TextOrMath{\u22c5}{\\cdotp}',
  };

  function onComposerRenderMath(ev) {
    const target = ev && ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const tex = target.getAttribute('data-math');
    if (tex === null) return;
    const katexObj = pageWin.katex;
    if (!katexObj || typeof katexObj.render !== 'function') return;
    const displayMode = target.getAttribute('data-math-block') === 'true';
    delete target.dataset.gemMathErr;
    delete target.dataset.gemMathHint;

    try {
      katexObj.render(tex, target, {
        displayMode,
        throwOnError: true,
        output: 'html',
        macros: MACROS,
      });
      target.dataset.gemMathOk = '1';
      return;
    } catch (err) {
      const errMsg = err && err.message ? String(err.message).replace(/^KaTeX parse error:\s*/i, '') : 'LaTeX syntax error';
      const repaired = gemRepairFailedKatexTex(tex);
      if (repaired && repaired !== tex) {
        const probe = pageDoc.createElement('span');
        try {
          katexObj.render(repaired, probe, {
            displayMode,
            throwOnError: true,
            output: 'html',
            macros: MACROS,
          });
          target.textContent = '';
          while (probe.firstChild) target.appendChild(probe.firstChild);
          target.dataset.gemMathOk = '1';
          target.dataset.gemMathHint = '已自動相容雙重上下標';
          return;
        } catch {
          // Fall through to error preview.
        }
      }
      try {
        katexObj.render(tex, target, {
          displayMode,
          throwOnError: false,
          output: 'html',
          errorColor: '#d93025',
          macros: MACROS,
        });
      } catch {
        target.textContent = tex;
      }
      target.dataset.gemMathOk = '1';
      target.dataset.gemMathErr = errMsg;
    }
  }

  pageDoc.addEventListener('__gem-composer-render-math', onComposerRenderMath, true);
  const cleanup = () => {
    pageDoc.removeEventListener('__gem-composer-render-math', onComposerRenderMath, true);
    if (pageWin.__gemComposerMathBridgeCleanup === cleanup) {
      delete pageWin.__gemComposerMathBridgeCleanup;
    }
  };
  pageWin.__gemComposerMathBridgeCleanup = cleanup;
  return cleanup;
}

function installGeminiComposerMarkdown(pageWin) {
  if (!pageWin || typeof pageWin !== 'object') return null;
  if (typeof pageWin.__gemComposerMdCleanup === 'function') {
    try {
      pageWin.__gemComposerMdCleanup();
    } catch {
      // Ignore stale cleanup error.
    }
  }

  const pageDoc = pageWin.document || document;
  const EXTRA_FORMATS = ['italic', 'code', 'strike', 'header', 'blockquote', 'code-block'];
  const INLINE_KEYS = ['bold', 'italic', 'code', 'strike'];
  const MAX_LEN = 15000;
  let isComposing = false;
  let isSyncing = false;
  let syncTimer = null;

  function findInlineDollarClose(str, openIdx) {
    const n = str.length;
    if (openIdx + 1 >= n) return -1;
    const nextCh = str[openIdx + 1];
    if (nextCh === '$' || nextCh === ' ' || nextCh === '\t' || nextCh === '\n' || nextCh === '\r') return -1;
    for (let i = openIdx + 1; i < n; i++) {
      const ch = str[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '\n' && str[i + 1] === '\n') return -1;
      if (ch === '$') {
        if (str[i + 1] === '$') return -1;
        const prevCh = str[i - 1];
        if (prevCh === ' ' || prevCh === '\t' || prevCh === '\n' || prevCh === '\r') continue;
        const afterCh = str[i + 1];
        if (afterCh && afterCh >= '0' && afterCh <= '9') continue;
        return i;
      }
    }
    return -1;
  }

  function findDisplayClose(str, openIdx, closeTok) {
    const n = str.length;
    for (let i = openIdx + 2; i <= n - 2; i++) {
      if (str[i] === '\\' && closeTok === '$$') {
        i++;
        continue;
      }
      if (str.startsWith(closeTok, i)) {
        if (closeTok === '\\]' && i > 0 && str[i - 1] === '\\') continue;
        return i;
      }
    }
    return -1;
  }

  function computeDesiredFormats(text) {
    const n = text.length;
    const inlineMask = new Uint8Array(n); // bit 1: bold, 2: italic, 4: code, 8: strike
    const skipMask = new Uint8Array(n); // 1 = math or fenced code (do not format markdown inside)
    const lineFormats = new Map(); // newlineIndex -> { header: 0|1|2|3, blockquote: boolean, codeBlock: boolean }

    // 1. Mark fenced code blocks, inline code, and math spans
    let i = 0;
    while (i < n) {
      const ch = text[i];
      if ((i === 0 || text[i - 1] === '\n') && /^[ \t]*```/.test(text.slice(i, i + 16))) {
        let fenceStart = i;
        while (text[fenceStart] === ' ' || text[fenceStart] === '\t') fenceStart++;
        let tickEnd = fenceStart + 3;
        while (text[tickEnd] === '`') tickEnd++;
        const fence = text.slice(fenceStart, tickEnd);
        const nlAfter = text.indexOf('\n', tickEnd);
        if (nlAfter !== -1) {
          let searchFrom = nlAfter;
          let closeLineEnd = -1;
          while (searchFrom < n) {
            const nextNl = text.indexOf('\n', searchFrom + 1);
            const lineSlice = text.slice(searchFrom + 1, nextNl === -1 ? n : nextNl);
            const trimmedLine = lineSlice.trim();
            if (trimmedLine.startsWith(fence) && /^`+$/.test(trimmedLine) && trimmedLine.length >= fence.length) {
              closeLineEnd = nextNl === -1 ? n : nextNl + 1;
              break;
            }
            if (nextNl === -1) break;
            searchFrom = nextNl;
          }
          const endPos = closeLineEnd !== -1 ? closeLineEnd : n;
          for (let k = i; k < endPos; k++) {
            skipMask[k] = 1;
            if (text[k] === '\n') {
              lineFormats.set(k, { header: 0, blockquote: false, codeBlock: true });
            }
          }
          i = endPos;
          continue;
        }
      }
      if (ch === '`') {
        let tickCount = 1;
        while (text[i + tickCount] === '`') tickCount++;
        const delim = '`'.repeat(tickCount);
        const closeIdx = text.indexOf(delim, i + tickCount);
        const nlIdx = text.indexOf('\n', i + tickCount);
        if (closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx)) {
          for (let k = i + tickCount; k < closeIdx; k++) inlineMask[k] |= 4;
          for (let k = i; k < closeIdx + tickCount; k++) skipMask[k] = 1;
          i = closeIdx + tickCount;
          continue;
        }
        i += tickCount;
        continue;
      }
      if (ch === '$' && text[i + 1] === '$' && (i === 0 || text[i - 1] !== '\\')) {
        const closeIdx = findDisplayClose(text, i, '$$');
        const endPos = closeIdx !== -1 ? closeIdx + 2 : (text.indexOf('\n\n', i + 2) !== -1 ? text.indexOf('\n\n', i + 2) : n);
        for (let k = i; k < endPos; k++) skipMask[k] = 1;
        i = endPos;
        continue;
      }
      if (ch === '\\' && (i === 0 || text[i - 1] !== '\\') && (text[i + 1] === '[' || text[i + 1] === '(')) {
        const isDisp = text[i + 1] === '[';
        const closeIdx = isDisp ? findDisplayClose(text, i, '\\]') : text.indexOf('\\)', i + 2);
        const endPos = closeIdx !== -1 ? closeIdx + 2 : (text.indexOf(isDisp ? '\n\n' : '\n', i + 2) !== -1 ? text.indexOf(isDisp ? '\n\n' : '\n', i + 2) : n);
        for (let k = i; k < endPos; k++) skipMask[k] = 1;
        i = endPos;
        continue;
      }
      if (ch === '$' && text[i + 1] !== '$' && (i === 0 || text[i - 1] !== '\\')) {
        const closeIdx = findInlineDollarClose(text, i);
        if (closeIdx !== -1) {
          for (let k = i; k < closeIdx + 1; k++) skipMask[k] = 1;
          i = closeIdx + 1;
          continue;
        }
      }
      i++;
    }

    // 2. Line-level formats (# heading, > blockquote)
    let lineStart = 0;
    while (lineStart < n) {
      const nl = text.indexOf('\n', lineStart);
      if (nl === -1) break;
      if (!skipMask[lineStart]) {
        const line = text.slice(lineStart, nl);
        const hm = line.match(/^[ \t]*(#{1,3})[ \t]+\S/);
        if (hm) {
          lineFormats.set(nl, { header: hm[1].length, blockquote: false, codeBlock: false });
        } else if (/^[ \t]*>[ \t]+\S/.test(line)) {
          lineFormats.set(nl, { header: 0, blockquote: true, codeBlock: false });
        }
      }
      lineStart = nl + 1;
    }

    // 3. Inline Markdown (**bold**, ~~strike~~, *italic*) outside math/code
    let p = 0;
    while (p < n) {
      if (skipMask[p] || text[p] === '\n' || text[p] === '\uFFFC') {
        p++;
        continue;
      }
      if (text[p] === '\\') {
        p += 2;
        continue;
      }
      if (text[p] === '*' && text[p + 1] === '*') {
        const nl = text.indexOf('\n', p + 2);
        const close = text.indexOf('**', p + 2);
        if (close !== -1 && (nl === -1 || close < nl) && close > p + 2 && !/\s/.test(text[p + 2]) && !/\s/.test(text[close - 1])) {
          let blocked = false;
          for (let k = p + 2; k < close; k++) {
            if (text[k] === '\uFFFC') {
              blocked = true;
              break;
            }
          }
          if (!blocked) {
            for (let k = p + 2; k < close; k++) {
              if (!skipMask[k]) inlineMask[k] |= 1;
            }
            p = close + 2;
            continue;
          }
        }
      }
      if (text[p] === '~' && text[p + 1] === '~') {
        const nl = text.indexOf('\n', p + 2);
        const close = text.indexOf('~~', p + 2);
        if (close !== -1 && (nl === -1 || close < nl) && close > p + 2 && !/\s/.test(text[p + 2]) && !/\s/.test(text[close - 1])) {
          for (let k = p + 2; k < close; k++) {
            if (!skipMask[k]) inlineMask[k] |= 8;
          }
          p = close + 2;
          continue;
        }
      }
      if (text[p] === '*' && text[p + 1] !== '*' && text[p + 1] && !/\s/.test(text[p + 1])) {
        let close = -1;
        for (let j = p + 2; j < n; j++) {
          if (text[j] === '\n' || text[j] === '\uFFFC') break;
          if (skipMask[j]) continue;
          if (text[j] === '\\') {
            j++;
            continue;
          }
          if (text[j] === '*' && text[j + 1] !== '*' && !/\s/.test(text[j - 1])) {
            close = j;
            break;
          }
        }
        if (close !== -1) {
          for (let k = p + 1; k < close; k++) {
            if (!skipMask[k]) inlineMask[k] |= 2;
          }
          p = close + 1;
          continue;
        }
      }
      p++;
    }

    return { inlineMask, lineFormats };
  }

  function syncQuillFormatting(ql) {
    if (isComposing || isSyncing || !ql || !ql.isConnected) return;
    if (pageDoc.documentElement.dataset.gemComposerMd === '0') return;
    const rich = ql.closest('rich-textarea');
    const q = rich && rich.__quill;
    if (!q || typeof q.getContents !== 'function' || typeof q.formatText !== 'function') return;

    if (q.scroll && q.scroll.whitelist) {
      for (const fmt of EXTRA_FORMATS) {
        if (!q.scroll.whitelist[fmt]) q.scroll.whitelist[fmt] = true;
      }
    }

    const delta = q.getContents();
    const ops = (delta && delta.ops) || [];
    let text = '';
    const curInline = [];
    const curLines = new Map();

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const attrs = op.attributes || {};
      if (typeof op.insert === 'string') {
        const s = op.insert;
        let bits = 0;
        if (attrs.bold) bits |= 1;
        if (attrs.italic) bits |= 2;
        if (attrs.code) bits |= 4;
        if (attrs.strike) bits |= 8;
        const base = text.length;
        text += s;
        for (let k = 0; k < s.length; k++) {
          curInline.push(bits);
          if (s[k] === '\n') {
            curLines.set(base + k, {
              header: attrs.header || 0,
              blockquote: Boolean(attrs.blockquote),
              codeBlock: Boolean(attrs['code-block']),
              hasList: Boolean(attrs.list),
            });
          }
        }
      } else {
        text += '\uFFFC';
        curInline.push(0);
      }
    }

    if (!text || text.length > MAX_LEN) return;
    const { inlineMask, lineFormats } = computeDesiredFormats(text);

    // Collect minimal inline and line format diffs
    const inlineOps = [];
    const bitValues = [1, 2, 4, 8];
    for (let b = 0; b < 4; b++) {
      const bit = bitValues[b];
      const name = INLINE_KEYS[b];
      let runStart = -1;
      let runVal = false;
      for (let idx = 0; idx <= text.length; idx++) {
        const isNlOrEnd = idx === text.length || text[idx] === '\n' || text[idx] === '\uFFFC';
        const curHas = !isNlOrEnd && Boolean(curInline[idx] & bit);
        const wantHas = !isNlOrEnd && Boolean(inlineMask[idx] & bit);
        const needsChange = !isNlOrEnd && curHas !== wantHas;
        if (needsChange) {
          if (runStart === -1) {
            runStart = idx;
            runVal = wantHas;
          } else if (runVal !== wantHas) {
            inlineOps.push([runStart, idx - runStart, name, runVal]);
            runStart = idx;
            runVal = wantHas;
          }
        } else if (runStart !== -1) {
          inlineOps.push([runStart, idx - runStart, name, runVal]);
          runStart = -1;
        }
      }
    }

    const lineOps = [];
    for (const [nlIdx, cur] of curLines) {
      if (cur.hasList) continue;
      const want = lineFormats.get(nlIdx) || { header: 0, blockquote: false, codeBlock: false };
      if (cur.codeBlock !== want.codeBlock) {
        lineOps.push([nlIdx, 'code-block', want.codeBlock]);
      }
      if (cur.header !== want.header) {
        lineOps.push([nlIdx, 'header', want.header || false]);
      }
      if (cur.blockquote !== want.blockquote) {
        lineOps.push([nlIdx, 'blockquote', want.blockquote]);
      }
    }

    if (!inlineOps.length && !lineOps.length) {
      syncedQuills.add(q);
      dirtyQuills.delete(q);
      return;
    }

    const prevUserOnly = q.history && q.history.options ? q.history.options.userOnly : undefined;
    const savedSel = lineOps.length > 0 && typeof q.getSelection === 'function' ? q.getSelection() : null;
    isSyncing = true;
    try {
      if (q.history && q.history.options) q.history.options.userOnly = true;
      for (let i = 0; i < inlineOps.length; i++) {
        const [start, len, name, val] = inlineOps[i];
        q.formatText(start, len, name, val, 'silent');
      }
      for (let i = 0; i < lineOps.length; i++) {
        const [nlIdx, name, val] = lineOps[i];
        q.formatLine(nlIdx, 0, name, val, 'silent');
      }
      if (savedSel && typeof q.setSelection === 'function') {
        const maxIdx = Math.max(0, (typeof q.getLength === 'function' ? q.getLength() : text.length) - 1);
        q.setSelection(Math.min(savedSel.index, maxIdx), savedSel.length, 'silent');
      }
    } catch {
      // Ignore formatting errors if editor state transitioned concurrently.
    } finally {
      if (q.history && q.history.options && prevUserOnly !== undefined) {
        q.history.options.userOnly = prevUserOnly;
      }
      syncedQuills.add(q);
      dirtyQuills.delete(q);
      isSyncing = false;
    }
  }

  function scheduleSync(ql, delay = 40) {
    if (isComposing || isSyncing) return;
    if (syncTimer) pageWin.clearTimeout(syncTimer);
    syncTimer = pageWin.setTimeout(() => {
      syncTimer = null;
      syncQuillFormatting(ql);
    }, delay);
  }

  const boundQuills = new Map();
  const syncedQuills = new WeakSet();
  const dirtyQuills = new WeakSet();
  function ensureQuillBound(ql) {
    if (!ql || !ql.isConnected) return null;
    const rich = ql.closest('rich-textarea');
    const q = rich && rich.__quill;
    if (!q || typeof q.on !== 'function') return null;
    if (boundQuills.has(q)) return q;
    const onTextChange = (_delta, _oldDelta, source) => {
      if (source === 'silent' || isSyncing || isComposing) return;
      dirtyQuills.add(q);
      scheduleSync(ql, 25);
    };
    q.on('text-change', onTextChange);
    boundQuills.set(q, onTextChange);
    return q;
  }

  const onInput = (e) => {
    const t = e.target instanceof Element ? e.target : e.target && e.target.parentElement;
    const ql = t && t.closest && t.closest('div.ql-editor');
    if (ql) {
      const q = ensureQuillBound(ql);
      if (q) dirtyQuills.add(q);
      scheduleSync(ql, 40);
    }
  };
  const onFocusIn = (e) => {
    const t = e.target instanceof Element ? e.target : e.target && e.target.parentElement;
    const ql = t && t.closest && t.closest('div.ql-editor');
    if (ql) {
      const q = ensureQuillBound(ql);
      if (!q || !syncedQuills.has(q) || dirtyQuills.has(q)) {
        scheduleSync(ql, 40);
      }
    }
  };
  const onKeyUp = (e) => {
    if (e.key !== 'Enter' && e.key !== 'Backspace' && e.key !== 'Delete') return;
    const t = e.target instanceof Element ? e.target : e.target && e.target.parentElement;
    const ql = t && t.closest && t.closest('div.ql-editor');
    if (ql) {
      const rich = ql.closest('rich-textarea');
      const q = rich && rich.__quill;
      if (q && boundQuills.has(q)) return;
      ensureQuillBound(ql);
      scheduleSync(ql, 20);
    }
  };
  const onCompStart = () => {
    isComposing = true;
  };
  const onCompEnd = (e) => {
    isComposing = false;
    const t = e.target instanceof Element ? e.target : e.target && e.target.parentElement;
    const ql = t && t.closest && t.closest('div.ql-editor');
    if (ql) {
      const q = ensureQuillBound(ql);
      if (q) dirtyQuills.add(q);
      scheduleSync(ql, 30);
    }
  };

  pageDoc.addEventListener('input', onInput, true);
  pageDoc.addEventListener('paste', onInput, true);
  pageDoc.addEventListener('focusin', onFocusIn, true);
  pageDoc.addEventListener('keyup', onKeyUp, true);
  pageDoc.addEventListener('compositionstart', onCompStart, true);
  pageDoc.addEventListener('compositionend', onCompEnd, true);

  const initQl = pageDoc.querySelector('div.ql-editor');
  if (initQl) {
    ensureQuillBound(initQl);
    scheduleSync(initQl, 120);
  }

  const cleanup = () => {
    if (syncTimer) {
      pageWin.clearTimeout(syncTimer);
      syncTimer = null;
    }
    for (const [q, handler] of boundQuills) {
      try {
        if (typeof q.off === 'function') q.off('text-change', handler);
      } catch {
        // Ignore Quill cleanup error.
      }
    }
    boundQuills.clear();
    pageDoc.removeEventListener('input', onInput, true);
    pageDoc.removeEventListener('paste', onInput, true);
    pageDoc.removeEventListener('focusin', onFocusIn, true);
    pageDoc.removeEventListener('keyup', onKeyUp, true);
    pageDoc.removeEventListener('compositionstart', onCompStart, true);
    pageDoc.removeEventListener('compositionend', onCompEnd, true);
    if (pageWin.__gemComposerMdCleanup === cleanup) {
      delete pageWin.__gemComposerMdCleanup;
    }
  };
  pageWin.__gemComposerMdCleanup = cleanup;
  return cleanup;
}

// __GEM_STREAM_BOOST_AUTOBOOT__
if (typeof window !== 'undefined' && window.location) {
  if (window.location.hostname === 'gemini.google.com') {
    if (document.documentElement.dataset.gemStreamBoost !== '0') {
      installGeminiStreamOptimizer(window);
    }
    installComposerMathBridge(window);
    if (document.documentElement.dataset.gemComposerMd !== '0') {
      installGeminiComposerMarkdown(window);
    }
  } else if (window.location.hostname === 'notebook.google.com') {
    installNotebookMathBridge(window);
    installComposerMathBridge(window);
  }
}
