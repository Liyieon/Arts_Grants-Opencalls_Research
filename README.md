# 徵件・補助情報站（Arts Grants & Open Calls）

蒐集國內外新媒體、影像、創作計畫的徵件、補助、駐村、合作消息，用標籤篩選，每週一自動更新並標出新增與變更。

> 目前完成第一到第四階段與團隊功能：自動爬取、整理、每週更新、網頁內提交表單、團隊收藏、試算表分類總表、GitHub Pages 部署。

## 使用方式（給夥伴）

- 左側勾選標籤篩選：同一類內是「或」，不同類之間是「且」。
- 篩選結果會寫進網址，直接複製網址就能分享同一組條件。
- 已截止的項目預設隱藏，勾「顯示已截止」或篩選「狀態：已截止」即可看到。
- 卡片上的標記：`新` 本週新增、`已變更` 本週內容有更動；左上角圓點是剩餘天數，實心＝14 天內截止。
- 看到社群上（FB / X / IG / Muse 整理）的消息，按「提交消息」在跳出的視窗填寫送出（需先輸入團隊密語、選好名字）。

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
| `html` | 一般列表頁 | `item`（CSS selector），可加 `list_url` 或 `list_urls`（多頁）、`title_strip`、`include`、`exclude`、`trust_relevance` |
| `moc_api` | 文化部獎補助資訊網專用 | — |
| `manual` | 不自動抓（如 Cloudflare 擋機器人），走提交表單 | — |

新增來源：在 `sources.yaml` 填好 `list_url` 與 `item`，先用 `--dry-run --source <id>` 看結果，確認後把 `verified` 改成 `true`。

### 來源現況（2026-12-11 實測）

| 狀態 | 來源 |
|---|---|
| 自動抓取 | 國藝會、臺北市文化局（最新消息＋轉知訊息）、C-LAB（徵件公告）、北美館（首頁消息）、國美館（公告）、Ars Electronica、transmediale、e-flux、ArtConnect、Eyebeam、TransArtists |
| 暫停：robots.txt 禁止 | 文化部獎補助資訊網（2026-12-11 起 robots.txt 改為禁止所有爬蟲；已收錄項目保留到截止或 8 週） |
| 人工提交 | 文策院、Rhizome（Cloudflare 擋）、高美館（JavaScript 載入）、數位藝術基金會（robots 禁止，相關網站 RSS 疑遭入侵）、Creative Capital、Lumen Prize（每年一次，無列表） |
| 停用 | STRP（已停辦） |

抓到 0 筆不代表壞掉：北美館、transmediale、e-flux 只留標題含徵件字樣的項目，當週沒有就是 0。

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
| `weekly.yml` | 每週一約 07:17（台灣，GitHub 可能延遲數小時），或在 Actions 頁手動 Run | 爬取 → 規則整理 → Claude Code 校對（最多 40 筆）→ 合併 → commit |
| `submissions.yml` | 每小時，或網站有人送出後立刻（後台設了 `GH_TOKEN`） | 讀試算表「人工提交」→ 檢查欄位 → 寫入 `data/inbox/` → 重建 → commit → 觸發部署；沒變動就什麼都不做 |
| `inbox.yml` | 有人用 GitHub Issue 表單提交（備用管道，只收協作者） | 檢查欄位 → 收錄 → 回覆並關閉 Issue；格式錯會留言請對方修改 |
| `deploy.yml` | main 有更新，或 weekly / inbox 跑完，或 submissions 推送後 | 把網站與資料發布到 GitHub Pages，再通知試算表刷新 |

一次性設定（repo 擁有者）：

1. Settings → Pages → Source 選 **GitHub Actions**。
2. 在自己電腦執行 `claude setup-token`，把產生的 token 存到 Settings → Secrets and variables → Actions，名稱 `CLAUDE_CODE_OAUTH_TOKEN`。不要貼到聊天、Issue 或程式碼裡。
   沒設也能跑，只是不做 AI 校對。AI 用量算在你的 Claude 訂閱額度內。
3. （選用）Settings → Collaborators 加入夥伴，他們才能用 GitHub Issue 備用管道提交。

安全設計：詳情頁文字視為不可信資料。AI 步驟只給讀寫檔案的工具（不能執行指令、不能上網），之後只保留它在 `data/ai/` 的變更。

## 團隊收藏

打開網站會先問團隊密語、再選「你是哪位」，選完右上角顯示「<名字> 上線中」。之後每張卡片右下角的書籤可以收藏；別人的收藏會在標籤旁顯示他的顏色圓點，篩選面板也多一組「收藏」。密語與身分記在這台電腦的瀏覽器裡，下次不用再輸入。不知道密語的人照樣能瀏覽，只是不能收藏。

使用者清單、收藏與網頁提交都存在一份 Google 試算表，由 Apps Script 提供讀寫（`backend/apps-script.gs`），不花錢。

試算表分頁：

