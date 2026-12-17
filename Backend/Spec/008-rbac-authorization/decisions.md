# RBAC v1 完整實作規格（ADR-012~050 · Schema · Pseudocode · Blast Radius · Tasks）

> ## ⚠️ 讀本文件前先看這段（2026-08-19）
>
> `Spec/010-multi-team-membership` 推翻了本文件的兩個地基假設。本文件其餘部分仍然有效，但凡是牽涉到
> 「使用者屬於哪個 team」的敘述，一律以 010 為準：
>
> | 本文件說 | 現在是 |
> |---|---|
> | 一人一 team，存在 `users.team_uuid`（ADR-019/039） | 一人可屬多個 team；`users.team_uuid` **已刪除**，team 存在授予列上（010/ADR-073） |
> | effective = 平台 grants ∪ team grants ∪ 直接 grants（ADR-019） | **一次只有一個身分生效**，平台角色也會被切走；聯集只發生在同一身分內（010/ADR-068/074） |
> | team / zone scope 讀 `actor.team_uuid`（ADR-049 附錄 A、ADR-028） | 讀 **active identity 的 team**；多隊不做聯集（010/ADR-074） |
>
> 受影響的個別 ADR 標題下都有各自的取代註記。**已被反轉的**：ADR-019、ADR-039。
> **語意被改寫的**：ADR-028、ADR-049 附錄 A、ADR-032 的 team 角色前置檢查。
>
> ---
>
> **實作狀態（2026-07-06）**：**Phase 0 + Phase 1 + Phase 2 + Phase 3 + Phase 4 已全部完成並驗證**（`pytest` 367 passed；`ruff check` 乾淨，除了一個與本次工作無關、我沒碰過的既有問題：`tests/test_graphql/test_mutations.py` 的 import 排序）。RBAC v1 規劃的四個 Phase 至此全部落地。
>
> **Review 後重構（2026-07-06，ADR-047）**：使用者 review 時指出 Phase 1 的「一動作一檔 + Command dataclass」跟專案既有的扁平 service 慣例（`auth_account.py`）並存、混淆架構。已把 7 個 domain（station/ticket/closure_area/config/suggestion/work_zone/admin）從 `app/services/<domain>/<action>.py` 收攏成扁平的 `app/services/<domain>.py`（具名函式、直接傳參、無 Command），對齊 `auth_account.py`。**行為零變更,`pytest` 367/367 重構前後皆全過。** 詳見 ADR-047;§6 與 ADR-016 已標註被取代。
>
> 落地過程中發現並修正/補上本文件原稿的幾處，見下：
>
> **Phase 4 完成內容**（T119-T120：Work Zone use-cases/API、ticket team_uuid、zone scope e2e）：
> - **T119**：`app/models/team.py` 的 `WorkZone`/`TeamZoneAssign` 早在 Phase 0 就建好，只是從沒被用過。這次新增 `app/core/permissions.py` 的 `Perm.ZONE_VIEW/MAKE/EDIT/ASSIGN`、`app/repositories/team_repository.py`（新檔）、`app/services/work_zone/{create,update,assign_team,remove_team}.py`（新檔，ADR-013/022 慣例）、`app/graphql/work_zone/{types,queries,mutations}.py`（新檔，GraphQL 而非 REST——這是核心業務功能，不是像 Phase 3 admin API 那種維運操作，遵循 ADR-035 的區分標準）。
> - **T120**：`ticket create 時設 team_uuid` 其實 Phase 1 就做了（`app/services/ticket/create.py` 一直都有 `team_uuid=actor.team_uuid`）——這次只補上「zone scope e2e 驗證」：`tests/test_graphql/test_zone_scope.py`，本 zone 通過、跨 zone 404、完全沒被指派 zone 的 team 一樣 404，三案例都透過真實 `WorkZone`/`TeamZoneAssign` + 真實 GraphQL `updateTicket` 呼叫驗證，不是 unit test 手造 resource。
> - **ADR-036**：`work_zone.view` 不進 `PUBLIC_PERMS`（內部行政資料，不像 station/ticket 那樣本來就該公開）。
> - **ADR-037**：zone assign/remove 只做 checkpoint 1、assign 為 idempotent；順便把 `validate_polygon()` 參數化掉硬編的 "Closure area" 字樣。
> - **ADR-038**：`gov_manager`/`super_admin` 拿到完整 zone 權限（`all`），這次一開始就沒漏掉 super_admin；`ngo_manager` 只給 `work_zone.view`。
> - 新測試：`tests/test_graphql/test_work_zone.py`（7 案例：CRUD、預設 deny、assign/remove 冪等性）、`tests/test_graphql/test_zone_scope.py`（3 案例，見上）。
>
> **Phase 3 完成內容**（T115-T118：audit 接線、bootstrap、admin API、rbac_test 限 dev-only）：
> - **T115 audit 接線**：`app/core/context.py:AuditContextMiddleware` + `app/db/session.py:set_audit_session_variables`（`after_begin` 監聽器）其實在本次 RBAC 改造之前就已經存在——這次只補了新增的 RBAC 表進 `AUDITED_TABLES`（Phase 0 就做了）。這次新增 `tests/test_audit_middleware.py`：先前 `tests/test_audit.py` 只驗證「trigger 讀 contextvar 正確」，但 contextvar 本身是不是真的由一個帶 JWT 的真實 HTTP request 正確設定，從來沒人端到端測過——補上後第一次跑就抓到一個純測試設計的陷阱（見該檔案內註解：測試自己的 fixture session 若在發 HTTP 請求前遺留一個尚未 commit 的交易，會讓 `app.current_user_id` 鎖定在錯誤的（空的）值——因為 `SET LOCAL` 在交易 BEGIN 當下就固定了。正式環境不會有這個問題，因為 `get_db()` 每個 request 都開一個全新的 session）。
> - **T116** `scripts/bootstrap_admin.py`（新檔）：依 verified contact 授予 `super_admin`，非 `--force` 時拒絕造出第二個（ADR-034）。
> - **T117** `app/api/v1/endpoints/admin.py` + `app/services/admin/{assign_role,add_team_member,remove_team_member}.py`（新檔）：user 列表（checkpoint1-only）、指派角色（一人一 kind、防最後一個 super_admin 被踢，ADR-032）、team member 新增/移除（checkpoint1+2）。
> - **T118** `app/api/v1/api.py:rbac_test_enabled()`：`rbac-test` 路由改白名單制，只有 `development`/`testing` 才掛（ADR-033）。
> - **ADR-031**：補 `super_admin` 缺的 `team.view`/`team.member.manage`（否則 admin API 的 team 端點對 super_admin 形同虛設）。
> - **ADR-035**：admin API 為何走 REST 不走 GraphQL。
> - 新測試：`tests/test_admin_api.py`（10 案例，含 last-super_admin 鎖死保護、跨 team 404）、`tests/test_bootstrap_admin.py`（4 案例）、`tests/test_audit_middleware.py`（1 案例，見上）、`tests/test_api_env_gating.py`（5 案例）。
>
> **Phase 2 完成內容**（T112-T114：query 讀取檢查、PII field resolver、預設 deny）：
> - `app/graphql/geo/queries.py`/`tickets/queries.py`：`stations`/`ticket(s)` 補上 checkpoint1(`check_permission`) + checkpoint2(`in_scope`，detail) / list 過濾(`scope_filter`，list)。`ticket_tasks`/`task_properties` 僅 checkpoint1。`config/queries.py` 補 `dynamic_field.view` checkpoint1。
> - `app/graphql/tickets/types.py`：`Ticket.contact_name/email/phone` 從純欄位改成掛 `ticket.view_pii` 檢查的 async field resolver，拒絕時回 `null`（ADR-029），不是 GraphQL 欄位錯誤。
> - `app/core/rbac_scopes.py:scope_filter()`（新函式，ADR-028）：`in_scope()` 的 list 版本，把 scope 轉成 SQL WHERE 條件，供 `tickets`/`stations` 列表查詢套用。
> - **ADR-027**：`station.view`/`ticket.view` 加入 `PUBLIC_PERMS`（公開瀏覽），`ticket.view_pii` 永不公開；`dynamic_field.view` 維持需登入。
> - **ADR-030**：修正 `user` 角色的 `ticket.view` 從 `own` 改成 `all`——公開瀏覽的東西，登入後可見範圍不該反而變窄。
> - 新測試：`tests/test_graphql/test_query_rbac.py`（PII 遮蔽正反案例、config 查詢預設 deny）；`tests/test_rbac_scopes.py` 新增 `scope_filter()` 的 own/team/gov/ngo/zone/none 每種都實際下 DB 查詢驗證。
>
> **Phase 1 後補測試**（原本只讓既有測試套件通過，own/all/none scope 靠舊測試意外覆蓋到，但 team/gov/ngo/zone 完全零覆蓋——事後補齊）：
> - `tests/test_rbac_scopes.py`：`widest()` 合併規則 + `in_scope()` 每種 scope（own/team/gov/ngo/zone/none/all）的正反案例，含之前完全沒測過的 team/gov/ngo/zone。
> - `tests/test_authz.py`：`require_scope` 的 403 vs 404 分流（own 不符→403、team 不符→404）、checkpoint1-only（無 resource）、以及 ADR-018 的 union/widest 合併（同一 user 兩個角色分別給 own/team，驗證取最寬）。
> - `tests/test_graphql/test_team_scope.py`：端到端驗證——同 team 使用者靠 `ticket.edit=team` 真的能改別人建立的 ticket；跨 team 同樣的 grant 會 404 不是 403。
>
> **Phase 0/1 落地決策（正式收錄為 ADR，見 §1）**：落地過程中做的每個決策都已補寫成完整的 `#### ADR-0XX`（Context/Decision/Consequences），不再只留在這段狀態說明的散列裡——
> - **ADR-039** `UserRoleAssign` 不帶 `team_uuid` 欄位（§2B 原稿曾寫要存，落地時發現會跟 `users.team_uuid` 產生雙重事實來源）。**已被 010/ADR-073 反轉**——原稿是對的，只是當時的「一人一 team」前提讓它看起來多餘。
> - **ADR-023 落地修正**（附加在 ADR-023 本文下方）：檢查點2 的狀態碼依 scope 種類分兩種——`own` 不符 403、`team`/`gov`/`ngo`/`zone` 不符 404，原稿「一律 404」過寬。
> - **ADR-040** `app/services/authz.py:require_scope`——兩檢查點邏輯從 `context.check_permission` 抽成 entrypoint-agnostic 共用函式，ADR-013「GraphQL/REST/AI 共用同一流程」真正落地的地方。
> - **ADR-041** use-case 一律收 `actor: User`（非 Optional），匿名擋在 `require_authenticated(info)`，不是 use-case 內部自己防禦。
> - **ADR-042** `GenericRepository.add()`——非 commit 版 `create()`，供多步驟原子編排（station+secondary_location 等）。
> - **ADR-043** 修正 `review_station_suggestion` 的原子性 bug（兩次獨立 commit → 一次）。
> - **ADR-044** use-case 層維持直接 import `app/graphql/scalars.py`/`suggestions/fields.py` 的純函式，不搬檔案——務實妥協，非嚴格分層。
> - **ADR-045** `in_scope()` 用 `getattr` 防禦式讀取；`created_by` 語意特殊的資源（`TaskAssignment`）用 adaptor（`as_scope_target`）包一層，不改引擎本身。
> - **ADR-046** Request-scoped 權限快取（`_rbac_cache`）——同一 request 內同一 actor 的 grant map 最多查一次 DB；程式碼裡原本寫著佔位用的 `(ADR/T105)` 已改成正確的 `(ADR-046)`（`app/core/security.py`）。

---

> **給實作模型（Sonnet）的讀法**：§1 讀決策 → §2 建 schema → §3 建 key 目錄 → §4/§5 建引擎 → §6 建 use-case → §7/§8 掛 enforcement/audit → §9 bootstrap/migration。§10 是逐檔改動表，§11 是可勾選 TASK。

**日期**：2026-07-04　**狀態**：語意決策定案，落地設計為建議實作（標 ⚙️ 者可微調）
**現況佐證**：`app/core/security.py:220-228`（舊 suffix 比對）、`app/graphql/geo/mutations.py:55-84`（authZ+validation+persist 混在 resolver）、`app/repositories/geo_repository.py:22`（repo 混業務邏輯）、`app/db/triggers.py`（audit trigger 已實作）、`app/models/auth.py:26-72`（現有 Group/Policy）。**code 內無 team/zone/gov/ngo。**

---

## 1. ADR 全集

### 1A. 原 D 版（ADR-012~017）— 已定案，本文件承接
- **ADR-012 Permission = Business Capability**：權限用 capability key（`dashboard.view`、`ticket.review`），不用 resource+action，與 DB table 解耦。
- **ADR-013 Permission 綁 Use Case**：授權/驗證/業務邏輯/repo 收進 UseCase，GraphQL/REST/AI/Batch 共用同一流程。→ 本文件 ADR-022 細化為「只寫入動作走 thin use-case」。
- **ADR-014 GraphQL 不直接依賴 Repository**：mutation → use_case → repository；GraphQL 只做 input parse / context / response map。
- **ADR-015 Repository 無業務邏輯**：repo 只 CRUD/Query。禁 workflow。（現況 `geo_repository.py:22 create_with_secondary_location` 一次寫兩表 = 要搬走的反例。）
- **ADR-016 Service/UseCase Vertical Slice**：`services/<domain>/<action>.py`。→ 本文件 ADR-022 採「寫入動作才拆檔」，不強制全面。**⚠️ 已被 ADR-047 取代**：落地後收攏成扁平 `app/services/<domain>.py`（一 domain 一 module、具名函式、無 Command dataclass），對齊既有 `auth_account.py` 慣例。
- **ADR-017 RBAC 與 ABAC 分層**：capability（做什麼）vs data condition（看哪些）。→ **精神保留**，但 ADR-020 把 data 層改成**固定 scope**，不做通用 condition 引擎。

### 1B. 新決策（ADR-018~026）

#### ADR-018 權限相加（union，無 deny override）
**Context**：D 版曾有 `user_permission_assign.effect(allow|deny)`；舊引擎 H4（多來源同 resource 衝突、dict 覆蓋、順序不定）。
**Decision**：權限只加不減。effective = 所有 grant 的聯集。**不做 deny**，`effect` 欄不要。收權 → 從 role/team 移除。
**Consequences**：➕ 可預測、**H4 消失**。➖ 無法對單人精準扣某能力（靠 role 設計）。

#### ADR-019 一人一 team + 兩軸 union 組合
> **狀態：被 `Spec/010-multi-team-membership` 的 ADR-068 取代（2026-08-19）。** 「一人一 team」與
> 「effective = 平台 grants ∪ team grants」兩者都已不成立。一個人可以在任意多個 team 各持一個角色，
> 且**任一時刻只有一個身分生效**——平台角色也會被切走，所以聯集的對象從「所有角色」縮成「當前身分的
> 角色授予 + 綁在同一身分的直接授予」。下方的範例（平台給 `map.view`、team 給 `map.edit` → 兩者兼得）
> 正是現在**不會**發生的事。
**Decision**：一帳號 = 一平台角色 + 一 team 角色（**最多一 team**）。effective = 平台 grants ∪ team grants ∪ 直接 grants，全 additive、無 override。
**範例**：平台給 `map.view`，team 給 `map.edit` → `map.view + map.edit`。
**對應**：OPEN_Q #10 的「正交 OR 組合」。

#### ADR-020 固定 scope 取代通用 ABAC
**Decision**：不做 `condition_json` 引擎。資料邊界用固定 enum（§4）。動態規則（`credibility_score≥80`、`verification_status=human_verified`）寫進**該 use case**，不當權限政策。
**Consequences**：➕ 無 free-JSON 漂移、易測。➖ 新條件要改 code（頻率低，可接受）。

#### ADR-021 scope enum + 最寬勝 + Work Zone 進 v1
**Decision**：`none/own/team/gov/ngo/zone/all`；多 grant 取最寬；**Work Zone 進 v1**（`zone`=point-in-polygon）。
**Consequences**：忠於 6/28 memo；帶回地理工程（`work_zones`、ticket→zone、gov 畫 zone）。

#### ADR-022 中間路線 use-case + 兩檢查點 + repo pure CRUD
**Decision**：只**寫入動作**（create/update/delete/review/assign/publish）走 thin use-case，一接縫掛「RBAC 檢查點1（load 前）→ load → scope 檢查點2（load 後）→ repo」。讀取與瑣碎不強制。repo 收 pure CRUD。不全面採 ADR-016 一動作一檔。
**兩檢查點**：檢查點1 = 有無 capability（便宜、可 dependency）；檢查點2 = 這一筆是否屬我/我 team/我 zone（**必先 load 才有 `created_by`/`team_uuid`/geom**）。佐證 `geo/mutations.py:96-99` 已先 load 再檢查。FastAPI `dependencies=[]` 只能做檢查點1。
**Consequences**：➕ authZ/scope 單點可測、修掉 H1 fail-open。➖ 寫入動作要建 use-case 檔。

#### ADR-023 錯誤語意 403 / 404
**Decision**：沒該 capability → **403**；有 capability 但資源屬別 team → **404**（不洩漏跨 team 存在）。
**落地修正（Phase 0）**：原稿「資源不在 scope 內一律 404」實作時發現過寬，依 scope 種類拆成兩種：
- **`own` scope 不符 → 403**「Permission Denied.」——這是單純的擁有權判斷，不是 team 邊界問題，沒有「隱藏跨 team 存在」的理由；且既有 GraphQL 測試（`test_update_ticket_no_permission_edit` 等）本就斷言 403，若改 404 會是不必要的破壞性變更。
- **`team`/`gov`/`ngo`/`zone` scope 不符 → 404**「Not Found.」——這幾種才是組織邊界，維持原本「不洩漏跨邊界資源存在」的立意。
實作見 `app/services/authz.py:require_scope`（原本在 `app/graphql/context.py:check_permission`，見 ADR-040 抽離）。

#### ADR-024 audit = DB trigger（沿用）
**Decision**：沿用 `app/db/triggers.py`（已寫 `audit_logs`：table/action/row_id/old/new/user_uuid/client_ip，redact password_hash，append-only）。**不改 use-case decorator。**
**落地注意**：① app 須每 request 設 `SET LOCAL app.current_user_id / app.client_ip`，否則 actor=NULL；② 新 schema 表要加進 `AUDITED_TABLES`；③ trigger 無「業務動作名」（review/edit 都是 UPDATE），需要再另補。

#### ADR-025 預設 deny + 唯讀公開白名單 + Guest
**Decision**：預設一律 deny；明列可匿名唯讀 capability（`map.view`、`announcement.view`…）。Guest = 無 token 程式層視角，不進 DB。

#### ADR-026 舊 Group/Policy 引擎 drop-and-replace
**Decision**：零使用者 → 直接換掉，不留兩套。`security.py:220-228` suffix 比對整套丟。

### 1C. Phase 2 決策（ADR-027~）

#### ADR-027 `station.view` + `ticket.view` 加入 PUBLIC_PERMS；PII 永不公開
**Context**：Phase 2 要幫 GraphQL query 補讀取檢查（RBAC_TASKS.md T009/C1/C2 標記的最大洞）。舊 code 的 query 完全零檢查，但舊 `seed_rbac.py`（ADR-026 已丟棄的舊引擎）裡 `Guest` 角色原本就有 `map:read=all`、`request:read=all`——顯示原始產品意圖是「地圖與求助單列表本來就该公開瀏覽」，只是從未真的被 enforce。且既有測試證據具體：`test_stations_returns_data`、`test_station_detail`、`test_tickets_returns_data`、`test_tickets_with_bounds`、`test_tickets_filter_by_status`、`test_ticket_detail`（`tests/test_graphql/test_queries.py`）六個測試全部用**匿名**（無 `headers=`）呼叫，其中 `test_ticket_detail` 還斷言匿名查詢就能拿到 `contactName`/`contactEmail`。
**Decision**：
- `Perm.STATION_VIEW`、`Perm.TICKET_VIEW` 加入 `PUBLIC_PERMS`（`app/core/permissions.py`）——比照舊 Guest 角色意圖，讓災情地圖與求助單列表/詳情無需登入即可瀏覽。
- `Perm.TICKET_VIEW_PII` **絕不**加入 PUBLIC_PERMS，且匿名（`user is None`）一律視為看不到 PII，不管 scope 判定結果——這是 T010 那個 PII 外洩洞真正被關閉的地方。
- `Perm.FIELD_VIEW`（station/task property config schema）**不**公開——目前沒有任何測試或既有行為要求匿名存取，維持需要登入判斷；已登入但缺 grant 的角色（如測試用 `Field Coordinator` 角色）另外補授權（見 §11 T112 的落地細節）。
**Consequences**：➕ 忠於舊 seed 的原始產品意圖、且讓 6 個既有測試不用重寫。➖ `test_ticket_detail` 原本斷言匿名可見 PII 的部分**必須修正**——這條斷言本身就是 T010 要修的漏洞，不是要保留的行為；已改寫成「匿名看不到 PII、擁有者/客服看得到」兩條測試。
**決策方式**：使用者透過 AskUserQuestion 選定（三選一：兩者皆公開 / 只公開 station / 兩者皆需登入），選擇「兩者皆公開」。

#### ADR-028 List 層級的 scope 過濾：`scope_filter()`
**Context**：`in_scope()`（checkpoint2）只判斷「這一個已載入的物件」在不在 scope 內；但 `tickets`/`stations` 這類 list query 要在載入前就把資料庫裡「不在 scope 內的列」濾掉，這是同一條 policy 的不同形狀（單物件布林判斷 vs SQL WHERE 子句），需要一個新函式而非重複 `in_scope` 的邏輯。
**Decision**：新增 `app/core/rbac_scopes.py:scope_filter(scope, *, actor, model, db) -> list[condition]`：
- `all` → `[]`（無過濾）
- `own` → `model.created_by == actor.uuid`
- `team` → `model.team_uuid == actor.team_uuid`
- `gov`/`ngo` → `model.team_uuid IN (SELECT uuid FROM teams WHERE type = <actor 所屬 team 的 type，用 correlated subquery 查，不額外一次 DB round trip>)`
- `zone` → `EXISTS(SELECT 1 FROM work_zones JOIN team_zone_assign ... WHERE team_zone_assign.team_uuid = actor.team_uuid AND ST_Contains(work_zones.geometry, model.geometry))`

> **2026-08-19（010/ADR-074）**：上面每一處 `actor.team_uuid` 現在都是 **active identity 的 team**
> （`app/core/rbac_scopes.py:_active_team`）。`gov`/`ngo` 兩列已於 ADR-049 整個退場。
- `none` → `false()`（防禦性；checkpoint1 應該已經擋掉，理論上不會走到這裡）
所有需要 scope 過濾的 repo list/count 方法新增 `extra_filters: Sequence = ()` 參數，用 `query.where(*extra_filters)` 套用。
**Consequences**：➕ 單物件檢查與 list 過濾共用同一套 Scope 語意，不會出現兩份互相漂移的權限邏輯。➖ gov/ngo/zone 的 SQL 較複雜（subquery/EXISTS），但目前所有角色的 `station.view`/`map.view` 皆為 `all`，只有 `ticket.view`（`user`=own、`gov_manager`=gov、`ngo_manager`=zone、其餘=all）真正會用到非 all 分支——其餘分支的正確性由 `tests/test_rbac_scopes.py`/`test_authz.py` 的單元測試釘住，非等到有真實 zone 資料才驗證。

#### ADR-029 PII 欄位被拒時回傳 `null`，不是 GraphQL 欄位錯誤
**Context**：`Ticket.contact_name/email/phone` 要改成掛 `ticket.view_pii` 檢查的 field resolver。若沿用 `check_permission`（拋 `HTTPException`），單一欄位失敗會變成該欄位的 GraphQL field-level error（其餘欄位仍正常回傳，但 `errors` 陣列會多一條）。
**Decision**：PII field resolver **不**呼叫會拋例外的 `check_permission`/`require_scope`；改成直接組合 `resolve_scope` + `in_scope`（兩者都只回傳值，不拋例外）算出布林值，沒有權限就回傳 `None`，看起來像「這張單子沒填聯絡資訊」而不是一個要接住的錯誤。
**Consequences**：➕ 前端不用特別處理「這個欄位出錯」，跟一般「欄位是 null」的資料形狀一致，符合 PII 遮蔽本來就該「看起來像不存在」的目的。➖ 客戶端無法區分「真的沒填聯絡資訊」跟「有填但你看不到」——這正是遮蔽本來就要的效果，不是副作用。

#### ADR-030 修正 seed：`user` 角色的 `ticket.view` 改成 `all`（不是 `own`）
**Context**：實作 `tests/test_graphql/test_query_rbac.py` 時，`test_non_owner_login_user_cannot_see_others_pii` 一開始失敗——不是 PII 沒遮好，是**整張 ticket 都查不到**（`ticket()` 回傳 `None`）。追下去發現：`scripts/seed_rbac.py` 的 `user` 角色原本 `Perm.TICKET_VIEW: "own"`（Phase 0 沿用舊 seed 矩陣時定的），但 Phase 2/ADR-027 已經把 `ticket.view` 設為公開（匿名者拿到 `Scope.ALL`）。結果是：**匿名訪客看得到全部 ticket，已登入的一般 `user` 角色反而只看得到自己的**——登入不應該讓可見範圍變小，這是登入語意上的倒退，不是 scope 設計的正常結果。
**Decision**：`user` 角色的 `Perm.TICKET_VIEW` scope 由 `own` 改成 `all`（`scripts/seed_rbac.py` 與測試用 `tests/test_graphql/conftest.py` 的 `Login User` 角色比照修改）。**`Perm.TICKET_VIEW_PII` 維持 `own` 不變**——「看得到單子」跟「看得到聯絡資訊」本來就是分開的兩件事（ADR-012 拆 PII 的原因），公開瀏覽不代表 PII 也公開；「能不能編輯/刪除」（`TICKET_EDIT`/`TICKET_DELETE`/`TICKET_MAKE`/`TICKET_ASSIGN`）也維持 `own` 不變。
**未採用的替代方案**：曾考慮在 `require_scope` 裡加「PUBLIC_PERMS 當作每個人的最低 floor scope，跟實際 grant 取 union」的機制，讓已登入使用者的 scope 永遠不會比匿名者窄。放棄理由：這是治標不治本——真正的問題是 seed 資料本身跟「viewing 應該公開」的產品意圖不一致，直接修 seed 更直接、不需要在核心引擎多繞一層每次都要考慮「這個 perm 是不是 public」的隱性語意。
**Consequences**：➕ 登入後可見範圍只會更寬不會更窄，符合直覺。➖ `own` scope 對 `ticket.view` 在目前真實 seed 中已無任何角色會用到（只剩 `ticket.view_pii`/`ticket.edit` 等仍用 own）——不是壞事，`scope_filter`/`in_scope` 的 own 分支仍由單元測試（`test_rbac_scopes.py`/`test_authz.py`）獨立釘住，不需要靠真實角色才算「有測到」。

