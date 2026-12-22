# 資訊發布（公告、行前通知）— ADR 全集（ADR-259~262、ADR-273~275、ADR-309、ADR-335、ADR-363~364、ADR-393、ADR-467~474）

**慣例**：沿用 `Spec/008-rbac-authorization/decisions.md` 的「每個決策一條編號 ADR」。
編號從 259 起跳，避開 `Spec/018-ticket-disaster-fields/decisions.md` 已佔用但尚未合併的 ADR-244~258。

ADR-259~262 源自 PR #49 第一輪 review；ADR-273~274 源自第二輪。
273 起跳是避開 PR #50 已佔用的 ADR-263~272。
ADR-275 源自 PR #48 第二輪 review——決策本身與行前通知無關，但它改的是本 PR 的 migration `c3f0a1b2d4e6`，所以記在這裡。
ADR-309 是公告（緊急公告）的顯示位置，接在 ADR-308（前台／後台用語，Spec 006）之後編號。
ADR-335 是公告與行前通知的草稿，接在 repo 目前最大的 ADR-334 之後編號。
ADR-363 是公告改成每頁一則、發布就取代；361、362 已分給 PR #94 與 #93。
ADR-364 是行前通知的下架：每個 state 一版上線、發布就取代，接在 ADR-363 之後編號。
ADR-393 是 mock seed 重跑時保留真人的公告、行前通知（以及站點合併紀錄），源自 PR #125 的 review。它也改到站點
建議的合併紀錄，但三個欄位裡有兩個在這裡的表上，所以記在這裡。386、387、392 已分給 PR #120、#121、#123。
ADR-467~474 是「政府隊可發布公告與行前資訊」，接在 main 最大的 ADR-466 之後編號。468、469、471~474 是第一階段
（擋人的規則），467、470 是第二階段（授權本身，ADR-473）。

---

### ADR-259 `PUBLIC_PERMS` 對所有呼叫端生效，不只匿名

**白話**：登入之後讀到的東西，不可以比沒登入還少。

**Context**：`check_permission` 原本只在 `user is None` 時查 `PUBLIC_PERMS`；已登入者一律走
`require_scope`，而 `pre_departure.view` 與 `announcement.view` 在 `scripts/seed_rbac.py` 裡
只發給 `super_admin`。實測結果：

| 呼叫端 | `briefings` |
|---|---|
| 匿名 | 200 |
| 預設 `user` 角色（每個註冊帳號） | **403** |
| `super_admin` | 200 |

已認領任務的志工一定是登入狀態，所以壞掉的正是真實路徑。

**Decision**：`check_permission` 改成先看 `PUBLIC_PERMS`，命中就回 `Scope.ALL`，不分匿名與否。

➕ 一處修好兩個模組（公告與行前通知），不必每新增一個角色就記得補發 view 鍵。
➕ 公開鍵少一次 grant 查詢。
◾ 對現況零行為差異：今天所有角色持有的公開鍵 scope 都是 `all`。
➖ 執行期把公開鍵收窄成 `own`/`zone` 不再有效果。

**否決「把 `pre_departure.view` 發給每個角色」的理由**：那是在治症狀。`announcement.view` 會留著同一個
洞，而「公開」的語意本來就是不需要 grant——收窄一個全世界都讀得到的鍵沒有意義。

---

### ADR-260 只有生成後的 briefing 是公開的，template 不是

**白話**：範本是編輯者的作業面，不是給志工看的公告。

**Context**：四個 read resolver 原本都只檢查 `pre_departure.view`（公開），所以匿名查詢
`briefingTemplates` 會拿到全部未刪除的範本，而且沒有 published/draft 之分。

**Decision**：`briefingTemplates` / `briefingTemplate` 改要求 `pre_departure.publish`；
`briefings` / `briefing` 維持公開。

➕ 公開面剛好等於志工真正要讀的東西。
➕ 不必為了區分草稿與已發布而多一個 state 欄位。**已被 ADR-335 推翻**：briefing 現在有草稿。
➖ 未來若有「只能編輯、不能發布」的角色，得同時持有 `publish` 才讀得到範本。

---

### ADR-261 `generateBriefing` 指向不存在或已軟刪的 template 直接拋錯

**白話**：範本不見了就說一聲，不要默默給一張空白通知。

**Context**：`generate_briefing` 在 `get_by_uuid_active` 回 `None` 時 fallback 成 `""`。兩種壞法：
軟刪的 template → 成功回傳 `{"templateUuid": "<已刪 uuid>", "content": ""}`；
隨機 UUID → FK violation 被 `MaskErrors` 蓋成 `Unexpected error.`。

**Decision**：`template_uuid` 有給但查不到 active 列時，`raise ValueError("Briefing template not found")`，
與 `updateBriefingTemplate` / `deleteBriefingTemplate` 同一個訊息。

➕ 兩種壞法一起修，且錯誤訊息與同模組其他 mutation 一致。
◾ 不影響 ad-hoc briefing：`template_uuid` 為 `None` 時本來就不查。

---

### ADR-262 migration 重新接到 main 的 head，不另加 merge revision

**白話**：跟 `90c93167fa66` 當初的處理方式一樣。

**Context**：`c3f0a1b2d4e6` 還接在 `07ac630e0009`（announcements 之後），但 main 早已往前走到
`c4a91e77b0d3`。合併後 `alembic heads` 出現兩個 head，`alembic upgrade head` 會拒絕執行。

**Decision**：把 `down_revision` 改成 `c4a91e77b0d3`。`c3f0a1b2d4e6` 只在本分支存在、未進 main，
符合本 repo 的 amend-latest 慣例；migration 只依賴 `users`，中間這 145 個 commit 沒有動到這兩張表。

同一批 review 還揭露：欄位刪除讓 main 上的 `tests/test_history_fields.py` 轉紅，因為
`app/services/history_fields.py` 的 `EXCLUDED` 仍列著這三欄。**三個 `EXCLUDED` 項目與測試清單一併移除**
——不存在的欄位不需要排除理由。拆成獨立 PR 反而會讓「刪欄位」與「同步 EXCLUDED」分處兩次合併之間，
中間任何一刻 CI 都是紅的。

➕ 不新增只為接合而存在的空 revision。
➖ main 每次前進都要重新指一次；migration docstring 已寫明這點。

---

### ADR-273 公開能力的語意只寫在 `require_scope` 一處

**白話**：「這個能力全世界都讀得到」這句話，兩個入口要講同一套。

**Context**：ADR-259 把 `PUBLIC_PERMS` 的短路寫在 `app/graphql/context.py::check_permission`，
但 use-case 層是直接呼叫 `app/services/authz.py::require_scope`，那裡仍然查 grant matrix。
兩層因此對同一個公開能力給出不同答案。全庫唯一踩到的呼叫點是
`app/services/suggestion.py:49`（`require_scope(actor, Perm.STATION_VIEW, db)`）——今天沒有
行為差異，因為每個 seed 角色都持有 `station.view` 且 scope 是 `all`，但語意分歧是真的。

同一輪 review 另外指出：`check_permission` 的短路發生在看 `resource` 之前，未來若有呼叫端
對公開能力傳 `resource`，checkpoint 2 會被無聲跳過。實測全庫（`app/` 與 `tests/`）目前沒有
任何呼叫端對 `check_permission` 傳 `resource`，所以那條路今天不可達。

