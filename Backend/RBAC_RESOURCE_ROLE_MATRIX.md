# RBAC v1 — Resource × Role 權限矩陣

> 產生日期：2026-07-12 · 對應 branch `popo/rbac-v1`
> 事實來源：`scripts/seed_rbac.py`（授權）+ `app/core/permissions.py`（capability 目錄）+ `app/core/rbac_scopes.py`（scope 引擎）。
> 此檔為快照，seed 一改就會過時——以程式碼為準。
>
> **⚠️ Live 事實來源（feature 009）**：runtime 的權威視圖是 `GET /admin/rbac/matrix`（角色×capability×scope 即時網格）+ `GET /admin/rbac/capabilities`（capability 目錄，含 `public` / `team_gov_only` / `team_gov_widened` / `team_gov_zone_widened` / `team_gov_member_only` / `team_gov_role_only` 旗標）。此 `.md` 只是 2026-07-12 的靜態快照、且早於 PR #24 review 的收斂，個別 cell（例如下方 Work Zone 的 gov/ngo 註記）可能已落後——需要當下真值時查 API，不要以本檔為準。站點（Station）一節與 scope 語意表已於 2026-09-23 依 ADR-285 更新。

## 模型速記（ADR-019 / ADR-049，**身分部分已由 `Spec/010` 取代**）

- **身分（feature 010）**：一個身分 = `user_role_assign` 的一列（角色 + team 角色才有的 team）。
  一人 = 一 platform 角色 + **任意多個** team 角色，每個 team 一個。
  **任一時刻只有一個身分生效**，由 access token 的 `act` claim 指定（010/ADR-068/069）。
  `users.team_uuid` 已刪除；組織歸屬讀的是當前身分的 team（`team.type ∈ {gov, ngo}`）。
- **每個帳號都有 `user`，前台一律用它（功能 019）**：申請通過的資料檢核員、`bootstrap_admin` 設的超管同時持有
  `user` 和另一個平台角色（019/ADR-288、290）。登入一律先落在 `user`，超管也一樣；要用後台權限得先切換身分。
  前台請求帶 `X-WG-Realm: site`，該次請求改用此人持有的 `user`（019/ADR-289）——所以本表 `user` 那一欄就是
  每個登入者在前台的權限。
- **合併規則**：**當前身分內**的 grant 取聯集、**最寬勝**、無 deny（ADR-018/021 + 010/ADR-074）。
  跨身分**不**聯集——`super_admin` 切到團隊身分時是真的降權，本表下方每一列都要理解成
  「持有該角色**並且正以該角色行動**時」的權限。
- **兩檢查點**：CP1＝有無 capability（load 前）；CP2＝這一筆屬不屬我/我 zone（load 後）。

### Scope 語意（`none / own / team / zone / all`）

| scope | 意義 | 判定 |
|---|---|---|
| `all` | 全域 | 無條件 |
| `zone` | **當前身分**那個 team 的責任區內（通報單） | `ST_Contains(該 team 被指派的 WorkZone, resource.geometry)` |
| `team` | **當前身分**那個 team | `resource.<team 邊界欄位> == active identity 的 team`。用於團隊成員管理，以及**站點**（`stations.team_uuid`，ADR-285）；gov team 身分在站點上視同 `all` |
| `own` | 我建立的 | `resource.created_by == actor.uuid` |
| `—` | 未授予 | CP1 直接 403 |

最寬勝順序：`all > zone > team > own > none`。

> 當前身分是 platform 身分（無 team）時，`team` 與 `zone` 一律不成立（`false()`）——不是「看得到全部」，
> 是「看不到任何一筆」。同理，屬於多個 team 的人，`zone` 只涵蓋當前身分那一隊的責任區（010/ADR-074）。

## 角色一覽

| 角色 | kind | 定位 |
|---|---|---|
| **Guest** | （匿名，非 DB 角色） | `PUBLIC_PERMS` 白名單內的唯讀瀏覽 |
| **user** | platform | 預設民眾：可瀏覽、可建立，只能動自己建的 |
| **data_auditor** | platform | 稽核：全平台可讀（含 PII、audit log）；寫入只有審核——站點修改建議（ADR-300）、單與需求（ADR-312）；無 edit/make |
| **super_admin** | platform | 全能 |
| **admin** | team | 團隊協調者：責任區內的通報單、指派給本隊的站點全操作 + 管團隊成員 + 畫/指派 zone + 指派站點（後兩者僅 gov） |
| **member** | team | 團隊現場人員：責任區內的通報單、本隊的站點可編輯，無團隊管理。可匯出自己責任區的任務單。gov team 的成員另與 gov 管理員相同：匯入、站點匯出、站點審核、責任區與開啟空間（BE-RBAC-3 B3） |

