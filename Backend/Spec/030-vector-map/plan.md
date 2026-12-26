# Implementation Plan: 030-vector-map

**Spec**: `spec.md`
**原型**：map-lab（實驗分支 `exp/map-lab`）：樣式產生器、疊加層、圖磚讀取（`server/reader.py`）、等高線（`pipeline/contours.py`）、縣市界（`pipeline/counties.py`）都在那裡驗證過。
**沿用**：現有圖磚服務的設計 `Spec/Docs/map-tile-service-design.md`；各服務條款 `MAP_TERMS.md`（換服務時一起改）。

每個階段一支 PR。實作者寫程式、另開全新的 reviewer 審，直到沒有意見；前端只跑相關測試，PR 轉正式前跑一次全套件與本機 CI。

## 階段

| # | 階段 | 內容 | 完成條件 |
|---|---|---|---|
| 0 | 後端圖磚 | 新圖磚類型、來源版本與 7 天檢查、紀錄＋內容快取、獨立圖磚 Redis、等高線與縣市界即時產生、衛星設定（國土測繪中心／NASA GIBS）、圖磚只給地圖範圍內的（一個矩形，存在 `project_settings`；沒設用部署設定 `MAP_BOUNDS`，預設涵蓋臺灣、澎湖、金門、馬祖）、`MAP_TERMS.md` 與 SBOM 工具的外部服務清單加入新服務；舊的圖磚路徑照常可用，現在的地圖不受影響 | 每種類型 miss → 上游 → 快取 → hit 都有測試；上游失敗沿用舊資料有測試；測試不連網路 |
| 1 | 共用地圖元件 | 底圖、疊加層（只顯示，畫區域與編輯在階段 4）、設定（map-lab 格式）、淺色／深色／衛星切換、3D 開關、出處列（連到出處頁的路徑，出處頁在階段 2）；故事放在前端 UI 元件庫既有的 Storybook，有測試，不改任何頁面 | 元件可獨立渲染；出處只列畫出來的來源 |
| 2 | 前台首頁 | 地圖頁改用共用元件，頁面邏輯不動；共用元件補上頁面需要的功能（回報可視範圍、移動地圖、點空白處的位置、準星、點群聚、區域資訊、縮放鈕與比例尺）；出處頁；縮放層級在地圖邊界換算，外面照舊用 Leaflet 的數字 | 新的 Docker 後端＋種子資料，訪客與登入者各走一次主要流程，換前換後行為相同 |
| 3 | 選點元件 | 前台表單裡的選位置、選地圖範圍改用共用元件 | 前台不再載入 Leaflet |
| 4 | 後台 | 後台地圖改用共用元件；畫區域、編輯區域、篩選做成共用元件；縮放層級在地圖邊界換算，外面照舊 | 後台流程照舊；同一功能只有一份程式 |
| 4b | 縮放層級與地圖範圍 | 地圖範圍可在後台設定；縮放層級全面改用新地圖的數字（網址、存的視角、專案設定、後端格子大小），拿掉換算；migration 把專案設定存的縮放層級減 1、允許範圍改成 6–17；已分享的舊網址會近一層，不轉換 | 升級前後專案設定的起始視角比例尺相同（migration 有測試） |
| 5 | 清理 | 移除 Leaflet、OpenStreetMap 點陣圖磚（瀏覽器直取與後端轉抓）、EOX、舊的圖磚路徑；SBOM 工具的外部服務清單與 `MAP_TERMS.md` 移除這些服務 | 沒有程式再引用它們 |
| 6 | 設計分支 | 設計師把地圖樣式記進設計分支 | — |
| 之後 | 舊裝置 | 不支援 WebGL 2 的替代地圖 | — |
| 之後 | 第二個底圖來源 | 向量底圖加一個 Protomaps 以外的來源，讓 `MAP_TERMS.md`「至少留兩個不同來源的底圖」的建議做得到 | — |
| 之後 | 限制平移範圍 | 地圖拖不出地圖範圍；前端從後端取得這個範圍 | — |

完成後才告知團隊。

## 後端設計（階段 0）

### 現況

