# 島嶼守望：Playwright E2E 無障礙測試 ＆ 教學影片合成器

本目錄（`/e2e`）與根目錄的 `/video` 結合 **Playwright + `@axe-core/playwright` + ffmpeg**，用同一套劇本同時達成三件事：
1. **全端 E2E 自動化測試**：以真實瀏覽器驗證前台（`:3000`）與管理後台（`:3001`）的 12 條核心操作路徑。
2. **WCAG 2.1 AA 無障礙（a11y）驗證**：強制使用語意化選擇器（`getByRole`、`getByLabel`），並在每個畫面轉場執行 `axe-core` 自動掃描。
   掃描**不含色彩對比**（WCAG 1.4.3）：`color-contrast` 規則被關掉，因為 MUI 的停用按鈕與淺色標籤刻意使用設計系統的低彩度色票。對比由設計系統自己把關（`design-tokens.spec.ts` 會驗），不在這裡檢查。
3. **自動生成平台教學影片（MP4 + WebVTT 字幕）**：透過 [`e2e/fixtures/tutorial-recorder.ts`](fixtures/tutorial-recorder.ts) 在測試過程中記錄每個步驟的元素座標 `(x, y, width, height)`、時間戳記與 `aria-label`，再由 `/video` 把這些數值算成 ffmpeg 的濾鏡圖，在錄影上疊出**聚光燈高亮框與高對比字幕**，並同步輸出 `.vtt` 無障礙字幕檔。

---

## 快速開始

```bash
# 1. 在專案根目錄安裝 Playwright（首次執行）；算圖另外需要 ffmpeg
pnpm install
npx playwright install chromium

# 2. 確保全端開發環境已啟動（含後端 Docker、前台 :3000、後台 :3001）
pnpm dev

# 3. 執行快速 E2E + WCAG A11y 測試
pnpm e2e

# 4. 執行教學錄製模式（每個步驟自動停留 1.4 秒供觀眾閱讀，並輸出 timeline.json + recording.webm + captions.vtt）
pnpm e2e:record

# 5. 算成 MP4 與 .vtt 字幕檔（輸出至 video/out/）。算圖前會先檢查時間軸，沒過就不算
pnpm video:render
#    只做某一集：在指令後面加分集 id
#    只看某一刻而不等整支算完：pnpm video:render <id> --preview <毫秒>

# 6. 看算出來的畫面對不對（每集一張對照表，輸出至 video/out/frames/）
pnpm video:check-frames
```

---

## 12 支核心劇本對照表

### 一、民眾與志工前台（`e2e/site/`）
- **S01** [`s01-map-explore-and-share.spec.ts`](site/s01-map-explore-and-share.spec.ts)：災情地圖瀏覽、關鍵字搜尋與「這一頁怎麼用」無障礙導覽
- **S02** [`s02-list-and-building-floors.spec.ts`](site/s02-list-and-building-floors.spec.ts)：列表模式瀏覽與點位詳情檢視
- **S03** [`s03-briefing-and-checklist.spec.ts`](site/s03-briefing-and-checklist.spec.ts)：志工行前資訊檢視與個人裝備勾選清單
- **S04** [`s04-submit-help-request.spec.ts`](site/s04-submit-help-request.spec.ts)：民眾發出「請求協助（報案開單）」與無障礙表單驗證
- **S05** [`s05-volunteer-claim-and-release.spec.ts`](site/s05-volunteer-claim-and-release.spec.ts)：志工瀏覽並承接任務與管理「我的任務」
- **S06** [`s06-station-suggestion-and-role-request.spec.ts`](site/s06-station-suggestion-and-role-request.spec.ts)：回報資源站點修改建議＆申請成為後台管理人員