## 權限矩陣

圖例：`all` / `zone` / `team` / `own` / `—`（未授予）。「公開」＝該 capability 在 `PUBLIC_PERMS`，匿名者亦可（唯讀）。

### 地圖 Map（疊層／封路）

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| map.view | all（公開） | all | all | all | all | all |

> 畫、改、刪地圖區域（危險區／責任區／標示區）一律用 `work_zone.*`（ADR-311），`map.add/edit/delete` 已刪除。

### 站點 Station

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| station.view | all（公開） | all | all | all | all | all |
| **station.view_pii** | —（遮罩） | own | all | all | team | team |
| **station.view_history** | — | own | all | all | team | team |
| station.add | — | all | — | all | all | all |
| station.contribute | — | all | — | all | all | all |
| station.edit | — | own | — | all | team | team |
| station.delete | — | own | — | all | team | own |
| station.review | — | — | all | all | team | team（僅 gov）|
| station.revoke | — | — | all | all | — | — |
| **station.assign** | — | — | — | all | all（僅 gov） | all（僅 gov） |
| station.export | — | — | — | all | team | team（僅 gov）|
| station.import | — | — | — | all | all | all（僅 gov）|

> **站點跟著指派的 team 走，不跟 zone（ADR-285）。** `team` ＝指派給當前身分那一隊的站點
> （`stations.team_uuid`）；以 team 身分建立的站會自動指派給該隊，民眾建的站為未指派。
> **active 的 gov team 身分在上表的 `team` 視同 `all`**——gov 管所有站點，不論指派給誰或未指派，
> admin 與 member 皆然（`app/core/security.py:resolve_scope`，`GOV_TEAM_WIDENED_PERMS`）；ngo 的 `team`
> 只到自己的站。`station.assign` 與 `work_zone.assign` 同一套：seed 發出、執行時擋掉非 gov team
> （`require_gov_team`），差別是 `station.assign` 連 member 也有（gov member 可能是區域指揮官）。capability 目錄以 `team_gov_widened` / `team_gov_only` 兩個旗標標示這兩條
> 規則，因為角色×capability 矩陣本身表達不了 team 類型的條件。

> **⚠️ 本表每一欄是「該角色自己的 grant」。** 在 identity switching 之前，team 角色是疊加在
> platform 角色之上的，所以空格不代表沒權限——聯集後仍可能有效。**那個讀法已經失效**：
> 現在生效的只有「當前身分」那一個 identity 的 grant，platform 角色的授權不會帶進 team 身分
> （ADR-074；`app/repositories/auth_repository.py:get_user_permissions`）。
> 因此 `station.contribute` 這類原本靠 platform `user` 角色供應的能力，已改為直接授予 team
> 角色（`scripts/seed_rbac.py`），否則現場人員切成團隊身分就會失去它。
> 換句話說：對 team 角色而言，本表的空格現在**就是**沒有權限。要看某個人此刻的有效權限，
> 仍請查 `GET /admin/rbac/matrix`——它解析的是該使用者當前的 identity。

### 求助單 Ticket

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| ticket.view | all（公開） | all | all | all | all | all |
| **ticket.view_pii** | —（遮罩） | all | all | all | all | all |
| **ticket.view_history** | — | own | all | all | zone | zone |
| ticket.add | — | all | — | all | all | all |
| ticket.edit | — | own | — | all | zone | zone |
| ticket.delete | — | own | — | all | zone | own |
| ticket.assign | — | own | — | all | zone | own |
| **ticket.audit** | — | — | all | all | zone | zone |
| ticket.export | — | — | — | all | zone | zone（僅 gov）|
| ticket.import | — | — | — | all | all | all（僅 gov）|

> **gov team 的 `zone` 視同 `all`（BE-RBAC-3 B3，2026-11-01）。** 責任區只指派給 ngo team；gov 負責劃分與指派，自己不會有責任區，
> 所以 gov 的 `zone` 授權原本什麼單都碰不到。`ticket.view_history` / `edit` / `delete` / `assign` / `export` 的 `zone`，
> 在 active gov team 身分下解析為 `all`（`resolve_scope`，`GOV_TEAM_ZONE_WIDENED_PERMS`）；只放寬本來是 `zone` 的授權，
> member 的 `delete` / `assign` 維持 `own`。`ticket.audit` 不放寬（任務單資料檢核 11/01 取消）。

