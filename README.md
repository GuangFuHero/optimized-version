# 島嶼守望（救災資訊平台）

> 災害發生時，讓民眾、志工與救災單位在同一張地圖上回報災情、媒合任務、掌握站點狀態。

**版本**：每一版的變更見 [Releases](https://github.com/GuangFuHero/optimized-version/releases)｜**部署**：先申請[這些服務](#部署之前要先申請的服務)，再照 [`DEPLOY.md`](DEPLOY.md) 部署｜**授權**：程式碼 GPL-3.0-only，設計素材 CC BY-SA 4.0，名稱與 Logo 不授權（見[授權](#授權)）

這是一套開源、不綁定特定災害的救災協作平台。水災、土石流、地震都可以用：部署一套、設定好災害事件，就能讓民眾求助、志工承接、救災單位調度。歡迎各地的救災社群拿去用、一起維護。

---

## 目錄

1. [平台概覽](#平台概覽)
2. [主要功能](#主要功能)
3. [12 個共用元件](#12-個共用元件)
4. [角色與他們在系統裡做的事](#角色與他們在系統裡做的事)
5. [5 分鐘跑起完整系統（Onboarding Guide）](#5-分鐘跑起完整系統onboarding-guide)
6. [系統需求與支援版本](#系統需求與支援版本)
7. [部署到伺服器](#部署到伺服器)
8. [用在你的災害](#用在你的災害)
9. [技術文件導覽](#技術文件導覽)
10. [參與貢獻](#參與貢獻)
11. [授權](#授權)

---

## 平台概覽

平台分成兩個網站，共用同一個後端與資料庫：

| 網站 | 給誰用 | 說明 |
| :--- | :--- | :--- |
| **前台** | 民眾、志工 | 不用登入就能看地圖、求助單與站點；登入後可以送出求助、承接任務 |
| **管理平台** | 政府單位、NGO、資料檢核員、平台管理員 | 調度任務、分配責任區、管理站點與團隊、看儀表板；要有後台身分才進得去 |

```text
瀏覽器
  ├─ 前台         ─┐
  └─ 管理平台     ─┤  Next.js（同一個 monorepo 的兩個 app）
                   ▼
              FastAPI 後端（REST + GraphQL）
                ├─ PostgreSQL + PostGIS + H3（空間資料）
                └─ Redis（登入 session、流量限制）
```

---

## 主要功能

| 功能 | 說明 |
| :--- | :--- |
| **救災地圖** | 在同一張地圖上看求助單、資源站點、危險區與責任區；可以切換街道圖與衛星影像底圖、篩選類型與狀態。也有清單模式 |
| **求助與任務回報** | 民眾送出求助單，寫明需要的人力、物資或搜救；建單者可以停止招募、刪除單一需求或整張單；修改要在管理平台 |
| **志工媒合** | 志工承接需求、需要時釋出；人數湊滿就自動停止招募。任務狀態由需求自動推算：待處理、處理中、已完成 |
| **資源站點** | 物資、醫療、避難、充電等站點的位置與營運狀態；登入的使用者都可以建議修改，由管理平台審核後更新 |
| **分工與調度** | 在地圖上劃責任區、指派給 NGO；標示危險區；大樓與多樓層的現場可以「看各樓層」逐層管理 |
| **資訊發布** | 公告、志工行前資訊（如何參與、交通、建議攜帶的裝備清單）、單點分享（任務或站點的公開連結） |
| **重複資料查核** | 新增任務或站點時，系統先比對是否已經有類似的資料並提示；疑似重複的配對由人在管理平台審核，任務可以合併 |
| **數據儀表板** | 任務數量與狀態、志工需要與缺口、每日趨勢；可以依地區（到村里）、類型、狀態篩選 |
| **匯入與匯出** | 任務與站點可以用 CSV 或 Excel 批次匯入（有範本可下載）與匯出 |
| **帳號與團隊** | Email 或手機＋密碼、Google、LINE 登入；用邀請連結或 QR Code 加入團隊；每一次修改都留下歷史紀錄，供災後檢討 |

---

## 12 個共用元件

上面的功能由 12 個共用元件組成，元件名稱與《共用元件庫開發規劃報告》相同。元件 1 至 6 為第一階段（2026/06/15），元件 7 至 12 為第二階段（2026/12/15）；v0.1.0 已包含全部 12 個元件。前端的程式位置省略開頭的 `Frontend/libs/modules/src/`。

| # | 元件 | 做什麼 | 主要程式位置 |
| :--- | :--- | :--- | :--- |
| 1 | 二維底圖圖資呈現 | 互動地圖，街道圖與多種衛星影像切換；可開關圖層；記住圖層與篩選偏好（存在瀏覽器） | `map/` |
| 2 | 使用者登入驗證框架 | Email 或手機註冊；Google、LINE 登入；忘記與重設密碼；帳號安全（新增聯絡方式前需先驗證） | `auth/`、`Backend/app/services/auth_*.py` |
| 3 | 任務回報 | 建立任務單（標題、地標、地址、樓層、聯絡人、需求、說明、圖片連結）；完整操作日誌與逐單歷史 | `ticket/`、`Backend/app/services/ticket.py` |
| 4 | 站點回報 | 針對既有資源站點提交修改建議（營運狀態、開放時間、名稱、說明、類型、物資狀態），由管理平台審核 | `station/suggestion/`、`Backend/app/services/suggestion.py` |
| 5 | 需求 / 任務媒合 | 志工承接「需求」（不是整張任務單）；額滿、釋出、停止招募；任務單狀態由需求自動推算 | `ticket/needs/`、`Backend/app/services/ticket_status.py` |
| 6 | 單點分享 | LINE、Facebook、Threads、X 分享；複製連結；QR Code；分享預覽圖（伺服器端產生） | `point-share/` |
| 7 | 志工行前資訊 | 管理平台以 Markdown 編輯，存草稿與發布；前台閱讀、勾選攜帶清單、列印 | `briefing/`、`Backend/app/models/briefing.py` |
| 8 | 緊急資訊公布欄 | 全站橫幅，可指定前台、管理平台或兩邊；手動發布與關閉；上限 50 字 | `announcement/`、`admin/announcement/` |
| 9 | 數據庫分析儀表板 | 任務數量與狀態、志工需要與缺口、每日趨勢；可以依地區、類型、狀態篩選 | `admin/dashboard/`、`Backend/app/api/v1/endpoints/analytics.py` |
| 10 | 工作區域分配 | 在管理平台的地圖上圈選責任區、危險區、標示區，把責任區指派給團隊；前台地圖顯示 | `map/areas.ts`、`Backend/app/services/area.py` |
| 11 | 人工智慧（AI）重複資訊查核 | 新增任務或站點時，依距離、時間、類型與文字相似度比對是否已有類似的資料並提示；疑似重複的配對由人在管理平台審核 | `ticket/help-request/`、`admin/dedup/`、`Backend/app/dedup_engine/` |
| 12 | 直立樓層分層標記 | 管理平台為大樓開啟空間、設定樓層；前台可以看各樓層的任務，並在某一層請求協助 | `building/`、`ticket/admin/space/`、`Backend/app/services/building_map.py` |

元件之間的依賴：底圖 ← 任務回報、站點回報、工作區域分配；登入 ← 任務媒合、站點審核、工作區域分配；任務回報 ← 媒合、儀表板、重複查核、直立樓層。

12 個元件在同一套系統裡一起部署，步驟見 [`DEPLOY.md`](DEPLOY.md)；部署之前要先申請的服務見[這裡](#部署之前要先申請的服務)。

---

## 角色與他們在系統裡做的事

下面是各角色在救災情境裡主要做的事。每個角色實際能看到、能修改哪些資料，由後端的權限設定決定，部署的單位可以調整。

| 角色 | 在哪裡 | 主要做的事 |
| :--- | :--- | :--- |
| **民眾（求助者）** | 前台 | 查看附近的災情與資源站點；送出求助單、說明需要什麼；需求滿足後停止招募；分享求助單給親友 |
| **志工** | 前台 | 找到需要人力的任務並承接；出發前看行前資訊；在「我的任務」追蹤自己承接的工作；回報站點的最新狀況 |
| **政府單位** | 管理平台 | 掌握全區災情與缺口；調度所有任務；劃設責任區與危險區、分派給 NGO；管理站點與單位成員 |
| **NGO（民間救援團隊）** | 管理平台 | 處理自己責任區內的任務與站點；管理團隊成員、用 QR Code 邀請新成員加入 |
| **資料檢核員** | 管理平台 | 審核疑似重複的任務與站點並合併；確保資料正確 |
| **平台管理員** | 管理平台 | 設定災害事件、發布公告與行前資訊、管理所有團隊與人員 |

民眾和志工可以在前台申請成為政府單位或 NGO 的成員、或資料檢核員，由團隊管理員或平台管理員審核。

---

## 5 分鐘跑起完整系統（Onboarding Guide）

在自己的電腦上跑起完整系統，只有這台電腦看得到。不用申請網域或任何第三方服務。

### 1. 事前準備

| 工具 | 版本需求 | 用途 |
| :--- | :--- | :--- |
| **Docker Desktop**（Linux 裝 Docker Engine 與 Compose 外掛即可） | 最新穩定版 | 執行 PostgreSQL（PostGIS + H3）、Redis 與後端 |
| **Node.js** | `>= 22` | 執行前端 |
| **pnpm** | `corepack enable` 自動啟用 | 管理前端 monorepo 與根目錄的指令 |
| **Python + `uv`** | Python `3.13` | `pnpm setup` 會用它建立後端虛擬環境 |

### 2. 初始化與啟動

在專案根目錄執行：

```bash
# 第一次：複製環境變數檔、安裝套件、啟動後端 Docker、建立資料庫，並灌入示範資料
corepack enable
pnpm setup

# 之後每次：啟動後端、前台、管理平台與 UI 元件庫
pnpm dev
```

| 服務 | 網址 |
| :--- | :--- |
| 前台 | <http://localhost:3000> |
| 管理平台 | <http://localhost:3001> |
| 後端 API 文件 | <http://localhost:8000/docs>（REST）、<http://localhost:8000/graphql>（GraphQL） |
| UI 元件庫（Storybook） | <http://localhost:6006> |

`pnpm setup` 會灌入兩個示範災害情境的資料（花蓮光復土石流、宜蘭冬山水災），以及各種角色的示範帳號，帳號清單寫在 [`Backend/scripts/seed_mock_scenarios.sql`](Backend/scripts/seed_mock_scenarios.sql) 的開頭。超級管理員和資料檢核員的示範帳號沒有預設密碼，要進只有他們能看的管理平台畫面，先照 [`Backend/README.md` 的種子資料一節](Backend/README.md#資料庫migration-與種子資料)設定密碼。

本機跟正式環境的差別：

- 簡訊與 Email 驗證碼不會真的寄出，而是印在後端的紀錄裡：`docker compose --project-directory Backend logs -f backend`。
- 不能用 Google、LINE 登入，改用 Email＋密碼。
- 地址不會自動定位成座標，但照樣可以存。

開發與測試的細節見 [`Frontend/README.md`](Frontend/README.md) 與 [`Backend/README.md`](Backend/README.md)。

---

## 系統需求與支援版本

### 使用者的瀏覽器

| 裝置 | 支援的瀏覽器 |
| :--- | :--- |
| 桌機 | Chrome、Edge、Firefox 111 以上；Safari 16.4 以上 |
| 手機 | iPhone：Safari 16.4 以上；Android：Chrome 111 以上 |

這是前端框架 Next.js 預設支援的範圍。手動測試涵蓋桌機 Chrome、桌機 Safari、iPhone Safari 與 Android Chrome；Edge 與 Firefox 在支援範圍內，但沒有列入手動測試。不支援 Internet Explorer。

### 部署環境

| 項目 | 需求 |
| :--- | :--- |
| 作業系統 | Ubuntu 24.04 LTS（[`DEPLOY.md`](DEPLOY.md) 的步驟以這個版本測試） |
| 容器 | Docker Engine 與 Docker Compose 外掛 |
| 硬體 | 最低 2 核心、4 GB 記憶體（要照 `DEPLOY.md` 設定 Swap）；建議 8 GB；可用磁碟空間至少 30 GB |
| 對外連線 | 一個網域，以及 Cloudflare Tunnel 提供 HTTPS |

### 元件版本

以 Docker 映像固定，部署時不用另外安裝：

| 元件 | 版本 | 映像 |
| :--- | :--- | :--- |
| 資料庫 | PostgreSQL 16，含 PostGIS 3.4 與 H3 擴充 | `postgis/postgis:16-3.4`，見 [`Backend/docker/postgres-h3/Dockerfile`](Backend/docker/postgres-h3/Dockerfile) |
| 快取與 session | Redis 7 | `redis:7-alpine` |
| 後端 | Python 3.13（FastAPI） | `python:3.13-slim`，見 [`Backend/Dockerfile`](Backend/Dockerfile) |
| 前台與管理平台 | Node.js 22（Next.js 16） | `node:22-alpine`，見 [`Frontend/Dockerfile`](Frontend/Dockerfile) |

### 支援哪些版本

版本號照語意化版本（`vX.Y.Z`）。哪些版本會收到資安修正、前一版支援多久，見 [`SECURITY.md`](SECURITY.md) 的「支援的版本」；每一版改了什麼，見 [Releases](https://github.com/GuangFuHero/optimized-version/releases)。

---

## 部署到伺服器

要讓別人用網址連進來：**先申請好下面的服務，再照你的情境選一條路部署**。完整步驟都在 [`DEPLOY.md`](DEPLOY.md)。

### 部署之前：要先申請的服務

從零架設一套之前，下面的服務都要先申請好。有些要人工審核、要綁定主機的固定 IP，審核要好幾個工作天，請提早申請。目前的部署腳本（`deploy.sh`）每一組金鑰都要有才能執行，缺任何一組都會停住。每一項怎麼申請、要填哪些網址，見 [`DEPLOY.md` 第 10 節 Step 1](DEPLOY.md#step-1事前申請外部第三方服務需提前準備)。

| # | 服務 | 用途 | 要取得什麼 | 申請時要注意 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | 主機的固定 IP | 簡訊王與 TGOS 的白名單 | 一個固定的對外 IP | 主機在 GCP 的話，在 `DEPLOY.md` Step 2 保留；在自己的電腦架設要向網路業者（ISP）申請。拿到之後才能申請第 4、8 項 |
| 2 | GCP 專案（Secret Manager、Cloud Storage） | 存放金鑰與資料庫備份 | 一個綁定付款方式的 GCP 專案 | 在自己的電腦架設也需要，但不用建 VM |
| 3 | 網域＋Cloudflare Tunnel | 前台與管理平台的網址、HTTPS | 一個網域、Tunnel Token | 把網域的 Nameserver 改到 Cloudflare，生效約數小時到一天 |
| 4 | 簡訊王（KotSMS） | 手機 OTP 驗證碼簡訊 | 帳號、密碼 | 要完成實名制簽名審核（程式預設的簽名是「島嶼守望」，與核准的名稱不符會被電信商攔下）；把固定 IP 加入 API 白名單 |
| 5 | SMTP2GO | Email 驗證碼與通知信 | API Key、已驗證的寄件網域 | 在 DNS 設定 SPF、DKIM，線上即可完成 |
| 6 | Google OAuth | Google 帳號登入 | Client ID、Client Secret | 在 Google Cloud Console 建立網頁應用程式憑證，填入前台的 callback 網址 |
| 7 | LINE Login | LINE 帳號登入 | Channel ID、Channel Secret | 在 LINE Developers 建立 LINE Login Channel，狀態要設為 Published 一般民眾才能登入；填入前台的 callback 網址 |
| 8 | 內政部 TGOS 門牌定位 | 地址與座標互轉 | 兩項服務各自的 APPID、API KEY | 申請「全國門牌位置比對服務」與「坐標回傳門牌服務」；IP 申請表要蓋組織大小章、綁定固定 IP，審核約數個工作天 |

### 選一條路部署

| 情境 | 從哪裡開始 |
| :--- | :--- |
| 在 GCP 從零架設一套（正式環境） | [`DEPLOY.md` 第 10 節：從零架設雲端環境](DEPLOY.md#10-從零架設雲端環境one-time-bootstrap) |
| 在自己的電腦（Ubuntu＋Docker）架設，讓別人連進來（僅供測試） | [`DEPLOY.md` 第 10 節開頭](DEPLOY.md#在自己的電腦上架設要先知道的事) |
| 更新已經架好的環境（不用再申請） | [`DEPLOY.md` 第 2 節：日常部署速查](DEPLOY.md#2-日常部署速查tldr) |

部署方式：一台主機用 Docker Compose 跑前台、管理平台、後端、資料庫與 Redis，透過 Cloudflare Tunnel 提供 HTTPS。`deploy.sh` 一個指令完成資料庫備份、建置、migration 與健康檢查，也能退回指定版本；備份在每次部署前做一次，保留 30 天，平常沒有排程備份。

各環境要填的環境變數，對照表在 [`DEPLOY.md` 第 6 節](DEPLOY.md#6-環境變數cookiecloudflare-tunnel-與第三方服務設定)；本機的值寫在 [`Backend/.env.example`](Backend/.env.example) 與 [`Frontend/.env.example`](Frontend/.env.example)。地圖底圖與門牌查詢的使用條款見 [`MAP_TERMS.md`](MAP_TERMS.md)。

---

## 用在你的災害

部署好之後，大致照這個順序開始：

1. **建立第一個平台管理員**：見 [`DEPLOY.md` 第 10 節 Step 7](DEPLOY.md#step-7建立第一個超級管理員帳號super_admin)。
2. **設定災害事件**：在管理平台的「設定」填入災害名稱、災害類型、開始時間與地圖的預設位置。
3. **建立團隊、邀請成員**：政府單位與 NGO 各自建立團隊，用邀請連結或 QR Code 讓成員加入。
4. **匯入既有資料**：已經有的站點或任務清單，可以用管理平台的匯入功能（CSV 或 Excel，有範本）一次匯入。
5. **劃責任區**：在管理平台的互助地圖劃好責任區，分派給負責的團隊。
6. **換成你的名稱與 Logo**：「島嶼守望」「光復超人」的名稱與 Logo 不在開源授權範圍內，要換的檔案列在 [`LICENSING.md`](LICENSING.md)。

---

## 技術文件導覽

| 想了解 | 看這裡 |
| :--- | :--- |
| 前端架構、開發方式 | [`Frontend/README.md`](Frontend/README.md)、[`Frontend/docs/README.md`](Frontend/docs/README.md) |
| 後端架構、開發方式 | [`Backend/README.md`](Backend/README.md) |
| 資料庫結構（ER 圖） | [`Backend/Spec/Docs/er-diagram.md`](Backend/Spec/Docs/er-diagram.md)；實際的 schema 以 [`Backend/alembic/versions/`](Backend/alembic/versions/) 的 migration 為準 |
| 任務與站點的欄位定義 | [`Backend/Spec/Docs/mapping-tasks.csv`](Backend/Spec/Docs/mapping-tasks.csv)、[`Backend/Spec/Docs/mapping-stations.csv`](Backend/Spec/Docs/mapping-stations.csv) |
| API | 執行中的後端 `/docs`（REST）與 `/graphql`；前端使用的契約檔 [`schema.graphql`](Frontend/libs/data-access/src/graphql/schema.graphql)、[`openapi.json`](Frontend/libs/data-access/src/rest/openapi.json)；摘要見 [`Frontend/docs/database-schema.md`](Frontend/docs/database-schema.md) |
| 各功能的規格與設計決策 | [`Backend/Spec/`](Backend/Spec/)：每個功能一個資料夾，`spec.md` 是規格，`decisions.md` 是決策紀錄（ADR） |
| 設計稿與設計系統 | [`Design/GUIDE.md`](Design/GUIDE.md)、[`Frontend/docs/design-system.md`](Frontend/docs/design-system.md) |
| 部署、備份、金鑰輪替 | [`DEPLOY.md`](DEPLOY.md) |
| 第三方套件與授權 | [`SBOM/README.md`](SBOM/README.md)、[`LICENSING.md`](LICENSING.md) |

```text
Frontend/   前端 monorepo（Nx + pnpm）：前台 apps/demo、管理平台 apps/admin、共用 UI 與資料存取層
Backend/    後端（FastAPI + Strawberry GraphQL + PostgreSQL/PostGIS/H3 + Redis，Python 3.13）
Design/     設計稿導覽（設計稿本身在 sucrelindesign 分支）
.github/    CI 與自動化設定
```

---

## 參與貢獻

歡迎送 issue 和 PR，程式、設計、測試、文件、翻譯都很需要。

- **怎麼貢獻**：[`CONTRIBUTING.md`](CONTRIBUTING.md)。第一次送 PR 要先簽個人貢獻者授權協議（CLA），PR 上會有提示。
- **行為準則**：[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)。
- **資安問題**：**不要**開公開的 issue，照 [`SECURITY.md`](SECURITY.md) 私下通報。
- **貢獻者**：[`CONTRIBUTORS.md`](CONTRIBUTORS.md)。

---

## 授權

- **程式碼與技術文件**（包括設計的文字說明）：GNU GPL v3.0 only，全文見 [`LICENSE`](LICENSE)。
- **設計素材**（圖示、插圖、吉祥物「光復寶寶」、UI 設計稿、畫面）：CC BY-SA 4.0，作者標示「島嶼守望團隊」。
- **名稱與 Logo**（「Wan Guard 島嶼守望-光復超人」等）：不在任何開源或創用 CC 授權範圍內。部署自己的版本時，請換成你自己的名稱與 Logo。
- **第三方內容**：套件見 [`SBOM/README.md`](SBOM/README.md)，地圖與地址服務的條款見 [`MAP_TERMS.md`](MAP_TERMS.md)。

每一類內容的範圍、字型與圖示的授權，見 [`LICENSING.md`](LICENSING.md)。