**Decision**：短路搬進 `require_scope`，`check_permission` 只留 Guest 分支（匿名沒有 `User`
row，根本沒辦法往下傳）。同時在 `require_scope` 裡，公開能力配上 `resource` 直接 `ValueError`。

```
check_permission(info, perm, resource)          require_scope(actor, perm, db, resource)
├── user is None                                ├── perm in PUBLIC_PERMS
│   ├── perm in PUBLIC_PERMS → Scope.ALL        │   ├── resource is not None → ValueError
│   └── 否則 → 403                              │   └── 否則 → Scope.ALL
└── 否則 → require_scope(...)  ────────────▶    └── 否則 → 兩道 checkpoint 照走
```

➕ 兩個入口不可能再分歧——GraphQL 的答案就是 use-case 層的答案。
➕ 「公開能力 + 物件範圍」是矛盾（全世界都持有，沒有東西可收窄），現在會炸，而不是靜靜跳過檢查。
➕ `suggestion.py:49` 不用改也自動一致。
◾ 對現況零行為差異：`suggestion.py` 那個呼叫點原本每個角色都過得去。
➖ 公開能力的檢查不再經過 grant matrix，所以在 RBAC 後台把它收窄成 `own`/`zone` 不會有效果——
  這正是 ADR-259 的決定，只是現在對所有入口都成立。

**測試**：`tests/test_authz.py::test_require_scope_resolves_a_public_capability_without_the_grant_matrix`
同時釘住兩件事（無 grant 也拿到 `Scope.ALL`、給 `resource` 會 raise）。
`test_require_scope_unions_a_role_grant_with_a_direct_grant` 與
`test_require_scope_ignores_the_roles_the_actor_is_not_acting_as` 原本借用 `ticket.view` 當載具，
現在改用 `ticket.edit`——它們測的是身分與 union 機制，不是那個能力本身。

---

### ADR-274 PRD VB-FEAT-001 的形狀不在這個 PR 實作

**白話**：PRD 想要的是另一張表，不是這張表少了幾個欄位。

**Context**：Notion PRD VB-FEAT-001（最後編輯 2026-09-13）要的結構與已實作的
`content` + `tags` + `state` 不同:

| PRD 要求 | 現況 |
|---|---|
| 內容以災害類型（水災/震災/風災）分類，四個固定段落固定順序（VB-BR-101/102） | 單一 free-form `content` |
| 每個類型各有草稿與已發布，存草稿不影響公開內容（VB-BR-131） | 沒有草稿概念(ADR-260:template 本身就是作業面) |
| 全案場同時只有一則公開公告，發布 B 就下架 A（VB-BR-103a / AC-14） | `briefings` 把所有未軟刪的列都回給匿名呼叫端 |
| 每次發布保留完整內容供事後查閱（AC-11 / VB-BR-171） | 沒有快照表 |

**Decision**：不在本 PR 實作，記錄為延後。理由是 PRD 自己在開頭標了「年底範圍，不在本次實作範圍」；
而且這四項不是補欄位，是重新設計兩張表、migration 與整個 GraphQL 介面，屬於另一個 feature。

➕ 本 PR 的範圍維持在 review 已經驗證過的東西上。
➕ 差異寫進 `spec.md` 的「Deliberately not built」，不會變成無人知道的漏洞。
◾ 已實作的部分不會因此作廢:free-form 的 template/briefing 是 PRD 形狀的子集。
➖ 在那個 feature 做之前，「同時只有一則公開公告」這條不變式沒有東西擋著。

---

### ADR-275 `users.password` 的 contract stage 補在 `c3f0a1b2d4e6`，不另開 revision

**白話**：兩年前搬家搬一半的欄位，現在補上最後一步；順手補在本 PR 已經在刪廢欄位的那支 migration 裡。

**Context**：`d19cda4d9871`（2026-05-31）是一組 expand/contract 的 expand 半邊——新增
`user_identities.password_hash`，並把 `users.password` 改成 nullable，註解寫明
`# expand stage: keep the column but make it nullable; drop happens in P4 (contract stage)`。
P4 從來沒有被寫出來。`739eea8` 把 `password: Mapped[str] = mapped_column(String(512))` 從
`app/models/auth.py` 移掉了，但資料庫那邊沒有動，於是形成一個只存在於「用 migration 建出來的
資料庫」的欄位：

| 建庫方式 | `users.password` |
|---|---|
| `alembic upgrade head`（正式環境） | **存在** |
| `Base.metadata.create_all`（`tests/conftest.py`） | 不存在 |

沒有任何東西讀它或寫它（全庫 grep 只命中請求欄位、provider 標籤與
`user_identities.password_hash`），dev 資料庫上 41 個使用者有 **0 個**非 NULL，同一批人裡
`user_identities.password_hash` 有 37 個有值。所以這不是資料遺失風險，是 schema 對不上。

**Decision**：把 `ALTER TABLE users DROP COLUMN IF EXISTS password` 補進
`c3f0a1b2d4e6` 的 `upgrade()`，`downgrade()` 以 `varchar(512)`（`739eea8` 移除前的型別）還原。

不另開 revision 的理由有兩個。一是本 revision 已經在做同一件事——它本來就順手刪掉
`stations.confidence_score` / `stations.priority_score` / `ticket_tasks.confidence_score`
三個廢欄位，`users.password` 是第四個，性質完全相同。二是 `c3f0a1b2d4e6` 還沒進 main，
仍是 branch-local，改它不會讓任何已經跑過 migration 的環境對不上。

`IF EXISTS` / `IF NOT EXISTS` 的理由與既有的 score drops 相同：有人可能在這幾行被補上之前
就已經在自己的 branch checkout 上跑過這支 revision。

**Consequences**：
➕ 「用 migration 建的資料庫」與「用 model 建的資料庫」在 `users` 上終於一致。
➕ 一個沒有寫入路徑、名字看起來像機密的欄位從正式 schema 消失。
◾ 對應用程式零行為差異：沒有程式碼路徑讀寫它，密碼驗證早就走 `user_identities.password_hash`。
➖ 本 PR 的 migration 因此多帶一個與行前通知無關的決策。替代方案是另開一支 revision 或另開一個
  PR，但兩者都違反本 repo「branch-local 的 revision 直接修改，不疊新的」的慣例。
➖ `downgrade()` 只還原欄位形狀，不還原資料——原本就沒有資料可還原。

---

### ADR-309 公告的顯示位置：後台、前台或兩邊，共用一條排序

**白話**：每則公告多一個 `placement`，決定它出現在後台、前台還是兩邊；排序還是同一條，各頁只是把
不屬於自己的那幾則濾掉。

**Context**：公告原本只有一個讀者群，所有啟用中的公告都出現在同一份公開清單。現在要能發只給後台看的
公告（例如協調會通知），也要能發只給前台看的。用語依 ADR-308：前台 = public，後台 = admin。

**Decision**：

- `announcements.placement` 是 `admin_page` / `public_page` / `all`（兩邊都顯示）。GraphQL 輸入用
  `AnnouncementPlacement` enum 擋值，成員名稱就是存的值，所以讀到的 `placement` 可以原樣送回；DB 欄位是
  自由字串，輸出也是字串，沿用 repo 其他欄位的做法。
