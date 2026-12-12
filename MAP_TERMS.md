# 地圖與地址服務的使用條款

這個平台不存地圖影像，也不存門牌資料。底圖和地址查詢都是即時向外部服務取得，每個服務有自己的條款。這份文件整理每個服務的條款重點、平台現在怎麼用，以及還沒確認的地方。

條款會改，一律以各服務的原文為準。這份文件是整理，不是法律意見。部署自己的版本前，請自己讀一次原文。

程式裡對應的位置，新增或更換服務時要一起改：

| 位置 | 內容 |
|---|---|
| `Frontend/libs/modules/src/map/constants.ts` 的 `BASE_LAYER_CONFIG` | 圖層名稱、網址、地圖上的出處文字、圖層說明裡的授權提醒（`licenseNote`） |
| `Backend/app/services/tile_proxy.py` 的 `SOURCE_REGISTRY`、`ATTRIBUTION_REGISTRY` | 後端轉抓的網址、快取時間、出處與授權資料；新的衛星路徑也讀這裡 |
| `Backend/app/services/vector_tiles.py`、`contour_tiles.py`、`county_tiles.py` | Protomaps、Overture、Mapterhorn 的網址與版本檢查、圖磚快取、等高線與縣市界的產生、新的衛星路徑 |
| 環境設定 `SATELLITE_SOURCE`（`Backend/app/core/config.py`） | 新的衛星路徑用國土測繪中心（`nlsc`，預設）還是 NASA GIBS（`nasa_gibs`） |
| 環境設定 `TILE_REDIS_URL`（`Backend/app/core/config.py`）與 compose 的 `tile-redis` | 存新類型圖磚的獨立 Redis |
| 環境設定 `UPSTREAM_USER_AGENT`（`Backend/app/core/config.py`） | 向上游表明身分的字串 |
| `Backend/app/services/address.py` | TGOS 門牌查詢 |

## 一覽

| 服務 | 平台拿來做什麼 | 怎麼取得 | 條款 | 狀態 |
|---|---|---|---|---|
| OpenStreetMap 標準圖磚 | 預設底圖、選點的小地圖 | 瀏覽器直接向 `tile.openstreetmap.org` 取；另有一個經後端轉抓的選項 | 資料：ODbL 1.0；圖磚服務：OSMF Tile Usage Policy | 使用中 |
| NASA GIBS（HLS Sentinel-2） | 衛星影像 | 後端轉抓，快取 1 天 | 美國政府資料，沒有使用限制；影像用 Sentinel-2 做，要標 Copernicus 的出處 | 使用中 |
| EOX Sentinel-2 cloudless 2024 | 衛星影像 | 後端轉抓，快取 7 天 | CC BY-NC-SA 4.0，只准非商業用途 | 使用中；算不算商業用途待確認，已去信 EOX 詢問 |
| 內政部國土測繪中心 正射影像：`PHOTO2`（新的衛星路徑）、混合 `PHOTO_MIX`（舊的 `satellite/nlsc` 路徑） | 衛星影像 | 後端轉抓，快取 7 天 | 國土測繪圖資服務雲服務使用條款 | 使用中；依條款逐項自行檢核，符合免費取用與公開顯示 |
| Protomaps 底圖（OpenStreetMap 資料） | 向量底圖 | 後端以 HTTP range request 逐塊讀，快取在圖磚 Redis，每 7 天檢查新版本 | 資料：ODbL 1.0（Produced Work）；Protomaps 的下載說明 | 使用中 |
| Overture Maps 建物（PMTiles） | 3D 建物 | 同上 | ODbL；其中 Esri、Google 的資料是 CC BY 4.0 | 使用中 |
| Overture Maps `division_boundary` | 縣市界 | 後端的 DuckDB 依圖磚範圍讀遠端 GeoParquet，快取在圖磚 Redis | ODbL（臺灣的縣市線只來自 OpenStreetMap）；其他地區依各來源 | 使用中；臺灣以外的來源授權待確認 |
| Mapterhorn 地形（內政部地政司 20 m DTM、Copernicus GLO-30） | 地形、等高線 | 同 Protomaps | 政府資料開放授權條款 1.0；Copernicus 授權 | 使用中 |
| CARTO 淺色底圖 | 街道圖 | 不提供 | CARTO Basemaps 服務條款；資料是 ODbL | 已移除 |
| 中央研究院 衛星影像 | 衛星影像 | 不提供 | 未確認 | 已移除 |
| TGOS 門牌查詢 | 查地址的正式寫法、放下大頭針時反查地址 | 後端呼叫，要申請金鑰 | TGOS 服務申請條款（申請 API 時同意） | 使用中；已申請並取得 API 使用權限 |

