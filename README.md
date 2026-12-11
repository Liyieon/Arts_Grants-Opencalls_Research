# 徵件・補助情報站（Arts Grants & Open Calls）

蒐集國內外新媒體、影像、創作計畫的徵件、補助、駐村、合作消息，用標籤篩選，每週一自動更新並標出新增與變更。

> 目前是**第一階段**：網站介面 + 範例資料。爬蟲、自動更新尚未接上。

## 使用方式（給夥伴）

- 左側勾選標籤篩選：同一類內是「或」，不同類之間是「且」。
- 篩選結果會寫進網址，直接複製網址就能分享同一組條件。
- 已截止的項目預設隱藏，勾「顯示已截止」或篩選「狀態：已截止」即可看到。
- 卡片上的標記：`NEW` 本週新增、`已變更` 本週內容有更動、`即將截止` 14 天內截止。
- 看到社群上（FB / X / IG / Muse 整理）的消息，按「提交消息」填表（Issue 表單，第四階段啟用）。

## 本機預覽

```powershell
py -m http.server 5280 --directory "Arts_Grants n Opencalls_Research"
```

在 `Tool Web` 資料夾執行，然後開啟 http://localhost:5280/site/

## 爬蟲（第二階段）

```powershell
py -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m scraper.main --dry-run          # 只顯示，不寫檔
.venv\Scripts\python -m scraper.main --source ncaf      # 只跑一個來源
.venv\Scripts\python -m scraper.main                    # 全部
```

在專案資料夾執行。輸出 `data/raw/<來源>.json`（列表頁候選項目）並更新 `data/sources_status.json`。
每個來源記錄 `page_hash`，再跑一次若列表沒變就顯示「無變動」；單一來源失敗不影響其他來源。
會遵守各站 robots.txt 與 crawl-delay。

抓取方式（`sources.yaml` 的 `method`）：

| method | 用途 | 必填欄位 |
|---|---|---|
| `rss` | RSS / Atom | `feed` |
| `html` | 一般列表頁 | `item`（CSS selector），可加 `list_url`、`title_strip`、`include`、`exclude` |
| `moc_api` | 文化部獎補助資訊網專用 | — |
| `manual` | 不自動抓（如 Cloudflare 擋機器人），走提交表單 | — |

新增來源：在 `sources.yaml` 填好 `list_url` 與 `item`，先用 `--dry-run --source <id>` 看結果，確認後把 `verified` 改成 `true`。

## 整理與變更偵測（第三階段）

```powershell
.venv\Scripts\python -m scraper.build              # 抓新項目詳情頁 → 規則整理 → 合併 AI 結果 → 比對變更
.venv\Scripts\python -m scraper.build --no-fetch   # 只用已快取的詳情頁（AI 整理完後重建用）
```

分兩層，**不需額外付費**：

1. **規則層（免費，每次都跑）**：`scraper/extract.py`、`scraper/taxonomy.py` 從詳情頁抓截止日（含民國年）、金額、類型、領域、地區、資格、費用，並判斷是否與新媒體/影像/創作相關。不相關的放進 `data/excluded.json`，方便檢查規則有沒有誤殺。
2. **AI 層（用 Claude 訂閱）**：Claude Code 依 `scraper/prompts/enrich.md` 處理 `data/enrich_queue.json`，把校對結果寫進 `data/ai/<key>.json`，再跑一次 `build --no-fetch` 合併。
   AI 結果記著當時頁面內容的 `text_hash`；來源頁面改了就自動失效、重新排隊，所以只有新增或變動的項目會再送 AI。
   本機手動執行：在專案資料夾開 Claude Code，說「依 scraper/prompts/enrich.md 處理佇列」。第四階段改由 Actions 每週自動跑。

變更偵測：每筆以 `key`（來源＋標題）追蹤；標題、截止日、開始日、金額、費用有變就寫 `change_note` 並更新 `last_changed`。AI 只是校正欄位時不算變更。
從列表消失的項目：有截止日的保留到截止後 30 天，沒截止日的保留 8 週，讓網站還能顯示「已截止」。
每次的新增、變更、移除記在 `data/changelog/<日期>.json`（同一天多次執行會合併）。網站詳情頁會標出尚未經 AI 校對的項目。

## 自動化（第四階段）

網站：https://liyieon.github.io/Arts_Grants-Opencalls_Research/