#### ADR-031 補上 `super_admin` 缺的 `team.view`/`team.member.manage`
**Context**：實作 T117 的 admin API（team member 管理）時發現：`scripts/seed_rbac.py` 的 `super_admin` 角色權限清單裡從來沒有 `Perm.TEAM_VIEW`/`Perm.TEAM_MEMBER_MANAGE`——目前 catalog 裡唯一持有 `team.member.manage` 的是 `kind="team"` 的 `admin` 角色（scope=team，只能管自己 team）。這代表就算 bootstrap 出了 super_admin，也完全無法透過 admin API 管理任何 team 的成員，因為沒有任何 platform 角色在全域 scope 持有這個能力。
**Decision**：`super_admin` 的權限清單加上 `Perm.TEAM_VIEW`/`Perm.TEAM_MEMBER_MANAGE`，scope=`all`（`scripts/seed_rbac.py`）。
**Consequences**：➕ admin API 的 team member 端點對 super_admin 可用，不用等 Phase 4 才補。➖ 沒有；`admin`（team 角色）維持 scope=team 不變，兩者不衝突（ADR-018 union）。

#### ADR-032 一人一角色（每種 kind）由 use-case 層強制，非 DB 約束；最後一個 super_admin 禁止被踢

> **部分被 019/ADR-288、ADR-290 修改**：一人可以同時持有 `user` 加一個其他平台角色（申請通過的資料檢核員、`bootstrap_admin` 設的超管），前台一律用 `user`（019/ADR-289）。「同 kind 只留一個」對 `user` 不再成立；`admin_service.assign_role` 本身沒改，照舊取代。
> **2026-10-01 再被 019/ADR-294 修改**：`admin_service.assign_role` 也改成保留 `user`，只取代另一個平台角色；指派 `user` 等於拿掉另一個（把超管降級、收回資料檢核員）。最後一個 super_admin 的保護照舊，降成 `user` 也會擋（409）。

**Context**：T117 的「指派角色」端點要決定：(1) 使用者已有同 kind（platform/team）角色時，新指派要怎麼處理；(2) 如果要拿掉的剛好是全平台唯一的 `super_admin`，會造成沒有人能再指派角色的鎖死局面（沒有 UI 路徑能恢復）。
**Decision**：`app/services/admin/assign_role.py` 在指派新角色前，查詢並刪除該使用者「同 kind」的既有角色指派（一人一 platform role + 一 team role，ADR-019 的落地方式，見 `app/models/rbac.py:UserRoleAssign` docstring——刻意不做 DB unique 約束，因為「同 kind 只能一個」是一個會隨業務演進的政策，不是資料完整性不變量）。指派 platform 角色前，若目標使用者目前持有 `super_admin` 且新角色不是 `super_admin`，會先數一次「扣掉這個人之後還剩幾個 super_admin」，`0` 就整個操作失敗（`AdminConflictError` → HTTP 409）。找不到使用者/角色是 `AdminNotFoundError`（404）；team 角色要求先有 `users.team_uuid` 是 `AdminConflictError`（409，**已於 010/ADR-072 移除**——授予 team 角色本身就是入隊，不再有「要先屬於某 team」的前置條件；現在這個端點一律拒收 team 角色，改走 `POST /admin/teams/{uuid}/members`）——這兩個型別都是 `ValueError` 的子類別（`app/services/admin/errors.py`），沿用既有 use-case 層「拋 `ValueError` 表示網域層失敗」的慣例（例如 `app/services/station/update.py` 的 `"Station not found"`），只是額外分兩個子類別讓 REST endpoint 能分別對應到不同的 HTTP 狀態碼，而不是每個 domain 錯誤都回一律的 400。
**Consequences**：➕ 不會有「所有人都被鎖在 RBAC 系統外面」的不可逆事故。➖ 目前只擋「最後一個 super_admin 被換掉」，沒有擋「刪除使用者本身」（因為目前沒有 admin API 刪除使用者的端點）——之後如果加，需要同樣的計數保護。

#### ADR-033 `rbac_test` 路由改成白名單制（僅 `development`/`testing`），不是黑名單制（`!= production`）
**Context**：T118 原意是「限制在 dev/test 環境」。原本直覺會寫 `if settings.ENV != "production"`，但檢查 `../optimized-version-dockerized-deployment-setup/Backend/scripts/deploy-config.staging.env` 發現 `ENV=staging` 是真實會部署、對外可連線的環境（`APP_BASE_URL=https://demo.wan-guard.com`）——黑名單寫法會讓 staging 上仍然掛著這條暴露原始權限探測結果的路由。
**Decision**：改成白名單 `rbac_test_enabled(env) -> bool: return env in ("development", "testing")`（`app/api/v1/api.py`），只有明確已知的非正式環境才掛上 `rbac-test` 路由；`staging`/`production`/任何拼錯或未知值一律不掛，呼應 ADR-025「預設 deny」的精神,套用到路由層級。
**Consequences**：➕ 新環境值（例如未來加 `preview`/`qa`）預設不會意外暴露這條路由，除非顯式加進白名單。➖ 如果哪天真的想在某個新環境開放它，需要明確改這行程式碼——這是刻意的摩擦，不是缺點。

#### ADR-034 `bootstrap_admin.py`：第二個 super_admin 需要顯式 `--force`
**Context**：T116 需要一支「把 super_admin 角色發給某個帳號」的一次性腳本。風險：如果不小心對錯的帳號、或在已經有 super_admin 的環境重跑，會不知不覺疊加出多個 super_admin。
**Decision**：腳本在發現「該 role 已經有人持有」時，預設直接 `SystemExit`（拒絕執行），只有明確帶 `--force` 旗標才允許再加一個。腳本本身沒有 HTTP request context，所以這個操作在 `audit_logs` 裡的 `user_uuid` 會是 `NULL`（`app.current_user_id` 只由 `AuditContextMiddleware` 在真正的 HTTP 請求中設定，見 `app/core/context.py`）——這是預期行為，不是要修的缺陷。另外腳本刻意在每次呼叫內部建立自己的 engine/session（而不是像 `scripts/seed_rbac.py` 那樣用 module-level 單例），因為 async engine 的連線池會綁定建立當下的 event loop；跑在測試裡（每個測試各自一個新 event loop）時，module-level 單例會在第二個測試就撞見「connection attached to a different loop」。
**Consequences**：➕ 意外重跑不會靜默疊加管理員，且該行為有 `tests/test_bootstrap_admin.py` 直接釘住（含「無 verified contact」「非 force 拒絕」「force 允許」三種分支）。➖ 正常的第一次 bootstrap 之後,任何後續合法的第二個 super_admin 都需要人工加上 `--force`，這是刻意的摩擦。

#### ADR-035 Admin API 走 REST，不走 GraphQL
**Context**：T117 的「使用者列表 / 指派角色 / team member 管理」要放在哪一層？Phase 1/2 的寫入與讀取全部都掛在 GraphQL（`app/graphql/*/mutations.py`/`queries.py`）。
**Decision**：Admin API 獨立開一支 REST router（`app/api/v1/endpoints/admin.py`，掛在 `/api/v1/admin`），沿用既有 `rbac_test.py`/`users.py` 的 REST 慣例，不加進 GraphQL schema。三個寫入端點維持瘦身（ADR-014 的精神）：只解析 input、呼叫 use-case，兩個檢查點都在 use-case 內的 `require_scope` 完成；只有 `list_users` 這個純讀取端點在路由層用宣告式的 `dependencies=[security.has_permission(...)]`（checkpoint 1 only），因為 `user.view` 在目前 seed 裡沒有任何角色用非 all 的 scope,不需要 list 層過濾。
**未採用的替代方案**：把這幾個操作做成 GraphQL mutation/query,跟其他網域放在同一個 schema 裡。放棄理由：admin 操作（角色指派、team 成員異動）是維運性質而非產品功能面,獨立成一支專門的內部 REST 介面,之後要單獨收緊網路層存取（例如只允許內網呼叫）時邊界更清楚,不需要在共用的 GraphQL schema 裡额外做欄位級別的隱藏。
**Consequences**：➕ admin 操作與一般業務 GraphQL schema解耦,之後個別收緊存取邊界(如另掛 middleware 限制來源 IP)更直接。➖ 這是這個專案裡第一個「寫入動作用 REST 而非 GraphQL」的先例,如果之後還有更多 admin 類端點,要沿用這個 REST 慣例而不是跟著 Phase 1/2 的 GraphQL 慣例走,否則兩套模式會並存混淆。

#### ADR-036 `work_zone.view` 不進 `PUBLIC_PERMS`
**Context**：T119 要決定 Work Zone 的讀取要不要對匿名者公開，像 `station.view`/`ticket.view`（ADR-027）那樣。
**Decision**：`work_zone.view` 維持一般登入即可（非公開白名單），`app/graphql/work_zone/queries.py` 走 `check_permission`，匿名者得到 403。理由：Work Zone 邊界是 gov 內部行政資料（決定哪個團隊負責哪塊區域），不是像地圖站點/求助單那樣本來就要對外公開的救災資訊——沒有產品理由讓一般民眾查得到「這塊區域是哪個 NGO 在負責」。
**Consequences**：➕ 不用像 ADR-030 那樣事後修正——這次先確認清楚公開/非公開再動手，不必再走一次「先做錯再補 ADR」的循環。➖ 無；之後若真的要公開（例如做一個公開的「災區責任分工地圖」），是加入 `PUBLIC_PERMS` 的一行改動,不影響其他設計。

#### ADR-037 Work Zone 指派/移除 team 只做 checkpoint 1；指派為 idempotent
**Context**：T119「指派 team」這個動作要配多細的 scope 檢查？`work_zone.assign` 的效果對象其實有兩個（zone 和 team），不像其他 use-case 天然只有一個要 checkpoint 2 的 resource。
**Decision**：`app/services/work_zone/assign_team.py`/`remove_team.py` 只做 checkpoint 1（`require_scope(actor, Perm.ZONE_ASSIGN, db)`，不傳 `resource`）——現況所有持有 `work_zone.assign` 的角色（`gov_manager`/`super_admin`）都是 `all` scope,checkpoint 2 目前不會有實際效果,等真的需要「gov 只能指派自己轄下的 zone」這種更細的邊界時再加,不預先猜。指派本身做成 idempotent（`TeamZoneAssign` 已存在就直接回傳既有那筆,不重複插入、不噴 unique constraint 錯誤），對稱地，移除找不到現有指派時回傳明確的 `ValueError`（"This team is not assigned to this work zone"），而不是靜默成功——重複移除同一個東西應該讓呼叫者知道那個東西已經不在了。
另外，共用的 `validate_polygon()`（原本只給 `closure_area` 用）訊息裡硬編了 "Closure area" 字樣；沿用給 Work Zone 用之前先把它參數化成 `validate_polygon(geojson, *, entity="Closure area")`，讓 Work Zone 呼叫時能帶 `entity="Work zone"`，訊息才不會誤導（見 `app/services/geo_validation.py`）。
**Consequences**：➕ assign/remove 的錯誤語意都可預期（idempotent 成功 vs. 明確的「找不到」錯誤），不會有 unique constraint 500。➖ checkpoint 2 目前形同虛設（所有能指派的角色都是 all scope）——這是刻意的「先簡單，等真的需要再加」（YAGNI），不是遺漏。

#### ADR-038 `gov_manager`/`super_admin` 拿到完整 zone 權限（`all`）；`ngo_manager` 只拿 `work_zone.view`
**Context**：T119 的 seed 要決定誰能畫 zone、指派 team，誰只能看。
**Decision**：`gov_manager`：`ZONE_VIEW/MAKE/EDIT/ASSIGN` 全部 `all`（gov 協調全平台的 zone,不是只管自己團隊的——WorkZone 本身沒有 `team_uuid`/組織類型欄位可比對，用 `gov` scope 在這裡沒有意義，必須是 `all`）。`super_admin`：同樣全部 `all`（吸取 ADR-031 的教訓——這次一開始就把 super_admin 補齊，不留缺口等下個 Phase 才發現）。`ngo_manager`：只給 `ZONE_VIEW=all`（能看到自己被指派的 zone 邊界，但畫 zone / 換團隊是 gov 的職責，不是 NGO 自己能做的事）。
**Consequences**：➕ 權限矩陣跟「誰該做什麼」的業務語意一致；`super_admin` 這次沒有遺漏。➖ 無。

#### ADR-039 `UserRoleAssign` 不帶 `team_uuid` 欄位
> **狀態：被 `Spec/010-multi-team-membership` 的 ADR-073 反轉（2026-08-19）。** 本條的整個理由建立在
> 「`users.team_uuid` 是唯一事實來源」之上；該欄位已經移除，team 現在就住在授予列上
> （`user_role_assign.team_uuid`、`user_permission_assign.team_uuid`）。原本擔心的雙重事實來源不再存在，
> 因為只剩一份。授予列同時冗餘一個 `role_kind`，由複合 FK `(role_uuid, role_kind) → roles(uuid, kind)`
> 擔保它不會漂掉，好讓 CHECK 能跨表看到角色種類。（`role_kind` 後來又被 ADR-440 拿掉，改由 trigger 檢查。）
**Context**：本文件原稿 §2B 曾把 `UserRoleAssign` 設計成連 `team_uuid` 都存一份（`team_uuid: Mapped[str | None]`），Phase 0 落地時發現這會造成雙重事實來源。
**Decision**：`UserRoleAssign` 不帶 `team_uuid` 欄位；team 角色永遠透過 `users.team_uuid` 判定（ADR-019「一人一 team」的唯一事實來源）。實作見 `app/models/rbac.py:UserRoleAssign` docstring。
**Consequences**：➕ 不會有「使用者的 `team_uuid` 跟他某筆角色指派上存的 `team_uuid` 兜不起來」的資料漂移問題。➖ 無——一人一 team 本來就代表這欄位是多餘的。

#### ADR-040 `require_scope` 抽成 entrypoint-agnostic 共用函式
**Context**：ADR-013 要求「GraphQL/REST/AI/Batch 共用同一授權流程」，但 Phase 0 落地時兩檢查點邏輯原本寫死在 `app/graphql/context.py:check_permission` 裡，REST/未來的其他 entrypoint 沒辦法重用。
**Decision**：把檢查點1+2 的核心邏輯抽到 `app/services/authz.py:require_scope(actor, perm, db, *, resource=None, cache=None)`——不知道 GraphQL/Guest 是什麼，純粹「已認證的 actor + capability + 可選 resource」。`context.check_permission` 現在只處理 GraphQL 特有的 Guest/匿名分支，其餘委派給 `require_scope`；REST 的 admin API（Phase 3）、Work Zone 的 GraphQL use-case（Phase 4）都直接呼叫這個函式，不重新實作一次判斷邏輯。
**Consequences**：➕ ADR-013 從「原則」變成真的只有一處程式碼要維護；REST/GraphQL 的授權判斷不會因為兩邊各自實作而不小心分岔。➖ 無。

#### ADR-041 Use-case 收 `actor: User`（非 Optional），匿名擋在 resolver 層
**Context**：舊版 `check_permission` 內部偷偷用「呼叫 `get_current_user(token="")` 觸發例外」的方式處理「沒登入」——這個判斷混在授權檢查裡不明顯，且 use-case 若收到 `actor: User | None` 又忘記檢查，匿名呼叫會在存取 `actor.uuid` 時炸出 500，而不是乾淨的 401。
**Decision**：每個 use-case 的 `execute()` 簽名固定收 `actor: User`（非 Optional）。GraphQL 端在呼叫 use-case 之前，一律先呼叫 `app/graphql/context.py:require_authenticated(info)` 取得真正的 `User`——沒登入就在這裡乾淨拋 401，效果等同 REST 的 `Depends(get_current_user)`，但用在「context 裡沒有 user」而非「token 壞掉」這條路徑上。
**Consequences**：➕ use-case 內部永遠不用再判斷「actor 搞不好是 None」，型別上就排除了這個情況；401 統一在同一處產生，訊息/status code 跟既有的 token 驗證失敗完全一致。➖ 每個需要登入的 mutation resolver 開頭都要記得呼叫 `require_authenticated`——這是刻意的顯式呼叫，不是自動裝置，忘記呼叫會讓 `actor` 型別對不上（型別檢查會抓到，不會留到 runtime 才炸）。

#### ADR-042 `GenericRepository.add()`：非 commit 版 `create()`
**Context**：repo 收斂成 pure CRUD（ADR-015）之後，像「建立 station 順便建立 secondary_location」這種多步驟寫入，需要在同一個 transaction 裡跑完兩個 repo 呼叫再一次性 commit，但既有的 `create()` 每次呼叫都自動 commit，兩步就是兩次 commit，中間失敗會留下半套資料。
**Decision**：`GenericRepository` 新增 `add(db, *, obj_in)`——只 `db.add()` + `flush()`，不 commit，回傳的物件已有 PK 可用（給後續步驟接線），交易邊界交給呼叫端的 use-case 自己決定何時 `commit()`。原本的 `create()` 保留不變（單步驟、自動 commit），給不需要多步驟編排的呼叫端繼續用。
**Consequences**：➕ 多表寫入現在是真正原子的（見 `app/services/station/create.py`——station + secondary_location 一次 commit）。➖ 兩個方法並存，呼叫端要知道該用哪個——`add()` 用在「這是多步驟交易的其中一步」，`create()` 用在「這就是唯一一步」，命名上已經盡量區分。

#### ADR-043 修正 `review_station_suggestion` 的原子性 bug
**Context**：落地 Phase 1 時發現舊版 resolver 對「套用建議值到 target」和「把 suggestion 標記為已審核」各呼叫一次會自動 commit 的 repo 方法——等於兩次獨立 commit。如果第二次失敗（例如 DB 斷線），target 已經被改了，但 suggestion 還卡在 `pending`，下次還會被拿出來審一次，造成資料不一致。
**Decision**：`app/services/suggestion/review.py` 改成直接操作 ORM 物件屬性（`setattr(target, ...)`、`suggestion.status = ...`），最後只呼叫一次 `db.commit()`，兩件事現在真的在同一個 transaction 裡。
**Consequences**：➕ 修掉一個真實存在、會在生產環境造成資料不一致的原子性 bug。➖ 無——這純粹是 bug fix，沒有取捨。

#### ADR-044 Use-case 層直接 import `app/graphql/*` 底下的純函式
**Context**：`geojson_to_geom`/`geom_to_geojson`（`app/graphql/scalars.py`）、`coerce_and_validate`（`app/graphql/suggestions/fields.py`）這幾個函式沒有任何 strawberry 耦合，純粹是資料轉換/驗證邏輯，但物理位置放在 `app/graphql/` 底下。嚴格照 ADR-014「GraphQL 不直接依賴 Repository」的分層精神，use-case（`app/services/`）理論上不該 import `app/graphql/*` 的任何東西。
**Decision**：**不搬動這些檔案**，use-case 層繼續直接 import 它們（見 `app/services/station|ticket|closure_area|work_zone/*.py` 開頭的 `from app.graphql.scalars import geojson_to_geom`）。這是務實妥協，不是嚴格分層——這幾個函式本質上是與 GraphQL 無關的純函式，只是歷史上放錯資料夾；為了理論上的分層整潔而搬檔案、改一堆 import path，換不到實際的解耦收益（因為函式本身早就沒有 GraphQL 依賴了）。
**Consequences**：➕ 沒有為了理論上的分層整潔去動一堆檔案路徑，省下的工夫拿去做真正有行為差異的事。➖ 分層圖上看起來「services 依賴 graphql」，第一次看的人可能會誤以為是反向依賴的架構問題——這條 ADR 就是留給那個人看的解釋。之後如果這些函式真的長出 GraphQL 專屬邏輯（不只是純轉換），才是搬家的時機。

#### ADR-045 `in_scope()` 用 getattr 防禦式讀取；`created_by` 語意不同的資源用 adaptor 包一層
**Context**：checkpoint 2（`in_scope()`）要讀 `resource.created_by`/`.team_uuid`/`.geometry`，但不是每個會被 scope 檢查的資源都有這三個欄位（例如 `TicketTask` 沒有 `team_uuid`），而且不是每個資源的「own」語意都等於「我建立的」——`TaskAssignment` 的 `own` 其實是「我是被指派的人」（`actor_uuid`），不是 `created_by`。
**Decision**：`in_scope()`／`scope_filter()` 一律用 `getattr(resource, "attr", None)` 讀取，缺欄位就讓那個 scope 分支乾脆判定不符（回傳 `False`），不拋例外。對「own 語意不是 `created_by`」的資源（如 `TaskAssignment`），呼叫端不改 `in_scope()` 本身，而是包一層小 adaptor 把語意轉譯過去——`app/services/ticket/scope_target.py:as_scope_target(created_by)` 回傳一個 `SimpleNamespace(created_by=actor_uuid, team_uuid=None, geometry=None)`，讓 `in_scope()` 看到的永遠是同一種形狀。
**Consequences**：➕ scope 引擎本身完全不需要知道每種 resource 的實際型別/欄位名稱，新增一種資源只要回答「有沒有這三個欄位」「own 語意是什麼」兩個問題就能接上，不用改引擎程式碼。➖ 每個「own 語意特殊」的資源都要自己寫一個小 adaptor 函式——目前只有 `TaskAssignment` 需要，數量夠少，還不到需要通用化這個 adaptor 機制的程度。

#### ADR-046 Request-scoped 權限快取（`_rbac_cache`）
**Context**：一個 request 裡可能對同一個 actor 檢查好幾個不同的 capability（例如 GraphQL 一次查詢裡 `stations`+`closure_areas`+ 各欄位的 PII resolver 都要各自 `resolve_scope`）。若每次都重新查一次 `role∪team∪direct` 的完整 union，同一個 request 內會重複打好幾次一樣的 DB 查詢。
**Decision**：`resolve_scope(actor, perm, db, cache=None)` 接受一個外部傳入的 plain dict；有給就用 `actor.uuid` 當 key 快取「這個 actor 的完整 grant map」，同一個 request 內不管查幾個 capability，`user_repository.get_user_permissions` 最多只打一次。GraphQL context 在 `get_context()` 建立時放一個空 dict 進 `info.context["_rbac_cache"]`；REST 的 `PermissionChecker` 依賴則用 `security.py:_request_rbac_cache(request)`（用 `request.state` 存放，同一個 request 內共用同一份）。快取用 `actor.uuid` 當 key、不是全域單例——這樣同一個 request 內就算切換 actor（例如測試情境）也不會讓不同使用者的權限互相污染。
**Consequences**：➕ 每個 request 對 RBAC 的 DB 查詢次數有上限（每個出現過的 actor 最多一次 grant-map 查詢），不會隨著檢查的 capability 數量線性增加。➖ 快取只在單一 request 內有效（存在 `request.state`/GraphQL context，request 結束就丟棄）——故意設計成這麼短命，不做跨 request 快取，避免「使用者權限剛被改，但快取還是舊的」這種過期問題，用短生命週期換取不用處理快取失效。

#### ADR-047 Use-case 層收攏成扁平 service 風格，拿掉 Command dataclass（取代 ADR-016 的 vertical slice）
**Context**：Phase 1 原本照 ADR-016 把每個寫入動作拆成 `app/services/<domain>/<action>.py`（一動作一檔），每檔一個 `@dataclass Command` + `async def execute(cmd, *, actor, db)`。Review 時使用者指出:專案原本就有 service 層慣例（`app/services/auth_account.py`——扁平 module、多個 function、`db` 首位直接傳參），這套「資料夾 + 一動作一檔 + Command dataclass」等於**多引入一種風格**,讓人以為 use-case 是一層新的抽象、混淆架構。實際查證後確認:`station/create.py` 跟 `auth_account.py` **是同一層**（都住 `app/services/`、都被 resolver 呼叫、都編排 repo），差別只有「檔案組織方式」和「多包一個 Command dataclass」兩個純儀式,沒有實質抽象差異。
**Decision**：把 7 個 domain（station/ticket/closure_area/config/suggestion/work_zone/admin）從資料夾收攏成**單一扁平 module**（`app/services/station.py` 等），`execute(cmd)` 展開成具名函式（`create_station(db, *, actor, geometry, …)`），**移除所有 `Command` dataclass**，簽名對齊 `auth_account.py`（`db` 首位、`*`、其餘 keyword、回傳 model）。內部小依賴一併收攏:`ticket/scope_target.py`→`ticket.py` 私有 `_as_scope_target()`、`admin/errors.py`→`admin.py` 的例外類別。**唯一刻意保留不動的是「resolver 只做 parse→呼叫 service→map，授權+驗證留在 service」**——這條有實質資安理由（舊 resolver 把授權跟業務邏輯混在一起是真的會出漏洞的地方，ADR-014），不是風格問題,不因這次收攏而回退。
**取代關係**：本 ADR 取代 ADR-016「vertical slice / 一動作一檔」與 §6 的 `services/<domain>/<action>.py` 檔案佈局。ADR-013/014/015/022 的其餘精神（use-case 擁有 authz+validation+transaction、repo 純 CRUD、兩檢查點）**全部保留**,只有「怎麼切檔 + 要不要 Command」這一點改變。
**Consequences**：➕ service 層只有一種風格,跟既有 `auth_account.py` 一致,不再有兩套並存;檔案數大幅減少（例如 ticket 從 10 檔變 1 檔）;拿掉 Command 的樣板,resolver→service 的呼叫更直接。➖ 單一 module 行數變多（`ticket.py` 約 250 行,仍遠低於 800 行上限）;失去「一個 Command 當 GraphQL/REST/AI 共用輸入契約」的形式化,但目前只有 GraphQL/REST 兩個 entrypoint、且都是內部呼叫,這個契約的價值本來就沒被用到,屬 YAGNI。**行為零變更**——這是純風格重構,`pytest` 367/367 在重構前後皆全過。

#### ADR-048 授權不用 `resource.team_uuid`;view 一律公開;delegation 用 zone;PII 依角色遮罩
> **狀態:部分被 ADR-049 取代(2026-07-09)。** 本條 2026-07-08 定案時漏看了兩件事:①`Docs/rbac-permissions-design.md` + `Dashboard.md` 的角色其實是「功能 × 組織」兩軸,gov/ngo 是 team 不是 role;②Dashboard 的資料範圍是組織歸屬(`ALL_GOV`/`OWN_TEAM`),跟本條「丟掉 team/gov/ngo、只用 zone」直接衝突。**「view 一律公開」「PII 依角色遮罩」仍成立;但「丟掉 team/gov/ngo + 移除 team_uuid」的 scope 決定被 ADR-049 重新打開。** 下方 Decision/Blast Radius 以 ADR-049 為準。

