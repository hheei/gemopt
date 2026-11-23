# gemini-web-optimization

針對 **Google Gemini (`gemini.google.com`)** 與 **NotebookLM (`notebook.google.com`)** 的全方位效能與閱讀體驗最佳化工具：消除超長數學公式回答在串流期間的 $O(N^2)$ 主執行緒卡頓、大幅降低長對話常駐 DOM 與記憶體佔用，並提供右側快速跳轉導覽條、閱讀寬度最佳化與 NotebookLM 公式補渲染。

本儲存庫採 **單一來源（Single Source of Truth）** 架構：所有程式邏輯皆維護於 [`extension/`](./extension/)（Chrome MV3 擴充功能，可免建置直接載入），油猴腳本 [`userscript/gemini-web-optimization.user.js`](./userscript/gemini-web-optimization.user.js) 由建置腳本自動生成與同步。

---

## 功能矩陣（Feature Matrix）

### 1. 核心最佳化與效能模組

| 模組分類 | 功能項目 | 核心機制 / 實作細節 | Gemini | NotebookLM | 對應設定鍵 / 來源 |
| :--- | :--- | :--- | :---: | :---: | :--- |
| **串流 $O(N^2)$ 加速** | KaTeX / MathML LRU 快取 | 攔截 `katex.render` 並以 600 筆 LRU 快取輸出，保留 `\label` 與 `·` 巨集相容性 | ✅ | — | `incrementalStreamRender` / [`stream-boost.js`](./extension/stream-boost.js) |
| **串流 $O(N^2)$ 加速** | HTML 淨化與 Markdown 增量轉換 | 攔截 `zG.sanitize` 與 `ZZf`，採頂層區塊切分（400 筆上限）、共同前綴快取與字元上限（`<= 1.5M` chars） | ✅ | — | `incrementalStreamRender` / [`stream-boost.js`](./extension/stream-boost.js) |
| **串流 $O(N^2)$ 加速** | DOM `replaceWith` 未變更快速跳過 | 支援 Trusted Types（`__gemOptSafeHtml`），節點與結構未變時跳過重排與重建 | ✅ | — | `incrementalStreamRender` / [`stream-boost.js`](./extension/stream-boost.js) |
| **串流 $O(N^2)$ 加速** | 自適應串流渲染節流 | 動態追蹤 `Z5b` 長回答更新節奏並感知使用者互動，避免鎖死主執行緒 | ✅ | — | `incrementalStreamRender` / [`stream-boost.js`](./extension/stream-boost.js) |
| **記憶體與 DOM 瘦身** | 對話輪滑動視窗折疊（Turn Virtualizer） | `IntersectionObserver` 搭配上下 `900px` 預載緩衝與 `ResizeObserver` 高度鎖定，折疊離畫面對話輪 | ✅ | ✅ | `keepTailTurns`、`preloadMargin`、`virtualizeNotebook` |
| **記憶體與 DOM 瘦身** | 長回答內部區塊／清單折疊 | 對長回答中已捲離可視區的段落、程式區塊與清單項目套用折疊，保留末尾穩定區避免閃動 | ✅ | ✅ | `streamContentVisibility`、`keepTailBlocks` |
| **記憶體與 DOM 瘦身** | 已折疊公式 DOM 脫水／按需重繪 | 對話輪折疊離畫面 4 秒後卸載內部 `.math-inline` / `.math-block` DOM；回捲或列印前依 `data-math` 即時重繪（經快取加速） | ✅ | — | `dehydrateFoldedMath` |
| **記憶體與 DOM 瘦身** | 閒置與換頁掃除 | SPA 路由切換與 10 秒閒置自動清理快取與 Performance Marks、剪枝 `containerObservers` 並支援完整 teardown | ✅ | ✅ | [`stream-boost.js`](./extension/stream-boost.js)、[`content.js`](./extension/content.js) |
| **導覽與操作體驗** | 右側快速跳轉導覽條（Minimap） | 懸停預覽使用者提問與模型回答摘要、一鍵跳轉指定輪次，支援於歷史區一鍵「全部載入」 | ✅ | ✅ | `showNavBar` / [`content.js`](./extension/content.js) |
| **導覽與操作體驗** | 列印前自動還原展開 | 觸發 `beforeprint` 時自動解折疊並重繪所有已脫水公式 | ✅ | ✅ | [`content.js`](./extension/content.js) |
| **版面與公式修復** | 閱讀寬度與圖片置中最佳化 | 自訂對話最大寬度（`1200px`）、側邊留白、使用者氣泡寬度，並自動置中窄版圖片卡片 | ✅ | ✅ | `contentMaxWidth`、`centerImages` 等 |
| **版面與公式修復** | NotebookLM 數學公式補渲染與選取修正 | 掃描並以 KaTeX 補渲染未解析的 `\[ ... \]`／`\(...\)` 公式，修正 KaTeX 選取游標偏移問題 | — | ✅ | `renderNotebookMath` / [`content.js`](./extension/content.js) |

### 2. 發行形態能力對照（Chrome Extension vs Userscript）