> **「僅 gov」的 member 欄（BE-RBAC-3 B3，2026-11-01～03）。** gov 與 ngo 成員共用 `member` 角色；匯入匯出、站點審核佇列、
> 責任區（含開啟空間）這幾項，`member` 只有在 active gov team 身分下才算數，ngo 成員解析為 `none`
> （`GOV_MEMBER_ONLY_PERMS`，在 `resolve_scope` 判斷，所以權限清單、各檢查、新建議通知都一致）。ngo 管理員不受影響。
> capability 目錄以 `team_gov_zone_widened` / `team_gov_member_only` 兩個旗標標示。

> **批量匯入匯出（feature 015, ADR-110/111）**：`*.export` 的 scope 是有作用的——它決定匯出檔涵蓋哪些列（team admin 只拿得到自己 WorkZone 內的通報單、指派給本隊的站點）。`*.import` 一律 `all`，因為逐筆保護來自每一列仍會跑的 `*.add` / `*.edit` 檢查；在這裡放 zone 只會看起來有意義而不影響任何行為。`data_auditor` 匯出、匯入都沒有（ADR-460，Carol 2026-11-03：只在後台畫面上檢核資料）；platform user 也沒有。team member：匯入匯出只有 gov team 的成員有，scope 同 admin、放寬為 `all`（BE-RBAC-3 B3，Carol 2026-11-01～03；`GOV_MEMBER_ONLY_PERMS` 讓 ngo 成員的授權解析為 `none`）。

> **檢核**：`ticket.audit` 管「單的資料檢核」——`auditTicket` 給出結論（`audited` 已檢核、`audit_issue` 有疑慮，後者必填 `note`），並解鎖 `auditNote`、`auditedAt`、`auditedBy`、`auditHistory`、`changesSinceAudit`。`auditStatus` 本身公開，前台可據此排除有疑慮的單；前台一律以 `user` 身分運作，沒有 `ticket.audit`，所以其餘欄位只在後台看得到。檢核只在單的層級，需求沒有各自的檢核。結論只對當時的內容成立：之後內容一變（文字、地址、災害欄位、需求內容、新增需求）就回到 `no_audit`；承接、人數、刪除需求、優先度、進度備註不算。`need_audit` 只由掃描系統設定，內容變動時維持不變。`audit_issue` 會通知建單者與已承接的志工（不含說明）。

### 使用者 User

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| user.view | — | — | all | all | — | — |
| user.add | — | — | — | all | — | — |
| user.edit | — | — | — | all | — | — |
| user.delete | — | — | — | all | — | — |

### 團隊 Team

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| team.view | — | — | — | all | team | team |
| team.edit | — | — | — | all | team | — |
| team.member.manage | — | — | — | all | team | — |
| team.member.view | — | — | — | all | team | team |
| team.audit.view | — | — | — | all | team | — |

> `team.edit`：建立 team 要 `all`，只有 super_admin（ADR-054）；team admin 以 `team` 編輯自己 team 的名稱、統編、
> 聯絡人（026/ADR-357）。停用／恢復也要 `all`；沒有解散。team admin 以 `team.member.manage` 審自己 team 的加入申請（026/ADR-354）。
> `team.member.view`：自己 team 的成員名單（026/ADR-362），與 `user.view`（全平台人員）分開給。`team.audit.view`：自己 team 的稽核紀錄（026/ADR-358）；
> `audit.view` 仍只有 data_auditor 與 super_admin（ADR-130）。

### 責任區 Work Zone

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| work_zone.view | — | — | — | all | all | all（僅 gov）|
| work_zone.add | — | — | — | all | all | all（僅 gov）|
| work_zone.edit | — | — | — | all | all | all（僅 gov）|
| work_zone.assign | — | — | — | all | all | all（僅 gov）|
| work_zone.delete | — | — | — | all | all | all（僅 gov）|