- 新增時不指定就是 `all`；migration 把既有公告回填成 `all`，所以它們照舊到處都看得到。
- `announcements(placement:)` 預設 `public_page`，回傳 `public_page` 與 `all` 的公告；`admin_page` 回傳
  `admin_page` 與 `all` 的公告；`all` 回傳全部。
- 只要不是 `public_page`，呼叫端就要持有 `announcement.view_admin`（不在 `PUBLIC_PERMS`，匿名與沒有
  grant 的帳號都是 403）。單筆 `announcement(uuid)` 讀到 `admin_page` 的公告時也一樣。
- seed 把 `announcement.view_admin` 給 `data_auditor`、`super_admin`、團隊 `admin` 與 `member`；自行註冊
  拿到的 `user` 沒有。
- 發布或重新啟用 `admin_page` 公告時，通知只送給持有 `announcement.view_admin` 的帳號，標題是「📢 後台公告」，
  內文不帶公告內容；`public_page` 與 `all` 照舊送給所有啟用中的帳號，內文是公告的前 80 字。
- DB 裡若出現這三個值以外的 placement，讀取和通知都當成 `admin_page` 處理，寧可擋錯也不外流。

```
排序（全站一條）           匿名 → 前台               工作人員 → 後台
 1  all          停水通知      1 停水通知              1 停水通知
 2  admin_page   協調會                                2 協調會
 3  public_page  物資站搬遷    3 物資站搬遷
 4  all          道路封閉      4 道路封閉              4 道路封閉
```

**為什麼共用一條排序**：各頁照全站順序過濾，相對順序自然一致，`move`、`setAnnouncementActive`、
`deleteAnnouncement` 一行都不用改。分頁排序得多一個排序欄位，維持連號的邏輯也要跑兩份。管理清單
（`filter: ALL, placement: all`）看得到每一則，管理員在那裡排序就是排全站。
**已被 ADR-363 推翻**：每頁最多一則上線公告，排序拿掉了。

**為什麼另開一個 capability**：任何人都能自己註冊並拿到 `user` 角色，所以只檢查登入擋不住外人，而協調會
這類公告要留在工作人員之間。現有的兩個 key 都不合用：`announcement.view` 是公開的，`announcement.edit`
只有 `super_admin` 有，團隊協調員會被擋在外面。

**為什麼通知要收窄，而且不帶內容**：通知原本帶公告的前 80 字並全站廣播，只擋讀取的話，一般使用者還是會在
通知裡看到內容，所以收件人收窄到持有這個 key 的帳號。但通知送的是帳號，讀取看的是這次登入的身分
（ADR-097）：團隊成員以 `user` 身分登入時讀不到，帳號卻仍持有這個 key。發通知時沒有身分可查，所以通知只說
有新的後台公告，內容一律交給讀取把關，跟站點修改建議、重複標記等通知的做法一樣。

**Consequences**：
➕ 既有的匿名呼叫結果不變，而且永遠拿不到 `admin_page` 的公告。
➕ 排序、啟用、刪除的邏輯完全沒動。
➕ 自行註冊的帳號讀不到 `admin_page` 公告，也收不到它的通知。
◾ 不用 migration：部署時會跑 `seed_rbac.py`，它只補缺少的 grant，新 key 下次部署就會發給上述角色。
➖ 單一頁面上的 `order` 會跳號（上例前台是 1、3、4）；前端要照 `order` 排序，不能把它當名次顯示。
➖ 讀取看的是這次登入的身分（ADR-097），而登入一律先落在 `user`（ADR-290，Spec 019），超管也一樣。前端
  登入不帶 `scope`、也還沒有切換身分的介面，所以補上之前，後台人員都讀不到 `admin_page` 公告，只會收到不帶
  內容的通知。這跟其他後台端點一樣：發布、編輯公告要的 `announcement.publish`、`announcement.edit`，`user`
  也沒有。
➖ 在 `/admin/rbac` 新建的角色要手動給這個 key。
➖ 前端的 `/admin` 仍然只檢查登入。一般使用者打開時，後台公告的查詢會回 403，前端要把它當成空清單。

---

### ADR-335 公告與行前通知都有草稿；行前通知一列一版，公告原地編輯

**白話**：兩邊都能先存草稿、之後再發布。行前通知每次發布都是新的一版，舊版留著；公告只有一列，改了就是改了，
但會記下最後是誰動的。後台看得到作者是誰，前台看不到。

**Context**：後台要顯示「目前這版是誰發布的」，但 GraphQL 只給 `createdBy` 的 UUID，查不到名字。行前通知要能
多人一起改草稿、改好再發布，而 ADR-260 當時認定 briefing 不需要草稿。公告則是一建立就上線並通知全站。

**Decision**：

```
行前通知（每列一版）                          公告（每則一列）
 generateBriefing ─► DRAFT ─► PUBLISHED        createAnnouncement ─► DRAFT ─► ACTIVE ⇄ INACTIVE
                     │ updateBriefing  唯讀                            setAnnouncementActive
                     └ publishBriefing                                 （第一次 true 就是發布）
```

- 草稿用 `published_at IS NULL` 表示，不另開 status 欄位（**行前通知已被 ADR-364 改成 `status` 欄位**）；GraphQL 的 `status` 由它推出來，兩者不會不一致，
  而且是 enum（`BriefingStatus`、`AnnouncementStatus`），前端拼錯值會在型別檢查時被抓到。
  兩張表都有 `published_by`（誰按了發布；公告是最近一次上線的人，下線不清掉）和 `updated_by`（最後一個改動的人，NOT NULL）。
- **行前通知**：`generateBriefing` 一律產生草稿，同一個 `state` 可以同時有多份草稿。`updateBriefing` 只改得動
  草稿；已發布的列是唯讀，要改就開新草稿。`publishBriefing` 把草稿變成該 `state` 的最新版本。
  `briefings(status:)` 預設 `PUBLISHED`（公開），`DRAFT`／`ALL` 要 `pre_departure.edit`；清單先列草稿（最近改的在前），
  再列已發布（`published_at` 新的在前），所以每個 `state` 的第一筆已發布就是目前版本。舊版仍然公開。
- **公告**：`createAnnouncement` 產生不在排序裡、也不發通知的草稿。`setAnnouncementActive(true)` 照舊排到最後、
  發通知，並寫入 `published_at`／`published_by`（最近一次上線的時間與人）。`announcements(filter:)` 多一個 `DRAFT`，與 `ALL` 一樣要
  `announcement.edit`。已上線的公告仍是原地編輯、立即生效。
- **權限**：兩個模組都改成「寫草稿要 `.edit`、上線要 `.publish`」：`generateBriefing`、`createAnnouncement` 從
  `.publish` 改為 `.edit`；`setAnnouncementActive(true)` 從 `.edit` 改為 `.publish`，`false` 維持 `.edit`。
  從 template 產生草稿會複製 template 內容，所以另外要 `pre_departure.publish`（與讀 template 相同）；
  已上線公告的修改（內容或 `placement`）存下去就公開，等於重新發布，所以另外要 `announcement.publish`；
  只有 `.edit` 的人要先把它下線再改。