## OpenStreetMap

- **出處**：地圖上要看得到「© OpenStreetMap contributors」，不可以藏在按鈕、開關後面或畫面外。建議連到 <https://www.openstreetmap.org/copyright>。
- **資料授權**：Open Database License（ODbL）1.0。
- **圖磚服務**：<https://operations.osmfoundation.org/policies/tiles/>。重點：
  - 盡力提供，沒有服務保證，可能不經通知就被封鎖。
  - 不可以大量下載，也不可以預先抓使用者畫面以外的範圍。不可以做離線使用，包括「下載離線地圖」這類功能。
  - 瀏覽器直接取用：用預設設定的瀏覽器就符合技術要求。網頁要送出 Referer，不可以設定會擋掉 Referer 的 Referrer-Policy。
  - 自己的伺服器轉抓：官方一般不建議。要用認得出服務、聯絡得到人的 User-Agent；要照上游回的快取標頭快取，讀不到時每張至少快取 7 天；過期的圖磚重抓時要用條件式請求（`If-None-Match`、`If-Modified-Since`）；不可以預設送 no-cache；不可以移除或清空瀏覽器送來的 Referer。
- **平台現況**：預設底圖由瀏覽器直接取。後端轉抓的那個選項送出 `UPSTREAM_USER_AGENT` 設定的 User-Agent，把瀏覽器送來的 Referer 縮成網站來源（例如 `https://example.org/`，跟瀏覽器直接跨站取圖時預設送的一樣）再送上游，並照上游的 `Cache-Control: max-age` 或 `Expires` 快取，兩個都沒有時快取 7 天。過期的圖磚整張重抓，沒有用條件式請求（`If-None-Match`、`If-Modified-Since`）。地圖上的出處文字連到 <https://www.openstreetmap.org/copyright>。
- **風險**：災害發生時流量會突然暴增，可能被限流或封鎖。一定要有其他來源的底圖可以切換。

## NASA GIBS

- **授權**：美國政府資料，沒有使用限制。但這個圖層是 HLS S30，用歐盟 Copernicus 計畫的 Sentinel-2 影像做的，Copernicus Sentinel 資料的條款要求標出處「Contains modified Copernicus Sentinel data」，所以出處一定要標。`ATTRIBUTION_REGISTRY` 的出處文字已經有這一句。
- **平台現況**：取 GIBS 列出的倒數第二個日期的那次衛星過境影像，因為最新那天台灣上空常常還沒有影像。快取 1 天。最多到第 12 級，再放大，舊的路徑回傳空白圖磚，新的衛星路徑回 400。影像可能有雲或空白。環境設定 `SATELLITE_SOURCE` 設成 `nasa_gibs` 時，新的衛星路徑用它。
- 來源跟國土測繪中心不同，適合當備援的衛星底圖。

## EOX Sentinel-2 cloudless 2024

- **授權**：CC BY-NC-SA 4.0。只准非商業用途；用它做出來的圖要用同一個授權；要照 <https://cloudless.eox.at/license-non-commercial> 標示「EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)」。商業用途 EOX 另外有付費授權。
- **授權說明**（<https://cloudless.eox.at/documentation/license>）：
  - 把「（地方）政府機關」（(local) government organizations and agencies）的使用列在商業用途。商業用途要向 EOX 取得商業授權。
  - 不可以用自己的授權散布，也不可以沒有 EOX 書面同意就讓別人另外再利用；不可以把影像單獨當成產品賣。
  - 沒有提到轉抓或快取。
- **平台現況**：前端在這個圖層的說明寫「僅限非商業用途」。
- **待確認**（已去信 EOX 詢問）：
  - 平台給所有人免費使用，但由政府機關委託開發與部署。授權說明把政府機關的使用列為商業用途，所以很可能要另外取得商業授權。
  - 後端轉抓、快取 7 天，條款沒有寫可不可以。
- 部署自己的版本時，如果你的用途算商業用途，請關掉這個圖層，或向 EOX 購買授權。

## 內政部國土測繪中心 `PHOTO2`、`PHOTO_MIX`

- **條款**：國土測繪圖資服務雲「服務使用條款」<https://maps.nlsc.gov.tw/pro/use_clause.jsp>。重點：
  - WMTS 圖磚服務在條款範圍內。合法用途可以公開顯示，要附上來源；不可以大量下載。
  - 地圖影像上的識別、版權或著作權聲明，不可以改變、移除或遮蔽。
  - 免費。唯一的例外是「付費而且要登入才看得到地圖」的網站。
  - 不保證服務可用；可以隨時修改、暫停或終止服務；可以隨時限制使用次數、資料量或頻寬，不必事先通知。
  - 條款沒有寫禁止商業用途，也沒有指定 User-Agent 或 Referer。
