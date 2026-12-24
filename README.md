# 斯诺克实时排名 · 待扣积分追踪

**Snooker Live Rankings & Points-to-Defend Tracker** — 一个纯静态、手机与桌面端都好用的斯诺克世界排名追踪网站：**「当前正式（template=31）」/「下站临时（template=35）」双口径一键切换**、实时临时排名、未来每一站排名赛要扣除的两年前积分、扣完后的赛季末底盘与模拟位次、What-If 情景模拟、单赛季榜晋级安全线、严格区分排名赛/邀请赛的赛程，以及独立的 **「三大赛 / 邀请赛」专区**（2027 大师赛签表、大满贯亮灯表、冠军联赛邀请赛版、上海大师赛/冠中冠荣誉）。

> 数据来源：**Data source: [snooker.org](https://www.snooker.org/)**（已迁移至官方 JSON API `api.snooker.org`；非商业个人项目，仅做聚合、加工与页面展示；排名以 WST 官方公布为准）
> 本项目**不是独立数据集，也不对外提供公共 JSON API**：`data/*.json` 仅保留本站前端展示所需的聚合/加工结果，原始 API 响应只作为本地与 CI 的中间缓存（`.gitignore` / `actions/cache`，不提交、不发布）。
> **每位使用者 / fork 都必须单独向 `webmaster@snooker.org` 申请自己的 `X-Requested-By` header，严禁共用他人值；请不要单纯 fork 后就让定时工作流继续重复轮询。**
> 源码 MIT（见 [LICENSE](LICENSE)）；`data/*.json` 聚合数据版权归 snooker.org；与 WST / snooker.org 无关联，视觉仅为致敬。

---

## 0. 先用起来：普通球迷 / 源码与 Fork

### A. 普通球迷：直接打开线上站点（无需 Fork、无需本地环境）

- **线上地址（部署后）**：`https://<owner>.github.io/<repo>/` —— 打开即用，手机 / 平板 / 桌面浏览器均可。
- **PWA 一键安装成桌面 / 手机应用**（`manifest.webmanifest` + 192/512/maskable 图标；刻意不加缓存旧数据的 Service Worker，每次打开都是最新快照）：
  - 桌面 Chrome / Edge：地址栏右侧的「安装 斯诺克实时排名」图标（或菜单 → 投放、保存和分享 → 将页面作为应用安装），之后以无地址栏独立窗口从开始菜单 / 任务栏启动。
  - Android Chrome：菜单 →「添加到主屏幕 / 安装应用」；iOS Safari：分享 →「添加到主屏幕」。
- **Windows 桌面快捷方式直接指向线上（`--app=<Pages URL>`）**：本地仓库已有脚本时一行命令即可把快捷方式切换为线上独立窗口，之后完全不需要本地静态服务：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\install-shortcut.ps1 -OnlineUrl https://<owner>.github.io/<repo>/
  ```

  或手动改快捷方式属性：目标 `"C:\Program Files\Google\Chrome\Application\chrome.exe" --app=https://<owner>.github.io/<repo>/`（Edge 同理用 `msedge.exe`）。

### B. 源码下载 / Fork 注意事项

- **只想看数据请不要 Fork**：Fork 默认会继承仓库的定时工作流（`update-data.yml` 每 6 小时请求一次 `api.snooker.org`）。只是读者的话直接收藏线上站点或装 PWA 即可；若已 Fork，请到 **Actions 页点「Disable actions」** 或删掉 `.github/workflows/update-data.yml`，别无意中给 snooker.org 增加请求。
- **先申请自己的 `X-Requested-By`**：每位使用者 / fork 都必须单独向 `webmaster@snooker.org` 申请自己的 `X-Requested-By` header（说明应用名称、用途与非商业性质），**严禁共用他人值**。GitHub Actions 中配置 Secret `SNOOKER_ORG_X_REQUESTED_BY`，本地则复制 `.env.example` 为 `.env` 填入；缺失时构建会直接报错退出（不会泄漏任何配置值）。
- **想自建部署**：Fork 后在 **Settings → Pages** 选择 GitHub Actions 源（§8 有完整步骤）；`NOTIFY_WEBHOOK_URL` / `ODDSPAPI_API_KEY` 是可选 Secret，**`SNOOKER_ORG_X_REQUESTED_BY` 是运行刷新流水线所必需的 Secret**。
- **合规**：统一串行限流（任意两次真实 HTTP 请求间隔 ≥ 32 秒，约 2 req/min 上限；`tmp/api-cache` 持久化上次请求时间戳 + 文件锁），定时 ≥ 6 小时一次，非商业，保留 `Data source: [snooker.org](https://www.snooker.org/)` 署名与链接；不要高频抓取、不要把原始 API 响应或加工结果当作独立数据集再分发。
- **许可**：源码 MIT（`LICENSE`）；`data/*.json` 聚合数据版权归 snooker.org，不在 MIT 授权范围内；图标为原创绘制，未使用任何官方商标文件。

---

## 1. 功能一览

| 视图 | 内容 |
| --- | --- |
| **排名口径切换胶囊**（顶部，所有排名 / 矩阵 / 模拟视图联动） | **`当前正式`（template=31）｜`下站临时`（template=35）**。默认自动跟随当前窗口：排名赛进行中 → 下站临时，否则 → 当前正式；手动选择写入 `localStorage` 持久化，并出现一键「跟随当前窗口」恢复自动。胶囊旁 `?` 一句话解释两者区别（为什么德国赛开打前一个月就已扣/加分）。`当前正式` 下主表显示 `officialRank / officialTotal / officialChange` 与「开打后→临时值」预告，矩阵首列重新纳入下一站（如德国大师赛）并标「下一待扣」；`下站临时` 保持原有 T35 预结算行为 |
| **实时排名**（默认主表） | 当前口径对应的排名（官方 / 临时）、中文名 + 英文副标 + 国旗、积分、净变动（官方榜变动 / 本站净变动）、未来合计待扣（正式口径含下一站两年前同站待扣）、扣完后保底基准、扣完后模拟位次及升降；点击表头按「积分 / 待扣最多 / 扣完后基准 / 模拟升幅 / 姓名」排序；桌面端冻结左侧两列并可横向滚动，手机端自动切换为卡片列表；`当前正式` 下额外标注「下一站已计」保底徽标与 `开打后→£…` 提示 |
| **待扣矩阵** | **历史积分列驱动 + 左连接赛历**：`下站临时` 按日期横向列出 T35 活跃列之后的后续待扣站（当前 6 站）；`当前正式` 把下一站重新纳入矩阵作为首列「下一待扣」（当前 7 站 = 德国赛 + 6 站），显示真实 `activeDefending` 待扣与 `activeLocked`（临时口径已计入、正式口径未计入）的「已含 N」保底徽标，节点推进到「德国后」即与 T35 临时总分逐人一致；未匹配历史列区分 `停办 · 纯扣无补`、`更名续办（深圳公开赛）`、`待确认到期` 与 `~预估到期`；「下一赛季初」矩阵保留上一历史赛季（2025/26）全部仍有非零待扣分的排名赛列（当前 18 站，含停办的沙特大师赛、更名续办的西安大奖赛→深圳公开赛），按 `cutoffDate` 排序；热力色块突出高额扣分；`0*` 可悬停/点击看说明；**时间节点选择器**即时重算节点总分与模拟位次，终点恒为 template=42 底盘（£0 校验） |
| **情景模拟** | 顶部明确标注**基准口径**（`当前正式 T31` 或 `下站临时 T35`）；`当前正式` 下假设下一站成绩：正式积分 = 正式 − 两年前同站待扣 + 预计所得、底盘 = 底盘 + 预计所得 − 该站已计保底，最终总分与临时口径一致；`下站临时` 下：① 自动识别进行中赛事的待赛对阵，一键切换胜者；② 手动选择任意球员 × 任意站 × 预计成绩（含 `0*` 种子首轮出局选项；默认选中活跃列/下一待扣站），实时查看总分、名次、赛季末底盘联动；**停办 / 未匹配历史列不出现在可选赛事中** |
| **三大赛 / 邀请赛**（独立专区，与排名/扣分完全隔离） | **不计入世界排名积分 · 不参与扣分**。① 2026/27 三大赛进度卡：英锦赛（已完赛：贾德·特鲁姆普 10–6 吴宜泽）、大师赛 2027（1/10–17，Alexandra Palace，总奖金 £1,015,000 / 冠军 £350,000，首轮至半决赛 11 局 6 胜、决赛 19 局 10 胜）、世锦赛 2027（4/17–5/3，克鲁斯堡，卫冕冠军吴宜泽）；② **2027 大师赛 16 强签表**（由 snooker.org 赛事页实时解析并做**胜者传递校验**：首轮 8 场真实签位；1/4 决赛、半决赛（2 张）、决赛（1 张）在前置比赛未完赛时一律显示 `tbd: true` + 待定标签「威尔逊 / 奥沙利文 胜者」/「QF1 胜者」，**绝不把源站预填的种子占位名当成已晋级选手**；仅当前置比赛完赛且胜者确定后才显示具体姓名/国旗/比分。淘汰树按 Grid/Flex 递归对齐并带细线连线、上半区/下半区轻量分隔；每张卡片底部显示提亮的北京时间、轮次与局数赛制，手机端卡片内横向滑动）；③ **大满贯亮灯表**（2027 大师赛 16 强，英锦 / 大师 / 世锦三盏灯，`满贯` 与 `差 1 冠听牌`：赵心童缺大师赛、凯伦·威尔逊缺英锦赛、马克·艾伦缺世锦赛）+ 历史大满贯得主榜（奥沙利文 23 / 亨德利 18 / 戴维斯 15 …）；④ 冠军联赛（邀请赛版）2026-12-21 ~ 2027-01-23 第 1–7 组 + 冠军组进度（无签表时降级为赛程 + 外链）；⑤ 本赛季已完赛邀请赛荣誉（上海大师赛 特鲁姆普 11–6 凯伦·威尔逊 £210,000；冠中冠 凯伦·威尔逊 10–8 克里斯·韦克林 £150,000） |
| **单赛季榜** | 解析 template=43，展示世界大奖赛（前 32）、球员锦标赛（前 16）、巡回锦标赛（前 12）的资格安全线与边缘差额（线内末位 vs 线外首位） |
| **赛程** | 与「三大赛 / 邀请赛」共用二级分段入口（手机底栏保持 5 个按钮，赛程高亮）；本赛季剩余 + 下一赛季初赛程；排名赛与邀请赛（冠军联赛邀请赛版、大师赛等）严格区分，邀请赛明确打标「邀请赛 · 不计/不扣积分」，绝不混入待扣合计 |
| **选手详情抽屉** | 两年积分构成、实时 → 底盘恒等式、T35 活跃站（进行中 / 下一站）已计入/已扣、逐站待扣清单（明确标注「是否计入当前实时总分 / 是否计入赛季末底盘」）、后续站已提前锁定的资格赛保底、扣分时间轴 SVG、单赛季积分构成、「加入关注」（`localStorage` 持久化）；`当前正式` 口径下顶部附官方排名/总分 + 到临时口径的桥接公式说明 |
| **其他** | **WST 官网风格视觉**（绯红主色 + 转播级深色默认主题 / 官方米白榜单浅色主题、球架三角几何、排名徽章、原创图标与多尺寸 favicon/ICO）；中文 / 英文 / 全拼 / 拼音首字母搜索；快捷筛选 Top 20 / Top 32 / Top 64 / 全部 / 中国军团 / 我的关注；顶部状态栏显示赛季、快照时间（UTC + 北京时间）、£0 对账徽章（异常时红色告警 + 差异明细弹窗）、数据源；桌面端导航 6 项（新增「三大赛 / 邀请赛」），手机端底栏保持 5 项通过赛程分段进入邀请赛；Windows 桌面快捷方式（独立 App 窗口） |

### 对账结果（2026-12-21 快照 · 德国大师赛成为 T35 活跃列之后）

```
[RECONCILE] ok=True top20=20/20 top64=64/64 all=128/128 resets=26 overrides=1
```

- Top 20：20/20 通过，最大偏差 **£0**
- Top 64：64/64 通过，最大偏差 **£0**
- 全部 128 人：128/128 通过，最大偏差 **£0**（含 26 名「积分重置」球员与 1 条显式特例覆盖：赵心童 2025 世锦赛 £500,000）
- 对照实测：吴宜泽 实时 **£1,382,700** / 后续待扣 £84,400 / 赛季末底盘 **£1,298,300**；周跃龙 实时 **£402,300** / 后续待扣 £34,000 / 底盘 **£368,300**；丁俊晖 实时 £327,000（已含德国大师赛 £5,400）/ 底盘 £218,000
- **双口径自检（`official_window_identity`，128/128 通过）**：`officialTotal − activeDefending + activeLocked == liveTotal`，最大偏差 £0。`当前正式`（template=31 · Updated after the Scottish Open）下：凯伦·威尔逊 **£846,350**（尚未扣 2025 德国大师赛 £100,000；开打后 → £746,350）；丁俊晖 **£321,600**（尚未加 2027 德国大师赛资格赛保底 £5,400；开打后 → £327,000）；吴宜泽 **£1,395,900**（activeDefending £13,200 → 临时 £1,382,700）。`下站临时` 口径下仍为上述临时值，矩阵 6 列、结算 £0。
- **三大赛 / 邀请赛专区（`data/invitationals.json`）**：`builtAtUtc 2026-12-21T04:20:02Z`，`errorZh = null`；大师赛赛事页（event=2560）解析出 16 强完整签表（首轮 8 场 / 1/4 决赛 4 场预填对阵 + 半决赛/决赛占位，轮次 11/11/11/19 局）；上海大师赛（特鲁姆普 11–6 凯伦·威尔逊）与冠中冠（凯伦·威尔逊 10–8 克里斯·韦克林）决赛解析成功；冠军联赛邀请赛版 8 个阶段（第 1 组 12/21 进行中、其余待赛）页面暂空虚 → 优雅降级为赛程 + 外链。
- 苏格兰公开赛决赛（吴宜泽 9–3 周跃龙）结束后，snooker.org 的 `template=35` 活跃列自动从 `SO` 滚切到 `GM`；管线按 **T35 表头动态识别活跃列**（不写死任何赛事），见 §2.2 与 §9。
- **停办 / 更名赛事审计（2025/26 历史列）**：下一赛季参考矩阵保留 18 个 2025/26 排名赛列——
  - **沙特大师赛**（8–16 Aug 2025，80 人有分共 £1,951,000，最高 Neil Robertson £500,000）确已停办（2026/27 同档期由中国公开赛 China Open 2026-08-08~16 替代，冠军 £250,000，奖金更低）→ `停办 · 纯扣无补`，~2027-08-16 预估到期；
  - **西安大奖赛**（7–13 Oct 2025，最高 Mark J Williams £177,000）**并非停办**：2026/27 迁址更名为 **深圳公开赛**（Shenzhen Open，2026-09-28 ~ 10-04，冠军 £177,000 持平）→ `更名续办（深圳公开赛）`，按更名后档期预估 ~2027-09-28 ~ 10-04 到期（待 2027/28 赛历确认），下季赛历公布深圳站后自动并入；
  - 2024/25 版本的沙特大师赛 / 西安大奖赛（2024 年 8–9 月）已过两周年到期节点，不在当前滚动总分与待扣中（见 §2.8）。

---

## 2. 数据口径（先看这里）

### 2.1 三张基准表

> 说明：下表保留社区熟悉的旧网页 `template=NN` 口径名称作为概念对照；**抓取已迁移至 `api.snooker.org` 官方 JSON API**，各基准表由对应 `rt=...` 排名榜 + `?t=21` 逐站积分重建，完整「旧页面 → 新端点」映射见 §5.1。

| 页面 | 用途 | 本项目字段 |
| --- | --- | --- |
| `template=35`（Provisional World Rankings） | **实时临时排名**。页面始终只有 1 个赛事列 = **活跃列**（当前执行扣分的节点：进行中的赛事，或刚完赛后的下一站）。snooker.org 已按该列结算：扣除两年前（season−2）同站积分，并计入本站已得/资格赛保底。`±` 列为「较官方榜」的积分变动；`C` 列为官方排名（template=31） | `liveTotal`、`liveChange`、`currentEvent`、`rankChange`、`activeLocked`（= 本站已计入 T35 的积分/保底） |
| `template=42`（Provisional End-of-Season Rankings） | **赛季末底盘（保底基准）**：扣完后续待扣站两年前积分，并计入后续站已提前锁定/已得的资格赛保底（活跃列本身已在实时总分中结算，不重复计） | `floorTotal`、`floorRank` |
| `template=43`（Provisional World Grand Prix Rankings） | **单赛季榜**（世界大奖赛资格榜），含提前锁定的保底；前 32 晋级世界大奖赛 | `one_year.json` |
| `template=42&season=<season−2>` | 两年前赛季末榜：取同站赛事的积分列，作为后续待扣站的**待扣积分**来源（历史列驱动，见 §2.8）；活跃站对应的两年前列即 `activeDefending` | `defending[]`、`events[]`、`activeDefending` |
| `template=43&season=<season−1>` | 上一赛季单赛季榜（早期赛季快照）：下一赛季参考矩阵的早期历史列（含已停办站） | `nextSeason.events[]`、`nextDefending[]` |
| `template=42&season=<season−1>` | 上一赛季赛季末榜：下一赛季参考矩阵的后期历史列（与上一行按赛事合并去重；单页缺失时容错降级并在 `meta.dataSource.notes` 记录） | `nextSeason.events[]`、`nextDefending[]` |
| `template=31`（官方世界排名） | **当前正式榜单**：官方排名、总分、较上期变动与「Updated after …」更新时间；用于 `当前正式` 口径与 `official_window_identity` 自检（见 §2.9） | `officialRank`、`officialTotal`、`officialChange`、`officialRankChange`、`officialUpdatedAt`、`officialNote` |
| `template=2`（日历）+ 进行中赛事页 + 邀请赛赛事页 | 赛程（排名赛 / 邀请赛 / 资格赛 / 已完赛分区）、当前对阵与各轮奖金；赛程中 T35 活跃且未开赛的赛事标 `isNext`（「下一站」高亮）；日历中 `Invitational` 赛事（大师赛、冠军联赛各组、上海大师赛、冠中冠）的赛事页单独解析进 `invitationals.json`（见 §2.10） | `schedule.json`、`currentEvent`、`invitationals.json` |
| `event_prizes.json`（2025/26 同站赛事页整理） | 各站各轮奖金表，用于手动情景模拟的成绩选项 | `events[].prizeTable` |

### 2.2 核心恒等式（£0 容差硬校验）

```
当前实时积分 − 后续待扣站（严格晚于 T35 活跃列）两年前积分合计 + 后续站已锁定保底 == template=42 赛季末基准值
liveTotal    − defendingTotal                                    + lockedGuaranteed     == floorTotal
```

- **T35 活跃列（动态识别）**：`template=35` 始终只显示一列赛事——当前执行的扣分节点（苏格兰公开赛进行中为 `SO`，决赛结束后自动滚切为 `GM`）。该站的两年前积分**已从实时总分扣除**，本站已得/资格赛保底积分**已计入实时总分**；因此它既不再算「待扣」，也不算「锁定」。列名由 T35 表头 + 日历动态解析为统一赛事 slug（`event_slug`，如 `SO/GM/WO/WGP/PC/TC/WC` → `scottish-open/german-masters/...`），任何一站滚切都无需改代码。
- **待扣积分** = 两年前（season−2）同站赛事的实际计入排名分值（不是奖金，见 `0*`），**只统计严格晚于活跃列的排名赛**（按日历顺序）。
- **已锁定但尚未计入实时表的保底分（lockedGuaranteed）**：仅当某后续站（晚于活跃列）的资格赛已打完、出现在 `template=42` 列中时才计入——例如苏格兰公开赛阶段，德国大师赛资格赛已打完，选手在 `template=42` 的 GM 列出现 £5,400 / £3,600 / £1,000 保底（已进底盘、未进实时）；滚切到 GM 后这 £5,400 已并入实时总分，锁定清零。当前（GM 为活跃列）后续 6 站资格赛都未开打，故 `lockedGuaranteed` 全为 0，`floorTotal == liveTotal − defendingTotal`。界面以 🔒 /「锁定」徽标标注「实时总分：尚未计入 / 赛季末底盘：已计入」。
- **live_cutoff_identity**：`template=35` 的积分变动（`pointsChange`）== 活跃列本站所得 − 两年前同站已扣（`deductedPrev`，积分重置球员按 0 计），构建时对全部 128 人做附加自检。

### 2.3 `0*` 规则（种子/高排位选手首轮出局不计排名积分）

- 德国大师赛、威尔士公开赛的 64 强轮，以及世锦赛正赛首轮（32 强）/ 资格赛对应轮次，**种子或高排位选手首轮落败只拿奖金、不计排名积分**（赛事页写作 `£3,600 / £0` 等）。
- 这类格子解析为 `kind: "prize_only"`（`points: 0`）：界面上显示为琥珀色虚线 `0*`，与普通 `0`（参赛但 0 分）以及 `·`（未参赛 / 无积分）明确区分，悬停/点击给出解释，**后续不产生待扣**。
- 当前 2024/25 赛季末榜列里尚未出现 `0*` 标记（该规则此后才生效）；解析器与界面已完整支持，单元测试用合成夹具覆盖。

### 2.4 活跃站（进行中或下一站）的差额计算

T35 活跃站已计入的积分/保底（决赛日双方各 £45,000 的亚军保底，或下一站如德国大师赛 2027 的资格赛保底 £5,400 / £3,600 / £1,000）**已同时计入实时总分与赛季末底盘**。情景模拟（`scope: "current"`）只追加差额：

```
实时总分'   = 实时总分   + newPoints − 活跃站已计入[player]
赛季末底盘' = 赛季末底盘 + newPoints − 活跃站已计入[player]
```

- 进行中决赛例（2026-12-20 决赛日）：冠军奖金 £100,000 − 已计入保底 £45,000 = **+£55,000**；`pendingMatches[].winDelta` 给出精确差额，落败一方保持已计入的保底不变。
- 下一站例（2026-12-21 快照，GM 为活跃列）：丁俊晖已计入德国大师赛 £5,400 → 假设夺冠，实时与底盘均 **+£94,600**（£100,000 − £5,400，`liveDelta == floorDelta`，冒烟测试与 pytest 均覆盖）。

### 2.5 后续待扣站的模拟公式

对后续待扣站 E（严格晚于 T35 活跃列）假设得到 `newPoints`：

```
实时总分'   = 实时总分   + newPoints − defending[E]   （实时口径仍含两年前同站待扣分，本站结束后扣出）
赛季末底盘' = 赛季末底盘 + newPoints − locked[E]      （底盘已剔除待扣，且已计入后续站提前锁定的保底）
```

例：某后续站（如威尔士公开赛）资格赛已打完并有锁定保底时，夺冠实时 +（冠军 − 两年前同站待扣）、底盘 +（冠军 − 已锁定保底），模拟该站结算后 £0 恒等式仍成立（`test_outputs` / `test_rollover` 覆盖）。

### 2.6 积分重置与特例覆盖

- **积分重置（自动识别）**：两条路径任一命中即标记 `pointsReset: true` 并按 £0 待扣处理：① 剩余待扣站口径下 `floorTotal − (liveTotal − defendingTotal + lockedGuaranteed) == defendingTotal`（且 > 0）；② 剩余待扣已为 0（`floorTotal == liveTotal`）但活跃站的 `pointsChange` 直接等于本站所得（说明两年前同站旧积分也已不在滚动总分中，`deductedPrev` 计 0，如 Hammad Miah）。对账仍 £0 闭合；2026-12-21 快照共 26 人（如 江俊、傅家俊、吉米·怀特、米切尔·曼…），`baseTotal = liveTotal − defendingTotal` 恒非负（旧口径下会出现负值撞 Schema `minimum: 0` 的问题已消除）。
- **遗留特例（显式覆盖 + 赛季作用域）**：赵心童 2025 世锦赛 £500,000——当时以业余身份夺冠，未列入 2024/25 赛季末榜，但计入其两年滚动总分，将在 2027 世锦赛结束后扣除。写在 `pipeline/overrides.json`（`carryoverDeductions.<playerId>.<event-slug>`），**每条必须带显式 `season`（赛季代码，如 `2026` = 2026/27 赛季）**，只在声明赛季内生效，避免跨赛季误用；缺 `season` 或 `points` 非正整数时构建直接报错退出（退出码 2，不写 data/）。对账时应用并记录在 `meta.json.reconciliation.overridesApplied`（含 `season`）。新赛季若有新特例，请为新赛季代码单独声明一条，旧条目自动失效。
- **对账差异**：若某球员无法用上述规则闭合，`meta.json.reconciliation.mismatches` 记录选手、站点、精确金额与差额，前端状态徽章红色告警并可点开明细；默认**不覆盖**已发布数据（见 §5）。

### 2.7 邀请赛隔离

日历中 `Type = Invitational` 的赛事（冠军联赛邀请赛版各组、大师赛、上海大师赛、冠中冠等）**绝不进入** `rankings.json` 的待扣合计 / 排名计算 / What-If 选项：

- `schedule.json` 中 `countsForRanking: false`，界面打标「邀请赛 · 不计/不扣积分」；
- 荣誉、签表与冠军记录只写入独立的 `data/invitationals.json`（`invitationals.py`，见 §2.10），与 `reconcile.py` / `simulate.py` 完全无耦合；邀请赛解析失败只在专区显示降级提示，不影响排名刷新、对账与部署。

### 2.8 停办 / 历史列驱动（左连接赛历）

旧实现只从未来赛历（`template=2`）反查两年前同站积分：某站一旦停办、不在当前或下季赛历里，它的历史待扣列就会被静默丢弃。现已改为 **历史积分列驱动 + 左连接赛历**：

- **当前赛季剩余矩阵**：以 `template=42&season=<S−2>` 的历史列为全集；匹配到日历的事件正常展示；未匹配但有非零分且未过期（原结束日 + 2 年 > 活跃站开杆日）的列按 `catalog.py` 的显式登记分类：`EVENT_RENAMED`（如 `xian-grand-prix → shenzhen-open`）在继任赛事仍待赛时**并入继任赛事列**（`renamedFrom` + 更名续办角标），否则显示 `更名续办（继任赛事）`；只有登记在 `EVENT_DISCONTINUED` 的赛事才标 `停办 · 纯扣无补`（绝不单凭“不在赛历”推断停办），其余一律 `待确认到期`；按 `cutoffDate` 排入时间轴与节点滑块。已过期（到期日早于活跃站）的列归入 `expired_slugs`。
- **下一赛季参考矩阵（`nextSeason`）**：`template=43&season=<S−1>`（早期列）+ `template=42&season=<S−1>`（后期列）按赛事合并去重，左连接 `template=2&season=<S+1>`。不在下季赛历的历史列：
  - 属于 `EVENT_RENAMED` 且继任赛事已在下季赛历 → 历史积分**并入继任赛事匹配列**（`renamed: true, renamedFrom, deducts` 仍写历史赛事名，如“2025 西安大奖赛”）；继任赛事尚未公布 → 独立列 + `renamed: true` + `更名续办（<继任>）`，预估日期取继任赛事当前赛季档期 +1 年（`~待下季赛历确认`）；
  - 属于 `EVENT_DISCONTINUED` → `discontinued: true` + `停办 · 纯扣无补`，预估到期 = 原结束日 + 2 年，备注写明替代赛事（沙特 → 中国公开赛）；
  - 其他未匹配（当前赛季仍在赛历，或未登记的未知赛事）→ `待确认到期`，日期 = 原结束日 + 2 年（`~预估到期`），备注提示确认停办后登记到 `EVENT_DISCONTINUED`。
- **字段**：`status`（`upcoming`/`unmatched`）、`discontinued`、`renamed`、`renamedFrom`、`successor{slug,nameZh,start,end,currentStart,currentEnd}`、`estimated`、`cutoffDate`、`badgeZh`、`noteZh`、`originalDatesLabel`；`meta.stats` 增加 `nextSeasonDiscontinued / nextSeasonRenamed`。
- **What-If**：`apply_assumptions`（Python/TS 双端）跳过 `discontinued` / 非 `upcoming` 的赛事，`WhatIfView` 也不把未匹配/停办列放进可选赛事——历史遗留列只允许按节点扣分，绝不凭空生成新赛事奖金（匹配到继任赛事后的 normal upcoming 列可正常模拟）。
- **历史列覆盖率检查**：`reconcile.py` 的 `historical_columns_covered` 会逐列核对两年前历史列——凡有非零分、却既非活跃列、又不在待扣（含停办/更名并入）清单、也不属于已到期的列，打印 `[RECONCILE-WARN] historical column not covered ...` 并把明细写入 `meta.json.reconciliation.historicalCoverage`（`ok:false` 会让对账不通过、阻断发布）；`historicalCoverage` 同时记录 `renamed` 映射。
- **中文名映射**：`catalog.py` 新增 `saudi-arabia-masters`（沙特大师赛 / 沙特赛）与 `xian-grand-prix`（西安大奖赛 / 西安赛），并修复旧 `event_slug` 后缀匹配把 "Saudi Arabia **Masters**" 误判为 `masters`（大师赛）的问题。
- **2024/25 与 2025/26 审计结论**：snooker.org 的历史 `template=42/43` 会把较早的列折叠进 `…`，因此 2024/25 版沙特大师赛（2024-08-30–09-07，event 1839）无逐列明细可读；但用 2025/26 全部 18 站逐事件列独立加总核验 `live == 2025/26 总分 + 2026/27 单赛季总分 + 2024/25 剩余待扣`，128 人中 99 人完全一致，29 个例外 = 赵心童 £500,000 显式特例（+500,000）+ 28 个负数残差（积分重置球员旧分不计入；其中 25 人已由 `pointsReset` 标出，另有 3 人——Wang Xinbo 3461 −£4,500、Ashley Hugill 1323 −£14,400、Craig Steadman 131 −£2,000——是 2025/26 才进职业、2024/25 无分的重置球员，`floor == live`、无待扣，无需特例/无需补标；David Grace 已标 `pointsReset` 但不在负残差中），**无任何正的残差** → 2024/25 早期积分（含 2024 沙特大师赛、2024 西安大奖赛）已到期滚出滚动总分。2025/26 的沙特大师赛（停办遗留）与西安大奖赛（更名续办）仍在当前 `template=35` 滚动总分中，将在 2027/28 赛季按预估节点扣除。

### 2.9 双口径：`当前正式`（template=31） vs `下站临时`（template=35）

同一份 snooker.org 数据、两个时点，顶部胶囊一键切换，**£0 对账针对临时口径，两种口径通过恒等式精确桥接**：

```
officialTotal − activeDefending + activeLocked == liveTotal        （official_window_identity，128/128 通过）
  activeDefending : 下一站（T35 活跃列）两年前同站积分 —— 正式榜尚未扣除，临时榜已扣
  activeLocked    : 下一站已计入临时榜的所得/资格赛保底 —— 正式榜尚未计入
```

- **为什么德国赛开打前一个月就已扣分/加分**：snooker.org 的 `template=35`（临时世界排名）把活跃列按「本站结算后」口径预结算——先扣掉两年前同站积分，再把你本站已拿到的资格赛保底/已得加分；而 `template=31`（官方世界排名）要等该站真正结束才结算。胶囊旁 `?` 与页脚用一句话说明这一区别。
- **自动默认**：`currentEvent.inProgress === true`（排名赛进行中）→ `下站临时`；否则（站间休赛期，下一站已开打前）→ `当前正式`。手动选择写入 `localStorage`（键 `snooker-tracker:rank-mode`），刷新后保持，并出现一键「跟随当前窗口」清除覆盖恢复自动。
- **数据字段**（`rankings.json` 顶层 + `meta.json` + 每名球员）：`officialUpdatedAt / officialNote`（如 `Updated after the Scottish Open`）、`officialRank / officialRankChange / officialTotal / officialChange`、`activeDefending / activeDefendingKind / activeLocked`。
- **前端行为**：
  - `当前正式`：主表显示官方名次/积分/变动 + `开打后→临时值` 提示（如凯伦·威尔逊 **£846,350** 未扣 £100,000、丁俊晖 **£321,600** 未加 £5,400），`下一站已计` 徽标标出 `activeLocked`，未来待扣 = `activeDefending + defendingTotal`；矩阵把下一站作为首列「下一待扣」（7 站，显示真实待扣与「已含 N」保底，节点「德国后」= 临时榜逐人总分）；What-If 标注基准并执行 `正式 − 该站待扣 + 预计所得` / `底盘 + 预计所得 − 该站已计保底`，结果与临时口径一致。
  - `下站临时`：与既有行为完全一致（主表 `liveTotal`、矩阵 6 列不含活跃站、What-If 只补差额）。
  - 单赛季榜、赛季末底盘、扣完后模拟位次与口径无关；矩阵终点恒为 `template=42`（£0 校验）。
- **Python/TS 双端**：`reconcile.py` 产出 `official_window_identity` 附加自检（`meta.reconciliation.checks`），`simulate.py` 与 `src/lib/simulate.ts` 同步实现 `mode="official"` 分支，`test_rollover` / `test_outputs` / `smoke.mjs` 用合成 + 真实快照双重覆盖。

### 2.10 三大赛 / 邀请赛专区（`pipeline/triple_crown.json` + `data/invitationals.json`）

- **静态荣誉配置 `pipeline/triple_crown.json`**：只收录经真实公开数据核对的三冠王与历史，不臆测——
  - 英锦赛冠军 1977–2026：snooker.org `template=7` 仅有 2004+，1977–2003 取自 Wikipedia「UK Championship」历届决赛并逐条核对（2004–2026 与 snooker.org 完全一致）；
  - 大师赛 1976–2026、世锦赛 1977–2026：snooker.org `template=7` 逐届决赛页（现代克鲁斯堡时代，不含 1972 年伯明翰世锦赛）；`Mark Williams` 别名并入 `Mark J Williams`；
  - 2027 大师赛奖金池 £1,015,000 / 冠军 £350,000 与赛制（首轮至半决赛 11 局 6 胜、决赛 19 局 10 胜）来自 WST 公开信息并写入 `noteZh/sources`（snooker.org 赛事页不列大师赛奖金）；
  - 当前大满贯榜：奥沙利文 23（8/8/7）、亨德利 18（5/6/7）、史蒂夫·戴维斯 15（6/3/6）、塞尔比 10、希金斯 9、马克·威廉姆斯 7、特鲁姆普 6、罗伯逊 6、亚历克斯·希金斯 4、墨菲 4、特里·格里菲斯 3。
- **动态解析（`snooker_tracker/invitationals.py`）**：
  - 抓取当前日历中 `Type = Invitational` 且带 id 的赛事页（`html_source.py`，`allow_cache_fallback=True`；当前 11 页，失败只记 note，不阻断构建）；
  - 大师赛：`parse_event` 解析出场次（同一 `td.player` 里的 `A / B` 占位对被识别为占位而非两名选手，`To be decided` 行保留为结构化空场次；`pending_matches` 只保留双方均为真实选手的场次，不影响排名赛 What-If）→ `_build_bracket_rounds` 按 `Round 1 → Quarterfinals → Semifinals → Final` 逐轮做**胜者传递校验**：后续轮次每一侧只在**前置比赛已完赛（completed/finished）且胜者确定**，或源站给出单个非占位确认选手时才落位真实球员；否则 `player=null`、`tbd: true`、`player1Label/player2Label` 写「X / Y 胜者」（ feeders 双方已知）或「R1-1 胜者 / QF1 胜者 / SF1 胜者」（ feeders 未知），`slot`（R1-1…QF1…SF1…F1）、`feeds`、`half`（upper/lower）与 `scheduledUtc/scheduledBeijing` 一并输出；源站若缺少某轮次则合成对应数量的 TBD 槽位；选手经 `PlayerIndex.from_rankings` 补全中文名与国旗，`fieldIds` 取首轮 16 人；决赛结束后自动更新冠军/亚军/比分并把奖杯年追加进对应球员亮灯；
  - **2027 大师赛 QF 槽位时间核实**：缓存源页（event=2560）中 4 行 1/4 决赛各自带 `scheduled` 时间且行顺序对应 R1 配对——QF1(R1-1/R1-2) 2027-01-16 03:00、QF2(R1-3/R1-4) 2027-01-15 21:00、QF3(R1-5/R1-6) 2027-01-14 21:00、QF4(R1-7/R1-8) 2027-01-15 03:00（北京时间），半决赛 SF1/SF2 为 01-17 03:00 / 01-16 21:00、决赛 01-17 21:00；各场时间均晚于其前置场次，已随 `slot/feeds` 绑定并写入快照测试；源站若未给具体时间则显示「时间待定」；
  - 大满贯亮灯：以 2027 大师赛 16 强为名单，逐人统计英锦/大师/世锦冠军年份，计算 `counts / total / missing / status`（`grand_slam` 满贯、`one_away` 差 1 冠听牌如赵心童缺大师赛、凯伦·威尔逊缺英锦赛、马克·艾伦缺世锦赛、`two_away`、`none`）；`grandSlam` 为历史大满贯得主榜；
  - 邀请赛荣誉：日历中非冠军联赛、非大师赛的邀请赛（上海大师赛、冠中冠）解析决赛（冠军/亚军/比分/奖金/赛事页生成时间）；冠军联赛（邀请赛版）按阶段输出第 1–7 组 + 冠军组（`datesLabel / status / winner / sourceUrl`），页面暂无签表时降级为赛程 + 外链；
  - **失败隔离**：`build.py` 用 `try/except` 包裹 `build_invitationals`，任何异常都写入 `fallback_invitationals`（合法空文档 + `errorZh`），排名构建、£0 对账、schema 校验与部署照常进行（`test_invitationals.py` 用 monkeypatch 验证）。
- **Schema 与 CI**：`schemas/invitationals.schema.json`；`config.DATA_FILES` 与 `scripts/ci/diff_data.py` 的 `BUSINESS_FILES` 均纳入 `invitationals.json`（忽略 `builtAtUtc` / `pageGeneratedAt`；大师赛签表、荣誉、亮灯变化会触发提交与部署，摘要显示「邀请赛/三大赛数据更新」）；`update-data.yml` 提交清单包含 `data/invitationals.json`。
- **前端**：`InvitationalsView.tsx` 独立专区（顶部 disclaimer「不计入世界排名积分 · 不参与扣分」）；桌面端导航新增第 6 项「三大赛 / 邀请赛」，手机端底栏仍为 5 个按钮（每个 ≥44px），通过「赛程日历｜三大赛 / 邀请赛」分段控件进入，底栏保持「赛程」高亮；大师赛签表改为**递归淘汰树**（`BracketTree`/`BracketPair`/`HalfBlock`：QF 垂直居中对齐左侧两场 R1、SF 对齐两张 QF、决赛对齐两张 SF，细线连线 + 上半区/下半区标签；2 张半决赛卡 + 1 张决赛卡均为与首轮同构的待定卡片而非高空框；卡片底部北京时间 11.5px、轮次与局数文字提亮加粗，深浅主题均清晰），手机端卡片内横向滑动（页面无横向溢出），点击签表/亮灯表中的球员可打开排名详情抽屉。

---

## 3. 目录结构

```
.
├── data/                     # 前端直接消费的聚合/加工 JSON（仅这些文件进入 Vite dist/data/ 与 Pages）
│   ├── rankings.json         # 双口径排名（正式/临时）、待扣明细、赛季末底盘、模拟位次、当前赛事/下一赛季
│   ├── one_year.json         # 单赛季榜与三条资格线
│   ├── schedule.json         # 剩余赛程 + 下一赛季初赛程（严格区分排名赛/邀请赛）
│   ├── meta.json             # 更新时间、赛季、数据源/接口记录、对账校验结果与差异列表
│   ├── history.json          # 精简历史快照（用于「较上期快照」升降）
│   ├── draws.json            # 下一站签表树（What-If 名额约束）
│   ├── matches.json          # 赛程首页具体对阵 / 局分
│   ├── odds.json             # 可选赛前参考赔率（默认关闭）
│   └── invitationals.json    # 三大赛/邀请赛专区（大师赛签表、大满贯亮灯、冠军联赛、邀请赛荣誉）
├── .env.example              # 本地 .env 占位模板（仅空值，不含真实 X-Requested-By）
├── LICENSE                   # MIT（仅覆盖源码；data/*.json 聚合数据版权归 snooker.org）
├── assets/snooker-tracker.ico# Windows 多尺寸图标（16/32/48/64/128/256，桌面快捷方式用）
├── public/                   # manifest.webmanifest（PWA）、favicon.svg/png、apple-touch-icon、pwa-192/512/maskable 图标（原创）
├── schemas/                  # JSON Schema（Draft 2020-12），构建与测试时校验
├── pipeline/                 # Python 数据管线（uv 管理）
│   ├── snooker_tracker/
│   │   ├── build.py          # CLI 入口：API 抓取 → 归一化 → 对账 → 校验 → 原子写入（邀请赛失败自动降级）
│   │   ├── api_client.py     # 官方 API Client：X-Requested-By、≥32s 持久化串行节流、429/5xx 退避、原始响应缓存
│   │   ├── sources/api_source.py  # api.snooker.org JSON → SourceBundle 归一化（排名/赛历/对阵/签表/邀请赛）
│   │   ├── fetch.py          # 旧 HTML 抓取器（仅保留作离线夹具/兼容调试；默认生产走 API）
│   │   ├── parse.py          # 旧 HTML 解析器（离线夹具测试用）
│   │   ├── reconcile.py      # 待扣映射、£0 对账、积分重置识别、特例覆盖、official_window_identity
│   │   ├── simulate.py       # 情景模拟规则（temporary / official 双分支，与前端 src/lib/simulate.ts 同口径）
│   │   ├── invitationals.py  # 三大赛/邀请赛构建（大师赛签表、大满贯亮灯、冠军联赛、荣誉，纯展示不影响排名）
│   │   ├── catalog.py        # 赛事/国家/国旗代码与中文名
│   │   └── sources/          # api_source.py（主）+ html_source.py（离线夹具/旧网页兼容）
│   ├── players_zh.json       # 球员中文名映射表（键 = snooker.org Player ID，含英文名核对）
│   ├── overrides.json        # 遗留特例覆盖（carryoverDeductions，每条带 season 作用域，加载时强校验）
│   ├── event_prizes.json     # 各站各轮奖金/积分表（手动模拟用；API 不提供奖金，缺失站显示为空）
│   ├── triple_crown.json     # 三大赛静态荣誉配置（英锦/大师/世锦历届冠军、2027 大师赛奖金与赛制、备注来源）
│   └── tests/                # pytest（API Client 节流/重试/脱敏、增量缓存、失败保留旧数据、合成夹具、真实快照不变量）
├── src/                      # Vite + React 19 + TypeScript + Tailwind CSS v4 前端
│   ├── components/           # Header/StatusStrip、各视图（含 InvitationalsView）、PlayerDrawer、DataStatusModal…
│   └── lib/                  # 格式化、搜索、双口径模拟引擎（official/temporary）、localStorage、国旗按需加载
├── scripts/
│   ├── smoke.mjs             # 无头 Chrome 冒烟测试（数据驱动检查，桌面 + 移动端）
│   ├── generate_icons.py     # 由矢量几何生成 PNG 图标、PWA 图标与多尺寸 ICO（Pillow）
│   ├── ci/diff_data.py       # 业务 JSON 去重比较（忽略时间戳 / meta.json，输出 changed + summary）
│   ├── ci/notify.py          # 可选 webhook 通知（Bark / 飞书 / Slack / 钉钉 / 企业微信自动适配 + 通用 JSON）
│   └── launcher/             # Windows 启动器：start.vbs/start.ps1、stop.ps1、refresh.ps1/.vbs、trigger-refresh.ps1、serve.py、install-shortcut.ps1
├── .github/workflows/        # update-data.yml（每 6 小时刷新 + 部署）、deploy.yml（push 部署）
├── tmp/                      # 本地缓存：tmp/api-cache 原始 API 响应/球员表/签名/节流时间戳（已 .gitignore，不提交不进 dist）
└── README.md
```

---

## 4. 本地开发

前置：Node.js ≥ 20.19（建议 22/24+）、[uv](https://docs.astral.sh/uv/)（自动管理 Python 3.12，无需系统 Python）。

```bash
# 1) 前端
npm install
npm run dev            # http://127.0.0.1:5173

# 2) 数据管线（另开终端）
cd pipeline
uv sync                # 安装 pypinyin / beautifulsoup4 / lxml / pytest / jsonschema
uv run pytest          # 单元测试（API Client 节流/重试/缓存、离线夹具、真实快照不变量）
```

> 仓库已提交一份 `data/*.json` 聚合快照，直接 `npm run dev` 就能看到完整站点；只有想刷新数据时才需要跑管线。

### 4.1 刷新数据

```bash
cd pipeline

# 首次本地刷新：准备 .env（复制 .env.example → .env，填入你自己向 snooker.org 申请的 X-Requested-By）
# 在线抓取（默认走官方 JSON API；统一串行节流 ≥32 秒；写入 ../data，自动做 schema + £0 对账）
uv run python -m snooker_tracker.build --source api

# 可选参数
#   --out ../data            输出目录
#   --cache ../tmp/api-cache 原始 API 响应中间缓存目录（默认 tmp/api-cache，已 .gitignore）
#   --env-file <path>        指定本地 .env 路径（默认仓库根 .env；已存在的环境变量优先）
#   --source api|auto|html   数据源（默认 auto：在线=api，离线夹具=html；html 仅保留作迁移前旧网页兼容）
#   --allow-mismatch         对账存在差异时仍发布（meta.json 标记 ok=false，前端红色告警）
#   --today YYYY-MM-DD       覆盖“今天”（测试用）
```

> 无网络或缺少 `SNOOKER_ORG_X_REQUESTED_BY` 时：缺失 header 配置会直接报错退出（不泄漏任何配置值）；API 短时 429/5xx 会在有限次指数退避后优雅降级，打印 warning 并保留上一版 `data/` 不变（退出码 0，不破坏站点与 CI）。原始 API 响应只留在 `tmp/api-cache`，绝不进入 `data/` 或 `dist/`。

离线调试（不联网，解析 `tmp/fixtures/` 中保存的旧 HTML 合成夹具，仅用于回归测试旧解析器/对账规则）：

```bash
# 首次：把需要的页面各抓一次存到 tmp/fixtures（文件名约定见 tests/fixture_factory.py 的 write_fixture_set）
#   template35.html, template42.html, template43.html,
#   t42_s<season-2>.html, t43_s<season-1>.html, t31_s<season>.html,
#   calendar_s<season>.html, calendar_s<season+1>.html, event<当前赛事id>.html
uv run python -m snooker_tracker.build --offline --fixtures ../tmp/fixtures
```

### 4.2 构建与自测

```bash
npm run build                       # tsc --noEmit + vite build → dist/（含 dist/data/*.json）
npm run preview                     # http://127.0.0.1:4173
npm run smoke                       # 用本机 Chrome（playwright-core，不下载浏览器）跑 97 项数据驱动冒烟检查
# 可选：BASE_URL=http://127.0.0.1:5173/ npm run smoke（对 dev server）
#       CHROME_CHANNEL=msedge npm run smoke
```

---

## 5. 数据管线细节与安全门禁

### 5.1 抓取内容（`api.snooker.org` 官方 JSON API）

生产抓取已从旧 `snooker.org/res` 网页迁移到 `https://api.snooker.org/` 官方 JSON API。统一 `ApiClient`（`pipeline/snooker_tracker/api_client.py`）负责：

- 强制注入 `X-Requested-By`（来自环境变量 `SNOOKER_ORG_X_REQUESTED_BY`，本地 `.env` / CI Secret），缺失时直接报错退出且不泄漏配置值；
- **全局串行限流 ≥ 32 秒**：`tmp/api-cache/_throttle.json` 持久化上次请求时间戳 + 文件锁，跨步骤/跨进程也不会突破 2 req/min；
- 429/5xx/网络错误做有限次指数退避重试（32s → 64s，最多 3 次尝试）；401/403 视为鉴权配置错误；
- JSON 结构校验、异常日志脱敏（不打印请求头/密钥）；原始响应仅落盘到 `tmp/api-cache/`（中间缓存，本地 `.gitignore`、CI `actions/cache`），**绝不进入 `data/` 或 Pages 发布目录 `dist/`**；
- 403/429/5xx 连续失败或返回空/异常数据时，打印 warning 并**保留上一版已发布 `data/` 不变**（退出码 0），不清空站点、不破坏 CI。

旧页面 → 官方 API 端点映射：

| 旧网页 | 官方 API 端点 | 用途 / 说明 |
| --- | --- | --- |
| `template=35`（Provisional World Rankings） | `?rt=ProjectedMoneyRankings&s=<S>` | 实时临时排名总分/名次（活跃列 = 当前/下一站排名赛，由 API 赛事列表 + 日期推导） |
| `template=42`（Provisional End-of-Season） | `?rt=ProjectedEndOfSeasonMoneySeedings&s=<S>` | 赛季末底盘总分/名次 |
| `template=43`（Provisional WGP Rankings） | `?rt=ProvOneYearMoneyRankings&s=<S>` | 单赛季榜（184 行，含非职业选手；含活跃站临时积分。纯 `OneYearMoneyRankings` 不含活跃站已计分，实测差额如 5,400） |
| `template=31`（当前官方世界排名） | `?rt=MoneyRankings&s=<S>` + `?rt=PrevMoneyRankings&s=<S>` | 官方排名/总分；± 变动由两榜差值推算 |
| `template=2`（日历） | `?t=5&s=<S>&tr=main`（当前/下一季，及 S-1/S-2 长期缓存） | 赛事列表/资格赛/邀请赛（含 `NumUpcoming/NumActive/NumResults` 签名） |
| 当前赛事页 / 签表 / 邀请赛页 | `?t=6&e=<EventID>` | 赛事全部对阵/结果；按 t=5 的 `Num*` 签名命中缓存则跳过，已完赛且已缓存直接跳过 |
| `template=21/24`（实时局分/近期对阵） | `?t=7&tr=main`（进行中含中场休息）+ `?t=14&tr=main`（即将开始）+ `?t=15&ds=2&tr=main`（近几日赛果） | 局分/待赛/完赛合并；`Status`：0 未开始、1 进行中、2 中场休息/暂停、3 已结束（忽略废弃的 `Unfinished`/`OnBreak`） |
| 各赛事单列积分（T35/T42/T43/T31 的逐站列） | `?t=21&e=<EventID>`（当前/上一赛季有效；2024/25 实测 HTTP 500） | 每站每人积分（`{Player, Points}`）；已完成赛事按签名/缓存跳过，仅活跃/有新积分的赛事请求 |
| 轮次赛制/奖金信息 | `?t=12&s=<S>` | `Distance` = 抢 N 局（Best of = 2N−1）；`Money` = 该轮负者奖金（决赛为亚军奖金，Round 17 为冠军奖金）；`NumLeft` 映射为 `last` |
| 球员中文映射 / 英文名 / 国旗 | `?t=10&st=p&s=<S>` + `?t=10&st=a&s=<S>` | 职业 + 业余/历史球员名单（含 TBD 占位 id 376），**7 天 TTL 缓存** |
| 当前赛季探测 | `?t=20` | 返回 `CurrentSeason` |

**字段语义与派生说明（不静默造假）**：

- Match 稳定主键不使用会随记录修改而变化的 `ID`，内部按 `(EventID, Round, Number)` 归并/排序；
- 排名 `ChangePosition`/`ChangeSum` 在当前榜单中恒为空 → `officialChange`/`officialRankChange` 由 `MoneyRankings` 与 `PrevMoneyRankings` 差值推算；`liveChange = liveTotal − officialTotal`；`rankChange = officialRank − provisionalRank`；`seeding = officialRank`；`isCareerHigh = provisionalRank < HighestRanking`；
- `officialUpdatedAt` 取最近已完赛排名赛结束日（21:00 UTC，API 不提供页面生成时间）；`CurrentSeason`/`t=5` 无 `current/former` 标记时按 `today` 与起止日期推导；
- 两年前（S−2）逐站待扣列、上一赛季（S−1）历史列与 `one_year` 已完赛列在 API 原始缓存冷启动时由**上一版已发布聚合快照**初始化（`?t=21` 仅覆盖当前/上一赛季；2024/25 赛季实测 500）；`stillIn` 由赛事对阵推导；`championCols` 由近赛果/赛事页决赛与上一版聚合延续；`newcomer` 沿用上一版聚合；
- API 不直接提供的字段安全退化：`tourCardSafe`/`onCutoff = false`，`0*`（种子首轮出局仅奖金）与普通 0 分不作区分；赛事奖金仅在本地 `event_prizes.json` 有档位时填充（如大师赛/邀请赛决赛奖金来自 `t=12` 轮次表），否则为空；`meta.dataSource.notes` 会记录本次退化/派生说明。

**单次刷新请求预算（每次真实请求间隔 ≥32 秒）**：

| 场景 | 请求数 | 预计耗时 |
| --- | --- | --- |
| 冷启动（CI 缓存为空、仓库带上一版 `data/`） | ~24 次（t=20、t=5×4、t=10×2、rt 排名榜×6、t=12×1、t=6×6 非空赛事、t=21 活跃×1、t=7/14/15×3） | ~13–14 分钟；叠加 429/5xx 退避另计，工作流 `timeout-minutes: 30` |
| 日常增量（缓存命中；每 6 小时） | ~12–14 次（t=20、t=5×2、rt 排名榜×5–6、t=21 活跃×1、t=7/14/15×3；未变化的 t=6/t=12/球员表/历史列全部跳过） | ~7–8 分钟 |

**缓存与增量**：`actions/cache@v4` 持久化 `tmp/api-cache`（key `snooker-api-cache-<run_id>`，`restore-keys: snooker-api-cache-`），其中包含原始响应、球员表、t=21 已完成赛事积分、t=6 签名与上次节流时间戳。旧 HTML 抓取器 `fetch.py` / `html_source.py` 仅保留用于离线合成夹具测试与兼容调试，不再用于生产刷新。

### 5.2 写入安全

1. 全部产物先写入 `data.staging/` 并通过 `schemas/*.schema.json` 校验。
2. **完整性硬门槛**（不过 → 退出码 2，`data/` 原样保留）：Provisional / 赛季末榜 ≥ 64 行（防止空数据/截断）、单赛季榜 ≥ 64 行、总分不能全为 0、球员集合一致、榜单按积分降序、官方总分/排名恒等式、当前赛季剩余赛事能映射到两年前同站。
3. **对账 £0 门槛**：任一球员恒等式不闭合 → 打印 `[RECONCILE-MISMATCH]`（选手、待扣站点、精确金额、差额），暂存产物与 `failure.json` 保留到 `tmp/failed-build/`（CI 中作为 artifact 上传），**退出码 3 且不覆盖 `data/`**。只有显式 `--allow-mismatch` 才会带着 `reconciliation.ok=false` 发布（前端红色告警）。抓取/解析/完整性/schema 校验失败（退出码 2）同样会写入 `tmp/failed-build/failure.json` 留证。
4. 通过后才逐个原子替换 `data/*.json`。

`meta.json` 记录：快照时间（UTC/北京）、赛季、`dataSource`（mode/buildMode/docs 的 URL、生成时间、大小、SHA-256）、`apiAdapter` 探测状态、`reconciliation`（`ok`、`rule`、`tolerance`、`groups.top20/top64/all`、`mismatches[]`、`pointsResetPlayers`、`overridesApplied`、`checks[]`）等。

---

## 6. 官方 API 与 `X-Requested-By`

- `https://api.snooker.org/` 需要**已批准的 `X-Requested-By` 请求头**；未携带/错误会返回 HTTP 401/403，必须联系 `webmaster@snooker.org` 申请。
- **每位使用者 / fork 都必须单独申请自己的值，严禁共用他人值**；并遵守非商业、署名、低频（2 req/min）要求。
- 配置方式：环境变量 `SNOOKER_ORG_X_REQUESTED_BY`（本地 `.env` 不提交，见 `.env.example`；CI 用 GitHub Actions Secret 同名注入）。代码与仓库中**不写入任何真实凭证**，日志/报错/`meta.json` 也不会输出该值。
- 实现位置：`pipeline/snooker_tracker/api_client.py`（`ApiClient`、`Throttle`）与 `pipeline/snooker_tracker/sources/api_source.py`（`ApiSource`，把 JSON 归一化回原有 `SourceBundle` 契约，保持输出 schema 向前兼容）。
- **排名类型 `rt` 实测记录（当前赛季 2026，间隔 ≥32 秒各 1 次）**：
  - `rt=ProjectedMoneyRankings&s=2026`：HTTP 200，返回 128 条，对应 `template=35` 实时临时排名（吴宜泽 1,382,700 分等与旧页一致）；
  - `rt=ProjectedEndOfSeasonMoneySeedings&s=2026`：HTTP 200，返回 128 条，对应 `template=42` 赛季末底盘（吴宜泽 1,298,300 等与旧页一致）；
  - `rt=ProvisionalEndOfSeasonMoneySeedings&s=2026`（Hermund 邮件中的命名）：HTTP 200 但返回空字符串 `""`（非列表、0 条，无效排名类型）→ **不采用**；以 `help.html` 列出的 `ProjectedEndOfSeasonMoneySeedings` 为准。
- **旧网页 `template=21`（Live Scores 局分）≠ 官方 API `?t=21&e=<EventID>`（赛事排名积分）**：迁移后 live 局分改由 `?t=7&tr=main` / `?t=14` / `?t=15` 提供，`?t=21` 只用于逐站积分列；两者不可混用。

---

## 7. 网络与代理（终端子进程）

`fetch.py` 使用 `urllib`，会自动读取环境变量里的代理：

```bash
# 例：Clash 本地代理（按你的端口修改）；Git Bash / PowerShell / cmd 语法略有不同
export HTTPS_PROXY=http://127.0.0.1:7890
export HTTP_PROXY=http://127.0.0.1:7890
# 或使用 ALL_PROXY / 开启 Clash TUN 模式
```

若代理未生效，报错会提示 `Network error … export HTTP_PROXY/HTTPS_PROXY` 而不会卡死重试。

---

## 8. GitHub Actions 与 GitHub Pages 部署

> ⚠️ 仓库远程创建 / `git push` 属于对外可见操作：请先确定**仓库归属与可见性**并自行执行；本地初始化时不会自行推送。

### 8.1 开启 GitHub Pages（一次性设置）

1. 在 GitHub 新建仓库（如 `snooker-live-rankings`，可见性自选），然后本地：

   ```bash
   git init -b main
   git add .
   git commit -m "feat: snooker live rankings & points-to-defend tracker"
   git remote add origin git@github.com:<owner>/<repo>.git
   git push -u origin main
   ```

2. 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**（无需选择分支，部署由工作流完成；`actions/configure-pages` 会自动创建 `github-pages` 环境）。
3. 仓库 **Settings → Actions → General → Workflow permissions** 保持默认即可（工作流已按最小权限逐项声明：`contents: write` 仅用于提交 `data/`，`pages: write` / `id-token: write` 仅用于 Pages 部署）。
4. 首次部署：推送到 `main` 会触发 **Deploy frontend**；之后到 **Actions → Refresh data & deploy → Run workflow** 手动跑一次即可验证抓取 + 部署链路。站点地址：`https://<owner>.github.io/<repo>/`（前端使用相对路径 `base: './'` 与 `./data/*.json`，子路径下无需改配置）。

### 8.2 刷新流水线 `update-data.yml`（三个触发钩子）

| 钩子 | 说明 |
| --- | --- |
| `schedule` | **每 6 小时一次**：`cron: "23 */6 * * *"`（UTC，北京时间 02:23 / 08:23 / 14:23 / 20:23）。6 小时的间隔是为了对 snooker.org 保持礼貌的低频访问 |
| `workflow_dispatch` | 手动触发，两个可选布尔参数：`force_deploy`（默认 `false`，即使业务数据没有实质变化也重建并部署 Pages）、`notify`（默认 `true`，设 `false` 可跳过本次 webhook 通知） |
| `repository_dispatch` | 外部 webhook / 脚本触发：`event_type = refresh-rankings`（见 §8.4） |

- **权限与并发**：顶层声明最小权限 `contents: write`、`pages: write`、`id-token: write`；`update-data.yml` 用 `concurrency: { group: pages, cancel-in-progress: false }`，整个 run（含提交与链式调用的 deploy 作业）持有 `pages` 组 —— 刷新、提交、部署全部串行，避免并发抢写与重复部署。**父子工作流不共用同一并发组**（官方文档提醒：调用方与被调用工作流用同一 group 可能互相取消/排队；且被调用工作流里的 `github.workflow` 是调用方名称）：`deploy.yml` 的并发组写成 `group: ${{ github.workflow == 'Refresh data & deploy' && format('pages-called-{0}', github.run_id) || 'pages' }}` —— 直接 `push`/`workflow_dispatch` 触发时仍是 `pages`（与刷新串行），被 `update-data.yml` 通过 `workflow_call` 调用时自动改用本次 run 唯一的 `pages-called-<run_id>`，彻底消除父子同组互相等待/取消的风险。若重命名 `update-data.yml` 的 `name:`，请同步修改该字符串（`pipeline/tests/test_ci_scripts.py` 会校验两者一致）。
- **步骤**：`checkout` → 解析参数 → `uv sync --frozen` → 备份旧 `data/` → 恢复 `tmp/api-cache`（`actions/cache@v4`：原始 API 响应、球员表、t=6/t=21 签名、节流时间戳）→ **在线 API 构建**（`--source api`：统一 ≥32s 节流 → **£0 对账** → JSON Schema 校验 → 原子替换 `data/`；缺失 `SNOOKER_ORG_X_REQUESTED_BY` 报错退出；API 暂不可用/异常时 warning 并保留旧数据；邀请赛解析失败仅降级专区）→ `uv run pytest` → **业务 JSON 去重比较**（`scripts/ci/diff_data.py`，比较 `rankings.json` / `one_year.json` / `schedule.json` / `history.json` / `invitationals.json` / `draws.json` / `matches.json` / `odds.json`，忽略时间戳与 `meta.json`）→ **仅当有实质变化**才提交并推送 `data/`（提交清单含 9 份 JSON：`rankings.json one_year.json schedule.json meta.json history.json invitationals.json draws.json matches.json odds.json`）→ **链式部署**。
- **比赛日更密集刷新（仅作建议，未保留高频 cron）**：默认 cron 仅为每 6 小时一次 `23 */6 * * *`。如确实需要比赛日增量局分，优先用 `workflow_dispatch` 手动触发或 `repository_dispatch` 外部按需触发（仍受 `concurrency: pages` 串行排队与 ≥32 秒客户端节流保护），不要擅自恢复 `*/15` 之类高频 cron；如果未来要做，应先在 `api_client.py` 的 t=6/t=21 签名缓存基础上评估额外请求预算并另行与 snooker.org 沟通。
- **为何用 reusable workflow 串联部署**：默认 `GITHUB_TOKEN` 产生的 push **不会**触发下游 `push` 工作流，所以 `refresh` 之后直接 `deploy: uses: ./.github/workflows/deploy.yml`，并把刚推送的 commit SHA 作为 `with.ref` 传给 `deploy.yml`（called workflow 默认 checkout 的是触发事件的旧 SHA，必须显式指定新提交，否则会部署旧数据）。`deploy.yml` 同时保留 `push`（前端/配置改动）与 `workflow_dispatch` 触发，三个入口共用 `concurrency: pages`。
- **触发边界**：`update-data.yml` **不监听 `push`**（不会被普通 push 触发数据抓取，便于人工验证时用 `workflow_dispatch` 手动触发一次刷新）；`deploy.yml` 监听 `push`（`src/**`、`public/**`、`data/**` 等路径，含本次迁移改动），因此向 `main` 推送代码/数据后只会自动运行 **Deploy frontend** 重建 Pages，不会重复跑数据抓取。
- **失败语义**：抓取失败、£0 对账异常、pytest 失败都会让 `refresh` job 标红；构建脚本的「暂存目录 → 校验通过才原子替换」保证 **`data/` 绝不被覆盖**，提交/部署步骤因 `success()` 条件不会执行，线上继续保留上一次成功快照；任何非 0 退出（抓取/解析/完整性/schema 校验 rc=2、对账差异 rc=3）都会写入 `tmp/failed-build/failure.json`（schema/对账失败另附暂存 JSON），由 `if: failure()` 的 `actions/upload-artifact@v4` 步骤作为 `failed-build` artifact 上传供排查（`if-no-files-found: warn`）。
- **通知**：`notify` job 在 `refresh` + `deploy` 之后运行（`if: always()`），仅在「有实质更新且已部署」或「刷新失败 / 部署失败」时发一条简短消息；无实质变化时保持静默。`NOTIFY_WEBHOOK_URL` 未配置时脚本直接静默退出；`notify=false` 时整个 job 跳过。

### 8.3 Secrets（零硬编码，均在 Settings → Secrets and variables → Actions）

| Secret | 是否必需 | 作用 |
| --- | --- | --- |
| `SNOOKER_ORG_X_REQUESTED_BY` | **刷新流水线必需** | 向 `webmaster@snooker.org` 申请的官方 API `X-Requested-By`（每位使用者 / fork 必须单独申请，严禁共用他人值；缺失时构建直接报错退出且不泄漏配置值） |
| `NOTIFY_WEBHOOK_URL` | 可选 | 刷新结果通知 / 失败告警的 webhook 地址。**不配置 = 静默跳过**；任何 token / URL 都只存在于 Secret，仓库内无硬编码 |
| `ODDSPAPI_API_KEY` | 可选 | 赛前参考赔率（OddsPapi）密钥；不配置则 `odds.json` 保持空文档 / 默认关闭 |

`scripts/ci/notify.py` 会按 webhook 域名自动选择载荷，以下服务填入 URL 即可（发送失败不影响刷新结果）：

| 服务 | `NOTIFY_WEBHOOK_URL` 形如 | 发送的 JSON |
| --- | --- | --- |
| **Bark**（iOS） | `https://api.day.app/<your-key>`（或 `https://api.day.app/<key>/...`） | `{"title": "...", "body": "...", "group": "snooker-tracker", "url": "<run url>"}` |
| **飞书 / Lark 自定义机器人** | `https://open.feishu.cn/open-apis/bot/v2/hook/<token>` | `{"msg_type": "text", "content": {"text": "标题\n正文"}}` |
| **Slack Incoming Webhook** | `https://hooks.slack.com/services/<T...>/<B...>/<token>` | `{"text": "*标题*\n正文"}` |
| 钉钉 / 企业微信机器人 | `https://oapi.dingtalk.com/robot/send?access_token=<token>` / `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=<key>` | `{"msgtype": "text", "text": {"content": "标题\n正文"}}` |
| **通用 webhook / 自建中转** | 任意 `https://...` | `{"source": "snooker-tracker", "event": "update\|failure", "title": "...", "text": "...", "url": "<run url>"}` |

通知文案示例：

- 有实质更新：`✅ 斯诺克数据已更新` + 快照时间 + `变更：排名 榜首 吴宜泽 £1,395,900（2 人变动，进行中 周跃龙 1-4 吴宜泽）` + 运行链接
- 失败：`❌ 斯诺克数据刷新失败` + 「已保留上一次成功快照（data/ 未覆盖、Pages 未部署）」+ 触发事件 + 运行链接
- 数据已提交但 Pages 部署失败：`⚠️ 斯诺克数据已更新，但 Pages 部署失败`

本地自测通知（不会真的发送）：

```bash
NOTIFY_WEBHOOK_URL=https://webhook.example.invalid/hook NOTIFY_STATUS=success NOTIFY_CHANGED=true \
NOTIFY_SUMMARY="排名 榜首 吴宜泽 £1,395,900（2 人变动）" NOTIFY_DRY_RUN=1 python scripts/ci/notify.py
```

### 8.4 手动 / 外部触发刷新

- **GitHub 页面**：Actions → **Refresh data & deploy** → Run workflow（可勾选 `force_deploy`、`notify`）。
- **本机脚本**（`scripts/launcher/trigger-refresh.ps1`，不含任何 token，依赖本机已 `gh auth login` 的 GitHub CLI）：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\trigger-refresh.ps1
  # 可选：-ForceDeploy  -NoNotify  -Repo owner/name  -Watch（等待结束）  -Console（控制台输出，不弹窗）
  ```

- **`repository_dispatch`（curl / 任意 webhook）**：需要一个仅含 `Contents: Read and write` 权限的 fine-grained PAT（放在你自己的环境变量里，**不要写进仓库**）：

  ```bash
  curl -X POST "https://api.github.com/repos/<owner>/<repo>/dispatches" \
    -H "Accept: application/vnd.github+json" \
    -H "Authorization: Bearer $GH_DISPATCH_TOKEN" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    -d '{"event_type":"refresh-rankings"}'
  ```

  成功返回 `204 No Content`；随后 Actions 里的 `Refresh data & deploy` 会以 `repository_dispatch` 事件运行（等同定时任务，`force_deploy=false`、`notify=true`）。

### 8.5 部署到线上后的桌面入口

- 把桌面快捷方式切到线上独立窗口（不需要本地 `serve.py` / `start.ps1`）：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\install-shortcut.ps1 -OnlineUrl https://<owner>.github.io/<repo>/
  ```

  该命令会把 `斯诺克实时排名.lnk` 改为 `chrome.exe --app=https://<owner>.github.io/<repo>/ --user-data-dir="%LOCALAPPDATA%\SnookerTracker\chrome-app-profile"`（Edge 自动回退）。也可以直接在 Chrome / Edge 打开线上地址后，用地址栏「将此站点安装为应用」——两者都是无地址栏独立窗口（PWA）。

---

## 9. 换季与日常维护

- **新赛季自动适配**：赛季代码来自官方 API `?t=20`（`CurrentSeason`）；`prev2 = season−2`、`prev1 = season−1`、`next = season+1` 自动计算；**活跃列动态识别**：取当前/下一站尚未结束的排名赛（由 `?t=5` 赛事列表 + 日期推导），已结算（扣两年前同站 + 计入本站所得/保底），严格晚于它的排名赛才进入待扣/锁定；待扣映射按**赛事名称**匹配两年前赛季末列，因此跨赛季、跨站滚切（SO→GM→WO→WGP→PC→WO→TC→WC）均无需改代码。
- **站间滚切回归**：`pipeline/tests/test_rollover.py` + `fixture_factory.write_rollover_fixture_set()` 构造「苏格兰公开赛完赛 → T35 活跃列滚切到德国大师赛」的合成夹具（GM27 资格赛保底已并入实时分、下一站威尔士公开赛在 T42 有 locked 保底、含积分重置球员、`0*` 与遗留特例、两年前历史列中停办的高奖金沙特大师赛、下一赛季历史列中：沙特停办 / 西安更名续办（深圳公开赛，含 2027/28 未公布与已公布两种分支）/ 未登记的 Malta Open 仅作待确认 / 未公布的德国与世锦赛），覆盖：活跃列识别、£0 对账、重置识别、`baseTotal ≥ 0`、**停办列进入剩余矩阵并参与扣分/节点滑块**、下赛季 `停办 · 纯扣无补` / `更名续办（深圳公开赛）` / `待确认到期` / 已公布匹配、**下季公布继任赛事后把更名列并入继任列**、`template=42&season=S−1` 缺失时降级不阻断、Fetcher 缓存回退、What-If 忽略停办/未匹配站、覆盖率告警写 `meta.json`、构建产物（`currentEvent.inProgress=false`、`events` 含停办列、赛程 `isNext`/`finished`）。今后任何站滚切/更名/停办若出问题，先跑 `uv run pytest tests/test_rollover.py`。
- **停办 / 更名 / 新增赛事**：`catalog.py` 里维护两张显式表——`EVENT_RENAMED`（历史 slug → 继任 slug，如 `xian-grand-prix → shenzhen-open`）与 `EVENT_DISCONTINUED`（slug → 替代说明，如 `saudi-arabia-masters`）。未匹配历史列**不会**仅因不在当前赛历就被判停办：更名走续办逻辑（并在下季赛历公布后继任后自动并入），登记停办才显示 `停办 · 纯扣无补`，其余一律 `待确认到期`。新增赛事名请在 `EVENT_CATALOG` 补中文名（未收录时列键退化为 `col-<code>`，覆盖率检查/待确认文案会提示，不会被静默丢弃）。
- **`pipeline/overrides.json`**：对账出现无法自动闭合的**遗留特例**（如业余身份夺冠的跨年积分）时，在 `carryoverDeductions.<playerId>.<event-slug>` 添加 `{"season": <赛季代码>, "points": <正整数>, "note": "..."}`。**`season` 是强制字段**：构建加载时会校验，缺失或非正整数直接报错退出（rc=2，不写 data/）；对账时只在声明赛季生效（换季后旧条目自动失效，不会误扣）。**失败留证**：任何非 0 退出（rc=2 抓取/解析/完整性/校验失败或 rc=3 对账差异）都会写入 `tmp/failed-build/failure.json`（schema/对账失败时连同暂存的 `meta.json` 等 6 份 JSON），CI 的 `failed-build` artifact 会上传该目录；对账失败先看 `tmp/failed-build/meta.json` 的 `mismatches`（选手/站点/金额），再对照 `failure.json.reason` 判断原因。
- **`pipeline/players_zh.json`**：新球员未收录会自动回退显示英文名（不影响构建），在 `players` 下补一条 `"<PlayerID>": {"zh": "...", "en": "<与 snooker.org 一致的英文名>"}` 即可；`en` 不一致会被安全忽略。拼音/首字母由 `pypinyin` 自动生成。
- **`pipeline/event_prizes.json`**：手动情景模拟的「预计成绩」选项。若官方调整某站奖金结构，或新增了没有历史奖金表的赛事，请同步更新；赛事页开赛前无签表时按上届口径整理。
- **`pipeline/triple_crown.json`**：三大赛静态荣誉配置（英锦/大师/世锦历届冠军年表、2027 大师赛奖金与赛制、跨时代说明）。每届赛事结束后由 `invitationals.py` 动态解析的冠军会自动追加亮灯；若需修订历史（如别名归一），核对来源后修改该文件并运行 `uv run pytest tests/test_invitationals.py tests/test_outputs.py`。大师赛签表、邀请赛荣誉、冠军联赛进度全部来自 snooker.org 赛事页，无需手填。
- **`pipeline/snooker_tracker/catalog.py`**：新赛事的中文名（`EVENT_CATALOG`）与举办国/国旗映射（`COUNTRIES`）。
- **下一赛季初矩阵**依赖上一赛季单赛季榜中已存在的同站列；若新赛事没有历史列，矩阵会显示为空（参考值），不影响对账。
- 换季后首次快照自动成为新 `history.json` 的起点；`history.json` 最多保留 60 期。

---

## 10. 测试与验收

- **pytest（101 项）**：`pipeline/tests/`
  - `test_parsers`：`0*` / `0` / 空白 / 冠军 / unfinished / 折叠列解析；T35、T42、T43、T31、日历、赛事页；**进行中比赛（`<tr class="…unfinished…">` + 部分比分）识别为 `live` 并保留在待赛/情景模拟中**；UTF-8 容错解码。
  - `test_reconcile`：£0 恒等式；两年前待扣映射；积分重置识别；特例覆盖；`0*` 不扣分；£1 偏差也报警；差异选手/站点/金额；集合不一致；`official_window_identity`。
  - `test_rollover`：**SO → GM 滚切 + 停办 / 更名列回归 + 双口径**（动态识别 T35 活跃列；活跃站保底已并入实时分；两年前历史列驱动：停办的高奖金沙特大师赛保留在剩余矩阵并参与 £0 对账与节点扣分；下赛季历史列左连接：`停办 · 纯扣无补`（SAM）/ `更名续办（深圳公开赛）`（XGP，含 `successor` 与更名后档期）/ `待确认到期`（含未登记的 Malta Open 绝不自动判停办）/ 已公布匹配；**2027/28 公布深圳公开赛时 XGP 历史分自动并入继任列**；`t42_s2025` 缺失时优雅降级不阻断；Fetcher 缓存回退；重置 + `0*` + 遗留特例；What-If 忽略停办站；覆盖率告警写 `meta.json` 并阻断；对账失败留证；catalog 更名/停办登记表；**official 模式活跃站假设/官方基线/停办忽略**）。
  - `test_simulate`：无假设时精确复现排名；进行中决赛只加 £55,000 差额；锁定保底不重复累加；剩余赛事实时/底盘公式；同球员同站后一条覆盖前一条；**official 模式：基线 `officialTotal / officialRank`，活跃站按 `activeDefending / activeLocked` 假设，最终总分与临时一致**。
  - `test_build`：离线合成夹具端到端（6 人、脱敏命名）；产物符合 Schema；对账失败返回 3 且不覆盖旧快照、暂存 `meta.json`/`failure.json` 含差异；`--allow-mismatch` 带告警发布；坏抓取/非法 overrides 不覆盖数据并写 `failure.json`；历史快照去重；官方字段（`officialUpdatedAt / officialNote / officialTotal / officialChange / activeDefending / activeLocked`）。
  - `test_invitationals`：`triple_crown.json` 静态配置核对（UK 1977–2026、Masters/World 1975–2026 决赛记录、别名归一）；合成夹具构建（无邀请赛页优雅降级、合成赛事页解析与球员中文名补全）；**`test_masters_unstarted_placeholders_never_advance_seeds`**（首轮全未开赛 + HTML 1/4 决赛含 `A / B` 种子占位名 + SF/Final `To be decided` → QF 全部 `tbd: true`、`player1/player2=null`、待定标签「… 胜者」、无提前晋级，SF 2 张 / Final 1 张结构化卡片与时间绑定）；**`test_masters_bracket_propagates_only_finished_feeders`**（只有完赛前置场的胜者才晋级：前两场 R1 完赛后仅 QF1 落位真实胜者，其余 QF/SF/Final 仍为待定）；**`build_invitationals` 抛异常时构建 rc=0、`errorZh` 写入降级文档、排名产物原样且 schema 校验通过（解析失败不阻断排名刷新/部署）**。
  - `test_api_adapter`：未配置 / 401 / 403 / 可达但映射待验证 / 端点头与回退 HTML。
  - `test_outputs`：仓库 `data/*.json` 对 5 个 Schema 校验 + **快照无关的结构/不变量复核**（逐人恒等式、`currentEvent.inProgress`、`historicalCoverage`、事件/下一赛季 `status/discontinued/renamed/estimated/cutoffDate` 不变量、单赛季边缘差额、赛程隔离与 `isNext`/`finished`、meta 一致性）；**`test_official_window_identity_and_dual_mode_values`** 复核真实快照：128/128 恒等、凯伦·威尔逊 846,350/746,350/activeDefending 100,000、丁俊晖 321,600/327,000/activeLocked 5,400、吴宜泽 1,395,900/1,382,700/13,200、重置球员 activeDefending=0、official 模式 What-If 与临时最终总分一致；**`test_next_season_discontinued_and_renamed_columns`** 复核真实快照（2025 沙特大师赛停办、2025 西安大奖赛更名续办、其余待确认、已公布 3 站正常匹配）；**`test_invitationals_snapshot`** 复核真实 `invitationals.json`（disclaimer、英锦赛 特鲁姆普 10–6 吴宜泽、大师赛奖金/赛制、首轮 8 场真实签位，**未开赛 QF 4 场全部 `tbd: true` 且标签为「威尔逊 / 奥沙利文 胜者」等、SF 2 张（QF1 胜者 / QF2 胜者）与 Final 1 张（SF1 胜者 / SF2 胜者）结构化待定卡片**，QF/SF/Final 槽位 feeds 与北京时间逐一绑定，世锦赛 2027 日期与卫冕冠军、亮灯表 16 人含奥沙利文 23、凯伦缺英锦/赵心童缺大师/艾伦缺世锦、历史大满贯榜、上海/冠中冠荣誉、冠军联赛 8 阶段）。
  - `test_ci_scripts`：`diff_data.py`（含 `invitationals.json` 时间戳忽略与业务变更摘要）、`notify.py` 与两个 workflow 的 YAML 结构断言（cron、布尔入参、`repository_dispatch`、最小权限、并发分组、ref 回退、`actions/cache` 缓存步骤、失败留证上传步骤、链式部署、无硬编码密钥/本机路径）。
  - `test_names`：拼音/首字母、英文回退与防错位、映射表格式。
- **浏览器冒烟（97 项，数据驱动）**：`npm run smoke`（对 `preview` 或启动器服务的 `dist/` 均可）：
  - 桌面（1440×900）：默认自动口径（当前正式）与 `?` 提示；当前正式主表（吴宜泽 £1,395,900、凯伦 £846,350 未扣 £100,000、丁俊晖 £321,600 未加 £5,400）；手动切 `下站临时` 数值刷新、`localStorage` 跨刷新持久化、`跟随当前窗口` 恢复自动；当前正式矩阵首列=德国大师赛 `下一待扣`（7 站、`已含 N`、节点「德国后」汇合临时总分）、节点赛季末 £0、下一赛季 停办/更名角标；What-If 官方基准横幅 + `下一待扣 · 正式口径未结算` + 丁俊晖官方口径夺冠 £421,600/£312,600，切回临时后既有 £94,600 / locked / 默认手动模拟断言；单赛季三条线；赛程邀请赛打标/下一站/已完赛 + 分段控件进入 `#invitational`；邀请赛专区 disclaimer、三大赛卡、**大师赛淘汰树（8 R1 + 4 QF + 2 SF + 1 Final 卡片、7 条连线、上半区/下半区标签；未开赛 QF 卡片 `tbd=true` 且无国旗/无晋级胜者图标/无已确认选手，仅显示「威尔逊 / 奥沙利文 胜者」等待定标签；SF/Final 为带北京时间与 11/19 局赛制的结构化待定卡片）**、无页面溢出、大满贯 16 人亮灯（奥沙利文 满贯 23、凯伦/赵心童/艾伦 差 1 冠听牌）、历史榜、冠军联赛 8 阶段、上海/冠中冠荣誉；对账弹窗、PWA manifest、iOS metas 与 `.safe-top` 双主题 `#d30038`、页脚、无横向溢出。
  - 手机（390×844，iPhone 视口）：卡片默认当前正式 vs 切临时/跟随自动；紧凑顶栏 + 固定底部 5 Tab（≥44px、safe-area、主内容留白）；刷新 `?t=` + toast；5 个底栏视图可达；通过「赛程」分段进入「三大赛 / 邀请赛」（底栏仍 5 键且赛程高亮、标题更新、大师赛签表卡内横滑且页面无溢出、QF 4 张全部为无国旗的待定卡、2 SF + 1 Final、亮灯 16 人）；输入框 16px；抽屉；矩阵冻结列（36+104px）与偏移/层级/不裁切/首屏 ≥2 列/`下一待扣`/当前正式首列德国赛 + 7 列/`已含`；`0 / — / 0*` 对比度；折叠说明；精简节点胶囊（8 枚含德国后）；下赛季停办/更名；What-If 基准标签与停办排除；无控制台报错。
- **Schema**：`schemas/rankings.schema.json`、`one_year.schema.json`、`schedule.schema.json`、`meta.schema.json`、`invitationals.schema.json`（Draft 2020-12）。

---

## 11. 已知边界与说明

- **数据时间性**：所有页面反映 snooker.org 的快照（快照生成时间与本次构建时间都显示在状态栏）。斯诺克赛事进行中（尤其决赛日）数值会随比赛进程变化，等下一轮定时刷新即可。
- **单赛季榜的球员锦标赛（前 16）/ 巡回锦标赛（前 12）线**：官方资格线以各自赛前截止时的单赛季榜为准，这里按当前榜位次给出参考线与边缘差额（世界大奖赛前 32 是官方资格线）。
- **「下一赛季初」矩阵**：待扣分按 2025/26 同站积分估算，未考虑届时职业资格变动（如升降级、重置），仅供参考；界面有明显标注。
- **手动模拟的奖金表**：2027 年新版赛事页在开赛前没有签表/奖金信息，故按 2025/26 同站各轮整理（`event_prizes.json`）；`0*` 选项对应赛事页写作 `£X / £0` 的轮次。
- **并列名次**：snooker.org 对同分球员按页面顺序顺延编号；模拟排名采用同一规则（按基线名次打破并列），因此不含假设时模拟结果与官方快照逐人一致。
- **姓名**：`Liu Yang`（pid 4199）尚未确认中文写法，暂时回退显示英文名；其余 127 名主巡回赛球员均有中文名与拼音。
- **官方 API**：当前仅预留可插拔适配器，未用于生产数据（见 §6）。
- **双口径与 `officialUpdatedAt`**：`当前正式` 数据以 snooker.org `template=31` 为准；官方榜只在每站排名赛结束后更新（比 T35 临时榜滞后一站），因此站间休赛期 `当前正式` 与 `下站临时` 会相差「下一站两年前同站待扣」与「本站资格赛保底/已得」，差额逐人由 `official_window_identity` 校验 £0；这是口径差异而非数据错误。
- **三大赛 / 邀请赛**：仅作荣誉与赛程展示，不计入排名积分与扣分。历史冠军年表静态存于 `pipeline/triple_crown.json`（1977 年前世锦赛与 1975 年前大师赛不在现代克鲁斯堡/大师赛统计口径；英锦赛 1977–2003 来自 Wikipedia 并核对）；2027 大师赛奖金/赛制来自 WST 公开信息（snooker.org 赛事页不列大师赛奖金），签表与比分实时解析自 snooker.org 赛事页；冠军联赛小组页开赛前为空时显示赛程 + 外链；任何邀请赛页面解析失败只会让专区降级显示，不影响排名刷新与部署。
- **PWA**：`manifest.webmanifest` + 192/512/maskable 图标，`display: standalone`，可安装为独立窗口应用；**不包含 Service Worker / 离线缓存**——数据必须实时，离线旧数据会误导排名判断。
- **非官方项目**：源码 MIT（`LICENSE`，仅覆盖仓库源码）；`data/*.json` 排名数据版权归 snooker.org，仅供个人学习与信息整理，非商业使用；与 snooker.org、WST 均无关联或授权关系，视觉风格仅为致敬。

---

## 12. 视觉改版：WST 官网风格（致敬，非官方）

> 先对 wst.tv 做了 **1 次低频采样**（`https://www.wst.tv/` 与 `https://www.wst.tv/rankings` 各一次，原始 HTML 与渲染后的计算样式保存在 `tmp/wst/`，不提交），按实测结果重做视觉；未改动任何数据口径、对账、模拟计算与视图功能。

**实测提取的设计参数（wst.tv, 2026-12-20）**

| 项 | 实测值 | 本站落点 |
| --- | --- | --- |
| 主品牌绯红 | `#D30038`（页面出现 71 次）、高亮红 `#F1002A` | `--c-brand` / `--c-brand-hot`：顶栏渐变条、激活导航、主按钮、热力最高档 |
| 官方榜单底色 | 米白 `#FBFAEE`、白卡片 `#FFFFFF`、墨黑文字 `#141413` | 浅色主题（可选，`data-theme="light"`）完全照此还原 |
| 官方排名徽章 | 第 1 名深墨底白字；第 2 名起为粉色 `#FF6BCE` 底深字；行高 56px、圆角 8px | `.rank-badge`（浅色主题：第 1 名 `#141413`，其余 `#FF6BCE`；深色主题：第 1 名绯红，其余深灰块） |
| 字体 | 标题 Pockets（压缩运动无衬线大写）、正文 NB International | 开源替代并本地打包：**Barlow Condensed**（标题/徽章/标签/状态栏数字）+ **Inter**（正文与所有金额，`tabular-nums`），不请求任何外部字体 |
| 辅助色 | 金 `#D3AF37`、黄 `#FFD237`、琥珀 `#FFB33A`、亮红 `#F1002A` | 金色：锁定保底/边缘差额/结转特例；热力矩阵沿用绿→黄绿→金黄→琥珀→绯红→绯红×金渐变 |
| 几何母题 | 球架圆角三角 + 三颗球（官方 World Rankings / One Year List 徽标） | 原创绘制：`BrandMark` 头部标识、`TrianglePattern` 顶栏/进行中横幅/页脚装饰、`RackBullet` 列表符号；**所有图形均为原创，未使用任何官方商标文件** |

**主题**

- **默认主主题（深色 "Broadcast"）**：`#0d0d0c` 赛事转播级深底 + `#FBFAEE` 米白正文 + `#D30038` 绯红品牌色 + 金/粉/绿克制点缀；语义上把「品牌绯红」与「涨跌/成功绿（`--c-accent`，如 ▲ 上升、✓ 对账通过、线内）」彻底分开，避免红绿混淆。
- **浅色主题（"Cream"）**：点右上角主题按钮切换，还原 wst.tv 官方榜单观感（米白底、白卡片、墨黑 1 号徽章、粉色 2+ 徽章、绯红激活标签）。
- **排版与榜单利落感**：导航标签为绯红实心块（对应官方 "Official / Live" 红色分段按钮）；桌面端排名表/矩阵启用 **Sticky 表头**（在卡片内滚动，左侧「排名 + 选手」继续冻结），行高与留白更舒展；矩阵范围切换改为 WST 式分段控件；所有金额保持 `tabular-nums` 与 `£1,340,900` 千分位格式。
- **期间运行状态**：进行中赛事的比赛行（`<tr class="…unfinished…">` 带部分比分）现在识别为 **live**，顶部横幅显示「决赛 · 进行中 · 周跃龙 1 : 4 吴宜泽」与下一阶段时间；情景模拟仍可提前切换两种夺冠结局（只加 +£55,000 差额）。
- **页脚**：保留 `Data source: snooker.org`，并注明「视觉语言致敬 World Snooker Tour（wst.tv）……并非 WST 官方网站，与 WST、snooker.org 均无关联或授权关系；图标为原创绘制」。

**图标资产（原创）**

- 设计：绯红渐变圆角方底 + 白色圆角三角球架 + 白（母球/顶球）/ 金 `#FFD237` / 粉 `#FF8FDC` 三颗球。
- `public/favicon.svg`、`public/favicon-16.png`、`public/favicon-32.png`、`public/apple-touch-icon.png`（180）；`public/pwa-192.png`、`public/pwa-512.png`、`public/pwa-maskable-512.png`（PWA manifest）；`assets/snooker-tracker.ico`（16/32/48/64/128/256 六种尺寸，供 Windows 快捷方式与任务栏使用）。
- 重新生成：`uv run --project pipeline python scripts/generate_icons.py`（Pillow 以 1024px 超采样绘制后缩放，几何与 SVG 一致）；预览图输出到 `tmp/shots/icon-preview.png`。

### 12.1 移动端与 iOS 主屏幕 PWA（`< md` / 390×844）

- **顶栏与底部 Tab Bar**：`< md` 下顶栏只保留 `品牌图标 + 当前视图标题 + 搜索 + 手动刷新 + 主题切换`（带 `env(safe-area-inset-top)`，不再把 5 个文字标签塞进一行）；`排名 / 矩阵 / 模拟 / 单赛季 / 赛程` 改为固定底部 Tab Bar（`env(safe-area-inset-bottom)`、触控高度 ≥ 44px、主内容与页脚底部留白避免遮挡）。**底部仍严格 5 个按钮**：「三大赛 / 邀请赛」通过「赛程」页顶部的「赛程日历｜三大赛 / 邀请赛」分段控件进入（底栏「赛程」保持高亮，标题切换为「三大赛 / 邀请赛」）；口径切换胶囊在手机上自动换行并保持 40px 触控高度。
- **首屏瘦身**：手机端状态区折叠为一行摘要（赛季 · 快照北京时间 · ✓ £0 对账 n/n · 详情，可展开 4 张完整状态卡）；当前活跃站横幅精简为一行标题 + 日期 + 小按钮，长口径说明折叠进 `? 口径说明`（`<details>`）；矩阵的长说明与节点说明同样默认折叠。
- **待扣矩阵修复**：冻结列宽度由 CSS 变量统一驱动（桌面 62+168px，手机 **36+104px**，合计 140px，落在 132–152px 目标区间），表头与表体的冻结格共用同一 `left` 偏移；`border-collapse: separate` 避免 iOS Safari sticky 边框/裁切异常；表头冻结层 `z-index`（45 > 35 > 20）且背景不透明；事件表头文字允许换行、`overflow: hidden` 修复 `扣 2025 威尔士赛` 被硬截成 `士赛 / 025 威尔士赛` 的问题；手机端隐藏「节点总分 / 较实时 / 剩余待扣（及下赛季合计）」列并把总分并入冻结选手格，**390px 首屏完整显示 ≥2 站待扣列**；右缘渐隐阴影提示可横滑；首列角标改为 **`下一待扣`**（不再与横幅「下一站：德国大师赛」冲突）。
- **单元格语义与对比度**：`0`（参赛 0 分，浅色底纹 + `font-weight:700`）、`—`（未参赛 / 无积分，细体弱化）、`0*`（种子首轮出局只拿奖金不计分，琥珀虚线）、`–`（积分重置）清晰区分；已结算列淡出。**三大赛 / 邀请赛专区**：大师赛签表在卡片内 `overflow-x-auto` 横向滑动（列宽固定 206–216px，页面不溢出）；亮灯表手机单列、桌面 2–3 列自适应。
- **节点滑块**：胶囊精简为 `当前 / 德国后 / 威尔士后 / … / 赛季末`（停办列为 `沙特赛到期`），`scroll-snap-type: x proximity` + 右缘渐隐；`当前正式` 比 `下站临时` 多一个「德国后」节点（= 临时口径），共 8 枚。
- **iOS PWA 细节**：`index.html` 增加 `format-detection: telephone=no`、`apple-mobile-web-app-capable=yes`、`apple-mobile-web-app-title=斯诺克排名`、`apple-mobile-web-app-status-bar-style=black-translucent`（配合 `viewport-fit=cover`）；**安全区底色**：顶栏最上方新增 `.safe-top`（高 `env(safe-area-inset-top)`，固定品牌深红 `#d30038`），深色与浅色（Cream）主题下白色状态栏图标都保持足够对比度，不会出现浅色顶栏 + 白色状态栏文字看不清；`< md` 下所有 `input / select / textarea` 字号强制 ≥ 16px 防止聚焦缩放；按钮/链接/`summary` 统一 `touch-action: manipulation`；顶栏新增**手动刷新按钮**（请求 `data/*.json?t=<ts>` 绕过缓存，toast 显示快照北京时间与对账状态）。

---

## 13. Windows 桌面快捷方式（独立 App 窗口）

生产构建 `dist/` 已配套一套静默启动器（全部在 `scripts/launcher/`，不污染桌面、不设开机自启、不改动其他项目）：

| 文件 | 作用 |
| --- | --- |
| `start.vbs` | 双击入口：以隐藏窗口方式调用 `start.ps1`（**不弹黑框**；桌面快捷方式指向 `wscript.exe "…\start.vbs"`） |
| `start.ps1` | ① 探测 `127.0.0.1:4173` 是否已监听（已监听则直接复用，重复双击不会起第二份服务）；② 若缺 `dist/index.html` 先静默执行一次 `npm run build`；③ 用隐藏窗口启动 `serve.py` 托管 `dist/`；④ 等端口就绪后，用 **Chrome/Edge 的 `--app=http://127.0.0.1:4173/` 独立应用窗口** 打开（专用 profile `%LOCALAPPDATA%\SnookerTracker\chrome-app-profile`，与主浏览器会话隔离、每次都是干净页面；两者都没有时回退默认浏览器）。支持 `-NoBrowser`、`-Port` 参数 |
| `serve.py` | 仅监听 `127.0.0.1` 的轻量静态服务（stdlib `http.server`）：显式 MIME（`.json`→`application/json`、`.js`→`text/javascript`、`.svg`→`image/svg+xml`、woff2 等）、`Cache-Control: no-cache`、关闭请求日志避免管道阻塞、写入 `tmp/launcher/server.pid` |
| `stop.ps1` | 只结束「PID 文件记录 + 命令行核验为本次项目 `serve.py`」的进程（`taskkill /T`），找不到时按 `serve.py` + 本项目路径 + 端口兜底匹配；**不会误杀其他 Python 进程** |
| `refresh.ps1` / `refresh.vbs` | 刷新数据：`pipeline/` 下 `uv run python -m snooker_tracker.build`（在线抓取 → £0 对账 → 校验通过才替换 `data/`）→ `npm run build` 同步进 `dist/`；弹窗显示成败（成功后按 F5 刷新应用窗口即可）；失败时保留上一次成功快照。日志 `tmp/launcher/refresh.log` |
| `trigger-refresh.ps1` | 一键触发**线上**刷新：调用本机已登录的 `gh workflow run update-data.yml`（脚本不含任何 token；`-ForceDeploy` / `-NoNotify` / `-Repo owner/name` / `-Watch` 可选；未安装 gh 或未登录时给出中文指引），方便赛后立刻刷新线上站点 |
| `install-shortcut.ps1` | 通过 `[Environment]::GetFolderPath('Desktop')` 动态取真实桌面路径，创建 `斯诺克实时排名.lnk`：目标 `C:\Windows\System32\wscript.exe`，参数 `"…\scripts\launcher\start.vbs"`，工作目录 = 项目根目录，图标 = `assets\snooker-tracker.ico`。`-WithRefresh` 可额外创建 `刷新斯诺克数据.lnk`；**`-OnlineUrl https://<owner>.github.io/<repo>/` 直接创建线上 `--app=<Pages URL>` 快捷方式**（不再需要本地静态服务） |

**已在本机创建**：桌面 `斯诺克实时排名.lnk`（目标 `wscript.exe` → `start.vbs`，图标 `assets/snooker-tracker.ico,0`，工作目录 = 项目根目录）。

使用：

- 双击桌面 **「斯诺克实时排名」** → 后台起服务 → 弹出无地址栏的独立应用窗口（标题栏/任务栏显示原创图标），首次约 2–4 秒。
- 再次双击只会复用同一服务并打开/聚焦应用窗口；关闭窗口不会停服务（下次秒开），需要彻底停止时运行：

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\stop.ps1
  ```

- 刷新数据：在项目根目录执行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\refresh.ps1`（或 `wscript scripts\launcher\refresh.vbs` 静默运行并弹结果框），完成后在应用窗口按 F5 即可；也可以创建 `刷新斯诺克数据.lnk`：`run install-shortcut.ps1 -WithRefresh`。
- 重新创建/移动项目后修复快捷方式：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\install-shortcut.ps1`（会自动用当前项目路径重写 `.lnk`）。
- 手动前台启动（调试）：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\start.ps1` 或加 `-NoBrowser` 只起服务。
- 进程与日志：`tmp/launcher/server.pid`、`server.out.log`、`server.err.log`、`refresh.log`（均在已忽略的 `tmp/` 下）；应用窗口的专用浏览器 profile 位于 `%LOCALAPPDATA%\SnookerTracker\`（删除该目录即可重置窗口尺寸等）。
- **线上 URL 切换（`--app=<Pages URL>`）**：项目部署到 GitHub Pages 后（§8），运行 `install-shortcut.ps1 -OnlineUrl https://<owner>.github.io/<repo>/` 即可把桌面快捷方式改为 `chrome.exe --app=<Pages URL>`（专用 profile，与本地模式同一图标），或在 Chrome/Edge 中把线上站点「安装为应用」——之后不需要本地 `serve.py` 与 `start.ps1`。
- **触发线上刷新**：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launcher\trigger-refresh.ps1`（可选 `-ForceDeploy`、`-NoNotify`、`-Watch`）。

---

## 14. Attribution

Data source: [snooker.org](https://www.snooker.org/) · 非商业个人项目 · 通过官方 JSON API `api.snooker.org` 低频串行抓取（任意两次真实请求间隔 ≥ 32 秒、定时每 6 小时一次，自定义 User-Agent，本地/CI 中间缓存；前端每个页面与子视图均显示 `Data source: snooker.org` 链接署名）

源码采用 [MIT License](LICENSE)（仅覆盖仓库源码；`data/*.json` 聚合加工数据版权归 snooker.org，且本项目重新分发仅限于页面展示所需的聚合结果，不提供原始 API 数据或公共 API；与 WST、snooker.org 均无关联或授权关系）。