**Context（review 推出來的三個核心觀察）**

1. **view 不該被 team_uuid scope,應是純 capability。** 現況 `station.view` 對所有角色已是 `all`(公開瀏覽),但 `ticket.view` 只有 `user`/`data_auditor`/`super_admin` 是 `all`,**`gov_manager=gov`、`ngo_manager=zone`**。gov/ngo 這種「按組織過濾 view」跟「看得到 = 有沒有 capability」的直覺相衝突。救災平台的 view 應該全平台透明(協調、找重複都需要看到全部),受限的只該是**改**和**PII**。

2. **`resource.team_uuid` 有兩種身份,現況把它們綁死了。**
   - (a) **授權邊界**:「這筆屬別 team → 你不能碰」——把資料分區當權限牆。
   - (b) **資料歸屬**:「這個 station 是 X 組織登記的」——純描述,給未來「列出我組織的資源」filter / 顯示 / 報表用。
   查證後確認:**`resource.team_uuid` 目前唯一的消費者就是 RBAC scope 引擎的 team/gov/ngo 分支**(`app/core/rbac_scopes.py` 的 `in_scope`/`scope_filter`)+ ticket PII resolver(也是呼叫 `in_scope`)。沒有任何非授權用途。`zone` scope 吃的是 `geometry`+`ST_Contains`,**不吃 `resource.team_uuid`**。所以真正的選擇不是「刪不刪欄位」,是「**要不要讓它參與授權**」。

3. **team_uuid 當授權牆處理「gov 劃分給 ngo」很差;zone 才是對的機制。** 固定 scope 模型(ADR-020)沒有 per-resource ACL——沒辦法「針對特定資源、授權給特定 NGO」。所以 team_uuid 授權下,gov 要把單交給 NGO 只能**轉移 `team_uuid`(改歸屬)**,而且會讓 gov 自己(若為 team/gov scope)失去存取。相對地 **zone(Phase 4 的 `TeamZoneAssign`)天生就是幹這個的**:gov 指派一塊 WorkZone 給 NGO → NGO 對「地理落在該區的單」自動拿 `zone` scope,**不動任何單的歸屬、gov 也不失去存取、可疊加**,且符合救災按地理分工的現實。

**確定項（不論最後選哪案都要修,類 ADR-030 的倒退 bug）**
`gov_manager`/`ngo_manager` 的 `ticket.view=gov/zone`,配合 gov/zone scope 對 `team_uuid IS NULL`(民眾建的單)判定不匹配,導致 **一個政府協調員登入後看得到的求助單,比一個匿名 guest 還少**(guest 靠 ADR-027 拿 `ticket.view=all`)。跟 ADR-030 是同一個病根,只是當時只修了 `user` 角色。→ `gov_manager`/`ngo_manager` 的 `ticket.view` 應改 `all`。

**Options（授權模型光譜）**
- **A1（最純）**:授權只留 `own`/`all`,team/gov/ngo **和 zone 全拿掉**;`resource.team_uuid` 整欄刪除;`WorkZone`/`TeamZoneAssign`/Phase 4 一併報廢。角色只靠 capability 區分。最簡單,但無任何 org/地理邊界,且「任何 NGO 志工能看全國受災者電話」的隱私疑慮。
- **A2（最貼原則,建議）**:team/gov/ngo 退出授權;`resource.team_uuid` **保留為純資料欄位**(供未來「我組織的資源」filter,不當權限牆);`zone`(地理,不吃 team_uuid)**保留**,作為「gov 劃分給 ngo」的 delegation 機制。授權 = capability + `own`(+ NGO 的 `zone`)。
- **A2 變體**:連 zone 都砍 → 等於「純 own/all 授權 + team_uuid 留當資料」,比 A1 少刪一個欄位、比 A2 少一個地理邊界。
- **PII 可獨立處理**:即使「改」放寬到 own/all,`ticket.view_pii` 仍可能值得用 `zone`(資料最小化——不讓每個 NGO 看全國受災者 PII)。這是唯一「地理 scope 有獨立隱私理由」的地方。

**Decision（2026-07-08 定案，走 A2-變體 + 角色化 PII 遮罩）**

原本兩個 Open Question 都拍了:①「gov 劃分給 ngo」的粒度 = **整片區域(zone)**,不是特定幾張單(per-resource ACL 不做);② gov 與 ngo = **同一場救災、協作透明**(劃分後兩邊都能改,additive)。據此:

1. **view 全公開**:`station.view`/`ticket.view` 對所有角色一律 `all`(含 `gov_manager`/`ngo_manager`——修掉「登入後看得比匿名 guest 少」的倒退 bug)。
2. **任何人可建 station**:`STATION_MAKE` 加進預設 `user` 角色——一般民眾也能建立(這推翻了我原本「只有 gov/ngo 能建」那個無根據的預設)。
3. **team/gov/ngo 三種 scope 退出授權,`resource.team_uuid` 整欄移除。** 授權 scope 收斂成 **`none`/`own`/`zone`/`all`** 四種。理由:改/PII 都不再按組織身份分,「我區域內有幾個 station」是幾何查詢(`ST_Contains`)、不吃 team_uuid,`created_by` 已記錄建立者——`resource.team_uuid` 無任何剩餘消費者。（`users.team_uuid` **保留**——那是 team 成員身份,zone 指派與 admin 都要用。）
4. **delegation = zone(additive)**:gov 畫 WorkZone 用 `TeamZoneAssign` 指派給 NGO → NGO 對「地理落在該區」的 station/ticket 拿 `zone` scope;gov 自己的 scope 照舊,兩邊 union 疊加,**不轉移任何歸屬**。
5. **PII = 依角色遮罩(P3,角色化)**:`ticket.view_pii` capability **保留且維持 scope 化**(`own`/`zone`/`all`),但「不在 scope 內」的呈現從**回 `null`(原 ADR-029)改成遮罩(masking)**——借用 PR #23 的遮罩字形(`王◯◯` / `j***@***.com` / `09*****678`)。判定**不是二元 guest/登入**,而是**逐角色**:guest 無 capability → 遮罩;`user`=own(看自己的單原值,別人的遮罩);`ngo_manager`=zone;`gov_manager`/`data_auditor`/`super_admin`=all。→ 本決定**部分取代 ADR-029**(改成 masking-on-deny)、**推翻 PR #23 的二元模型**(見下「與 PR #23 的關係」)。

**與 PR #23 的關係**：PR #23（OPEN,`feature/backend-briefing` 上）做的是「guest 遮罩、任何登入者看原值」的**二元**模型,跟本決定的**角色化**模型**互斥**——PR #23 不該按原樣 merge。採用方式:**移植它的遮罩工具函式(`app/graphql/masking.py`)**,但改由 `ticket.view_pii` 的 scope 檢查驅動(取代它的 `MaskForGuests` 二元 FieldExtension)。PR #23 的 H3 geospatial 改動與本 RBAC 決定無關,各走各的。

**Blast Radius（本決定的落地範圍）**：
- `app/core/rbac_scopes.py`:移除 `in_scope`/`scope_filter` 的 team/gov/ngo 分支;`Scope` enum 拔掉 `TEAM`/`GOV`/`NGO`(留 `none`/`own`/`zone`/`all`)。
- `app/models/geo.py`:移除 `BaseGeometry.team_uuid` + 新 migration `drop column`。
- `scripts/seed_rbac.py` + `tests/test_graphql/conftest.py`:`user` 加 `station.add`;`gov_manager`/`ngo_manager` 的 `ticket.view` 改 `all`;edit/delete 由 gov/team 改成 `own`+`zone`(NGO)或 `all`;PII 維持 own/zone/all。
- `app/graphql/tickets/types.py`:PII resolver 從「回 null」改成「回遮罩」,拔掉 `_team_uuid_raw`,改吃 geometry(for zone);新增/移植 `app/graphql/masking.py`。
- `app/services/station.py`/`ticket.py`/`closure_area.py`:建立時不再寫 `team_uuid`。
- 測試:`tests/test_graphql/test_team_scope.py`(team scope 案例)移除或改寫成 zone;`tests/test_rbac_scopes.py` 拔 team/gov/ngo、保留 zone;PII 測試從 null 斷言改成遮罩斷言。

#### ADR-049 角色改採「功能 × 組織」兩軸;scope 模型定案 = 乙(純地理);一災一 DB

> **部分被 ADR-285 取代**：站點不再由地理決定管轄，改為手動指派給單一 team（`stations.team_uuid`）；ticket/task 仍走 zone。

> **部分被 ADR-300 取代**：`data_auditor` 不再是純唯讀，持有 `station.review` 與 `station.revoke`（`all`）；其餘寫入能力照舊沒有。

> **部分被 ADR-462 取代**：Dashboard 現在有自己的權限 `analytics.view`。

> **部分被 ADR-464 取代**：民眾（平台 `user`）不再能建立站點，站點只在後台建立。