- **商業用途**：可以，依第 4 條：「除了只開放給付費且需登入才能看到本服務提供地圖的網站外，都可免費使用本服務。」條款沒有其他關於商業用途的規定，所以後端的出處資料標 `commercial_use=True`；只開放給付費而且要登入才看得到地圖的網站不在免費範圍。
- **平台現況**：後端轉抓、快取 7 天，地圖上標「© 內政部國土測繪中心」，連到服務使用條款。新的衛星路徑（不指定來源）預設用它的 `PHOTO2`（沒有印路名與道路，因為新地圖自己畫），舊的 `satellite/nlsc` 路徑仍用 `PHOTO_MIX`。新的路徑只服務地圖範圍內的圖磚（預設是臺灣、澎湖、金門、馬祖，可由專案設定或 `MAP_BOUNDS` 改），快取存在圖磚 Redis：過期後用條件式請求重取，上游失敗時沿用過期的那張。覆蓋範圍外它會回傳純深藍的圖片，平台視為空圖磚。
- **檢核結果**：依服務使用條款逐項自行檢核，符合免費取用與公開顯示。原本的疑點這樣判斷：
  - **轉抓與快取 7 天**：條款沒有禁止轉抓或短期快取。平台只在有人看地圖時抓畫面上的圖磚，不預先抓、不大量下載。
  - **第 8 條「不可移轉」**：原文「本服務是不可移轉的，並且只能用在宣傳或是表示您使用的是本系統的服務，但您必須基於善意，不得有污衊、濫用之行為。」這一條講的是使用本服務的權利不能轉給別人。平台沒有把服務轉賣或轉授權，只顯示在自己的網站上，地圖上標「© 內政部國土測繪中心」並連到服務使用條款，看的人知道影像來自國土測繪中心。
  - **`PHOTO_MIX`、`PHOTO2`**：兩個都列在 WMTS 公開的服務能力文件（GetCapabilities）裡，不用申請、不用金鑰就能取用，在條款涵蓋的 WMTS 圖磚服務範圍內。官方的 WMTS 圖層列表頁只列了 `PHOTO2`。
  - **出處格式**：條款只要求附上來源，地圖上已標「© 內政部國土測繪中心」並連到服務使用條款。
- 條款寫明可以隨時限流，災害期間流量暴增時也可能被限流，所以不要把它當成唯一的衛星底圖。

## Protomaps 底圖

- **資料授權**：Protomaps 底圖由 OpenStreetMap 資料做成，以 ODbL 的 Produced Work 發布，要標「© OpenStreetMap contributors」。
- **下載說明**：<https://docs.protomaps.com/basemaps/downloads>。重點：
  - 檔案網址可能改變，不建議直接連結（hotlink）這些下載檔，建議把檔案複製到自己的儲存空間。
  - 日期版的 build 保留一週，另外保留每個 patch 版本的最新一版。
  - 沒有寫速率限制或 User-Agent 規定。
- **平台現況**：平台沒有照文件建議把檔案複製到自己的儲存空間，而是直接讀 Protomaps 的 build 檔，這是自己取捨的做法。為了不給對方添負擔：後端只用 HTTP range request 讀索引和被看到的那一塊，每塊每個版本只讀一次，存進圖磚 Redis；每個上游同時最多 8 個請求，並送出 `UPSTREAM_USER_AGENT`；每 7 天查一次最新的 build 日期（`build-metadata.protomaps.dev/builds.json`），查不到就沿用舊版。
- **風險**：日期版的 build 只保留約一週。舊檔被刪掉時，後端會馬上查新版本（一小時最多一次）並改讀新版；查不到新版時，沒存過的圖磚讀不到，會回前一版的同一塊，沒有就回空圖磚。流量大的部署應該照文件把檔案複製到自己的儲存空間。

## Overture Maps