| 項目 | 現況 | 位置 |
|---|---|---|
| 端點 | `GET /api/v1/map/tile/{type}/{source}/{z}/{x}/{y}`，`satellite`（nasa_gibs、eox、nlsc）與 `road`（osm）；CARTO、中研院已移除 | `app/api/v1/endpoints/map.py` |
| 預設底圖 | 瀏覽器直接向 `tile.openstreetmap.org` 取；後端轉抓 OSM 是另一個選項 | 前端圖層設定 |
| 快取 | 整張圖片存 Redis：OSM 照上游的 `Cache-Control: max-age`／`Expires`，其他固定 7 天（NASA GIBS 1 天），到期刪除；重抓沒有用條件式請求 | `app/services/tile_proxy.py` |
| 向上游表明身分 | `UPSTREAM_USER_AGENT`；OSM 轉抓時 Referer 縮成網站來源 | `app/core/config.py`、`tile_proxy.py` |
| 上游失敗 | 回空白圖磚；到期的舊圖已被刪，無法沿用 | `tile_proxy.py` |
| 版本 | NASA GIBS 查倒數第二新的日期（最新一天常常還沒有臺灣的資料），結果存 1 小時 | `resolve_tile_date` |
| Redis | 與 session、refresh token、驗證碼共用；staging 256 MB、`noeviction`（滿了拒絕寫入，保護登入資料） | `docker-compose*.yml` |

### 流程

```
GET /api/v1/map/tile/{type}/{source}/{z}/{x}/{y}
  1. 來源版本：記錄超過 7 天 → 查最新版本（查不到沿用舊版，1 小時後再試）
     讀檔回 404／412（build 已刪、檔案已換）→ 立刻重查，用新版本重讀一次
  2. 紀錄 tile:{source}:{version}:{z}/{x}/{y} 存在？
       是 → 回傳 blob:{sha}（空圖磚直接回空；內容已被丟掉就當沒有，往下取得）
  3. 否 → 取得內容
       PMTiles 來源：索引（每版本讀一次，存 Redis）→ 讀這塊的位元組範圍（檔名沒有版本的檔案帶 `If-Match`，確認索引和內容是同一版）
       等高線：取高程圖磚（同樣走快取）＋相鄰一圈 → 描線 → 編碼
       縣市界：後端的 DuckDB 依圖磚範圍查 Overture division_boundary → 編碼
       衛星（另一條路徑 `/tile/satellite/{z}/{x}/{y}?source=…`）：照現在逐塊代理（只限地圖範圍）
  4. 存 blob:{sha}（已存在就不重存）＋ 寫紀錄 → 回傳
  上游失敗：有舊紀錄就回舊內容；沒有就回空圖磚
```

### 來源

| 類型 | 來源 | 取得方式 | 範圍 |
|---|---|---|---|
| `vector/basemap` | Protomaps daily build（全球 139.7 GB） | PMTiles range read；版本 = build 日期，最新一版查 `https://build-metadata.protomaps.dev/builds.json` | 全球，z0–15 |
| `vector/buildings` | Overture buildings PMTiles（181.4 GB） | 同上；版本 = Overture release，最新一版查 STAC 目錄 `https://stac.overturemaps.org/` 的 `latest` | 全球 |
| `terrain/dem` | Mapterhorn 全球高程 PMTiles（355.6 GB） | 同上；檔名沒有版本，版本 = 檔案 ETag | 全球，z0–12（更深的層級在分區檔，不用） |
| `vector/contours` | 由 `terrain/dem` 描線 | map-lab `pipeline/contours.py` 的邏輯：z12 高程＋邊界，100／50／20 m | 全球，z11–14 |
| `vector/counties` | Overture `division_boundary`（region、land） | DuckDB 在後端程序裡依範圍讀遠端 GeoParquet（map-lab 建全臺約 3 秒、下載 16.5 MiB） | 全球，z7–12 |
| `satellite` | 國土測繪中心 `PHOTO2`（沒有印上路名與道路的正射影像，預設；舊的地圖仍用 `PHOTO_MIX`）或 NASA GIBS（HLS，z12） | 逐塊代理；保存期限照現在（國土測繪中心 7 天、NASA GIBS 1 天），到期後紀錄留著，上游給過驗證標頭的用條件式請求重新取得，上游失敗回舊圖 | 地圖範圍（預設涵蓋臺灣、澎湖、金門、馬祖） |