- **作者資訊**：`creator`／`updater`／`publisher` 回傳 `{ uuid, name }`，只有暱稱、沒有聯絡方式，名字用既有的
  `user_name_by_uuid` DataLoader 一次批次查完。呼叫端沒有該模組的 `.edit` 就回 `null`，不報錯。
  原本公開的 `createdBy` 拿掉：它讓訪客看得出哪幾則出自同一人，編輯者要 UUID 就讀 `creator { uuid }`。
  同理，公告上線的通知不記 `actor_uuid`（收件人讀得到它），發布者本人改由手動排除在收件人之外。
- migration 把既有的列都當成已發布：`published_at = created_at`，`published_by`／`updated_by = created_by`。
  downgrade 會先軟刪除行前通知的草稿，因為舊 schema 把每一列未刪除的 briefing 都公開列出。

**為什麼不開 `/admin/users/{uuid}`**：它要 `user.view`，只有平台管理員有；前端還得一則一則去查。

**為什麼公告不做成一列一版**：排序（`display_order`）屬於那一列，改成多版就得在版本之間搬排序和上線狀態。
（ADR-363 拿掉了排序，上線狀態仍是這個理由。）

**Consequences**：
➕ 公開頁面拿不到草稿：前台的請求以 `user` 身分執行，`user` 沒有 `.edit`。
➕ 刪掉目前版本，上一個已發布版本自動變回目前版本。**已被 ADR-364 推翻**：發布就取代，舊版已下架；只有草稿刪得掉。
➖ 從較舊版本開的草稿一樣能發布並成為目前版本；要不要警告由前端決定。
➖ 已上線公告的修改沒有草稿，存下去就公開，所以只有 `.edit` 的人改不動已上線的公告。
➖ 目前只有 `super_admin` 持有 `.edit` 與 `.publish`，所以權限調整實際上沒有人因此得到或失去權限。
  **已被 ADR-467 改變**：政府隊的管理員與成員也持有這兩個。
➖ 已上線公告原地編輯：**ADR-471 限縮**為只有平台身分（超管）可以；團隊身分只改得了從沒發布過的草稿。

---

### ADR-363 每頁最多一則上線公告，發布就取代；拿掉排序

**白話**：前台一則、管理平台一則；「兩邊都顯示」那則同時佔兩個位置。發一則新的，就把它要佔的位置上原本那則
關掉。公告不再排序。

**Context**：ADR-309 讓好幾則公告同時上線，共用一條排序（`display_order`、`moveAnnouncement`）。產品的決定
相反：原型 EA-FEAT-001 的裁示 D-12 是「每個頻道最多一則，發布＝取代」，Carol 2026-10-21 在 Discord 再確認
（「只能一則」「以最新取代舊的」，跑馬燈的概念），糖也確認。原型的阻斷表要求這條由資料層守住（B-6），而且
取代要在同一個 transaction 裡完成（B-7）。

**Decision**：

```
發布前                       發布                     發布後
前台 A、後台 B          ─►  public_page 的 C   ─►   前台 C、後台 B
前台 A、後台 B          ─►  all 的 C           ─►   前台 C、後台 C
前台 C、後台 C（all）   ─►  admin_page 的 D    ─►   前台空、後台 D
```

- **位置**：`public_page` 佔前台，`admin_page` 佔管理平台，`all` 兩個都佔。三個值以外的 placement 照
  ADR-309 當成 `admin_page`。
- **發布**：`setAnnouncementActive(true)`（第一次發布或重新上線）在同一個 transaction 裡，先把位置重疊、
  正在上線的公告下線（`updated_by` 記成這次的發布者），再讓這則上線。上表第三列就是 D-12 的轉移 3：
  `all` 那則下線，前台跟著變空。
- **改位置**：ADR-335 已把「改已上線公告」當成重新發布、要 `announcement.publish`。所以已上線的公告搬到
  哪一頁，就取代那一頁上線中的公告。
- **併發**：
  - 上線、下線、修改、刪除都先拿 advisory lock（`announcements.live`），再鎖上線中的列，最後鎖目標列。
    同時發布的兩個人會排隊，後發的取代先發的。修改把權限檢查放進鎖裡（`check_live`），所以別人同時把
    草稿發布出去，這次修改仍會被當成改已上線的公告。
  - 資料層防線是兩條 partial unique index，一頁一條：`uq_announcements_live_public_page`
    （`active AND delete_at IS NULL AND placement IN ('public_page', 'all')`）和
    `uq_announcements_live_admin_page`（`... AND placement <> 'public_page'`）。index 建在 `active` 上：
    符合條件的列 `active` 都是 true，所以每條最多容得下一列。`all` 那則同時落在兩條裡，就這樣佔住兩個
    位置。繞過 lock 直接寫 DB 也過不了。
  - 先把要取代的列下線並 flush，再讓新的上線：SQLAlchemy 一次 flush 裡同一張表的 UPDATE 依主鍵排序，新的
    那則可能先寫，就會撞到 index。
- **拿掉排序**：刪掉 `display_order` 欄位、`moveAnnouncement`、`AnnouncementMoveDirection` 與
  `AnnouncementType.order`。清單改成上線中的在前，其餘依建立時間新到舊。前端在同一個 PR 拿掉
  `AdminMoveAnnouncement`、各 operation 選的 `order` 與 `useMoveAnnouncement`。
- **migration `e4b7c2a19d63`**：上線中的公告，只要有一則比它晚發布、位置又重疊的上線公告，就下線。結果等於
  依發布時間一則一則重新發布。接著建兩條 index、刪 `display_order`。downgrade 加回欄位，上線中的依發布時間
  編 1..N；被取代的不會恢復。

**為什麼用兩條 partial unique index，不用 exclusion constraint**：`all` 一則佔兩個位置，一條 unique index
擋不住；拆成一頁一條，每條只管「這一頁最多一列」就擋得住。exclusion constraint 要先把 placement 轉成
range 或陣列再比重疊，讀起來不直覺，也不會多守住什麼。

**為什麼不先 deprecate 排序**：沒有畫面呼叫 `moveAnnouncement`。前端用到的只有一個沒人呼叫的 hook，以及幾個
operation 選的 `order`，在同一個 repo、同一個 PR 就改得完。

**Consequences**：
➕ 「一頁一則」由 DB 擋，不只靠應用程式。
➕ 兩人同時發布不會報錯，後發的取代先發的。
➕ 公告條只要顯示 `announcements(placement:)` 回的那一則；`placement: all` 最多回兩則。
◾ 通知照舊，上線就發；被取代的公告不另發通知。原型裁示 C-2（公告不進收件匣）另案處理。
➖ 被取代和手動下線在資料上分不出來，都是 `active = false`、`updated_by` 是操作的人。原型 A-12 要的
  「被新公告取代」事件類型不在這次範圍。
➖ 後端先部署、管理平台後部署的那幾分鐘，舊的管理平台查 `order` 會被 GraphQL 拒絕，公告條暫時不見。
➖ 前台的 GraphQL 快照（`Frontend/libs/data-access/src/graphql/schema.graphql`）不是從後端匯出的，仍列著
  `moveAnnouncement` 與 `order`。前台目前沒有 operation 讀公告，要用之前先更新快照。
◾ 不在範圍：50 字上限、到期、政府單位發布。

