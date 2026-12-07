# Feature Specification: 向量地圖與共用地圖元件 Vector Map

**Feature Branch**: `030-vector-map`
**Created**: 2026-11-29
**Status**: Draft
**Input**: 把 map-lab 原型（實驗分支 `exp/map-lab`）調好的地圖搬進正式網站：先換前台首頁的地圖，用訪客與登入兩種身分測過，再換後台。地圖做成前台、後台共用的獨立元件，後台需要的新功能以「加元件」的方式補，不在兩邊各做一次。

## 概述

現在前台與後台的地圖用 Leaflet 畫點陣圖磚：預設底圖是瀏覽器直接向 OpenStreetMap 取的 PNG（另有經後端轉抓的選項），
衛星是國土測繪中心、NASA GIBS、EOX 的影像，經後端 `GET /api/v1/map/tile/{type}/{source}/{z}/{x}/{y}` 轉抓並存 Redis
（設計見 `Spec/Docs/map-tile-service-design.md`，各服務條款見 `MAP_TERMS.md`）。

改成 map-lab 的做法：deck.gl＋tangram.gl 畫**向量地圖**（底圖、等高線、縣市界、3D 建物、地形），疊加層（工單、站點、建物、群聚、區域）沿用 map-lab 的設計。
後端同一支端點改為提供畫地圖需要的**資料**，而不是圖片。

```
現在                                          改後
前台、後台 ─► 地圖頁面邏輯 ─► Leaflet          前台、後台 ─► 地圖頁面邏輯 ─► 共用地圖元件（deck.gl＋tangram.gl）
                         └► 點陣圖磚（PNG/JPEG）                         └► 向量圖磚（protobuf）＋衛星影像
```

## User Scenarios & Testing

### User Story 1 — 前台訪客與登入者看到新地圖 (Priority: P1)

民眾打開前台首頁（地圖），看到 map-lab 的淺色底圖與等高線；訪客看到的工單位置只到 H3 格子中心（位置隱私，照舊由後端換算），登入者看到工單本身；點選、詳情抽屜、圖層面板、即時更新都和現在一樣。

**Acceptance Scenarios**:
1. **Given** 訪客打開首頁，**When** 地圖載入，**Then** 底圖是淺色向量地圖、等高線預設開啟；不畫六角格，每張工單是放在所在 H3 格子中心的圖釘，和一般工單一樣群聚；同一格的工單在任何縮放層級都是同一個群聚圓，提示框列出標題（前八筆，其餘以數量表示）。
2. **Given** 登入者打開首頁，**When** 地圖載入，**Then** 工單、站點、建物以 map-lab 的圖示顯示，點選後開啟詳情抽屜。
3. **Given** 任一使用者，**When** 切換淺色、深色、衛星，**Then** 只換樣式或影像，向量圖磚不重新下載。

### User Story 2 — 3D 地形與建物 (Priority: P2)

使用者打開「3D」，地形與 3D 建物一起開啟，畫面仍維持俯視（pitch 0）；使用者自己傾斜地圖才看到起伏與建物高度。

### User Story 3 — 後台改用同一套元件 (Priority: P3)

後台地圖換成同一套元件；畫區域、編輯區域、篩選以共用元件加上，不在後台另做一份。

### Edge Cases

- 裝置不支援 WebGL 2：地圖畫不出來，狀態訊息顯示一行說明並連到列表頁。
- 拖出地圖範圍：該處留白（所有圖層）。
- 上游來源暫時失敗：有舊資料就繼續用舊資料；沒有就回空圖磚，不改用其他來源。
- 要求超過來源最大縮放層級的圖磚：後端拒絕；地圖不再要更深的，放大最深一層（衛星的最深層級由 `/attribution/satellite` 告知）。

## Requirements

### Functional Requirements — 後端圖磚

- **FR-001**: 沿用 `GET /api/v1/map/tile/{type}/{source}/{z}/{x}/{y}`，新增向量與地形類型：`vector/basemap`、`vector/buildings`、`vector/contours`、`vector/counties`、`terrain/dem`。
- **FR-002**: 收到請求先查圖磚 Redis；沒有就向上游取這一塊的資料、存進 Redis，再回應。全球範圍，不預先下載整份檔案。
- **FR-003**: 底圖、建物、高程來自三份遠端 PMTiles 檔（Protomaps 全球 daily build、Overture buildings、Mapterhorn 全球高程），每次只讀索引與該圖磚的位元組範圍（HTTP range request）。
- **FR-004**: 等高線在快取沒有時，由該處的高程圖磚（含相鄰圖磚的一圈邊界）即時描線，間距 100 m（z11–12）、50 m（z13）、20 m（z14），編碼成向量圖磚後快取。
- **FR-005**: 縣市界在快取沒有時，由後端以 DuckDB 向 Overture `division_boundary`（`subtype` region、陸上）以圖磚範圍查詢（只讀該範圍，不下載整份檔案、不存進資料庫），編碼成向量圖磚後快取，z7–12。
- **FR-006**: 每個來源記錄資料版本與檢查時間。超過 7 天後的下一個請求重新查最新版本；查得到就改用新版本，查不到就沿用舊版本、1 小時後再試。讀檔回 404 或 412（build 已刪、檔案已換內容）時立刻重查，用新版本重讀一次；上次查詢失敗未滿 1 小時則不查。
- **FR-007**: 圖磚以「紀錄＋內容」存放：紀錄記下來源、版本、z/x/y 對應哪份內容；內容以雜湊存一份。相同內容（版本間沒變的圖磚、海面等重複圖磚）只存一次；空圖磚只記紀錄。
- **FR-008**: 圖磚快取用**獨立的 Redis**，有自己的記憶體上限，滿了丟掉最少用的資料；登入、session、驗證碼所用的 Redis 不變。
- **FR-009**: 對每個上游同時最多 8 個請求，User-Agent 用現有的 `UPSTREAM_USER_AGENT` 設定；上游給了 `ETag`／`Last-Modified` 時，重新取得用條件式請求（`If-None-Match`、`If-Modified-Since`）。
- **FR-010**: 後端回傳 gzip 原樣的向量圖磚並帶 `Content-Encoding: gzip`。前端經網站的 `/api` proxy 取得：proxy 解開 gzip 再轉給瀏覽器，並沿用現有的快取：有內容的圖磚（200）在 Next 存 7 天、瀏覽器存 1 天；其他回應（含空圖磚 204）不快取。網址不含資料版本，所以新版本或縮小後的地圖範圍最多約 7 天才到使用者。
- **FR-011**: 不設備援來源：某個來源失敗時不改用其他來源。

