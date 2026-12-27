# SPEC · Agent Team 模型钉插件（冻结契约）

> 本文件是本次开发的**唯一契约源**。`core-dev`、`plugin-dev`、`verifier` 的任务输入都是它。
> 任何实现与本文冲突，以本文为准；需要改契约时先回报 Lead，由 Lead 更新本文后各方再动。
> **2.0.0 适配注（当前唯一支持面）：本插件只支持 DSH 0.4。** 第 16 节是当前契约，优先于第 3–15 节中关于 DSH 0.2.x、`tryMembership`、`agent/request` 瀑布、旧 `remote.*` 命名空间、旧模型菜单覆盖和插件仓库自带宿主补丁的历史描述；这些兼容路径与 `patches/` 工件均已删除。Team 预设仍依赖宿主提供的 `childSetupVersion=1` 接口：stock DSH 0.4.0-rc.1 没有，当前由 `dsh-dev-image` 的 `patches/dsh-subagent-child-setup-v1.patch` 提供。
>
> 第 1–15 节保留原始行为契约与修复记录（模型钉、scope、审计、配置与历史 UI 迁移）；凡与第 16 节冲突之处，以第 16 节为准。第 8 节是历史团队协作安排。

## 1. 目标与成功标准

用一个 profile 级 **TypeScript** Host 插件，把 **Agent Team 队友实际发出的模型请求**钉到指定
`provider / model / reasoningEffort`，可按 session 改写、改完下一次请求即生效。

成功标准（全部可观察）：

1. 队友的模型请求走钉住的路由；Lead 自身的请求不受影响。
2. 同一 profile 下，会话 A 的钉不影响会话 B。
3. 改钉后**无需重启**、**无需重建队友**，下一个请求生效；已发出的请求不回改。
4. `/team-model` 可查看 / 设置 / 清除当前会话的钉；非法输入报错且**零写入**。
5. 每次改写追加一行审计，可证明"钉在哪、对谁生效"。

## 2. 非目标

- 不改动、不替换、不 patch `@deepseek-ai/dsh-agent-team` 与 `@deepseek-ai/dsh-tool-agent-team`。
- 不改任何 shipped preset，不改 host 组合的其它行。
- 不做跨进程协作；不提供 worktree / 文件锁。
- 不管普通 `subagent` / `subagent_fork` 的模型选择（它们另有 `agentOptions` / `modelSelectionSettings` 机制）。
- 不新增 Service、不新增 Remote、不新增面向模型的工具 schema。
- 不修改 `list_agents` 里 Lead/队友的 `model` 显示（该列读 Agent 构造期 `options.model`）。

## 3. 事实基础（DSH 0.4）

- Team 是 `ctx.subagents` 管理的普通子代理树；`rootOf()`、`namesOf().self`、`agentTeams.isEnabled()` 给出 root、role 与模型可见名称。`tryMembership` 在 0.4 中不存在。
- Agent 模型由 Agent 自身持有：`agent.model.current()` / `agent.model.select()`。插件通过官方 `installModelSelection()` 在 `agent/inbox/claimed` 与 `agent/status = running` 写入下一步选择；`agent/request` 不再用于改写 provider/model/reasoningEffort。
- 队友预设由宿主提供的、发布前的 child setup 接口应用：`subagents.childSetupVersion === 1` 与 `registerChildSetup()`。该接口不是 stock DSH 0.4.0-rc.1 的一部分，当前由 `dsh-dev-image` 的 `patches/dsh-subagent-child-setup-v1.patch` 提供。插件不在 `agent/created` 后切换预设，也不随包发布宿主补丁。
- 会话日志通过异步 `session.readEvents()` 读取；旧同步 `snapshotEvents()` 不用于新实现。
- Host 导出 `name`、`inject = ['agentTeams']`、`Config`、`apply`；运行期操作通过 Settings 与 Typert RPC（`teamSettings`）暴露。Client 交互位于 DSH 0.4 的模型菜单行和原生 `popupSelect` 中。
- 存储与校验沿用：`Config` 的 `scope/defaults/sessions` 为 volatile 引用；运行期写入使用 `settings.describe()/mutate()`；校验使用 `llm.listProviders()` / `llm.resolveModelInfo()`；依赖 `@deepseek-ai/schemastery ~3.21.0`。

## 4. 行为契约

**R1 生效范围**：`scope='teammates'`（默认）只对 `role === 'teammate'` 生效；
`'members'` 含 Lead；`'all'` 含非团队成员（此时作用键取 `agent.id`）。

**R2 作用键 = Lead 会话**：队友的作用键是 `membership.root.id`。因此"在会话 A 设的钉"只影响 A 的队友；
`scope='all'` 的非成员用自身 `agent.id`。

**R3 三层解析、就近优先**：运行期层（settings，按 sessionId 分键）
> Composition 层 `config.sessions[sessionId]` > Composition 默认层 `config.defaults`。
**字段级合并**：只写 `model` 就只换模型，`provider` / `reasoningEffort` 沿用下层。
某一层对该 session 缺失（`undefined`）视为"无该层"。