---

### ADR-364 行前通知可以下架：每個 state 一版上線、發布就取代，下架後複製成新草稿再改

**白話**：每個階段（行前／現場／回程後）前台最多一版。發布新版本，舊版自動下架；也可以直接下架目前這版，
前台就完全沒有行前資訊。下架的版本不能改，要改就複製成一份新草稿。

**Context**：後台的行前資訊頁要有「下架」。ADR-335 之後一列一版、發布後唯讀，沒有退回草稿的路；就算刪掉
目前版本，上一個已發布版本也會變回目前版本，前台不會變空。舊版也一直公開。前端提出加一個下架狀態、把下架的
列也回給前台由前端藏起來；但那樣內容仍然公開，任何人直接打 API 都讀得到。

**Decision**：

```
動作                       v1         v2         v3         前台顯示
發布 v1                    published                        v1
發布 v2                    inactive   published             v2
下架 v2                    inactive   inactive              （空）
從 v2 複製出 v3            inactive   inactive   draft      （空）
發布 v3                    inactive   inactive   published  v3
```

- **`status` 欄位**：`briefings.status` 是 `draft`／`published`／`inactive`（`String(20)` + CHECK，同
  `role_requests.status`）。`published_at` 留著記發布時間、清單也用它排序，另一條 CHECK
  `(status = 'draft') = (published_at IS NULL)` 讓兩者不會不一致。`inactive` 和公告同一個字：上線過、現在不在
  前台。不另開 `taken_down_at`／`taken_down_by`：已發布的列唯讀，之後唯一的改動就是不再上線，所以 `inactive` 列的
  `updated_at`／`updated_by` 就是誰、何時讓它不再上線（手動下架，或發布了取代它的版本）。
- **發布就取代**：`publishBriefing` 在同一個 transaction 裡，先把同一個 `state` 上線中的列改成 `inactive`
  （`updated_by` 記成發布者）並 flush，再讓這列上線。先拿 advisory lock（`briefings.live`），同時發布的兩個人會
  排隊，後發的取代先發的。資料層防線是 partial unique index `uq_briefings_live_per_state`
  （`(state) WHERE status = 'published' AND delete_at IS NULL`）。
- **下架**：`takeDownBriefing(uuid)` 把上線中的列改成 `inactive`，權限與公告下線一樣要 `pre_departure.edit`。
  不是上線中的列會回 `Only a published briefing can be taken down`。
- **只有草稿刪得掉**：`deleteBriefing` 鎖住那列再檢查，不是草稿就回 `Only a draft can be deleted`。上線過的每一版
  都留著當發布紀錄，從這些列數出來的版本號也不會倒退；要讓一版離開前台就下架。鎖住那列，和同時進來的發布才會排隊，不會刪到剛上線的版本。
- **再編輯**：`generateBriefing(input: {sourceBriefingUuid})` 把那一版的 `content`、`tags`、`state` 與
  `templateUuid` 複製成新草稿，原本那列不動。來源只能是 `published` 或 `inactive`：草稿本來就能直接改，
  拿來複製會回 `Only a published or inactive briefing can be copied`。輸入另外給的 `content`／`tags`／`state`
  仍然覆蓋複製來的值；`templateUuid` 和 `sourceBriefingUuid` 不能同時給。讀得到任何狀態的 briefing 只要
  `pre_departure.edit`，所以複製不像 template 另外要 `.publish`。
- **前台**：`briefings(status: PUBLISHED)` 與 `briefing(uuid)` 只公開上線中的列；`inactive` 和草稿一樣要
  `pre_departure.edit`。`status: ALL` 列出三種。沒有 `.edit` 的人用 `briefing(uuid)` 讀草稿或 `inactive` 的列
  會拿到 `null`，跟 UUID 不存在一樣，不再回權限錯誤：拿著舊連結的人看到的是「已經沒有了」，也看不出那列還在。
- **錯誤訊息**：發布或修改非草稿的列，改成 `Only a draft can be published`／`Only a draft can be edited`，
  取代原本的 `Briefing is already published`／`Published briefings are read-only`，`inactive` 的列讀起來才對。
- **migration `da152a6a9d7c`**：已發布的列先全部標成 `inactive`，再把每個 `state` 最新、未軟刪的那列標回
  `published`，結果等於依發布時間一版一版重新發布；草稿維持 `draft`。downgrade 先軟刪 `inactive` 的列，因為
  舊 schema 會把每一列已發布的 briefing 都公開列出，被下架的內容會回到前台。

**為什麼由後端過濾，不把下架的列回給前台**：下架的意思是內容不再公開。回給前台再由前端藏，只是畫面上看不到。

**為什麼下架的列不直接退回草稿**：每一版發布後唯讀，才保得住「當時發布了什麼」。退回草稿再改，就把那一版的
紀錄改掉了。

**為什麼複製由後端做**：前端傳 `content`／`tags`／`state` 給既有的 `generateBriefing` 也做得到，但
`templateUuid` 要一起帶就得另外有 `.publish`，複製出來的內容也要靠前端逐欄抄對。後端複製只多一個欄位、十幾行。

**Consequences**：
➕ 「每個 state 最多一版公開」由 DB 擋，不只靠應用程式。
➕ 前台不用改，照舊取每個 state 的第一筆 `PUBLISHED`，沒有就顯示空狀態。
➖ 舊版不再公開，只有編輯者看得到。
➖ 上線中的版本不能刪，只能下架，下架後前台變空，不會再退回上一版（推翻 ADR-335 的「刪掉目前版本，上一個已發布
  版本自動變回目前版本」）。
➖ 被取代和手動下架在資料上分不出來，都是 `inactive`、`updated_by` 是操作的人。
◾ 不在範圍：PRD VB-FEAT-001 依災害類型分四個固定段落的內容結構（ADR-274）。

---

### ADR-393 mock seed 重跑時，真人的列留著，mock 帳號審核、發布、最後改過的欄位設成 NULL

**白話**：測試者在 staging 用 mock 帳號審核或發布了真人的東西，下次帶 `SEED_MOCK` 部署時，那筆真人資料不再被刪，
只把「誰審核的／誰發布的／誰最後改的」清空。

**Context**：`scripts/seed_mock_scenarios.sql` 第 0 節每次都刪掉 mock 帳號（`c…`），連帶刪掉指向它們的列。真人的
角色申請、站點建議和合併紀錄、行前通知、公告，只要審核人或發布者是 mock 帳號，就整列刪掉。staging 上的測試者常用
`asuper01`（super_admin）審核和發布，真人的資料就跟著不見。PR #125 的 review（HC）要求改成保留。

有三個欄位原本不能是空的：
- `station_suggestion_merges.reviewed_by`；
- `briefings.updated_by`、`announcements.updated_by`（`209c4375c3e1` 加欄位時設成 NOT NULL）。

公告與行前通知的 `updated_by` 不只在編輯時寫：
- 發布時跟 `published_by` 一起寫成發布者（`announcements_repository.py`、`briefings_repository.py`）；
- 發布新的一版時，被取代、下架的那一版，`updated_by` 也記成發布者（ADR-363、ADR-364）。

所以只要 mock 帳號發布過一則，真人原本上線的那則就指向它，只放掉 `published_by` 不夠。

