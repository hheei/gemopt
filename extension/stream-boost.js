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

  installReplaceWithFastPath();
  installLargePasteBoost();
  let katexDone = installKatexCache();
  let closureDone = installClosureHooks();

  if (!katexDone || !closureDone) {
    let attempts = 0;
    retryTimer = pageWin.setInterval(() => {
      if (stopped) return;
      attempts++;
      const needsKatex = !katexDone || (pageWin.katex && pageWin.katex.render && !pageWin.katex.render.__gemPatched);
      if (needsKatex) katexDone = installKatexCache();
      if (!closureDone) closureDone = installClosureHooks();
      if ((katexDone && closureDone) || attempts >= 120) {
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

// __GEM_STREAM_BOOST_AUTOBOOT__
if (typeof window !== 'undefined' && window.location) {
  if (window.location.hostname === 'gemini.google.com') {
    if (document.documentElement.dataset.gemStreamBoost !== '0') {
      installGeminiStreamOptimizer(window);
    }
  } else if (window.location.hostname === 'notebook.google.com') {
    installNotebookMathBridge(window);
  }
}