縣市界不用 Protomaps 的 `boundaries`：它的縣市線缺內陸交界（map-lab 已比對）。Overture 在臺灣的縣市線全部只來自 OpenStreetMap；臺灣以外的線可能另有來源（geoBoundaries、Esri、LINZ），出處要依每條線的 `sources` 列出。

地圖標籤用網站本身的字型（設計系統的字型設定），由瀏覽器畫字，不另放 glyph 檔，也不經後端。

樣式與疊加層設定從 map-lab 複製產生好的檔案（各樣式的 JSON、疊加層設定）；樣式產生器留在 map-lab，改設計在那裡改，再複製過來。複製時只留這個階段畫得到的部分：還沒做的種類與設定（例如草稿點、H3 格、編輯區域）拿掉，沒有程式讀的元件清單不複製；之後每次複製照同樣方式刪減。

### 快取

| 鍵 | 內容 |
|---|---|
| `tile:{source}:{version}:{z}/{x}/{y}` | 內容雜湊、取得時間；空圖磚標記 |
| `blob:{sha}` | 圖磚位元組，同內容只存一份 |
| `index:{source}:{version}` | PMTiles 索引 |
| `version:{source}` | 目前版本、上次檢查時間 |

- 圖磚 Redis 是獨立服務：上限照部署設定（staging 512 MB），`allkeys-lru`，不開 appendonly。map-lab 用了好幾輪的整個磁碟快取約 170 MB。
- 換版本後平常只讀新版本；舊版本的紀錄只在新版本取不到時當備用，沒人讀就先被丟掉。被丟掉的內容在下次請求時重新取得。
- 圖磚 Redis 沒回應時，30 秒內不再找它，直接向上游取。
- 超過來源最大縮放層級的請求直接拒絕。

### 套件（`uv add`）

`contourpy`（BSD）、`mapbox-vector-tile`（MIT）、`pillow`（MIT-CMU，解等高線用的 WebP 高程圖磚）、`duckdb`（MIT）；PMTiles 讀取沿用 map-lab 的 `server/reader.py`（或 `pmtiles` 套件，BSD）。

DuckDB 讀遠端檔案要用 httpfs 擴充：在建後端映像時先裝好，執行時不下載程式。每次查詢限 256 MB 記憶體、2 個執行緒，HTTP 讀取失敗不重試，在背景執行緒跑，不擋其他請求。

### 上游的規定

| 來源 | 檔案保留多久 | 對伺服器讀取的說法 |
|---|---|---|
| Protomaps | 日期版的 build 留一週，另留每個 patch 版本的最新一版 | 文件不建議直接連結 build 檔，建議複製到自己的儲存空間。本設計照樣逐塊讀，靠快取壓到每塊每版本一次，並靠 7 天的版本檢查換到新 build；`MAP_TERMS.md` 寫明這個取捨 |
| Overture | 公開的 release 最多留 60 天（兩個月度 release） | 沒有限制；文件說這些圖磚不是為正式底圖設計的 |
| Mapterhorn | 沒有寫 | 明文允許自行存放與快取；建議大量下載用 `pmtiles extract` |

三者都沒有寫速率限制或 User-Agent 規定；每個上游最多 8 個請求是本專案自己的限制。

### 待查

- 等高線、縣市界每塊的產生時間。

## 授權

本專案程式碼是 GPL-3.0-only。

### 套件

deck.gl、luma.gl、loaders.gl、tangram.gl、editable-layers、React 是 MIT；其餘是 ISC、BSD、Apache-2.0（h3-js，與 GPL-3.0 相容）、0BSD、Unlicense、Zlib；jsts 選 EDL（BSD 類）。標籤字型 Noto 是 SIL OFL。都相容。

### 資料