**Decision**：
- **migration `facf37b5c79d`**：三個欄位改成 nullable，model 跟著改成 `Mapped[str | None]`。
  - NULL 的意思是「做這件事的帳號已經不在了」。
  - 程式的每條寫入路徑照舊寫入操作者，只有 seed 的清除段會寫 NULL。
- **seed 第 0 節**：mock 做的（mock 前綴，或建立者是 mock 帳號）照刪。真人的列只是被 mock 帳號碰過的，留著，
  那個欄位設成 NULL：
  - 角色申請：`reviewed_by`。
  - 站點建議：`reviewed_by`。
  - 合併紀錄：`reviewed_by`（原本就清 `revoked_by`）；只有在 mock 站點上的合併照刪。
  - 行前通知：`updated_by`、`published_by`；從 mock 範本生成的，`template_uuid` 設 NULL（內容是生成時複製的）。
  - 公告：`updated_by`、`published_by`。
- **對象是 mock 團隊的角色申請照刪**：申請本身就是要加入 mock 團隊，而 `ck_role_requests_target` 不允許把
  `team_uuid` 設成空的。
- **downgrade**：
  - 行前通知、公告的 `updated_by` 是 NULL 時，填回作者（`created_by`），跟 `209c4375c3e1` 的回填一樣。
  - 合併紀錄有 NULL 審核人時直接報錯、印出筆數：沒有人可以填，刪掉又會丟掉那次改了什麼的紀錄。
- **GraphQL**：`StationSuggestionMergeType.reviewedBy` 改成可以是 null。原本寫 `str(m.reviewed_by)`，NULL 會變成
  字串 `"None"`。公告與行前通知的 `updater`／`publisher` 本來就是 nullable（`staff_user_ref` 遇到 None 回 None），
  前台也有「操作者未提供」的 fallback。

**為什麼 `updated_by` 不填回作者**：那樣不用改欄位，但最後修改的人會記錯；草稿的「草稿最近更新」會寫成作者
（`briefing-history.tsx`）。NULL 誠實，畫面也已經會處理。

**Consequences**：
➕ 重跑 `SEED_MOCK` 不再刪掉真人的資料。
➕ 「誰做的」不知道時明說不知道，不會冒名。
➖ 三個欄位不再由 DB 保證有值；新的讀取程式要當它可能是 NULL。
◾ 同一支 PR 的 seed 也讓 `asuper01`、`aaudit01` 不隨 seed 重建，密碼改在 VM 上用 `scripts/set_password.py`
  設（`Backend/DEPLOY.md`）。那是部署設定，不是 schema 決策，不另開 ADR。

---

### ADR-467 政府隊的管理員與成員可以發布、關閉公告，編輯、發布行前資訊；刪除只給超管

**白話**：公告和行前資訊多半來自現場的公所，之前只有超管能發，公所每次都要找超管代發。現在政府隊的管理員和成員
都可以自己發、自己關。NGO 隊不行。刪除還是只有超管能做。

**規則來源**：需求方定的兩條規則。一、政府隊的管理員與成員都可以發，NGO 不行（PRD-010 緊急公告、PRD-011 志工行前
資訊）。二、政府隊只給發布、關閉，不給刪除；政府隊可以處理任何一則，包括超管發的，但只能關掉或發新的一則取代。

**Decision**：

1. seed 的團隊角色 `admin` 與 `member` 加上四個授權，scope 都是 `all`：

   | capability | admin(team) | member(team) |
   |---|---|---|
   | announcement.publish | all（僅 gov） | all（僅 gov） |
   | announcement.edit | all（僅 gov） | all（僅 gov） |
   | pre_departure.publish | all（僅 gov） | all（僅 gov） |
   | pre_departure.edit | all（僅 gov） | all（僅 gov） |

   「僅 gov」由 ADR-468 在 `resolve_scope` 判斷，第一階段已經部署（ADR-473）。
2. **不給 `announcement.delete`、`pre_departure.delete`**。公告的刪除是軟刪，後台公告列表
   （`list_announcements`）會把它濾掉，跟 PRD「關掉不是刪除，歷史紀錄保留全文」衝突；行前資訊比照公告。
3. **scope 用 `all`，不分「誰發的」**：公告與行前資訊沒有擁有者欄位可以比對 team，也不屬於哪一隊（PRD-010
   「團隊層級的公告：不做」）。政府隊可以關掉或取代任何一則，包括超管發的。

**為什麼不分階級（超管的不能動）**：PRD-010「每頁只掛一則、發布就是取代」，政府隊發一則新的就會把超管那則換下來。
擋住「關掉」也擋不住「取代」；要全部擋就得改 PRD，超管不在線上時現場改點的公告會卡住。需求方選維持。

**Consequences**：
➕ 公所不用再找超管代發；災時改點、撤離的公告由現場直接發。
➕ 後台側欄「志工行前資訊」看 `pre_departure.edit`、公告頁的按鈕看各自的 capability，`/users/me` 一列出來前端就
  跟著出現，前端不用另寫角色判斷。
➖ 政府隊可以關掉超管發的公告。這是決策本身，不是漏洞。
➖ 有 `.edit` 的人看得到作者暱稱（`staff_user_ref`，ADR-335），政府隊的人也看得到了。
◾ 測試：`tests/test_me_capabilities.py`（seed 矩陣、6 種身分的權限清單）、
  `tests/test_graphql/test_gov_team_publishing.py`（政府隊發布、關掉超管的公告、刪除被擋；行前資訊同理）。

---

### ADR-468 NGO 擋在 `resolve_scope`，只擋角色給的授權；超管的個別授權照樣算數

**白話**：政府隊和 NGO 共用同一組 `admin`、`member` 角色，所以給角色授權，NGO 也會拿到。擋 NGO 的地方放在
`resolve_scope` 一處；超管在 `/admin/rbac` 個別開給 NGO 帳號的權限不擋，那本來就是開例外用的。

**Context**：現有兩種擋法：
- `require_gov_team`（ADR-064）：要在每支 API 自己呼叫，而且不看授權，NGO 有個別授權也一律擋。這四個權限的檢查
  在 `app/` 裡有 28 處（`check_permission`、`staff_user_ref`、`briefings/queries.py` 的 `_can_edit`），漏一處就漏。
  `capabilities()` 也會把 `GOV_TEAM_ONLY_PERMS` 從 NGO 的權限清單整個拿掉。
- `GOV_MEMBER_ONLY_PERMS`（ADR-459）：在 `resolve_scope` 擋，只擋 `member` 角色的授權，個別授權照算
  （ADR-073）。

使用者的決定：「特別授權本身就是額外開權限的，如果還不能使用的話那這功能就沒用了」。

**Decision**：

1. 新增 `GOV_TEAM_ROLE_ONLY_PERMS`（`app/core/permissions.py`）＝`announcement.publish`、`announcement.edit`、
   `pre_departure.publish`、`pre_departure.edit`。
2. `resolve_scope`：權限在這組、當前身分是團隊身分（任何團隊角色）、而且不是 active 的 gov team 時，只看綁在這個
   team 的個別授權（`_direct_grant_scope`）。跟 `GOV_MEMBER_ONLY_PERMS` 同一段程式，差別只在不看角色名稱。
   停用的 gov team 一樣擋（`_acts_for_gov_team` 要求 `status = active`）。
