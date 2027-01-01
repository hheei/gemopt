(() => {
  if (typeof globalThis.__gemTeardown === 'function') {
    globalThis.__gemTeardown();
  }

  // ===== 客製化參數設定區 =====
  const CONFIG = {
    // 對話內文最大寬度（可改為 '1000px'、'1400px' 或 '100%'）
    contentMaxWidth: '1200px',
    // 內文區左右合計預留邊距（例如 '32px' = 左右各留 16px）
    contentSidePadding: '32px',
    // 使用者提問氣泡最大寬度
    userBubbleMaxWidth: 'min(900px, 85%)',
    // 底部輸入框最大寬度（false = 保持 Gemini 原本寬度；或填入如 '1000px' 自訂）
    inputMaxWidth: false,
    // 是否自動將較窄的大圖片卡片置中
    centerImages: true,
    // 永遠保持展開的最後幾輪對話（1 = 只強制保留最後一輪；畫面附近仍會由預載緩衝自動展開）
    keepTailTurns: 1,
    // 滑動視窗預載緩衝區（上下各預留 900px，超出才折疊）
    preloadMargin: '900px 0px',
    // 長回答串流與瀏覽時自動折疊同一輪內已滑出畫面的較早段落與公式（大幅降低輸出卡頓）
    streamContentVisibility: true,
    // 同一輪長回答內永遠保持展開的最後幾個區塊（確保串流輸出區不閃動）
    keepTailBlocks: 6,
    // 啟用串流增量加速（快取 KaTeX / HTML 淨化 / MathML 與 DOM 差量，解決長回答輸出愈來愈卡的 O(N²) 問題）
    incrementalStreamRender: true,
    // 對話輪折疊離畫面後自動卸載內部 KaTeX DOM 樹，回捲時依 data-math 即時重繪（大幅降低記憶體與節點數）
    dehydrateFoldedMath: true,
    // 是否在畫面右側顯示快速跳轉導覽條（懸停預覽提問與回答）
    showNavBar: true,
    // 是否在 notebook.google.com 自動補渲染未解析的 \[ ... \] 公式
    renderNotebookMath: true,
    // 是否在 notebook.google.com 啟用與 Gemini 相同的滑動視窗自動折疊
    virtualizeNotebook: true,
    // 選取公式部分內容並複製時，僅複製所選子區段（防止 Gemini 強制整條複製並清除 KaTeX 隱藏字元與異常換行）
    fixPartialFormulaCopy: true,
    // 自動渲染使用者對話氣泡內的 LaTeX 與 Markdown 語法（不影響原始編輯與複製）
    renderUserBubbleMarkdown: true,
    // 在輸入框內打字或滑鼠懸停公式時，自動在上方浮出單公式即時預覽氣泡（支援游標與 hover 觸發，含語法錯誤提示）
    composerMathPopover: true,
    // 在 Gemini 輸入框內即時套用真正的 Markdown 格式（粗體、斜體、行內碼、刪除線、標題、引用）並柔化語法符號
    composerMarkdownFormat: true,
  };
  // ============================

  if (location.hostname === 'gemini.google.com') {
    document.documentElement.dataset.gemStreamBoost = CONFIG.incrementalStreamRender ? '1' : '0';
    document.documentElement.dataset.gemComposerMd = CONFIG.composerMarkdownFormat ? '1' : '0';
  }

  const HOST = location.hostname;
  const HAS_CHROME_EXT =
    typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id && chrome.runtime.onMessage);
  const FOLD_CLASS = '__gem-folded';
  const BLOCK_FOLD_CLASS = '__gem-block-folded';
  const LI_FOLD_CLASS = '__gem-li-folded';
  const FOLD_STYLE_ID = '__gem-virtual-style';
  const cleanups = [];

  globalThis.__gemTeardown = () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      try {
        fn();
      } catch {
        // Ignore teardown errors.
      }
    }
  };

  function ensureStyleTag(id, cssText) {
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      (document.head || document.documentElement).appendChild(style);
    }
    if (style.textContent !== cssText) {
      style.textContent = cssText;
    }
  }

  const foldSelectors = new Set();

  function ensureFoldCss(turnSelector) {
    if (turnSelector) foldSelectors.add(turnSelector);
    const turnRules = Array.from(foldSelectors)
      .map(
        (sel) => `
        ${sel}.${FOLD_CLASS} {
          box-sizing: border-box !important;
          contain: strict !important;
          overflow: hidden !important;
          flex-shrink: 0 !important;
        }
        ${sel}.${FOLD_CLASS} > * {
          display: none !important;
        }
        ${sel}.${FOLD_CLASS} *,
        .${BLOCK_FOLD_CLASS} * {
          animation: none !important;
          transition: none !important;
        }`
      )
      .join('\n');
    ensureStyleTag(
      FOLD_STYLE_ID,
      `${turnRules}
        .${BLOCK_FOLD_CLASS} {
          box-sizing: border-box !important;
          contain: strict !important;
          content-visibility: hidden !important;
          overflow: hidden !important;
          visibility: hidden !important;
        }
        .${BLOCK_FOLD_CLASS} > * {
          display: none !important;
        }
        .${LI_FOLD_CLASS} {
          box-sizing: border-box !important;
          contain: layout size paint !important;
          overflow: hidden !important;
          font-size: 0 !important;
          line-height: 0 !important;
          color: transparent !important;
        }
        .${LI_FOLD_CLASS} > * {
          display: none !important;
        }
      `
    );
  }

  const KATEX_SELECTION_CSS = `
    .katex .vlist-t2 > .vlist-r:nth-child(2),
    .katex .vlist-s,
    .katex .pstrut,
    .katex .strut,
    .katex .katex-strut,
    .katex .katex-mathml {
      pointer-events: none !important;
    }
    .katex .vlist-s,
    .katex .pstrut,
    .katex .strut,
    .katex .katex-strut,
    .katex .katex-mathml {
      user-select: none !important;
    }
  `;

  const KATEX_DISPLAY_TAG_CSS = `
    .katex-display.__gem-katex-tag,
    .katex-display.__gem-katex-tag > .katex {
      min-width: max-content !important;
      width: 100% !important;
    }
    .katex-display.__gem-katex-tag:not(.__gem-katex-newline) > .katex > .katex-html {
      display: inline-flex !important;
      align-items: baseline !important;
      min-width: 100% !important;
      width: auto !important;
    }
    .katex-display.__gem-katex-tag:not(.__gem-katex-newline) > .katex > .katex-html > * {
      flex: 0 0 auto !important;
    }
    .katex-display.__gem-katex-tag:not(.leqno):not(.__gem-katex-newline) > .katex > .katex-html > :first-child {
      margin-left: auto !important;
    }
    .katex-display.__gem-katex-tag:not(.leqno):not(.__gem-katex-newline) > .katex > .katex-html > .tag,
    .katex-display.__gem-katex-tag:not(.leqno):not(.__gem-katex-newline) > .katex > .katex-html > .katex-tag {
      position: static !important;
      margin-left: auto !important;
      padding-left: 1.5em !important;
      padding-right: 0.25em !important;
    }
    .katex-display.__gem-katex-tag.leqno:not(.__gem-katex-newline) > .katex > .katex-html > :nth-last-child(2) {
      margin-right: auto !important;
    }
    .katex-display.__gem-katex-tag.leqno:not(.__gem-katex-newline) > .katex > .katex-html > .tag,
    .katex-display.__gem-katex-tag.leqno:not(.__gem-katex-newline) > .katex > .katex-html > .katex-tag {
      position: static !important;
      order: -1 !important;
      margin-right: auto !important;
      padding-right: 1.5em !important;
      padding-left: 0.25em !important;
    }
    .katex-display.__gem-katex-tag.__gem-katex-newline > .katex > .katex-html {
      min-width: max-content !important;
      width: 100% !important;
      padding-inline: 4.5em !important;
      box-sizing: border-box !important;
    }
  `;

  function markTaggedKatex(root) {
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
        const nbBdi = kd.closest && kd.closest('bdi.math-element.display-math');
        if (nbBdi) nbBdi.classList.add('__gem-nb-display');
      }
    }
  }

  const USER_MD_CSS = `
    .__gem-user-md-active > :not(.__gem-user-md):not(.cdk-visually-hidden) {
      display: none !important;
    }
    .__gem-user-md {
      font: inherit;
      color: inherit;
      line-height: inherit;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    .__gem-user-md > :first-child { margin-top: 0 !important; }
    .__gem-user-md > :last-child { margin-bottom: 0 !important; }
    .__gem-user-md p { margin: 0 0 0.55em 0; }
    .__gem-user-md h1,
    .__gem-user-md h2,
    .__gem-user-md h3,
    .__gem-user-md h4,
    .__gem-user-md h5,
    .__gem-user-md h6 {
      margin: 0.75em 0 0.35em 0;
      font-weight: 600;
      line-height: 1.35;
    }
    .__gem-user-md h1 { font-size: 1.32em; }
    .__gem-user-md h2 { font-size: 1.18em; }
    .__gem-user-md h3 { font-size: 1.08em; }
    .__gem-user-md h4,
    .__gem-user-md h5,
    .__gem-user-md h6 { font-size: 1em; }
    .__gem-user-md ul,
    .__gem-user-md ol {
      margin: 0.35em 0 0.55em 0;
      padding-inline-start: 1.45em;
    }
    .__gem-user-md li { margin: 0.18em 0; }
    .__gem-user-md blockquote {
      margin: 0.45em 0;
      padding: 0.15em 0 0.15em 0.85em;
      border-inline-start: 3px solid currentColor;
      opacity: 0.86;
    }
    .__gem-user-md code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Google Sans Code", monospace;
      font-size: 0.88em;
      padding: 0.1em 0.35em;
      border-radius: 4px;
      background: rgba(128, 128, 128, 0.16);
    }
    .__gem-user-md pre {
      margin: 0.5em 0;
      padding: 0.65em 0.85em;
      border-radius: 8px;
      background: rgba(128, 128, 128, 0.14);
      overflow-x: auto;
      max-width: 100%;
    }
    .__gem-user-md pre code {
      background: transparent;
      padding: 0;
      font-size: 0.86em;
      white-space: pre;
    }
    .__gem-user-md hr {
      border: 0;
      border-top: 1px solid rgba(128, 128, 128, 0.35);
      margin: 0.65em 0;
    }
    .__gem-user-md table {
      border-collapse: collapse;
      margin: 0.5em 0;
      max-width: 100%;
      display: block;
      overflow-x: auto;
      font-size: 0.94em;
    }
    .__gem-user-md th,
    .__gem-user-md td {
      border: 1px solid rgba(128, 128, 128, 0.32);
      padding: 0.35em 0.65em;
      text-align: left;
    }
    .__gem-user-md th {
      font-weight: 600;
      background: rgba(128, 128, 128, 0.12);
    }
    .__gem-user-md a {
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .__gem-user-md div.math-block,
    .__gem-user-md bdi.math-element.display-math {
      display: block !important;
      margin: 0.45em 0 !important;
      padding: 4px 0 !important;
      max-width: 100% !important;
      overflow-x: auto !important;
      overflow-y: hidden !important;
      text-align: center !important;
    }
  `;

  function hashString32(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${str.length}:${(h >>> 0).toString(36)}`;
  }

  function findClosingInlineDollar(str, openIdx) {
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

  function findDisplayMathEnd(str, openIdx, closeTok) {
    const n = str.length;
    const closeLen = closeTok.length;
    for (let i = openIdx + 2; i <= n - closeLen; i++) {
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

  function hasInlineMathSyntax(str) {
    const n = str.length;
    for (let i = 0; i < n; i++) {
      const ch = str[i];
      if (ch === '\\') {
        if (str[i + 1] === '(') {
          const end = str.indexOf('\\)', i + 2);
          if (end !== -1 && str.slice(i + 2, end).trim()) return true;
        } else if (str[i + 1] === '[') {
          const end = findDisplayMathEnd(str, i, '\\]');
          if (end !== -1 && str.slice(i + 2, end).trim()) return true;
        }
        i++;
        continue;
      }
      if (ch === '$') {
        if (str[i + 1] === '$') {
          const end = findDisplayMathEnd(str, i, '$$');
          if (end !== -1 && str.slice(i + 2, end).trim()) return true;
          i++;
          continue;
        }
        const end = findClosingInlineDollar(str, i);
        if (end !== -1 && str.slice(i + 1, end).trim()) return true;
      }
    }
    return false;
  }

  function hasRichUserSyntax(text) {
    if (!text) return false;
    if (hasInlineMathSyntax(text)) return true;
    if (/(?:^|\n)[ \t]*```/.test(text) && text.indexOf('```') !== text.lastIndexOf('```')) return true;
    if (/`[^`\n]+`/.test(text)) return true;
    if (/(?:^|\n)[ \t]*#{1,6}[ \t]+\S/.test(text)) return true;
    if (/(?:^|\n)[ \t]*>[ \t]+\S/.test(text)) return true;
    if (/(?:^|\n)[ \t]*(?:[-*+][ \t]+|\d+\.[ \t]+)\S/.test(text)) return true;
    if (/(?:^|\n)[ \t]*(?:---+|\*\*\*+|___+)[ \t]*(?:\n|$)/.test(text)) return true;
    if (/\*\*[^*\s][^*\n]*?\*\*|~~[^~\s][^~\n]*?~~|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)/.test(text)) return true;
    if (/(?:^|\n)[ \t]*\|.+\|[ \t]*\n[ \t]*\|[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*(?:\n|$)/.test(text)) {
      return true;
    }
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] === '*' && text[i + 1] !== '*' && text[i + 1] && !/\s/.test(text[i + 1])) {
        for (let j = i + 2; j < text.length; j++) {
          if (text[j] === '\n') break;
          if (text[j] === '\\') {
            j++;
            continue;
          }
          if (text[j] === '*' && text[j + 1] !== '*' && !/\s/.test(text[j - 1])) return true;
        }
      }
    }
    return false;
  }

  function buildUserMarkdownFragment(rawText, { createMathNode, chips = [] }) {
    const frag = document.createDocumentFragment();
    const text = rawText.replace(/\r\n?/g, '\n');

    function appendInline(parent, str, depth = 0) {
      if (!str) return;
      if (depth > 8) {
        parent.appendChild(document.createTextNode(str));
        return;
      }
      const n = str.length;
      let buf = '';
      const flush = () => {
        if (buf) {
          parent.appendChild(document.createTextNode(buf));
          buf = '';
        }
      };

      let i = 0;
      while (i < n) {
        const ch = str[i];

        if (ch === '\uE000' && str.startsWith('\uE000GEMCHIP', i)) {
          const endChip = str.indexOf('\uE001', i + 8);
          if (endChip !== -1) {
            const idx = Number(str.slice(i + 8, endChip));
            if (chips[idx]) {
              flush();
              parent.appendChild(chips[idx].cloneNode(true));
              i = endChip + 1;
              continue;
            }
          }
        }

        if (ch === '\\') {
          if (str[i + 1] === '(') {
            const closeIdx = str.indexOf('\\)', i + 2);
            if (closeIdx !== -1) {
              const tex = str.slice(i + 2, closeIdx).trim();
              if (tex) {
                flush();
                parent.appendChild(createMathNode(tex, false));
                i = closeIdx + 2;
                continue;
              }
            }
          }
          if (str[i + 1] === '$' || str[i + 1] === '*' || str[i + 1] === '`' || str[i + 1] === '~') {
            buf += str[i + 1];
            i += 2;
            continue;
          }
          buf += ch;
          i++;
          continue;
        }

        if (ch === '`') {
          let tickCount = 1;
          while (str[i + tickCount] === '`') tickCount++;
          const delim = '`'.repeat(tickCount);
          const closeIdx = str.indexOf(delim, i + tickCount);
          const nlIdx = str.indexOf('\n', i + tickCount);
          if (closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx)) {
            flush();
            const code = document.createElement('code');
            code.textContent = str.slice(i + tickCount, closeIdx);
            parent.appendChild(code);
            i = closeIdx + tickCount;
            continue;
          }
          buf += delim;
          i += tickCount;
          continue;
        }

        if (ch === '$' && str[i + 1] !== '$') {
          const closeIdx = findClosingInlineDollar(str, i);
          if (closeIdx !== -1) {
            const tex = str.slice(i + 1, closeIdx).trim();
            if (tex) {
              flush();
              parent.appendChild(createMathNode(tex, false));
              i = closeIdx + 1;
              continue;
            }
          }
          buf += ch;
          i++;
          continue;
        }

        if (ch === '[') {
          const closeBracket = str.indexOf(']', i + 1);
          if (closeBracket !== -1 && str[closeBracket + 1] === '(') {
            const closeParen = str.indexOf(')', closeBracket + 2);
            if (closeParen !== -1) {
              const url = str.slice(closeBracket + 2, closeParen).trim();
              if (/^https?:\/\/\S+$/.test(url)) {
                flush();
                const a = document.createElement('a');
                a.href = url;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                appendInline(a, str.slice(i + 1, closeBracket), depth + 1);
                parent.appendChild(a);
                i = closeParen + 1;
                continue;
              }
            }
          }
        }

        if (ch === '*' && str[i + 1] === '*') {
          const closeIdx = str.indexOf('**', i + 2);
          if (closeIdx !== -1 && closeIdx > i + 2 && !/\s/.test(str[i + 2]) && !/\s/.test(str[closeIdx - 1])) {
            flush();
            const strong = document.createElement('strong');
            appendInline(strong, str.slice(i + 2, closeIdx), depth + 1);
            parent.appendChild(strong);
            i = closeIdx + 2;
            continue;
          }
        }

        if (ch === '~' && str[i + 1] === '~') {
          const closeIdx = str.indexOf('~~', i + 2);
          if (closeIdx !== -1 && closeIdx > i + 2 && !/\s/.test(str[i + 2]) && !/\s/.test(str[closeIdx - 1])) {
            flush();
            const del = document.createElement('del');
            appendInline(del, str.slice(i + 2, closeIdx), depth + 1);
            parent.appendChild(del);
            i = closeIdx + 2;
            continue;
          }
        }

        if (ch === '*' && str[i + 1] !== '*' && str[i + 1] && !/\s/.test(str[i + 1])) {
          let closeIdx = -1;
          for (let j = i + 2; j < n; j++) {
            if (str[j] === '\\') {
              j++;
              continue;
            }
            if (str[j] === '*' && str[j + 1] !== '*' && !/\s/.test(str[j - 1])) {
              closeIdx = j;
              break;
            }
          }
          if (closeIdx !== -1) {
            flush();
            const em = document.createElement('em');
            appendInline(em, str.slice(i + 1, closeIdx), depth + 1);
            parent.appendChild(em);
            i = closeIdx + 1;
            continue;
          }
        }

        buf += ch;
        i++;
      }
      flush();
    }

    function appendParagraphWithDisplayMath(container, blockStr) {
      const n = blockStr.length;
      let i = 0;
      let textSeg = '';
      const flushTextSeg = () => {
        const trimmed = textSeg.replace(/^\n+|\n+$/g, '');
        textSeg = '';
        if (!trimmed) return;
        const p = document.createElement('p');
        const subLines = trimmed.split('\n');
        for (let k = 0; k < subLines.length; k++) {
          if (k > 0) p.appendChild(document.createElement('br'));
          appendInline(p, subLines[k]);
        }
        container.appendChild(p);
      };

      while (i < n) {
        const ch = blockStr[i];
        if (ch === '`') {
          let tickCount = 1;
          while (blockStr[i + tickCount] === '`') tickCount++;
          const delim = '`'.repeat(tickCount);
          const closeIdx = blockStr.indexOf(delim, i + tickCount);
          if (closeIdx !== -1) {
            textSeg += blockStr.slice(i, closeIdx + tickCount);
            i = closeIdx + tickCount;
            continue;
          }
        }
        if (ch === '$' && blockStr[i + 1] === '$' && (i === 0 || blockStr[i - 1] !== '\\')) {
          const closeIdx = findDisplayMathEnd(blockStr, i, '$$');
          if (closeIdx !== -1) {
            const tex = blockStr.slice(i + 2, closeIdx).trim();
            if (tex) {
              flushTextSeg();
              container.appendChild(createMathNode(tex, true));
              i = closeIdx + 2;
              continue;
            }
          }
        }
        if (ch === '\\' && blockStr[i + 1] === '[' && (i === 0 || blockStr[i - 1] !== '\\')) {
          const closeIdx = findDisplayMathEnd(blockStr, i, '\\]');
          if (closeIdx !== -1) {
            const tex = blockStr.slice(i + 2, closeIdx).trim();
            if (tex) {
              flushTextSeg();
              container.appendChild(createMathNode(tex, true));
              i = closeIdx + 2;
              continue;
            }
          }
        }
        textSeg += ch;
        i++;
      }
      flushTextSeg();
    }

    function splitTableRow(line) {
      let s = line.trim();
      if (s.startsWith('|')) s = s.slice(1);
      if (s.endsWith('|')) s = s.slice(0, -1);
      return s.split('|').map((cell) => cell.trim());
    }

    function isTableSeparator(line) {
      const s = line.trim();
      return /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?$/.test(s);
    }

    const lines = text.split('\n');
    let idx = 0;

    while (idx < lines.length) {
      const line = lines[idx];
      const trimmed = line.trim();

      if (!trimmed) {
        idx++;
        continue;
      }

      // Fenced code block
      const fenceMatch = line.match(/^[ \t]*(```+)([^\n]*)$/);
      if (fenceMatch) {
        const fence = fenceMatch[1];
        const codeLines = [];
        idx++;
        while (idx < lines.length && !lines[idx].trim().startsWith(fence)) {
          codeLines.push(lines[idx]);
          idx++;
        }
        if (idx < lines.length) idx++;
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        frag.appendChild(pre);
        continue;
      }

      // Multi-line display math block opening on its own line
      if (trimmed === '$$' || trimmed === '\\[') {
        const closeTok = trimmed === '$$' ? '$$' : '\\]';
        let endIdx = -1;
        for (let j = idx + 1; j < lines.length; j++) {
          if (lines[j].trim() === closeTok) {
            endIdx = j;
            break;
          }
        }
        if (endIdx !== -1) {
          const tex = lines.slice(idx + 1, endIdx).join('\n').trim();
          if (tex) frag.appendChild(createMathNode(tex, true));
          idx = endIdx + 1;
          continue;
        }
      }

      // Heading
      const hMatch = line.match(/^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*#*$/);
      if (hMatch) {
        const h = document.createElement(`h${hMatch[1].length}`);
        appendInline(h, hMatch[2]);
        frag.appendChild(h);
        idx++;
        continue;
      }

      // Horizontal rule
      if (/^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/.test(line)) {
        frag.appendChild(document.createElement('hr'));
        idx++;
        continue;
      }

      // Blockquote
      if (/^[ \t]*>[ \t]?/.test(line)) {
        const qLines = [];
        while (idx < lines.length && /^[ \t]*>[ \t]?/.test(lines[idx])) {
          qLines.push(lines[idx].replace(/^[ \t]*>[ \t]?/, ''));
          idx++;
        }
        const bq = document.createElement('blockquote');
        bq.appendChild(buildUserMarkdownFragment(qLines.join('\n'), { createMathNode, chips }));
        frag.appendChild(bq);
        continue;
      }

      // Pipe table
      if (line.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) {
        const headers = splitTableRow(line);
        idx += 2;
        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const trHead = document.createElement('tr');
        for (const hCell of headers) {
          const th = document.createElement('th');
          appendInline(th, hCell);
          trHead.appendChild(th);
        }
        thead.appendChild(trHead);
        table.appendChild(thead);
        const tbody = document.createElement('tbody');
        while (idx < lines.length && lines[idx].trim() && lines[idx].includes('|')) {
          const cells = splitTableRow(lines[idx]);
          const tr = document.createElement('tr');
          for (let c = 0; c < Math.max(headers.length, cells.length); c++) {
            const td = document.createElement('td');
            appendInline(td, cells[c] || '');
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
          idx++;
        }
        table.appendChild(tbody);
        frag.appendChild(table);
        continue;
      }

      // Unordered or ordered list
      const ulMatch = line.match(/^[ \t]*[-*+][ \t]+(.*)$/);
      const olMatch = line.match(/^[ \t]*(\d+)\.[ \t]+(.*)$/);
      if (ulMatch || olMatch) {
        const isOrdered = Boolean(olMatch);
        const listEl = document.createElement(isOrdered ? 'ol' : 'ul');
        if (isOrdered && olMatch[1] !== '1') listEl.start = Number(olMatch[1]);
        const itemRe = isOrdered ? /^[ \t]*\d+\.[ \t]+(.*)$/ : /^[ \t]*[-*+][ \t]+(.*)$/;
        while (idx < lines.length) {
          const m = lines[idx].match(itemRe);
          if (!m) break;
          const li = document.createElement('li');
          appendParagraphWithDisplayMath(li, m[1]);
          if (li.childNodes.length === 1 && li.firstChild.tagName === 'P') {
            const p = li.firstChild;
            while (p.firstChild) li.insertBefore(p.firstChild, p);
            p.remove();
          }
          listEl.appendChild(li);
          idx++;
        }
        frag.appendChild(listEl);
        continue;
      }

      // Normal paragraph (may span multiple lines until blank line or next block construct;
      // also keeps multi-line inline $$...$$ / \[...\] together)
      const pLines = [];
      let openMathTok = null;
      while (idx < lines.length) {
        const cur = lines[idx];
        const curTrim = cur.trim();
        if (!openMathTok) {
          if (!curTrim) break;
          if (
            pLines.length > 0 &&
            (/^[ \t]*```/.test(cur) ||
              curTrim === '$$' ||
              curTrim === '\\[' ||
              /^[ \t]*#{1,6}[ \t]+\S/.test(cur) ||
              /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/.test(cur) ||
              /^[ \t]*>[ \t]?/.test(cur) ||
              /^[ \t]*(?:[-*+][ \t]+|\d+\.[ \t]+)\S/.test(cur) ||
              (cur.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])))
          ) {
            break;
          }
        }
        pLines.push(cur);
        // Track unclosed $$ or \[ across lines
        let k = 0;
        while (k < cur.length) {
          if (!openMathTok) {
            if (cur[k] === '$' && cur[k + 1] === '$' && (k === 0 || cur[k - 1] !== '\\')) {
              openMathTok = '$$';
              k += 2;
              continue;
            }
            if (cur[k] === '\\' && cur[k + 1] === '[' && (k === 0 || cur[k - 1] !== '\\')) {
              openMathTok = '\\]';
              k += 2;
              continue;
            }
          } else if (cur.startsWith(openMathTok, k) && (k === 0 || cur[k - 1] !== '\\')) {
            openMathTok = null;
            k += 2;
            continue;
          }
          k++;
        }
        idx++;
      }
      appendParagraphWithDisplayMath(frag, pLines.join('\n'));
    }

    return frag;
  }

  function extractCleanText(el, maxLen, stripPrefixRe) {
    if (!el) return '';
    const blocks = el.querySelectorAll('p, h1, h2, h3, h4, li');
    let out = '';
    const iter = blocks.length > 0 ? blocks : [el];
    for (const b of iter) {
      if (b.closest('.katex-mathml, .cdk-visually-hidden, thinking-overlay, .__gem-user-md')) continue;
      const t = (b.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      out += (out ? ' ' : '') + t;
      if (out.length >= maxLen) break;
    }
    if (!out) {
      out = (el.textContent || '').replace(/\s+/g, ' ').trim();
    }
    if (stripPrefixRe) {
      out = out.replace(stripPrefixRe, '').trim();
    }
    return out.length > maxLen ? `${out.slice(0, maxLen)}...` : out;
  }

  function isDarkTheme() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = bg && bg.match(/\d+/g);
    if (m && m.length >= 3) {
      const lum = (0.299 * +m[0] + 0.587 * +m[1] + 0.114 * +m[2]) / 255;
      return lum < 0.5;
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function createTurnNavBar({ getTurnPreview, onSelectTurn, onToggle }) {
    if (!CONFIG.showNavBar) return null;
    const existing = document.getElementById('__gem-nav-host');
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = '__gem-nav-host';
    host.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483000;margin:0;padding:0;border:0;';

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host {
        --tick-color: rgba(60, 64, 67, 0.38);
        --tick-active: rgba(26, 26, 28, 0.9);
        --card-bg: rgba(244, 244, 246, 0.96);
        --card-border: rgba(0, 0, 0, 0.08);
        --card-shadow: 0 10px 30px rgba(0, 0, 0, 0.14);
        --title-color: #18181b;
        --body-color: #5f6368;
      }
      :host(.dark) {
        --tick-color: rgba(232, 234, 237, 0.34);
        --tick-active: rgba(245, 246, 248, 0.95);
        --card-bg: rgba(34, 36, 40, 0.96);
        --card-border: rgba(255, 255, 255, 0.12);
        --card-shadow: 0 12px 32px rgba(0, 0, 0, 0.48);
        --title-color: #f1f3f4;
        --body-color: #9aa0a6;
      }
      .bar {
        position: fixed;
        right: calc(var(--gem-nav-offset, 0px) + max(14px, env(safe-area-inset-right, 0px)));
        top: 50%;
        transform: translateY(-50%);
        display: none;
        flex-direction: column;
        align-items: flex-end;
        max-height: 72vh;
        max-height: 66dvh;
        overflow-y: auto;
        scrollbar-width: none;
        padding: 10px 4px;
        pointer-events: auto;
        user-select: none;
        -webkit-user-select: none;
      }
      .bar::-webkit-scrollbar { display: none; }
      .row {
        width: 32px;
        height: 8px;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        cursor: pointer;
        flex-shrink: 0;
      }
      .tick {
        width: 8px;
        height: 2px;
        border-radius: 99px;
        background: var(--tick-color);
        opacity: 0.55;
        transition: width 80ms ease-out, opacity 80ms ease-out, background-color 80ms ease-out;
        pointer-events: none;
      }
      .row.active .tick {
        width: 16px;
        opacity: 0.95;
        background: var(--tick-active);
      }
      .card {
        position: fixed;
        right: calc(var(--gem-nav-offset, 0px) + 54px + env(safe-area-inset-right, 0px));
        top: 0;
        width: 340px;
        max-width: min(calc(100vw - var(--gem-nav-offset, 0px) - 80px), var(--gem-nav-card-max, 340px));
        background: var(--card-bg);
        border: 1px solid var(--card-border);
        border-radius: 14px;
        box-shadow: var(--card-shadow);
        padding: 12px 15px;
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        pointer-events: none;
        opacity: 0;
        transition: opacity 90ms ease-out;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-sizing: border-box;
      }
      .card.visible { opacity: 1; }
      .nav-btn {
        width: 18px;
        height: 18px;
        margin: 0 -5px 4px 0;
        border: none;
        border-radius: 5px;
        background: transparent;
        color: var(--tick-color);
        display: none;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0.78;
        transition: opacity 120ms ease, color 120ms ease, background 120ms ease;
        padding: 0;
        -webkit-tap-highlight-color: transparent;
      }
      .nav-btn svg { width: 13px; height: 13px; display: block; }
      .nav-btn:hover { opacity: 1; color: var(--tick-active); background: rgba(128, 128, 128, 0.14); }
      .nav-btn.off { opacity: 0.42; }
      .load-btn.loading { opacity: 1; color: var(--tick-active); }
      .load-btn.loading svg { animation: gemSpin 0.85s linear infinite; }
      @keyframes gemSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      .ticks {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
      }
      .title {
        font-size: 13.5px;
        font-weight: 600;
        line-height: 1.4;
        color: var(--title-color);
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      .snippet {
        margin-top: 5px;
        font-size: 12.5px;
        line-height: 1.45;
        color: var(--body-color);
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      @media (hover: none) and (pointer: coarse) {
        .bar {
          right: calc(var(--gem-nav-offset, 0px) + max(6px, env(safe-area-inset-right, 0px)));
          max-height: 58dvh;
          padding: 8px 2px;
        }
        .ticks {
          touch-action: none;
        }
        .row {
          width: 36px;
          height: 12px;
        }
        .nav-btn {
          width: 26px;
          height: 26px;
          margin: 0 -2px 6px 0;
        }
        .nav-btn svg {
          width: 15px;
          height: 15px;
        }
        .toggle-btn {
          display: flex;
        }
        .card {
          right: calc(var(--gem-nav-offset, 0px) + 44px + env(safe-area-inset-right, 0px));
          width: min(288px, calc(100vw - var(--gem-nav-offset, 0px) - 64px));
          padding: 10px 12px;
        }
      }
    `;

    const svgNS = 'http://www.w3.org/2000/svg';
    const buildSvg = (paths) => {
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.65');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      for (const spec of paths) {
        const el = document.createElementNS(svgNS, spec.tag || 'path');
        for (const [k, v] of Object.entries(spec)) {
          if (k !== 'tag') el.setAttribute(k, v);
        }
        svg.appendChild(el);
      }
      return svg;
    };

    const buildLoadIcon = (loading) =>
      loading
        ? buildSvg([
            { tag: 'circle', cx: '8', cy: '8', r: '5', opacity: '0.24' },
            { d: 'M8 3a5 5 0 0 1 5 5' },
          ])
        : buildSvg([{ d: 'M3.75 3.25h8.5' }, { d: 'M8 6.25v6.5' }, { d: 'M4.75 9.25L8 6l3.25 3.25' }]);

    const buildToggleIcon = (active) =>
      active
        ? buildSvg([{ d: 'M3.5 4.5h9' }, { d: 'M5.5 8h5' }, { d: 'M3.5 11.5h9' }])
        : buildSvg([{ d: 'M3.5 4.5h9' }, { d: 'M3.5 8h9' }, { d: 'M3.5 11.5h9' }]);

    const bar = document.createElement('div');
    bar.className = 'bar';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'nav-btn toggle-btn';
    toggleBtn.setAttribute('aria-label', '切換自動折疊');
    toggleBtn.appendChild(buildToggleIcon(true));
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'nav-btn load-btn';
    loadBtn.appendChild(buildLoadIcon(false));
    const ticksBox = document.createElement('div');
    ticksBox.className = 'ticks';
    if (onToggle) bar.appendChild(toggleBtn);
    bar.appendChild(loadBtn);
    bar.appendChild(ticksBox);
    const card = document.createElement('div');
    card.className = 'card';
    const cardTitle = document.createElement('div');
    cardTitle.className = 'title';
    const cardSnippet = document.createElement('div');
    cardSnippet.className = 'snippet';
    card.appendChild(cardTitle);
    card.appendChild(cardSnippet);
    shadow.appendChild(style);
    shadow.appendChild(bar);
    shadow.appendChild(card);
    (document.body || document.documentElement).appendChild(host);

    let currentTurns = [];
    let rows = [];
    let activeIdx = -1;
    let boundScroller = null;
    let scrollerRo = null;
    let settleRaf = 0;
    let settleUntil = 0;
    let lastNavOffset = '';
    let lastBarTop = '';
    let lastBarMaxH = '';
    let lastCardMax = '';
    let scrollRaf = 0;
    let scrollThrottleTimer = 0;
    let statusTimer = 0;
    let lastScrollSyncAt = 0;
    let touchScrubIdx = -1;
    let lastTouchJumpAt = 0;
    let isLoading = false;
    let onLoadAllHandler = null;
    const previewCache = new WeakMap();

    function syncTheme() {
      host.classList.toggle('dark', isDarkTheme());
    }

    function getViewportHeight() {
      return (window.visualViewport && window.visualViewport.height) || window.innerHeight || 640;
    }

    function applyNavStyles(offsetStr, topStr, maxHStr, cardMaxStr) {
      if (offsetStr !== lastNavOffset) {
        lastNavOffset = offsetStr;
        if (offsetStr) host.style.setProperty('--gem-nav-offset', offsetStr);
        else host.style.removeProperty('--gem-nav-offset');
      }
      if (topStr !== lastBarTop) {
        lastBarTop = topStr;
        bar.style.top = topStr;
      }
      if (maxHStr !== lastBarMaxH) {
        lastBarMaxH = maxHStr;
        bar.style.maxHeight = maxHStr;
      }
      if (cardMaxStr !== lastCardMax) {
        lastCardMax = cardMaxStr;
        if (cardMaxStr) host.style.setProperty('--gem-nav-card-max', cardMaxStr);
        else host.style.removeProperty('--gem-nav-card-max');
      }
    }

    function syncNavPosition() {
      if (document.fullscreenElement || !boundScroller || !boundScroller.isConnected || currentTurns.length < 2) {
        bar.style.display = 'none';
        card.classList.remove('visible');
        applyNavStyles('', '', '', '');
        return;
      }
      const sr = boundScroller.getBoundingClientRect();
      if (sr.width <= 0 || sr.height <= 0) {
        bar.style.display = 'none';
        card.classList.remove('visible');
        applyNavStyles('', '', '', '');
        return;
      }
      bar.style.display = 'flex';
      const winW = document.documentElement.clientWidth || window.innerWidth || sr.right;
      const rightInset = Math.max(0, Math.round(winW - sr.right));
      const sbWidth = Math.max(0, boundScroller.offsetWidth - boundScroller.clientWidth);
      const offsetStr = `${rightInset + sbWidth}px`;
      const cardMaxStr = `${Math.max(180, Math.round(sr.width - 72))}px`;
      let topStr = '';
      let maxHStr = '';
      if (sr.height >= 160) {
        topStr = `${Math.round((sr.top + sr.bottom) / 2)}px`;
        maxHStr = `${Math.min(Math.round(getViewportHeight() * 0.66), Math.max(120, Math.round(sr.height - 28)))}px`;
      }
      applyNavStyles(offsetStr, topStr, maxHStr, cardMaxStr);
    }

    function trackNavTransition(durationMs = 700) {
      syncNavPosition();
      const deadline = performance.now() + durationMs;
      if (deadline > settleUntil) settleUntil = deadline;
      if (settleRaf) return;
      const step = () => {
        settleRaf = 0;
        syncNavPosition();
        if (performance.now() < settleUntil && boundScroller && boundScroller.isConnected) {
          settleRaf = requestAnimationFrame(step);
        }
      };
      settleRaf = requestAnimationFrame(step);
    }

    function onTransitionOrAnimationEnd(e) {
      if (!boundScroller || !boundScroller.isConnected) return;
      const t = e.target;
      if (t instanceof Element && (t === boundScroller || t.contains(boundScroller) || t.parentElement?.contains(boundScroller))) {
        trackNavTransition(200);
      }
    }

    function onWindowResize() {
      trackNavTransition(900);
    }

    function positionCardAtY(anchorY, fallbackHeight) {
      const ch = card.offsetHeight || fallbackHeight;
      let minTop = 16;
      let maxTop = getViewportHeight() - ch - 16;
      if (boundScroller && boundScroller.isConnected) {
        const sr = boundScroller.getBoundingClientRect();
        if (sr.height >= ch + 24) {
          minTop = Math.max(minTop, Math.round(sr.top + 12));
          maxTop = Math.min(maxTop, Math.round(sr.bottom - ch - 12));
        }
      }
      const rawTop = anchorY - ch / 2;
      const clampedTop = Math.max(minTop, Math.min(Math.max(minTop, maxTop), rawTop));
      card.style.top = `${Math.round(clampedTop)}px`;
    }

    window.addEventListener('resize', onWindowResize, { passive: true });
    document.addEventListener('fullscreenchange', onWindowResize, true);
    document.addEventListener('transitionend', onTransitionOrAnimationEnd, true);

    function resetHoverVisuals() {
      for (const r of rows) {
        const tick = r.firstElementChild;
        tick.style.width = '';
        tick.style.opacity = '';
      }
      card.classList.remove('visible');
    }

    function previewAtY(pointerY) {
      if (rows.length === 0) return -1;
      syncTheme();
      let nearestIdx = -1;
      let nearestDist = Infinity;

      for (let i = 0; i < rows.length; i++) {
        const rr = rows[i].getBoundingClientRect();
        const cy = rr.top + rr.height / 2;
        const dist = Math.abs(cy - pointerY);
        const t = Math.max(0, 1 - dist / 44);
        const tick = rows[i].firstElementChild;
        tick.style.width = `${Math.round(8 + 18 * t * t)}px`;
        tick.style.opacity = (0.45 + 0.55 * t).toFixed(2);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestIdx = i;
        }
      }

      if (nearestIdx >= 0 && currentTurns[nearestIdx]) {
        const rr = rows[nearestIdx].getBoundingClientRect();
        const info = getCachedPreview(currentTurns[nearestIdx], nearestIdx === currentTurns.length - 1);
        cardTitle.textContent = info.title || `第 ${nearestIdx + 1} 輪對話`;
        cardSnippet.textContent = info.snippet || '';
        cardSnippet.style.display = info.snippet ? '' : 'none';
        card.classList.add('visible');
        positionCardAtY(rr.top + rr.height / 2, 96);
      }
      return nearestIdx;
    }

    function getCachedPreview(turn, isLast) {
      let info = previewCache.get(turn);
      if (isLast || !info || !info.snippet) {
        info = getTurnPreview ? getTurnPreview(turn) : { title: '', snippet: '' };
        previewCache.set(turn, info);
      }
      return info;
    }

    function setActiveIndex(idx) {
      if (idx === activeIdx) return;
      if (activeIdx >= 0 && rows[activeIdx]) rows[activeIdx].classList.remove('active');
      activeIdx = idx;
      if (activeIdx >= 0 && rows[activeIdx]) rows[activeIdx].classList.add('active');
    }

    function updateActiveFromScroll() {
      scrollRaf = 0;
      lastScrollSyncAt = performance.now();
      if (!boundScroller || currentTurns.length === 0) return;
      const sr = boundScroller.getBoundingClientRect();
      const probeY = sr.top + Math.min(220, sr.height * 0.35);
      let lo = 0;
      let hi = currentTurns.length - 1;
      let found = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (currentTurns[mid].getBoundingClientRect().top <= probeY) {
          found = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      setActiveIndex(found);
    }

    function onScrollerScroll() {
      if (scrollRaf || scrollThrottleTimer) return;
      const elapsed = performance.now() - lastScrollSyncAt;
      if (elapsed >= 120) {
        scrollRaf = requestAnimationFrame(updateActiveFromScroll);
      } else {
        scrollThrottleTimer = setTimeout(() => {
          scrollThrottleTimer = 0;
          if (!scrollRaf) scrollRaf = requestAnimationFrame(updateActiveFromScroll);
        }, Math.max(16, 120 - elapsed));
      }
    }

    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!onToggle) return;
      const next = onToggle();
      syncTheme();
      clearTimeout(statusTimer);
      cardTitle.textContent = next ? '已開啟自動折疊' : '已展開全部對話';
      cardSnippet.textContent = next ? '離開螢幕的對話與公式將自動釋放記憶體' : '點擊按鈕可隨時重新開啟折疊';
      cardSnippet.style.display = '';
      card.classList.add('visible');
      const br = toggleBtn.getBoundingClientRect();
      positionCardAtY(br.top + br.height / 2, 72);
      statusTimer = setTimeout(() => card.classList.remove('visible'), 1600);
    });

    loadBtn.addEventListener('mouseenter', () => {
      const br = loadBtn.getBoundingClientRect();
      cardTitle.textContent = isLoading ? '正在背景載入更早對話…（點此停止）' : '一鍵載入全部歷史對話';
      cardSnippet.textContent = isLoading
        ? `目前已索引 ${currentTurns.length} 輪，載入的舊對話會自動折疊`
        : '自動向上拉取所有較早波次並即時折疊，方便在右側一次跳轉';
      cardSnippet.style.display = '';
      card.classList.add('visible');
      positionCardAtY(br.top + br.height / 2, 72);
    });

    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (onLoadAllHandler) onLoadAllHandler();
    });

    ticksBox.addEventListener('mousemove', (e) => {
      previewAtY(e.clientY);
    });

    ticksBox.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1 || rows.length === 0) return;
        touchScrubIdx = previewAtY(e.touches[0].clientY);
      },
      { passive: true }
    );

    ticksBox.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length !== 1 || rows.length === 0) return;
        e.preventDefault();
        touchScrubIdx = previewAtY(e.touches[0].clientY);
      },
      { passive: false }
    );

    ticksBox.addEventListener('touchend', () => {
      const idx = touchScrubIdx;
      touchScrubIdx = -1;
      resetHoverVisuals();
      const turn = idx >= 0 ? currentTurns[idx] : null;
      if (!turn) return;
      lastTouchJumpAt = performance.now();
      setActiveIndex(idx);
      onSelectTurn(turn, idx);
    });

    ticksBox.addEventListener('touchcancel', () => {
      touchScrubIdx = -1;
      resetHoverVisuals();
    });

    bar.addEventListener('mouseleave', resetHoverVisuals);

    ticksBox.addEventListener('click', (e) => {
      if (performance.now() - lastTouchJumpAt < 500) return;
      const row = e.target instanceof Element ? e.target.closest('.row') : null;
      if (!row) return;
      const idx = Number(row.dataset.idx);
      const turn = currentTurns[idx];
      if (!turn) return;
      setActiveIndex(idx);
      onSelectTurn(turn, idx);
    });

    return {
      setEnabled(active) {
        toggleBtn.classList.toggle('off', !active);
        toggleBtn.replaceChildren(buildToggleIcon(!!active));
      },
      setLoadAll(fn) {
        onLoadAllHandler = fn;
        loadBtn.style.display = fn ? 'flex' : 'none';
      },
      setLoading(loading) {
        isLoading = !!loading;
        loadBtn.classList.toggle('loading', isLoading);
        loadBtn.replaceChildren(buildLoadIcon(isLoading));
      },
      syncPosition: syncNavPosition,
      update(scroller, turns) {
        if (boundScroller !== scroller) {
          if (boundScroller) boundScroller.removeEventListener('scroll', onScrollerScroll);
          if (scrollerRo) {
            scrollerRo.disconnect();
            scrollerRo = null;
          }
          boundScroller = scroller;
          if (boundScroller) {
            boundScroller.addEventListener('scroll', onScrollerScroll, { passive: true });
            if (typeof ResizeObserver === 'function') {
              scrollerRo = new ResizeObserver(() => trackNavTransition(700));
              scrollerRo.observe(boundScroller);
            }
          }
        }
        currentTurns = turns || [];
        if (currentTurns.length < 2) {
          bar.style.display = 'none';
          card.classList.remove('visible');
          return;
        }
        syncTheme();
        syncNavPosition();
        if (rows.length !== currentTurns.length) {
          const frag = document.createDocumentFragment();
          rows = currentTurns.map((_, i) => {
            const row = document.createElement('div');
            row.className = 'row';
            row.dataset.idx = String(i);
            const tick = document.createElement('div');
            tick.className = 'tick';
            row.appendChild(tick);
            frag.appendChild(row);
            return row;
          });
          ticksBox.replaceChildren(frag);
          activeIdx = -1;
        }
        updateActiveFromScroll();
      },
      destroy() {
        window.removeEventListener('resize', onWindowResize);
        document.removeEventListener('fullscreenchange', onWindowResize, true);
        document.removeEventListener('transitionend', onTransitionOrAnimationEnd, true);
        if (settleRaf) cancelAnimationFrame(settleRaf);
        if (scrollerRo) {
          scrollerRo.disconnect();
          scrollerRo = null;
        }
        if (boundScroller) boundScroller.removeEventListener('scroll', onScrollerScroll);
        if (scrollRaf) cancelAnimationFrame(scrollRaf);
        if (scrollThrottleTimer) clearTimeout(scrollThrottleTimer);
        clearTimeout(statusTimer);
        host.remove();
      },
    };
  }

  function createTurnVirtualizer({
    scrollerSelector,
    turnSelector,
    keepTailTurns,
    preloadMargin,
    onBeforeAttach,
    onUnfold,
    getTurnPreview,
    enableLoadAll = false,
    pollTailForUnfold = false,
    showNavBar = true,
    enableExtBadge = true,
    onToggleCallback = null,
    blockContainerSelector = null,
    keepTailBlocks = 6,
    dehydrateDelayMs = 0,
    onDehydrate = null,
    onRehydrate = null,
  }) {
    let enabled = true;
    let activeScroller = null;
    let io = null;
    let blockIO = null;
    let childObserver = null;
    let childSyncTimer = null;
    let routeTimer = null;
    let blockSyncTimer = null;
    let badgeTimer = null;
    let loadingAll = false;
    let observed = new WeakSet();
    let unfoldedSeen = new WeakSet();
    let observedBlocks = new WeakSet();
    let observedContainers = new WeakSet();
    let observedLists = new WeakSet();
    const containerObservers = new Map();
    const dehydrateTimers = new Map();
    const pendingBlockContainers = new Set();
    const tailBlockMap = new WeakMap();
    const savedBlockStyles = new WeakMap();
    const foldedBlocks = new Set();
    let lastFoldedCount = -1;

    function pruneDisconnectedState() {
      for (const [el, mo] of containerObservers) {
        if (!el || !el.isConnected) {
          mo.disconnect();
          containerObservers.delete(el);
        }
      }
      for (const b of foldedBlocks) {
        if (!b || !b.isConnected) foldedBlocks.delete(b);
      }
      for (const [turn, tid] of dehydrateTimers) {
        if (!turn || !turn.isConnected) {
          clearTimeout(tid);
          dehydrateTimers.delete(turn);
        }
      }
    }

    function cancelDehydrate(turn) {
      const tid = dehydrateTimers.get(turn);
      if (tid !== undefined) {
        clearTimeout(tid);
        dehydrateTimers.delete(turn);
      }
    }

    function scheduleDehydrate(turn) {
      if (!dehydrateDelayMs || !onDehydrate || !turn || dehydrateTimers.has(turn)) return;
      const tid = setTimeout(() => {
        dehydrateTimers.delete(turn);
        const stillFolded =
          turn.classList.contains(FOLD_CLASS) ||
          turn.classList.contains(BLOCK_FOLD_CLASS) ||
          turn.classList.contains(LI_FOLD_CLASS);
        if (!enabled || !turn.isConnected || !stillFolded) return;
        onDehydrate(turn);
      }, dehydrateDelayMs);
      dehydrateTimers.set(turn, tid);
    }

    const isLargeList = (el) => (el.tagName === 'OL' || el.tagName === 'UL') && el.children.length > 6;

    function unfoldBlock(el) {
      if (!el) return;
      cancelDehydrate(el);
      const hasClass = el.classList.contains(BLOCK_FOLD_CLASS) || el.classList.contains(LI_FOLD_CLASS);
      if (hasClass) {
        el.classList.remove(BLOCK_FOLD_CLASS, LI_FOLD_CLASS);
        const prev = savedBlockStyles.get(el);
        if (prev) {
          if (prev.height) el.style.height = prev.height;
          else el.style.removeProperty('height');
          if (prev.minHeight) el.style.minHeight = prev.minHeight;
          else el.style.removeProperty('min-height');
          if (prev.boxSizing) el.style.boxSizing = prev.boxSizing;
          else el.style.removeProperty('box-sizing');
          savedBlockStyles.delete(el);
        } else {
          el.style.removeProperty('height');
          el.style.removeProperty('min-height');
          el.style.removeProperty('box-sizing');
        }
      }
      foldedBlocks.delete(el);
      if (hasClass && onRehydrate) onRehydrate(el, false);
    }

    function foldBlock(el, measuredHeight) {
      if (!el || !el.isConnected || isLargeList(el)) return;
      if (el.classList.contains(BLOCK_FOLD_CLASS) || el.classList.contains(LI_FOLD_CLASS)) return;
      if (el.querySelector('video, audio, iframe')) return;
      const imgs = el.querySelectorAll('img:not(.katex-svg)');
      for (const img of imgs) {
        if (!img.complete) return;
      }
      const h = measuredHeight && measuredHeight >= 16 ? measuredHeight : el.getBoundingClientRect().height;
      if (!h || h < 16) return;
      if (!savedBlockStyles.has(el)) {
        savedBlockStyles.set(el, {
          height: el.style.height || '',
          minHeight: el.style.minHeight || '',
          boxSizing: el.style.boxSizing || '',
        });
      }
      const px = `${Math.round(h)}px`;
      el.style.setProperty('box-sizing', 'border-box', 'important');
      el.style.setProperty('height', px, 'important');
      el.style.setProperty('min-height', px, 'important');
      el.classList.add(el.tagName === 'LI' ? LI_FOLD_CLASS : BLOCK_FOLD_CLASS);
      foldedBlocks.add(el);
      scheduleDehydrate(el);
    }

    function ensureListObserved(listEl, container) {
      if (!enabled || !blockContainerSelector || observedLists.has(listEl)) return;
      observedLists.add(listEl);
      unfoldBlock(listEl);
      const mo = new MutationObserver(() => scheduleBlockContainerSync(container));
      mo.observe(listEl, { childList: true, subtree: false });
      containerObservers.set(listEl, mo);
    }

    function collectContainerBlocks(container) {
      const blocks = [];
      for (const child of container.children) {
        if (child.classList && child.classList.contains('cdk-visually-hidden')) continue;
        if (isLargeList(child)) {
          ensureListObserved(child, container);
          for (const li of child.children) {
            if (li.tagName === 'LI') blocks.push(li);
          }
        } else {
          blocks.push(child);
        }
      }
      return blocks;
    }

    function syncBlockContainer(container) {
      if (!enabled || !blockIO || !blockContainerSelector) return;
      if (!container || !container.isConnected || container.closest(`.${FOLD_CLASS}`)) return;
      const blocks = collectContainerBlocks(container);
      const tailStart = Math.max(0, blocks.length - keepTailBlocks);
      const tailSet = new Set();
      for (let i = tailStart; i < blocks.length; i++) {
        tailSet.add(blocks[i]);
        unfoldBlock(blocks[i]);
      }
      tailBlockMap.set(container, tailSet);
      if (blocks.length <= keepTailBlocks) return;
      for (let i = 0; i < tailStart; i++) {
        const b = blocks[i];
        if (!observedBlocks.has(b)) {
          observedBlocks.add(b);
          blockIO.observe(b);
        }
      }
    }

    function scheduleBlockContainerSync(container) {
      if (!enabled || !blockContainerSelector || !container) return;
      pendingBlockContainers.add(container);
      if (blockSyncTimer) return;
      blockSyncTimer = setTimeout(() => {
        blockSyncTimer = null;
        const batch = Array.from(pendingBlockContainers);
        pendingBlockContainers.clear();
        for (const c of batch) syncBlockContainer(c);
      }, 250);
    }

    function attachBlocksInTurn(turn) {
      if (!enabled || !blockContainerSelector || !blockIO || !turn) return false;
      if (turn.classList.contains(FOLD_CLASS)) return false;
      const containers = turn.querySelectorAll(blockContainerSelector);
      const attachedAll = containers.length > 0;
      for (const c of containers) {
        if (!observedContainers.has(c)) {
          observedContainers.add(c);
          const mo = new MutationObserver(() => scheduleBlockContainerSync(c));
          mo.observe(c, { childList: true, subtree: false });
          containerObservers.set(c, mo);
          syncBlockContainer(c);
        }
      }
      return attachedAll;
    }

    function unfoldTopBlocksInTurn(turn, count = 4) {
      if (!blockContainerSelector || !turn) return;
      for (const c of turn.querySelectorAll(blockContainerSelector)) {
        const blocks = collectContainerBlocks(c);
        for (let i = 0; i < Math.min(count, blocks.length); i++) {
          unfoldBlock(blocks[i]);
        }
      }
    }

    const navBar = showNavBar
      ? createTurnNavBar({
          getTurnPreview,
          onToggle: () => toggleVirtualizer(),
          onSelectTurn(turn, idx) {
            if (!activeScroller) return;
            const turns = getTurns(activeScroller);
            for (let i = Math.max(0, idx - 1); i <= Math.min(turns.length - 1, idx + 1); i++) {
              unfoldTurn(turns[i]);
            }
            unfoldTopBlocksInTurn(turn, 6);
            const sr = activeScroller.getBoundingClientRect();
            const tr = turn.getBoundingClientRect();
            const targetTop = Math.max(0, activeScroller.scrollTop + (tr.top - sr.top) - 24);
            activeScroller.scrollTop = targetTop;
            syncWindowImmediate(activeScroller);
          },
        })
      : null;
    if (navBar && enableLoadAll) {
      navBar.setLoadAll(async () => {
        if (loadingAll) {
          loadingAll = false;
          navBar.setLoading(false);
          return;
        }
        if (!activeScroller) return;
        loadingAll = true;
        navBar.setLoading(true);
        const savedFromBottom = Math.max(0, activeScroller.scrollHeight - activeScroller.scrollTop);
        try {
          for (let wave = 0; wave < 40 && loadingAll && activeScroller && activeScroller.isConnected; wave++) {
            const prevCount = getTurns(activeScroller).length;
            activeScroller.scrollTop = 0;
            const gotNew = await new Promise((resolve) => {
              let done = false;
              const finish = (ok) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                clearInterval(chk);
                resolve(ok);
              };
              const chk = setInterval(() => {
                if (!loadingAll || !activeScroller || !activeScroller.isConnected) return finish(false);
                if (getTurns(activeScroller).length > prevCount) finish(true);
              }, 150);
              const timer = setTimeout(() => finish(false), 3500);
            });
            if (!gotNew) break;
            await new Promise((r) => setTimeout(r, 80));
            if (activeScroller) syncWindowImmediate(activeScroller);
          }
        } finally {
          loadingAll = false;
          navBar.setLoading(false);
          if (activeScroller && activeScroller.isConnected) {
            activeScroller.scrollTop = Math.max(0, activeScroller.scrollHeight - savedFromBottom);
            syncWindowImmediate(activeScroller);
          }
        }
      });
    }

    function getTurns(scroller) {
      if (!scroller) return [];
      const list = [];
      for (const child of scroller.children) {
        if (child.matches && child.matches(turnSelector)) {
          list.push(child);
        }
      }
      return list;
    }

    function countFolded(scroller) {
      let count = 0;
      for (const el of getTurns(scroller)) {
        if (el.classList.contains(FOLD_CLASS)) count++;
      }
      return count;
    }

    function scheduleBadgeUpdate() {
      if (!HAS_CHROME_EXT || !enableExtBadge) return;
      clearTimeout(badgeTimer);
      badgeTimer = setTimeout(() => {
        const foldedCount = countFolded(activeScroller);
        if (foldedCount === lastFoldedCount && enabled) return;
        lastFoldedCount = foldedCount;
        try {
          chrome.runtime.sendMessage({ type: 'BADGE', enabled, foldedCount });
        } catch {
          // Ignore if extension context is invalidated.
        }
      }, 150);
    }

    function foldTurn(el, measuredHeight) {
      if (el.classList.contains(FOLD_CLASS)) {
        scheduleDehydrate(el);
        return;
      }
      const h = measuredHeight && measuredHeight >= 20 ? measuredHeight : el.getBoundingClientRect().height;
      if (!h || h < 20) return;
      const px = `${Math.round(h)}px`;
      el.style.height = px;
      el.style.minHeight = px;
      el.classList.add(FOLD_CLASS);
      scheduleDehydrate(el);
    }

    function unfoldTurn(el, forceHook = false) {
      cancelDehydrate(el);
      if (el.dataset) delete el.dataset.gemDehydrateDone;
      const wasFolded = el.classList.contains(FOLD_CLASS);
      if (wasFolded) {
        el.classList.remove(FOLD_CLASS);
        el.style.height = '';
        el.style.minHeight = '';
      }
      if (onRehydrate) onRehydrate(el, true);
      const firstView = !unfoldedSeen.has(el);
      if (firstView) unfoldedSeen.add(el);
      if (wasFolded || firstView || forceHook) {
        attachBlocksInTurn(el);
        if (onUnfold) onUnfold(el);
      }
    }

    function protectTailTurns(scroller) {
      const turns = getTurns(scroller);
      const tailStart = Math.max(0, turns.length - keepTailTurns);
      for (let i = tailStart; i < turns.length; i++) {
        unfoldTurn(turns[i]);
      }
    }

    const isCoarsePointer =
      typeof window.matchMedia === 'function' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    let maxViewportHeight = window.innerHeight || 0;
    let skippedFoldForKeyboard = false;

    function isKeyboardEditing() {
      // Only defer folding on touch devices when a soft keyboard visibly shrinks the viewport.
      if (!isCoarsePointer) return false;
      const ae = document.activeElement;
      if (!ae || (ae.tagName !== 'TEXTAREA' && ae.tagName !== 'INPUT' && !ae.isContentEditable)) {
        return false;
      }
      const curInner = window.innerHeight || 0;
      if (curInner > maxViewportHeight) maxViewportHeight = curInner;
      const vvH = window.visualViewport ? window.visualViewport.height : curInner;
      return maxViewportHeight > 0 && vvH < maxViewportHeight * 0.85;
    }

    function syncWindowImmediate(scroller) {
      if (!enabled || !scroller) return;
      const sr = scroller.getBoundingClientRect();
      if (sr.height <= 0) return;
      const skipNewFold = isKeyboardEditing();
      const margin = parseInt(preloadMargin, 10) || 1500;
      const winTop = sr.top - margin;
      const winBottom = sr.bottom + margin;
      const turns = getTurns(scroller);
      const tailStart = Math.max(0, turns.length - keepTailTurns);

      const plan = turns.map((el, i) => {
        if (i >= tailStart) return { el, fold: false, h: 0 };
        const r = el.getBoundingClientRect();
        const inView = r.bottom >= winTop && r.top <= winBottom;
        return { el, fold: !inView, h: r.height };
      });
      for (const item of plan) {
        if (item.fold) {
          if (skipNewFold) {
            skippedFoldForKeyboard = true;
          } else {
            foldTurn(item.el, item.h);
          }
        } else {
          unfoldTurn(item.el);
        }
      }
    }

    function observeAllTurns(scroller) {
      if (!scroller) return;
      const turns = getTurns(scroller);
      if (navBar) navBar.update(scroller, turns);
      if (!io) return;
      for (const turn of turns) {
        if (!observed.has(turn)) {
          observed.add(turn);
          io.observe(turn);
        }
      }
      syncWindowImmediate(scroller);
    }

    function stopObservers(unfoldAll) {
      if (childSyncTimer) {
        clearTimeout(childSyncTimer);
        childSyncTimer = null;
      }
      if (blockSyncTimer) {
        clearTimeout(blockSyncTimer);
        blockSyncTimer = null;
      }
      for (const tid of dehydrateTimers.values()) clearTimeout(tid);
      dehydrateTimers.clear();
      pendingBlockContainers.clear();
      for (const mo of containerObservers.values()) mo.disconnect();
      containerObservers.clear();
      if (blockIO) {
        blockIO.disconnect();
        blockIO = null;
      }
      if (io) {
        io.disconnect();
        io = null;
      }
      if (childObserver) {
        childObserver.disconnect();
        childObserver = null;
      }
      if (unfoldAll) {
        for (const b of Array.from(foldedBlocks)) unfoldBlock(b);
        if (activeScroller) {
          for (const turn of getTurns(activeScroller)) {
            unfoldTurn(turn);
          }
        }
      }
      foldedBlocks.clear();
      observed = new WeakSet();
      observedBlocks = new WeakSet();
      observedContainers = new WeakSet();
      observedLists = new WeakSet();
      unfoldedSeen = new WeakSet();
    }

    function detachScroller() {
      stopObservers(true);
      if (navBar) navBar.update(null, []);
      activeScroller = null;
      lastFoldedCount = -1;
      lastScrollerWidth = 0;
    }

    function attachScroller(scroller) {
      if (!scroller || scroller === activeScroller) return;
      detachScroller();
      activeScroller = scroller;
      lastScrollerWidth = Math.round(scroller.getBoundingClientRect().width) || 0;
      ensureFoldCss(turnSelector);
      if (onBeforeAttach) onBeforeAttach(scroller);
      if (!enabled) {
        scheduleBadgeUpdate();
        return;
      }

      if (blockContainerSelector) {
        blockIO = new IntersectionObserver(
          (entries) => {
            if (!enabled || !activeScroller) return;
            for (const entry of entries) {
              const el = entry.target;
              if (!el.isConnected) continue;
              if (el.closest(`.${FOLD_CLASS}`)) continue;
              const c = el.closest(blockContainerSelector);
              const isTail = c && tailBlockMap.get(c)?.has(el);
              if (entry.isIntersecting || isTail) {
                unfoldBlock(el);
              } else {
                foldBlock(el, entry.boundingClientRect.height);
              }
            }
          },
          { root: scroller, rootMargin: preloadMargin, threshold: 0 }
        );
      }

      io = new IntersectionObserver(
        (entries) => {
          if (!enabled || !activeScroller) return;
          const skipNewFold = isKeyboardEditing();
          const turns = getTurns(activeScroller);
          const tailSet = new Set(turns.slice(Math.max(0, turns.length - keepTailTurns)));
          for (const entry of entries) {
            const el = entry.target;
            if (entry.isIntersecting || tailSet.has(el)) {
              unfoldTurn(el);
            } else if (skipNewFold) {
              skippedFoldForKeyboard = true;
            } else {
              foldTurn(el, entry.boundingClientRect.height);
            }
          }
          scheduleBadgeUpdate();
        },
        { root: scroller, rootMargin: preloadMargin, threshold: 0 }
      );

      childObserver = new MutationObserver(() => {
        if (!enabled || !activeScroller || childSyncTimer) return;
        childSyncTimer = setTimeout(() => {
          childSyncTimer = null;
          if (enabled && activeScroller && activeScroller.isConnected) {
            observeAllTurns(activeScroller);
            scheduleBadgeUpdate();
          }
        }, 100);
      });
      childObserver.observe(scroller, { childList: true, subtree: false });

      observeAllTurns(scroller);
      scheduleBadgeUpdate();
    }

    function syncScroller() {
      ensureFoldCss(turnSelector);
      if (onBeforeAttach) onBeforeAttach(null);
      const scroller = document.querySelector(scrollerSelector);
      if (!scroller) {
        if (activeScroller) detachScroller();
        scheduleBadgeUpdate();
        return;
      }
      if (scroller !== activeScroller || (enabled && !io)) {
        attachScroller(scroller);
      }
    }

    function scheduleSync() {
      if (routeTimer) return;
      routeTimer = setTimeout(() => {
        routeTimer = null;
        syncScroller();
      }, 250);
    }

    let tailTick = 0;
    let resizeSyncTimer = null;
    let fullscreenFollowTimer = null;
    let lastScrollerWidth = 0;
    const tailPollState = new WeakMap();

    const iv = setInterval(() => {
      if (document.hidden) return;
      if (!activeScroller || !activeScroller.isConnected) {
        syncScroller();
        return;
      }
      if (navBar) navBar.syncPosition();
      tailTick++;
      if (tailTick % 10 === 0) pruneDisconnectedState();
      const turns = getTurns(activeScroller);
      if (turns.length === 0) return;
      const tailStart = Math.max(0, turns.length - keepTailTurns);
      if (enabled && onDehydrate && dehydrateDelayMs) {
        for (let i = 0; i < tailStart; i++) {
          const t = turns[i];
          if (t.classList.contains(FOLD_CLASS) && !t.dataset.gemDehydrateDone && !dehydrateTimers.has(t)) {
            scheduleDehydrate(t);
          }
        }
      }
      if (enabled && blockContainerSelector) {
        for (let i = tailStart; i < turns.length; i++) {
          attachBlocksInTurn(turns[i]);
        }
      }
      if (tailTick % 2 === 0 && pollTailForUnfold && onUnfold) {
        if (document.querySelector('button[aria-label*="Stop"], button[aria-label*="停止"], .stop-icon')) {
          return;
        }
        for (let i = tailStart; i < turns.length; i++) {
          const t = turns[i];
          const md = t.querySelector('div.markdown.markdown-main-panel');
          const sig = `${md ? md.childElementCount : t.childElementCount}:${t.querySelectorAll('img:not(.katex-svg):not([data-gem-img-checked="1"])').length}`;
          if (tailPollState.get(t) === sig) continue;
          tailPollState.set(t, sig);
          onUnfold(t);
        }
      }
    }, 900);

    function setVirtualizerEnabled(nextEnabled) {
      if (enabled === Boolean(nextEnabled)) return enabled;
      enabled = Boolean(nextEnabled);
      if (enabled) {
        const scroller = document.querySelector(scrollerSelector);
        if (scroller) {
          activeScroller = null;
          attachScroller(scroller);
        }
      } else {
        stopObservers(true);
      }
      lastFoldedCount = -1;
      if (navBar) navBar.setEnabled(enabled);
      scheduleBadgeUpdate();
      return enabled;
    }

    function toggleVirtualizer() {
      const next = setVirtualizerEnabled(!enabled);
      if (onToggleCallback) onToggleCallback(next);
      return next;
    }

    function handleBeforePrint() {
      for (const b of Array.from(foldedBlocks)) unfoldBlock(b);
      if (onRehydrate && activeScroller) {
        for (const turn of getTurns(activeScroller)) {
          cancelDehydrate(turn);
          onRehydrate(turn, false);
        }
      }
    }

    function onViewportOrFocusChange() {
      if (!enabled || !activeScroller) return;
      const curW = Math.round(activeScroller.getBoundingClientRect().width);
      if (curW > 0 && lastScrollerWidth > 0 && Math.abs(curW - lastScrollerWidth) > 32) {
        maxViewportHeight = window.innerHeight || 0;
        // Reflow unfolded-turn folded blocks whose height was cached at the previous width.
        for (const b of Array.from(foldedBlocks)) {
          if (b.isConnected && !b.closest(`.${FOLD_CLASS}`)) {
            unfoldBlock(b);
          }
        }
      }
      if (curW > 0) lastScrollerWidth = curW;
      syncWindowImmediate(activeScroller);
      if (navBar) navBar.update(activeScroller, getTurns(activeScroller));
    }

    function scheduleViewportSync() {
      clearTimeout(resizeSyncTimer);
      resizeSyncTimer = setTimeout(() => {
        resizeSyncTimer = null;
        onViewportOrFocusChange();
      }, 180);
    }

    function onFullscreenChange() {
      maxViewportHeight = window.innerHeight || 0;
      onViewportOrFocusChange();
      clearTimeout(fullscreenFollowTimer);
      fullscreenFollowTimer = setTimeout(() => {
        fullscreenFollowTimer = null;
        onViewportOrFocusChange();
      }, 550);
    }

    function onFocusOut(e) {
      if (!enabled || !activeScroller || !skippedFoldForKeyboard) return;
      const t = e && e.target;
      if (!(t instanceof Element)) return;
      if (t.tagName !== 'TEXTAREA' && t.tagName !== 'INPUT' && !t.isContentEditable) return;
      skippedFoldForKeyboard = false;
      scheduleViewportSync();
    }

    window.addEventListener('popstate', scheduleSync);
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('resize', scheduleViewportSync, { passive: true });
    document.addEventListener('fullscreenchange', onFullscreenChange, true);
    document.addEventListener('focusout', onFocusOut, true);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', scheduleViewportSync);
    }

    let onRuntimeMessage = null;
    if (HAS_CHROME_EXT && enableExtBadge) {
      onRuntimeMessage = (msg, _sender, sendResponse) => {
        if (!msg) return;
        if (msg.type === 'TOGGLE') {
          toggleVirtualizer();
          sendResponse({ enabled, foldedCount: countFolded(activeScroller) });
          return;
        }
        if (msg.type === 'STATUS') {
          sendResponse({ enabled, foldedCount: countFolded(activeScroller) });
        }
      };
      chrome.runtime.onMessage.addListener(onRuntimeMessage);
    }

    cleanups.push(() => {
      clearInterval(iv);
      clearTimeout(routeTimer);
      clearTimeout(badgeTimer);
      clearTimeout(resizeSyncTimer);
      clearTimeout(fullscreenFollowTimer);
      window.removeEventListener('popstate', scheduleSync);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('resize', scheduleViewportSync);
      document.removeEventListener('fullscreenchange', onFullscreenChange, true);
      document.removeEventListener('focusout', onFocusOut, true);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener('resize', scheduleViewportSync);
      }
      if (onRuntimeMessage && HAS_CHROME_EXT && chrome.runtime.onMessage.removeListener) {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      }
      if (navBar) navBar.destroy();
      detachScroller();
    });

    syncScroller();

    return {
      toggle: toggleVirtualizer,
      setEnabled: setVirtualizerEnabled,
    };
  }

  // __GEM_USERSCRIPT_STREAM_BOOST__

  function initGeminiOptimizer() {
    const WIDE_STYLE_ID = '__gem-wide-style';

    const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const GEMINI_KATEX_MACROS = {
      '\\label': { tokens: [{ text: '\\relax' }], numArgs: 1 },
      '\u00b7': '\\TextOrMath{\u22c5}{\\cdotp}',
    };

    if (CONFIG.incrementalStreamRender && typeof installGeminiStreamOptimizer === 'function') {
      const stopStreamBoost = installGeminiStreamOptimizer(pageWin);
      if (typeof stopStreamBoost === 'function') cleanups.push(stopStreamBoost);
    }
    if (CONFIG.composerMarkdownFormat && typeof installGeminiComposerMarkdown === 'function') {
      const stopComposerMd = installGeminiComposerMarkdown(pageWin);
      if (typeof stopComposerMd === 'function') cleanups.push(stopComposerMd);
    }

    function buildWideCss() {
      const colWidth = `min(${CONFIG.contentMaxWidth}, calc(100% - ${CONFIG.contentSidePadding}))`;
      const inputCss = CONFIG.inputMaxWidth
        ? `
          div.input-area-container {
            max-width: min(${CONFIG.inputMaxWidth}, 100%) !important;
            width: 100% !important;
          }
        `
        : '';
      return `
        div#chat-history,
        input-container {
          contain: style !important;
        }
        div.ql-editor.textarea {
          contain: layout style !important;
        }
        deep-research-immersive-panel,
        immersive-panel,
        code-immersive-panel,
        genui-sandbox {
          contain: layout style !important;
        }
        deep-research-source-lists,
        thinking-panel {
          content-visibility: auto;
          contain-intrinsic-size: auto 300px;
        }
        infinite-scroller.chat-history {
          contain: layout style !important;
        }
        div.markdown.markdown-main-panel {
          contain: layout style !important;
        }
        user-query,
        div.response-container-header,
        div.response-footer,
        div.response-container-footer,
        model-response-disclaimers,
        thinking-overlay,
        div.model-response-label-announcer,
        div.markdown.markdown-main-panel > * {
          max-width: ${colWidth} !important;
        }
        div.markdown.markdown-main-panel > * p,
        div.markdown.markdown-main-panel > * div.math-block {
          max-width: 100% !important;
        }
        span.user-query-bubble-with-background {
          max-width: ${CONFIG.userBubbleMaxWidth} !important;
        }
        ${inputCss}
        div.math-block {
          max-width: 100% !important;
          overflow-x: auto !important;
          overflow-y: hidden !important;
          -webkit-overflow-scrolling: touch !important;
          touch-action: pan-x pan-y !important;
          padding: 6px 0 !important;
        }
        div.math-block > span.katex-display {
          overflow: visible !important;
          padding: 6px 0 !important;
        }
        div.markdown.markdown-main-panel > div.horizontal-scroll-wrapper {
          padding-left: 0 !important;
          padding-right: 0 !important;
          margin-left: auto !important;
          margin-right: auto !important;
        }
        div.markdown.markdown-main-panel div.horizontal-scroll-wrapper {
          padding-left: 0 !important;
          padding-right: 0 !important;
        }
        div.markdown.markdown-main-panel table {
          width: 100% !important;
          max-width: 100% !important;
        }
        div.markdown.markdown-main-panel th,
        div.markdown.markdown-main-panel td {
          max-width: none !important;
          min-width: 80px !important;
        }
        @media (max-width: 768px) {
          user-query,
          div.response-container-header,
          div.response-footer,
          div.response-container-footer,
          model-response-disclaimers,
          thinking-overlay,
          div.model-response-label-announcer,
          div.markdown.markdown-main-panel > * {
            max-width: 100% !important;
          }
          span.user-query-bubble-with-background {
            max-width: min(92%, 600px) !important;
          }
          div.markdown.markdown-main-panel th,
          div.markdown.markdown-main-panel td {
            min-width: auto !important;
          }
        }
        ${KATEX_SELECTION_CSS}
        ${KATEX_DISPLAY_TAG_CSS}
        ${USER_MD_CSS}
      `;
    }

    let userMathRetryTimer = null;
    let userMathRetryCount = 0;

    function retryPendingGeminiUserMath() {
      if (userMathRetryTimer || userMathRetryCount >= 30) return;
      userMathRetryCount++;
      userMathRetryTimer = setTimeout(() => {
        userMathRetryTimer = null;
        const pendingHosts = document.querySelectorAll('.__gem-user-md [data-gem-dehydrated="1"]');
        if (!pendingHosts.length) {
          userMathRetryCount = 0;
          return;
        }
        const roots = new Set();
        for (const m of pendingHosts) {
          const host = m.closest('.__gem-user-md');
          if (host) roots.add(host);
        }
        for (const host of roots) {
          host.dispatchEvent(new CustomEvent('__gem-rehydrate-math', { bubbles: true }));
          markTaggedKatex(host);
        }
        if (document.querySelector('.__gem-user-md [data-gem-dehydrated="1"]')) {
          retryPendingGeminiUserMath();
        }
      }, 500);
    }

    cleanups.push(() => {
      if (userMathRetryTimer) {
        clearTimeout(userMathRetryTimer);
        userMathRetryTimer = null;
      }
      for (const el of document.querySelectorAll('.__gem-user-md')) el.remove();
      for (const el of document.querySelectorAll('.__gem-user-md-active')) {
        el.classList.remove('__gem-user-md-active');
        delete el.dataset.gemUserMdSig;
      }
    });

    function extractGeminiQueryText(qt) {
      const chips = [];
      const lines = qt.querySelectorAll(':scope > p.query-text-line');
      if (!lines.length) return { text: '', chips };
      const outLines = [];
      for (const lineEl of lines) {
        let s = '';
        const walk = (node) => {
          if (node.nodeType === 3) {
            s += node.nodeValue || '';
            return;
          }
          if (node.nodeType !== 1) return;
          if (node.matches('[data-at-mention-chip="true"], .query-mention-chip')) {
            const idx = chips.length;
            chips.push(node);
            s += `\uE000GEMCHIP${idx}\uE001`;
            return;
          }
          if (node.tagName === 'BR') {
            s += '\n';
            return;
          }
          for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
        };
        walk(lineEl);
        outLines.push(s);
      }
      return { text: outLines.join('\n'), chips };
    }

    function renderGeminiUserBubble(qt) {
      if (!CONFIG.renderUserBubbleMarkdown || !qt || !qt.isConnected) return;
      if (qt.closest(`.${FOLD_CLASS}`)) return;
      const { text, chips } = extractGeminiQueryText(qt);
      const sig = hashString32(text);
      if (qt.dataset.gemUserMdSig === sig) return;
      qt.dataset.gemUserMdSig = sig;

      const existing = qt.querySelector(':scope > .__gem-user-md');
      if (!hasRichUserSyntax(text)) {
        if (existing) existing.remove();
        qt.classList.remove('__gem-user-md-active');
        return;
      }

      const wrapper = existing || document.createElement('div');
      wrapper.className = '__gem-user-md';
      let hasMath = false;
      const frag = buildUserMarkdownFragment(text, {
        chips,
        createMathNode(tex, isDisplay) {
          hasMath = true;
          const el = document.createElement(isDisplay ? 'div' : 'span');
          el.className = isDisplay ? 'math-block' : 'math-inline';
          el.setAttribute('data-math', tex);
          el.dataset.gemDehydrated = '1';
          el.textContent = isDisplay ? `$$${tex}$$` : `$${tex}$`;
          return el;
        },
      });
      wrapper.replaceChildren(frag);
      if (!existing) qt.appendChild(wrapper);
      qt.classList.add('__gem-user-md-active');

      if (hasMath) {
        wrapper.dispatchEvent(new CustomEvent('__gem-rehydrate-math', { bubbles: true }));
        const remaining = wrapper.querySelectorAll('[data-gem-dehydrated="1"]');
        if (remaining.length) {
          const katexObj = (pageWin && pageWin.katex) || globalThis.katex;
          if (katexObj && typeof katexObj.render === 'function') {
            for (const m of remaining) {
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
                  // Keep fallback text if KaTeX throws.
                }
              }
              delete m.dataset.gemDehydrated;
            }
          } else {
            retryPendingGeminiUserMath();
          }
        }
        markTaggedKatex(wrapper);
      }
    }

    function renderGeminiUserBubblesIn(root) {
      if (!CONFIG.renderUserBubbleMarkdown || !root) return;
      const qts = root.querySelectorAll('user-query div.query-text');
      for (const qt of qts) renderGeminiUserBubble(qt);
    }

    function centerImageElement(img) {
      if (!CONFIG.centerImages || !img || !img.isConnected) return;
      if (img.dataset.gemImgChecked === '1') return;
      if (img.closest('.katex') || (img.getAttribute('src') || '').startsWith('data:image/svg+xml')) {
        img.dataset.gemImgChecked = '1';
        return;
      }
      if (!img.complete || img.clientWidth === 0) return;
      img.dataset.gemImgChecked = '1';
      if (img.clientWidth < 150 && img.naturalWidth < 150) return;

      let target = img;
      while (target.parentElement) {
        const p = target.parentElement;
        if (p.matches('div.markdown, model-response, div.conversation-container, infinite-scroller')) {
          break;
        }
        if (p.querySelectorAll('p').length > 0) break;
        const pStyle = getComputedStyle(p);
        if (pStyle.display === 'inline' || p.clientWidth <= target.clientWidth + 24) {
          target = p;
        } else {
          break;
        }
      }

      const parent = target.parentElement;
      if (!parent || target.clientWidth < 150 || parent.clientWidth - target.clientWidth < 40) {
        return;
      }
      if (getComputedStyle(target).display === 'inline') {
        target.style.display = 'block';
      }
      target.style.marginLeft = 'auto';
      target.style.marginRight = 'auto';
      target.style.alignSelf = 'center';
    }

    function centerTurnImages(turn) {
      if (!CONFIG.centerImages || !turn) return;
      for (const img of turn.querySelectorAll('model-response img:not(.katex-svg):not([data-gem-img-checked="1"])')) {
        if (img.complete) {
          centerImageElement(img);
        } else if (img.dataset.gemImgBound !== '1') {
          img.dataset.gemImgBound = '1';
          img.addEventListener('load', () => centerImageElement(img), { once: true });
        }
      }
    }

    function dehydrateTurnMath(turn) {
      if (!CONFIG.dehydrateFoldedMath || !turn) return;
      const targets = [];
      if (turn.matches && turn.matches('.math-inline[data-math], .math-block[data-math]')) {
        targets.push(turn);
      }
      for (const m of turn.querySelectorAll('.math-inline[data-math], .math-block[data-math]')) {
        targets.push(m);
      }
      for (const m of targets) {
        if (!m.firstChild || m.dataset.gemDehydrated === '1') continue;
        if (m.querySelector('response-element, source-footnote, a, button')) continue;
        m.dataset.gemDehydrated = '1';
        m.textContent = '';
      }
      turn.dataset.gemDehydrateDone = '1';
    }

    function rehydrateTurnMath(turn, skipFoldedBlocks = false) {
      if (!turn) return;
      if (turn.dataset) delete turn.dataset.gemDehydrateDone;
      const hasDehydrated =
        (turn.getAttribute && turn.getAttribute('data-gem-dehydrated') === '1') ||
        Boolean(turn.querySelector('[data-gem-dehydrated="1"]'));
      if (!hasDehydrated) return;
      if (skipFoldedBlocks) turn.setAttribute('data-gem-skip-folded', '1');
      try {
        turn.dispatchEvent(new CustomEvent('__gem-rehydrate-math', { bubbles: true }));
      } finally {
        if (skipFoldedBlocks) turn.removeAttribute('data-gem-skip-folded');
      }
      let remaining = [];
      if (turn.getAttribute && turn.getAttribute('data-gem-dehydrated') === '1') {
        remaining.push(turn);
      }
      for (const m of turn.querySelectorAll('[data-gem-dehydrated="1"]')) {
        remaining.push(m);
      }
      if (skipFoldedBlocks) {
        remaining = remaining.filter((m) => !m.closest(`.${BLOCK_FOLD_CLASS}, .${LI_FOLD_CLASS}`));
      }
      if (!remaining.length) return;
      const katexObj = (pageWin && pageWin.katex) || globalThis.katex;
      for (const m of remaining) {
        const tex = m.getAttribute('data-math');
        if (tex !== null && katexObj && typeof katexObj.render === 'function') {
          try {
            katexObj.render(tex, m, {
              displayMode: m.classList.contains('math-block'),
              output: 'htmlAndMathml',
              throwOnError: false,
              errorColor: 'currentColor',
              macros: GEMINI_KATEX_MACROS,
            });
          } catch {
            // Leave fallback shell if KaTeX render fails.
          }
        }
        delete m.dataset.gemDehydrated;
      }
    }

    const panelVirtualizer = createTurnVirtualizer({
      scrollerSelector: 'deep-research-immersive-panel > div.container',
      turnSelector: 'response-container',
      keepTailTurns: 1,
      preloadMargin: CONFIG.preloadMargin,
      showNavBar: false,
      enableExtBadge: false,
      onBeforeAttach: () => {
        ensureStyleTag(WIDE_STYLE_ID, buildWideCss());
        markTaggedKatex(document);
      },
      onUnfold: (turn) => {
        centerTurnImages(turn);
        markTaggedKatex(turn);
      },
      dehydrateDelayMs: CONFIG.dehydrateFoldedMath ? 4000 : 0,
      onDehydrate: dehydrateTurnMath,
      onRehydrate: (turn, skipFoldedBlocks = true) => {
        rehydrateTurnMath(turn, skipFoldedBlocks);
        markTaggedKatex(turn);
      },
      blockContainerSelector: CONFIG.streamContentVisibility ? 'div.markdown.markdown-main-panel' : null,
      keepTailBlocks: CONFIG.keepTailBlocks,
    });

    const virtualizer = createTurnVirtualizer({
      scrollerSelector: '#chat-history > infinite-scroller.chat-history, infinite-scroller.chat-history',
      turnSelector: 'div.conversation-container',
      keepTailTurns: CONFIG.keepTailTurns,
      preloadMargin: CONFIG.preloadMargin,
      onToggleCallback: (nextEnabled) => panelVirtualizer.setEnabled(nextEnabled),
      onBeforeAttach: () => {
        ensureStyleTag(WIDE_STYLE_ID, buildWideCss());
        markTaggedKatex(document);
        renderGeminiUserBubblesIn(document);
      },
      onUnfold: (turn) => {
        renderGeminiUserBubblesIn(turn);
        centerTurnImages(turn);
        markTaggedKatex(turn);
      },
      dehydrateDelayMs: CONFIG.dehydrateFoldedMath ? 4000 : 0,
      onDehydrate: dehydrateTurnMath,
      onRehydrate: (turn, skipFoldedBlocks = true) => {
        renderGeminiUserBubblesIn(turn);
        rehydrateTurnMath(turn, skipFoldedBlocks);
        markTaggedKatex(turn);
      },
      pollTailForUnfold: CONFIG.centerImages || CONFIG.renderUserBubbleMarkdown,
      enableLoadAll: true,
      blockContainerSelector: CONFIG.streamContentVisibility
        ? 'div.markdown.markdown-main-panel, user-query div.query-text:not(.__gem-user-md-active), user-query div.__gem-user-md'
        : null,
      keepTailBlocks: CONFIG.keepTailBlocks,
      getTurnPreview(turn) {
        const promptEl =
          turn.querySelector('user-query .query-text, user-query span.user-query-bubble-with-background, user-query p') ||
          turn.querySelector('user-query');
        const replyEl =
          turn.querySelector('model-response div.markdown.markdown-main-panel') || turn.querySelector('model-response');
        return {
          title: extractCleanText(promptEl, 120, /^(?:你說：|You said:)\s*/i),
          snippet: extractCleanText(replyEl, 180),
        };
      },
    });

    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('切換：自動折疊 / 全部展開', () => virtualizer.toggle());
    }
  }

  function initNotebookOptimizer() {
    const NB_STYLE_ID = '__gem-nb-math-style';
    const NB_STAGE_ID = '__gem-nb-math-stage';
    const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    let stageEl = null;
    let katexRetryTimer = null;
    let katexRetryCount = 0;
    let pendingKatexScan = null;

    function getStageEl() {
      if (stageEl && stageEl.isConnected) return stageEl;
      stageEl = document.getElementById(NB_STAGE_ID);
      if (!stageEl) {
        stageEl = document.createElement('span');
        stageEl.id = NB_STAGE_ID;
        stageEl.hidden = true;
        stageEl.dataset.gemKatex = '1';
        stageEl.style.cssText = 'display:none !important;';
        (document.body || document.documentElement).appendChild(stageEl);
      }
      return stageEl;
    }

    cleanups.push(() => {
      if (katexRetryTimer) {
        clearTimeout(katexRetryTimer);
        katexRetryTimer = null;
      }
      if (stageEl && stageEl.parentNode) {
        stageEl.remove();
        stageEl = null;
      }
    });

    function scheduleKatexRetry() {
      if (!pendingKatexScan || katexRetryTimer || katexRetryCount >= 30) return;
      katexRetryCount++;
      katexRetryTimer = setTimeout(() => {
        katexRetryTimer = null;
        if (pendingKatexScan) pendingKatexScan();
      }, 500);
    }

    function renderNotebookKatex(tex, target, displayMode) {
      target.dataset.math = tex;
      if (displayMode) target.dataset.mathBlock = 'true';
      else delete target.dataset.mathBlock;

      const directKatex =
        (pageWin && pageWin.katex && typeof pageWin.katex.render === 'function' && pageWin.katex) ||
        (globalThis.katex && typeof globalThis.katex.render === 'function' && globalThis.katex);
      if (directKatex) {
        const opts = { displayMode, throwOnError: false, output: 'html' };
        try {
          directKatex.render(tex, target, opts);
        } catch {
          target.textContent = '';
        }
        if (
          (!target.childNodes.length || (target.querySelector && target.querySelector('.katex-error'))) &&
          typeof gemRepairFailedKatexTex === 'function'
        ) {
          const repaired = gemRepairFailedKatexTex(tex);
          if (repaired && repaired !== tex) {
            const probe = document.createElement(target.tagName || 'span');
            try {
              directKatex.render(repaired, probe, opts);
            } catch {
              // Keep original output if repair fails.
            }
            if (probe.childNodes.length > 0 && (!probe.querySelector || !probe.querySelector('.katex-error'))) {
              target.textContent = '';
              while (probe.firstChild) target.appendChild(probe.firstChild);
            }
          }
        }
        return target.childNodes.length > 0 && (!target.querySelector || !target.querySelector('.katex-error'))
          ? 'ok'
          : 'error';
      }

      const stage = getStageEl();
      delete target.dataset.gemNbRendered;
      stage.appendChild(target);
      try {
        target.dispatchEvent(new CustomEvent('__gem-nb-render-math', { bubbles: true }));
      } finally {
        if (target.parentNode === stage) stage.removeChild(target);
      }
      const rendered = target.dataset.gemNbRendered === '1';
      delete target.dataset.gemNbRendered;
      if (!rendered) {
        scheduleKatexRetry();
        return 'unavailable';
      }
      return target.childNodes.length > 0 && (!target.querySelector || !target.querySelector('.katex-error'))
        ? 'ok'
        : 'error';
    }

    function ensureNbStyle() {
      const colWidth = `min(${CONFIG.contentMaxWidth}, 100%)`;
      ensureStyleTag(
        NB_STYLE_ID,
        `
          .chat-panel-content .chat-message-pair,
          body.luminous-ui .chat-panel-content .chat-message-pair {
            max-inline-size: ${colWidth} !important;
          }
          @media (max-width: 768px) {
            .chat-panel-content .chat-message-pair,
            body.luminous-ui .chat-panel-content .chat-message-pair {
              max-inline-size: 100% !important;
            }
          }
          bdi.math-element.display-math.__gem-nb-display,
          .gem-nb-math-block {
            display: block !important;
            text-align: center !important;
            direction: ltr !important;
            unicode-bidi: isolate !important;
            margin: 12px 0 !important;
            padding: 8px 0 !important;
            max-width: 100% !important;
            overflow-x: auto !important;
            overflow-y: hidden !important;
            -webkit-overflow-scrolling: touch !important;
            touch-action: pan-x pan-y !important;
          }
          bdi.math-element.display-math .katex-display,
          .gem-nb-math-block .katex-display {
            overflow: visible !important;
            padding: 6px 0 !important;
          }
          ${KATEX_SELECTION_CSS}
          ${KATEX_DISPLAY_TAG_CSS}
          ${USER_MD_CSS}
        `
      );
    }

    cleanups.push(() => {
      for (const el of document.querySelectorAll('.__gem-user-md')) el.remove();
      for (const el of document.querySelectorAll('.__gem-user-md-active')) {
        el.classList.remove('__gem-user-md-active');
        delete el.dataset.gemUserMdSig;
      }
    });

    function extractNbUserBubbleText(host) {
      const parts = [];
      for (const child of host.childNodes) {
        if (child.nodeType === 1 && (child.classList.contains('__gem-user-md') || child.classList.contains('cdk-visually-hidden'))) {
          continue;
        }
        if (child.nodeType === 3) {
          parts.push(child.nodeValue || '');
        } else if (child.nodeType === 1) {
          const ps = child.querySelectorAll ? child.querySelectorAll('p') : [];
          if (ps.length > 0) {
            parts.push(Array.from(ps).map((p) => p.textContent || '').join('\n'));
          } else {
            parts.push(child.textContent || '');
          }
        }
      }
      return parts.join('\n').replace(/^\n+|\n+$/g, '');
    }

    function renderNbUserBubble(host) {
      if (!CONFIG.renderUserBubbleMarkdown || !host || !host.isConnected) return;
      if (host.closest(`.${FOLD_CLASS}`)) return;
      const text = extractNbUserBubbleText(host);
      const sig = hashString32(text);
      if (host.dataset.gemUserMdSig === sig) return;

      const existing = host.querySelector(':scope > .__gem-user-md');
      if (!hasRichUserSyntax(text)) {
        host.dataset.gemUserMdSig = sig;
        if (existing) existing.remove();
        host.classList.remove('__gem-user-md-active');
        return;
      }

      let unavailable = false;
      const wrapper = existing || document.createElement('div');
      wrapper.className = '__gem-user-md';
      wrapper.dataset.gemKatex = '1';
      const frag = buildUserMarkdownFragment(text, {
        createMathNode(tex, isDisplay) {
          const bdi = document.createElement('bdi');
          bdi.dir = 'ltr';
          bdi.className = isDisplay ? 'math-element display-math gem-nb-math-block' : 'math-element';
          bdi.dataset.gemKatex = '1';
          const inner = document.createElement('span');
          const status = renderNotebookKatex(tex, inner, isDisplay);
          if (status === 'unavailable') {
            unavailable = true;
            inner.textContent = isDisplay ? `$$${tex}$$` : `$${tex}$`;
          } else if (status !== 'ok') {
            inner.textContent = isDisplay ? `$$${tex}$$` : `$${tex}$`;
          } else {
            markTaggedKatex(inner);
          }
          bdi.appendChild(inner);
          return bdi;
        },
      });
      if (unavailable) return;
      host.dataset.gemUserMdSig = sig;
      wrapper.replaceChildren(frag);
      if (!existing) host.appendChild(wrapper);
      host.classList.add('__gem-user-md-active');
    }

    function renderNbUserBubblesIn(root) {
      if (!CONFIG.renderUserBubbleMarkdown || !root) return;
      const cards = root.querySelectorAll('.from-user-message-inner-content');
      if (cards.length > 0) {
        for (const c of cards) renderNbUserBubble(c);
        return;
      }
      for (const c of root.querySelectorAll('.from-user-message-card-content')) {
        renderNbUserBubble(c);
      }
    }

    function normalizeTex(tex) {
      let t = tex.trim();
      t = t.replace(/\\text\{([^{}]*)\}/g, (_m, inner) => {
        const fixed = inner.replace(/\\\$((?:(?!\\\$).)+?)\\\$/g, (_m2, g) => `$${g}$`);
        return `\\text{${fixed}}`;
      });
      t = t.replace(/\\__\s*__/g, '\\\\ ');
      if (/\\begin\{(?:cases|aligned|align\*?|matrix|pmatrix|bmatrix|vmatrix|array|split|gather\*?)\}/.test(t)) {
        t = t.replace(/(?<!\\)\\\s+(?=[^\s])/g, '\\\\ ');
      }
      return t;
    }

    function hideNode(node) {
      if (node.nodeType === 3) {
        node.nodeValue = '';
      } else if (node.nodeType === 1) {
        node.style.display = 'none';
        node.dataset.gemConsumed = '1';
      }
    }

    function setNodeText(node, text) {
      if (node.nodeType === 3) {
        node.nodeValue = text;
      } else {
        node.textContent = text;
      }
    }

    function isInlineCandidate(node) {
      if (node.nodeType === 3) return node.nodeValue.length > 0;
      if (node.nodeType !== 1) return false;
      if (node.dataset.gemConsumed === '1' || node.dataset.gemKatex === '1') return false;
      if (node.classList && node.classList.contains('code')) return false;
      const tag = node.tagName;
      if (tag !== 'SPAN' && tag !== 'I' && tag !== 'EM') return false;
      if (node.querySelector('bdi.math-element, .katex, code, pre, button')) return false;
      return true;
    }

    function renderFirstMatchInRun(run) {
      const pieces = [];
      let flat = '';
      for (const node of run) {
        const text = node.nodeType === 3 ? node.nodeValue : node.textContent;
        const kind = node.nodeType === 1 && (node.tagName === 'I' || node.tagName === 'EM') ? 'italic' : 'span';
        const start = flat.length;
        flat += text;
        pieces.push({ node, text, kind, start, end: flat.length });
      }

      const openDisp = flat.indexOf('\\[');
      const openInl = flat.indexOf('\\(');
      let openIdx = -1;
      let closeToken = '';
      let isDisplay = true;
      if (openDisp !== -1 && (openInl === -1 || openDisp <= openInl)) {
        openIdx = openDisp;
        closeToken = '\\]';
        isDisplay = true;
      } else if (openInl !== -1) {
        openIdx = openInl;
        closeToken = '\\)';
        isDisplay = false;
      }
      if (openIdx === -1) return false;
      const closeIdx = flat.indexOf(closeToken, openIdx + 2);
      if (closeIdx === -1) return false;

      let rawTex = '';
      let firstIdx = -1;
      let lastIdx = -1;
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        if (p.end <= openIdx && p.start < openIdx) continue;
        if (p.start >= closeIdx + 2) break;
        if (firstIdx === -1 && p.end > openIdx) firstIdx = i;
        if (p.start < closeIdx + 2) lastIdx = i;

        if (p.end > openIdx + 2 && p.start < closeIdx) {
          const s = Math.max(0, openIdx + 2 - p.start);
          const e = Math.min(p.text.length, closeIdx - p.start);
          const slice = p.text.slice(s, e);
          if (p.kind === 'italic' && slice.trim() !== '') {
            const prefix = openIdx + 2 <= p.start ? '_' : '';
            const suffix = closeIdx >= p.end ? '_' : '';
            rawTex += `${prefix}${slice}${suffix}`;
          } else {
            rawTex += slice;
          }
        }
      }
      if (firstIdx === -1 || lastIdx === -1) return false;

      const tex = normalizeTex(rawTex);
      if (!tex) return false;

      const bdi = document.createElement('bdi');
      bdi.dir = 'ltr';
      bdi.className = isDisplay ? 'math-element display-math gem-nb-math-block' : 'math-element';
      bdi.dataset.gemKatex = '1';
      const inner = document.createElement('span');
      const status = renderNotebookKatex(tex, inner, isDisplay);
      if (status !== 'ok') {
        return status;
      }
      bdi.appendChild(inner);
      markTaggedKatex(inner);

      const first = pieces[firstIdx];
      const last = pieces[lastIdx];
      const beforeText = first.text.slice(0, Math.max(0, openIdx - first.start));
      const afterText = last.text.slice(Math.max(0, closeIdx + 2 - last.start));
      const parent = first.node.parentNode;
      if (!parent) return false;

      if (firstIdx === lastIdx) {
        if (beforeText) {
          setNodeText(first.node, beforeText);
        } else {
          hideNode(first.node);
        }
        parent.insertBefore(bdi, first.node.nextSibling);
        if (afterText) {
          const tail = document.createElement(first.kind === 'italic' ? 'i' : 'span');
          tail.dataset.gemKatexTail = '1';
          tail.textContent = afterText;
          parent.insertBefore(tail, bdi.nextSibling);
        }
      } else {
        if (beforeText) {
          setNodeText(first.node, beforeText);
        } else {
          hideNode(first.node);
        }
        for (let i = firstIdx + 1; i < lastIdx; i++) {
          hideNode(pieces[i].node);
        }
        parent.insertBefore(bdi, last.node);
        if (afterText) {
          setNodeText(last.node, afterText);
        } else {
          hideNode(last.node);
        }
      }
      return true;
    }

    function processParagraph(para) {
      if (!para) return;
      const text = para.textContent;
      const sig = `${para.childNodes.length}:${text.length}`;
      if (para.dataset.gemMathDone === sig) return;
      if (!text.includes('\\[') && !text.includes('\\(')) {
        para.dataset.gemMathDone = sig;
        return;
      }
      ensureNbStyle();

      let changed = true;
      let unavailable = false;
      let guard = 0;
      while (changed && !unavailable && guard++ < 30) {
        changed = false;
        let run = [];
        for (const child of Array.from(para.childNodes)) {
          if (child.nodeType === 8 || (child.nodeType === 3 && child.nodeValue.length === 0)) {
            continue;
          }
          if (isInlineCandidate(child)) {
            run.push(child);
          } else {
            if (run.length > 0) {
              const res = renderFirstMatchInRun(run);
              if (res === true) {
                changed = true;
                break;
              }
              if (res === 'unavailable') {
                unavailable = true;
                break;
              }
            }
            run = [];
          }
        }
        if (!changed && !unavailable && run.length > 0) {
          const res = renderFirstMatchInRun(run);
          if (res === true) changed = true;
          else if (res === 'unavailable') unavailable = true;
        }
      }
      if (!unavailable) {
        para.dataset.gemMathDone = `${para.childNodes.length}:${para.textContent.length}`;
      }
    }

    function renderFailedBdiElements(root) {
      const bdis = root.querySelectorAll('bdi.math-element:not([data-gem-katex="1"]):not([data-gem-checked="1"])');
      for (const bdi of bdis) {
        if (bdi.querySelector('.katex')) {
          if (bdi.classList.contains('display-math') && bdi.querySelector('.katex-display')) {
            bdi.classList.add('__gem-nb-display');
          }
          markTaggedKatex(bdi);
          bdi.dataset.gemChecked = '1';
          continue;
        }
        const raw = bdi.textContent.trim();
        let displayMode = bdi.classList.contains('display-math');
        let innerTex = '';
        if (raw.startsWith('$$') && raw.endsWith('$$') && raw.length > 4) {
          displayMode = true;
          innerTex = raw.slice(2, -2);
        } else if (raw.startsWith('\\[') && raw.endsWith('\\]') && raw.length > 4) {
          displayMode = true;
          innerTex = raw.slice(2, -2);
        } else if (raw.startsWith('\\(') && raw.endsWith('\\)') && raw.length > 4) {
          displayMode = false;
          innerTex = raw.slice(2, -2);
        } else if (raw.startsWith('$') && raw.endsWith('$') && raw.length > 2) {
          displayMode = false;
          innerTex = raw.slice(1, -1);
        } else {
          bdi.dataset.gemChecked = '1';
          continue;
        }
        const tex = normalizeTex(innerTex);
        if (!tex) {
          bdi.dataset.gemChecked = '1';
          continue;
        }

        const inner = document.createElement('span');
        const status = renderNotebookKatex(tex, inner, displayMode);
        if (status === 'unavailable') {
          return;
        }
        if (status !== 'ok') {
          bdi.dataset.gemChecked = '1';
          continue;
        }
        ensureNbStyle();
        for (const child of Array.from(bdi.childNodes)) {
          hideNode(child);
        }
        if (displayMode) bdi.classList.add('gem-nb-math-block');
        bdi.dataset.gemKatex = '1';
        bdi.appendChild(inner);
        markTaggedKatex(inner);
      }
    }

    function renderMathIn(root) {
      if (!root) return;
      if (root !== document && root.nodeType === 1 && root.classList?.contains(FOLD_CLASS)) return;
      if (CONFIG.renderUserBubbleMarkdown) {
        renderNbUserBubblesIn(root);
      }
      if (!CONFIG.renderNotebookMath) return;
      renderFailedBdiElements(root);
      const paras = root.querySelectorAll('div.paragraph, li.paragraph, blockquote.paragraph, p.paragraph');
      for (const para of paras) {
        if (para.closest(`.${FOLD_CLASS}, .${BLOCK_FOLD_CLASS}, .${LI_FOLD_CLASS}`)) continue;
        processParagraph(para);
      }
    }

    ensureNbStyle();
    if (CONFIG.renderNotebookMath || CONFIG.renderUserBubbleMarkdown) {
      const scanDoc = () => {
        const pairs = document.querySelectorAll('div.chat-panel-content > div.chat-message-pair');
        if (pairs.length > 0) {
          for (const pair of pairs) {
            if (!pair.classList.contains(FOLD_CLASS)) renderMathIn(pair);
          }
        } else {
          renderMathIn(document);
        }
      };
      pendingKatexScan = scanDoc;
      let scanTimer = null;
      const pendingRoots = new Set();
      function scheduleScan(records) {
        if (records) {
          let hasExternal = false;
          for (const r of records) {
            const targetEl = r.target && r.target.nodeType === 3 ? r.target.parentElement : r.target;
            if (!(targetEl instanceof Element)) continue;
            if (targetEl.closest(`[data-gem-katex="1"], #${NB_STAGE_ID}`)) continue;
            hasExternal = true;
            const pair = targetEl.closest('div.chat-message-pair');
            pendingRoots.add(pair || document);
          }
          if (!hasExternal) return;
        } else {
          pendingRoots.add(document);
        }
        if (scanTimer) return;
        scanTimer = setTimeout(() => {
          scanTimer = null;
          const roots = Array.from(pendingRoots);
          pendingRoots.clear();
          if (roots.includes(document)) {
            scanDoc();
          } else {
            for (const r of roots) {
              if (r.isConnected && !r.classList.contains(FOLD_CLASS)) renderMathIn(r);
            }
          }
        }, 350);
      }

      const mo = new MutationObserver(scheduleScan);
      mo.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
      cleanups.push(() => {
        clearTimeout(scanTimer);
        pendingRoots.clear();
        mo.disconnect();
      });
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('立即補渲染本頁未解析公式', scanDoc);
      }
      scanDoc();
    }

    if (CONFIG.virtualizeNotebook) {
      const virtualizer = createTurnVirtualizer({
        scrollerSelector: 'div.chat-panel-content',
        turnSelector: 'div.chat-message-pair',
        keepTailTurns: CONFIG.keepTailTurns,
        preloadMargin: CONFIG.preloadMargin,
        onBeforeAttach: ensureNbStyle,
        onUnfold: (turn) => renderMathIn(turn),
        blockContainerSelector: CONFIG.streamContentVisibility ? 'labs-tailwind-doc-viewer element-list-renderer' : null,
        keepTailBlocks: CONFIG.keepTailBlocks,
        getTurnPreview(turn) {
          const promptEl =
            turn.querySelector('.from-user-message-card-content, [class*="from-user"]') || turn.firstElementChild;
          const replyEl =
            turn.querySelector('labs-tailwind-doc-viewer, [class*="to-user"]') || turn.children[1];
          return {
            title: extractCleanText(promptEl, 120),
            snippet: extractCleanText(replyEl, 180),
          };
        },
      });
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('切換：自動折疊 / 全部展開', () => virtualizer.toggle());
      }
    }
  }

  function installFormulaCopyFix() {
    if (!CONFIG.fixPartialFormulaCopy) return;
    const MATH_HOST_SEL = '.math-inline, .math-block, bdi.math-element';
    const NOISE_SEL = '.katex-mathml, .vlist-s, .pstrut, .strut, .katex-strut, .hide-from-message-actions';
    const BLOCK_TAGS = new Set([
      'P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TR', 'PRE', 'HR',
    ]);
    const INVISIBLE_RE = /[\u200b\ufeff]/g;

    function isNoiseNode(node) {
      const el = node.nodeType === 1 ? node : node.parentElement;
      return Boolean(el && el.closest(NOISE_SEL));
    }

    function getFormulaVisualBounds(mathEl) {
      const root = mathEl.querySelector('.katex-html') || mathEl;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let firstNode = null;
      let firstOffset = 0;
      let lastNode = null;
      let lastOffset = 0;
      let n;
      while ((n = walker.nextNode())) {
        if (isNoiseNode(n)) continue;
        const val = n.nodeValue || '';
        let s = -1;
        let e = -1;
        for (let i = 0; i < val.length; i++) {
          const ch = val[i];
          if (ch !== '\u200b' && ch !== '\ufeff' && !/\s/.test(ch)) {
            if (s === -1) s = i;
            e = i + 1;
          }
        }
        if (s === -1) continue;
        if (!firstNode) {
          firstNode = n;
          firstOffset = s;
        }
        lastNode = n;
        lastOffset = e;
      }
      if (!firstNode || !lastNode) return null;
      const r = document.createRange();
      r.setStart(firstNode, firstOffset);
      r.setEnd(lastNode, lastOffset);
      return r;
    }

    function isPartialMathRange(range, mathEl) {
      const bounds = getFormulaVisualBounds(mathEl);
      if (!bounds) return false;
      const startsAfter = range.compareBoundaryPoints(Range.START_TO_START, bounds) > 0;
      const endsBefore = range.compareBoundaryPoints(Range.END_TO_END, bounds) < 0;
      return startsAfter || endsBefore;
    }

    function hasPartialMathSelection(range) {
      const anc = range.commonAncestorContainer;
      const ancEl = anc.nodeType === 1 ? anc : anc.parentElement;
      if (!ancEl) return { partial: false, insideFormula: false };

      const directMath = ancEl.closest(MATH_HOST_SEL) || ancEl.closest('.katex');
      if (directMath) {
        return { partial: isPartialMathRange(range, directMath), insideFormula: true };
      }

      const candidates = ancEl.querySelectorAll(MATH_HOST_SEL);
      for (const m of candidates) {
        if (!range.intersectsNode(m)) continue;
        if (isPartialMathRange(range, m)) {
          return { partial: true, insideFormula: false };
        }
      }
      return { partial: false, insideFormula: false };
    }

    function serializeCleanNode(node, inKatex) {
      if (node.nodeType === 3) {
        const cleaned = (node.nodeValue || '').replace(INVISIBLE_RE, '');
        return inKatex ? cleaned.replace(/[\r\n]+/g, '') : cleaned;
      }
      if (node.nodeType !== 1) return '';
      const el = node;
      if (el.matches(NOISE_SEL)) return '';
      if (el.tagName === 'BR') return '\n';
      if (
        el.classList.contains('mspace') &&
        (el.classList.contains('katex-newline') || el.classList.contains('newline'))
      ) {
        return '\n';
      }
      if (el.classList.contains('mfrac')) {
        const fracLine = el.querySelector('.frac-line');
        const vlist = fracLine && fracLine.closest('.vlist');
        if (vlist) {
          let lineRow = fracLine;
          while (lineRow && lineRow.parentElement !== vlist) {
            lineRow = lineRow.parentElement;
          }
          if (lineRow) {
            const denParts = [];
            const numParts = [];
            let seenLine = false;
            for (const row of vlist.children) {
              if (row === lineRow) {
                seenLine = true;
                continue;
              }
              const part = serializeCleanNode(row, true).trim();
              if (!part) continue;
              if (seenLine) numParts.push(part);
              else denParts.push(part);
            }
            const num = numParts.join('');
            const den = denParts.join('');
            if (num && den) return `(${num})/(${den})`;
            return num || den;
          }
        }
      }

      const nextInKatex =
        inKatex ||
        el.classList.contains('katex') ||
        el.classList.contains('katex-html') ||
        el.classList.contains('math-inline') ||
        el.classList.contains('math-block') ||
        el.classList.contains('math-element');

      let out = '';
      for (let child = el.firstChild; child; child = child.nextSibling) {
        out += serializeCleanNode(child, nextInKatex);
      }
      if (!nextInKatex && BLOCK_TAGS.has(el.tagName) && out && !out.endsWith('\n')) {
        out += '\n';
      }
      return out;
    }

    function onCopy(ev) {
      if (!ev || ev.defaultPrevented || !ev.clipboardData) return;
      const targetEl = ev.target instanceof Element ? ev.target : ev.target && ev.target.parentElement;
      if (
        targetEl &&
        targetEl.closest('input, textarea, [contenteditable="true"], xap-code-editor, immersive-editor, .ql-editor')
      ) {
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      const { partial, insideFormula } = hasPartialMathSelection(range);
      if (!partial) return;

      const wrap = document.createElement('div');
      wrap.appendChild(range.cloneContents());
      for (const rm of wrap.querySelectorAll(NOISE_SEL)) rm.remove();

      const plain = serializeCleanNode(wrap, insideFormula)
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!plain) return;

      ev.clipboardData.setData('text/plain', plain);
      ev.clipboardData.setData('text/html', wrap.innerHTML);
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }

    document.addEventListener('copy', onCopy, true);
    cleanups.push(() => document.removeEventListener('copy', onCopy, true));
  }

  function installComposerEnhancer() {
    if (!CONFIG.composerMathPopover && !CONFIG.composerMarkdownFormat) return;
    const POPOVER_ID = '__gem-composer-popover';
    const POPOVER_STYLE_ID = '__gem-composer-style';
    const MAX_HIGHLIGHT_CHARS = 15000;
    const MAX_MATH_SCAN_CHARS = 50000;
    const HL_NAMES = ['gem-md-delim', 'gem-md-error'];
    const SUPPORTS_CSS_HL =
      CONFIG.composerMarkdownFormat &&
      typeof CSS !== 'undefined' &&
      Boolean(CSS.highlights) &&
      typeof Highlight === 'function';
    const SUPPORTS_STATIC_RANGE = typeof StaticRange === 'function';
    const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const COMPOSER_MACROS = {
      '\\label': { tokens: [{ text: '\\relax' }], numArgs: 1 },
      '\u00b7': '\\TextOrMath{\u22c5}{\\cdotp}',
    };

    ensureStyleTag(
      POPOVER_STYLE_ID,
      `
        #${POPOVER_ID} {
          position: fixed;
          z-index: 2147483100;
          display: none;
          flex-direction: column;
          gap: 4px;
          max-width: min(640px, calc(100vw - 24px));
          min-width: 72px;
          padding: 8px 13px;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.96);
          color: #1f1f1f;
          border: 1px solid rgba(0, 0, 0, 0.1);
          box-shadow: 0 8px 26px rgba(0, 0, 0, 0.14);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          font-family: "Google Sans Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          font-size: 14px;
          line-height: 1.45;
          box-sizing: border-box;
          pointer-events: auto;
        }
        #${POPOVER_ID}.dark {
          background: rgba(32, 34, 38, 0.96);
          color: #f1f3f4;
          border-color: rgba(255, 255, 255, 0.14);
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
        }
        #${POPOVER_ID} .__gem-pop-meta {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 11px;
          line-height: 1.2;
          opacity: 0.72;
          user-select: none;
        }
        #${POPOVER_ID} .__gem-pop-badge {
          padding: 1px 6px;
          border-radius: 999px;
          background: rgba(26, 115, 232, 0.12);
          color: #1a73e8;
          font-weight: 500;
        }
        #${POPOVER_ID}.dark .__gem-pop-badge {
          background: rgba(138, 180, 248, 0.16);
          color: #8ab4f8;
        }
        #${POPOVER_ID} .__gem-pop-badge.warn {
          background: rgba(217, 48, 37, 0.12);
          color: #d93025;
        }
        #${POPOVER_ID}.dark .__gem-pop-badge.warn {
          background: rgba(242, 139, 130, 0.18);
          color: #f28b82;
        }
        #${POPOVER_ID} .__gem-pop-badge.hint {
          background: rgba(249, 171, 0, 0.16);
          color: #b06000;
        }
        #${POPOVER_ID}.dark .__gem-pop-badge.hint {
          background: rgba(253, 214, 99, 0.16);
          color: #fdd663;
        }
        #${POPOVER_ID} .__gem-pop-body {
          max-height: 180px;
          overflow-x: auto;
          overflow-y: auto;
          padding: 2px 0;
          direction: ltr;
        }
        #${POPOVER_ID} .__gem-pop-body .katex-display {
          margin: 0.2em 0 !important;
          overflow: visible !important;
        }
        #${POPOVER_ID} .__gem-pop-err {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11.5px;
          line-height: 1.35;
          color: #d93025;
          white-space: pre-wrap;
          word-break: break-word;
          border-top: 1px solid rgba(217, 48, 37, 0.2);
          padding-top: 4px;
        }
        #${POPOVER_ID}.dark .__gem-pop-err {
          color: #f28b82;
          border-top-color: rgba(242, 139, 130, 0.24);
        }
        div.ql-editor h1,
        div.ql-editor h2,
        div.ql-editor h3 {
          font-weight: 600 !important;
          line-height: 1.35 !important;
        }
        div.ql-editor h1 { font-size: 1.3em !important; }
        div.ql-editor h2 { font-size: 1.18em !important; }
        div.ql-editor h3 { font-size: 1.08em !important; }
        div.ql-editor code {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Google Sans Code", monospace !important;
          font-size: 0.88em !important;
          padding: 0.08em 0.34em !important;
          border-radius: 4px !important;
          background: rgba(128, 128, 128, 0.16) !important;
        }
        div.ql-editor pre.ql-syntax {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Google Sans Code", monospace !important;
          font-size: 0.88em !important;
          line-height: 1.45 !important;
          padding: 6px 10px !important;
          margin: 4px 0 !important;
          border-radius: 8px !important;
          background: rgba(128, 128, 128, 0.13) !important;
          color: inherit !important;
          overflow-x: auto !important;
        }
        div.ql-editor blockquote {
          border-left: 3px solid currentColor !important;
          padding-left: 0.8em !important;
          opacity: 0.84 !important;
        }
        div.ql-editor::highlight(gem-md-delim) {
          color: rgba(95, 99, 104, 0.48);
        }
        div.ql-editor::highlight(gem-md-error) {
          text-decoration: underline wavy #d93025;
        }
        div.ql-editor.__gem-hl-dark::highlight(gem-md-delim) {
          color: rgba(189, 193, 198, 0.44);
        }
        div.ql-editor.__gem-hl-dark::highlight(gem-md-error) {
          text-decoration: underline wavy #f28b82;
        }
      `
    );

    const existingPop = document.getElementById(POPOVER_ID);
    if (existingPop) existingPop.remove();

    const pop = document.createElement('div');
    pop.id = POPOVER_ID;
    pop.setAttribute('aria-live', 'polite');
    const popMeta = document.createElement('div');
    popMeta.className = '__gem-pop-meta';
    const popBadge = document.createElement('span');
    popBadge.className = '__gem-pop-badge';
    const popHint = document.createElement('span');
    popHint.className = '__gem-pop-badge hint';
    popHint.style.display = 'none';
    popMeta.appendChild(popBadge);
    popMeta.appendChild(popHint);
    const popBody = document.createElement('div');
    popBody.className = '__gem-pop-body';
    const popErr = document.createElement('div');
    popErr.className = '__gem-pop-err';
    popErr.style.display = 'none';
    pop.appendChild(popMeta);
    pop.appendChild(popBody);
    pop.appendChild(popErr);
    if (CONFIG.composerMathPopover) {
      (document.body || document.documentElement).appendChild(pop);
    }

    pop.addEventListener('mousedown', (e) => {
      // Allow scrolling/selecting inside popover without blurring the active composer.
      e.preventDefault();
    });

    let isComposing = false;
    let modelTimer = null;
    let caretRaf = 0;
    let hoverRaf = 0;
    let hoverHideTimer = null;
    let dismissedKey = '';
    let lastRenderedKey = '';
    let activeEditor = null;
    let displayedEditor = null;
    let displayedAnchorX = null;

    let hoverActive = false;
    let hoveredEditor = null;
    let hoveredMath = null;
    let isPointerInPopover = false;
    let lastMouseX = -1;
    let lastMouseY = -1;
    let lastMouseTarget = null;
    let pendingHoverEditor = null;

    let cachedDark = null;
    let cachedDarkTs = 0;
    function getCachedDarkTheme(force = false) {
      const now = Date.now();
      if (force || cachedDark === null || now - cachedDarkTs > 2000) {
        cachedDark = isDarkTheme();
        cachedDarkTs = now;
      }
      return cachedDark;
    }

    let editorCache = null;
    let editorObserver = null;
    let observedEditor = null;

    function clearHighlights() {
      if (!SUPPORTS_CSS_HL) return;
      for (const name of HL_NAMES) {
        CSS.highlights.delete(name);
      }
    }

    function hidePopover() {
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
      pop.style.display = 'none';
      lastRenderedKey = '';
      displayedEditor = null;
      displayedAnchorX = null;
    }

    function isSupportedComposer(el) {
      if (!(el instanceof Element)) return false;
      if (el.matches('div.ql-editor')) return true;
      if (el.tagName === 'TEXTAREA') {
        if (HOST === 'notebook.google.com') return el.matches('textarea.query-box-input, query-box textarea');
        if (HOST === 'gemini.google.com') return Boolean(el.closest('user-query, input-container, .input-area-container'));
      }
      return false;
    }

    function getActiveComposer() {
      const ae = document.activeElement;
      if (ae instanceof Element) {
        if (isSupportedComposer(ae)) return ae;
        const ql = ae.closest('div.ql-editor');
        if (ql) return ql;
      }
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const node = sel.focusNode || sel.anchorNode;
        const el = node && (node.nodeType === 1 ? node : node.parentElement);
        const ql = el && el.closest('div.ql-editor');
        if (ql) return ql;
      }
      return null;
    }

    const EDIT_BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE']);

    function buildContentEditableModel(ql) {
      const segments = [];
      const nodeToSeg = new Map();
      const blockRanges = new Map();
      const blocks = [];
      let text = '';

      for (const c of ql.childNodes) {
        if (c.nodeType === 1 && (c.tagName === 'UL' || c.tagName === 'OL')) {
          for (const li of c.children) {
            if (li.nodeType === 1) blocks.push(li);
          }
        } else if (c.nodeType === 1 && EDIT_BLOCK_TAGS.has(c.tagName)) {
          blocks.push(c);
        }
      }
      const roots = blocks.length > 0 ? blocks : [ql];

      for (let b = 0; b < roots.length; b++) {
        if (b > 0) text += '\n';
        const blockStart = text.length;
        const root = roots[b];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let tn;
        while ((tn = walker.nextNode())) {
          const val = tn.nodeValue || '';
          const start = text.length;
          text += val;
          const seg = { node: tn, start, end: text.length };
          segments.push(seg);
          nodeToSeg.set(tn, seg);
        }
        blockRanges.set(root, { start: blockStart, end: text.length });
      }

      return { text, segments, nodeToSeg, blockRanges, blocks: roots };
    }

    function firstTextSegIn(node, nodeToSeg) {
      if (!node) return null;
      if (node.nodeType === 3) return nodeToSeg.get(node) || null;
      if (node.nodeType !== 1) return null;
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = walker.nextNode())) {
        const seg = nodeToSeg.get(tn);
        if (seg) return seg;
      }
      return null;
    }

    function lastTextSegIn(node, nodeToSeg) {
      if (!node) return null;
      if (node.nodeType === 3) return nodeToSeg.get(node) || null;
      if (node.nodeType !== 1) return null;
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let last = null;
      let tn;
      while ((tn = walker.nextNode())) {
        const seg = nodeToSeg.get(tn);
        if (seg) last = seg;
      }
      return last;
    }

    function resolveDomPointToOffset(entry, node, offset) {
      if (!entry || !node) return -1;
      if (node.nodeType === 3) {
        const seg = entry.nodeToSeg.get(node);
        if (seg) return seg.start + Math.min(Math.max(0, offset), seg.end - seg.start);
        return -1;
      }
      if (node.nodeType !== 1) return -1;

      const children = node.childNodes;
      if (node === entry.editor) {
        if (offset <= 0) return 0;
        if (offset < children.length) {
          const nextEl = children[offset];
          const br = entry.blockRanges.get(nextEl);
          if (br) return br.start;
          const fs = firstTextSegIn(nextEl, entry.nodeToSeg);
          if (fs) return fs.start;
        }
        if (offset > 0 && offset - 1 < children.length) {
          const prevEl = children[offset - 1];
          const br = entry.blockRanges.get(prevEl);
          if (br) return br.end;
          const ls = lastTextSegIn(prevEl, entry.nodeToSeg);
          if (ls) return ls.end;
        }
        return entry.text.length;
      }

      if (offset < children.length) {
        const fs = firstTextSegIn(children[offset], entry.nodeToSeg);
        if (fs) return fs.start;
      }
      if (offset > 0 && offset - 1 < children.length) {
        const ls = lastTextSegIn(children[offset - 1], entry.nodeToSeg);
        if (ls) return ls.end;
      }

      let cur = node;
      while (cur && cur !== entry.editor) {
        const br = entry.blockRanges.get(cur);
        if (br) return offset <= 0 ? br.start : br.end;
        cur = cur.parentElement;
      }
      return offset <= 0 ? 0 : entry.text.length;
    }

    function getCaretOffset(editor, entry) {
      if (!editor || !entry) return -1;
      if (editor.tagName === 'TEXTAREA') {
        return typeof editor.selectionStart === 'number' ? editor.selectionStart : -1;
      }
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return -1;
      const focusNode = sel.focusNode || sel.anchorNode;
      if (!focusNode || !editor.contains(focusNode)) return -1;
      const focusOffset = sel.focusNode ? sel.focusOffset : sel.anchorOffset;
      return resolveDomPointToOffset(entry, focusNode, focusOffset);
    }

    function offsetToDomPoint(segments, offset) {
      let lo = 0;
      let hi = segments.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const s = segments[mid];
        if (offset < s.start) {
          hi = mid - 1;
        } else if (offset > s.end) {
          lo = mid + 1;
        } else {
          return { node: s.node, offset: offset - s.start };
        }
      }
      if (lo < segments.length) return { node: segments[lo].node, offset: 0 };
      if (hi >= 0) return { node: segments[hi].node, offset: segments[hi].end - segments[hi].start };
      return null;
    }

    function makeHighlightRange(segments, startOff, endOff) {
      if (startOff >= endOff || !segments.length) return null;
      const p1 = offsetToDomPoint(segments, startOff);
      const p2 = offsetToDomPoint(segments, endOff);
      if (!p1 || !p2) return null;
      try {
        if (SUPPORTS_STATIC_RANGE) {
          return new StaticRange({
            startContainer: p1.node,
            startOffset: p1.offset,
            endContainer: p2.node,
            endOffset: p2.offset,
          });
        }
        const r = document.createRange();
        r.setStart(p1.node, p1.offset);
        r.setEnd(p2.node, p2.offset);
        return r;
      } catch {
        return null;
      }
    }

    function makeDomRange(segments, startOff, endOff) {
      if (startOff >= endOff || !segments.length) return null;
      const p1 = offsetToDomPoint(segments, startOff);
      const p2 = offsetToDomPoint(segments, endOff);
      if (!p1 || !p2) return null;
      try {
        const r = document.createRange();
        r.setStart(p1.node, p1.offset);
        r.setEnd(p2.node, p2.offset);
        return r;
      } catch {
        return null;
      }
    }

    function scanComposerTokens(text) {
      const n = text.length;
      const mathSpans = [];
      const delimRanges = [];
      const mathBodyRanges = [];
      const mathCmdRanges = [];
      const headingRanges = [];
      const strongRanges = [];
      const codeRanges = [];
      const errorRanges = [];

      const scanMathInternals = (bodyStart, bodyEnd) => {
        const braceStack = [];
        for (let k = bodyStart; k < bodyEnd; k++) {
          const c = text[k];
          if (c === '\\') {
            let j = k + 1;
            while (j < bodyEnd && /[a-zA-Z]/.test(text[j])) j++;
            if (j > k + 1) {
              mathCmdRanges.push([k, j]);
              k = j - 1;
            } else if (k + 1 < bodyEnd) {
              k++;
            }
            continue;
          }
          if (c === '{') {
            braceStack.push(k);
          } else if (c === '}') {
            if (braceStack.length > 0) braceStack.pop();
            else errorRanges.push([k, k + 1]);
          }
        }
        for (const pos of braceStack) errorRanges.push([pos, pos + 1]);
      };

      // 1. Scan fenced code blocks, inline code, and math spans left-to-right.
      const codeMask = [];
      let i = 0;
      while (i < n) {
        const ch = text[i];

        // Fenced code block at start of line
        if ((i === 0 || text[i - 1] === '\n') && /^[ \t]*```/.test(text.slice(i, i + 16))) {
          let fenceStart = i;
          while (text[fenceStart] === ' ' || text[fenceStart] === '\t') fenceStart++;
          let tickEnd = fenceStart + 3;
          while (text[tickEnd] === '`') tickEnd++;
          const fence = text.slice(fenceStart, tickEnd);
          const nlAfter = text.indexOf('\n', tickEnd);
          if (nlAfter !== -1) {
            let searchFrom = nlAfter;
            let closeLineStart = -1;
            let closeLineEnd = -1;
            while (searchFrom < n) {
              const nextNl = text.indexOf('\n', searchFrom + 1);
              const lineSlice = text.slice(searchFrom + 1, nextNl === -1 ? n : nextNl);
              const trimmedLine = lineSlice.trim();
              if (trimmedLine.startsWith(fence) && /^`+$/.test(trimmedLine) && trimmedLine.length >= fence.length) {
                closeLineStart = searchFrom + 1;
                closeLineEnd = nextNl === -1 ? n : nextNl;
                break;
              }
              if (nextNl === -1) break;
              searchFrom = nextNl;
            }
            const endPos = closeLineEnd !== -1 ? closeLineEnd : n;
            codeRanges.push([i, endPos]);
            codeMask.push([i, endPos]);
            delimRanges.push([fenceStart, tickEnd]);
            if (closeLineStart !== -1) delimRanges.push([closeLineStart, closeLineEnd]);
            i = endPos;
            continue;
          }
        }

        // Inline code
        if (ch === '`') {
          let tickCount = 1;
          while (text[i + tickCount] === '`') tickCount++;
          const delim = '`'.repeat(tickCount);
          const closeIdx = text.indexOf(delim, i + tickCount);
          const nlIdx = text.indexOf('\n', i + tickCount);
          if (closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx)) {
            delimRanges.push([i, i + tickCount]);
            delimRanges.push([closeIdx, closeIdx + tickCount]);
            codeRanges.push([i + tickCount, closeIdx]);
            codeMask.push([i, closeIdx + tickCount]);
            i = closeIdx + tickCount;
            continue;
          }
          i += tickCount;
          continue;
        }

        // Display math $$...$$
        if (ch === '$' && text[i + 1] === '$' && (i === 0 || text[i - 1] !== '\\')) {
          const closeIdx = findDisplayMathEnd(text, i, '$$');
          if (closeIdx !== -1) {
            const bodyStart = i + 2;
            const bodyEnd = closeIdx;
            const spanEnd = closeIdx + 2;
            delimRanges.push([i, bodyStart]);
            delimRanges.push([bodyEnd, spanEnd]);
            if (bodyEnd > bodyStart) {
              mathBodyRanges.push([bodyStart, bodyEnd]);
              scanMathInternals(bodyStart, bodyEnd);
            }
            mathSpans.push({
              start: i,
              end: spanEnd,
              bodyStart,
              bodyEnd,
              displayMode: true,
              unclosed: false,
              openTok: '$$',
            });
            i = spanEnd;
            continue;
          }
          // Unclosed $$ draft
          const paraBreak = text.indexOf('\n\n', i + 2);
          const draftEnd = paraBreak !== -1 ? paraBreak : n;
          errorRanges.push([i, i + 2]);
          if (draftEnd > i + 2) {
            mathBodyRanges.push([i + 2, draftEnd]);
            scanMathInternals(i + 2, draftEnd);
          }
          mathSpans.push({
            start: i,
            end: draftEnd,
            bodyStart: i + 2,
            bodyEnd: draftEnd,
            displayMode: true,
            unclosed: true,
            openTok: '$$',
          });
          i = draftEnd;
          continue;
        }

        // \[...\] or \(...\)
        if (ch === '\\' && (i === 0 || text[i - 1] !== '\\')) {
          if (text[i + 1] === '[' || text[i + 1] === '(') {
            const isDisp = text[i + 1] === '[';
            const openTok = isDisp ? '\\[' : '\\(';
            const closeTok = isDisp ? '\\]' : '\\)';
            const closeIdx = isDisp ? findDisplayMathEnd(text, i, '\\]') : text.indexOf('\\)', i + 2);
            if (closeIdx !== -1) {
              const bodyStart = i + 2;
              const bodyEnd = closeIdx;
              const spanEnd = closeIdx + 2;
              delimRanges.push([i, bodyStart]);
              delimRanges.push([bodyEnd, spanEnd]);
              if (bodyEnd > bodyStart) {
                mathBodyRanges.push([bodyStart, bodyEnd]);
                scanMathInternals(bodyStart, bodyEnd);
              }
              mathSpans.push({
                start: i,
                end: spanEnd,
                bodyStart,
                bodyEnd,
                displayMode: isDisp,
                unclosed: false,
                openTok,
              });
              i = spanEnd;
              continue;
            }
            const stopBreak = isDisp ? text.indexOf('\n\n', i + 2) : text.indexOf('\n', i + 2);
            const draftEnd = stopBreak !== -1 ? stopBreak : n;
            errorRanges.push([i, i + 2]);
            if (draftEnd > i + 2) {
              mathBodyRanges.push([i + 2, draftEnd]);
              scanMathInternals(i + 2, draftEnd);
            }
            mathSpans.push({
              start: i,
              end: draftEnd,
              bodyStart: i + 2,
              bodyEnd: draftEnd,
              displayMode: isDisp,
              unclosed: true,
              openTok,
            });
            i = draftEnd;
            continue;
          }
          i += 2;
          continue;
        }

        // Inline math $...$
        if (ch === '$' && text[i + 1] !== '$' && (i === 0 || text[i - 1] !== '\\')) {
          const closeIdx = findClosingInlineDollar(text, i);
          if (closeIdx !== -1) {
            const bodyStart = i + 1;
            const bodyEnd = closeIdx;
            const spanEnd = closeIdx + 1;
            delimRanges.push([i, bodyStart]);
            delimRanges.push([bodyEnd, spanEnd]);
            if (bodyEnd > bodyStart) {
              mathBodyRanges.push([bodyStart, bodyEnd]);
              scanMathInternals(bodyStart, bodyEnd);
            }
            mathSpans.push({
              start: i,
              end: spanEnd,
              bodyStart,
              bodyEnd,
              displayMode: false,
              unclosed: false,
              openTok: '$',
            });
            i = spanEnd;
            continue;
          }
          // Unclosed single $: only treat as draft math if followed by LaTeX-like characters on the same line.
          const nextCh = text[i + 1];
          if (nextCh && !/\s/.test(nextCh)) {
            const lineEnd = text.indexOf('\n', i + 1);
            const draftEnd = lineEnd !== -1 ? lineEnd : n;
            const body = text.slice(i + 1, draftEnd);
            if (/[\\^_{}=+\-/*]/.test(body)) {
              errorRanges.push([i, i + 1]);
              mathBodyRanges.push([i + 1, draftEnd]);
              scanMathInternals(i + 1, draftEnd);
              mathSpans.push({
                start: i,
                end: draftEnd,
                bodyStart: i + 1,
                bodyEnd: draftEnd,
                displayMode: false,
                unclosed: true,
                openTok: '$',
              });
              i = draftEnd;
              continue;
            }
          }
        }

        i++;
      }

      // 2. Scan lightweight Markdown tokens outside code & math spans.
      const excluded = [...codeMask, ...mathSpans.map((m) => [m.start, m.end])].sort((a, b) => a[0] - b[0]);
      const isExcluded = (pos) => {
        for (let k = 0; k < excluded.length; k++) {
          if (pos < excluded[k][0]) return false;
          if (pos < excluded[k][1]) return true;
        }
        return false;
      };

      // Headings & blockquotes line-by-line
      let lineStart = 0;
      while (lineStart <= n) {
        const nl = text.indexOf('\n', lineStart);
        const lineEnd = nl === -1 ? n : nl;
        if (!isExcluded(lineStart)) {
          const line = text.slice(lineStart, lineEnd);
          const hm = line.match(/^([ \t]*#{1,6}[ \t]+)(.+)$/);
          if (hm) {
            delimRanges.push([lineStart, lineStart + hm[1].length]);
            headingRanges.push([lineStart + hm[1].length, lineEnd]);
          } else {
            const bm = line.match(/^([ \t]*>[ \t]?)/);
            if (bm) delimRanges.push([lineStart, lineStart + bm[1].length]);
          }
        }
        if (nl === -1) break;
        lineStart = nl + 1;
      }

      // **bold**, ~~strike~~, *italic* delimiters
      let p = 0;
      while (p < n - 2) {
        if (isExcluded(p)) {
          p++;
          continue;
        }
        if (text[p] === '\\') {
          p += 2;
          continue;
        }
        if (text[p] === '*' && text[p + 1] === '*') {
          const close = text.indexOf('**', p + 2);
          const nl = text.indexOf('\n', p + 2);
          if (close !== -1 && (nl === -1 || close < nl) && close > p + 2 && !/\s/.test(text[p + 2]) && !/\s/.test(text[close - 1])) {
            delimRanges.push([p, p + 2]);
            delimRanges.push([close, close + 2]);
            p = close + 2;
            continue;
          }
        }
        if (text[p] === '~' && text[p + 1] === '~') {
          const close = text.indexOf('~~', p + 2);
          const nl = text.indexOf('\n', p + 2);
          if (close !== -1 && (nl === -1 || close < nl) && close > p + 2 && !/\s/.test(text[p + 2]) && !/\s/.test(text[close - 1])) {
            delimRanges.push([p, p + 2]);
            delimRanges.push([close, close + 2]);
            p = close + 2;
            continue;
          }
        }
        if (text[p] === '*' && text[p + 1] !== '*' && text[p + 1] && !/\s/.test(text[p + 1])) {
          let close = -1;
          for (let j = p + 2; j < n; j++) {
            if (text[j] === '\n' || isExcluded(j)) break;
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
            delimRanges.push([p, p + 1]);
            delimRanges.push([close, close + 1]);
            p = close + 1;
            continue;
          }
        }
        p++;
      }

      return {
        mathSpans,
        delimRanges,
        errorRanges,
      };
    }

    function applyCssHighlights(editor, segments, tokens) {
      if (!SUPPORTS_CSS_HL) return;
      if (editor && editor.classList) {
        editor.classList.toggle('__gem-hl-dark', getCachedDarkTheme());
      }
      const groups = [
        ['gem-md-delim', tokens.delimRanges],
        ['gem-md-error', tokens.errorRanges],
      ];
      for (const [name, pairs] of groups) {
        if (!pairs.length) {
          CSS.highlights.delete(name);
          continue;
        }
        const ranges = [];
        for (let i = 0; i < pairs.length; i++) {
          const r = makeHighlightRange(segments, pairs[i][0], pairs[i][1]);
          if (r) ranges.push(r);
        }
        if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
        else CSS.highlights.delete(name);
      }
    }

    function observeEditor(editor) {
      if (observedEditor === editor) return;
      if (editorObserver) {
        editorObserver.disconnect();
        editorObserver = null;
      }
      observedEditor = null;
      if (!editor || editor.tagName === 'TEXTAREA') return;
      editorObserver = new MutationObserver(() => {
        if (editorCache && editorCache.editor === editor) {
          editorCache.dirty = true;
        }
        if (!isComposing) scheduleModelRefresh(editor, 40);
      });
      editorObserver.observe(editor, { childList: true, characterData: true, subtree: true });
      observedEditor = editor;
    }

    function ensureEditorModel(editor, { updateHighlights = true } = {}) {
      if (!editor || !editor.isConnected) return null;
      if (editor.tagName === 'TEXTAREA') {
        const text = editor.value || '';
        if (editorCache && editorCache.editor === editor && !editorCache.dirty && editorCache.text === text) {
          return editorCache;
        }
        if (updateHighlights) clearHighlights();
        const tokens = text && text.length <= MAX_MATH_SCAN_CHARS ? scanComposerTokens(text) : { mathSpans: [], delimRanges: [], errorRanges: [] };
        editorCache = {
          editor,
          text,
          segments: null,
          nodeToSeg: null,
          blockRanges: null,
          blocks: null,
          tokens,
          dirty: false,
        };
        return editorCache;
      }

      observeEditor(editor);
      if (editorCache && editorCache.editor === editor && !editorCache.dirty) {
        return editorCache;
      }

      const model = buildContentEditableModel(editor);
      const text = model.text;
      const tokens =
        text && text.length <= MAX_MATH_SCAN_CHARS
          ? scanComposerTokens(text)
          : { mathSpans: [], delimRanges: [], errorRanges: [] };

      editorCache = {
        editor,
        text,
        segments: model.segments,
        nodeToSeg: model.nodeToSeg,
        blockRanges: model.blockRanges,
        blocks: model.blocks,
        tokens,
        dirty: false,
      };

      if (updateHighlights) {
        if (text && text.length <= MAX_HIGHLIGHT_CHARS) {
          applyCssHighlights(editor, model.segments, tokens);
        } else {
          clearHighlights();
        }
      }
      return editorCache;
    }

    function findMathAtCaret(mathSpans, caret) {
      if (!mathSpans || !mathSpans.length || caret < 0) return null;
      for (let i = 0; i < mathSpans.length; i++) {
        const m = mathSpans[i];
        if (m.displayMode) {
          // For block formulas ($$...$$, \[...\]), include the opening boundary too.
          if (caret >= m.start && caret <= m.end) return m;
        } else if (caret > m.start && caret <= m.end) {
          return m;
        }
      }
      return null;
    }

    function findDisplayMathCoveringBlock(entry, blockEl) {
      const br = entry.blockRanges && entry.blockRanges.get(blockEl);
      if (!br) return null;
      const spans = entry.tokens.mathSpans;
      if (!spans.length) return null;
      const text = entry.text;
      let trimStart = br.start;
      let trimEnd = br.end;
      while (trimStart < trimEnd && /\s/.test(text[trimStart])) trimStart++;
      while (trimEnd > trimStart && /\s/.test(text[trimEnd - 1])) trimEnd--;

      for (let i = 0; i < spans.length; i++) {
        const m = spans[i];
        if (!m.displayMode) continue;
        if (br.start === br.end) {
          // Empty line (<p><br></p>) strictly inside a multi-line $$...$$ or \[...\] block.
          if (br.start > m.start && br.end < m.end) return m;
        } else if (trimStart >= m.start && trimEnd <= m.end) {
          return m;
        }
      }
      return null;
    }

    function findMathAtPoint(editor, entry, clientX, clientY, target) {
      if (!editor || !entry || editor.tagName === 'TEXTAREA') return null;
      const spans = entry.tokens.mathSpans;
      if (!spans.length) return null;

      // 1. Direct block check for multi-line / standalone $$...$$ or \[...\] blocks:
      //    Hovering anywhere on any line of the block (including trailing space or empty lines) triggers preview.
      let cur = target instanceof Element ? target : target && target.parentElement;
      while (cur && cur !== editor) {
        if (entry.blockRanges.has(cur)) {
          const blockMath = findDisplayMathCoveringBlock(entry, cur);
          if (blockMath) {
            return { span: blockMath, anchorX: clientX };
          }
          break;
        }
        cur = cur.parentElement;
      }

      // 1b. Pointer sits in the small vertical margin/gap between lines inside a multi-line display block.
      if (target === editor && entry.blocks && entry.blocks.length > 1) {
        const blocks = entry.blocks;
        for (let i = 0; i < blocks.length - 1; i++) {
          const r1 = blocks[i].getBoundingClientRect();
          if (clientY < r1.top) break;
          if (clientY >= r1.bottom) {
            const r2 = blocks[i + 1].getBoundingClientRect();
            if (clientY <= r2.top) {
              const m1 = findDisplayMathCoveringBlock(entry, blocks[i]);
              const m2 = findDisplayMathCoveringBlock(entry, blocks[i + 1]);
              if (m1 && m1 === m2) {
                return { span: m1, anchorX: clientX };
              }
              break;
            }
          }
        }
      }

      // 2. Character-level hit-test for inline math ($...$, \(...\)) and single-line inline $$...$$.
      let ptNode = null;
      let ptOffset = 0;
      if (typeof document.caretPositionFromPoint === 'function') {
        const pos = document.caretPositionFromPoint(clientX, clientY);
        if (pos && pos.offsetNode) {
          ptNode = pos.offsetNode;
          ptOffset = pos.offset;
        }
      } else if (typeof document.caretRangeFromPoint === 'function') {
        const range = document.caretRangeFromPoint(clientX, clientY);
        if (range) {
          ptNode = range.startContainer;
          ptOffset = range.startOffset;
        }
      }
      if (!ptNode || !editor.contains(ptNode)) return null;

      const charOff = resolveDomPointToOffset(entry, ptNode, ptOffset);
      if (charOff < 0) return null;

      let candidate = null;
      for (let i = 0; i < spans.length; i++) {
        const m = spans[i];
        if (charOff >= m.start && charOff <= m.end) {
          candidate = m;
          break;
        }
      }
      if (!candidate) return null;

      // Verify pointer is actually near the visual bounds of the math span
      // (prevents triggering an inline formula when hovering blank space far to the right of the line).
      const spanRange = makeDomRange(entry.segments, candidate.start, candidate.end);
      if (!spanRange) return null;
      const rects = spanRange.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (
          r.width > 0 &&
          r.height > 0 &&
          clientX >= r.left - 8 &&
          clientX <= r.right + 8 &&
          clientY >= r.top - 5 &&
          clientY <= r.bottom + 5
        ) {
          return { span: candidate, anchorX: clientX };
        }
      }
      return null;
    }

    function renderPopoverFormula(tex, displayMode) {
      const target = document.createElement('span');
      target.setAttribute('data-math', tex);
      if (displayMode) target.setAttribute('data-math-block', 'true');

      const directKatex =
        (pageWin && pageWin.katex && typeof pageWin.katex.render === 'function' && pageWin.katex) ||
        (globalThis.katex && typeof globalThis.katex.render === 'function' && globalThis.katex);
      if (directKatex) {
        try {
          directKatex.render(tex, target, {
            displayMode,
            throwOnError: true,
            output: 'html',
            macros: COMPOSER_MACROS,
          });
          return { el: target, ok: true, err: '', hint: '' };
        } catch (err) {
          const errMsg = err && err.message ? String(err.message).replace(/^KaTeX parse error:\s*/i, '') : 'LaTeX syntax error';
          if (typeof gemRepairFailedKatexTex === 'function') {
            const repaired = gemRepairFailedKatexTex(tex);
            if (repaired && repaired !== tex) {
              const probe = document.createElement('span');
              try {
                directKatex.render(repaired, probe, {
                  displayMode,
                  throwOnError: true,
                  output: 'html',
                  macros: COMPOSER_MACROS,
                });
                return { el: probe, ok: true, err: '', hint: '已自動相容雙重上下標' };
              } catch {
                // Fall through to error preview.
              }
            }
          }
          try {
            directKatex.render(tex, target, {
              displayMode,
              throwOnError: false,
              output: 'html',
              errorColor: '#d93025',
              macros: COMPOSER_MACROS,
            });
          } catch {
            target.textContent = tex;
          }
          return { el: target, ok: true, err: errMsg, hint: '' };
        }
      }

      popBody.replaceChildren(target);
      target.dispatchEvent(new CustomEvent('__gem-composer-render-math', { bubbles: true }));
      if (target.dataset.gemMathOk !== '1') {
        return { el: null, ok: false, err: '', hint: '' };
      }
      return {
        el: target,
        ok: true,
        err: target.dataset.gemMathErr || '',
        hint: target.dataset.gemMathHint || '',
      };
    }

    function positionPopover(editor, preferredAnchorX = null) {
      const box =
        editor.closest('div.input-area-container, input-container, .query-box-input-wrapper, query-box, user-query') ||
        editor;
      const boxRect = box.getBoundingClientRect();
      const edRect = editor.getBoundingClientRect();
      let anchorX =
        typeof preferredAnchorX === 'number' && preferredAnchorX > 0
          ? preferredAnchorX
          : edRect.left + Math.min(48, edRect.width * 0.2);

      if (preferredAnchorX === null && editor.tagName !== 'TEXTAREA') {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const cr = sel.getRangeAt(0).getBoundingClientRect();
          if (cr && (cr.left > 0 || cr.top > 0)) {
            anchorX = cr.left;
          }
        }
      }

      const popW = pop.offsetWidth || 260;
      const popH = pop.offsetHeight || 64;
      const winW = document.documentElement.clientWidth || window.innerWidth || 1024;
      const winH = document.documentElement.clientHeight || window.innerHeight || 768;
      const left = Math.max(12, Math.min(winW - popW - 12, Math.round(anchorX - Math.min(60, popW * 0.2))));
      const topAnchor = Math.min(boxRect.top, edRect.top);
      let top = Math.round(topAnchor - popH - 10);
      if (top < 12) {
        const belowTop = Math.round(Math.max(boxRect.bottom, edRect.bottom) + 10);
        if (belowTop + popH <= winH - 12) {
          top = belowTop;
        } else {
          top = 12;
        }
      }
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    }

    function showMathPopover(editor, text, mathSpan, anchorX = null) {
      if (!CONFIG.composerMathPopover || !mathSpan) {
        hidePopover();
        return;
      }

      const rawTex = text.slice(mathSpan.bodyStart, mathSpan.bodyEnd).trim();
      if (!rawTex) {
        hidePopover();
        return;
      }

      const key = `${mathSpan.displayMode ? 'D' : 'I'}|${mathSpan.unclosed ? 'U' : 'C'}|${rawTex}`;
      if (key === dismissedKey) {
        hidePopover();
        return;
      }

      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }

      const isAlreadySame =
        key === lastRenderedKey &&
        pop.style.display === 'flex' &&
        displayedEditor === editor;

      if (!isAlreadySame) {
        pop.classList.toggle('dark', getCachedDarkTheme());
        if (key !== lastRenderedKey) {
          const rendered = renderPopoverFormula(rawTex, mathSpan.displayMode);
          if (!rendered.ok) {
            hidePopover();
            return;
          }
          if (rendered.el && rendered.el.parentNode !== popBody) {
            popBody.replaceChildren(rendered.el);
          }
          markTaggedKatex(popBody);

          if (mathSpan.unclosed) {
            popBadge.textContent = `未閉合 ${mathSpan.openTok}`;
            popBadge.className = '__gem-pop-badge warn';
          } else {
            popBadge.textContent = mathSpan.displayMode ? '區塊公式' : '行內公式';
            popBadge.className = '__gem-pop-badge';
          }

          if (rendered.hint) {
            popHint.textContent = rendered.hint;
            popHint.style.display = '';
          } else {
            popHint.style.display = 'none';
          }

          if (rendered.err) {
            popErr.textContent = rendered.err;
            popErr.style.display = '';
          } else {
            popErr.style.display = 'none';
          }
          lastRenderedKey = key;
        }
        pop.style.display = 'flex';
        displayedEditor = editor;
        displayedAnchorX = anchorX;
        positionPopover(editor, anchorX);
      } else if (
        anchorX !== null &&
        (displayedAnchorX === null || Math.abs(anchorX - displayedAnchorX) > 36)
      ) {
        displayedAnchorX = anchorX;
        positionPopover(editor, anchorX);
      }
    }

    function resolveAndRenderPopover({ allowGraceHide = false } = {}) {
      if (!CONFIG.composerMathPopover) return;

      // 1. Active hover on a formula takes priority so user can inspect any block while editing elsewhere.
      if (hoverActive && hoveredEditor && hoveredEditor.isConnected && hoveredMath) {
        const entry = ensureEditorModel(hoveredEditor, { updateHighlights: false });
        if (entry && entry.text) {
          showMathPopover(hoveredEditor, entry.text, hoveredMath.span, hoveredMath.anchorX);
          return;
        }
      }

      // 2. Keep popover alive while pointer is directly over the popover (e.g. scrolling wide formula).
      if (isPointerInPopover && pop.style.display !== 'none' && displayedEditor && displayedEditor.isConnected) {
        return;
      }

      // 3. Cursor inside a formula in the active composer.
      const editor = getActiveComposer();
      if (editor && editor.isConnected) {
        activeEditor = editor;
        const entry = ensureEditorModel(editor, { updateHighlights: false });
        if (entry && entry.text) {
          const caret = getCaretOffset(editor, entry);
          const caretMath = findMathAtCaret(entry.tokens.mathSpans, caret);
          if (caretMath) {
            showMathPopover(editor, entry.text, caretMath, null);
            return;
          }
        }
      } else {
        activeEditor = null;
      }

      // 4. Nothing active — clear dismiss memory when leaving formula, and hide (with optional grace delay for hover).
      dismissedKey = '';
      if (allowGraceHide && pop.style.display !== 'none') {
        if (!hoverHideTimer) {
          hoverHideTimer = setTimeout(() => {
            hoverHideTimer = null;
            if (!isPointerInPopover) {
              resolveAndRenderPopover({ allowGraceHide: false });
            }
          }, 120);
        }
        return;
      }
      hidePopover();
    }

    function refreshEditorModelAndUI(targetEditor = null) {
      modelTimer = null;
      if (isComposing) return;

      const editor = (targetEditor && targetEditor.isConnected ? targetEditor : null) || getActiveComposer() || hoveredEditor;
      if (!editor || !editor.isConnected) {
        activeEditor = null;
        clearHighlights();
        if (!isPointerInPopover) hidePopover();
        return;
      }

      ensureEditorModel(editor, { updateHighlights: true });
      resolveAndRenderPopover({ allowGraceHide: false });
    }

    function scheduleModelRefresh(editor, delay = 40) {
      if (isComposing) return;
      if (modelTimer) clearTimeout(modelTimer);
      modelTimer = setTimeout(() => refreshEditorModelAndUI(editor), delay);
    }

    function scheduleCaretUpdate() {
      if (isComposing || caretRaf) return;
      caretRaf = requestAnimationFrame(() => {
        caretRaf = 0;
        if (isComposing) return;
        const editor = getActiveComposer();
        if (!editor || !editor.isConnected) {
          activeEditor = null;
          if (!hoverActive && !isPointerInPopover) hidePopover();
          return;
        }
        activeEditor = editor;
        // Fast path: reuse cached model/tokens without touching DOM or CSS.highlights!
        const entry = ensureEditorModel(editor, { updateHighlights: editorCache === null || editorCache.editor !== editor || editorCache.dirty });
        if (!entry) {
          if (!hoverActive && !isPointerInPopover) hidePopover();
          return;
        }
        // If user clicked inside editor while not hovering a formula, show cursor formula cleanly.
        resolveAndRenderPopover({ allowGraceHide: false });
      });
    }

    function processHoverFrame() {
      hoverRaf = 0;
      if (isComposing || !CONFIG.composerMathPopover) return;
      const ql = pendingHoverEditor;
      if (!ql || !ql.isConnected) {
        if (hoverActive || hoveredMath) {
          hoverActive = false;
          hoveredMath = null;
          hoveredEditor = null;
          resolveAndRenderPopover({ allowGraceHide: true });
        }
        return;
      }

      const needsInit = !editorCache || editorCache.editor !== ql || editorCache.dirty;
      const entry = ensureEditorModel(ql, { updateHighlights: needsInit });
      const hit = entry ? findMathAtPoint(ql, entry, lastMouseX, lastMouseY, lastMouseTarget) : null;
      if (hit) {
        hoverActive = true;
        hoveredEditor = ql;
        hoveredMath = hit;
        resolveAndRenderPopover({ allowGraceHide: false });
      } else if (hoverActive || hoveredMath) {
        hoverActive = false;
        hoveredMath = null;
        hoveredEditor = null;
        resolveAndRenderPopover({ allowGraceHide: true });
      }
    }

    pop.addEventListener('mouseenter', () => {
      isPointerInPopover = true;
      if (hoverHideTimer) {
        clearTimeout(hoverHideTimer);
        hoverHideTimer = null;
      }
    });
    pop.addEventListener('mouseleave', () => {
      isPointerInPopover = false;
      resolveAndRenderPopover({ allowGraceHide: false });
    });

    const onInput = (e) => {
      const t = e.target instanceof Element ? e.target : null;
      const editor = t && (isSupportedComposer(t) ? t : t.closest('div.ql-editor'));
      if (!editor) return;
      if (editorCache && editorCache.editor === editor) editorCache.dirty = true;
      dismissedKey = '';
      hoverActive = false;
      hoveredMath = null;
      scheduleModelRefresh(editor, 40);
    };
    const onSelectionChange = () => {
      if (isComposing) return;
      const editor = getActiveComposer();
      if (!editor) {
        if (!hoverActive && !isPointerInPopover && pop.style.display !== 'none') {
          hidePopover();
        }
        return;
      }
      // Clicking / moving caret should prioritize cursor when mouse isn't actively hovering a different formula.
      if (!hoverActive) {
        scheduleCaretUpdate();
      } else {
        // Still update activeEditor & refresh if hovered formula disappeared.
        activeEditor = editor;
      }
    };
    const onPointerDown = (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || pop.contains(t)) return;
      const editor = isSupportedComposer(t) ? t : t.closest('div.ql-editor');
      if (editor) {
        // On click inside composer, let the new caret position govern until mouse moves again.
        hoverActive = false;
        hoveredMath = null;
        scheduleCaretUpdate();
      }
    };
    const onKeyUp = (e) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && t.tagName === 'TEXTAREA' && isSupportedComposer(t)) {
        scheduleCaretUpdate();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && pop.style.display !== 'none') {
        dismissedKey = lastRenderedKey;
        hoverActive = false;
        hoveredMath = null;
        hidePopover();
        return;
      }
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta') {
        if (hoverActive || hoveredMath) {
          hoverActive = false;
          hoveredMath = null;
          scheduleCaretUpdate();
        }
      }
    };
    const onMouseMove = (e) => {
      if (!CONFIG.composerMathPopover || isComposing) return;
      const t = e.target instanceof Element ? e.target : e.target && e.target.parentElement;
      if (!t) return;
      if (pop.contains(t)) return;
      const ql = t.closest('div.ql-editor');
      if (!ql) {
        pendingHoverEditor = null;
        if (hoverActive || hoveredMath) {
          hoverActive = false;
          hoveredMath = null;
          hoveredEditor = null;
          resolveAndRenderPopover({ allowGraceHide: true });
        }
        return;
      }
      if (
        ql === pendingHoverEditor &&
        Math.abs(e.clientX - lastMouseX) < 2 &&
        Math.abs(e.clientY - lastMouseY) < 2
      ) {
        return;
      }
      pendingHoverEditor = ql;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      lastMouseTarget = t;
      if (!hoverRaf) {
        hoverRaf = requestAnimationFrame(processHoverFrame);
      }
    };
    const onFocusIn = (e) => {
      const t = e.target instanceof Element ? e.target : null;
      const editor = t && (isSupportedComposer(t) ? t : t.closest('div.ql-editor'));
      if (!editor) return;
      getCachedDarkTheme(true);
      activeEditor = editor;
      if (!editorCache || editorCache.editor !== editor || editorCache.dirty) {
        scheduleModelRefresh(editor, 30);
      } else {
        scheduleCaretUpdate();
      }
    };
    const onFocusOut = () => {
      setTimeout(() => {
        if (!getActiveComposer() && !hoverActive && !isPointerInPopover) {
          hidePopover();
        }
      }, 60);
    };
    const onCompStart = () => {
      isComposing = true;
    };
    const onCompEnd = (e) => {
      isComposing = false;
      const t = e.target instanceof Element ? e.target : null;
      const editor = (t && (isSupportedComposer(t) ? t : t.closest('div.ql-editor'))) || getActiveComposer();
      if (editor && editorCache && editorCache.editor === editor) editorCache.dirty = true;
      scheduleModelRefresh(editor, 30);
    };
    let repositionRaf = 0;
    const onResizeOrScroll = () => {
      if (pop.style.display === 'none' || repositionRaf) return;
      const ed = displayedEditor || activeEditor;
      if (!ed || !ed.isConnected) return;
      repositionRaf = requestAnimationFrame(() => {
        repositionRaf = 0;
        const targetEd = displayedEditor || activeEditor;
        if (pop.style.display !== 'none' && targetEd && targetEd.isConnected) {
          positionPopover(targetEd, displayedAnchorX);
        }
      });
    };

    document.addEventListener('input', onInput, true);
    document.addEventListener('selectionchange', onSelectionChange, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mousemove', onMouseMove, { passive: true, capture: true });
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('compositionstart', onCompStart, true);
    document.addEventListener('compositionend', onCompEnd, true);
    window.addEventListener('resize', onResizeOrScroll, { passive: true });
    window.addEventListener('scroll', onResizeOrScroll, { passive: true, capture: true });

    cleanups.push(() => {
      if (modelTimer) clearTimeout(modelTimer);
      if (hoverHideTimer) clearTimeout(hoverHideTimer);
      if (caretRaf) cancelAnimationFrame(caretRaf);
      if (hoverRaf) cancelAnimationFrame(hoverRaf);
      if (repositionRaf) cancelAnimationFrame(repositionRaf);
      if (editorObserver) {
        editorObserver.disconnect();
        editorObserver = null;
      }
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('selectionchange', onSelectionChange, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mousemove', onMouseMove, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('compositionstart', onCompStart, true);
      document.removeEventListener('compositionend', onCompEnd, true);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
      clearHighlights();
      document.documentElement.classList.remove('__gem-hl-dark');
      for (const el of document.querySelectorAll('div.ql-editor.__gem-hl-dark')) {
        el.classList.remove('__gem-hl-dark');
      }
      pop.remove();
    });
  }

  installFormulaCopyFix();
  installComposerEnhancer();

  if (HOST === 'gemini.google.com') {
    initGeminiOptimizer();
  } else if (HOST === 'notebook.google.com') {
    initNotebookOptimizer();
  }
})();