**R4 effort 语义**：pin 指定了 `provider` 或 `model` → 丢弃继承的 `reasoningEffort`，除非 pin 自己给了 effort；
pin 只给 effort → 保留原 `provider` / `model`。

**R5 生效时机**：在下一次步骤边界写入 Agent 的模型选择；当前步骤及其重试复用已捕获选择，已发出的请求不回改，也不影响已存在队友的存活。

**R6 命令语法**：
- `/team-model` 或 `/team-model show` → 查看当前会话的有效钉与来源层。
- `/team-model <provider> <model> [effort]` → 设置该会话的运行期层。
- `/team-model clear` → 清除该会话的运行期层。
- 其它形态 → `{ kind: 'error', text }`，且**不写入任何状态**。

**R6b clear 的确切含义**：只移除**运行期层**；随后按 R3 继续解析。若 Composition 层仍钉住，
命令的返回文本必须明确说明"仍被组合配置钉住"。

**R7 不改 roster 显示**：`list_agents` 的 `model` 列读 Agent 构造期 `options.model`，本插件不动它。

### 失败与边界

| 情形 | 行为 |
|---|---|
| `agentTeams` 服务缺失 | 插件不激活（`inject` 依赖），不报错、不抛 |
| `settings` 服务缺失 | Composition 层仍生效；命令返回明确错误文本，不抛 |
| 审计文件不可写 | 记一次日志后继续，**绝不阻断模型请求** |
| 未知 / 已失效 agent | 成员判定返回 `undefined` → 不钉、不抛 |
| 运行期 pin 含空串 | 视为未设置该字段 |
| 运行期 route 非法 | **不校验、不回退**（错误留在设置那一刻，避免过期配置打死整个会话） |

## 5. 接口冻结

### 5.1 `src/pin.ts`（纯逻辑，零依赖，可单测）

```ts
export type Scope = 'teammates' | 'members' | 'all';
export type Pin = { provider?: string; model?: string; reasoningEffort?: string };

/** 去空白、丢弃空串；全空则返回 undefined。 */
export function normalizePin(raw: unknown): Pin | undefined;

export function resolvePin(input: {
  scope: Scope;
  defaults?: Pin;
  configSessions?: Record<string, Pin>;
  liveSessions?: Record<string, Pin>;
  sessionId: string;
  role?: 'lead' | 'teammate';
}): Pin | undefined;

/** 按 R4 把 pin 合并进调用配置；不得改动 pin 未涉及的字段。 */
export function applyPin<T extends { provider: string; model: string; reasoningEffort?: string }>(
  config: T,
  pin: Pin,
): T;

export type CommandPlan =
  | { action: 'show' }
  | { action: 'clear' }
  | { action: 'set'; provider: string; model: string; reasoningEffort?: string }
  | { action: 'invalid'; error: string };

export function parseCommandInput(rawInput: string): CommandPlan;

export type PinMutation =
  | { op: 'set'; path: string[]; value: Pin }
  | { op: 'unset'; path: string[] };

/** set → path ['sessions', sessionId]；clear → unset 同一路径。
 *  参数必须是**可判别联合**（v1.2 修正）：写成 `{ action: 'set' | 'clear' }` 会丢失判别字段，
 *  使 `plan.provider` 不可达，tsc 报 TS2339。 */
export function mutationFor(
  plan:
    | { action: 'set'; provider: string; model: string; reasoningEffort?: string }
    | { action: 'clear' },
  sessionId: string,
): PinMutation;

/** 人类可读描述；无钉时返回明确的"未设置"文本。 */
export function describePin(pin: Pin | undefined): string;

export interface LlmLike {
  listProviders(): { id: string }[];
  resolveModelInfo(provider: string, model: string): Promise<{
    reasoning?: { efforts: readonly { id: string }[] };
  }>;
}

/**
 * 设置时校验（R6 的"零写入"前提）：
 * - 只给 provider：必须已注册，否则抛错；
 * - 给 provider + model：`resolveModelInfo` 能解析即接受（目录只是建议）；
 * - 只给 model：用 fallback.provider 校验；
 * - 给 effort：模型公布的 efforts 必须包含它；模型未公布 reasoning 时拒绝显式 effort。
 * 抛出的 Error.message 必须是可直接展示给用户的一句话。
 */
export function assertRouteSelectable(
  llm: LlmLike,
  pin: Pin,
  fallback: { provider?: string; model?: string },
): Promise<void>;
```

### 5.2 `src/index.ts`（插件入口）

导出：`name = 'agent-team-model-pin'`、`inject = ['agentTeams']`、`Config`、`apply(ctx, config)`。`Config` 由 Loader 校验；`scope`、`defaults`、`sessions` 是稳定的 volatile 引用，`auditPath` 是普通启动配置。

`apply` 必须完成：

1. 归一化配置：`{ scope, defaults, sessions, auditPath }`，非法值只告警不抛。
2. 每次请求同步读取 `config.scope/defaults/sessions` 的 volatile 引用，不缓存旧值；使用 `settings.describe()` 的 `base` 区分组合层，命令通过 `settings.mutate(entryId, ops)` 写入。不存在已删除的 `installSection`/`setSource` 注册流程。
3. 发布 `teamSettings` Typert RPC（`model` 与 `preset` handler）；Host 不注册同名斜杠命令，菜单由 Client 在 DSH 0.4 的公开插槽/命令面中提供。
4. 安装原生预设创建前运行时与 Agent 原生模型同步；不存在 `agent/request` 监听，也不读取已删除的 `tryMembership`：