| 能力 / 特性 | Chrome MV3 擴充功能（`extension/`） | 油猴腳本（`userscript/`） |
| :--- | :---: | :---: |
| **安裝與建置要求** | 免建置，直接載入 `extension/` 或解壓 Release `.zip` | 免建置，單檔點選 **Raw** 即時安裝 |
| **串流 $O(N^2)$ 注入方式** | Manifest `"world": "MAIN"` 原生頁面環境注入 | 由建置腳本自動嵌入 IIFE，透過 `unsafeWindow` 注入 |
| **KaTeX 依賴載入** | 內建離線 [`vendor/katex.min.js`](./extension/vendor/katex.min.js)（無外部 CDN 依賴） | 透過 `@require` 載入 `katex@0.16.11` |
| **即時狀態切換介面** | 工具列圖示點擊開關 ＋ 即時顯示已折疊輪數徽章（`ON` / 數字 / `OFF`） | 腳本管理器選單指令（`GM_registerMenuCommand`） |
| **程式碼同步來源** | **唯一維護來源（Single Source of Truth）** | 由 `npm run build` 自動生成，CI 強制檢查零漂移 |

---

## 安裝方式

### 方式一：Chrome / Chromium 擴充功能（建議）

1. 下載或 clone 本儲存庫（或從 GitHub Releases 下載 `gemini-web-optimization-extension-v*.zip` 並解壓）
2. 開啟 `chrome://extensions`
3. 開啟右上角 **開發人員模式（Developer mode）**
4. 點選 **載入未封裝項目（Load unpacked）**，選擇本專案的 [`extension/`](./extension/) 目錄
5. 點選工具列圖示可一鍵切換自動折疊開關，徽章會即時顯示目前折疊輪數

### 方式二：油猴腳本（Violentmonkey / Tampermonkey）

直接開啟 [`userscript/gemini-web-optimization.user.js`](./userscript/gemini-web-optimization.user.js)（在 GitHub 上點選 **Raw** 即可觸發腳本管理器安裝／更新）。

---

## 專案結構

```text
gemini-web-optimization/
├── extension/                              # 單一實作來源（Chrome MV3 Extension）
│   ├── manifest.json                       # 版本號與權限清單（油猴標頭版本同步來源）
│   ├── background.js                       # Service Worker（徽章狀態與開關切換）
│   ├── content.js                          # 虛擬化折疊、導覽條、公式脫水、版面與 NotebookLM 支援
│   ├── stream-boost.js                     # Gemini MAIN world 增量串流與 KaTeX 快取加速
│   ├── vendor/katex.min.js                 # 離線 KaTeX 執行庫
│   └── icons/                              # 擴充功能圖示（16 / 48 / 128 px）
├── userscript/
│   └── gemini-web-optimization.user.js     # 由 extension/ 自動生成的油猴腳本
├── scripts/
│   └── build-userscript.mjs                # 零外部依賴建置、同步檢查與封裝腳本（Node.js）
├── .github/workflows/ci.yml                # CI 同步驗證與自動封裝
├── package.json
└── LICENSE
```

---

## 開發與建置指令

僅需 Node.js（無需安裝任何第三方 `node_modules`）：

```bash
# 從 extension/ 重新生成 userscript/gemini-web-optimization.user.js
npm run build

# 驗證 JS/JSON 語法、資源完整性，以及油猴腳本是否與 extension/ 完全同步
npm run check

# 生成油猴腳本並將 extension/ 打包至 dist/gemini-web-optimization-extension-v*.zip
npm run pack
```

---

## 參數客製化

所有使用者選項皆位於 [`extension/content.js`](./extension/content.js) 頂部的 `CONFIG`（修改後執行 `npm run build` 即可同步至油猴腳本）：

| 選項 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `contentMaxWidth` | `'1200px'` | 對話內文最大寬度（可改為 `'1000px'`、`'1400px'` 或 `'100%'`） |
| `contentSidePadding` | `'32px'` | 內文區左右合計預留邊距 |
| `userBubbleMaxWidth` | `'min(900px, 85%)'` | 使用者提問氣泡最大寬度 |
| `inputMaxWidth` | `false` | 底部輸入框最大寬度（`false` 維持原生寬度） |
| `centerImages` | `true` | 自動將較窄的大圖片卡片置中 |
| `keepTailTurns` | `1` | 永遠強制保留展開的最後幾輪對話 |
| `preloadMargin` | `'900px 0px'` | 滑動視窗上下預載緩衝區 |
| `streamContentVisibility` | `true` | 長回答串流／瀏覽時折疊離畫面段落與公式 |
| `keepTailBlocks` | `6` | 長回答末尾永遠保持展開的區塊數 |
| `incrementalStreamRender` | `true` | 啟用 KaTeX / HTML 增量快取加速 |
| `dehydrateFoldedMath` | `true` | 對話輪折疊後卸載內部 KaTeX DOM、回捲時重繪 |
| `showNavBar` | `true` | 顯示右側快速跳轉導覽條 |
| `renderNotebookMath` | `true` | 自動補渲染 NotebookLM 未解析公式 |
| `virtualizeNotebook` | `true` | 啟用 NotebookLM 對話滑動折疊 |