| 工作流程 | 何時跑 | 做什麼 |
|---|---|---|
| `weekly.yml` | 每週一 08:00（台灣），或在 Actions 頁手動 Run | 爬取 → 規則整理 → Claude Code 校對（最多 40 筆）→ 合併 → commit |
| `inbox.yml` | 有人用「提交消息」表單開 Issue | 檢查欄位 → 收錄 → 回覆並關閉 Issue；格式錯會留言請對方修改 |
| `deploy.yml` | main 有更新，或上面兩個跑完 | 把網站與資料發布到 GitHub Pages |

一次性設定（repo 擁有者）：

1. Settings → Pages → Source 選 **GitHub Actions**。
2. 在自己電腦執行 `claude setup-token`，把產生的 token 存到 Settings → Secrets and variables → Actions，名稱 `CLAUDE_CODE_OAUTH_TOKEN`。不要貼到聊天、Issue 或程式碼裡。
   沒設也能跑，只是不做 AI 校對。AI 用量算在你的 Claude 訂閱額度內。
3. Settings → Collaborators 加入夥伴。表單只收錄協作者的提交（repo 是公開的，避免陌生人灌資料）。

安全設計：詳情頁文字視為不可信資料。AI 步驟只給讀寫檔案的工具（不能執行指令、不能上網），之後只保留它在 `data/ai/` 的變更。

### 用 Meta Muse 找社群消息

在 Muse 問類似：「列出 @帳號A、@帳號B 最近兩週發的徵件、補助、駐村貼文，每則給我標題、截止日、金額、原始貼文連結。」
打開原始貼文確認後，用網站右上角「提交消息」填表，消息來源選「Muse 整理」。

## 結構

```
sources/sources.yaml        消息來源清單（人工維護；verified=false 表示尚未實測）
data/opportunities.json     主資料（scraper.build 產生）
data/excluded.json          判定不相關的項目（檢查規則用）
data/enrich_queue.json      待 AI 整理的項目
data/sources_status.json    各來源最近一次抓取狀態
data/raw/                   各來源列表頁候選項目（scraper.main 產生）
data/details/               詳情頁文字快取
data/ai/                    AI 整理結果（每筆一檔）
data/changelog/             每次執行的新增/變更/移除紀錄
scraper/                    main.py（爬列表）、build.py（整理合併）、extract.py、taxonomy.py、fetchers/、prompts/enrich.md
site/                       網站：index.html、app.js、styles.css（純前端，無建置步驟）
index.html                  導向 site/
```

## 資料格式（opportunities.json 每筆）

| 欄位 | 說明 |
|---|---|
| id | 唯一代號 |
| title / title_en | 中英標題 |
| org / source_id / url | 機構、來源代號、原始公告網址 |
| type | 徵件、補助、駐村、合作/委託、獎項、展演徵件 |
| fields | 領域標籤（陣列） |
| region | 台灣、亞洲、歐洲、北美、全球/線上 |
| eligibility | 個人、團體、學生/青年、限國籍、不限 |
| deadline | `YYYY-MM-DD`；`null` 表示常態開放 |
| amount / fee | 金額說明；免報名費 / 需報名費 |
| summary | 摘要 |
| open_date | 開始受理日 |
| first_seen / last_changed / last_seen | 首次收錄日、最後變更日、最後一次在來源出現（`YYYY-MM-DD`） |
| change_note | 變更說明 |
| key | 追蹤用代號（來源＋標題的雜湊） |
| enriched | 是否經 AI 校對 |
| origin | scraper（自動）/ inbox（夥伴提交） |

狀態（開放中、即將截止、已截止）與「本週新增、變更」由網站依日期即時計算，不存檔。

## 設定

- `site/app.js` 的 `CONFIG.repo`：填入 GitHub repo（如 `your-org/arts-opencalls`）後，「提交消息」會連到 Issue 表單。
- `CONFIG.closingSoonDays`：「即將截止」的天數門檻，預設 14。

## 路線圖

1. ✅ 骨架：結構、來源清單、範例資料、篩選網站
2. ✅ RSS / HTML 爬取，跑通 5 個代表來源（文化部、國藝會、TransArtists、ArtConnect、Ars Electronica）
3. ✅ 規則式整理 + Claude Code（訂閱）校對層、變更偵測、changelog
4. ✅ GitHub Actions 每週一 08:00（台灣）排程、Issue 表單、Pages 部署
5. IG Graph API（Business Discovery）；查證 Meta Model API 是否開放 `content_search`
6. 擴充完整來源、README 補 Muse 提問範本