```ts
installTeamPresetRuntime(ctx, leadId => resolvePresetPolicy(...));
installTeamModelSync(ctx, agent => {
  const membership = resolveTeamMembership(ctx, agent);
  return effectivePin(membership?.root.id ?? agent.id, membership?.role);
});
```

5. 审计：每次改写追加一行 JSONL；写失败只记一次日志。

### 5.3 配置形态

```yaml
- id: agent-team-model-pin
  name: '@lolkda/dsh-agent-team-model-pin'
  config:
    scope: teammates        # teammates | members | all
    defaults: {}            # { provider?, model?, reasoningEffort? }
    sessions: {}            # { "<sessionId>": { provider?, model?, reasoningEffort? } }
    auditPath: ''           # 空 → $DSH_HOME/agent-team-model-pin/audit.jsonl
```

### 5.4 运行期存储

settings 命名空间 `agent-team-model-pin`：`{ sessions: { "<sessionId>": { provider?, model?, reasoningEffort? } } }`。
命令写入走 `settings.mutate(ns, [mutationFor(plan, sessionId)])`。

### 5.5 审计行格式（每行一个 JSON 对象）

```json
{"at":"<ISO8601>","sessionId":"…","agentId":"…","role":"teammate","from":{"provider":"…","model":"…","reasoningEffort":"…"},"to":{"provider":"…","model":"…","reasoningEffort":"…"}}
```

## 6. 语言与构建约束（v1.3：源码 TS + 发布构建产物）

**源码形态（开发者与测试直接加载）**

- 只写**可擦除语法**：禁止 `enum`、`namespace`、参数属性、装饰器、`import =`。
- **相对导入必须显式带 `.ts` 扩展名**（如 `import { resolvePin } from './pin.ts'`），这样 `tests/*.test.mjs` 可以用 Node v24.21 的 type stripping 直接 `import` 源码
  （实测 `process.features.typescript === 'strip'`，无警告）。

**发布形态（消费者实际加载的字节）**

- 包 `exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } }`，由 `npm run build`（`tsc -p tsconfig.build.json`）产出到 `dist/`。
  `tsconfig.build.json` 必须显式 `rootDir: "src"`，并启用 `rewriteRelativeImportExtensions`，使 emit 的 `./pin.ts` 被改写为 `./pin.js`。
- `files` 只含 `dist`、`cordis.patch.yml`、`README.md`、`LICENSE`（源码、测试、docs 留在仓库、不进 tarball）。
- 运行时依赖是 `dependencies`（不是 peer）：`@deepseek-ai/schemastery` 固定 `~3.21.0`，保证 profile 安装时能解析。
- 构建期依赖：`devDependencies.typescript` 与 `@types/node`；`tsconfig.json` 的 `types: ["node"]`。
- 脚本：`typecheck` / `build` / `test` / `check`（前四者串联）/ `smoke:dist`（断言 `dist` 入口的 `name` 与 `apply`）/ `prepare`（`build`；覆盖 `npm pack`、`npm publish` 与 git 安装，避免 `.gitignore` 忽略 `dist/` 后打出空壳包）/ `prepublishOnly`（`check` + `smoke:dist`）。
- **不再要求**手工 `node_modules` 符号链接：`npm install` 会把 `schemastery` 装进包内 `node_modules`，`link:` 安装下的 realpath 上溯即可解析。

**发布流程（GitHub Actions）**

