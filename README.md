# 羊毛情报局

一个追踪免费福利的情报站：AI 会员免费领取、API / Token 免费额度、免费服务器与云电脑、域名 / 托管、正版软件授权、平台会员、免费游戏、隐藏优惠 / 兑换码、游戏前瞻兑换码。点一次「立即搜一轮」，它会中英日三语扫公开渠道（X、小红书、Reddit、GitHub、LINUX DO、V2EX 和各产品官方页），把仍然有效、个人可以合规领取的福利提取成卡片，并尽量核实到产品自己的官方领取入口。

![羊毛情报局页面预览](screenshot.png)

> 本仓库不含任何真实 API key、账号或个人数据。数据库是空的，搜索服务商的 key 由你自己在页面里填，只保存在你自己部署的服务端数据库中，不写进代码。

## 一键部署

如果你也想拥有一个属于自己的情报局，把下面这段话发给你正在使用的 AI 助手（比如 Muse），它会帮你部署：

```text
请帮我部署「羊毛情报局」（Freebie Intelligence），一个每天自动搜索免费福利的开源情报站。

仓库地址：https://github.com/c34527217-ai/Freebie-Intelligence-

部署方式（Muse Space，推荐）：
1. 把仓库全部文件放到 Muse 工作区的 Space 目录，例如 ~/workspace/ts-spaces/yang-mao-qing-bao-ju/（目录名和 space.json 里的 slug 保持一致）。
2. 在 Muse 中构建这个 Space，运行时会自动安装依赖、按 drizzle/ 里的迁移文件创建空数据库，并托管页面和接口。
3. 部署好后告诉我打开页面，在「搜索服务」里选 Keenable 或 Exa，填我自己的 key（没有 key 也可以先用内置搜索）。
4. 再帮我加两个每天的定时任务：早上 08:00 跑 refreshDeals 搜一轮，08:15 跑 resolveOfficialLinks 核实官方入口。

注意：
- 不要把任何真实 API key 写进代码或提交到 Git，key 只在页面设置里填。
- 部署完成后把访问链接发我，并简单说一下怎么用。
```

详细部署说明见 [DEPLOYMENT.md](./DEPLOYMENT.md)。

一段话版本（直接复制发给你的 AI 助手也行）：

```text
请帮我部署「羊毛情报局」（Freebie Intelligence），仓库地址是 https://github.com/c34527217-ai/Freebie-Intelligence-：把仓库全部文件放到 Muse 工作区的 Space 目录（例如 ~/workspace/ts-spaces/yang-mao-qing-bao-ju/，目录名和 space.json 里的 slug 保持一致），在 Muse 中构建这个 Space，运行时会自动安装依赖、按 drizzle/ 里的迁移文件创建空数据库并托管页面和接口，部署好后告诉我打开页面，在「搜索服务」里选 Keenable 或 Exa 并填我自己的 key（没有 key 先用内置搜索），再加两个每天的定时任务（早上 08:00 跑 refreshDeals 搜一轮，08:15 跑 resolveOfficialLinks 核实官方入口），注意不要把任何真实 API key 写进代码或提交到 Git，部署完成后把访问链接发我并简单说一下怎么用。
```

### 部署到其他 agent（非 Muse）

如果你用的不是 Muse，把下面这段话发给你的 AI 助手，它会直接部署这个仓库的代码（按 DEPLOYMENT.md 的自托管适配清单把依赖 Muse 运行时的部分换成它自己的实现）：

```text
请帮我一键部署「羊毛情报局」（Freebie Intelligence），仓库地址是 https://github.com/c34527217-ai/Freebie-Intelligence-：直接部署这个仓库的代码，不要重新做一个，仓库是按 Muse Space 运行时写的、不能直接跑在你这里，按仓库里 DEPLOYMENT.md 的自托管适配清单把依赖 Muse 运行时的部分换成你自己的实现（数据库用 SQLite/Drizzle、搜索用 Keenable/Exa 或你的内置搜索、提取用你支持结构化输出的模型接口、登录鉴权用你自己的、前端构建后托管为静态资源、后端 actions 做成 POST 接口），部署好后告诉我打开页面，在「搜索服务」里选 Keenable 或 Exa 并填我自己的 key（没有 key 先用内置搜索），再加两个每天的定时任务（早上 08:00 跑 refreshDeals 搜一轮，08:15 跑 resolveOfficialLinks 核实官方入口），注意不要把任何真实 API key 写进代码或提交到 Git，部署完成后把访问链接发我并简单说一下怎么用。
```

## 功能