### 二、機關與團隊管理後台（`e2e/admin/`）
- **A01** [`a01-dashboard-analytics.spec.ts`](admin/a01-dashboard-analytics.spec.ts)：總覽儀表板與災情數據趨勢分析
- **A02** [`a02-mutual-aid-map-and-zones.spec.ts`](admin/a02-mutual-aid-map-and-zones.spec.ts)：互助地圖管理與責任區圖層
- **A03** [`a03-ticket-board-and-spaces.spec.ts`](admin/a03-ticket-board-and-spaces.spec.ts)：任務管理看板與建築空間分區
- **A04** [`a04-dedup-review-and-merge.spec.ts`](admin/a04-dedup-review-and-merge.spec.ts)：疑似重複案件審核與合併
- **A05** [`a05-station-management-and-reviews.spec.ts`](admin/a05-station-management-and-reviews.spec.ts)：資源站點管理與修改建議審查
- **A06** [`a06-teams-announcements-briefings.spec.ts`](admin/a06-teams-announcements-briefings.spec.ts)：團隊成員審核、緊急公告與志工行前資訊發布

---

## 指令分成兩組

`e2e:*` 跑測試，只要 Playwright；`video:*` 做教學影片，兩個都要 ffmpeg。
日常的 E2E 與無障礙檢查不需要 ffmpeg，也不需要錄影 —— 錄製與算圖是核心團隊產出教學素材時才做的事。

| 指令 | 做什麼 | 需要 ffmpeg |
|---|---|---|
| `pnpm e2e` | E2E ＋ WCAG 檢查 | 否 |
| `pnpm e2e:record` | 同上，但放慢並錄影，產出 `e2e/recordings/<id>/` | 否（Playwright 自帶） |
| `pnpm video:render` | 檢查時間軸後算成 MP4 ＋ `.vtt` | **是** |
| `pnpm video:check-frames` | 從算好的 MP4 抽格拼成對照表 | **是** |

## 看算出來的畫面（`video/out/frames/<id>.png`）

`pnpm video:check-frames` 從算好的 MP4 抽格，拼成每集一張對照表，所以檢查一集是看一張圖，不是把影片拉一遍。
預設在每個步驟的動作之後各抽一格 —— 那正是聚光燈該落在目標上的時刻；`--at 0.3 0.6 0.9` 則改成
依比例抽，用來看整體節奏。

這是算圖前的時間軸檢查看不到的那一類問題：聚光燈框錯地方、字幕擋住目標、卡片文字被切掉。這些只有畫面看得出來。

## 為什麼用 ffmpeg 而不是 Remotion

Remotion 的授權不是 OSI 開源授權：個人、三人以下公司與非營利組織免費，其餘須另外購買。
判斷自己是否符合資格這件事，會落到每一個 clone 這個 repo 的人身上，所以改用 ffmpeg —— 它的授權與本專案相容，
而且 Playwright 錄影本來就用得到它，不必新增任何依賴。

錄影是畫面本身，`/video` 只負責在上面疊東西：`video/easing.mjs` 算出每一刻的曲線值（spring 的過衝也保留），
`video/filtergraph.mjs` 把那些數值寫成 ffmpeg 的濾鏡圖。`timeline.json` 是兩邊的交界，
所以要換算圖工具時，`e2e/` 不受影響。

算圖需要一個**支援 `drawtext` 的 ffmpeg**（也就是編進 libfreetype 的版本），否則字幕畫不出來。
Homebrew 目前的 ffmpeg 沒有編進去；`video:render` 會自己找一個可用的，找不到時會告訴你，
也可以用 `FFMPEG_PATH` 指定。

## TODO

- **字幕拆成獨立文字檔**：現在旁白來自劇本的 `title`／`subtitle`，錄影時寫進 `timeline.json`，改一個字就要重錄。之後改成 `e2e/stories/<id>.copy.json`，只存文字、用步驟對應（之後改用步驟 id，劇本增減步驟才不會錯位），沒寫的照用劇本的。算圖與 `.vtt` 都讀合併後的結果，改字只要重跑 `pnpm video:render`，不用重錄。
- **手機尺寸**：加一個 390×844 的 Playwright project，前台的劇本在手機版面另外錄一份。