- [release.yml](../.github/workflows/release.yml)：推送 `v<package.json version>` 标签触发真实发布；手动触发默认 dry-run，只有 `dry_run=false` 才真实发布。标签与 version 不一致时 `verify` 直接失败。
- `verify` 与 `publish` 之间用 artifact 传递 tarball；`publish` 只发布该 tarball，不重新构建。发布 tarball 时 npm 不执行生命周期脚本，因此「验证过的字节」与「发出去的字节」相同。传给 `npm publish` 的 tarball 路径必须是**绝对路径**：`release-artifact/pkg.tgz` 这种两段相对路径会被 npm 解析成 `owner/repo` 形式的 git 简写并去 `git ls-remote`，报出与发布无关的权限错误。预发布版本还必须显式给 `--tag`，否则 npm 直接拒绝发布。
- DSH runtime 版本**不得写死在 workflow 或文档命令里**：必须从 `package.json` 的 `devDependencies["@deepseek-ai/dsh-agent"]` 读出，且必须与 `peerDependencies` 的声明一致，否则失败。写死会让门禁与实际发布的包对不上（本仓库曾因此用 0.1.6-alpha.2 的门禁验证 0.1.7-rc.1 的包）。
- 打包契约：tarball 必须含 `dist/index.js`、`dist/index.d.ts`、`dist/web.js`、`dist/client.js`、`cordis.patch.yml`、`README.md`、`LICENSE`，且不得含 `src/`、`tests/`、`docs/`。
- dist-tag：正式版 → `latest`；预发布 → `next`。判定由 `scripts/release-plan.mjs` 的纯函数 `planRelease` 完成，回归在 `tests/release.test.mjs`。registry 读取失败但不是 404 时必须中止，不得当作「尚未发布」。
- 凭据：只用 **npm trusted publishing（OIDC）** + `npm publish --provenance`，仓库不保存长期令牌，workflow 不得读取任何 secret。本账号写操作强制 2FA，token 发布会被 npm 拒绝（`EOTP`），`npm publish` / `npm dist-tag add` / `npm trust` 实测都要求 OTP，所以不存在 token 回退路径。
- 两个 npm 侧前提只能由维护者带 2FA 在 CI 之外一次性完成（本仓库已完成，此后 `v*` 标签即自动发布）：① 包必须已存在（`npm trust` 的 Prerequisites 明确要求 “Package must exist”，新包 staged publish 同样 404），首个版本手工上传门禁产出的 tarball 并补 `latest`；② `npm trust github <pkg> --repo lolkda/dsh-agent-team-model-pin --file release.yml --allow-publish` 登记本 workflow。带 2FA 的命令必须在 pty 里运行且带 `--browser=false`，否则 npm 的 `otplease` 会因非 TTY 直接抛错、走不到浏览器授权分支。
- dist-tags 必须从 `/-/package/<pkg>/dist-tags` 读（`scripts/release-plan.mjs` 直接发 HTTP），不能用 `npm view` 读 packument：发布后 CDN 边缘仍可能对 packument 回过期 404，而 dist-tags 已经是新值；把过期 404 当成「从未发布」会拦住刚刚成功的发布。404 需重试后才判定为「包不存在」，非 404 失败一律中止。
- `publish` 在上传**之前**做两个前置检查并在不满足时中止：包不存在（`first_publish`）→ 打印上面那份 bootstrap 步骤；预发布但 registry 无 `latest`（`latest_missing`）→ 拒绝发布，因为 trusted publishing 覆盖不了 `npm dist-tag add`，发出去就没人能按包名安装。


## 7. 验收

### 7.1 单元（`node --test tests/pin.test.mjs`）

| # | 场景 | 期望 |
|---|---|---|
| A1 | `scope=teammates`，role=teammate / lead | 前者得 pin，后者 `undefined` |
| A2 | 会话 A 有钉、会话 B 无 | A 得 pin，B `undefined` |
| A3 | `defaults` + session 层只写 `model` | 三层字段级合并结果正确 |
| A4 | 运行期层覆盖 Composition 层；clear 后回落 | 就近优先；回落正确 |
| A5 | 仅改 effort / 仅改 model | 前者保留路由；后者丢弃继承 effort |
| A6 | `/team-model`、`show`、`clear`、`a b`、`a b c`、`a`、`a b c d` | 前五个形态分别解析为 `show`/`show`/`clear`/`set`/`set`；后两者 `invalid` |
| A7 | `assertRouteSelectable`：未知 provider / 未知 model / 非法 effort / 合法三元组 | 前三者抛错，后者通过 |

### 7.2 端到端（**Lead 执行**，teammate 不参与）

1. `plugin_manager install_bundle`（空配置）→ 行 `active`（同时是 `.ts` 入口加载成功的证据）。
2. 临时设钉（本会话 per-session 钉 X + defaults 钉 Y）→ 只创建 1 个 fresh teammate 做一件小事 →
   读审计 JSONL：出现该队友 sessionId、路由 = X；Lead 无记录。
3. 读该队友会话记录，确认落库请求路由是 X。
4. 恢复中性配置，确认插件仍 `active`、`list_agents` 无残留。

### 7.3 明确无法由模型侧验证

- slash 命令的**触发**（我作为模型不能敲命令）：命令侧只证实**注册成功** + 解析逻辑被单测覆盖。
- `/` 菜单里的可见性：需人类敲一次 `/team-model` 确认。

## 8. 团队协作规则（写作用域）

| 成员 | 写作用域 | 说明 |
|---|---|---|
| Lead | `docs/SPEC.md` | 契约唯一源；安装/e2e/最终审查也归 Lead |
| `core-dev` | `src/pin.ts`、`tests/` | 严格 TDD：先写测试并**看到失败**，再写实现 |
| `plugin-dev` | `src/index.ts`、`package.json`、`cordis.patch.yml`、`tsconfig.json` | 依赖 5.1 的冻结接口 |
| `verifier` | `README.md`、`docs/VERIFICATION-REPORT.md` | 不写实现；独立复跑与逐条核对 |

- 只动自己的 write scope；跨文件需求走 `send_message` 找 Lead。
- Bash / 格式化器 / 代码生成不受 fs 版本守卫保护，最终 diff 与验收测试由 Lead 统一执行。
- **重要**：插件装入 profile 后，**开发队友本身也是 `role==='teammate'`**。
  因此安装时用**空配置**（行 active 但不钉任何人），开发期队友不受影响；只在 e2e 时临时设钉，验证完立即恢复。

## 9. 契约空白处的裁定（Lead 裁定 · v1.1 / v1.2 / v1.3）

