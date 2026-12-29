# GemOpt — Improve UX and Performance for Gemini Web & NotebookLM

提升 **Google Gemini (`gemini.google.com`)** 與 **NotebookLM (`notebook.google.com`)** 長對話與數學公式的流暢度與閱讀寫作體驗（非官方擴充功能，與 Google 無關）。

---

## 安裝方式

提供兩種免費安裝方式（透過 GitHub Releases 與 Raw 連結分發），任選一種即可：

### 方式一：Chrome 擴充功能（推薦）

1. 從 GitHub **Releases** 下載最新版的 `gemini-web-optimization-extension-v*.zip` 並解壓（或直接 Clone 本專案）
2. 打開 Chrome 網址列前往 `chrome://extensions`
3. 開啟右上角 **開發人員模式**
4. 點選 **載入未封裝項目**，選擇解壓後的資料夾（或專案內的 [`extension/`](./extension/)）

> 點擊工具列擴充功能圖示可隨時切換開關，圖示徽章會顯示目前已折疊的對話輪數。

### 方式二：油猴腳本（支援自動更新，適用桌面 & iOS Safari Userscripts）

1. 確認已安裝 **Violentmonkey / Tampermonkey**（桌面），或 iOS Safari 的 **Userscripts** 等腳本管理器
2. 點開 [`userscript/gemini-web-optimization.user.js`](./userscript/gemini-web-optimization.user.js) 並點右上角 **Raw**（腳本已內建 `@updateURL` / `@downloadURL`，安裝後會自動檢查更新）
3. 在彈出的腳本管理器頁面點選 **安裝** 即可

> 手機端觸控裝置支援於右側導覽條**按住上下滑動預覽跳轉**，並於導覽條頂端提供頁內折疊開關。

---

## 功能矩陣

### 核心功能對照

| 功能分類 | 功能項目 | 說明 | Gemini | NotebookLM |
| :--- | :--- | :--- | :---: | :---: |
| **串流加速** | 數學公式快取與容錯 | 重複公式命中快取消除卡頓，並自動修復常見雙重上下標語法錯誤 | ✅ | — |
| **串流加速** | 增量內容更新與節流 | 僅更新變動中的尾端段落與節點，維持串流與操作順暢 | ✅ | — |
| **記憶體瘦身** | 對話輪自動折疊 | 自動收合畫面可視範圍外的歷史對話，保留上下預載緩衝 | ✅ | ✅ |
| **記憶體瘦身** | 長回答分段折疊 | 自動折疊單一長回答內已捲離畫面的早期段落與清單項目 | ✅ | ✅ |
| **記憶體瘦身** | 離畫面公式卸載與重繪 | 折疊對話輪延遲釋放內部公式 DOM，回捲或列印時自動重繪 | ✅ | — |
| **記憶體瘦身** | 自動資源清理 | 切換對話或閒置時自動釋放暫存與監聽器，降低長期分頁佔用 | ✅ | ✅ |
| **導覽體驗** | 右側快速跳轉導覽條 | 懸停預覽提問與回答摘要、一鍵跳轉指定輪次或全部載入 | ✅ | ✅ |
| **導覽體驗** | 列印自動展開 | 列印頁面時自動還原所有已折疊內容與公式 | ✅ | ✅ |
| **版面與公式** | 閱讀寬度與圖片置中 | 放寬對話顯示區域、微調氣泡寬度，並自動置中窄版圖片卡片 | ✅ | ✅ |
| **版面與公式** | 未解析公式補渲染 | 自動補渲染 NotebookLM 中未轉換的 `\[ ... \]`／`\(...\)` 公式並修正選取樣式 | — | ✅ |
| **版面與公式** | 公式部分複製修正 | 僅選取公式子區段時只複製所選內容，防止被強制整條展開並清理隱藏字元與異常換行 | ✅ | ✅ |
| **版面與公式** | 使用者氣泡自動渲染 | 自動將使用者提問氣泡內的 LaTeX（`$...$`／`$$...$$`／`\[...\]`／`\(...\)`）與 Markdown 轉成排版與公式，不影響編輯與複製 | ✅ | ✅ |
| **寫作輔助** | Composer 游標公式氣泡 | 輸入框游標進入公式時自動於上方浮出單公式即時預覽（含未閉合提醒與 KaTeX 語法報錯） | ✅ | ✅ |
| **寫作輔助** | Composer 即時 Markdown 排版 | 在 Gemini 輸入框內即時套用真正的粗體、斜體、行內碼、刪除線、標題與引用排版，同時保留原碼送出並柔化定界符 | ✅ | — |