| 來源 | 授權 | 用法 |
|---|---|---|
| OpenStreetMap（經 Protomaps、Overture） | ODbL | 以圖磚呈現屬 Produced Work，標示即可 |
| Overture 建物 | ODbL；Esri、Google 為 CC BY 4.0 | 出處頁列出各來源 |
| Mapterhorn（臺灣：內政部 20 m DTM；低縮放與境外：Copernicus GLO-30） | 政府資料開放授權條款 1.0；Copernicus 授權 | 出處頁放 Copernicus 第 6(b) 條聲明與第 6(c) 條免責句、DTM 顯名聲明；不得暗示 EU／ESA／Airbus 背書 |
| 國土測繪中心影像 | 服務使用條款（公開展示須附來源；不得大量下載；第 4 條：除付費且需登入的網站外免費，可商業使用） | 「國土測繪中心」常駐出處；逐塊代理、不預取 |
| NASA GIBS（HLS） | 美國政府資料，沒有使用限制；含 Copernicus Sentinel 資料 | 「NASA GIBS」＋「Contains modified Copernicus Sentinel data」 |
| ~~EOX cloudless 2024~~ | CC BY-NC-SA 4.0，只准非商業；EOX 把政府機關的使用列為商業用途，本平台由政府機關委託部署 | 移除 |
| ~~中研院~~ | 未確認 | 已移除 |
| ~~GlobalBuildingAtlas~~ | CC BY-NC 4.0（非商業） | 不用 |

非商業授權的資料不能放進任何人都能部署（含商業用途）的開源專案。

## 地圖操作

- 淺色、深色、衛星；等高線預設開啟。
- 「3D」同時開地形與 3D 建物，維持 pitch 0；只有 3D 開啟時能傾斜（手機雙指上下拖、電腦右鍵或 Ctrl 拖）。
- 拖出地圖範圍時留白（所有圖層）。
- 不支援 WebGL 2：狀態訊息一行說明，連到列表頁。

## 決策

| 決定 | 原因 |
|---|---|
| 逐塊向上游取資料、存 Redis，不做每週批次、不預先下載區域 | 只存看過的圖磚；全球三份檔案合計約 677 GB，整份下載不實際 |
| 來源資料 7 天檢查一次新版本，失敗沿用舊資料 | 資料保持新，上游掛了地圖照常 |
| 不設備援來源 | 簡單；換來源會讓地圖樣子不一致 |
| 圖磚 Redis 獨立 | 共用的 Redis 是 `noeviction`，圖磚塞滿會讓登入寫入失敗 |
| 紀錄＋內容雜湊 | 版本間沒變的圖磚、重複的海面圖磚只存一份 |
| 等高線、縣市界即時產生並快取 | 和其他來源同一條流程，不必另存大檔（等高線預建檔 93 MB） |
| 縣市界用 Overture | Protomaps 的縣市線缺內陸交界 |
| 縣市界由後端的 DuckDB 查詢 | 只讀圖磚範圍；資料庫不用改，不另開容器 |
| 衛星只留國土測繪中心與 NASA GIBS | EOX 只准非商業用途 |
| 圖磚只給地圖範圍內的，範圍存在 `project_settings`、預設用部署設定 | 別人的 script 掃全世界會把使用者常看的圖磚擠出快取，也一直向上游要新圖磚；管理者可以改範圍，沒設時每個部署仍有範圍 |
| 出處常駐一行＋出處頁 | 只用 ⓘ 不符 OpenStreetMap 規定；Copernicus 全文太長放不進角落 |
| 地圖顏色沿用 map-lab，其他介面用設計系統 | 設計師已同意 map-lab 的樣子 |
| 接受不支援 WebGL 2 的裝置暫時沒有地圖 | 約 98% 的裝置支援；替代方案之後再做 |

## 風險與限制

- **無障礙**：Leaflet 的標記是 HTML 元素，鍵盤與讀屏器能用；deck.gl 全畫在 canvas 上，不能。列表頁是替代入口。
- **測試**：前端現有的地圖畫布測試檢查 Leaflet 的 HTML，測試環境跑不了 WebGL；改為檢查「哪些圖層拿到什麼資料」，加上截圖比對。
- **下載量**：deck.gl＋tangram.gl 比 Leaflet 大很多；維持延遲載入，階段 2 在手機上量首次載入並訂預算。
- **第一次看某區較慢**：PMTiles 要 2–3 次往返才拿到一塊，之後就在快取。
- **傾斜不好發現**：之後可加「重設視角」按鈕。