实现过程中暴露的空白点由 Lead 裁定如下，**均不改变第 4–7 节的行为**，`verifier` 应据此判定"符合"，不再计为偏离：

| # | 空白点 | 裁定 |
|---|---|---|
| 9.1 | 只给 `model`、但 `fallback.provider` 缺失 | 抛可展示错误（无法校验即拒绝）。属 5.1 的"用 fallback.provider 校验"的缺失态，取 fail-closed |
| 9.2 | 只给 `provider` 时是否顺带解析 `fallback.model` | **不解析**，只查该 provider 是否已注册；严格贴合 5.1 文字 |
| 9.3 | `applyPin` 是否可原地修改入参 | 返回新对象，不修改调用方 config；"改路由且 pin 未给 effort"时删除 `reasoningEffort` 键（语义等于 R4） |
| 9.4 | `parseCommandInput` 对 `show` / `clear` 做 trim + 大小写不敏感匹配 | 接受。`/team-model clear me` 这类两 token 形态仍按 arity 解析为 `set(provider='clear', model='me')`，随后被 9.5 的 route 校验拒绝（provider 未注册 → 错误文本、零写入），不构成误写风险 |
| 9.5 | 运行期 route 合法性 | 不变：设置时校验（R6 零写入），运行期不校验不回退 |
| 9.6 | `resolvePin` 遇到非法 `scope` 值 | fail-closed 返回 `undefined`（非法 scope 不钉任何人）；`normalizeConfig` 已对该值告警 |
| 9.7 | 命令侧"当前有没有钉"该按谁判 | 命令文本与 `assertRouteSelectable` 的 fallback 用**作用键上、与调用者 role 无关**的解析（等价于内部 `scope='all'`）；请求路径仍按真实 role + `scope` 过滤。理由：R6b 要求 Lead 敲 `/team-model clear` 时能如实告知"组合配置仍钉着队友"，若按调用者 role（lead）过滤会误报"无钉" |
| 9.8 | 审计默认路径 | `auditPath: ''` → `$DSH_HOME/agent-team-model-pin/audit.jsonl`（本机为 `/app/.dsh/agent-team-model-pin/audit.jsonl`，目录不存在时首次命中自动创建）；e2e 使用该默认值 |
| 9.9 | 非成员（`scope='all'`）命中时审计行的 `role` | 省略该字段（`undefined` 不序列化），不写 `null` |
| 9.10 | 审计写入是否阻塞请求 | 不阻塞：串行 fire-and-forget 链，不 `await`；代价是极端情况下审计可能略滞后于请求返回（SPEC 5.2 伪代码同为不 `await`） |
| 9.11 | `mutationFor` 的参数类型（**v1.2 契约修正**） | 5.1 原签名 `{ action: 'set' \| 'clear' }` 丢失判别字段，`plan.provider/model/reasoningEffort` 在 tsc 下不可达（TS2339 ×4）。改为可判别联合；行为不变 |
| 9.12 | 类型检查的可执行性 | 本机离线、包内无 `@types/node`，因此 `tsc -p tsconfig.json --noEmit` 会报 `node:*` 与 `AbortSignal` 未定义（环境限制，非代码缺陷）。Lead 用工作区内已有的 `@types` 复跑以隔离代码缺陷：`tsc -p tsconfig.json --noEmit --typeRoots <dsh-file-manager-ts>/node_modules/@types --types node`。联网后应把 `@types/node` 加为 devDependency 并在 `types` 中声明 |
| 9.13 | 包名与发布形态（**v1.3 变更**） | 为发布到 npm，包名由 `@local/dsh-agent-team-model-pin` 改为 `@lolkda/dsh-agent-team-model-pin`（`@local` 无法发布）；`private` 移除；入口由 `src/index.ts` 改为构建产物 `dist/index.js`（见第 6 节）；`schemastery` 由 peerDependency 改为 dependency。行为契约（第 4–5 节）未变 |
| 9.14 | `dist/index.d.ts` 保留 `'./pin.ts'` 说明符 | `rewriteRelativeImportExtensions` 只改写 emit 的 JS，类型导入在 `.d.ts` 中保持 `.ts`。**实测消费者可用**：以 `moduleResolution: nodenext` 编译一个只 `import { apply, name, inject }` 的消费者文件，无报错；且 `const n: number = name` 正确报 TS2322，证明类型真的解析到 `pin.d.ts` 而非退化为 `any`（TS 会剥离 `.ts` 扩展名后再查找）。故不为此改动源码说明符 |
| 9.15 | 手工 `node_modules` 符号链接前提已取消 | 9.13 把 `schemastery` 改为 dependency 后，`npm install` 会在包内 `node_modules` 落地真实目录，`link:` 安装下的 realpath 上溯可直接解析；原符号链接属过渡期权宜，README 已随之更新 |

## 10. Web 模型菜单扩展（v1.4，插件 1.1.0）

用户已批准：在 composer 原模型按钮的同一菜单中增加 Team 模型与推理等级；本轮不使用 Agent Team。

### 10.1 行为契约