> ⚠️ ADR-049 的意圖是「畫/指派/刪除 zone 只有 gov 側能做」，但 gov/ngo admin 共用同一個 `admin`
> 角色，能力層分不出來。ADR-063 之後改為**硬擋**：`app/services/area.py` 的
> `_require_gov_zone_authority` 要求 team-kind 持有者的 team 必須是 gov 型，否則 403。
> ngo admin 在矩陣上仍持有這些 capability，但實際呼叫會被擋下 —— 這就是
> `GOV_TEAM_ONLY_PERMS`（`app/core/permissions.py`）在 capability catalog 標記的意義。

### 動態欄位 Dynamic Field

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| dynamic_field.view | — | — | — | all | — | — |
| dynamic_field.add | — | — | — | all | — | — |
| dynamic_field.edit | — | — | — | all | — | — |
| dynamic_field.delete | — | — | — | all | — | — |

> 查詢的 `includeInactive: true`（管理端才看得到已停用欄位）在 `dynamic_field.view` 之外**額外**要求
> `dynamic_field.edit`（ADR-226）：看得到誰把欄位退役，屬於「有權退役」的一環，而不是「有權填表單」。
>
> 配對卡詳情另有一個只涵蓋卡上細項的例外，見下方「AI 重複審核」一節（028/ADR-447）。
>
> **例外：`ticketPropertyConfigs` 與 `disasterTypes` 改由公開的 `ticket.view` 把關（ADR-263）。**
> 那是民眾填的通報單表單本身，而 `ticket.disasterTypes` / `disasterDetails` 本來就匿名可讀 ——
> 擋住只會讓持有 `ticket.add` 的民眾送得出單、看不到題目。`includeInactive` 仍各自要
> `dynamic_field.edit` / `project.edit`。

### 儀表板 Analytics

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| analytics.view | — | — | all | all | all | all |

> 後台 BI 儀表板與 `/api/v1/analytics/*` 每支 API 都要 `analytics.view`；圖表另外照舊要 `ticket.view`／`station.view`，也只算該 scope 看得到的資料。gov 與 NGO team 的 admin、member 都有（ADR-462）。

### 專案設定 Project Settings

一個部署 = 一場（混合型）災害的全域設定（ADR-090）。獨立於 `dynamic_field.*`：改災害型別會**連動整批動態欄位的可見性**，比改單一欄位定義重得多。

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| project.view | — | — | all | all | all | all |
| project.edit | — | — | — | all | — | — |

> 後台每一頁的外殼都讀專案設定（側欄顯示目前的災害），所以每個後台身分都有 `project.view`；改設定仍只有超管（ADR-324）。
>
> 災害名稱另有公開讀法：GraphQL `currentDisaster` 只回名稱、簡稱和地圖打開的位置（`name`、`shortName`、`mapView`），
> 不看 capability，訪客和 `user` 都讀得到；災害類型、開始時間照舊要 `project.view`（ADR-392、ADR-395）。

### 緊急公告 Announcement

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| announcement.view | all（公開） | all（公開） | all（公開） | all | all（公開） | all（公開） |
| announcement.view_admin | — | — | all | all | all | all |
| announcement.publish | — | — | — | all | all（僅 gov） | all（僅 gov） |
| announcement.edit | — | — | — | all | all（僅 gov） | all（僅 gov） |
| announcement.delete | — | — | — | all | — | — |

> 新公告是草稿：建立要 `announcement.edit`，上線（`setAnnouncementActive(true)`）或修改已上線的公告要 `announcement.publish`。
>
> **政府隊可以發布、關閉（BE-043，Carol 2026-12-10、12-17；Spec 007 ADR-467～470）。** 團隊 `admin` 與 `member` 都有 `.publish`、`.edit`，
> 但只有 active gov team 身分才算數；ngo team 身分（管理員、成員都一樣）與停用的 gov team 解析為 `none`
> （`GOV_TEAM_ROLE_ONLY_PERMS`，在 `resolve_scope` 判斷，capability 目錄以 `team_gov_role_only` 旗標標示）。
> 超管在 `/admin/rbac` 直接給 ngo 帳號的授權照樣算數（ADR-073、ADR-468）。`all`：公告沒有擁有者也不屬於哪一隊，
> 政府隊可以關掉或用新的一則取代任何一則，包括超管發的。`.delete` 只給超管。團隊身分只改得了從沒發布過的草稿，
> 發布過的（上線中或已下架）只有平台身分能改字（ADR-471）。