| 分頁 | 內容 | 誰寫入 |
|---|---|---|
| `users` | 使用者名單 | 後台頁 |
| `favorites` | 每一筆收藏一列：收藏時間、使用者、項目標題、截止日、狀態、類型、領域、地區、資格、主辦、金額、連結、來源。前兩欄 `user_id`、`item_id` 給網站讀，**請勿手動修改**；其餘欄位每次收藏、改名、同步時自動重寫 | 網站、後台頁、同步 |
| `人工提交` | 網站「提交消息」送出的每一筆；`狀態` 欄：待收錄 / 已收錄 / 已下架 / 刪除 | 網站送出；狀態由同步更新；可手動修改 |
| `自動蒐集` | 網站自動抓到的全部項目，依截止日排序；`收藏者` 欄列出收藏了這筆的人 | 同步，每次覆寫；收藏者隨收藏即時更新 |
| `被阻擋來源` | 不自動抓（Cloudflare、robots 禁止、需 JavaScript、每年一次）或目前抓取失敗的來源，附網址、原因、上次成功時間 | 同步，每次覆寫 |
| `_items`（隱藏） | 網站上全部項目的對照表，用來把收藏的 id 換成文字 | 同步，每次覆寫 |

同步時機：每次網站部署完成後（`deploy.yml` 呼叫 `?action=sync`，指定該次 commit），加上每天 09:00 一次。資料來源是 repo 裡公開的 `data/*.json`。

改「人工提交」某一列，一小時內網站跟著更新；把 `狀態` 改成 `刪除` 或刪掉整列，網站就拿掉它。提交者名字只留在試算表，不進公開資料。

### 一次性設定（管理者）

1. 開一份新的 Google 試算表 → 擴充功能 → Apps Script，把 `backend/apps-script.gs` 全部貼上，存檔。
2. 上方函式選單選 `setup` → 執行（第一次會要求授權，包含「連線到外部服務」與「定時執行」）。試算表會多出 `users`（已填入張揚、子子、小連）、`favorites`、`人工提交`、`自動蒐集`、`被阻擋來源`（和隱藏的 `_items`），並建立每天 09:00 的同步；既有收藏會在這時補上文字欄位。已經跑過舊版 `setup` 的話，更新程式碼後再跑一次即可，已有資料不會被覆蓋。
3. 專案設定（齒輪）→ 指令碼屬性，新增兩個：
   - `TEAM_PASS`：團隊密語，告訴夥伴。
   - `ADMIN_PASS`：管理密碼，只有你知道。兩個請用不同的值。
4. 部署 → 新增部署作業 → 類型「網頁應用程式」，執行身分「我」，存取權「所有人」→ 部署，複製結尾是 `/exec` 的網址。
5. 把網址填進 `site/team.js` 最上面的 `API_URL`，commit、推送。
6. （選用）讓提交幾分鐘內就上線：GitHub → Settings → Developer settings → Fine-grained tokens → 建一個只限這個 repo、權限只開 **Actions: Read and write** 的 token，存到 Apps Script 指令碼屬性 `GH_TOKEN`。沒設的話每小時整點過 23 分收一次。token 只放在指令碼屬性，不要貼到聊天或程式碼。

之後改了 Apps Script 程式碼，要用「管理部署作業 → 編輯 → 新版本」更新，網址不變。

### 管理使用者

後台是 `site/` 裡一個檔名隨機的 `manage-….html`，網站上沒有任何連結指向它。輸入管理密碼後可以新增、改名、換顏色、停用或刪除使用者。停用的人不出現在登入選單但收藏保留；刪除會一併刪除他的收藏。

注意：repo 是公開的，所以後台檔案本身任何人都找得到，**真正擋人的是管理密碼**（在 Apps Script 伺服器端檢查，不在網頁裡）。密碼連續錯 20 次會鎖 10 分鐘。團隊密語同理，只防路人，不是帳號系統：知道密語的人可以用任何身分收藏。

### 本機測試（不用部署）

網址加 `?mock=1`（只在 localhost 有效）會改用瀏覽器裡的假後台：團隊密語 `demo`、管理密碼 `admin`，資料存在 localStorage。提交表單在假後台只檢查欄位，不會寫入任何地方。

### 用 Meta Muse 找社群消息

在 Muse 問類似：「列出 @帳號A、@帳號B 最近兩週發的徵件、補助、駐村貼文，每則給我標題、截止日、金額、原始貼文連結。」
打開原始貼文確認後，用網站右上角「提交消息」填寫，消息來源選「Muse 整理」。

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
data/inbox/                 夥伴提交（s*.json 來自網站表單、數字檔名來自 Issue）
scraper/                    main.py（爬列表）、build.py（整理合併）、inbox.py（收提交）、extract.py、taxonomy.py、fetchers/、prompts/enrich.md
site/                       網站：index.html、app.js、styles.css、team.js（收藏後台連線）、manage-*.html＋admin.js（使用者管理）
backend/apps-script.gs      團隊後台：收藏、提交、試算表同步（貼到 Google 試算表的 Apps Script）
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

- `site/app.js` 的 `CONFIG.repo`：GitHub repo。`API_URL` 空白（沒有後台）時，「提交消息」改連到這個 repo 的 Issue 表單。
- `CONFIG.closingSoonDays`：「即將截止」的天數門檻，預設 14。
- `site/team.js` 的 `API_URL`：團隊收藏後台網址（見「團隊收藏」）。空白時不顯示收藏功能。

## 路線圖

1. ✅ 骨架：結構、來源清單、範例資料、篩選網站
2. ✅ RSS / HTML 爬取，跑通 5 個代表來源（文化部、國藝會、TransArtists、ArtConnect、Ars Electronica）
3. ✅ 規則式整理 + Claude Code（訂閱）校對層、變更偵測、changelog
4. ✅ GitHub Actions 每週一早上（台灣）排程、Issue 表單、Pages 部署
5. IG Graph API（Business Discovery）；查證 Meta Model API 是否開放 `content_search`
6. 擴充完整來源、README 補 Muse 提問範本