- 原「模型／推理等级」仍通过共享 `ModelDirectory.select` 修改主 Agent，不改其模型选择机制。
- 同一菜单分隔线下提供「Team 模型／Team 推理等级」。模型按宿主目录中的 provider 分组顺序展示，并标明 provider；推理等级只来自所选模型公开的元数据。
- Team 写入使用现有 settings 命名空间及 `sessions[LeadSessionId]` 路径；Team view 的 lead 成员确定作用键。保存采用所读 namespace revision 做 CAS；失败保留原显示状态并在菜单提示，不静默覆盖并发修改。
- `followLeader: true` 是显式跟随选择，覆盖下层组合钉；允许同时只设置 Team 推理等级。跟随源是 Lead 当前已记录的请求路由，无请求头时回退其构造选项；Lead 尚未生效的下一请求选择仍遵循 DSH 原提示词组装边界。解除旧 Team 钉时不能继续残留旧路由。
- `modelDefault: true` 显式移除继承的推理等级，让模型使用默认值；它优先于下层的 effort。固定选择一个 Team 模型时自动恢复该模式。
- 两个标志只接受布尔 `true`，不进入 LLM 请求配置。原命令的 set/clear 语义保留；clear 仍只移除运行期层，而菜单的「跟随主 Agent」可覆盖组合层。
- 默认 `scope=teammates` 下 Team 控件不影响 Lead；高级组合配置的 `members/all` 仍按原契约执行，不擅自改写用户配置。
- 切换会话时卸载旧控件；旧异步结果不能写进新会话。保存期间禁用触发器，避免重载使保存结果丢失。只读、加载失败、不可用模型与不支持的 effort 均有明确状态。

### 10.2 技术边界

- 只替换 `conversation.input.model` 单插槽（**1.1.2 修正为 priority -100**），不用 DOM 注入，不改官方包、root 或 shipped preset。DSH 按 priority 升序选最低值；插件必须低于原生的 0。验收必须经真实 SlotCore 确认选中插件组件，卸载后恢复原生组件。
- **1.1.3 修正**：使用宿主 React、React DOM、原生图标、locale 与主题变量，恢复原生 ModelSelect 的按钮与卡片尺寸、字体和配色；不用通用 Menu 的悬停子菜单。只显示一个锚定弹层，点击切换模型/effort 列表，有可点击返回按钮；列表内部滚动，按 visualViewport 限制宽高，支持键盘返回、关闭、焦点恢复与外部 pointerdown 关闭。
- Client 明确注入 `remote`。测试中的服务必须由兄弟 provider fiber 提供，不能从根 context 提供而意外绕过 Cordis 的注入检查；正向加载和故意移除 remote 的反向用例都必须成立。
- 不新增 Service、Remote 或工具；复用 `settings.describe/mutate`、`agentTeams.view` 与 `modelDirectories`。
- SettingsForms 的不可变 `base` 使用 `defaults/sessions/scope` 字段供 UI 展示；用户层仍按 session 路径写入。UI 不再读取旧字段 `configuredSessions`，也不把 user metadata 当成组合层权威值。
- 源码仍为 TypeScript。构建增加 esbuild，将 Client 打包为 `window.__ModuleLoader__.load` factory；React 与原生组件均 external，不复制运行时。
- **1.1.1 修正**：默认 bundle 必须挂载包根 `@lolkda/dsh-agent-team-model-pin`；`./client` 是浏览器工件。DSH 的 `exactPackageSpecifier` 明确跳过 `/web` 等包子路径，Host active 不能证明 Client 被发现。`./web` 仅保留为可选 Host 导出，不用于 Web 自动发现。`prepare` 仍确保干净打包包含完整 dist。
- 插件包升级的重启要求与配置生效是两回事：安装器返回 `restart-required` 时不能声称新菜单已上线；加载后修改 Team 设置从后续请求生效。

### 10.3 验收

1.2.0 Host 同步修复：标准 Agent Loop 在组装时捕获模型选择，本步与重试共用快照；提示词和请求的 provider/model 一致。保留作用域、配置合并与审计，不改菜单、prompt-manager 或 agent.options。

1. 同一 Menu 内存在主模型、主 effort、分隔线、Team 模型、Team effort 五行。
2. 选择 Team 模型只调用 session-keyed settings.mutate，不调用主模型 select；选择主模型恰好相反。
3. 不支持的 effort 在写入前被拒绝；模型默认清除旧 effort；显式跟随忽略静态钉并恢复 Lead 路由。
4. CAS 拒绝不显示成功；保存期间不能触发竞争刷新，错误仍留在菜单可见。
5. 既有 Host 行为回归通过；使用真实 Cordis（兄弟服务）、SlotCore 与 React DOM 验证注入、选中、点击、返回、焦点、保存失败和卸载。额外覆盖 320/375/768 宽度及缩小的 visualViewport 边界。jsdom 与纯几何测试不冒充真实手机/pad 的像素布局或浏览器截图。
6. 激活后须在当前连接页面确认插槽占用与实际显示；若升级要求重启，则明确保留为待验证项。


## 11. 1.2.0 Host 同步补充契约