### 行前通知 Pre-Departure（功能 007）

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| pre_departure.view | all（公開） | all（公開） | all（公開） | all | all（公開） | all（公開） |
| pre_departure.publish | — | — | — | all | all（僅 gov） | all（僅 gov） |
| pre_departure.edit | — | — | — | all | all（僅 gov） | all（僅 gov） |
| pre_departure.delete | — | — | — | all | — | — |

> 公開的是**已發布的 briefing**；草稿的讀寫要 `pre_departure.edit`，發布或從 template 產生草稿要 `pre_departure.publish`。template 是編輯者的作業面，讀取要 `pre_departure.publish`，修改要 `pre_departure.edit` 加 `pre_departure.publish`。
>
> **政府隊可以編輯、發布、下架（BE-043）**，規則同上面的緊急公告：只有 active gov team 身分算數，刪草稿與刪 template 的 `.delete` 只給超管。
> template 只有平台身分能新增、修改；團隊身分讀得到、能從它產生草稿（ADR-472）。

### 稽核 / RBAC 自管

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| audit.view | — | — | all | all | — | — |
| audit.export | — | — | — | all | — | — |
| rbac.view | — | — | — | all | — | — |
| rbac.assign | — | — | — | all | — | — |
| rbac.edit | — | — | — | all | — | — |

> `audit.export`：把稽核紀錄照篩選條件下載成 CSV（006/ADR-414）。只給 super_admin，而且只認 `all`——檔案是全平台的紀錄，沒有「本隊的匯出」。data_auditor 能讀（`audit.view`）但不能匯出（Popo 2026-10-28 決定）。

> `rbac.view`（feature 009 #25：`/admin/rbac` 唯讀面的 checkpoint-1 gate）只有 super_admin；`rbac.*` 全是 super_admin 專屬治理，不委派給其他角色。

### 後台人員申請 Role Request（功能 019）

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| role_request.add | — | all | — | — | — | — |
| role_request.review | — | — | — | all | — | — |

> `role_request.add` 只給 `user`：資格寫在程式裡（只持有平台 `user`、沒有任何其他身分的帳號才能申請），有後台
> 身分的人本來就不能申請，所以不發給其他角色；ADR-097 的回歸測試把它列為「只屬於一般民眾」的例外。在
> `/admin/rbac` 收回 `user` 的 `role_request.add` 就是暫停開放申請；已送出的申請照樣可以撤回（撤回只看是不是本人）。
> 理由與聯絡方式只有申請人本人與持有 `role_request.review` 的人看得到（019/ADR-287）。

### AI 重複審核 Duplicate Review（Spec 025）

| capability | Guest | user | data_auditor | super_admin | admin(team) | member(team) |
|---|---|---|---|---|---|---|
| ai_duplicate.view | — | — | all | all | — | — |
| ai_duplicate.review | — | — | all | all | — | — |
| ai_duplicate.revoke | — | — | — | all | — | — |

> 管的是去重留下的**資料**（`duplicate_pairs` 配對卡與 `dedup_audit_events`），不是演算法；`app/dedup_engine/`
> 不檢查這三個權限。`view` 讀審核清單與單張卡；`review` 判定「確認重複／不是重複」並撤銷**自己**的判定；
> 撤銷**別人**的判定另需 `revoke`，只給 super_admin（025/ADR-337、ADR-342）。待審提醒（`dedup_review_pending`）
> 發給持有 `review` 的人（ADR-345）。
>
> **例外：配對卡詳情裡的細項設定（028/ADR-446、ADR-447）。** 詳情的 `tasks[].properties[]` 帶著該細項的欄位設定
> （名稱、順序、型別、選項、單位、是否啟用），**停用的設定也給**，只要 `ai_duplicate.view`。這和
> `taskPropertyConfigs` 的規則（`dynamic_field.view`，停用的另要 `dynamic_field.edit`，ADR-226）不同，但不衝突：
> 這裡只給「卡上兩張單已經有的細項」那幾筆設定，不是整份欄位定義；審核員要知道一個停用欄位在畫面上怎麼顯示、
> 怎麼編輯，才比對得了。資料檢核員因此看得到這幾筆停用設定，仍然呼叫不了 `taskPropertyConfigs`。
>
> 任務單上的「疑似重複」不受這三個權限管：`TicketType.verificationStatus`（025/ADR-443、ADR-455）和
> `suspectedDuplicateOf`（025/ADR-454）有 `ticket.view` 就讀得到，也就是所有角色和訪客。

## 補充說明