### 安裝版本差異

| 項目 | Chrome 擴充功能 | 油猴腳本 |
| :--- | :---: | :---: |
| **開關與狀態操作** | 工具列點擊切換 ＋ 圖示數字徽章 | 腳本管理器選單指令切換 |
| **KaTeX 公式庫** | 直接複用頁面原生 KaTeX（免打包、對齊版本） | 直接複用頁面原生 KaTeX（無需外部 CDN） |
| **支援網域** | `gemini.google.com`、`notebook.google.com` | `gemini.google.com`、`notebook.google.com` |

---

## 進階設定（選用）

如需調整預設參數（例如對話最大寬度、預載緩衝或開關個別功能），可修改 [`extension/content.js`](./extension/content.js) 頂部的 `CONFIG`：

| 選項 | 預設值 | 說明 |
| :--- | :--- | :--- |
| `contentMaxWidth` | `'1200px'` | 對話內文最大寬度（可設為 `'1000px'`、`'1400px'` 或 `'100%'`） |
| `contentSidePadding` | `'32px'` | 內文區左右合計預留邊距 |
| `userBubbleMaxWidth` | `'min(900px, 85%)'` | 使用者提問氣泡最大寬度 |
| `inputMaxWidth` | `false` | 底部輸入框最大寬度（`false` 維持原生寬度） |
| `centerImages` | `true` | 自動將較窄的大圖片卡片置中 |
| `keepTailTurns` | `1` | 永遠保持展開的尾端對話輪數 |
| `preloadMargin` | `'900px 0px'` | 滑動視窗上下預載緩衝區 |
| `streamContentVisibility` | `true` | 長回答串流／瀏覽時折疊離畫面段落與公式 |
| `keepTailBlocks` | `6` | 長回答末尾永遠保持展開的區塊數 |
| `incrementalStreamRender` | `true` | 啟用串流增量加速 |
| `dehydrateFoldedMath` | `true` | 對話輪折疊後卸載內部公式 DOM、回捲時重繪 |
| `showNavBar` | `true` | 顯示右側快速跳轉導覽條 |
| `renderNotebookMath` | `true` | 自動補渲染 NotebookLM 未解析公式 |
| `virtualizeNotebook` | `true` | 啟用 NotebookLM 對話滑動折疊 |
| `fixPartialFormulaCopy` | `true` | 選取公式部分內容並複製時僅複製所選區段並清理 KaTeX 隱藏字元 |
| `renderUserBubbleMarkdown` | `true` | 自動渲染使用者對話氣泡內的 LaTeX 與 Markdown 語法 |
| `composerMathPopover` | `true` | 輸入框游標進入公式時自動顯示單公式即時預覽氣泡 |
| `composerMarkdownFormat` | `true` | 在 Gemini 輸入框即時套用真正的 Markdown 格式（粗體、斜體、行內碼、刪除線、標題、引用） |

---

## 開發建置（維護用）

需 Node.js（無需安裝外部套件）：

```bash
npm run build   # 依 extension/ 重新生成油猴腳本
npm run check   # 檢查語法與雙版本是否同步
npm run pack    # 打包擴充功能壓縮檔至 dist/
```