3. **不加進 `GOV_TEAM_ONLY_PERMS`**：那會讓 `capabilities()` 把個別授權也藏起來，前端拿到的權限清單跟實際檢查
   對不上。
4. 通知收件人（`notification_resolver`）不用改：它只用 `announcement.view_admin`、`ai_duplicate.review`、
   `station.review`、`role_request.review` 找人，不用這四個。

**Consequences**：
➕ 所有檢查（API、權限清單、作者暱稱、後台權限頁的有效權限）都經過 `resolve_scope`，答案一致。
➖ 角色×capability 矩陣（`GET /admin/rbac/matrix`）顯示的是原始授權，「僅 gov」要看目錄旗標（ADR-469）。
➖ 個別授權有幾個既有的坑，這組權限開放後會用在 NGO 身上（在 main 上實測過，是既有行為，不是這次的改動造成的）：
  - 這四個權限的檢查不帶資源，所以個別授權的 scope 沒有作用：給 `own` 也能動別人的公告。
  - 個別授權沒帶 `team_uuid` 時綁在 `user` 身分，後台會切成團隊身分，所以在後台用不到（403）。反過來，在前台用
    `user` 身分時，它算平台身分（不是任何團隊的身分），所以 ADR-471、472、474 只留給平台身分的事它也做得到：改發布過
    的公告、讓下架的公告重新上線、寫範本。這要超管先個別授權才會發生，所以接受。
  - 綁到對方不在的 team，API 回 200，但什麼都沒授權。
  - 前端沒有任何畫面呼叫個別授權的 API，目前只能直接打 API。
◾ 測試：`tests/test_me_capabilities.py`（NGO 管理員、成員、停用的 gov 都擋；NGO 個別授權照算；
  `require_scope` 與權限清單一致）、`tests/test_graphql/test_gov_team_publishing.py`（NGO 發不了、關不了；
  NGO 有個別授權可以發）。拿掉 `resolve_scope` 這段後，上面 8 個測試失敗。

---

### ADR-469 capability 目錄多一個 `team_gov_role_only` 旗標

**白話**：後台權限頁要能標「這個權限只對政府隊有效」，所以 `GET /admin/rbac/capabilities` 每個 capability 多一個
欄位。

**Decision**：`CapabilityInfo.team_gov_role_only: bool = False`，`GOV_TEAM_ROLE_ONLY_PERMS` 裡的四個為 `true`。
跟 `team_gov_member_only` 並列：那個是「`member` 角色僅 gov」，這個是「所有團隊角色僅 gov」。

**Consequences**：
➕ 後台權限頁可以照旗標顯示註記，不用寫死清單。
➖ API 回應多一個欄位，前端的 OpenAPI 合約檔要重新產生（`pnpm schemas:generate`）。前端要不要顯示註記是前端的事。
◾ 測試：`tests/test_rbac_admin_api.py`（旗標剛好是這四個，`announcement.delete` 不是）。

---

### ADR-470 migration `a3d9c61f7b24` 先寫授權，讓降級拿得掉；降級只刪自己新增的列

**白話**：每次部署都會先跑 migration、再跑 seed，所以光靠 seed 也會把授權補上。migration 先寫，是為了讓這幾列
有固定的 uuid，降級時才認得出、拿得掉。降級只拿掉這次補上的，原本就有的授權不動。

**Context**：`scripts/deploy.sh` 第 [8/9] 步先跑 `alembic upgrade head`，接著跑 `scripts/seed_rbac.py`。seed 的
`ensure_role_grant` 只補缺的那列，新列的 uuid 是隨機的，跟在 `/admin/rbac` 設的授權分不出來，降級無從挑出來刪。

**Decision**：
- upgrade：`admin`、`member`（`kind = 'team'`）缺哪個就補哪個，scope `all`，`ON CONFLICT ... DO NOTHING`。
  在 `/admin/rbac` 已經設過的授權保留原本的 scope；還沒有這兩個角色的資料庫留給 seed。
- 新增的列 uuid 不用隨機值，用 `md5('a3d9c61f7b24/<role>/<key>')::uuid`：每個資料庫都算得出同一個值，執行期
  的授權（`gen_random_uuid`）不會產生這種值。
- downgrade：只刪 uuid 等於上述值的列。升級前就有的授權 uuid 不同，不論 scope 都留著。
- 值用綁定參數（`:role`、`:key`、`:scope`）。接在 main 的 head `b7f0c2a914de` 之後。

**為什麼不照 `c4e7a2b91d05` 刪 scope 為 `all` 的列**：那會連升級前在 `/admin/rbac` 設成 `all` 的同一筆一起刪掉，
違反「只拿掉這次加的」。code review 指出這點，使用者選修掉。

**Consequences**：
➕ 降級只回到升級前的狀態，不會多刪。
➖ 超管要收回政府隊的這幾個授權，要把 scope 設成 `none`（`PUT /admin/rbac/roles/{uuid}/permissions/{cap}`）。用
  `DELETE` 刪掉那列，下一次部署 seed 會以 `all` 加回來。這是 seed 既有的行為（ADR-055），但這四個是第一批超管很
  可能想對政府隊收回的授權。
➖ 角色在 `upgrade head` 之後才由 seed 建立的資料庫（全新環境、本機 docker），這次 migration 什麼都沒寫，授權是
  seed 以隨機 uuid 寫的，所以降級也什麼都不刪。
➖ 降級照 uuid 刪，不看之後有沒有改過：這次補上的列被超管改成 `own` 或 `none`（原地改，uuid 不變），降級還是會刪。
  升級前本來就沒有這列，所以說得通。
➖ 升級後有人把這次補上的那列刪掉、再在 `/admin/rbac` 重新授予，新的列 uuid 是隨機的，降級不會刪它。這是
  執行期的決定，留著是對的。
◾ 測試：`tests/test_migration_gov_team_publish_grants.py`（補上缺的；runtime 設成 `own` 與 `all` 的都保留；
  沒有任何團隊角色拿到 delete；downgrade 回到升級前，包括 runtime 的 `all`）。用舊的「刪 scope 為 all」寫法跑，
  降級那個測試失敗。

---

### ADR-471 發布過的公告，只有平台身分可以改字；團隊身分只改草稿

**白話**：公告一旦發布過，改字會蓋掉頁面上（或歷史紀錄裡）原本的內容，原本的字不會留下。政府隊要改，就關掉或發新的
一則把它換掉；還沒發布過的草稿照樣可以改。超管照舊可以改。

**Context**：ADR-335 讓已上線公告可以原地編輯（要 `.edit` 加 `.publish`），下架的公告只要 `.edit` 就能改。ADR-467
之後政府隊兩個都有。實測政府隊可以用 `updateAnnouncement` 改掉超管那則上線公告的字，這不在需求說的「關掉或發新的
取代」裡。前端沒有任何畫面呼叫 `updateAnnouncement`，只能直接打 API。使用者選「只擋政府隊」。

第一版只擋「上線中」的公告，code review 指出可以繞過：先關掉（或被新公告取代下架），改字，再重新發布。所以改成
看「有沒有發布過」。

