# 部署说明

羊毛情报局是一个 TypeScript 网页应用：React 前端 + 服务端 actions + SQLite。原版运行在 Muse 的 Space 运行时中。两种部署方式：

## 方式一：部署为 Muse Space（推荐，零适配）

1. 把仓库内容放到 Muse 工作区的 Space 目录，例如 `~/workspace/ts-spaces/yang-mao-qing-bao-ju/`。
2. 按需修改 `space.json` 的 `slug`（与目录名一致）和 `name`（显示名）。
3. 在 Muse 中构建该 Space。运行时会安装依赖（含运行时专属包 `@hatch/space-sdk`，它不在 npm 上，不要尝试用 `bun install` 从公网装它）、按 `drizzle/` 迁移创建空数据库、并托管页面与 actions 接口。
4. 打开页面 → 「搜索服务」里选 Keenable / Exa 并填你自己的 key（或直接用内置搜索）→ 点「立即搜一轮」。
5. 如需每天自动搜，按 README「自己配定时任务」给 Space 加定时（08:00 `refreshDeals`，可选 08:15 `resolveOfficialLinks`）。

分享给别人时注意：分享的是同一份数据（领取 / 收藏记录和搜索额度共用）。想让别人长期用，让他们各自部署一份、填各自的 key。

## 方式二：部署到自己的服务器（需要适配层）

前端（`client/`）是标准 React + Tailwind v4，可构建为静态资源；服务端（`server/src/actions.ts`）依赖 Muse 运行时注入的 `ctx`。自托管需要把下面四项换成你自己的实现，业务逻辑（搜索词构建、提取规则、官方入口核实、去重、过期归档）可原样保留：

| 运行时能力 | 代码位置 | 自托管替代 |
| --- | --- | --- |
| `ctx.db`（Drizzle + SQLite） | `server/src/schema.ts`、`drizzle/*.sql` | 直接用 Drizzle + better-sqlite3 / libSQL，迁移 SQL 可原样执行 |
| `ctx.tool.web_search`（内置搜索） | `actions.ts` 的 builtin 搜索分支 | 换成你自己的搜索 API；或只用 Keenable / Exa（这两家本来就是普通 HTTPS 调用，代码已包含） |
| `ctx.inference.complete`（结构化提取） | `actions.ts` 的 `extractDeals` 等 | 换成任意支持结构化输出（JSON schema）的 LLM API，prompt 与 zod schema 可原样复用 |
| `ctx.viewer`（登录身份 / 主人校验） | `actions.ts` 的 owner 校验 | 换成你自己的登录鉴权；务必保留「只有主人能改 key、触发搜索」的校验 |
| `ctx.invalidateQueries` | 各写操作后 | 前端刷新通知，可换成前端主动 refetch |

适配要点：

- actions 接口是一个 POST 端点（请求体 `{ action, args }`，见 `client/src/api.ts` 的客户端约定）；你的后端按 action 名分发到对应 handler 即可。
- `client/build.mjs` 使用 Muse SDK 的打包配置；自托管时改用 Vite 或 Bun.build + Tailwind 插件，入口仍是 `client/index.html` + `client/src/main.tsx`。注意 `App.tsx` 用了 `@hatch/space-sdk/client` 的 `RefreshStatusLine` / `SafeAreaTopScrim` 和 `@hatch/space-sdk/fields` 宏，自托管时需要用本地小组件 / 手写表单属性替代。
- 数据库文件（如 `app.db`）里存着你填的搜索 key 和个人记录：放在 web 根目录之外、定期备份、**绝不提交到 Git**。
- 刷新类接口（`refreshDeals` / `resolveOfficialLinks` / `testSearchConnection`）会消耗搜索与模型额度，必须鉴权；`getRefreshProgress` 是只读的进度查询（页面靠它画进度条），`listDeals` 会带回最近一轮的总结记录。手动合并重复卡片用 `dedupeDeals`（仅主人，不消耗搜索额度）。定时任务用系统 cron / systemd timer 携带鉴权调用（示例见 README）。
- 建议在反向代理（Nginx / Caddy）后运行并开启 HTTPS；key 只在服务端出现，不要把任何 key 写进前端代码或环境变量示例文件。

## 环境变量

Muse Space 方式不需要任何环境变量：搜索 key 在页面设置里填，存服务端数据库。`.env.example` 只是自托管适配时的占位参考（把 key 放服务端环境变量而不是数据库时使用），真实 `.env` 已被 `.gitignore` 忽略，切勿提交。

## 升级

拉取新代码后重新构建即可；数据库结构变更会以新的 `drizzle/NNNN_*.sql` 迁移文件形式提供，构建 / 启动时按序应用，不要手改已应用的迁移。本次同步新增迁移 `0004`（本轮总结 + 搜索进度两张表）、`0005` / `0006`（把已收录的前瞻兑换码卡片迁到独立类别 `preview_code`），已有数据库升级时会自动应用，不丢数据。

2026-12-25 同步：去重系统升级为多信号匹配（兑换码 / 官方领取页 / 品牌词 / 名称相似度），每轮写入前先在轮内聚类去重、再与已有卡片匹配，轮末自动合并表中残留副本，主人打开页面时也会自动清理；新增 `dedupeDeals` action（仅主人，可手动触发合并）。本次升级无数据库结构变更，不需要新迁移。