- 覆盖新建、恢复、已有 Agent、并发 Team、预览和卸载；使用实际 Cordis 作用域与 AgentLoop 验证，不能只测试假请求监听。
- 对标准 Loop，R5 生效边界细化为下一次提示词组装；当前步的每次重试共用快照。无作用域旧驱动仍沿用请求级兼容。
- SDK 依赖边界由下方第 12 节修正：仍复用官方 `@deepseek-ai/dsh-agent` 选择器，但不得随插件安装另一套核心运行时；验证版本 0.1.6-alpha.2。
- Team 策略在普通选择器之后合成完整选择；只删除本步新生成且被覆盖的官方模型选择通知，不删用户输入或历史消息。
- 未组装的标准请求、或后续路由与已组装选择不一致时失败，不发送错误身份说明。审计保持原有六字段。
- 不改变 list_agents.model 的官方取值；它仍可能是构造/回退显示值。Host 升级需独立验证，旧 Client 版本标记不是后端激活证据。

## 12. 1.2.2 冷启动与 SDK 单实例契约

- 插件不得在 profile 安装第二套 `@deepseek-ai/dsh-*` / Cordis 核心运行时；这些包只用于开发和类型检查。
- `@deepseek-ai/dsh-agent` 为 optional peer，版本合约固定于已验证的 `0.1.6-alpha.2`。运行时仍使用公开 `installModelSelection()`，由 DSH profile resolver 回退到部署实例，不硬编码宿主路径、不使用未导出内部模块。
- 生产依赖保留 schema 库；不把 `autoInstallPeers: false` 或离开 DSH 启动器的裸 Node import 失败误判为需要再安装完整 SDK。
- 冷启动验收必须穿过真实 Loader/runtime resolver/AgentPresets 的 persona 挂载，并确认插件 active、选择器模块身份一致、global/两会话的 persona 隔离、释放一个会话后另一个仍正常。
- 修复包需在独立 DSH 调试进程进一步验证；调试使用独立 profile、存储和端口，不能替换当前用户服务。普通 Agent 会话测试不等于调用真实供应商或创建实际 Team 队友。
- 恢复 1.2.1 故障时优先用管理器移除旧 bundle 的依赖闭包后再安装修复版；只禁用插件行不足以证明核心依赖已清理。不得删除用户 settings、会话或官方 persona。

## 13. 1.2.3 Client 冷目录与真实渲染契约

- Client 必须声明原生目录读取所需的 `remote.session`、设置写入所需的 `remote.settings` 以及会话绑定服务 `sessions`。DSH 0.1.7-rc.1 已删除 `remote.agentTeams`；Team 的 Lead 键由 `sessions.binding(id)` 快照中的持久父地址派生。
- 保留原有 model 单插槽与 priority -100。组件不能因为缺少依赖而被 Slot renderer 标记 abdicated、回退到原生两项菜单。不得靠调优先级、关闭错误边界或反复重新注册掩盖错误。
- 保留主模型、主推理等级、分隔线、Team 模型、Team 推理等级。Team 设置仍以 LeadSessionId + revision 写入原 settings 命名空间，无新增字段或迁移。
- 原生目录加载失败由其 store 发布可见错误；调用方必须消费 load Promise 的 rejection，不能产生未处理拒绝。普通 settings RPC 失败/只读/CAS 冲突在组件内呈现，不让整个控件退出。
- 测试需使用真实 Cordis、原生 ModelDirectoryResolver、SlotRegistry/renderer 和原生回退组件；传输、保留会话数据和图标可以是明确的外部 IO/视觉夹具。必须覆盖冷目录、热缓存后切换新会话、缺依赖退位、四行菜单、保存隔离、失败呈现与卸载恢复。
- Client registrant 和 DOM 版本标记更新为 1.2.3。当前页面必须验证渲染后/打开菜单后仍正常，不能把注册瞬间的 active 当作可见菜单验收。
- Host 同步算法、1.2.2 SDK optional-peer 边界、已有会话和 settings 保持不变。不得自动重启当前 DSH；安装结果和浏览器实际新产物分别确认。

## 14. 历史：DSH 0.2.0 无版本绑定契约（已被 2.0.0 取代）

- `dsh-agent` 保持 optional peer，但范围为 `*`；不按 DSH 版本号拒绝加载，不写入版本豁免。此条取代第 12 节的固定版本要求，不承诺未来破坏性 API 变更自动兼容。
- 开发 SDK 固定为 `0.2.0-rc.2` 以复现测试；CI/发布使用该开发版本验证，不再要求 peer 字符串等于开发版本。开发 SDK 不得进入发布运行时依赖。
- 新版实际加载后，沿用提示词/请求同一快照、Team 会话隔离、模型默认 effort、CAS 保存和下一次组装生效的既有规则。
- 验收必须经过 DSH 自身的兼容检查、真实冷启动插件 active 与 SDK 同实例检查、原生 Client 四项菜单与卸载回退、真实 AgentLoop 请求及独立 Web 进程重启恢复；插件被跳过必须使测试失败。
- 仅修改本插件及其测试/发布门禁；不改 DSH 核心、其它插件、用户 Profile 或当前服务。发布 npm 和重启服务均须另行明确授权。

## 15. 原生斜杠选择菜单（1.4.0 迁移契约，历史 UI 章节）