**Decision**：`updateAnnouncement` 改到 `published_at` 有值的公告（上線中或已下架）時，當前身分是團隊身分就 403
（「close it or publish a new announcement to replace it」）。`published_at` 只在發布時寫入、不會清掉
（`announcements_repository.py`），草稿的判斷本來就是 `published_at IS NULL`。平台身分照 ADR-335：上線中的要
`announcement.publish`。判斷放在 repository 的 `check_published` 回呼裡，與「是否上線」在同一把鎖下。
團隊身分的判斷是共用的 `require_platform_identity`（`app/graphql/context.py`），ADR-472 也用它。

**為什麼不是所有人都不能改**：那會改到超管現有的行為；使用者選只擋政府隊。PRD-010 寫「已發布的不能原地改字」，
超管這部分跟 PRD 仍不一致，留待之後決定。

**Consequences**：
➕ 政府隊動得到任何一則公告，但不會無聲改掉發布過的字，包括自己發的；被取代的那則留在歷史紀錄。讓下架的公告重新
  上線也會改寫歷史（發布者與時間），由 ADR-474 擋。
➖ 擋的是「團隊身分」，不是「政府隊」：NGO 有個別授權也一樣只能改草稿。
➖ 超管跟團隊的規則不同，要記得是身分決定，不是權限決定。
➖ 團隊改得到別人（包括超管）還沒發布的草稿。草稿不公開，也還沒進歷史，所以不擋。
◾ 測試：`tests/test_graphql/test_gov_team_publishing.py`（改超管上線公告被擋、內容沒變；關掉後再改也被擋；
  自己發布過的也被擋；自己的草稿可以改；平台身分改上線公告照舊可以）。

---

### ADR-472 行前資訊的範本只有平台身分能建、能改；團隊身分讀範本、從範本產生草稿

**白話**：水災、地震、風災那幾份範本是起點，政府隊可以挑來產生草稿，但不能新增或改範本。

**Context**：ADR-467 給政府隊 `pre_departure.edit` 與 `.publish`。新增範本要 `.publish`，修改要 `.edit` 加
`.publish`，而且是原地覆寫、沒有版本。所以政府隊可以把超管的範本改成空白，效果跟刪除一樣，但刪除（`.delete`）
是刻意不給的。code review 指出這點。前端只用到「讀範本清單」與「從範本產生草稿」；新增、修改、刪除範本沒有頁面
呼叫。使用者選「範本只有超管能建、能改」。

**Decision**：`createBriefingTemplate`、`updateBriefingTemplate` 在權限檢查之後，當前身分是團隊身分就 403
（`require_platform_identity`）。讀範本（`briefingTemplates`／`briefingTemplate`，要 `.publish`）與
`generateBriefing(templateUuid:)` 不變，政府隊照樣能用。

**Consequences**：
➕ 範本不會被團隊覆寫，政府隊的畫面不受影響（前端本來就沒有改範本的功能）。
➖ 跟 ADR-471 一樣是看身分：平台身分有權限就能寫範本，團隊身分有權限也不行。
◾ 測試：`tests/test_graphql/test_gov_team_publishing.py`（政府隊新增、修改範本被擋；讀得到範本清單；從範本產生
  草稿成功）。

---

### ADR-473 政府隊的發布權限分兩階段部署：先上擋人的規則，再上授權

**白話**：如果授權和擋 NGO 的程式一起部署，在新程式上線前那幾分鐘，舊程式不會擋 NGO，NGO 就能發公告；新版沒過健康
檢查而自動回滾時，授權留在資料庫、舊程式繼續放行，問題會一直在。所以拆成兩支 PR：先上規則，再上授權。

**Context**：`scripts/deploy.sh` 第 [8/9] 步用臨時容器跑 `alembic upgrade head` 與 `seed_rbac.py`，這時舊的 backend
還在服務；第 [9/9] 步才換上新的 backend。新版 readiness 失敗時（`service` 階段）只回滾 image，不回滾資料庫。第一版
把授權（seed＋migration）和擋人的程式放在一起，code review 指出這個時間差。同類寫法的前例 `c4e7a2b91d05`
（ADR-459）也有同樣的時間差，當時沒處理。使用者選「拆成兩支 PR」。

**Decision**：

1. **第一階段**：`GOV_TEAM_ROLE_ONLY_PERMS` 的擋人規則（ADR-468）、目錄旗標（ADR-469）、團隊只改草稿
   （ADR-471）、範本限平台身分（ADR-472）、團隊不能讓下架的公告重新上線（ADR-474）。seed 不動、沒有 migration：團隊角色這時還沒有這四個權限，部署前後都
   沒有人多拿到權限。
2. **第二階段（接在第一階段之後的另一支 PR）**：seed 與 migration 給團隊角色 `admin`、`member` 這四個權限（ADR-467、ADR-470）。
   第一階段部署完成之後才合併、部署。這時就算第二階段回滾，跑的也是已經會擋 NGO 的第一階段程式。

**Consequences**：
➕ 任何時間點 NGO 都拿不到這四個權限：舊程式不會遇到授權，第二階段的回滾目標也已經會擋。
➖ 要部署兩次；第一階段上線後到第二階段之前，政府隊還不能發。
➖ 要記得順序：第二階段必須等第一階段部署完才合併。

---

### ADR-474 下架的公告，只有平台身分可以讓它重新上線；團隊身分要發新的一則

**白話**：讓一則下架的公告重新上線，會把它的發布者和發布時間改成這次的人和時間，歷史紀錄裡原本那筆就不見了。政府隊
要再發同樣的內容，就發一則新的。超管照舊可以讓舊公告重新上線。

**Context**：`setAnnouncementActive(active: true)` 對下架的公告也有效：`announcements_repository.set_active` 會讓它
重新上線、取代頁面上現行的那則，並改寫 `published_at` 與 `published_by`。上線只要 `announcement.publish`，ADR-471
只擋了 `updateAnnouncement`。ADR-467 給政府隊這個權限後，政府隊就能把幾個月前下架的公告重新上線，改掉那
筆歷史的發布者與時間，這跟需求說的「關掉或發新的取代」不一致。code review 指出這點，使用者選「擋掉」。前端的發布
對話框只對剛建立的草稿呼叫上線，沒有讓舊公告重新上線的畫面。

**Decision**：`setAnnouncementActive(active: true)` 遇到 `published_at` 有值、目前沒上線的公告時，當前身分是團隊
身分就 403（「publish a new announcement instead」）。判斷放在 repository 的 `check_republish` 回呼裡，跟「是否
上線」在同一把鎖下，用的是 ADR-471 的 `require_platform_identity`。草稿（`published_at IS NULL`）照常可以發布；
關掉（`active: false`）不受影響。

**Consequences**：
➕ 團隊身分碰不到歷史紀錄：發布過的公告，團隊只能關掉，或發新的一則取代。
➖ 政府隊關錯了也不能直接重新上線，要用同樣內容再發一則。
➖ 跟 ADR-471 一樣看身分：NGO 有個別授權也一樣擋；用 `user` 身分的個別授權算平台身分，擋不到（ADR-468）。
◾ 測試：`tests/test_graphql/test_gov_team_publishing.py`（政府隊讓超管下架的公告重新上線被擋，發布者與時間不變；
  自己發布過再下架的也被擋；平台身分照舊可以重新上線）。