> **狀態:ACCEPTED 並已落地驗證（2026-07-09,`pytest` 367 passed、`ruff` 乾淨)。** 本條整合 2026-07-08/09 對照 `Docs/rbac-permissions-design.md`(v1.1)+ `Dashboard.md` §3~§7 後的修正,並取代 ADR-048 的 scope 部分。
>
> **落地內容**:`permissions.py` 移除 `DASHBOARD_*`;`rbac_scopes.py` 移除 `Scope.GOV`/`NGO`(留 none/own/team/zone/all,team 僅團隊管理用);`models/geo.py` + migration `2f9a1c7b6e04` drop `base_geometries.team_uuid`;`services/{station,ticket,closure_area}.py` 建立時不再寫 team_uuid;`seed_rbac.py` 角色重寫成 super_admin/data_auditor/user(平台)+ admin/member(團隊),廢除 gov_manager/ngo_manager;新增 `graphql/masking.py`(移植 PR #23 遮罩)+ `tickets/types.py` PII resolver 從 null 改遮罩(zone 判定改吃 geometry);測試:移除 `test_team_scope.py`(team-geo 已退場)、`test_rbac_scopes.py`/`test_authz.py` 的 team/gov/ngo 案例改 zone、`test_query_rbac.py` PII 斷言改遮罩、新增 `test_masking.py`。

**框住整個模型的前提:一場災難 = 一個新專案 = 一個獨立 DB,災後關閉**
跨災難的資料隔離**靠分部署(各自一個 DB)達成,不靠 RBAC**。所以:① RBAC 只需處理「單一災難內部」的授權;② schema **不需要** `disaster_id` 之類的租戶欄位;③ **不需要「看全國政府(ALL_GOV)」這種跨地理層級**——「災難指揮中心看這場全部」用「指派一塊涵蓋整個災區的 polygon」或給該角色 `all` 即可;④ seed **每次部署跑一次**;⑤ 生命週期短、拋棄式 → 不過度建治理機制。**這個前提正是「scope 選乙(純地理、無組織歸屬層)剛好夠、沒有缺點」的根據。**

**Context(關鍵認知修正)**
1. **角色是「功能 × 組織」兩軸,我當初把它們揉成一個。** `gov_manager`/`ngo_manager` 是錯的——那是「功能(Admin/Member)× 組織(gov/ngo)」。`Dashboard.md` §3 的 6 個「platform role」拆開就是:`Super Admin`/`Data Auditor`(平台級、org-agnostic 功能)+ `Admin`/`Member`(§4 團隊階層功能)× `team.type`(gov/ngo/無)。
2. **schema/引擎本來就支援兩軸**,所以角色拆解**幾乎純 seed**:`user_role_assign→role`(功能)、`users.team_uuid→team.type`(組織)早就分開,`in_scope` 的 gov/ngo 分支本來就是 `actor.type == resource.type`(相對於當事人、gov/ngo 邏輯相同)。當初填 `gov_manager` 角色是**seed 訂錯,不是結構錯**。
3. **gov ≠ ngo 有一項功能差異**:只有 gov 能 `work_zone.add`/`work_zone.assign`(政府劃定責任區、指派給 NGO 的職權)。→ 這條能力綁 `team.type==gov`(seed 只發給 gov 側)。
4. **Dashboard 沒有自己的權限**:它是把 ticket/station/物資/志工等模組「彙總」出來的視圖,可見範圍**繼承自來源模組的 scope**,不該有獨立 `dashboard.view`/`export`。→ 從目錄移除 `DASHBOARD_*`。同理 `map.view`(看圖是彙總)可能該拆成「看圖=衍生 / 封路=真實資源」。
5. **無 `ANY_TEAM`**(Dashboard §6 有,但不採用)。

**Decision — 角色模型(ACCEPTED,純 seed,不動結構)**
- 功能角色 = `super_admin`、`data_auditor`(平台級)+ `admin`、`member`(團隊階層);**廢除 `gov_manager`/`ngo_manager`**。
- 組織 = `users.team_uuid → team.type ∈ {gov, ngo}`;「政府協調員」= role `admin` + gov team。
- gov 專屬:`work_zone.add`/`assign` 只發給 gov 側(seed)。
- 其餘 seed 訂正:`ticket.view` 一律 `all`(修 gov/ngo 看得比 guest 少);`user` 加 `station.add`(任何人可建站);`data_auditor` **拿掉 `station.review`**(稽核員只讀,ADR 與 `Docs` §2.4 一致);`data_auditor` 加 `audit.view`(但看 log 端點尚未實作)。
- `DASHBOARD_*` 從 `permissions.py` 目錄移除(衍生視圖無獨立權限)。

**Decision — scope 資料範圍模型 = 乙(純地理,ACCEPTED)**
- **scope 全集收斂成 `none` / `own` / `zone` / `all`**;`team` 僅保留給「團隊管理員管自己 team 成員」(`team.member.manage=team`,對 Team 實體、不碰 geo 資源)。**移除 `Scope.GOV` / `Scope.NGO`。**
- **管轄權由地理決定,不由歸屬**:一筆 geo 資源能不能被某 team 的人 edit / 看 PII,看它的座標是否落在該 team 被指派的 WorkZone polygon 內(`ST_Contains`)。**`resource.team_uuid` 整欄移除(migration drop column)**;`users.team_uuid` 保留(成員身份、zone 指派要用)。
- **gov→ngo 委派 = 巢狀 polygon**:ngo 的 polygon 嵌在 gov 的 polygon 內,同一點同時命中兩者 → 兩邊都能改,不轉移任何歸屬(附錄:走一遍實例見對話紀錄)。
- **建立權與 team_uuid 完全脫鉤**:`station.add`/`ticket.add` 是純 capability(checkpoint 1),任何人有能力就能建;建立時**不再寫 team_uuid**。
- **zone 指派階層採「先信任」不硬擋**:`work_zone.assign` 目前 scope=all,持有者(super_admin + gov admin,ngo admin 因共用 `admin` 角色也技術上拿得到)能指派任何 polygon 給任何 team;**不加 team.type=gov 硬牆**。萬一濫用,最壞是「某 team 被錯誤授予/移除某區 zone 存取」或「gov 自我擴大地理範圍」——但**碰不到大眾(view 已公開、PII 逐角色遮罩)、不刪資料、不提權到 super_admin、`team_zone_assign` 全程進 audit log、完全可逆**。硬牆(檢查目標 team.type + 子 polygon 是否在自己轄區內)列為之後可加的一層,不擋本輪。

**取代關係**：ADR-048 的「view 一律公開」「PII 依角色遮罩」**維持**;其「丟掉 team/gov/ngo + 移除 team_uuid」**由本條正式定案採用**(乙)。ADR-030(view own→all)被「view 一律 all」涵蓋。

**PII 落地補充(承 ADR-029/048,不再是 null)**:`ticket.view_pii` 維持 scope 化(own/zone/all);不在 scope 內 → **回遮罩**(移植 PR #23 的 masking 字形:`王◯◯`/`j***@***.com`/`09*****678`),不是 null。判定逐角色:guest→遮罩、user→own、team admin/member→zone、data_auditor/super_admin→all。zone 判定吃 `resource.geometry`(不再吃 team_uuid)。

**seed 角色矩陣（本輪落地採用；member/admin 的 own vs zone 切分為落地時的判斷,可調）**:
- `super_admin`(平台):全部 `all`。
- `data_auditor`(平台):唯讀——map/station/ticket `view`、`ticket.view_pii`、`user.view`、`audit.view` 皆 `all`;**無** edit/make/review。
- `user`(平台,預設民眾):view 全 `all`;`station.add`/`ticket.add`=all;`station.edit/delete`、`ticket.edit/delete`、`ticket.view_pii`、`ticket.assign` 皆 `own`。
- `admin`(團隊,協調者):view 全 `all`;make=all;`station/ticket .edit/delete`、`ticket.assign/review`、`station.review`、`ticket.view_pii` 皆 `zone`;`team.view`/`team.member.manage`=team;`work_zone.view/make/assign`=all。
- `member`(團隊,現場):view 全 `all`;make=all;`edit`、`ticket.view_pii`=zone;`delete`、`ticket.assign`=own;**無** team 管理、**無** work_zone。

**落地分類(給你估工)**
- **純 seed(便宜、無 migration、低風險)**:角色拆兩軸、gov-only zone、view=all、任何人建站、稽核員拿掉 review、加 audit.view 的 grant。
- **動結構(要 code / 可能 migration)**:① **PII 角色化遮罩**(移植 masking 函式 + resolver `null→遮罩`)——**不論 scope 選哪案都要做**;② **scope 模型**——選乙才砍欄位/migration,選甲/丙 team_uuid 留著、結構幾乎不動;③ `DASHBOARD_*` 移除目錄(小);④ map.view 拆(小,可選)。
- **另立新功能(非本輪)**:多角色放寬(`assign_role` use-case)、audit 檢視端點、志工/物資/公告模組——都是建功能,不只權限。

#### ADR-050 Capability↔現有程式碼一致性稽核;補齊三個對稱缺口;軟刪政策
> **狀態:ACCEPTED 並已落地(2026-07-09,`pytest` 371 passed、`ruff` 乾淨)。** 收斂範圍:只把 RBAC 定義/權限接進**現有程式碼**,不建新模組。

**稽核結果(code ↔ seed 交叉比對)**
- **A. 現有程式碼檢查了、但沒角色被授權 = 空**——沒有「現有功能沒人能用」的破洞;service 層每個寫入動作查的 Perm **全對**。
- **刪除死碼 `app/graphql/queries.py`**:與已刪的 `graphql/mutations.py` 同類——定義了 `GeoQuery`/… 同名 class 但 schema.py 從子模組 import,**零引用**,且是 Phase 2 前的舊版(resolver 無權限檢查)。留著有「被誤接、繞過 read 檢查」的風險。

**補齊三個功能對稱缺口(權限已發、但現有 code 缺對應動作)**
- `delete_ticket`(GraphQL mutation + `services/ticket.py`,查 `TICKET_DELETE`)——station 有 delete、ticket 卻沒有的不對稱。
- `delete_closure_area`(+ `services/closure_area.py`,查 `MAP_DELETE`)——封路原本只有 create/update。
- `review_ticket`(+ `services/ticket.py`,查 **`TICKET_REVIEW`**)——把「改 `verification_status`(審核)」從 `update_ticket`(`TICKET_EDIT`)**拆出來**,成為獨立的 review 閘門,對齊 spec 的 REVIEW 語意。`update_ticket` 不再碰 verification_status。

**軟刪政策(承 `TimestampMixin.delete_at`)**
- **Entity(資料)一律軟刪**:`delete_ticket`/`delete_closure_area` 用 `soft_delete()`(set `delete_at`),與既有 `delete_station` 一致——救災資料永不真的丟,只從 active 查詢隱藏;audit trigger 另有完整記錄。
- **junction 關聯(`UserRoleAssign`/`TeamZoneAssign`/`TaskAssignment`)一律硬刪(2026-07-09 定案)**:
  - `UserRoleAssign`/`TeamZoneAssign` 是**授權關聯**——移除角色/移除 zone 是**撤權**,軟刪會讓「撤了卻殘留」(只要有一支授權查詢忘濾 `delete_at`)= 資安反模式。
  - `TaskAssignment`(志工↔任務)也硬刪——「取消指派」就該是**直接斷開**,不留半死不活的關聯。
  - **歷史不靠軟刪保留,靠 audit trigger**:三張表都在 `AUDITED_TABLES`(已驗證),每次硬刪都寫進 append-only 的 `audit_logs`(含 `old_values`),所以「誰曾被指派/曾有什麼角色/曾管哪塊 zone」查得到,不會遺失。→ **junction 不需要 `delete_at`,不需要 migration。**

**未做/已決定留著**:「純超前定義」的 capability(`AUDIT_VIEW`/`USER_MAKE/EDIT/DELETE`/`RBAC_EDIT`/`TEAM_VIEW`/`FIELD_MAKE/DELETE` + 目錄佔位 `AI_DUP_*`/`ANN_*`/`PREDEP_*`/`TEAM_EDIT`/`TICKET_EXPORT`)**留著不修剪**(ahead-of-feature 慣例,2026-07-09 定案),等對應功能實作時才會被 enforcement 接上。

---

## 2. 資料模型（新 schema）

### 2A. 移除（ADR-026）
`Group` / `Policy` / `PolicyGroupAssign` / `PolicyUserAssign` / `UserGroupAssign`（`app/models/auth.py:26-72`）。

### 2B. 新增（`app/models/rbac.py` + `app/models/team.py`）
```python
# --- team.py ---
class Team(Base, UUIDPKMixin, TimestampMixin):
    __tablename__ = "teams"
    name: Mapped[str] = mapped_column(String(100))
    type: Mapped[str] = mapped_column(String(10))      # "gov" | "ngo"   ← 支援 gov/ngo scope
    status: Mapped[str] = mapped_column(String(20), default="active")

class WorkZone(Base, UUIDPKMixin, TimestampMixin):
    __tablename__ = "work_zones"
    name: Mapped[str] = mapped_column(String(100))
    geometry = mapped_column(Geometry("MULTIPOLYGON", srid=4326))  # gov 畫的 polygon
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.uuid"))

class TeamZoneAssign(Base, UUIDPKMixin):                # gov 指派 zone 給 team
    __tablename__ = "team_zone_assign"
    __table_args__ = (UniqueConstraint("team_uuid", "zone_uuid", name="uq_team_zone"),)
    team_uuid: Mapped[str] = mapped_column(ForeignKey("teams.uuid"), index=True)
    zone_uuid: Mapped[str] = mapped_column(ForeignKey("work_zones.uuid"), index=True)

# --- rbac.py ---
class Role(Base, UUIDPKMixin):
    """定義全域共用；team 綁在指派(user_role_assign)，不綁 role 本身。"""
    __tablename__ = "roles"
    name: Mapped[str] = mapped_column(String(50), unique=True)
    kind: Mapped[str] = mapped_column(String(10))      # "platform" | "team"

class Permission(Base, UUIDPKMixin):
    __tablename__ = "permissions"
    key: Mapped[str] = mapped_column(String(80), unique=True, index=True)  # "ticket.review"
    description: Mapped[str | None] = mapped_column(String(255))

class RolePermissionAssign(Base, UUIDPKMixin):
    """★ scope 綁這裡（不綁 permission）→ 同 permission 不同 role 可有不同 scope。"""
    __tablename__ = "role_permission_assign"
    __table_args__ = (UniqueConstraint("role_uuid", "permission_uuid", name="uq_role_perm"),)
    role_uuid: Mapped[str] = mapped_column(ForeignKey("roles.uuid"), index=True)
    permission_uuid: Mapped[str] = mapped_column(ForeignKey("permissions.uuid"), index=True)
    scope: Mapped[str] = mapped_column(String(10), default="none")   # none/own/team/gov/ngo/zone/all

class UserRoleAssign(Base, UUIDPKMixin):
    """一人最多一 platform role + 一 team role；team role 這裡帶 team_uuid。"""
    __tablename__ = "user_role_assign"
    __table_args__ = (UniqueConstraint("user_uuid", "role_uuid", name="uq_user_role"),)
    user_uuid: Mapped[str] = mapped_column(ForeignKey("users.uuid"), index=True)
    role_uuid: Mapped[str] = mapped_column(ForeignKey("roles.uuid"))
    team_uuid: Mapped[str | None] = mapped_column(ForeignKey("teams.uuid"), nullable=True)  # team role 才有

class UserPermissionAssign(Base, UUIDPKMixin):
    """例外直接 grant，additive（無 effect 欄，ADR-018）。"""
    __tablename__ = "user_permission_assign"
    user_uuid: Mapped[str] = mapped_column(ForeignKey("users.uuid"), index=True)
    permission_uuid: Mapped[str] = mapped_column(ForeignKey("permissions.uuid"))
    scope: Mapped[str] = mapped_column(String(10), default="none")
```

### 2C. 變更既有
```python
# users (auth.py): 加單一 team_uuid（一人一 team, ADR-019）
#   ⚠️ 已於 010/ADR-073 移除（alembic 90c93167fa66）。team 改由授予列攜帶，見 user_role_assign.team_uuid。
team_uuid: Mapped[str | None] = mapped_column(ForeignKey("teams.uuid"), nullable=True, index=True)

# base_geometries (base.py 的 BaseGeometry / geo.py): 加 team_uuid（team/gov/ngo scope 的資源歸屬）
#   建立時 = 建立者的 team_uuid（denormalize，省 join）。tickets/stations/closure_areas 都繼承到。
team_uuid: Mapped[str | None] = mapped_column(ForeignKey("teams.uuid"), nullable=True, index=True)
#   註：zone scope 用既有 geometry（srid=4326）做 point-in-polygon，不需 resource 存 zone。
```

---

## 3. Permission-key 目錄（`app/core/permissions.py`）

命名 `<capability>.<action>`（ADR-012），**單一事實來源**＝以 C 版「11 模組 × Operation Code」推導。⚙️ 可調。`FILTER/REFRESH/RESET` 屬前端 UI，不列權限。

```python
class Perm(StrEnum):
    # Dashboard
    DASHBOARD_VIEW="dashboard.view"; DASHBOARD_EXPORT="dashboard.export"
    # Ticket（PII 拆開：view != view_pii）
    TICKET_VIEW="ticket.view"; TICKET_VIEW_PII="ticket.view_pii"; TICKET_MAKE="ticket.add"
    TICKET_EDIT="ticket.edit"; TICKET_DELETE="ticket.delete"; TICKET_ASSIGN="ticket.assign"
    TICKET_REVIEW="ticket.review"; TICKET_EXPORT="ticket.export"
    # Resource Station
    STATION_VIEW="station.view"; STATION_MAKE="station.add"; STATION_EDIT="station.edit"
    STATION_DELETE="station.delete"; STATION_REVIEW="station.review"
    # Interactive Map（圖磚/封閉區/公開讀）
    MAP_VIEW="map.view"; MAP_MAKE="map.add"; MAP_EDIT="map.edit"; MAP_DELETE="map.delete"
    # AI Duplicate Review
    AI_DUP_VIEW="ai_duplicate.view"; AI_DUP_REVIEW="ai_duplicate.review"
    # User Management
    USER_VIEW="user.view"; USER_MAKE="user.add"; USER_EDIT="user.edit"; USER_DELETE="user.delete"
    # Team Management（MEMBER op）
    TEAM_VIEW="team.view"; TEAM_EDIT="team.edit"; TEAM_MEMBER_MANAGE="team.member.manage"
    # Dynamic Fields
    FIELD_VIEW="dynamic_field.view"; FIELD_MAKE="dynamic_field.add"
    FIELD_EDIT="dynamic_field.edit"; FIELD_DELETE="dynamic_field.delete"
    # Emergency Announcement（PUBLISH op）
    ANN_VIEW="announcement.view"; ANN_PUBLISH="announcement.publish"
    ANN_EDIT="announcement.edit"; ANN_DELETE="announcement.delete"
    # Pre-Departure Notice
    PREDEP_VIEW="pre_departure.view"; PREDEP_PUBLISH="pre_departure.publish"; PREDEP_EDIT="pre_departure.edit"
    # Audit Log
    AUDIT_VIEW="audit.view"
    # RBAC 自身（Super Admin）
    RBAC_ASSIGN="rbac.assign"; RBAC_EDIT="rbac.edit"

PUBLIC_PERMS = {Perm.MAP_VIEW, Perm.ANN_VIEW}   # ADR-025 唯讀公開白名單（Guest 可）
```
seed 驗證：`role_permission_assign` 用到的 key 必須 ∈ `Perm`；key 只放已存在或下一個要做的模組。

---

## 4. Scope 引擎（`app/core/rbac_scopes.py`）

```python
class Scope(StrEnum):
    NONE="none"; OWN="own"; TEAM="team"; GOV="gov"; NGO="ngo"; ZONE="zone"; ALL="all"

WIDTH = {Scope.NONE:0, Scope.OWN:1, Scope.TEAM:2, Scope.ZONE:3, Scope.GOV:4, Scope.NGO:4, Scope.ALL:5}
def widest(scopes): return max(scopes, key=lambda s: WIDTH[s], default=Scope.NONE)  # ADR-021 最寬勝

# 檢查點2：拿到 resource 後判定。回傳 True/False；False 由呼叫端決定 403/404（見 §5）
async def in_scope(scope, *, actor, resource, db) -> bool:
    if scope == Scope.ALL:  return True
    if scope == Scope.OWN:  return resource.created_by == actor.uuid
    if scope == Scope.TEAM: return resource.team_uuid is not None and resource.team_uuid == actor.team_uuid
    if scope in (Scope.GOV, Scope.NGO):
        return resource.team is not None and resource.team.type == actor.team.type   # 同型別
    if scope == Scope.ZONE:  # ticket.geom ∈ actor.team 被指派 zones（point-in-polygon）
        return await db.scalar(
            select(func.count()).select_from(WorkZone)
            .join(TeamZoneAssign, TeamZoneAssign.zone_uuid == WorkZone.uuid)
            .where(TeamZoneAssign.team_uuid == actor.team_uuid,
                   func.ST_Contains(WorkZone.geometry, resource.geometry))
        ) > 0
    return False
# ⚙️ team/zone/gov 交錯 precedence（「本 team 但不在其 zone」）落地精修。
```

---

## 5. 權限解析 pipeline（`app/core/security.py` 重寫 PermissionChecker；`app/graphql/context.py` 重寫 check_permission）

```
# 檢查點1（load 前）：有無 capability？→ 回傳該 capability 的最寬 scope，或 403
def resolve_scope(actor, perm_key, db) -> Scope:
    grants = union(
        role_permission_assign for role in actor.platform_role + actor.team_role,   # ADR-019
        user_permission_assign for actor,                                            # 直接 grant
    ) filtered by permission.key == perm_key
    if grants is empty: raise HTTP 403           # ADR-023 無 capability
    return widest(g.scope for g in grants)       # ADR-018 union / ADR-021 最寬勝
    # request-scoped cache（存 graphql context / request.state），一 request 一次查

# 檢查點2（load 後）：資源歸屬
async def check_object(scope, actor, resource, db):
    if scope == Scope.ALL: return
    ok = await in_scope(scope, actor=actor, resource=resource, db=db)
    if not ok:
        # ADR-023：有 capability 但跨 team/zone → 404（不洩漏存在）
        raise HTTP 404
# 註：純寫入無既有 resource（create）只跑檢查點1。edit/delete/review 一定跑檢查點2（修 H1）。
```
GraphQL context（ADR-025）：無 token → actor=Guest；Guest 只有 `PUBLIC_PERMS`，其餘 perm → 403。

---

## 6. Use-case 架構（ADR-013/014/015/022）

> **⚠️ 本節的「一動作一檔 + Command dataclass」佈局已被 ADR-047 取代。** 實際落地是扁平風格：
> ```
> services/
>   station.py    # create_station / update_station / delete_station / create_station_property / ...
>   ticket.py     # create_ticket / update_ticket / assign_task_actor / ...
>   closure_area.py  config.py  suggestion.py  work_zone.py  admin.py
> ```
> 每個是具名 `async def <verb>_<noun>(db, *, actor, …)` 函式（對齊 `auth_account.py`），**無 `Command` dataclass、無 `execute()`**。下面保留原稿的一動作一檔 pseudocode 作為「當初的設計意圖」紀錄,但檔案佈局以 ADR-047 為準。

**（原稿）檔案佈局**（只寫入動作）：`app/services/<domain>/<action>.py`
```
services/
  station/ create.py update.py delete.py review.py
  ticket/  create.py update.py delete.py review.py assign.py
  announcement/ publish.py ...
```
**Use-case 骨架（pseudocode）**：
```python
async def execute(cmd: CreateStationCommand, actor: User, db) -> Station:
    scope = resolve_scope(actor, Perm.STATION_MAKE, db)   # 檢查點1（create 免檢查點2）
    validate_point(cmd.geometry)                          # 驗證（從 resolver 搬來）
    station = await station_repo.create(db, {             # repo = pure CRUD
        **cmd.to_row(), "created_by": actor.uuid, "team_uuid": actor.team_uuid,
    })
    if cmd.secondary_location:                            # ADR-015 兩表編排搬上 use-case
        await secondary_location_repo.create(db, station.uuid, cmd.secondary_location)
    await db.commit()                                     # use-case 擁有 transaction
    return station                                        # audit 由 DB trigger 自動記
```
**update 型（含檢查點2）**：
```python
async def execute(cmd: UpdateStationCommand, actor, db):
    scope = resolve_scope(actor, Perm.STATION_EDIT, db)  # 檢查點1
    station = await station_repo.get_active(db, cmd.uuid) or raise 404
    await check_object(scope, actor, station, db)        # 檢查點2 → 跨 team 404
    await station_repo.update(db, station, cmd.changed_fields())
    await db.commit()
```
**repo pure CRUD（ADR-015）**：把 `geo_repository.py:22 create_with_secondary_location` 拆成 `station_repo.create` + `secondary_location_repo.create`，編排移到 use-case。
**GraphQL thin resolver（ADR-014）前→後**：
```python
# 前（現在 geo/mutations.py:55-84）：check_permission + validate + map + repo 全在 resolver
# 後：
@strawberry.mutation
async def create_station(self, info, input) -> StationType:
    cmd = CreateStationCommand.from_input(input)
    station = await station_create.execute(cmd, actor=info.context["user"], db=info.context["db"])
    return StationType.from_model(station)
```

---

## 7. Enforcement rollout
- **預設 deny**（ADR-025）：`context.py` 無 token → Guest；移除「無 token 放行」預設。
- **公開白名單**：`map.view` / `announcement.view` 允許 Guest。
- **GraphQL query 補 read 檢查**（現最大洞）：`tickets/queries.py`、`geo/queries.py`、`config/queries.py`、`announcements/queries.py` 每個 resolver 先 `resolve_scope(actor, <X>.view)`，依 scope 過濾（own→加 created_by filter；team→加 team_uuid filter；zone→空間 filter）。
- **PII 拆欄**：ticket `contact_*` 改 field resolver，檢查 `ticket.view_pii`；無權回 None。
- **REST**：`app/api/v1/endpoints/*` 業務端點掛檢查點1（`dependencies=[]`）；需 own/team 過濾者注入 scope 參數。

---

## 8. Audit 整合（ADR-024）
- **注入 actor**：在 `get_db()`（`security.py:166`）或 middleware，取到 current_user 後對該連線 `SET LOCAL app.current_user_id = :uuid`（＋`app.client_ip`）。GraphQL 走 `context.py` 的 db。
- **更新 `AUDITED_TABLES`**（`app/db/triggers.py:4`）：加 `teams, work_zones, team_zone_assign, roles, permissions, role_permission_assign, user_role_assign, user_permission_assign`；移除舊 `groups, policies, policy_*`。

---

## 9. Bootstrap + Migration
- **Alembic migration**：drop 舊 5 表；create 新 8 表；alter users/base_geometries 加 `team_uuid`。零使用者 → 無 backfill。
- **seed 重寫**（`scripts/seed_rbac.py`）：建 `permissions`(所有 Perm)、`roles`(平台：super_admin/data_auditor/gov_manager/ngo_manager/user；team：admin/member/guest)、`role_permission_assign`(角色×perm×scope，對 C 版矩陣)。idempotent upsert。
- **bootstrap super_admin**（`scripts/bootstrap_admin.py`）：指定 email → 指派 super_admin platform role；僅在尚無 super_admin 或 --force 時；寫 audit。

---

## 10. Blast Radius（當前檔案 → 要改什麼）

| 檔案 | 動作 | 改什麼 |
|---|---|---|
| `app/models/auth.py:26-72` | ✂️ 刪 | Group/Policy/PolicyGroupAssign/PolicyUserAssign/UserGroupAssign |
| `app/models/auth.py` (User) | ✏️ 改 | User 加 `team_uuid`；移除 groups/policies relationship |
| `app/models/rbac.py` | ➕ 新 | Role/Permission/RolePermissionAssign/UserRoleAssign/UserPermissionAssign |
| `app/models/team.py` | ➕ 新 | Team/WorkZone/TeamZoneAssign |
| `app/models/geo.py` (BaseGeometry) | ✏️ 改 | 加 `team_uuid`（tickets/stations/closure 繼承） |
| `app/models/__init__.py` | ✏️ 改 | import 新 model |
| `app/core/permissions.py` | ➕ 新 | `Perm` StrEnum + `PUBLIC_PERMS` |
| `app/core/rbac_scopes.py` | ➕ 新 | `Scope` + `widest` + `in_scope` |
| `app/core/security.py:202-238` | ✏️ 重寫 | PermissionChecker → `resolve_scope`（capability+union+最寬勝）；刪 suffix 比對 |
| `app/core/security.py:166` | ✏️ 改 | `get_db` 注入 `app.current_user_id` |
| `app/graphql/context.py:34-66` | ✏️ 重寫 | `check_permission` → 檢查點1/2 拆開；Guest 預設 deny |
| `app/repositories/auth_repository.py:29` | ✏️ 重寫 | `get_user_permissions` → 查 role/permission/直接 grant union |
| `app/repositories/geo_repository.py:22` | ✏️ 改 | 拆 `create_with_secondary_location` → pure CRUD |
| `app/services/**` | ➕ 新 | 各寫入動作 use-case |
| `app/graphql/*/mutations.py` | ✏️ 改 | 全部瘦身成呼叫 use-case（geo/tickets/config/announcements/suggestions） |
| `app/graphql/*/queries.py` | ✏️ 改 | 每 resolver 補 read 檢查 + scope 過濾 |
| `app/graphql/tickets/types.py` | ✏️ 改 | `contact_*` 改 field resolver + `ticket.view_pii` |
| `app/graphql/mutations.py` | ✂️ 刪 | 死碼（H2） |
| `scripts/seed_rbac.py` | ✏️ 重寫 | permissions/roles/role_permission_assign seed |
| `scripts/bootstrap_admin.py` | ➕ 新 | bootstrap super_admin |
| `app/db/triggers.py:4` | ✏️ 改 | 更新 `AUDITED_TABLES` |
| `app/api/v1/endpoints/rbac_test.py` + `api.py:16` | ✏️ 改 | 限 dev-only（M1） |
| `alembic/versions/xxxx.py` | ➕ 新 | drop 舊表 / create 新表 / alter team_uuid |

---

## 11. TASK 清單（分階段，可勾選）

### Phase 0：模型與引擎（阻塞後續）
- [x] **T101** 新 model：`team.py`(Team/WorkZone/TeamZoneAssign)、`rbac.py`(Role/Permission/RolePermissionAssign/UserRoleAssign/UserPermissionAssign)；User+`team_uuid`；BaseGeometry+`team_uuid`
- [x] **T102** `app/core/permissions.py` `Perm` StrEnum + `PUBLIC_PERMS`
- [x] **T103** `app/core/rbac_scopes.py` `Scope`+`widest`+`in_scope`（含 zone `ST_Contains`）
- [x] **T104** 重寫 `auth_repository.get_user_permissions` → union(role∪team∪direct)，request-scoped cache
- [x] **T105** 重寫 `security.PermissionChecker`→`resolve_scope`（刪 suffix 比對）；`context.check_permission`→檢查點1/2
- [x] **T106** Alembic migration：drop 舊 5 表 + create 新 8 表 + alter team_uuid
- [x] **T107** 重寫 `seed_rbac.py`（permissions/roles/scope 矩陣，對 C 版）＋ key∈Perm 驗證

### Phase 1：Use-case 化寫入動作
- [x] **T108** `station` use-cases（create/update/delete/review）＋ 拆 `create_with_secondary_location`
- [x] **T109** `ticket` use-cases（create/update/delete/review/assign）
- [x] **T110** `announcement`/`suggestion`/`config` 寫入 use-cases
- [x] **T111** 各 `*/mutations.py` 瘦身呼叫 use-case；刪死碼 `graphql/mutations.py`

### Phase 2：讀取面與 PII
- [x] **T112** GraphQL query 補 read 檢查 + scope 過濾（tickets/geo/config/announcements）
- [x] **T113** ticket `contact_*` field resolver + `ticket.view_pii`
- [x] **T114** 預設 deny + Guest 公開白名單（context）

### Phase 3：Audit / Admin / Bootstrap
- [x] **T115** `get_db` 注入 `app.current_user_id`；更新 `AUDITED_TABLES`
- [x] **T116** `bootstrap_admin.py` + 第一個 super_admin
- [x] **T117** admin API（user 列表 / 指派 role / team member manage）＋防刪最後 super_admin
- [x] **T118** `rbac_test` 限 dev-only（M1）

### Phase 4：地理（Work Zone）
- [x] **T119** gov 畫 zone（create/update work_zones）+ 指派 team（team_zone_assign）use-cases/API
- [x] **T120** ticket create 時設 `team_uuid`；zone scope e2e 驗證（本 zone 通過、跨 zone 404）

### 測試（每 Phase 併行）
- [ ] 單元：`in_scope` 每 scope、`widest`、union 合併、Guest deny、403/404 分流
- [ ] 整合：各角色×模組權限矩陣、跨 team 404、zone point-in-polygon、PII 遮蔽、seed idempotent

---

## RBAC v1 — Code Review 修正（2026-07-10）

#### ADR-051 `require_scope(resource=None)` = 刻意跳過 checkpoint 2；「先撈物件再當 resource」的 use-case 必須自己擋 None
> **狀態:ACCEPTED（2026-07-10,code review 發現）。**

**Context**：`app/services/authz.py:require_scope` 的 checkpoint 2 是條件式的——`needs_checkpoint_2 = resource is not None and scope != Scope.ALL`。也就是說 **`resource=None` 會讓它退化成「只驗 capability(checkpoint 1)」**。這是刻意設計:`create_*` 這種「新物件、無前主」的情境本來就只需要 checkpoint 1,所以傳 `resource=None`。

**問題**:如果一個「先把物件撈出來、再把它當 `resource` 傳進去」的 use-case 沒有先擋掉「撈不到(None)」的情況,就會**意外**走進「resource=None → 跳過 checkpoint 2」這條路,把物件級授權整個略過。`services/ticket.py:update_task_property` 就中了——parent task 撈不到(`get_by_uuid_active` 因 `delete_at` 過濾回 None)時,照樣 `resource=task(=None)`,任何持 `ticket.edit` 的人(連 own)都能改那個孤兒 property。已用 `test_update_task_property_blocked_when_parent_task_soft_deleted` 實測重現(非 owner 成功改值、無 error)。

**Decision**:
1. 確立通則:**凡是「load 物件 → 當 resource 傳給 `require_scope`」的 use-case,都必須在 load 之後、require_scope 之前擋掉 None**(`if not obj: raise ...`)。`resource=None` 只保留給「create、本來就沒有前置物件」的呼叫。
2. 即刻修 `update_task_property`,補 `if not task: raise ValueError("Ticket task not found")`,與 `update_ticket_task` 對齊。

**Blast Radius**:`services/ticket.py:update_task_property` +1 行 guard;`tests/test_graphql/test_mutations.py` +1 回歸測試。其餘 use-case 已檢查過(`update_ticket`/`update_ticket_task`/`review_ticket`/`update_station*` 等都已有 None guard)。

#### ADR-052 task 類資源的 `zone` 判定 = 借用 parent ticket 的 geometry（direction B）
> **狀態:ACCEPTED（2026-07-10,code review 發現）。**

**Context**：`zone` scope 的判定 100% 靠 `resource.geometry` + `ST_Contains`(`app/core/rbac_scopes.py:in_scope` 的 ZONE 分支,沒 geometry 直接回 False)。但 `TicketTask`/`TaskProperty`/`TaskAssignment` **都沒有 geometry 欄位**,只有頂層地理物件(Tickets/Station/WorkZone)有。而 seed 把 team `admin` 的 `ticket.edit`/`ticket.assign`/`ticket.review` 設成 `zone`——同一把 key 同時管 ticket(有 geometry,zone 正常)與 task(無 geometry,zone 永遠不匹配)。淨後果:**team 協調員無法編輯/審核/指派責任區內的 task,只有 super_admin(`all`)能碰 task 層級操作。**

**Options**:A=承認 task 只吃 own/all(0 code,但協調員管不到 task);B=task 借用 parent ticket 的 geometry 判 zone;C=seed 把 task 相關 grant 改 own/all(等於跨區,過寬)。

**Decision（走 B）**:task 類資源對 `zone` 的判定,**借用其 parent ticket 的 geometry**。實作放在 **service 層(不動 `in_scope`)**:由 `services/ticket.py` 建構一個帶 parent-ticket geometry 的 scope target(`_task_scope_target` / `_assignment_scope_target`),再交給 `require_scope`。`in_scope` 契約不變(沒 geometry 仍回 False),所以 `test_rbac_scopes.py` 的 `in_scope` 單元測試不受影響。`own` 語意維持:task = task.created_by、assignment = 「我是被指派者」(ADR-045)。

**Blast Radius**:
- `services/ticket.py`:新增 `_task_scope_target(db, task)`(取代直接傳 raw task)、`_assignment_scope_target(db, assignment)`(取代 `_as_scope_target`);`update_ticket_task`/`update_task_property`/`assign_task_actor`(指派他人)/`unassign_task_actor`/`update_task_assignment` 五處改用。每次 task 授權多一次 parent-ticket 查詢(assignment 多兩次)——可接受。
- 測試:`tests/test_graphql/test_zone_scope.py` 新增「zone 編輯者能改責任區內 ticket 底下的 task、區外 404」。既有 ticket 級 zone 測試與 `in_scope` 單元測試不變。

#### ADR-053 team-scope 資源可宣告自己的邊界欄位（`__team_scope_attr__`）
> **狀態:ACCEPTED（2026-07-10,Team Management）。**

**Context**:`Team` 沒有 `team_uuid` 欄位（它自己的 uuid 就是邊界）,通用 `scope_filter(TEAM, Team)` 因 `hasattr(Team,"team_uuid") is False` 回 `false()`,導致 team admin 列不到自己 team。

**Decision**:model 可宣告 `__team_scope_attr__`(預設 `team_uuid`);`scope_filter` 的 TEAM 分支讀它,`Team` 宣告 `"uuid"`。範圍限 list/filter 路徑;`in_scope` 維持既有 SimpleNamespace adaptor(裸 Team 不走 in_scope)。其他 model 未宣告 → 行為不變。

**補充（2026-07-11,final review）**:同一個 `scope_filter` 裡的 OWN 與 ZONE 分支也比照 TEAM 分支加上欄位守衛——OWN 檢查 `created_by`、ZONE 檢查 `geometry`,缺欄位就回 `false()`。否則像 `Team` 這種沒有 `created_by`/`geometry` 的表,一旦 seed 把它的 `*.view` 設成 `own`/`zone`,`scope_filter` 會丟 `AttributeError`(→ HTTP 500)而非乾淨的「什麼都看不到」。對既有有欄位的 model(tickets/stations/closure_area)零行為改變。

---

#### ADR-054 team 建立/編輯 = super_admin 專屬（`TEAM_EDIT=all`）
> **狀態:ACCEPTED（2026-07-10,Team Management）。**

**Context**:`TEAM_EDIT` 原本 seed 沒授予任何角色,導致沒人能建 team(而指派成員/zone 的前提是 team 存在)。

**Decision**:`super_admin` 加 `TEAM_EDIT: all`;其餘角色不給。team admin 只管成員(`TEAM_MEMBER_MANAGE`),不管 team 本身。維持 seed-driven,不做後台權限矩陣編輯(ADR-049 前提)。`POST /admin/teams` 用 `TEAM_EDIT`(checkpoint 1)把關。

#### ADR-055 RBAC 轉 runtime-managed；runtime DB = 事實來源；seed 降為 idempotent bootstrap
> **狀態:ACCEPTED（2026-07-13,feature 009 Phase 2 落地）。**

**白話**:`seed_rbac.py` 是「系統剛啟動時鋪的**預設權限**」;啟動後,一樣能在 runtime 針對個別權限客製,而且**客製的以 runtime 為準**——下次重啟／重跑 seed **不會蓋掉**你改過的,seed 只會補「還沒有的」。

**Context**:ADR-049 前提「一場災難 = 短命獨立部署,seed-time 設定就夠、不過度建治理機制」,ADR-054 據此明言「不做後台權限矩陣編輯」。產品現在需要前端顯示/修改權限,這個前提要調整。

**Decision**:RBAC 設定的事實來源改為 **runtime DB**。`seed_rbac.py` 降為純 bootstrap:permission/role/grant 一律「缺才補、既有不動」。實作抽出 `scripts/seed_rbac.py:ensure_role_grant()`——grant 不存在才 insert,存在則原封不動(移除舊 `:181-183` 更新既有 grant scope 的分支)。部署重跑 seed 不再覆蓋後台改動。baseline 要升級走「新增 grant(seed 補缺)」或一次性 migration,不靠改既有 grant。

**Consequences**:➕ 後台改的權限永久保留、可 runtime 管理;`tests/test_seed_rbac.py` 回歸鎖住「重跑不覆蓋既有 grant」。➖ 事實來源不再是單一檔案;重現某環境權限狀態要看 DB,不能只讀 seed。

**取代關係**:取代 ADR-049「seed 即配置面、不建治理機制」前提與 ADR-054「不做後台權限矩陣編輯」該條;ADR-049 的 scope/geo 模型不受影響。

#### ADR-056 RBAC 自管 API — super_admin only，接上 rbac.view/edit enforcement
> **狀態:ACCEPTED（2026-07-13）;Phase 2 落地 rbac.view(讀)＋ rbac.edit(矩陣寫入);Phase 3 補齊 rbac.assign(個人 grant + 取消指派)與角色 CRUD 護欄(≥1 super_admin、刪角色前無指派、保留字保護)。**

**Context**:ADR-050 把 `rbac.edit`/`rbac.assign` 標為「純超前定義,等對應功能才接 enforcement」。feature 009 即該功能。

**Decision（Phase 2 範圍）**:新增 `/admin/rbac` REST 端點(沿 ADR-035)。讀取面(Phase 1)掛 `rbac.view`(super_admin only);view gate 從 router 層移到各 GET route,好讓寫入端點不繼承 view 要求。矩陣寫入(Phase 2)`PUT`/`DELETE /admin/rbac/roles/{uuid}/permissions/{cap}` 全走 service 層 `require_scope(actor, Perm.RBAC_EDIT, db)`(checkpoint 1,super_admin only)。輸入驗證:`cap ∈ Perm`、`scope ∈ Scope`,由 path enum / body enum 型別自動 422(capability 目錄 code-owned 唯讀,ADR-057)。護欄(use-case 層,非 DB 約束):`super_admin` 角色不可把 `rbac.edit`/`rbac.assign` 撤銷或 scope 降為 `none` → 409(避免自我鎖死)。

**Consequences**:➕ 兌現 ADR-050 對 rbac.edit 的超前定義;提權面受限(唯一能改的 super_admin 本就全權,無「授出自己沒有的權限」問題)。➖ super_admin 成為單點;靠護欄防鎖死。

**取代關係**:兌現 ADR-050(rbac.edit + rbac.assign 全部);延續 ADR-032/035/040。Phase 3 端點:`POST/PATCH/DELETE /admin/rbac/roles`(rbac.edit)、`PUT/DELETE /admin/users/{uuid}/permissions/{cap}` 與 `DELETE /admin/users/{uuid}/role/{role_uuid}`(rbac.assign)。

#### ADR-057 capability 目錄 code-owned & 唯讀；runtime CRUD 只作用在 grant/role/assignment
> **狀態:ACCEPTED（2026-07-13,feature 009 Phase 1~3）。**

**白話**:**capability(權限項目)**＝「系統裡有哪些動作」的清單(如 `ticket.add`),**寫死在程式碼**,因為每一項都對應到程式裡「檢查這個權限」的那一行。**grant(授權)**＝「某角色／某人對某權限項目能在多大 scope 內做」。後台能 CRUD 的是**授權**,不是**權限項目清單**——若後台能新增一個沒人檢查的 capability,它只會是 DB 裡一筆無效死資料。

**Context**:「權限 CRUD」易被誤解成「能新增權限項目」。但 `Perm` key 綁在程式 enforcement 點,runtime 新增沒有意義。

**Decision**:capability 目錄(`Perm`)與 scope 值(`Scope`)維持 code-defined、API 唯讀(`GET /admin/rbac/capabilities` 只給前端當下拉選單)。所有寫入端點驗證 `cap ∈ Perm`、`scope ∈ Scope`,否則 422(用 FastAPI path enum / Pydantic body enum 型別達成)。runtime 可 CRUD 的只有四種:role↔permission 授權(grant)、role 本身、user↔role 指派、user 個人 grant。

**Consequences**:➕ 不會出現「有授權卻沒人檢查」的無效權限;輸入邊界清楚。➖ 要新增權限項目仍得改 code(低頻,可接受)。

**取代關係**:呼應 ADR-020(固定 scope、不做通用 ABAC)。

#### ADR-058 個人 grant 唯一化:補 `uq_user_perm` + migration(內含去重)+ upsert 寫入
> **狀態:ACCEPTED（2026-07-13,feature 009 Phase 3）。**

**白話**:`user_permission_assign`(某人的個人額外授權)以前**沒有**「同一人同一權限只能一列」的限制,別的兩張授權表(`uq_role_perm`/`uq_user_role`)都有。沒限制的話,寫入可能替同一 (人,權限) 長出兩列不同 scope,讀取面 `direct_grants`(last-wins)就會跟 `effective`(widest-wins)對不上。

**Context**:承 Phase 1 final review 與 spec §250。`app/models/rbac.py:UserPermissionAssign` 原本無 `__table_args__`。

**Decision**:(1) model 加 `UniqueConstraint("user_uuid","permission_uuid", name="uq_user_perm")`;(2) Alembic migration `b7c1f0a92d34` **先去重**——同鍵保留 scope 最寬的列(`all>zone>team>own>none`,重用 `app/core/rbac_scopes.py:WIDTH`/`widest()`,平手取最小 uuid,結果確定)、刪其餘,再建約束(DO block、冪等);(3) 個人 grant 寫入走 `insert(...).on_conflict_do_update(index_elements=["user_uuid","permission_uuid"], set_={"scope":...})`,與 `RoleRepository.upsert_grant`(Phase 2)同模式。

**Consequences**:➕ 每個 (人,權限) 恆一列,`direct_grants` 與 `effective` 永遠一致,寫入冪等。➖ 首度為 feature 009 引入一支 migration;去重步驟在無使用者環境為 no-op。

**取代關係**:呼應 ADR-018(個人 grant 加法、無 effect);補齊 spec §250 的 Phase 3 硬性前提。

#### ADR-059 保護「程式碼按名字引用」的種子角色不被改名/刪除
> **狀態:ACCEPTED（2026-07-13,feature 009 Phase 3）。**

**白話**:有些角色名字被程式碼寫死引用,改名或刪掉會**默默弄壞流程**:`super_admin` → 所有 RBAC 護欄靠它(`app/services/admin.py:22`);`user` → 新使用者註冊時按名字撈這個當預設平台角色(`app/services/auth_account.py:11,45`),改名/刪除會讓**註冊直接壞掉**。團隊角色 `admin`/`member` 不受影響(名字是參數傳入,非硬編碼)。

**Context**:Phase 3 開放 role CRUD 後,才第一次可能從 runtime 改到這些角色的名字/存在性。

**Decision**:定義 `PROTECTED_ROLE_NAMES = {SUPER_ADMIN_ROLE_NAME, DEFAULT_PLATFORM_ROLE}`(＝ `{"super_admin","user"}`,直接取自兩個既有常數,耦合跟著源頭走)。建立(名字命中)、改名(改的是保留角色、或改成保留名)、刪除(刪的是保留角色)→ 一律 **409**。`super_admin` 另有 ADR-056 的「不可撤 rbac.edit/assign」。

**Consequences**:➕ 擋掉「改個名就讓註冊/授權崩掉」的地雷。➖ 這兩個角色只能改 grant(Phase 2 的 PUT/DELETE),不能改名/刪——正是所需。

**替代方案(未採用)**:(a) 只保護 `super_admin`(spec 原文)——不採,因 `user` 斷掉是靜默且影響註冊;(b) 改用 `roles.is_system` 旗標欄位取代按名耦合——較乾淨但要動 schema/seed,YAGNI。

#### ADR-060 角色建立/改名撞名的 TOCTOU race → 409（catch IntegrityError）
> **狀態:ACCEPTED（2026-07-15,feature 009 Phase 3）。**

**白話**:建立/改名角色是「先查名字有沒有被用(`get_by_name`)→ 再寫入」的 check-then-act。並發下兩個請求可能都通過前檢查、都去寫入,第二個撞 `roles.name` 的 unique 約束(`roles_name_key`)丟 `IntegrityError`,現在會冒成 **500**(還會漏 SQL/stack)。這應對齊前檢查的語意 → **409**。

**Context**:Phase 3 才開放 runtime 建立/改名角色(`POST /admin/rbac/roles`、`PATCH /admin/rbac/roles/{uuid}`)。只有這兩條有「DB unique 約束 + 非 upsert 寫入」的缺口:assign role 用 `on_conflict_do_nothing`、grant 寫入用 `on_conflict_do_update`(ADR-058),都已吞掉 race;`_remaining_super_admins` 是純程式檢查、無 DB 約束,依 plan/ADR-032「不加鎖」不在此列。

**Decision**:`create_role`/`rename_role` 在 `role_repository.create`/`.update` 外層 `except IntegrityError`:`await db.rollback()` 後改丟 `RbacConflictError("Role '<name>' already exists")`,重用既有端點層 `RbacConflictError → 409` 映射(與前檢查同一路徑、同一訊息)。沿用 `contacts.py:79`/`sso.py`/`register.py` 既有的「rollback + 409」防禦模式。護欄放 service 層(非端點),讓 409 語意與 domain invariant 同處。

**Consequences**:➕ race 下回 409 而非 500,不漏 SQL;與 deterministic 前檢查語意一致、冪等。➖ 前檢查與 IntegrityError fallback 兩段(訊息重複一次)——可接受,fallback 只在罕見 race 觸發。測試以 monkeypatch `get_by_name→None` 確定性地打到 race 路徑。

**取代關係**:呼應 ADR-023 錯誤語意(違反不變量 → 409)、ADR-032(TOCTOU 不加鎖的既有取捨);與 ADR-058 的 upsert 決策互補(那些寫入本就無此缺口)。

#### ADR-061 rbac.* 是 super_admin-only 治理權限,runtime 不可委派
> **狀態:ACCEPTED（2026-07-15,feature 009 Phase 3）。**

**白話**:`rbac.view`/`rbac.assign`/`rbac.edit` 這三個治理權限只屬於 `super_admin`——別的角色不能被授予、任何人也拿不到個人版。ADR-056 只擋了「把 rbac.edit/assign 從 super_admin **撤掉**」,卻沒擋「把 rbac.edit **授給**一般角色」或「把 rbac.assign 塞成某人的**個人 grant**」,等於留了一條 runtime 橫向提權後門:一個握有 rbac.edit 的 super_admin 可以把 rbac.* 發給別的角色/使用者,繞過「唯一治理者」前提。

**Context**:Phase 3 開放矩陣寫入(`PUT /admin/rbac/roles/{uuid}/permissions/{cap}`)與個人 grant 寫入(`PUT /admin/users/{uuid}/permissions/{cap}`)後,第一次可能從 runtime 把 rbac.* 授給非 super_admin 對象。ADR-056 的護欄只涵蓋「不可自我鎖死」單向。

**Decision**:在 use-case 層加雙向護欄(非 DB 約束):
- `_RBAC_GOVERNANCE_CAPS = frozenset(p for p in Perm if p.value.startswith("rbac."))`(prefix 動態算出,未來新增 rbac.* 自動涵蓋)。
- `set_role_permission`:`cap ∈ rbac.*` 且目標角色非 `super_admin` → **409**;`super_admin` 角色自身仍可設定(冪等,維持 ADR-056)。
- `set_user_permission`:`cap ∈ rbac.*` → 一律 **409**(rbac.* 是角色綁定治理權,永不作為個人 grant);此檢查在 user 查找前,與使用者是否存在無關。
- 端點層 `set_user_permission` 補上 `except RbacConflictError → 409`(原本只 catch `RbacNotFoundError`,否則 conflict 會回 500)。

**Consequences**:➕ 封住 runtime 橫向提權面:rbac.* 恆為 super_admin 角色專屬,提權只能靠改 seed/程式碼(code-owned)。➖ super_admin 仍是單點,靠 ADR-056+061 兩道護欄一起防(前者防「撤掉自己」,後者防「發給別人」)。

**取代關係**:補齊 ADR-056(super_admin only enforcement)的另一半;呼應 ADR-050 對 rbac.edit/assign 的定位、ADR-057 capability 目錄 code-owned。

---

#### ADR-062 ER 圖除舊：`er-diagram.md` 同步到 capability RBAC v1（補文件，非新設計）
> **狀態：ACCEPTED（2026-07-19，doc-sync）。** 本條不引入任何新設計決策，只把落後的 ER 文件補到跟已實作、已 ADR 化的 schema 一致。ADR 編號取 062（跳過 055–061——那幾號已被 stack 上層 #25/#26/#27 用掉，見各分支）。

**Context**：`Spec/Docs/er-diagram.md`（標記 2026-06-27）在 RBAC v1（ADR-026 drop-and-replace）落地後從未更新，仍畫著舊的 `groups`/`policies`/`user_group_assign`/`policy_user_assign`/`policy_group_assign`（字串式 read/create/edit/delete）——那套引擎在 migration `1d52ab265e50` 已整批 `DROP`，實際 DB 早就沒有這些表。反過來，capability RBAC v1 真正建立的 8 張表（`roles`/`permissions`/`role_permission_assign`/`user_role_assign`/`user_permission_assign`/`teams`/`work_zones`/`team_zone_assign`）與 `users.team_uuid` 從沒進過 ER 圖。文件與現實對不上，照 ER 圖理解資料模型的人會被誤導。**歸因**：這些 schema 全來自 #24（`popo/rbac-v1`）；#25/#26 純 API、無 schema 變更；#27 唯一的 schema 變更是 `user_permission_assign` 的 `uq_user_perm` UNIQUE 約束，已在 #27 自帶 ADR-058，**不併入本條**。

**Decision**：把 `er-diagram.md` 的舊 Group/Policy 整段（表定義 + 關係）換成 capability RBAC v1 的實際 schema，以 migration `1d52ab265e50`（＋ `2f9a1c7b6e04` 刪 `base_geometries.team_uuid`、`a3f8d1c9e2b5` 加 `teams.tax_id`）為準：
- 新增 8 張表 ＋ `users.team_uuid`（一人一 team，ADR-019）。
- `role_permission_assign`/`user_permission_assign` 各帶 `scope`（`none/own/team/gov/ngo/zone/all`）；`role_permission_assign`/`user_role_assign`/`team_zone_assign` 標各自的 UNIQUE。
- **明確不畫** `base_geometries.team_uuid`——它在 #24 內先加後刪（ADR-049 純地理模型），淨值不存在；改用 `team_zone_assign` 上的註解點明「geo 資源非組織所有、管轄靠地理」。
- **本條不含** `user_permission_assign` 的 `uq_user_perm`——那是 #27 的變更（ADR-058），待 #27 rebase 到本分支後在 #27 自己的 ER 補註記。
本條**不改任何 code、不改任何 migration**，純文件同步；背後設計決策早已定案於 ADR-012/018/019/020/021/026/049。

**Consequences**：➕ ER 圖第一次跟實際 DB schema 一致，讀圖不再被舊 Group/Policy 誤導。➖ 無行為變更；唯一成本是這動了 stack 最底層 #24 的文件，#25/#26/#27 需再 rebase 一輪才會繼承（本檔與 `er-diagram.md` 可能各有一處 append 衝突，keep-both 即可）。

**Blast Radius（本決定的落地範圍）**：
- `Spec/Docs/er-diagram.md`：刪 5 張舊表（`groups`/`policies`/3×`*_assign`）＋其關係；加 8 張新表 ＋ `users.team_uuid` ＋關係；表頭註記更新。**唯一實質改動的資料模型檔。**
- 本檔（`Spec/008-rbac-authorization/decisions.md`）：本 ADR-062 條目；另本次一併把整份 decision 從 `Backend/RBAC_V1_DECISIONS.md` `git mv` 到此並更新 15 個引用檔的路徑（純檔案搬遷 + 路徑字串，無邏輯改動）。
- `Spec/Docs/rbac-permissions-design.md`：由 2025-12 舊版（權限優先 / 組織自訂角色）改寫到 capability RBAC v1 現況（另記，非本 ADR 的 schema 範圍）。
- **零影響**：無 code / migration / 測試邏輯改動（只有 docstring 內的路徑字串更新）。

---

#### ADR-063 PR #24 review 處理：授權 correctness + 設計收斂（jujuyuzu review，2026-07-20）
> **狀態：ACCEPTED（2026-07-20）。** reviewer `jujuyuzu` 對 #24 提出的 review comment 經逐條驗證（見 `Backend/PR24_25_review_comments_verification.md`）+ 使用者問答定案後的處理。announcement 相關兩條（舊 `check_permission`、conftest Group/Policy）歸 `feature/backend-annoucement-rbac`，不在此。

**設計決策（要記錄的）**
- **[5] 新增 `station.contribute` capability**：`create_station_property` / `rate_station_property` 原本 gate 在 own-scoped 的 `station.edit` 卻只做 checkpoint 1，宣告 scope 被默默忽略。定案：**群眾貢獻是刻意開放的**（評分本就由非擁有者提交）——改用語意正確的純 capability `station.contribute`（checkpoint-1-only），seed 授予 `user`（每帳號預設角色→人人可貢獻）+ `super_admin`。
- **[6] work_zone 畫/指派限 gov team + super_admin（硬化 ADR-049）**：ADR-049 原記「gov/ngo 靠 team.type、trust no hard guard」。reviewer 指出 NGO team admin 持 `work_zone.add/edit/assign=all` → 兩個 API call（畫涵蓋任意區的 zone + 自我指派）即可把 `zone`-scoped PII 升成任意地區 PII。定案：**在 use-case 層加 guard（ADR-020 動態規則）**：team-bound actor 需其（未刪）team `type=="gov"`，無 team 的 platform 持有者（super_admin）放行；NGO team admin 於此被擋。實作 `app/services/work_zone.py:_require_gov_zone_authority`，套用於 create/update/assign/remove 四個寫入動作。**本條硬化 ADR-049 §乙 的「trust」為 enforced。**
- **[7] seed 改 declarative（sync-delete）**：`scripts/seed_rbac.py` 原為 upsert-only → 從 `ROLES_DATA` 移除 grant 不會刪 DB 列，union/widest-wins 下舊寬 grant 默默續存，收權「看似套用實際沒變」。定案：每個 role upsert 後**刪掉宣告集以外的 `role_permission_assign`**（audit trigger 留歷史），讓 seed 真正宣告式、未來收權會生效。
- **[8] 統一編號檢查碼**：(a) 補**第7碼=7 例外**（`(total+1)%5==0` 也算有效，官方規則；原本被誤拒的 `10000073` 等有效號現在通過）；(b) `isdigit()` → `isascii() and isdigit()`（拒全形數字）；(c) **刻意不加 `tax_id` 唯一約束**——會議決策：可能有相同統編的組織各自申請 team，需允許重複。

**授權 correctness / robustness 修正（隨附）**
- **[4]** `update_station_property` 的 checkpoint 2 借 parent station geometry（`_property_scope_target`，延伸 ADR-052）——修掉 team（`station.edit=zone`）一律 404 改不了 property。
- **[3]** `station_suggestions` 補 `require_authenticated`——審核佇列不再匿名可讀（`STATION_VIEW` 在 PUBLIC_PERMS 的副作用）。
- **[11]** `mask_email` 對無 `@` 值回 `◯◯◯`——email 欄誤填電話不再原值外洩。
- **[12]** `get_user_permissions` 的 `Scope(scope)` 容錯（skip+log）——單列壞 scope 不再讓該 user 每請求 500。
- **[9]** `_remaining_super_admins` 改鎖全部 super_admin 持有列 `FOR UPDATE`——併發降級不再可能同時通過造成 0 個 super_admin。
- **[10]** `assign_task_actor` / `assign_zone_to_team` 併發撞 unique constraint 改捕 `IntegrityError`（前者回乾淨 domain error、後者維持 idempotent），不再 500。
- **[13]** rbac_scopes 的 zone 查詢（`in_scope` / `scope_filter`）與 work_zone 的 Team 查詢補 `delete_at IS NULL`——關掉「已刪 zone/team 仍授權」的 latent 洞。
- **[15]** 新 migration `f1a2b3c4d5e6` 補 `work_zones.geometry` 的 GIST index——zone `ST_Contains` 不再全表掃。

**延後（非本輪）**
- **[0]** rebase 後兩個 alembic head（RBAC chain + announcement migration）→ ~~merge revision 跟 announcements 一起在 `feature/backend-annoucement-rbac` 收~~。**已提前於本 stack 收：見 ADR-065**（announcement 的 *code* port 仍歸該分支，只有 migration-DAG 的 merge 提前到 #27）。
- **[14]** PII 檢查 per-request 跨 ticket 未共用（N+1）——perf、不 crash，列待辦。

---

#### ADR-064 PR #24 review round-2 收斂：撤回 seed sync-delete + gov-team 限制上 capability catalog
> **狀態：ACCEPTED（2026-07-22）。** reviewer `jujuyuzu` 對 #24 的第二輪 review（2026-07-21）+ 使用者問答定案。本條落在 **#26（`popo/rbac-matrix-write`）**——兩點都在 #26 才成立：[1] 的矛盾隨 #26 的 `ensure_role_grant`（ADR-055）+ runtime matrix 編輯誕生；[2] 的 catalog 顯示到 #26 才因矩陣可編輯而「可行動」。#24 的 authz 修正（R8 last-super_admin 型別 bug、R3 property 建議 zone review）已在 #24 自帶 commit 處理，不在此。

**設計決策（要記錄的）**
- **[1] 撤回 seed sync-delete（推翻 ADR-063 [7]，遵 ADR-055）**：ADR-063 [7]（reviewer 首輪要求）讓 seed 每輪刪掉 `ROLES_DATA` 未宣告的 role grant，達成「宣告式收緊」。但 ADR-055 定案 seed 是**純 additive bootstrap，永不擾動 runtime 經 `/admin/rbac` 加的 grant**——一旦 #26 的 runtime 矩陣編輯存在，這個 sync-delete 會在下次 re-seed 把 `PUT /admin/rbac/roles/{uuid}/permissions/{cap}` 加的 grant 清掉，正是 ADR-055 承諾不會發生的事。兩者互斥。**同一 reviewer 於第二輪自行撤回 [7] 請求**（原因相同）。定案：**移除 sync-delete**；收緊某角色的權限改為 runtime 動作（`DELETE /admin/rbac/roles/{uuid}/permissions/{cap}`），不再靠 re-seed。`scripts/seed_rbac.py` 的 `ensure_role_grant`（never overwrite）自此與 seed 整體行為一致。
- **[2] `work_zone.*` 在 capability catalog 標 `team_gov_only`（誠實化，非改角色模型）**：team-kind 的 `admin` 角色由 gov / ngo team 共用（`users.team_uuid → team.type`），seed 給它 `work_zone.add/edit/assign=all`；但實際擋 ngo 的是 ADR-063 [6] 的 `_require_gov_zone_authority`（硬編 `team.type=="gov"`）。於是 #25/#26 的 read/matrix 會顯示 ngo admin 持 `work_zone.assign`，實際 403，且用 #26 的矩陣 API 改那格也無效（真正的 gate 是 service 的 team.type 檢查，不是 grant）。**根因**：gov/ngo 共用一個角色但需不同 zone 權限，role×capability 矩陣天生表達不了 team.type 條件。定案（取輕量、不動角色模型）：新增 `GOV_TEAM_ONLY_PERMS = {ZONE_ADD, ZONE_EDIT, ZONE_ASSIGN}`（`app/core/permissions.py`，與 `_require_gov_zone_authority` 呼叫點對齊），`GET /admin/rbac/capabilities` 的 `CapabilityInfo` 加布林 `team_gov_only`，前端據此對這些 cap 顯示「僅 gov team」註記，讓顯示與實際 enforcement 一致。**未拆 gov_admin/ngo_admin 角色**（會動 seed + 既有指派 + 移除 service gate，blast radius 較大，v1 暫不做；列為日後若矩陣要成唯一真實來源時的選項）。

**Consequences**：➕ seed 不再與 ADR-055 自打臉，runtime grant 不會被 re-seed 清掉；➕ capability catalog 誠實反映 gov gate，前端不再誤示 ngo admin 的 zone 權限。➖ 收緊 role grant 只能走 runtime API（seed 不再做宣告式收緊）——符合 ADR-055 的方向；➖ `team_gov_only` 是顯示層對齊，未消除「service gate 與 grant 兩處真實來源」的本質（拆角色才根治，暫緩）。需 rebase #27 一輪繼承（`decisions.md` 可能一處 append 衝突，keep-both 即可）。

**Blast Radius（本決定的落地範圍）**：
- `scripts/seed_rbac.py`：刪 sync-delete 區塊（`declared`/`stale`/迴圈 `db.delete`），換說明註解。行為：undeclared grant 於 re-seed 保留。
- `app/core/permissions.py`：加 `GOV_TEAM_ONLY_PERMS` frozenset。
- `app/schemas/rbac_admin.py`：`CapabilityInfo` 加 `team_gov_only: bool = False`。
- `app/services/rbac_admin.py`：`list_capabilities()` 設 `team_gov_only=perm in GOV_TEAM_ONLY_PERMS`。
- `tests/test_rbac_admin_api.py`：catalog 測試斷言 `work_zone.*`→True、非 zone→False。
- **零影響**：`work_zone.py` 的 `_require_gov_zone_authority` enforcement 不變（只是顯示層對齊它）；不動 migration。

---

#### ADR-065 alembic 雙 head 提前於本 stack 收（merge revision，推翻 ADR-063 [0] 的延後）
> **狀態：ACCEPTED（2026-07-22）。** 落在 **#27（`popo/rbac-role-crud`）tip**——它是 stack 最上層、同時看得到兩個 head。ADR-063 [0] 原把此 merge 延到 `feature/backend-annoucement-rbac`，本條把「migration-DAG 的 merge」提前，announcement 的 **code** port（`Perm.ANN_*` / `require_authenticated`）仍留該分支。

**Context**：rebase 到最新 main 後，本分支的 alembic 從 branchpoint `71bd05e07df3`（create_audit_system）分岔出兩個 head：announcement（`a7c9e1f4b2d8`，main 帶進來）與 RBAC 長鏈（…→`b7c1f0a92d34` uq_user_perm，ADR-058）。兩個 head → `alembic upgrade head` 直接 `FAILED: Multiple head revisions`，全新 DB 無法從零 migrate。reviewer 於 PR #24 `1d52ab265e50…:18` 提出（ADR-063 [0] 記為延後）。

**Decision**：以標準 `alembic merge` 產生一支 **no-op** merge revision `c7d8e9f0a1b2`（`down_revision = ('b7c1f0a92d34', 'a7c9e1f4b2d8')`，`upgrade`/`downgrade` 皆 `pass`），把兩 head 併成單一 head。**不改寫任何既有 migration**（尤其不動 main 的 `a7c9e1f4b2d8`，避免與 main 分歧）；不動 schema——兩邊 DDL 早已各自套用。提前到本 stack 的理由：讓 popo stack 合進 main 前就是單 head、可從零 migrate，不必等 announcement code port。

**Consequences**：➕ `alembic upgrade head` 從零可跑（單 head `c7d8e9f0a1b2`）；➕ popo stack 可獨立成單 head 合進 main。➖ 偏離 ADR-063 [0] 原計畫——**約定 `feature/backend-annoucement-rbac` 不再自行加 merge，改 rebase 到已含本 merge 的 popo stack 之上**（否則會出現重複 merge / 再度雙 head）。conftest 用 metadata `create_all`（非 alembic）建測試 DB，故測試不受此 merge 影響。

**Blast Radius**：
- `alembic/versions/c7d8e9f0a1b2_merge_rbac_and_announcement_heads.py`：新 no-op merge revision（唯一新增檔）。
- 本檔：本 ADR-065 條目 + 更新 ADR-063 [0] 註記指向本條。
- **零影響**：無 code / schema / 測試邏輯改動。

---

#### ADR-066 zone 刪除、委派來源欄位與 target team 檢查
> **狀態：ACCEPTED（2026-07-26）。** 本輪「補完 gov zone assign 後端」的設計決定；落在 `feat/gov-zone-assign-backend`。

- **`work_zone.delete` 為獨立 capability**，不複用 `work_zone.edit`。刪 zone 會連帶讓所有靠它
  取得 zone scope 的 team 失去可見性，破壞力遠大於改名或改邊界；獨立 capability 才能單獨收回
  「可改但不可刪」。同步納入 `GOV_TEAM_ONLY_PERMS`，並在 `delete_work_zone` 呼叫
  `_require_gov_zone_authority` —— 這兩處是手動 lockstep，改一處必改另一處。
- **soft delete 不清 `team_zone_assign`**。`rbac_scopes.py` 的 in_scope 與 scope_filter 都已過濾
  `WorkZone.delete_at IS NULL`，zone 一軟刪，其授予的 zone scope 立即失效；清 assign 列沒有收益。
- **`team_zone_assign` 加 `created_at` / `assigned_by` 是 denormalization，不是 audit**。
  該表早有 DB audit trigger（ADR 對應 migration `c219aac56556`），`audit_logs` 完整記錄 assign
  與 unassign、操作者、IP，且 append-only。加欄位純粹是為了 API 顯示不必掃全站共用的
  `audit_logs`。unassign 時欄位隨列硬刪消失是預期行為，歷史查 `audit_logs`。
- **assign 要求 target team `status == "active"`，但這是 create-time 檢查**。zone scope 查詢
  只看 `WorkZone.delete_at`，不看 `Team.status`/`Team.delete_at`，所以 team 事後轉為 inactive
  不會使既有委派失效。改變這點會影響既有授權行為，屬 breaking change，需獨立評估。
  **2026-09-25（ADR-285）**：這條講的是「被委派 team 的 zone scope」，至今未變。另一件事——gov
  的管理權限（畫、改、刪、指派 zone，經 `require_gov_team`）——改為只放行 active 的 gov team，
  gov team 停用或暫停後即失去。兩者對象不同，並不矛盾。
- **zone attribute 不走 `*_property_config` 動態機制**。該機制沒有驗證能力（`enum_options` /
  `data_type` 從未被任何寫入路徑讀取），只是前端表單提示。zone 是授權邊界，未來若有 attribute
  參與授權判斷，必須是有型別、有約束、可索引的真欄位。需要什麼就加欄位 + migration。
- **陷阱記錄**：`in_scope` 的 ZONE 分支執行 `ST_Contains(assigned_zone.geometry, resource.geometry)`。
  當 resource 本身是 WorkZone 時，任何多邊形都包含自己 —— 若把 zone capability 調成 `Scope.ZONE`，
  被指派 zone X 的 team 就能對 zone X 動作。目前 seed 給 `Scope.ALL` 且有 gov guard，觸發不到。

---

#### ADR-067 `announcement.publish/edit/delete` 補接 super_admin；ahead-of-feature 分類過期
> **狀態：ACCEPTED（2026-07-26）。** 落在 `feat/gov-zone-assign-backend`。

**Context**：`announcement.*` 一開始就是 ADR-050 認定的「純超前定義」capability——目錄有 key，
但沒有 enforcement 呼叫它，seed 也就沒發給任何角色（見 ADR-050 末段、`RBAC_RESOURCE_ROLE_MATRIX.md`
「已定義、但目前無角色授予」清單）。之後 ADR-026 把舊的 Group/Policy 模型連同 3-arg
`check_permission(info, "content", "create")` 一起拆掉，但 announcement 模組的 resolver 沒有跟著遷移，
留著舊簽章的呼叫——等於從「尚未接上」變成「接了一個已經不存在的介面」，實際上仍是零 enforcement，只是
故障模式從「沒檢查」換成「呼叫時炸掉」。本分支的 `0b46e03` 把這些呼叫改成
`check_permission(info, Perm.ANN_PUBLISH)` 等現行 RBAC v1 簽章，enforcement 因而首次真正生效——連帶
效果是 `createAnnouncement` 對包含 `super_admin` 在內的所有人回 `403`，因為沒有任何角色持有這些
capability。

**Decision**：announcement 現在符合本專案「capability 只有接上真的 enforcement 才會發角色」的既定
規則（seed_rbac.py 檔頭），因此把 `announcement.publish/edit/delete` 連同 `announcement.view`
（已在 `PUBLIC_PERMS`，但比照 `map.view`/`station.view`/`ticket.view` 的既有慣例仍顯式發給角色）
一併加入 `super_admin` 的 `dict.fromkeys([...], "all")` 清單，`scope="all"`。刻意**只**發給
`super_admin`，不比照其他內容型 capability 下放給 team admin：
- **炸裂半徑**：站點/求助單的錯誤影響範圍是單筆資料；一則錯誤或惡意的全站公告會送達*所有*使用者，
  是系統中影響面最大的內容類型，值得比照 `rbac.*`/`team.edit` 的收斂原則單獨收緊。
- **矩陣可表達，不需要新守門邏輯**：`GOV_TEAM_ONLY_PERMS` 那類 team.type 條件式限制需要額外的服務層
  guard（見 ADR-064）；`super_admin`-only 只是角色×capability 矩陣的一格，不必新開一種限制機制。
- **runtime 可調寬，不是釘死**：矩陣現在是 runtime-managed（ADR-055/056），要放寬給其他角色是
  `PUT /admin/rbac/roles/{uuid}/permissions/{cap}` 的一次呼叫，不必改 code 或重新 seed。從窄的起點
  開始沒有沉沒成本。

`pre_departure.*` 與 `ai_duplicate.*` **刻意不動**：兩者在 `app/core/permissions.py` 之外沒有任何
enforcement 呼叫（僅目錄 key），不符合「先有 enforcement 才發 capability」的規則，維持 ahead-of-feature、
留給對應功能實作時再接。

**Consequences**：➕ `createAnnouncement`/`updateAnnouncement`/`deleteAnnouncement` 對 `super_admin`
恢復可用；`announcements(filter: ALL)`（走 `ANN_EDIT`）比照開放。➕ `RBAC_RESOURCE_ROLE_MATRIX.md`「已定義、
但目前無角色授予」清單收斂為僅剩 `ticket.export`/`ai_duplicate.*`/`pre_departure.*`，反映實情。
➖ 一般使用者、team admin 目前完全不能發公告——若未來要下放（例如 gov team admin 可發區域性公告），
是獨立的產品決策，不在本 ADR 範圍。

**Blast Radius**：
- `scripts/seed_rbac.py`：`super_admin` 的 permissions 清單加 `Perm.ANN_VIEW/ANN_PUBLISH/ANN_EDIT/
  ANN_DELETE`；檔頭 docstring 的「尚未接上」清單同步更新。
- `RBAC_RESOURCE_ROLE_MATRIX.md`：新增「緊急公告 Announcement」矩陣區塊；「已定義、但目前無角色授予」
  清單移除 `announcement.publish/edit/delete`。
- `Spec/Docs/rbac-permissions-design.md` §4.1：`super_admin` 列的模組枚舉加 `announcement`。
- **零 schema / migration 影響**：純 `role_permission_assign` 資料列新增，沿用既有 `Permission` row。

#### ADR-182 站點照片與站點聯絡欄位；photos 多型化為 `geometry`
> **狀態：ACCEPTED（2026-08-20）。** PR #31 落地，本 ADR 於後續修正 PR 補寫。

**Context**：PR #31 要讓站點也能掛照片、也能有自己的聯絡人。三件事當時只寫在 commit message 與
migration docstring 裡，沒有進 ADR，reviewer 於 PR #31 review MEDIUM 3 指出。補寫如下，並一併收錄
review 過程中新發現的兩個決策（照片移除的授權、跨 subtype 守衛）。

**Decision**：

1. **`photos.ref_type='ticket'` 改名為 `'geometry'`，而不是新增 `'station'` 值。** 一張 ticket 照片的
   `ref_uuid` 存的本來就是 `tickets.uuid`，而它 **就是** `base_geometries.uuid`（joined-table
   inheritance 共用 PK）。所以這個欄位從第一天起語意上就是「某個 base_geometries 子型別」，只是名字寫窄了。
   改名後 station 免費得到同一套機制，dataloader 也只需要一個（`_make_photos_by_geometry_loader`，
   `photos_by_ticket`/`photos_by_station` 共用）。uuid 全域唯一，兩個子型別的照片不可能互撞。
   `ref_type='pole'`（secondary_locations）不受影響。
2. **聯絡欄位加在 `stations`，不上推到 `base_geometries`。** 上推會連 `closure_areas` 等其他子型別
   一起拿到「聯絡人」，而封閉區沒有聯絡人這個概念。`stations.contact_*` 與 `tickets.contact_*`
   是**各自獨立的欄位**，只是剛好同名、也剛好都是 PII。
3. **`station.view_pii` 的逐角色 scope 完全對齊 `ticket.view_pii`**（`user`=own、team 角色=zone、
   `data_auditor`/`super_admin`=all、guest 一律遮罩）。兩者是同一種資料、同一種風險，沒有理由給不同答案；
   遮罩實作也直接沿用 `app/graphql/masking.py`，不另開第二套機制。
4. **移除「別人的」照片 gate 在 `station.review`；移除「自己的」只需 `station.contribute`。** 掛照片是
   刻意開放的群眾貢獻（ADR-063 [5]），但**移除他人的照片是審核**。兩者完全共用同一個開放 capability
   的話，任何註冊使用者都能刪任何站點的照片。檢查點 2 因 `Photo` 自身無 geometry，比照 ADR-052 借用母
   站點的座標判 `zone`（同 `station.py:_property_scope_target`），否則 zone-scoped 的 team admin 永遠
   碰不到任何照片。

   上傳者例外（PR #40 review 補上）：`station.review` 只 seed 在 super_admin/`all` 與 team admin/`zone`
   （`seed_rbac.py:79,111`），所以在此之前上傳錯照片的人自己刪不掉，得去找 moderator。**收回一個貢獻應
   該只需要當初做出它的成本**——即 `station.contribute`，且比照 attach 不做 scope 檢查。這與 `user` 角色
   在 `station.edit`/`station.delete` 上已經持有的 `own` 是同一套語意。
   **這個例外必須寫在函式內、且排在決策 5 的 active-station 守衛「之後」**，不可以改用
   `STATION_REVIEW: "own"` 去 seed：`station.review` 同時 gate 了 `suggestion.py` 的
   `review_suggestion`，那裡的 `own` 意思是「我建立的站點」，給下去等於讓任何人自審自己站點上的
   suggestion——審核繞道，而且從照片這邊的程式碼完全看不出來。
5. **跨 subtype 守衛（決策 1 的直接代價）。** 因為 `ref_type='geometry'` 現在同時涵蓋 ticket 與 station，
   任何 gate 在 `station.*` 的寫入/刪除都**必須**先確認 `ref_uuid` 解析得到一個 active station。少了這道
   檢查，持有 `station.review` 的人就能刪掉由 `ticket.*` 管的 ticket 照片——這是權限邊界穿越，不是小瑕疵。
   解析失敗一律回同一句 "Station photo not found"，不讓錯誤訊息透露該 uuid 其實屬於某張 ticket。

**Consequences**：➕ 一套 photos 機制服務所有 base_geometries 子型別，未來新子型別零成本接上。
➕ station 聯絡人與 ticket 聯絡人的遮罩行為一致，前端不用記兩種規則。➕ 照片有了移除路徑（PR #31 只加了
attach，任何人都能無限掛、且沒有人刪得掉，連 super_admin 都不行）。
➖ `ref_type` 不再自我描述——單看 `photos` 一列無法判斷是 ticket 還是 station 的照片，必須去 join。
決策 5 的守衛就是這個代價的具體體現，任何新的 photos 寫入路徑都要記得付。
➖ downgrade 會把 upgrade 後產生的 station 照片一併標回 `'ticket'`；round-trip 無損，且降版期間那些列的
`ref_uuid` 是 station uuid，該 revision 的任何 ticket-photo 查詢都撈不到（migration 註解已據此更正）。
➖ **`attachStationPhoto` 刻意不設每站上限、也不設 rate limit。** 這不是漏掉，是規格已經選過：FR-023 與
其 clarification 定的是「即時顯示 + 事後檢舉」，明確不做 pre-moderation；`Spec/Docs/mapping-stations.csv`
要求「支援多張照片」，沒有任何規格定義的上限數字可用，硬挑一個等於自己發明政策；FR-046 又要求照片審核政策
必須可由後台設定，所以就算要做，硬編常數也是錯的形狀。另外現有的 rate limiter
（`app/api/v1/endpoints/auth/deps.py:33`）是 FastAPI **route** dependency，而 GraphQL 只掛在單一
`/graphql` route 上，掛上去會連查詢一起限流，無法表達「每分鐘幾次 attachStationPhoto」。真正的修法是
FR-023 的檢舉流程，見 Blast Radius。

**Blast Radius**：
- migration `b8f4d2a6e1c3`：`photos.ref_type` 值改名 + `stations` 三個 nullable 欄位。`photos` 不是
  audited table，故該 UPDATE 不需要 trigger-disable 處理。
- `app/services/photo.py`、`app/graphql/geo/mutations.py`：attach/detach 兩個入口。
- `app/graphql/loaders.py`：`photos_by_ticket`/`photos_by_station` 共用同一個 load function。
- `app/graphql/geo/types.py:StationType`：三個遮罩 field resolver + `Create`/`UpdateStationInput`。
- `scripts/seed_rbac.py`：`station.view_pii` 逐角色 grant。`station.review` 沿用既有 grant，未動。
- `app/services/geo_validation.py`：新增 `normalize_contact_fields`，由 `station.py` 的
  `create_station`/`update_station` 與 `ticket.py` 的 `create_ticket` 共用。`stations.contact_*` 與
  `tickets.contact_*` 雖是各自獨立的欄位（決策 2），寬度卻相同（100/100/50），所以共用一組上限。理由同
  `normalize_photo_url`：欄位短、asyncpg 的截斷錯誤會把整句 SQL 連參數一起回給呼叫端。
  **`updateStation` 的聯絡欄位是 PR #31 新開的寫入口**，當時沒帶驗證。
  ➖ **「被驗證的字串」與「被寫進資料庫的字串」必須是同一個。** 所以這個函式一次做完 strip 與長度檢查、
  回傳正規化後的 dict，呼叫端存回傳值而不是原始參數。第一版把兩件事拆開——檢查 `len(val.strip())`、卻存
  `val`——於是 10 個前置空白 + 95 個字元通過了 100 字元的檢查，再由 asyncpg 把整句 INSERT 連 `stations`
  全部欄位回給呼叫端（PR #40 review round 3）。尾端空白驗不出這個洞：PostgreSQL 對超長但多出來的字元
  全是空白的值會靜默截斷而不報錯，所以只有前置空白會重現，而當時新增的六個 parametrize case 全是純長
  字串。
  ➖ 同一個理由，`photo.py` 的 `validate_photo_url` 一併改名為 `normalize_photo_url` 並回傳 strip 過的
  url，由 `attach_photo_to_geometry` 存回傳值。舊版是「驗證函式 strip 進區域變數、寫入端自己再 strip
  一次」——兩次 strip 剛好一致，但那正是聯絡欄位出事的形狀，只差沒被踩到。現在這個 invariant 由回傳值
  結構性保證，不再靠兩處自律。
  ➖ **strip 後為空字串者存 `None`**（空白即「沒填」，`masking.py` 對 falsy 一律短路，`""` 與 NULL 在輸
  出端等價）。唯一例外由呼叫端用 `required=` 指名，因為兩張表在這裡不一致：`tickets.contact_name` 是
  NOT NULL（`models/request.py`），`stations.contact_name` 可為 NULL（`models/geo.py`）。一律轉 NULL
  會讓 `createTicket(contactName: "   ")` 撞 IntegrityError——在裝上 `MaskErrors` 之後就是一句
  `Unexpected error.`，把一個純粹的 400 包裝成伺服器故障。所以 required 欄位在 service 層擋掉、給
  `contact_name is required`。**不要把這兩條路徑合併成一句 `val or None`。**
- `app/graphql/schema.py`：掛上 `MaskErrors`（`_should_mask` allow-list）。**這原本規劃另開 PR，改成
  在本 PR 一起做**，理由與更正如下。
  ➖ 逐欄位補長度驗證是打地鼠，因為問題的層級不在欄位。**真正的規則是「Strawberry input 的 `str` 落進
  `varchar(n)`」**：REST 側一直是乾淨的，因為 `app/schemas/*.py` 每個欄位都帶 pydantic `max_length`；
  Strawberry 的 input 型別完全不帶長度約束。所以這是整個 GraphQL 寫入面的問題，不是聯絡欄位的問題。
  實測（皆非 #31/#40 引入）**7 個 mutation、23 個欄位級入口**會把整句 statement 連欄位清單回給呼叫端：

  ```
    createStation            type(50) opHour(100) source(50)
      .secondaryLocation     county/city/poleId/poleType(50)
                             lane/alley/no/floor/room(20)
    updateStation            type(50) opHour(100)
    createClosureArea        status(50)          updateClosureArea  status(50)
    createStationProperty    propertyType(50) propertyName(100)
    createTicket             title(200) priority(20) taskType(50) disasterType(50)
    reviewStationSuggestion  核准時 -> UPDATE stations ...
  ```

  最後一個是間接路徑，也是「逐欄位驗證」根本擋不到的證據：`station_update_suggestions.new_value` 是
  無上限的 `String`，超長值先存得下，等到核准時 `setattr` 才寫進窄欄位，於是 statement 洩給**審核者**
  而不是投稿者。建議入口本身沒有任何地方可以攔。
  ➖ **更正原本的延後理由。** 舊版寫「會改動現有測試斷言的錯誤字串」——實測不成立。全 suite 的錯誤訊息
  斷言只有兩種來源：service 層的 `ValueError`（ADR-013/014 的約定）與 authz 的 `HTTPException`
  （`Permission Denied.` / `Not Found.`），兩者都在 allow-list 內原樣通過；第三種是 graphql-core 自己的
  input coercion（`not a valid value`），`original_error is None`，也放行。裝上 extension 前後皆
  `505 passed`，零改動。
  ➖ **由此產生一條新約定：要讓客戶端看到的錯誤必須是 `ValueError`（或 `HTTPException`）。** 其他型別一
  律變成 `Unexpected error.`。新增自訂例外類別時若不繼承 `ValueError`，訊息會無聲消失。
  ➖ **遮罩不犧牲可除錯性。** strawberry 在 extension 改寫 result **之前**就跑完 `Schema.process_errors`
  （`strawberry/schema/schema.py` 的 `_execute` 內有註解明說這是為了 `MaskErrors`），
  `StrawberryLogger` 帶 `exc_info` 記錄原始例外。實測確認：客戶端拿到 `Unexpected error.`，
  `strawberry.execution` logger 同時仍印出完整的 `StringDataRightTruncationError` 與 `INSERT INTO
  stations (...)`。不要因為「錯誤看不到了」而把它拆掉。
  ➖ 服務層的逐欄位驗證**沒有**因此變成多餘：`contact_*` 與 `photos.url` 仍需要給出可行動的 400
  （`must be at most 100 characters`），而不是一句 `Unexpected error.`。但既有的三組「錯誤訊息不含
  SQL」測試在裝上遮罩後會**單靠遮罩就通過**——把 service 的驗證刪掉也還是綠的。所以那幾個測試都補了正向
  斷言（`must be at most` / `Photo url`），讓它們證明的是驗證而不是遮罩。已用 mutation 驗過：補之前刪掉
  `normalize_contact_fields` 是 3 passed，補之後是 3 failed。
- **未解決、不在本 ADR 範圍**：`stations`/`tickets` 的聯絡欄位仍以明文進 `audit_logs`（trigger 只濾
  `password_hash`）——PR #31 review LOW 7，待統一的 audit-log PII 政策。
- **未解決、不在本 ADR 範圍**：FR-023 要求的「回報不當照片」流程尚未實作。`detachStationPhoto` 只補上了
  moderator 的「動作」，缺的是「佇列」——依 spec 006 應建在 `FlaggedItem`（`entity_type`/`entity_id`/
  `flag_category`）與 FR-031/032 的 flagged-items queue 之上，再接上這裡的 `detachStationPhoto`。另開 PR。
- `app/db/session.py` 補上 `expire_on_commit=False`（**修掉一個既存 bug，非本次新增**）：實作決策 3 的
  遮罩 resolver 時發現，任何 mutation 只要回傳型別上掛了會讀 actor 的 async field resolver，就會炸
  `MissingGreenlet`。成因是 service 一 commit 就 expire 了 session 內所有實例（含
  `info.context["user"]`），接著 `resolve_scope` 讀 `actor.uuid` 觸發 lazy reload，而 async 下的 expired
  attribute 只能靠 sync IO 重載。`createStation { contactName }` 與 `createTicket { contactName }` 皆
  中彈——後者早於 PR #31（ADR-029 的 ticket 遮罩就有），只是既有測試從未在 mutation 回傳裡選過聯絡欄位，
  所以沒人發現。

#### ADR-285 站點改為手動指派給單一 team，不再跟著 zone 走（推翻 ADR-049 的站點部分）
> **狀態：ACCEPTED（2026-09-23）。** 決策 5（gov 管所有站點，含 gov member）與「gov member 也可指派」
> 已由產品端（Carol）於 2026-09-24 在 Discord backend 頻道確認。

**白話**：zone 繼續管通報單與任務；站點改成「派給哪個 team，就由哪個 team 管」，一站只派一隊。gov 可以管
所有站點，也只有 gov（admin 與 member）和 super_admin 能派。

**Context**：ADR-049 讓所有 geo 資源的管轄權由地理決定——座標落在誰被指派的 WorkZone 裡，誰就能管。這對
通報單成立（「這一區的求助由這支隊伍處理」），對站點不成立。產品端的結論（2026-09-22，含 Discord backend
頻道）：

- 站點是由某個單位**營運**的據點，不是某塊轄區裡的事件；「站點跟著 zone 走是錯誤的」。zone 只管 ticket/task。
- 站點「只能手動單一指派」，「以 team 為單位」；預設歸建立者的 team。
- 站點多半由後台匯入（single entry / batch import），不是現場回報。

現況下站點與 team 之間沒有任何資料連結（`models/geo.py:20-21`），能管到站點的只有 zone
（`core/rbac_scopes.py:95-110,143-160`），通知另外複製了一份同樣的判斷（`services/notification_resolver.py:134`）。
順帶一提，zone 制下 `update_station` 只用舊座標做第二關（`services/station.py:184-191`），能把站點搬出自己
的 zone——改成指派制後此問題自然消失。

ADR-048 當初拒絕資源上的 team 歸屬，理由是「gov 把東西交給 NGO 就得轉移歸屬，gov 因此失去存取」。本條以
決策 5 處理這點：gov 的權限不來自歸屬，所以派給 NGO 不會讓 gov 失去存取。

**Decision**：

1. **資料**：`stations.team_uuid`，nullable FK → `teams.uuid`（`ON DELETE SET NULL`，與決策 8 一致），加 index。
   放在 `stations`，不放回 `base_geometries`——通報單與封路區域不受影響。null＝未指派。
2. **範圍只有站點**：ticket/task 照舊由 zone 管（ADR-049）；封路區域照舊（`map.*` 目前只有 super_admin，
   `scripts/seed_rbac.py:101`）。站點的子資源（屬性、照片、修改建議）跟著父站點走，同 ADR-052 的借用方式。
3. **scope 從 `zone` 改成 `team`**：team 角色在站點上的 grant——admin 的 `view_pii`/`view_history`/`edit`/
   `delete`/`review`/`export`，member 的 `view_pii`/`view_history`/`edit`——由 `zone` 改為 `team`，比對
   `stations.team_uuid` 與當前身分的 team。seed 是 additive bootstrap（ADR-055，`ensure_role_grant` 不改既有
   grant），所以既有 DB 另以 alembic 資料 migration 改：凡 `station.*` 的 grant——角色的
   `role_permission_assign` 與個人的 `user_permission_assign`（`models/rbac.py:51,110`）——目前值為 `zone` 者改為
   `team`。`zone` 在站點上已不再有意義，`team` 是最接近的對應。**runtime 已被改成其他值的 grant 不動**，尊重
   ADR-055「runtime DB 才是事實來源」。downgrade 只能把站點上的 `team` 全部改回 `zone`，無法分辨哪些原本就是
   `team`；在本條之前站點上的 `team` 永遠不成立，所以實際上沒有這種 grant。
4. **指派**：新增 `station.assign`。seed 發給 super_admin 與 team admin、member（`all`），執行時再擋掉非 gov
   team，並列入 `GOV_TEAM_ONLY_PERMS`——與 `work_zone.assign` 同一套做法（`services/work_zone.py:26-46`，
   ADR-063/064）。member 也有，是因為 gov member 可能是執行事務的區域指揮官（例：救災 1–10 區指揮官），admin
   則是局長、總指揮官這一層（Carol，2026-09-24）；`work_zone.assign` 仍只發給 admin。取消指派＝設回 null。
   通知：指派時通知新 team 的 admin，取消指派時通知原 team 的 admin，從 A 改派給 B 兩邊都通知。只檢查
   capability、不對著站點比對 scope（同 `work_zone.assign`）：若對著站點比對，`team` grant 會對未指派的站點
   回 404，而那正是 gov 要指派的站點。權限檢查在鎖定站點列（`FOR UPDATE`）之前，被拒的呼叫者不會拿到鎖。
5. **gov 管所有站點（Carol，2026-09-24 確認）**：gov team 身分在站點上的 `team` scope **視同 `all`**，不論該站
   派給誰或未指派；NGO 的 `team` scope 只比對 `team_uuid`。gov 與 NGO 共用 admin/member 角色
   （`seed_rbac.py:132,184`），無法用 seed 表達，因此在 checkpoint 1 依當前身分 team 的 `type` 提升。
   提升放在 `resolve_scope`（`core/security.py:352`）：它是唯一入口，`require_scope`、REST 的
   `PermissionChecker`、時間軸、匯出、PII resolver 都經過它，改一處就涵蓋全部。提升看的是 team 的類型、
   不看角色，**gov member 與 gov admin 一樣**：可以修改任何站點（含 NGO 負責的）、看得到所有站點的完整
   聯絡人——這是刻意的，理由同決策 4 的區域指揮官。只提升 `team`：gov member 的 `station.delete` 仍是
   `own`。範圍包含刪除與聯絡人：gov admin 可刪除、並看得到所有站點的聯絡人。capability catalog 要能顯示
   這條規則（同 `GOV_TEAM_ONLY_PERMS`），否則後台矩陣顯示的 `team` 與實際行為不符。只提升
   `status = 'active'` 的 gov team；`require_gov_team` 同樣只放行 active 的 gov team。停用或暫停的 team
   連一個站點都不能被指派（`assign_station` 與 zone 指派同樣要求 target team active，見上方 zone 指派的
   create-time 檢查），不應反而管得到全部站點，也不應能指派站點或管理 zone（畫、改、刪、指派）。
6. **建立時自動指派**：以 team 身分建立的站點，`team_uuid` 設為當前身分的 team；以平台身分建立（含民眾）則為
   null。批次匯入走同一條建立路徑（`services/bulk_import.py` → `create_station`），自動適用。
7. **未指派的站點**：建立者（`own`）、super_admin（`all`）、gov（決策 5）可管。沒有這條，民眾建的站在 gov
   指派前，修改建議將無人能審。
8. **team 被刪除 → 名下站點變成未指派。** 目前 app 內沒有刪除或停用 team 的功能（team 服務只有
   `create_team`/`list_teams`，`services/admin.py:361-374`；`Team.delete_at`/`status` 無人寫入）。之後實作刪除
   時必須同時清空 `stations.team_uuid`；在那之前，讀取時把指向已刪除 team 的站點當作未指派。權限面不受影響：
   已刪除 team 的身分無法啟用（`repositories/active_identity_repository.py:31`）。
9. **時間軸**：`stations.team_uuid` 的變更顯示為 team 名稱，放一般層。這是 ADR-143「外鍵不上時間軸」的第二個
   例外，比照 `actor_uuid`（`services/history_fields.py:174-176`）。team 名稱不是 PII。已刪除的 team 在時間軸上
   仍顯示原名——時間軸記的是「當時由誰營運」；決策 8 的「當作未指派」只適用於站點現況的讀取。
10. **通知**：`resolve_gov_and_zone_ngo` 的「站點落在哪些 NGO 的 zone 裡」改為「站點指派給哪個 team」；gov 端
    照舊。函式隨之改名為 `resolve_gov_and_station_team`。
11. **API**：站點對外多一個「指派的 team」（id 與名稱），**所有人都看得到，含匿名訪客**——「這個站由哪個單位
    營運」是公開資訊。這是刻意的例外：`team.view` 不是公開權限，但這裡只露出 team 名稱，不露成員。站點查詢
    可依指派的 team 篩選，也可只列未指派的站（gov 的待指派清單）。

**取代關係**：

- ADR-049「管轄權由地理決定，不由歸屬」「`resource.team_uuid` 整欄移除」——**對站點不再成立**；ticket、task
  維持。ADR-049「`team` 僅用於團隊成員管理」同樣對站點不再成立。
- ADR-128（Spec 016）「團隊角色用 `zone` 而非 `team`」——站點改為 `team`；通報單維持 `zone`。
- 附錄 A 的 `team` 列同步更新。

**後果**：

- 所有把站點包成 `SimpleNamespace` 送進引擎的轉接器都寫死 `team_uuid=None`（例：`services/station.py:285`、
  `services/photo.py:145`；`graphql/geo/types.py:143` 則根本沒帶這個欄位），必須改帶真值，否則 `team` scope
  永遠不成立，而且是無聲的。
- `in_scope` 的 TEAM 分支寫死讀 `team_uuid`（`core/rbac_scopes.py:91`），`scope_filter` 則讀
  `__team_scope_attr__`（l.138）。欄位就叫 `team_uuid`，兩邊都能用，但這個不一致仍在。
- **站點權限不要再設成 `zone`。** 引擎沒有改，`zone` 在站點上仍會照地理判斷；而同一身分若同時持有 `zone`
  與 `team`，最寬勝會選 `zone`，gov 的提升（決策 5）就不會發生。決策 3 的 migration 會把既有的 `zone` 轉掉，
  所以只有之後在 `/api/v1/admin/rbac` 手動設 `zone` 才會踩到。
- 寬度順序 `zone > team > own`：team 角色在站點上不再持有 `zone`，兩者不會衝突。但 `team` 比 `own` 寬，
  team 身分下的 `team` 會蓋過 `own`：用 team 身分時，改不了「指派給別隊或未指派」的自建站。team member 自己
  建的站會自動派給自己的 team，所以這只發生在兩種情況：站點被改派出去（刻意的：改派就是交出管理權），或
  站點是用另一個身分建的（平台身分或另一個 team）——這時切回建立時的身分即可。
- 釘住 zone 行為的站點測試要改寫（`tests/test_rbac_scopes.py`、`test_authz.py`、`test_scope_by_identity.py`、
  `test_suggestion_review_scope.py`、`test_graphql/test_station_photo.py`、`test_bulk_export.py`、
  `test_bulk_import_station.py`、`test_bulk_permissions.py`、`test_history_permissions.py`、
  `test_notifications_db_integration.py`）。其中 `test_history_permissions.py` 的
  `test_team_roles_never_get_team_scope_on_a_geo_resource` 是釘住 ADR-128 的守門測試，會直接擋住本條，要改成
  「站點例外」而不是刪掉。
- 文件與註解要同步：`scripts/seed_rbac.py:153-155` 的「`zone`, never `team`」、`RBAC_RESOURCE_ROLE_MATRIX.md`。

#### ADR-286 通報單的聯絡方式開放給承接者；承接名單改由 `ticket.view_history` 把關
> **狀態：ACCEPTED（2026-09-30）。** 規則由團隊於 2026-09-28 確認；範圍與做法由產品負責人於同日拍板。
> 2026-10-11 由產品負責人收緊（#61 第二輪 review）：聯絡方式從「登入就看得到」改為「承接者看得到」，見第 1、6 點。

**白話**：求助者的聯絡方式（姓名、電話、Email），建單者、協調者，以及承接了這張單某筆需求的志工看得到，其他
登入者與訪客看到遮罩；兩個檢傷欄位登入就看得到；誰承接了哪筆需求，仍然只有建單者與協調者看得到。

**Context**：一般帳號的 `ticket.view_pii` 是 `own`，看到的聯絡人是遮罩（王◯◯、09*****678），承接之後也不
解鎖，志工到了現場不知道找誰。團隊 2026-09-28 確認：所有登入的人都看得到聯絡方式，不限承接者；訪客仍遮罩。

同一個能力還把關了三樣東西：兩個檢傷欄位 `person_trapped_reported`／`immediate_danger_reported`（ADR-254）、
任務的承接名單 `assignments`（每筆承接的帳號 uuid）、時間軸的 PII 層（Spec 016）與匯出的聯絡欄位。地址不在
其中：ADR-281 已把它移到 `ticket.view_detail`。

2026-10-11（#61 第二輪 review）：第 6 點只遮了列表，但列表每一列都帶 `uuid`，而單張 `ticket(uuid)` 對任何
登入者給完整聯絡方式。GraphQL 可以在一個請求裡用別名查幾百個 `ticket`，reviewer 用新註冊的帳號一個請求就拿到
200 支電話；GraphQL 沒有限流（`graphql/router.py` 沒掛 dependency），也沒有別名數量限制，一張一張查也一樣。
也就是任何願意註冊的人都能把所有求助者的電話抄走，而災區最常見的正是假冒救援或募款的詐騙。產品負責人決定
只收聯絡方式、改成承接者看得到；檢傷欄位、地點、描述維持登入可見，因為志工要靠它們決定去不去。

**Decision**：

1. **每個角色**的 `ticket.view_pii` 都是 `all`：`user` 由 `own`、team `admin`／`member` 由 `zone` 改過來，
   `data_auditor`、`super_admin` 本來就是。做法同 ADR-281 對 `view_detail`：仍是 capability＋scope，要收回只要在
   `/admin/rbac` 縮 scope，不必改程式。team 角色一起改，因為同一時間只有一個身分生效（ADR-097），team 身分不能
   看得比一般帳號少。不進 `PUBLIC_PERMS`，訪客照舊遮罩。

   **聯絡人姓名、電話、Email 在 `view_pii` 之外還要二擇一**（2026-10-11 收緊）：這張單的 `ticket.view_history`
   （建單者 `own`、責任區的 team `zone`、稽核與超管 `all`），或目前在這張單某筆**未刪除**的需求上有承接
   （`TicketType._compute_contact_visible`、loader `ticket_claimed_by`）。單張 `ticket`、列表 `tickets`、
   `myTaskAssignments`、`myTickets` 都是同一條。釋出名額會刪掉承接紀錄（`unassign_task_actor`），所以釋出後回到
   遮罩；需求被刪除時已經通知過「不用前往」，那筆承接也不再算。`view_pii` 仍是外層的能力：在 `/admin/rbac`
   把它縮回 `own`，承接者也一樣看不到。
2. **兩個檢傷欄位跟著公開**：當初遮起來，是因為「只有能據以行動的人需要」（`graphql/tickets/types.py` 的
   `person_trapped_reported`）；志工現在就是要據以行動的人。2026-10-11 聯絡方式收緊時，它們**不跟著收**：志工在
   承接前就要靠它們判斷要不要去。
3. **承接名單改由 `ticket.view_history` 把關**，不再跟著 `view_pii`。`createdBy`（`view_detail`，登入即可見）
   加上承接後看得到的聯絡人姓名，已經能把帳號對到真名；承接名單若也公開，任何登入者都能追出某位志工接了哪些需求、
   何時接，等於志工行蹤外露。`view_history` 保有 `view_pii` 原本的分級（`user` `own`、team `zone`、稽核與超管
   `all`，ADR-128），而時間軸本來就會把承接人顯示成名字（ADR-143），所以不新增能力。前台沒有任何查詢讀
   `assignments`，畫面不受影響。
4. **既有資料庫**：seed 是 additive bootstrap（ADR-055），另以資料 migration `65c5196498fb` 把仍停在舊預設值的
   grant——`user` 的 `own`、`admin`／`member` 的 `zone`——改為 `all`。runtime 已被改成其他值的 grant、個人
   grant、seed 沒定義的角色都不動。downgrade 把這三個角色的 `all` 改回舊預設值。
5. **需求的審核狀態 `TicketTaskType.moderationStatus` 也由 `ticket.view_history` 把關**（2026-10-08 補）。它原本
   是公開欄位，訪客也拿得到；民眾建的需求預設都是 `pending_review`，對外看起來每一筆都「待審核」，後台退回
   （`rejected`）也被所有人看到。時間軸本來就把它放在稽核層（Spec 016）。跟承接名單一樣交給 `view_history`：
   建單者看自己的、team 看責任區、稽核與超管看全部，其他人拿 null。每個 seed 角色的 `ticket.edit` 範圍都在
   `view_history` 範圍內，所以會審核需求的人讀得到自己設的值。
6. **`tickets` 列表裡的兩個檢傷欄位另要 `ticket.view_history`**（2026-10-08 補，#61 review）：列表一頁一頁翻，
   等於把每一張單的「有人受困」交給任何新帳號，所以列表裡除了 `view_pii` 還要 `view_history`（建單者、責任區的
   team、稽核與超管），點進單才看得到。同時列表一頁最多 200 筆（前台地圖一次要 200，`TICKET_LIST_MAX_LIMIT`）。
   聯絡方式原本也在這一點（列表另要 `view_history`、單張登入即可），但單張查詢繞得過去（見 Context），2026-10-11
   併入第 1 點的規則，單張與列表一致。前台的承接確認框與詳情抽屜用單張 `ticket`，承接前看到遮罩，承接後在
   「我承接的」（`myTaskAssignments`）看到完整的。

**不受影響**：時間軸要先有 `ticket.view_history`（一般帳號 `own`），一般帳號本來就只看得到自己單的時間軸，而
自己的單原本就有 `view_pii`；匯出要 `ticket.export`，一般帳號沒有；地址自 ADR-281 起由 `view_detail` 把關。

**取代關係**：

- 原本「承接之後聯絡方式仍維持遮罩」的規則作廢：承接正是解鎖聯絡方式的條件（2026-10-11）。
- 團隊 2026-09-28「所有登入的人都看得到聯絡方式，不限承接者」：2026-10-11 由產品負責人收緊為承接者（見 Context）。
- ADR-128「時間軸的分級與 `view_pii` 完全一致」對通報單不再成立（站點照舊）：時間軸維持原分級，`view_pii`
  放寬。`tests/test_history_permissions.py` 的 mirror 測試改為只比對站點。
- ADR-281 ➕「聯絡資料與兩個檢傷欄位維持 `ticket.view_pii`（一般帳號 `own`）」：能力照舊是兩個，「在哪裡」與
  「找誰」仍分開，但 `own` 改為 `all`。

**後果**：

- 要看聯絡方式得先承接。承接會通知建單者（`task_claimed`，「某某 承接了你的『…』」）並佔掉名額，大量收集
  等於對每位求助者各發一則「我要來了」，很顯眼。擋不住的是真的承接了再看——那是規則本身的內容。
- 前台的請求一律用 `user` 身分（ADR-289），所以協調者在前台只看得到自己的單與自己承接的單的聯絡方式；責任區的
  要在後台、切到 team 身分看。
- 沒有需求、或需求都已滿／已關閉的單，新來的志工承接不了，也就看不到聯絡方式。也沒有要他去做的事，所以合理。
- 匯出的聯絡欄位只看 `view_pii`（`services/bulk_export.py:_row_decider`）。依 seed，持有 `ticket.export` 的角色
  在它匯得出的列上都有 `view_history`，結果一致；runtime 把 `ticket.export` 給沒有 `view_history` 的角色時要重新評估。
- 承接名單與聯絡方式的可見性從此綁在時間軸的能力上：日後放寬 `ticket.view_history` 時要一併考慮兩者。
  `tests/test_seed_rbac.py::test_who_claimed_a_need_stays_with_the_requester_and_coordinators` 會擋下。
- 規則釘在 `tests/test_graphql/test_ticket_contact.py`（含一個請求用別名查多張單的回歸測試）。
- GraphQL 測試的角色（`tests/test_graphql/conftest.py`）補上 `ticket.view_history`，比照 seed。
- 文件同步：`RBAC_RESOURCE_ROLE_MATRIX.md` 的 `ticket.view_pii` 列與「PII 遮罩」一段。

---

#### ADR-300 `data_auditor` 可審核與撤銷站點修改建議（推翻 ADR-049「稽核員只讀」）

> **狀態：ACCEPTED（2026-10-01）。** PR #57 review（jujuyuzu）指出 seed 已發出這兩個能力、但與 ADR-049 矛盾，使用者決定保留並補記本條。
>
> **補充**：同一欄位每一筆建議的審核結果，以及審完通知建議者，見 ADR-457。

**白話**：稽核員仍然不能直接改站點，但可以決定群眾的修改建議，也可以把任何一次決定撤回。

**Context**：ADR-049 拿掉 `data_auditor` 的 `station.review`，理由是「稽核員只讀」。修改建議改成合併制之後
（一次決定某欄位的全部待審建議、寫入審核者的值、記下前後值），需要一個平台層、不受 team 指派限制的角色：

- 決定建議：未指派的站點與民眾建的站，原本只有 super_admin 與 gov 能審（ADR-285 決策 7）。
- 撤銷合併：審錯了要能還原。撤銷是監督動作，不該只有 super_admin 做得到。

**Decision**：

1. `data_auditor` 持有 `station.review=all` 與新的 `station.revoke=all`。`station.revoke` 只發給 `data_auditor`
   與 super_admin；team 角色只能審、不能撤。
2. 其餘寫入能力照舊沒有：不能新增、編輯、刪除站點，不能提出建議（無 `station.contribute`），不能匯入。
3. 合併的寫入範圍受限：只能寫「有待審建議」的欄位（其他欄位是 `station.edit` 的事），每次合併在
   `station_suggestion_merges` 記下前後值，兩張表都有 audit trigger。

**取代關係**：

- ADR-049「`data_auditor` 拿掉 `station.review`」與 seed 角色矩陣中「`data_auditor`：唯讀……**無** review」。
- ADR-097（Spec 010）的例外理由「`data_auditor` 不持有寫入能力」改為「不持有市民能力」；例外本身不變，
  因為 `data_auditor` 仍沒有 `station.contribute` 等市民能力。

**後果**：

➖ 審核者可以把有待審建議的欄位改成任何值（合併寫入的是審核者自己的值，不必是建議值）。這是合併制的設計，
   對每個審核者都一樣；稽核員因 `all` 而影響範圍最大。由前後值紀錄、audit log 與撤銷兜底。
◾ 不另加「審核者不得決定自己提出建議的欄位」：`data_auditor` 沒有 `station.contribute`，提不出建議，
   這條只會限制到 team admin 與 super_admin，暫不需要。
◾ Spec 015「`data_auditor` 不能匯入」照舊。

---

#### ADR-311 互助地圖三種區域：`area_polygons` 繼承樹、危險區恆公開、責任區只給登入者、三種區域同一道閘門

> **狀態：ACCEPTED（2026-10-04）；2026-10-11 修訂第 5、8 點；再修訂第 5、8 點。** 互助地圖區域類型 ticket（Sucre 2026-09-27 裁定三種區域）；
> 2026-10-11 需求更新：指派區（責任區）一經設立，前後台皆需公布被指派的組織名稱。
> 再修訂：PM 裁定未登入的訪客看不到責任區，因為政府與 NGO 不希望公開自己負責的確切範圍；登入者照舊。
> 這和 ADR-422 不讓訪客看 `responsibleTeams` 的理由不同：那裡是怕團隊名稱說出單落在責任區邊界的哪一側（位置精度），
> 這裡是組織根本不希望自己的責任區被公開。

**白話**：地圖上畫的區域分三種——危險區、責任區、標示區，全部放進同一棵表繼承樹。危險區一律公開；
責任區連同被指派的組織名稱，只給登入的人看，未登入的訪客完全看不到（政府與 NGO 不希望公開確切範圍）；
只有標示區有「前台可見」開關，訪客也照這個開關。三種都只有 super_admin 與 gov team 能畫。

**Context**：原本危險區是 `closure_areas`（`base_geometries` 的子表），責任區是獨立的 `work_zones`。
標示區不存在，沒有團隊的責任區與標示區分不出來，兩張表都沒有前台可見欄位。危險區的寫入用 `map.add/edit/delete`，
只有 super_admin 持有。

**Decision**：

1. 新增 `area_polygons`（`base_geometries` 的 joined-table 子表，欄位 `name`/`note`/`is_public`），幾何只收
   Polygon / MultiPolygon，由唯一的寫入服務 `app/services/area.py` 檢查。
2. `closure_areas` → `hazardous_zones`、`work_zones` → `team_zones`，皆為 `area_polygons` 的子表；
   `closure_areas.comment` 併入 `area_polygons.note`。
3. 標示區（`mark_zone`）只是一個多型身分，沒有自己的表——它沒有 `area_polygons` 以外的欄位。
4. `team_zone_assign.zone_uuid` 改指向 `team_zones`：只有責任區能掛團隊，標示區與危險區不可能擴大任何 team 的
   `zone` scope。責任區建立時必須帶一個團隊（與第一筆指派同一次 commit），且不能移除最後一個團隊；一區可多隊。
5. 危險區與責任區 `is_public` 恆為 true：建立時強制、更新時拒絕關閉、`hazardousZones` 不依此過濾。只有標示區預設 false。
   責任區的 true 只對登入者算數：未登入的訪客看不到任何責任區，因為被指派的組織不希望公開自己的確切範圍。
6. 唯一的類型轉換是標示區 → 危險區（`promoteMarkZone`，保留 uuid/名稱/備註並轉為公開）；沒有反向或其他轉換。
7. 三種區域的寫入都走 `work_zone.*` + `_require_gov_zone_authority`；`map.add/edit/delete` 刪除（`map.view` 保留給公開讀取）。
8. 公開讀取 `areas(bounds)` 只回傳 `is_public` 的區域，`assignedTeams` 列出責任區被指派的團隊（名稱與類型，非個資）；
   `includePrivate: true` 需要 `work_zone.view`，只會多出隱藏的標示區。未登入的訪客另外拿不到任何責任區——
   沒有形狀、名稱、團隊，`totalCount` 也不算進去；危險區照舊、標示區照開關。登入者看到的不變。

**取代關係**：BE-028 的 `closure_areas` 與 DATA-005 的 `work_zones` 表；`map.add/edit/delete` 三個能力。

**後果**：

➕ 一個 `areas(bounds)` 查詢就能畫出呼叫者在公開地圖上看得到的所有區域；三種區域共用一套寫入與 bbox 程式。
➖ 訪客的地圖上沒有責任區，看不出哪個組織負責哪裡；要看就得登入。
➖ `scope_filter` 的 ZONE 分支必須把 zone 取別名：zone 與被過濾的資料列共用 `base_geometries`，不取別名時
   EXISTS 會關聯到資料列自己，而每個幾何都包含自己。
◾ 本次 migration 不保留區域資料：本地只有 `seed_mock_scenarios.sql` 載入的假資料。

---

#### ADR-312 審核單與需求只看 `ticket.review`；團隊 member 與資料檢核員也有
> **狀態：ACCEPTED（2026-10-08）。** 產品負責人於 #61 review 時拍板：審核是後台的事，資料檢核員要能審核所有
> 單與需求，團隊 member 也要能審核。

**白話**：民眾改不了自己單的審核結果；後台的團隊 admin、member 審核自己責任區的單與需求，資料檢核員與超管審
核全部。

**Context**：單的 `verification_status` 早就拆成 `reviewTicket`、要 `ticket.review`（見上方 `review_ticket`
那一段）。但需求的 `moderation_status`、單與需求的 `review_note` 仍走 `updateTicket`／`updateTicketTask`，只查
`ticket.edit`。一般帳號對自己的單有 `ticket.edit` `own`，所以能把自己的需求標成 `approved`、在自己的單上寫審
核備註。另一頭，`ticket.review` 只有 admin（zone）與 super_admin（all），team member 能審核只是因為它有
`ticket.edit` `zone`；資料檢核員能審核站點修改建議（ADR-300），卻不能審核單與需求。

**Decision**：

1. **審核欄位只看 `ticket.review`**：`updateTicket` 的 `reviewNote`、`updateTicketTask` 的 `moderationStatus`
   與 `reviewNote`（`services/ticket.py:REVIEW_FIELDS`）。一次改動只帶審核欄位時只查 `ticket.review`；也帶其他
   欄位時兩個都查；沒帶審核欄位時照舊只查 `ticket.edit`。scope 檢查對象不變：單看單本身，需求借單的位置
   （ADR-052）。
2. **seed 補授**：team `member` `ticket.review` `zone`（同 admin），`data_auditor` `ticket.review` `all`。seed 是
   additive bootstrap（ADR-055），既有資料庫重跑 seed 就會補上，不需要資料 migration。`user` 不授。
3. `data_auditor` 的寫入能力從站點修改建議的審核（ADR-300）擴大到單與需求的審核。它仍沒有 `ticket.edit`，改不了
   單與需求的內容。

**後果**：

- ➕ 審核結果只有後台改得了，`reviewNote` 也一樣。
- ➕ 資料檢核員能審核所有單與需求，team member 審核自己責任區的。
- ➖ `tests/test_seed_rbac.py` 對 `data_auditor` 的例外說明改為「寫入只有審核（ADR-300、ADR-312）」。
- ➖ 前台若曾讓建單者寫 `reviewNote`，現在會被拒（目前前台沒有這種畫面）。

---

#### ADR-324 每個後台身分都讀得到專案設定（`project.view`）；改設定仍只有超管
> **狀態：ACCEPTED（2026-10-17）。** 2026-10-14 定案（方案 A）：資料檢核員、團隊 admin、團隊 member 都給。

**白話**：後台每一頁的側欄都顯示目前的災害，所以每個後台身分都要讀得到專案設定；改設定仍然只有超管。

**Context**：功能 013（ADR-090）加 `project.view` 時只給了超管，那時還沒有後台外殼。新後台（#66）的側欄每一頁都讀
`GET /api/v1/admin/project-settings`，顯示災害名稱與第幾天；這支要 `project.view`，所以資料檢核員、團隊 admin、
團隊 member 用後台時，每一頁的側欄都是 403。

**Decision**：

1. **seed 補授**：`data_auditor`、團隊 `admin`、團隊 `member` 各給 `project.view` `all`。專案設定整個部署只有一筆，
   `services/project_settings.py` 只做 checkpoint 1：任何不是 `none` 的 scope 都會放行（`services/authz.py`
   的 `require_scope`），寫 `all` 才跟實際行為一致。
2. **`user` 不授**：前台不讀專案設定；通報表單要的災害類型清單，從 ADR-263 起由公開的 `ticket.view` 把關。
   （2026-10-25：前台頂欄的事件名稱改讀公開的 `currentDisaster`，只有名稱與簡稱，`user` 仍不授
   `project.view`，見 Spec/013 的 ADR-392。）
3. **`project.edit` 不動**，仍只有超管：改災害類型會連動整批動態欄位的可見性（ADR-090）。
4. seed 是 additive bootstrap（ADR-055、ADR-064），`deploy.sh` 每次部署都重跑 seed，既有資料庫就會補上，不需要資料
   migration。

**後果**：

- ➕ 後台外殼對每個後台身分都能用。
- ◾ 多讀得到的只有專案設定本身（名稱、災害類型、開始時間）。`project.view` 目前只把關這一支 endpoint：
  `services/project_settings.py` 的 `list_disaster_types` 也檢查它，但沒有呼叫者；GraphQL 的 `disasterTypes` 走
  公開的 `ticket.view`（ADR-263）。
- ➖ 要等後台的請求改用後台身分（登入 PR 的 `X-WG-Realm: admin`）上線，才不必另外切換。在那之前登入一律落在
  `user`（ADR-290），後台沒先切換身分（`POST /api/v1/auth/switch-identity`）的話，側欄照樣 403。

---

#### ADR-332 站點的內部備註 `comment` 由 `station.view_pii` 把關，範圍外讀到 `null`
> **狀態：ACCEPTED（2026-10-17）。** 使用者 2026-10-17 拍板用 `station.view_pii`。

**白話**：站點的內部備註只給看得到這個站點聯絡方式的人；訪客和其他民眾拿到空值。

**Context**：`StationType.comment` 的欄位說明寫著「Internal admin comment, not shown to the public」，但
`from_model` 直接回傳 `m.comment`，沒有任何權限檢查。2026-10-17 在 staging 用訪客身分查 `stations`，25 個站點
裡有 8 個拿到內部備註，例如「水退後已撤站，記錄未更新 (stale)」「與 b…07 疑似重複」。前台的站點詳情在沒有描述
時，還會拿 `comment` 當描述顯示。操作紀錄（016）也把站點的 `comment` 分在公開層。

**Decision**：

1. **`StationType.comment` 改成 resolver**，跟三個 `contact_*` 共用 `_pii_visible`（`station.view_pii`＋
   checkpoint 2）：scope 內回原文，scope 外回 `null`。
2. **不遮罩**：備註是自由文字，沒有可以留一部分的格式。做法同 018 的兩個檢傷欄位（ADR-254）。
3. **用 `station.view_pii`，不用 `station.edit` 或 `station.review`**。照 seed，持有它的剛好是該讀的人：`user`
   `own`（建站的人讀得到自己寫的，建站抽屜也會讀回 `createStation` 的結果）、`data_auditor` `all`、團隊
   `admin`／`member` `team`、`super_admin` `all`。另外兩個都有缺口：
   - `station.edit`：`data_auditor` 沒有，可是「疑似重複」這類備註正是寫給它看的。
   - `station.review`：`member` 沒有，能改備註卻讀不回來；`user` 也讀不到自己剛寫的。
4. **操作紀錄跟著改**：站點的 `comment` 從公開層改成 PII 層，不帶 mask（`services/history_fields.py`）。依
   ADR-197，同一個欄位的單筆讀取與時間軸用同一把鑰匙。照 seed，`station.view_history` 的 scope 沒有一個比
   `station.view_pii` 寬，但 scope 可以在執行期調整，seed 不是保證（ADR-197 的理由）。
5. **站點的 `comment` 不再能提修改建議**：從 `graphql/suggestions/fields.py` 的 `SUGGESTABLE_FIELDS["station"]`
   拿掉。提建議只要 `station.contribute`（一般帳號 `all`），也就是讀不到備註的人能建議備註該寫什麼，通過後還會蓋
   掉後台寫的內部備註。前台的建議表單本來就沒有這一欄。`station_property` 的 `comment` 留著：它存的是屬性的值。
6. **另外兩條讀得到備註的路用同一把鑰匙**（#81 review，2026-10-19 補）：
   - **站點匯出**（`GET /stations/export`）：`services/bulk_export.py` 每一列用 `station.view_pii` 判斷，做法同
     單匯出的聯絡欄位；範圍外的列 `comment` 欄留空。匯出檔也是匯入範本（ADR-119），匯入時空白代表不動
     （ADR-121），拿回去匯入不會清掉備註。
   - **建議合併紀錄**：第 5 條之前通過的合併，`changes` 存著備註的前後原文，而 `suggestionMerges` 和撤銷合併的
     回傳只查 `station.review`／`station.revoke`。`StationSuggestionMergeType.changes` 在呼叫者沒有這個站點的
     `station.view_pii` 時，拿掉站點 `comment` 那幾筆，兩條路一起生效。照 seed，持有這兩個能力的人都有範圍一樣
     大的 `station.view_pii`，理由同第 4 條。

**後果**：

- ➕ 訪客與一般帳號讀不到別人站點的內部備註。`station`、`stations`、`createStation`、`updateStation` 都經過
  `from_model`，一起生效。
- ◾ 站點搜尋原本就只比對名稱與描述（`models/geo.py` 的 `search_text`），不能用 `q` 猜備註。
- ◾ `StationPropertyType.comment` 不受影響：它存的是 Boolean／Enum 屬性的值（`services/station.py` 的
  comment-backed 屬性，例如供水充足程度），本來就是公開資料。
- ➖ 團隊 `admin`／`member` 讀別的團隊的站點時拿到 `null`（之前讀得到）。後台目前沒有畫面讀 `comment`。
- ➖ 前台站點詳情「沒有描述就顯示 `comment`」的退回要拿掉，fragment 也不再選它（前端另一支 PR）。
- ➖ 拿掉之前就送出、還在待審的站點 `comment` 建議只能「不採用」：通過時 `coerce_and_validate` 會說這一欄不能
  建議。之前已經通過的合併照樣能撤銷（撤銷不查欄位清單）。mock seed 沒有建議修改的資料。

---

#### ADR-334 `/users/me` lists checkpoint 1 capabilities for the active identity

**Status: ACCEPTED (2026-10-18).** PR #79.

**Context**: The frontend needs to decide which controls and pages to show. Role names cannot answer this because role grants and direct grants can change at runtime. Repeating the seed's role-to-capability mapping in the frontend would let it drift from backend authorization.

**Decision**:

1. Both `GET` and `PATCH /api/v1/users/me` return `capabilities: list[Perm]` for the request's active identity. A request with `X-WG-Realm: site` uses its `user` identity under ADR-289. Grants from other identities are excluded.
2. `authz.capabilities` includes every `PUBLIC_PERMS` entry, even without a grant or with a `none` grant. Other entries require `resolve_scope(...) != Scope.NONE`, which includes role grants, direct grants, and government-team scope widening. For a team identity, `GOV_TEAM_ONLY_PERMS` also requires a non-deleted, active government team, as in `require_gov_team`. Platform identities are exempt from that fence.
3. The response is a list of capability keys, not a capability-to-scope map. `openapi-typescript` 7 ignores JSON Schema `propertyNames`, so a map would generate plain string keys. A list preserves the `Perm` union in the generated client contract.
4. This list answers checkpoint 1 only. The frontend uses it to decide what to show. Each backend request still checks authorization, including checkpoint 2 against the resource and any service-specific eligibility or state rules. Unlike `require_scope`, `has_permission` / `PermissionChecker` requires grants even for `PUBLIC_PERMS`, so `/analytics/tickets/*` and `/analytics/stations/*` can return 403 for custom roles without `ticket.view` or `station.view` even though those capabilities are listed. Seeded roles already hold both grants. For example, `role_request.add` can be listed for a site `user` identity whose account also holds a back-office identity, while the role-request service rejects that account as ineligible under ADR-287.

**Consequences**:

- The frontend can use capability keys without maintaining its own role mapping. It must fetch the profile again after an identity switch or a grant change to see the new list.
- A listed capability does not promise access to every resource or guarantee that an operation will succeed.
- Grant queries share one cache per listing. `tests/test_me_capabilities.py` checks seed roles, government-team fencing, public capabilities, direct grants, fixed query counts, and the GET/PATCH response under back-office and site identities.

---

#### ADR-420 民眾讀得到自己送出的站點修改建議（`myStationSuggestions`）；建議記下送出時的值
> **狀態：ACCEPTED（2026-10-28）。** 使用者 2026-10-28 定：加 `previous_value` 欄位、舊資料不回填；審核者和審核
> 備註先不給民眾看。

**白話**：前台「我回報的站點」列出自己送過的每一筆修改建議和審核結果，每筆寫得出「原本 → 建議」。

**Context**：

- 修改建議只能送、讀不回來：公開 schema 只有 `suggestableFields`。審完也不通知提報人（只在建立時通知審核者，
  `station_suggestion_created`），所以民眾不知道建議有沒有被採用。原型有「我回報的站點」抽屜
  （`Design/前台/js/site/site-actions.jsx` 的 `StationReportsDrawer`；糖 2026-09-11 定另開入口，不併進「我的任務」）。
- 原型每筆寫「現值 → 建議值」，送出時就把當時的值存下來。後端沒存，事後也推不出來：
  - 拿現在的站點值推：已採用的那筆，現在的值就是建議值，畫面變成「A → A」。
  - 拿合併紀錄的 `before` 推：那是審核當下的值，而且只有被採用的有；待審和被拒絕的推不出來。

**Decision**：

1. **`station_update_suggestions.previous_value`**（text，可空，migration `f563197f1f3c`）：
   - `createStationSuggestion` 寫入時記下目標欄位當時的值；再送一次（upsert 同一筆）時一起更新。
   - 欄位沒有值記 `''`，所以 `NULL` 只表示這欄上線前送出的舊資料。舊資料不回填：當時的值沒有記在任何地方。
   - 在欄位通過 `coerce_and_validate`（確定是可建議的欄位）之後才讀，不會抄出其他欄位。站點的內部備註
     `comment` 已經不能建議（ADR-332 第 5 條），不會被記進來。
2. **`Query.myStationSuggestions(limit: Int = 100, skip: Int = 0)`**：
   - 只要登入、不看 capability，只回 `created_by = 呼叫者`、沒被軟刪的，做法同 `myTickets`。被收回
     `station.contribute` 只擋新的建議，不擋讀以前送過的。
   - 依 `updated_at` 新到舊：再送一次或被審過都會往前。`limit` 只收 1–100，`skip` 不能是負數；超過 100 筆用
     `skip` 往後翻（HC 2026-10-29 review）。
3. **每筆給的欄位**：
   - `targetType`、`fieldName`、`previousValue`、`newValue`、`comment`、`status`。
   - `station`：跟 `station` 查詢同一套規則（`station.view`＋checkpoint 2）；站點已刪除或在範圍外是 `null`。
     建議的對象是站點屬性時，給那個屬性的站點（屬性已刪除也給）。
   - `appliedValue`：採用（或採用後被撤銷）的那筆，審核者實際寫入的值；審核者可以改值，所以可能跟 `newValue`
     不同。取自決定那一筆的合併紀錄（`changes` 裡同一欄位的 `after`）。
   - `submittedAt`（第一次送出，`created_at`）、`decidedAt`（審核時間；被撤銷的是撤銷時間；待審是 `null`）。
   - 合併紀錄出現前就審過的舊建議沒有合併紀錄：`decidedAt` 用那一筆最後更新的時間（`updated_at`），
     `appliedValue` 是 `null`，因為沒有地方記當時寫了什麼（HC 2026-10-29 review）。
4. **不給審核者和審核備註**：
   - `reviewed_by`：後台的人是誰不給民眾。
   - `review_note`：一次審核共用一段，每一筆都寫進去，是寫給審核紀錄的；管理平台的輸入框寫「會記在這次審核
     紀錄」，審核者寫的時候沒預期提報人看得到。要不要開放，另外決定。
   - 站點 `comment` 那筆的 `appliedValue` 也不給：ADR-332 之前的合併可能寫入過內部備註，那是審核者寫的。
5. **不在這次**：審完通知提報人（後來由 ADR-457 補上）、民眾撤回自己待審的建議。

**後果**：

- ➕ 前台做得出「我回報的站點」，而且寫得出「原本 → 建議」。
- ◾ 合併紀錄、站點、屬性各查一次，不論筆數多少。
- ◾ 舊資料的 `previousValue` 是 `null`，前台只顯示建議的值。
- ➖ 民眾要自己打開這一頁才知道結果，沒有通知（ADR-457 補上了審完通知）。
- 測試：`tests/test_graphql/test_suggestions.py` 的 myStationSuggestions 一段、
  `tests/test_migration_suggestion_previous_value.py`。

---

#### ADR-457 站點修改建議審完，每一筆記自己的結果，並通知建議者

> **狀態：ACCEPTED（2026-11-02）。** 原本寫在 ADR-300 的狀態補充，獨立成一條比較好找；也補上 ADR-420 第 5 條留下的審完通知。

**白話**：同一欄有好幾個人提建議，審核者採用其中一個時，其他人的建議記成「未採用」，不會跟著記成「已採用」。審完每個建議者都會收到通知，知道自己的建議結果如何。

**Context**：

- 審核畫面一次決定一整個欄位（採用或不採用），合併原本把這一欄所有待審建議記成同一個狀態。兩個人對同一欄提了不同的值，審核者只採用其中一個，另一個也記成 `approved`。
- 所以 `approved` 原本只代表「這一欄審過、也改了」，不代表「你的建議被採用」。前台「我回報的站點」（ADR-420）照這個狀態顯示，會跟沒被採用的人說「已採用」。

**Decision**：

1. 按採用時，合併把每一筆待審建議的值，用寫入時同一套轉換（依欄位型別轉換、`supply_status` 空白算沒有）處理後，跟實際寫入的值比：
   - 一樣的記 `approved`（已採用），其他記 `not_adopted`（未採用）。
   - 寫入的值跟每一筆都不一樣（審核者自己打，或整理過格式），這一欄每一筆都記 `adopted_edited`（參考修改）。審核畫面記不下審核者是從哪一筆改起的，所以每一筆都算參考過。
   - 建議的值已經不符合欄位現在的規則，算沒採用。
2. 按不採用照舊，全部記 `rejected`。
3. 撤銷合併時，`approved` 和 `adopted_edited` 改成 `revoked`；`not_adopted`、`rejected` 不變。
4. 審完通知每個建議者，審核者自己也提過建議時不通知自己：
   - `approved`：`station_suggestion_adopted`，「你對「站名」的「欄位」的修改建議已採用。」
   - `adopted_edited`：`station_suggestion_adopted_edited`，「「站名」的「欄位」已參考你的建議修改。」
   - `not_adopted` 或 `rejected`：`station_suggestion_not_adopted`，「你對「站名」的「欄位」的修改建議未採用。」對建議者來說這兩種一樣。
   - 站名用合併前的名字：這次合併剛好改了站名，建議者還認得出是哪個站。欄位用前台建議表單上的名稱。
   - 撤銷不另外通知。
5. `status` 是 `String(20)`，沒有 CHECK，不用 migration。`myStationSuggestions` 的 `appliedValue` 在 `adopted_edited` 也給審核者實際寫入的值；`not_adopted` 不給。

**後果**：

- ➕ 「我回報的站點」分得出已採用、參考修改、未採用。
- ➖ 審核者自己打的值跟某一筆差很多時，那個建議者也會收到「已參考」。要分得出來，審核畫面得記下審核者從哪一筆改起，這次不做；通知文字之後要改，只動一行。
- ◾ 前台通知鈴鐺只顯示 `SITE_NOTICE_TYPES`（`Frontend/libs/modules/src/notification/site-notices.ts`）列出的類型。這三種要前端加進去才看得到，點下去要開哪個畫面也還沒定。
- 測試：`tests/test_graphql/test_suggestions.py`。

#### ADR-462 後台 BI 儀表板要 `analytics.view`，只授予後台角色

> **狀態：ACCEPTED**

**Context**：

- ADR-049 定 Dashboard 沒有自己的權限，每張圖只看來源模組的 `ticket.view`／`station.view`。
- 公開的通報看板與站點地圖要這兩個權限，所以每個角色都有，包括每個註冊帳號都拿到的平台 `user`。任何註冊帳號都能直接呼叫 analytics API，讀到全平台的數字。

**Decision**：

1. 新權限 `analytics.view`，`/api/v1/analytics` 底下每支 API 都在 router 層檢查它。來源模組的 view 權限與 scope 照舊另外檢查。
2. seed 以 `all` 授予 `data_auditor`、`super_admin`、`admin`、`member`；gov 與 NGO team 的 `admin`、`member` 都有。`user` 沒有。
3. migration 只補缺少的授予，執行期已設定的 scope 不動。

#### ADR-464 民眾不能建立站點，`user` 角色收回 `station.add`

> **狀態：ACCEPTED**

**Context**：

- ADR-049 讓任何人（含民眾）都能登錄站點，seed 給平台 `user` 角色 `station.add: all`。
- 產品端後來決定站點只在後台建立，前台地圖的「新增站點」入口已經拿掉。
- 後端沒有跟著收：任何註冊帳號直接呼叫 `createStation` 仍能建立站點，畫面拿掉入口擋不住 API。災時湧入大量新註冊帳號，未經審核的站點會直接出現在公開地圖上。

**Decision**：

1. seed 的 `user` 角色拿掉 `station.add`。`station.contribute`（對任何站點提出修改建議）維持 `all`，民眾回報站點現況的管道不變。
2. seed 只補缺少的授予、從不刪除（ADR-055、ADR-064），所以另外用一支 migration 從既有資料庫收回 `user` 的 `station.add`，不論執行期被改成什麼 scope。直接授予個別帳號的（ADR-073）是超級管理員自己的決定，不動；後台角色的授予也不動。
3. 後台角色（`super_admin`、team 的 `admin`、`member`）的 `station.add` 不變，站點建立與批次匯入照舊。

**影響**：前台本來就沒有建立站點的入口，畫面不受影響。`/me` 回傳的 capability 少了 `station.add`，前端依它決定是否顯示新增按鈕，民眾本來就看不到。

---

#### ADR-465 指派類通知的收件人依 RBAC 擴大，通知 params 帶實體 uuid
> **狀態：ACCEPTED**
>
> 本條記錄指派類通知的收件人與通知 params 帶實體 uuid 的後端做法。

**白話**：責任區、物資站的指派與解除通知，收件人從「只有該隊 admin」改成「指派的那一隊全體在籍後台
成員」——看得到處理頁的人都收到，不再只有管理員。物資站新建與即時狀態更新的通知也一致：收件人
從「政府團隊＋站點所屬隊 admin」擴成「政府團隊＋站點所屬隊全體在籍後台成員」。同時既有通知的
params 一律帶上組深層連結需要的 uuid（隊、區、站、申請、建議），因為一筆通知只有一個 `ref_uuid`，
深連結常要兩個 id（例如一個責任區要帶它的隊、一筆申請要帶它的 request、一筆建議結果要帶它的站）。

**Context**：通知收件人的原則是「在當下的 RBAC 下，看得到處理這件事那一頁的人就收到」。但任務管理清單
（`graphql/tickets/queries.py` 檢查 `ticket.view`）與資源站點管理清單（`graphql/geo/queries.py` 檢查
`station.view`）所檢查的 `ticket.view`／`station.view` 都在 `PUBLIC_PERMS`（`core/permissions.py`）——
全世界持有，無法當收件人過濾條件。真正把後台「處理」動作關起來的是 `ticket.assign`（協調者派工）與
`station.edit`（編輯站點、處理修改建議）。而這一輪要補的落差正是：NGO 一般成員
收不到指派通知，收件人要「不再只有管理員」。`resolve_team(team_uuid)` 回傳的恰好是該隊全體持 team-role 的
在籍成員（admin＋member；純志工是平台 `user`、無 team-role，不在內），即該隊的後台成員。因此忠實的最小
改動＝把 `resolve_team_admin` 換成 `resolve_team`。

**Decision**：
1. **收件人**：`zone_assigned`／`zone_unassigned`（`services/area.py`）、`station_assigned`／
   `station_unassigned`（`services/station.py`）改用 `resolve_team(指派／解除的那一隊)`。
   - capability 依據（給 Carol 檢視，可再收緊）：責任區的處理頁＝任務管理，其 API 檢查 `ticket.view`；
     站點的處理頁＝資源站點管理，其 API 檢查 `station.view`；兩者皆 `PUBLIC_PERMS`，故不以單一 capability
     過濾，改以「該隊在籍後台成員」為收件人。若日後要再細分（只發給持 `ticket.assign`／`station.edit`
     的人），可在 `resolve_team` 上疊 capability 過濾。
   - `resource_station_updated`（物資站新建、即時狀態更新，`services/station.py`）的收件人由
     `resolve_gov_and_station_team` 解析：政府團隊全體，加上站點所屬那一隊；該隊這一段也改走
     `resolve_team`，從「只有該隊 admin」擴成「該隊全體在籍後台成員」，與站點指派一致。站點未指派、或所屬
     團隊已刪除（讀取時當作未指派）時，只通知政府團隊。
   - 停權團隊（status 非 active）不在收件之列：停權的團隊不能被指派工作、也無法處理，所以 `resolve_team`
     連同排除軟刪團隊一併把它濾掉——責任區與站點的指派／解除、站點狀態通知都不再送給停權團隊的成員，站點
     仍照常通知政府團隊。停權本身的 `team_suspended` 通知另走明確收件人，不經 `resolve_team`，不受影響。
2. **params 帶 uuid**：既有通知補上組深連結用的 uuid（值為字串或 null，key 永遠存在）。前端路由 param
   名以管理平台路由的 param 解析設定為準。對照表：

   | 通知種類 | params 新增的 uuid | 前端落點（路由 param） |
   |---|---|---|
   | `zone_assigned`／`zone_unassigned` | `team_uuid`、`zone_uuid` | `/map?zone=` 或 `/tickets?team=`（`?zone=` 待前端路由後續補上） |
   | `station_assigned`／`station_unassigned` | `team_uuid`、`station_uuid` | `/stations?station=`（`team` 可選） |
   | `resource_station_updated`（新建站點、狀態更新） | `station_uuid` | `/stations?station=` |
   | `team_member_added` | `team_uuid`（另已帶 `role`） | `role` 為 admin：`/teams?team=`；一般成員不加連結 |
   | `team_suspended` | `team_uuid` | 不加連結 |
   | `role_request_submitted` | `team_uuid`（平台身分／新隊為 null）、`request_uuid` | 有隊 `/teams?team=&tab=queue` 選取該筆；平台身分／新隊走 `/users?tab=queue` |
   | `role_request_approved`／`role_request_rejected` | `team_uuid`（非加入既有團隊為 null）、`request_uuid` | 通過：「前往管理平台」；退回：前台「申請管理權限」抽屜 |
   | `station_suggestion_adopted`／`_adopted_edited`／`_not_adopted`（建議結果） | `suggestion_uuid`、`station_uuid` | 前台「我回報的站點」捲到該筆 |
   | `task_deleted`／`task_assignment_created`／`task_assignment_removed`／`task_full`／`task_recruiting_stopped`／`task_claimed`（承接的單有變更） | `ticket_uuid`、`task_uuid` | 前台那張單；有變更打開「操作紀錄」分頁 |
   | `ticket_deleted`（整張單刪除） | `ticket_uuid`（整張單沒有單一需求可帶，故無 `task_uuid`） | 不加連結（單已刪，前端不據此連結） |

   `ref_uuid` 維持帶主要實體（zone／station／team／role_request／station_suggestion／ticket／ticket_task），uuid key 補足一個 id
   不夠時所需的其它 id。每種型別的 `PARAM_KEYS` 是唯一事實來源：key 一律存在，值為字串或 null；`station_
   suggestion_created`（送出）走側欄紅點、不在表上，維持原本不帶 uuid。

3. **不在本條範圍**：
   - 申請審完把其他審核者的同一則標「已處理」在後續條目（含 migration）；通知回應的狀態欄位名由後端定、
     寫進 OpenAPI（暫稱 `resolved`），只套權限／加入團隊申請，不預設 dedup 認領制。
   - 重複審核待審（`dedup_review_pending`）的 `pair_uuid`、`tab` 歸認領制重寫 dedup 的工作（已暫停）。
   - 站點側欄待審紅點沿用既有 `stationFacets.pendingReviewCount`（依 `station.review` 範圍），後端不改。
   - 新增通知種類另立條目，本條只補既有種類：志工取消媒合、志工已移出媒合、責任區內新單／需求每次更新
     （含 `ticket_uuids`／`task_uuids`、匯入合併）、被移出團隊、團隊角色變更、被指派平台身分、站點建議撤銷、
     刪除站點、只在後台的公告（`announcement_uuid`）。（「被移出團隊」是團隊成員資格，與既有的
     `task_assignment_removed`＝移出單筆需求不同。）
   - 依通知種類篩選與未讀數由另一支 PR 處理（進行中）；本條不併入其改動。

#### ADR-466 通知「已處理」狀態：申請審完或撤回自動標記其他審核者的同一則
> **狀態：ACCEPTED。**

**白話**：權限或加入團隊的申請，一旦被審完（通過、退回，或團隊被暫停而連帶退回）或被申請人自己撤回，同一筆
申請那則「等你處理」通知會同時出現在每個有權審的人清單裡。本條讓這些情況都把其他人（含審的人自己）的那一則
一次標成「已讀」＋「已處理」，前端看到 `resolved` 就顯示「已處理」，不必再回頭判斷申請本身的狀態。

**Context**：通知原本只有 `read`／`read_at`，分不出「我自己點開讀過」與「別人審掉了、我不用再看」。要的是
一個前端能直接顯示的狀態，而不是讓前端拿每則通知去反查申請現在是 pending 還是 closed。
`role_request_submitted` 這則的 `ref_uuid` 就是該申請的 `request_uuid`，把申請關掉的每個進入點都握有它，可據此找出同一筆
的所有通知。本條記錄後端落地，接在 ADR-465 之後。

**Decision**：
1. **欄位**：`notifications` 只加 `resolved_at`（timestamptz，nullable）。對外的布林 `resolved` 由 model 從
   `resolved_at IS NOT NULL` 衍生，不另存一欄、不加 CHECK——同一事實不存兩份（見正規化文件），也因為沒有任何
   索引建在它上面（`read` 獨立留著是因為未讀數索引建在它上面）。additive migration，並附一條回填：把部署前就
   已結案（status 非 pending）的那些 `role_request_submitted` 通知，用該申請的 `closed_at` 補上 `resolved_at`
   ＋`read`（已讀的保留原 `read_at`），否則前端開始顯示「已處理」後，它們會一直看起來像沒處理的待辦。對外欄位
   名 `resolved` 由後端定，寫進產給前端的契約。
2. **標記**：repository `mark_submitted_resolved(request_uuid)` 把該 `ref_uuid` 底下所有未刪除、`resolved_at`
   還是 null 的 `role_request_submitted` 設上 `resolved_at`＋`read`；已讀過的保留自己的 `read_at`
   （`coalesce`），故讀 CHECK 仍成立。只篩 `role_request_submitted` 這一種「等你處理」通知。此方法不自行
   commit，跟著觸發它的審核在同一交易裡落地——審核 rollback，它也 rollback；已標過的不再動，第二次呼叫為零改動。
3. **進入點**：`services/role_request.py` 的 `approve`／`reject`／`withdraw`，與 `services/admin.py` 的
   `set_team_status` 暫停時逐筆退回的迴圈，各在既有 `db.commit()` 之前呼叫，確保與關掉申請的那個動作同時生效。
   申請送出（`submit`）時申請列與通知也在同一交易裡一起寫入，並發的審核才不會在通知尚未寫入前就標不到它。撤回
   不另發通知，只是把審核者那則過時的待辦清掉。
4. **契約**：`NotificationItem` 回應帶 `resolved`（由 `resolved_at` 衍生）與 `resolved_at`，產給前端的契約同步
   重產。前端以 `resolved` 顯示「已處理」。

**不在本條範圍**：重複審核的「已處理」走重複單認領制的重寫（已暫停），不套在 dedup；本條只處理權限／加入團隊
申請（`role_request_submitted`）。收件人 RBAC 與既有通知 params 帶 uuid 見 ADR-465。

---

## 附錄 A. Scope 語意表（ADR-049 定案：純地理，無 gov/ngo）
| scope | 判定式 | 依賴 |
|---|---|---|
| none | `false()`（防禦性；CP1 應已先擋掉） | — |
| own | `resource.created_by == actor.uuid` | — |
| team | `resource.<team 邊界欄位> == actor 當前身分的 team`（預設欄位 `team_uuid`；`Team` 宣告 `uuid`）。用於團隊成員管理，以及**站點**（`stations.team_uuid`，ADR-285；gov team 身分視同 `all`）。不套用在其他 geo 資源 | active identity（010/ADR-074）、`__team_scope_attr__`（ADR-053） |
| zone | `ST_Contains(actor 當前身分那個 team 被指派的 TeamZone, resource.geometry)` | `team_zones`+`team_zone_assign`（ADR-049/052/311） |
| all | 全域 | — |

最寬勝：`all > zone > team > own > none`（見 `app/core/rbac_scopes.py:WIDTH`）。gov/ngo scope 已於 ADR-049 退場——組織身分改由 team 的 `type` 表達，不進 scope。

> **2026-08-19 更新（010/ADR-074）**：表中所有 `actor.team_uuid` 都已改讀 **active identity 的 team**
> （`app/core/rbac_scopes.py:_active_team`）。差別不只是換一個欄位：一個人同時屬於多個 team 時，
> team / zone scope **只涵蓋當前身分那一隊，不做跨隊聯集**；當前身分是 platform 身分時（無 team），
> 兩者一律 `false()`。沒有解析出身分的 `User`（例如在請求之外從 DB 撈出來的）同樣是 `false()`——fail-closed。

## 附錄 B. D 版 schema 修正（已納入 §2）
1. scope 綁 `role_permission_assign`（非 permission）→ 同 perm 不同 role 可不同 scope。**最關鍵。**
2. `teams.type`(gov/ngo)。
3. role 定義全域、team 綁在 `user_role_assign`（非 roles.team_uuid 每 team 複製）。
4. users 單 `team_uuid`（一人一 team 已定）。**已於 010/ADR-073 撤銷**：欄位移除，team 改存在授予列上。

## 附錄 C. 對 RBAC_SPEC_OPEN_QUESTIONS 的解答
- #10 兩軸組合 → ADR-019（union/OR、無 override、跨 team 404）。
- #1~9,#11,#12（gov/ngo/auditor 權限細節）→ §3/§9 seed 對 C 版矩陣時逐條落定。
