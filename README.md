# gemini-optimize

解決 **Google Gemini (`gemini.google.com`)** 長對話／長數學公式回答串流卡頓（$O(N^2)$ 瓶頸）與記憶體膨脹問題，並包含快速跳轉導覽條、版面加寬與 **NotebookLM (`notebook.google.com`)** 公式補渲染。

本儲存庫採 **單一來源（Single Source of Truth）** 架構：所有邏輯皆維護於 [`extension/`](./extension/)（可直接作為 Chrome MV3 擴充功能載入，無需建置步驟），油猴腳本 [`userscript/gemini-optimize.user.js`](./userscript/gemini-optimize.user.js) 由建置腳本自動生成與同步。

---

## 核心功能

- **消除串流 $O(N^2)$ 卡頓（Stream Boost）**：
  - `katex.render` 與 MathML 輸出結果快取（LRU 600 筆）
  - 針對長 Markdown 進行頂層區塊分割、共同前綴快取與增量 `zG.sanitize` / `ZZf` 轉換
  - `Element.prototype.replaceWith` 未變更節點快速跳過，降低串流期間的 DOM 重建成本
- **滑動視窗折疊與記憶體瘦身（Turn & Block Virtualizer）**：
  - 自動折疊畫面可視範圍外的歷史對話輪（保留可視區與預載緩衝），並對長回答內滑出畫面的段落／清單項目套用區塊折疊
  - **已折疊公式脫水（Dehydrate Folded Math）**：離畫面逾 4 秒自動卸載 KaTeX DOM 樹、回捲或列印時依 `data-math` 即時重繪，大幅降低常駐 DOM 節點數與記憶體佔用
  - 10 秒閒置與 SPA 換對話時自動清理快取與觀察器
- **右側快速跳轉導覽條（Minimap）**：支援懸停預覽提問／回答摘要與一鍵跳轉，並可於需要時載入全部對話輪
- **閱讀區加寬與圖片置中**：自訂對話內文最大寬度、氣泡寬度與圖片置中
- **NotebookLM 支援**：自動補渲染未解析的 `\[ ... \]`／`\(...\)` 公式、修正選取樣式並支援對話滑動折疊

---

## 安裝方式

### 方式一：Chrome / Chromium 擴充功能（免建置）

1. 下載或 clone 本儲存庫（或從 Releases 解壓 `gemini-optimize-extension-v*.zip`）
2. 開啟 `chrome://extensions`
3. 開啟右上角 **開發人員模式（Developer mode）**
4. 點選 **載入未封裝項目（Load unpacked）**，選擇本專案的 `extension/` 目錄
5. 點選擴充功能工具列圖示可一鍵切換自動折疊開關，圖示徽章會即時顯示已折疊輪數

### 方式二：油猴腳本（Violentmonkey / Tampermonkey）

直接開啟 [`userscript/gemini-optimize.user.js`](./userscript/gemini-optimize.user.js)（GitHub 上點 **Raw** 即可觸發腳本管理器安裝）。

支援透過腳本管理器選單切換「自動折疊 / 全部展開」或手動觸發 NotebookLM 公式補渲染。

---

## 專案結構

```text
gemini-optimize/
├── extension/                  # 單一實作來源（Chrome MV3 Extension）
│   ├── manifest.json           # 版本號與權限清單（油猴標頭版本同步來源）
│   ├── background.js           # Service Worker（徽章狀態與開關切換）
│   ├── content.js              # 虛擬化折疊、導覽條、版面加寬與 NotebookLM 支援
│   ├── stream-boost.js         # Gemini MAIN world 增量串流與 KaTeX 快取加速
│   ├── vendor/katex.min.js     # 離線 KaTeX 執行庫
│   └── icons/                  # 擴充功能圖示（16 / 48 / 128 px）
├── userscript/
│   └── gemini-optimize.user.js # 由 extension/ 自動生成的油猴腳本
├── scripts/
│   └── build-userscript.mjs    # 零外部依賴建置、同步檢查與封裝腳本（Node.js）
├── .github/workflows/ci.yml    # CI 同步驗證與自動封裝
├── package.json
└── LICENSE
```

---

## 開發與建置指令

僅需安裝 Node.js（無需 `npm install` 任何第三方套件）：

```bash
# 從 extension/ 重新生成 userscript/gemini-optimize.user.js
npm run build

# 驗證語法、資源完整性，以及油猴腳本是否與 extension/ 完全同步（CI 使用）
npm run check

# 生成油猴腳本並將 extension/ 打包至 dist/gemini-optimize-extension-v*.zip
npm run pack
```

---

## 參數客製化

所有使用者設定皆集中於 [`extension/content.js`](./extension/content.js) 頂部的 `CONFIG` 物件（修改後執行 `npm run build` 即可同步至油猴腳本）：

| 選項 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `contentMaxWidth` | `'1200px'` | 對話內文最大寬度（可設為 `'100%'`） |
| `keepTailTurns` | `1` | 永遠強制保留展開的尾端對話輪數 |
| `preloadMargin` | `'900px 0px'` | 滑動視窗上下預載緩衝區 |
| `streamContentVisibility` | `true` | 長回答內滑出畫面的段落／清單自動折疊 |
| `incrementalStreamRender` | `true` | 啟用 KaTeX 與 HTML 增量快取加速 |
| `dehydrateFoldedMath` | `true` | 折疊對話輪延遲卸載內部 KaTeX DOM |
| `showNavBar` | `true` | 顯示右側快速跳轉導覽條 |
| `renderNotebookMath` | `true` | 自動補渲染 NotebookLM 公式 |
| `virtualizeNotebook` | `true` | 啟用 NotebookLM 對話折疊 |