### 公開白名單（`PUBLIC_PERMS`，`app/core/permissions.py`）
`map.view`、`station.view`、`ticket.view`、`announcement.view`、`pre_departure.view` — **所有**呼叫端唯讀可用，
`check_permission` 直接給 `Scope.ALL` 而不查 grant；靠 role 發這些鍵會讓登入者讀得比匿名少（ADR-259）。
`ticket.view_pii` **絕不**公開；匿名一律看不到 PII。

### PII 遮罩（ADR-049）
`ticket.view_pii` 不在 scope 內時回傳**遮罩字形**（`王◯◯` / `j***@***.com` / `09*****678`），不是 null、也不是報錯。逐角色：guest→遮罩；登入者（user、team admin/member、data_auditor、super_admin）一律 all（ADR-286，原本 user→own、team→zone）。
聯絡人姓名、電話、Email 在 `view_pii` 之外還要**二擇一**：這張單的 `ticket.view_history`（建單者、責任區的 team、稽核與超管），或在這張單的某筆需求上有承接；其他登入者看到遮罩，單張（`ticket`）和列表（`tickets`）都一樣（ADR-286 第 1 點，2026-10-11 收緊）。兩個檢傷欄位不受這條影響：點進單登入就看得到，列表另要 `ticket.view_history`；列表一頁最多 200 筆（ADR-286 第 6 點）。

任務的承接名單（`assignments`，誰承接了哪筆需求）**不**跟著 `view_pii`，改看 `ticket.view_history`（user→own、team→zone、data_auditor/super_admin→all）：建單者與協調者看得到，其他登入者看不到（ADR-286）。

### 異動時間軸的四層可見度（ADR-127~130，功能 016）
`*.view_history` 是**進入時間軸的門票**，它決定看得到「哪些資源」的歷史；`audit.view` 決定看得到「多深」。同一個時間軸依 caller 權限分四層揭露：

| 層級 | 內容 | 解鎖條件 |
|---|---|---|
| 一般 | 業務欄位（狀態、優先度、名稱、營業時間…） | `*.view_history` |
| PII | `contact_*`、詳細地址、精確座標 | `ticket.view_pii` 且 in scope，否則遮罩／不給值 |
| 稽核 | `audit_note` | `audit.view` |
| RAW | 整列原始 audit 負載 | `audit.view` |

`data_auditor` 與 `super_admin` 同時持有 `audit.view=all` 與 `ticket.view_pii=all`，因此自動看得到四層全部，**沒有任何特例程式**。

> **通報單的團隊角色是 `zone` 不是 `team`。** ADR-049 把 `team_uuid` 從 `base_geometries` 移除後，`in_scope()` 的 TEAM 分支對 ticket 永遠回 `False`——對通報單發 `team` 等於發一個不成立的授權。**站點相反，是 `team`**：ADR-285 讓 `stations` 帶上指派的 `team_uuid`，站點不再用 zone。

### 「已定義、但目前無角色授予」的 capability（ahead-of-feature，ADR-050）
目前沒有：目錄裡的每個 key 都至少授予一個角色。
（`ai_duplicate.view`／`review` 自 Spec 025 起授予 super_admin 與 data_auditor，同時新增只給 super_admin 的 `ai_duplicate.revoke`；`ticket.export` 自功能 015 起已授予；`audit.view` 自功能 016 起首次真正被 enforcement 消費；`pre_departure.*` 自功能 007 起已接上 enforcement，並補上原本沒有的 `pre_departure.delete`。）

### 相關 ADR
ADR-018（union）、ADR-019（兩軸/一人一 team，**身分部分被 010/ADR-068 取代**）、010/ADR-068·073·074（多 team 身分切換）、010/ADR-097（team 角色必須自給自足，`station.contribute`）、ADR-021（scope enum + 最寬勝）、ADR-027（view 公開）、ADR-030/048/049（view=all、PII 遮罩、scope 定案為純地理）、ADR-050（軟刪 + ahead-of-feature）、ADR-052（task 借 parent geometry 判 zone）、ADR-053（team 邊界欄位）、ADR-054（team.edit = super_admin）、ADR-127/128/130（時間軸 capability 與四層可見度）、ADR-285（站點改為手動指派給單一 team，不跟 zone）、019/ADR-287～290（申請成為後台人員、通過是新增身分、前台固定 `user`、登入先落在 `user`）、025/ADR-337·342（AI 重複審核的三個權限）。