- **7 个专区**：今日新增、重磅福利、即将过期、永久免费、已领取、我的收藏、已归档，悬浮毛玻璃栏吸顶切换。
- **9 类 + 等级筛选**：AI 会员、API / Token、服务器 / 云电脑、域名 / 托管、正版授权、平台会员、免费游戏、隐藏优惠 / 兑换码、前瞻兑换码；等级 S / A / B / C。
- **S/A/B/C 分级**：S = 高价值会员、永久授权、大额算力、免费服务器；A = 高价值限免、付费软件、长期免费资源、游戏前瞻兑换码；B = 普通会员试用、小额积分、游戏礼包；C = 价值较低或门槛较高。
- **前瞻兑换码检索**：单独盯原神、星穹铁道、绝区零、鸣潮、崩坏3 的版本前瞻直播兑换码，中英日三语查询（含米游社与各游戏官方公告页）。抓到的码归独立类别「前瞻兑换码」、定 A 级，卡片逐字写明每个兑换码与奖励、兑换方式和准确截止时间；没写出具体码的结果不收、过期的不收并自动归档，米游社 / HoYoLAB 帖子只算线索、官方兑换页才作领取入口。前瞻码通常只有约 24 小时有效期，点该类别按截止最近排最前。
- **中英双语界面**：顶部语言按钮一键切换中文 / English，选择记在浏览器本地；默认中文，浏览器语言是英文时默认英文。只切界面文字，福利卡片标题和描述保持原文；倒计时和日期跟随语言。
- **搜索进度条 + 本轮总结**：点「立即搜一轮」后按真实完成度显示进度（正在搜索第 X / 38 条查询 → 正在提取福利 → 正在写入列表 → 正在核实官方入口，带百分比），按钮禁用显示「搜索中…」；跑完显示本轮总结（完成时间、本轮新增 / 内容更新 / 过期归档条数、最多 5 条新增福利标题，点标题跳到对应卡片并高亮）。每轮结果存服务端，刷新页面还在，直到下一轮覆盖；只有真正失败才显示失败提示。
- **小块并行提取**：搜索结果切成小块并行提取（普通结果每 20 条、兑换码每 24 条一块，同一期前瞻码仍合并成一张卡）；单块失败自动拆半重试，实在不行只丢那一小块，不拖垮整轮。
- **官方入口核实**：领取按钮只指向产品自己官方域名下的活动 / 领取 / 开通页。还没核实到的卡片标「官方入口核实中」，来源链接只作线索；列表顶部显示已核实 / 核实中条数。下一轮搜索会继续核实。
- **24 小时截止红色横幅**：24 小时内截止的重磅福利会在顶部红色提醒；卡片上有截止倒计时、原价、领取条件，以及已确认的绑卡 / 实名 / 自动续费 / 地区限制标签（官方没写的不会乱标，领取前请再确认一次）。
- **已领取 / 收藏 / 归档**：领完标记、星标收藏、不感兴趣归档（可恢复），也可以手动添加一条福利、删除记录。
- **双模式外观**：暖米浅色 + 深蓝深色，默认跟随系统，手动切换会记住选择；切换动画 250ms，含圆形扩散、图标翻转、卡片入场等动效。
- **可插拔搜索服务**：Keenable、Exa、内置搜索三选一，你自己填 key（见下）。没填 key 时自动用内置搜索兜底。
- **手动搜索**：开源版不带任何定时任务，只保留「立即搜一轮」。想每天自动搜，自己配定时（见下）。

## 这是什么形态