### Functional Requirements — 衛星

- **FR-020**: 衛星來源由後端設定選擇，只有國土測繪中心（預設）與 NASA GIBS 兩種；前端只要 `/tile/satellite/{z}/{x}/{y}` 與 `/attribution/satellite`，不必知道是哪一個；`/attribution/satellite` 也告知來源的最深層級。
- **FR-021**: 衛星與其他新圖磚只提供地圖範圍內的（一個矩形，存在 `project_settings`；沒設用部署設定 `MAP_BOUNDS`，預設涵蓋臺灣、澎湖、金門、馬祖）；範圍外的請求回空。
- **FR-022**: 移除 EOX：授權只准非商業用途，而 EOX 把政府機關的使用算成商業用途（見 plan.md）。舊地圖還在用它，所以在清理階段才和舊的圖磚路徑一起移除。中研院、CARTO 已經移除。NASA GIBS 最深 z12。
- **FR-023**: 衛星的快取沿用現在的規則：國土測繪中心 7 天、NASA GIBS 1 天。

### Functional Requirements — 前端地圖

- **FR-030**: 前台、後台共用一套地圖元件（底圖、疊加層、設定），不含頁面邏輯；資料、路由、面板等頁面邏輯維持在原處。
- **FR-031**: 地圖切換淺色、深色、衛星；等高線預設開啟。
- **FR-032**: 「3D」一個開關同時開啟地形與 3D 建物，維持 pitch 0；只有 3D 開啟時可以傾斜。
- **FR-033**: 地圖顏色沿用 map-lab（設計師已同意）；地圖以外的介面（面板、按鈕、圖層切換、抽屜）用既有設計系統。
- **FR-034**: 疊加層設定沿用 map-lab 的設定檔格式，map-lab 調好的值可以直接搬過來。
- **FR-035**: 3D 建物只用 Overture；GlobalBuildingAtlas 不用（授權不符）。
- **FR-036**: 訪客的工單不畫六角格：每張畫成所在 H3 格子中心的圖釘，跟一般工單一起群聚；同一格的工單不會被拆開。格子解析度照後端依縮放層級決定的值，前端不另算。

### Functional Requirements — 出處標示

- **FR-040**: 地圖角落常駐一行出處，只列目前畫出來的來源，最後一項「資料來源」連到出處頁，例如：
  `© OpenStreetMap · Overture · Mapterhorn · Copernicus · 國土測繪中心 · 資料來源`。
- **FR-041**: 出處頁列出每個來源的完整標示：Copernicus 的修改資料聲明與免責句、內政部 20 m DTM 的政府資料開放授權顯名聲明、Overture 建物的各來源、衛星來源。
- **FR-042**: 出處不可只收在 ⓘ 按鈕裡（OpenStreetMap 規定首次顯示時不需互動就看得到）。
- **FR-043**: `MAP_TERMS.md` 同步更新：加入 Protomaps、Overture、Mapterhorn（含 Copernicus、內政部 DTM），移除不再使用的服務。

### Key Entities

- **圖磚紀錄**：來源、版本、z/x/y → 內容雜湊、取得時間；空圖磚只有紀錄。
- **圖磚內容**：以雜湊為鍵的位元組。
- **來源版本**：來源 → 目前版本、上次檢查時間、該版本的 PMTiles 索引。

## Success Criteria

- **SC-001**: 前台首頁以訪客與登入者各走一次主要流程（看地圖、點選、詳情、圖層切換），行為與換之前相同。
- **SC-002**: 同一圖磚第二次請求不連上游；版本沒變的圖磚只存一份。
- **SC-003**: 上游失敗時，已快取的區域照常顯示。
- **SC-004**: 地圖程式碼只有一份，前台與後台都使用它；完成後不再載入 Leaflet。
- **SC-005**: 使用的資料與套件授權都允許任何人部署本專案（含商業用途），出處符合各來源規定。

## 範圍外

- 不支援 WebGL 2 的裝置的替代地圖（之後再做）。
- 備援來源、每週批次下載、預先下載整個區域。
- EOX、中研院衛星影像，GlobalBuildingAtlas 建物。