- 删除插件自写的模型按钮、四项组合菜单、CSS 和几何定位；不再占用 `conversation.input.model`。启用、失败和卸载期间，原生主模型选择器均继续工作。
- Web 中裸 `/team-model` 使用 DSH 原生 `popupSelect` 搜索模型，包含「跟随主 Agent」与按 provider 分组的目录；选择固定模型清除旧 effort，恢复模型默认。使用 host command decoration，不能用同名 contribution 与后端命令冲突；带参命令及非 Web 的 show/set/clear 行为不变。
- `/team-effort` 使用原生 `popupSelect`，只列出有效模型支持的推理等级；模型跟随模式提供「跟随主 Agent」，始终允许恢复「模型默认」。当前策略标记 active，搜索、键盘、关闭、错误显示和提交防重由原生面板处理。
- 每次打开读取当前设置、目录和 revision；每个选项绑定打开时的 Lead 会话、策略和 revision。写入只针对该 Lead 会话，CAS 冲突、只读、目录/设置失败、关闭后的迟到结果不得假报成功或写入其它会话。跟随模式下选择 effort 前若主模型已变化，要求重新打开。
- 子会话仍以持久父地址解析 Lead；因原生对子会话不提供 host catalog，可仅对子会话贡献同名入口，并从 Lead 的目录加载选项。原生会话服务无法解析所需目录时明确报错，不回退写入错误会话。
- 不新增后端服务、工具或数据迁移；保持模型同步、审计与 SDK optional-peer `*` 不变。验证使用真实 CommandUiRuntime、PopupSelectController、原生面板与模型选择器，覆盖注册碰撞、搜索/选择、失败/重试、会话隔离与卸载。
- 本轮仅实现、文档和验证，不自动发布、安装或重启运行中 DSH。

## 16. DSH 0.4 迁移契约（当前）

- **支持边界**：只支持 DSH 0.4；`engines.dsh = "^0.4.0-rc.1"`，Node `^24.22.3 || >=26.13.1`。npm 当前只有 `0.4.0-rc.1`（尚无 `0.4.0-rc.2`）；该范围接纳现有 rc.1 以及未来 rc.2 / 0.4.x，但能力判断仍以实际服务接口为准。
- **成员判定**：先用 `ctx.agents.get(id)` 解析 live Agent（Web RPC 传入的是持久 id），再经 `subagents.rootOf`、`subagents.namesOf().self`、`agentTeams.isEnabled` 判定；`tryMembership`、`listMembers`、`spawnTeammate` 和直接属性回退全部删除。未开启 Team 模式的 root Lead 仍可配置未来队友；普通子代理不在 Team 作用域内。
- **模型同步**：通过官方 `installModelSelection` 使用 `agent.model.current()/select()`，在 `agent/inbox/claimed` 与 `agent/status` 写入下一步选择。删除 `agent/request` 监听与请求级回退；当前步骤和重试保持同一选择。
- **预设运行时**：只使用宿主提供的 `subagents.childSetupVersion === 1` / `registerChildSetup()` 接口。stock DSH 0.4.0-rc.1 缺少该接口；当前由 `dsh-dev-image` 的 `patches/dsh-subagent-child-setup-v1.patch` 在构建时应用到 `@deepseek-ai/dsh-subagent`。启动时在 child 发布前绑定目标预设，冷恢复从 child 自身日志/header 恢复；`agent/created` 仅保留能力缺失时的 fail-closed guard。缺少接口时具体预设拒绝保存/创建，显式“跟随主 Agent”仍可保存。插件仓库不再包含 `patches/`，发布包不再包含补丁；插件也不会在运行时自动应用宿主补丁。
- **会话日志**：使用异步 `session.readEvents()`；预设选择只读取 child 自身后缀，fork 继承的父历史不当作新选择。
- **Client 服务与 UI**：服务依赖使用 0.4 命名空间 `remote:settings` / `remote:agentPresets` / `remote:teamSettings`（以及直接 provider）。模型菜单通过公开 `conversation.input.model.options` 渲染三行，并通过 `openPane({ key, title })` 打开 `conversation.input.model.pane` 的 keyed 详情面板；不再调用 `commandUi.popupFor().open()`，不再覆盖 `conversation.input.model` 单插槽。`/team-preset`、`/team-model`、`/team-effort` 继续使用官方 `popupSelect`。
- **发布与测试**：`dsh.client.inject` 只列 0.4 直接 provider（含 `client-input-trigger`，不含已更名的旧包）；开发依赖全部为 0.4.0-rc.1 包与 React 19。集成测试通过 `DSH_TEST_INSTALL_ROOT` 使用实际安装；CI 与发布工作流在安装 stock DSH 0.4.0-rc.1 后，用 `scripts/apply-dsh-host-patch.mjs` 应用 `dsh-dev-image` 固定提交上的同源补丁，再运行测试。`preset-runtime` 的完整运行时图从该安装加载，以保持 scope 身份一致。
- **兼容数据**：配置字段与已保存的 `scope/defaults/sessions/presetSessions/auditPath` 不变；升级需要 DSH 0.4、重启 Host 并刷新页面。兼容检查以 `engines.dsh` 为唯一边界，`peerDependencies` 仍为 `*` 供包管理器解析，不代表支持 0.2.x。