它是一个 TypeScript 网页应用：React 前端（`client/`）+ 服务端 actions（`server/src/actions.ts`）+ SQLite 数据库（Drizzle schema 在 `server/src/schema.ts`，迁移在 `drizzle/`）。原版运行在 [Muse](https://muse.ai) 的 Space 运行时里，运行时提供数据库、内置网页搜索、模型推理（用于从搜索结果提取结构化福利）和登录身份。

这意味着：

- **在 Muse 里部署**（推荐，零适配）：把本仓库放进 Muse 的 Space 即可运行，见「本地运行 / 部署」。
- **部署到自己的服务器**：前端可直接构建成静态资源，但服务端 actions 依赖 Muse 运行时提供的 `ctx`（数据库、搜索、推理、身份）。自托管需要写一层适配，把这些能力换成你自己的实现（SQLite + Drizzle、你选的搜索 API、你选的 LLM、你自己的登录鉴权）。详见 [DEPLOYMENT.md](./DEPLOYMENT.md)。

## 本地运行（Muse Space）

1. 把仓库放到 Muse 的 Space 目录下，例如 `~/workspace/ts-spaces/yang-mao-qing-bao-ju/`（目录名即 slug，可自改；改了同步改 `space.json` 里的 `slug` 和 `name`）。
2. 依赖由 Muse 运行时安装（代码引用的 `@hatch/space-sdk` 是运行时提供的包，不在 npm 上、未列入 `package.json`，本地 `bun install` 装不到它，这是正常的）。
3. 让 Muse 构建这个 Space（或在 Muse 里打开该目录按 Space 流程构建）。首次构建会按 `drizzle/` 迁移自动建好空数据库（`deals` 福利表、`search_settings` 搜索设置表、`last_refresh` 本轮总结表、`refresh_progress` 搜索进度表）。
4. 打开页面，此时是空板子。先配搜索服务（下一节），再点「立即搜一轮」填入第一批福利。

手动构建命令（在 Muse 运行时环境内）：

```bash
bun run typecheck   # 前后端类型检查
bun run build       # 构建服务端 actions + 前端静态资源到 client/dist/
```

## 配置搜索服务（填你自己的 key）

打开页面顶部的「搜索服务」设置，三选一：

| 服务商 | 需要 key | 说明 |
| --- | --- | --- |
| 内置搜索 | 否 | Muse 运行时自带的网页搜索，开箱可用，作兜底 |
| Keenable | 是 | 到 https://app.keenable.ai 注册后创建 key |
| Exa | 是 | 到 https://dashboard.exa.ai/api-keys 创建 key |

填法：在设置里选服务商 → 粘贴 key → 保存设置 → 点「测试连接」（会真实搜一次，3 条结果，可能产生少量服务商计费）。key 只保存在服务端数据库的 `search_settings` 表里，页面上只显示掩码尾号（如 `••••abcd`），不会再完整显示，也不会写进代码。粘贴时带了「Keenable：」之类前缀也没关系，保存时会自动抠出纯 key；格式明显不对会明确报错。

注意：

- **不要把数据库文件提交到 Git**（里面有你填的 key 和你的领取 / 收藏记录）。`.gitignore` 已覆盖 `*.db`、`*.sqlite*` 等。
- 搜索设置、测试连接、立即搜一轮只有空间主人能操作，访客改不了你的 key、也花不了你的额度。
- 换 key 或清空 key 都在同一个设置面板里完成。

## 自己配定时任务

开源版不预装定时任务。想要每天自动搜，自己加一个：

**在 Muse 里**：给这个 Space 加两个定时任务（把 `<slug>` 换成你的 Space slug）：

- 每天 08:00 执行 action `refreshDeals`（参数 `{}`）——完整搜一轮并继续核实官方入口；
- 可选，每天 08:15 执行 action `resolveOfficialLinks`（参数 `{}`）——专门补核实还没核实到的官方入口。

在 Muse 里直接对助手说「给羊毛情报局加一个每天早上 8 点自动搜索的定时任务」即可，或用 Muse 的 cron 工具创建 `space_action` 类型的计划。

**自托管时**：用系统 cron / systemd timer 定时调用你适配层暴露的刷新接口，例如（占位示例，按你的实现替换）：

```cron
0 8 * * *  curl -fsS -X POST https://your-domain.example/actions -H 'Content-Type: application/json' -d '{"action":"refreshDeals","args":{}}'
15 8 * * * curl -fsS -X POST https://your-domain.example/actions -H 'Content-Type: application/json' -d '{"action":"resolveOfficialLinks","args":{}}'
```

刷新接口务必加鉴权，不要裸奔在公网上（它会消耗你的搜索和模型额度）。

## 部署到自己的服务器

见 [DEPLOYMENT.md](./DEPLOYMENT.md)，包含：Muse Space 部署、自托管适配清单（数据库 / 搜索 / 推理 / 鉴权分别怎么换）、反向代理与定时任务注意事项。

## 目录结构

```
client/
  index.html            页面入口
  build.mjs             前端构建（Muse SDK 打包）
  src/
    App.tsx             全部界面：专区、筛选、卡片、搜索设置、主题 / 语言切换、进度条与本轮总结
    i18n.ts             界面文案中英双语（只翻译界面，卡片内容保持原文）
    api.ts              类型化 action 客户端
    main.tsx            入口（含主题预置，避免闪烁）
    theme.css           暖米 / 深蓝双模式、毛玻璃悬浮栏、全部动效
server/src/
  actions.ts            全部服务端逻辑：搜索、提取、官方入口核实、设置、领取/收藏/归档
  schema.ts             Drizzle 表定义（deals、search_settings、last_refresh、refresh_progress）
drizzle/                SQLite 迁移（建表）
space.json              Muse Space 元数据（改 slug/name 在这里）
```

## 数据与免责声明

- 福利信息来自公开搜索结果的自动提取，领取条件、截止时间、是否绑卡 / 实名 / 自动续费以官方页面为准，领取前请自行确认。
- 只收录个人可以合规领取的免费权益；利用 bug、价格错误、代付买号类内容会被过滤。兑换码类内容请注意来源是否官方。
- 搜索与模型调用会消耗你自己账号的额度（Keenable / Exa / 推理服务），请留意各服务商的计费与免费额度。

## License

[MIT](./LICENSE)