- **資料授權**：ODbL。地圖上標「© OpenStreetMap contributors, Overture Maps Foundation」（<https://docs.overturemaps.org/attribution/>）。手機寬度的地圖只標其中的「© OpenStreetMap contributors」，完整的在「資料來源」頁，因為 Overture 的出處條款沒有指定這個出處要放在地圖的哪裡，而 OpenStreetMap 的部分仍留在地圖上。建物資料另有 Esri、Google 等來源，授權是 CC BY 4.0，要在出處頁列出。
- **縣市界**：用 `division_boundary`（`subtype` 為 `region`、`class` 為 `land`）。臺灣的縣市線全部只來自 OpenStreetMap；臺灣以外的線可能另有來源（geoBoundaries、Esri、LINZ），出處要依每條線的 `sources` 欄位列出。這些來源的授權未確認。
- **取得規定**：公開的 release 最多保留 60 天（兩個月度 release）。沒有寫讀取限制、速率限制或 User-Agent 規定。官方文件說這些圖磚不是為正式底圖設計的。
- **平台現況**：建物圖磚和 Protomaps 一樣逐塊讀 PMTiles，版本是 Overture 的 release（查 `https://stac.overturemaps.org/` 的 `latest`）。縣市界由後端程序裡的 DuckDB 依圖磚範圍讀遠端 GeoParquet，只讀那個範圍，不存進資料庫，產生的圖磚存進圖磚 Redis。
- **風險**：release 只留 60 天，平台靠每 7 天的版本檢查換到新 release。

## Mapterhorn

- **資料來源**：<https://mapterhorn.com/attribution>。地形圖磚彙整多個開放資料，平台用到的有：
  - 臺灣：內政部地政司 20 m DTM（2024），政府資料開放授權條款 1.0，要顯名。
  - 低縮放與臺灣以外：Copernicus GLO-30（© DLR, Airbus；由歐盟與 ESA 依 COPERNICUS 提供）。Copernicus 的授權要求放修改資料的聲明與免責句（第 6(b)、6(c) 條），不可以暗示歐盟、ESA 或 Airbus 背書。
- **取得規定**：文件明文允許自行存放與快取。大量下載建議用 `pmtiles extract`。檔案保留期、速率限制沒有寫。
- **平台現況**：後端用 HTTP range request 逐塊讀全球高程 PMTiles（只用到第 12 級），檔名沒有版本，版本是檔案的 ETag，每 7 天檢查。這些高程圖磚拿來做地形，也在沒有快取時描成等高線（第 11 到 14 級），結果存進圖磚 Redis。出處頁要放上面的 Copernicus 聲明與 DTM 顯名。

## CARTO

- **平台現況**：已移除。後端不接受 `carto`，前端也沒有這個圖層。
- **條款**：CARTO Basemaps 服務條款 <https://carto.com/legal/basemap-terms/>。重點：
  - 要用 CARTO 發的 API 金鑰。非商業用途和商業用途的免費用量不同，超過要購買方案，額度見官方價格頁。
  - 地圖上要同時顯示「© OpenStreetMap contributors」和「© CARTO」，兩個都要有連結。
  - 不可以在伺服器端轉抓或快取，也不可以當成轉送圖磚的服務。使用者瀏覽器裡的快取不可以超過 30 天。
  - 免費服務可以隨時暫停、限流或終止，不必事先通知。
- **要重新啟用的話**：條款不允許經後端轉抓或快取，要改成瀏覽器直接向 CARTO 取用並帶上金鑰。

## 中央研究院

- **平台現況**：已移除。後端不接受 `sinica`，前端也沒有這個圖層。
- **條款**：未確認。要重新加回來，先向中研院確認授權。

## TGOS 門牌查詢

- **平台怎麼用**：打地址時查正式寫法（`lookup_address`），放下大頭針時反查地址（`reverse_geocode`）。兩個查詢各用一組 TGOS 的 APP ID 與金鑰，放在環境變數（`TGOS_ADDR_APP_ID`、`TGOS_ADDR_API_KEY`、`TGOS_GEO_APP_ID`、`TGOS_GEO_API_KEY`）。同時最多送 4 個請求，因為超過之後 TGOS 會明顯變慢。存檔時不再查 TGOS。
- **條款**：TGOS 服務申請條款，申請 API 時同意。本專案已申請並取得 API 使用權限，依申請條款取用。部署自己的版本要自己申請金鑰。

## 部署自己的版本時

1. 把環境設定 `UPSTREAM_USER_AGENT` 設成認得出你的服務、聯絡得到你的字串。預設值是本專案的名稱和 repo 網址，不設的話，等於用本專案的名義向各圖源要圖。
2. 申請自己的 TGOS 金鑰。
3. 判斷你的用途算不算商業用途，再決定要不要開 EOX。EOX 把政府機關的使用列為商業用途。
4. 至少留兩個不同來源的底圖，一個被限流時還有另一個可以切換。
5. 不要加「下載離線地圖」或預先抓大範圍圖磚的功能。OpenStreetMap 和國土測繪中心都禁止大量下載。
