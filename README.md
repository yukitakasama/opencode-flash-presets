# opencode-flash-presets

面向 **OpenCode v2（opencode2）** 的独立 Flash 效率插件：两套提示预设、设置工作台、OpenCode 原生全局上下文管理、只读计划阶段、可选的验收交付门、Windows x64 随包 Bash 与本地效率/验收面板。

它不是 [dsh-flash-presets](https://github.com/LarryE135/dsh-flash-presets) 的替换或改名版：原项目保持原样；本包独立构建、独立版本、独立存储。旧 DSH 会话、旧预设 ID、设置文件不会自动迁移。

> **v0.1.1 修复了 v0.1.0 真机验收发现的缺陷**：TUI 返回导航/工作区路径/洞察入口、`fl_bash` 权限请求与工具输出 schema、计划模式跨插件实例热生效及 RPC JSON 序列化、统计证据跨实例读取。已在本机真实 **opencode2 v2.6.7**（Windows）隔离环境验证：两个预设在 TUI 可用且能打开/切换/返回；`fl_bash` 真实执行；计划阶段真实 `write` 被宿主权限钩子拒绝、批准后允许；交付门真实 `verify.ps1` 失败后自动回灌并修复通过；统计和验收证据在重启后保留。Desktop 1.1.1 `--plugin-index` 已识别本 GUI 为 contract 1.22 Dev On 并注册 `flash-presets.flash-insights` 面板；真实窗口交互由用户验收。详见 [验证记录](docs/验证记录.md)。

## 安装（GitHub Release，已实测）

仓库：https://github.com/yukitakasama/opencode-flash-presets ，GPL-3.0-or-later 许可；版本标签 `v0.1.1`。

> 说明：OpenCode 2.6.7 的 `opencode2 plugin add github:…` 在本机安装该 Git 包时触发上游 `git dep preparation failed`（npm 的 git 依赖准备阶段把参数交给了 opencode CLI）。因此下面给出已用真实 opencode2 验证的 Release 手动安装方式，不把失败的一行命令当作安装说明。

### Windows PowerShell

1. 下载 [Release tarball](https://github.com/yukitakasama/opencode-flash-presets/releases/download/v0.1.1/opencode-flash-presets-0.1.1.tgz) 并解压到固定目录，再安装该包自己的运行时依赖（不拉取宿主 SDK 副本）：

```powershell
$plugin = "$env:LOCALAPPDATA\opencode\plugins\opencode-flash-presets"
New-Item -ItemType Directory -Force $plugin | Out-Null
$tgz = "$env:TEMP\opencode-flash-presets-0.1.1.tgz"
Invoke-WebRequest -Uri "https://github.com/yukitakasama/opencode-flash-presets/releases/download/v0.1.1/opencode-flash-presets-0.1.1.tgz" -OutFile $tgz
tar -xzf $tgz -C $plugin --strip-components=1
npm install --prefix $plugin --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund
```

2. 编辑 OpenCode 的全局用户配置。Windows 本机通常是 `C:\Users\你的用户名\.config\opencode\opencode.json`（也可用 `OPENCODE_CONFIG_DIR` 指定的目录）；若已有 `opencode.jsonc` 请优先保留已有内容，把本插件路径加入 `plugins`：

```jsonc
{
  "plugins": [
    "C:/Users/你的用户名/AppData/Local/opencode/plugins/opencode-flash-presets"
  ]
}
```

路径使用正斜杠或正确转义的 JSON 反斜杠，指向解压后含 `package.json`、`dist/`、`vendor/` 的目录。不要指向其中的 `dist/server.js` 文件或单独复制出的 JS。

3. 完全退出当前 OpenCode（包括后台服务）再重新打开 `opencode2`；已有会话窗口需重开。插件会在打开会话时加载。
4. 在 OpenCode 自己的代理选择器里选择 **精简·混合 v3.5（lean-v3.5）** 或 **精简·混合 v3.5 balance**。插件不强制改默认代理。

### macOS / Linux

同样从 Release 下载并解压 `opencode-flash-presets-0.1.1.tgz` 到固定目录，在该目录运行 `npm install --prefix <目录> --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund`，再用绝对目录把插件加入 `opencode.jsonc`。这些平台不注册 `fl-bash`；Server/TUI 仍可使用。当前自动验收只覆盖 Windows x64。

### 更新与卸载

- 更新：下载新版本 Release，解压覆盖到同一目录后重新运行上面的 `npm install --prefix ...` 命令，并完全重启 OpenCode。
- 卸载：从 `plugins` 移除该路径并重启；然后可删除该目录。若此前修改过原生压缩/工具输出设置，先用设置页或 `node dist/cli-config.js restore` 恢复。卸载插件不会自动还原已经写入 OpenCode 的字段。
- 已用 Release 解压副本、仅生产依赖的隔离安装验证：真实 opencode2 2.6.7 加载两个 Flash 代理，`getSettings` 返回插件默认值。未使用、也未修改你当前真实会话的配置或设置。


## 入口与包结构

| 入口 | 作用 |
| --- | --- |
| 根导出 / `./server` → dist/server.js | Server 插件：代理、钩子、fl-bash 工具、RPC 与统计 |
| `./rpc` → dist/rpc.js | Rpc.define 契约、事件名与方法类型 |
| `./tui` → dist/tui.js | 终端内路由与交互命令 |
| `./gui-experimental` → gui/plugin.toml | OpenCode Desktop 实验性 GUI（契约 1.22） |
| `opencode-flash-presets-config` | 独立的原生配置状态/设置/恢复 CLI |

## 两个预设

| Agent ID | 名称 | 差别 |
| --- | --- | --- |
| flash-lean-v3-5 | 精简·混合 v3.5（lean-v3.5） | 预算优先、先探测、最小交付、合并验收、工具效率、安全与受阻处理，13 条 |
| flash-lean-v3-5-balance | 精简·混合 v3.5 balance | 正确性、范围、工具纪律、受阻处理四条底线，无早停/轮次限制 |

提示词从上游 MIT 文本改写，见 presets/ 与 NOTICE；已去掉 run_code/cua_run_code/exit_plan_mode 等 DSH 指令，不声称在 DSH 上测得的 Token/耗时数字适用于 OpenCode。

## 设置（插件自有，持久、热生效）

`ctx.storage` 的 settings.v1 是唯一权威；TUI/GUI 只是客户端。优先级：环境锁定 > 已保存面板值 > ctx.options.features > 包默认。

| 功能 | 默认 | 说明 |
| --- | --- | --- |
| planMode.enabled | true | 允许 light/assess 只读计划叠加 |
| planMode.defaultMode | off | 只初始化尚未选择档位的 Flash 会话；后续尊重会话显式选择 |
| deliveryGate.enabled | false | 见下方安全警示 |
| deliveryGate.maxRepairRounds | 2（0–5） | 失败后合成修复输入的最大次数 |
| deliveryGate.timeoutMs | 600000（1000–3600000） | 超时杀进程树 |
| flBash.enabled | Windows x64 为 true，否则 false | 环境/平台锁定；非 x64 不会注册 |
| flBash.preferOverNativeShell | true | 仅在 Flash 请求中隐藏原生 shell，其他代理不受影响 |
| flBash.timeoutMs | 120000（1000–600000） | 单次工具调用可覆盖 |
| telemetry.enabled | true | 仅本地聚合，不发模型请求 |

环境变量只读锁定：OCFLASH_PLAN_MODE=off|light|assess、OCFLASH_DELIVERY_GATE=0|1、OCFLASH_FL_BASH=0|1、OCFLASH_TELEMETRY=0|1。无效值忽略；锁定字段拒绝 RPC 修改。

RPC id flash-presets，方法：getSettings、updateFeatures、resetSettings、getContextConfig、updateContextConfig、restoreContextConfig、getPlanMode、setPlanMode、approvePlan、getInsights、runGateNow。事件：settingsChanged、contextChanged、planChanged、insightsChanged。HTTP 端点由 OpenCode 提供（POST /api/rpc/flash-presets/<method>，body 为 {"input":…}）。

## 原生全局上下文配置（不是每预设独立压缩）

OpenCode 2.6.7 的自动压缩与工具输出上限是服务器级原生配置，公开插件 API 没有按预设修改的入口。因此这里不复制 DSH 的双行滑块，也不在插件存储另造一套数值，而是管理全局用户 opencode.json(c)：

| 写入的原生字段 | 界面操作 |
| --- | --- |
| compaction.buffer | 输入已用阈值 10%–95% → 写 (100−阈值)% 的剩余空间；非百分比/原生 token buffer 显示为不可由本页换算 |
| compaction.keep.tokens | 保留最近 Token 0–500,000，可清除继承 |
| compaction.auto / compaction.background | 原生开关，可清除继承 |
| tool_output.max_bytes / max_lines | 可选原生上限，可清除继承 |

实际开始压缩由 OpenCode 按模型窗口、保留量与 buffer 计算；更高优先级项目/策略配置覆盖全局值。界面会显示来源警告。原生工具输出裁剪对称保留首尾并落盘，不等于 DSH 的 8192/4096/1024 字符非对称裁剪。

安全写入：jsonc-parser 精确编辑保留注释和无关字段；写前锁与哈希比对、临时文件原子替换；首次接管前保存基线（位于配置目录 flash-presets-config-baseline.json）。之后任何受管字段被外部改过都会报告 conflict 并拒绝覆盖/恢复。恢复只回滚仍等于插件上次写入值的字段。JSON 损坏、无权限、并发锁超时都返回错误而非半写入。OpenCode 的 config observer 观察 compaction/tool_output，写盘后通常热加载；RPC 的 reloadPending=true 表示已写盘待宿主应用，不是已确认运行时生效。

CLI：

```console
node dist/cli-config.js status --config-dir C:/path/to/opencode-config --json
node dist/cli-config.js set --config-dir C:/path/to/opencode-config --threshold 25 --keep 20000 --auto on --tool-bytes 8192
node dist/cli-config.js restore --config-dir C:/path/to/opencode-config
```

也可用环境 OPENCODE_CONFIG_DIR / XDG_CONFIG_HOME 定位；显式 OPENCODE_CONFIG 只给警告，不假设可安全编辑。卸载插件后仍可用生成的 CLI 恢复原值。

## 计划模式

选择 Flash 预设后：

- /flash-plan light：只读调研并提交可执行计划，等待批准。
- /flash-plan assess：先回答可行性、难度、取舍并可用原生 question 澄清，确认方向后提交计划。
- /flash-plan off：退出插件计划叠加，不碰原生 Plan 与手动 /plan。
- /flash-plan approve：用户确认后切回执行态，并追加一条有说明的 synthetic 继续请求；取消不继续。

Server 的 context 钩子只给 Flash 计划会话追加协议；permission.evaluate 在计划态拒绝 action=edit，保留读取/搜索/提问。边界与原生 OpenCode Plan 相同：不是 OS 级只读，任意 shell/fl_bash 仍可能写文件。未移植 DSH 的 Max/条件自动批准/超时评审卡。若模型未完成一轮计划不能批准。

## 自动交付门

默认关闭。启用后仅 Flash 根会话在空闲钩子运行工作区常规文件 verify.ps1（Windows 优先）或 verify.sh；绕过符号链接/越界；固定超时与输出上限；失败只回灌退出码和有界日志尾部，最多 maxRepairRounds 次合成修复请求；通过/耗尽/用户下一轮重置状态；后台任务未结束不运行；计划态不运行。runGateNow 可由用户主动验收。

**安全**：脚本由插件进程在 Server 用户权限下直接启动，不经过模型工具审批，不是 DSH 沙箱。仅在信任该仓库脚本时开启。使用清理后的环境，但仍能执行脚本自身的操作。交付门不是不可绕过安全边界。

## Windows x64 fl-bash 与后台任务

随包 vendor/win32-x64/flash-sh.exe 为上游 fl-bash 1.1.7，2.5 MiB 左右，保持原字节与许可证。启动前校验 SHA-256，从只读哈希副本执行。仅 Windows x64 注册以下工具并且只在 Flash 会话可见：fl_bash（command、workdir、timeoutMs、run_in_background）、fl_job_list、fl_job_output（字符 offset 增量读取，128KiB 有界缓存）、fl_job_kill。

每次启动前调用 OpenCode ctx.permission.assert(action=shell, resources=[command])，沿用会话/代理规则和用户审批。后台任务 ID 为 flj_*，不跨 Server 重启存活，unload 杀自己的进程树；输出/超时清理尽力通过 taskkill /T /F。原生 shell 仅在启用且 preferOverNativeShell 时对两个 Flash 代理隐藏；不阻止直接 PowerShell 或外部脚本。

**安全边界**：没有移植 DSH 的系统沙箱、命令只读分类器、敏感路径审批规则、待命池或零弹窗承诺。用户可能在 OpenCode 中看到 shell 审批提示；环境清洗移除常见凭据变量但不是完整秘密隔离。非 Windows x64 不注册并显示平台锁定。

## 效率与验收证据

Server 仅订阅公开事件和公开工具钩子：session.step.ended 的 Token（input/output/reasoning/cache.read/cache.write）、工具开始/结束耗时与错误、compaction 完成/失败、后台任务数、交付门记录。统计从插件启动后累计，重启从插件存储恢复；最多保留 100 个会话并受容量裁剪。关闭 telemetry 后停止新增，不影响对话。不发额外模型调用、不重跑命令、不读取 DSH 或 OpenCode 日志/数据库。

验收证据明确分开：模型结束回复只标 modelFinished，不等于通过；只有插件交付门/手动验收或观察到受管 verify 命令 exit 0 才 verified。失败/超时记入尝试。证据只存命令名/退出码/时间/有限元数据，不把完整对话日志上传；交付门需要回灌的有界尾日志在内存/证据中。统计不包含 DSH 的 PTC 子调用或截断重读估计，因为公开事件不足以可靠证明。

## TUI 与 Desktop GUI

- TUI：`/flash-presets` 打开概览路由（按 `q` 或 `Esc` 返回原路由）；`/flash-settings` 打开交互菜单修改插件设置（开关、数值校验、环境锁反馈）；`/flash-context` 修改原生全局字段与恢复（数值输入在提交时校验）；`/flash-insights` 打开效率与验收页（会话中读取该会话，否则显示未绑定提示）；`/flash-plan …` 切换/确认计划；`/flash-verify` 主动验收。TUI 使用主机 Dialogs/Routes/Toasts，已通过 opencode2 自带渲染器实际跑通路由、设置开关与原生阈值写入。
- Desktop GUI：gui/plugin.toml 声明契约 1.22，能力仅 server-rpc。AddSettingsPage 提供“预设与自动化 / 全局上下文 / 效率与验收”页与滑块，原生 compaction 更新仅在 slider committed 时发出；AddPanel 为会话提供 Flash 效率与验收面板。状态全部经 RPC 读取 Server，GUI 不直接写配置、不保存第二份设置。已用实际 Desktop 1.1.1 的 `--plugin-index --plugin-dir <本仓库>/gui` 验证插件成功加载并注册面板；AddSettingsPage 的注册不抛错但该诊断不列出设置页。真实窗口中的布局、控件事件与 RPC 交互由用户做最终验收，实验 API 可能变动，不把它视为已完成全部交互验收。Server/TUI/CLI 不依赖 GUI。

## 验证

`npm run verify`：TypeScript 零错误、esbuild 构建、node:test。测试覆盖设置默认/范围/环境锁/优先级/原型安全、JSONC 注释保留/映射/继承/冲突/恢复、计划状态机、统计零分母与真假证据、交付门回退与预算、环境清洗、真实随包 exe 的 Unicode/退出码/超时/后台任务与真实 verify.sh 通过。

另已在隔离临时配置、临时数据目录和临时工作区对真实 opencode2 2.6.7 手工烟测（未写用户真实配置）：Server 成功加载、/api/agent 列出两个 Flash 代理与提示、真实 RPC 读取默认与非法补丁拒绝、更新/重置与重启后持久化、context RPC 写入 buffer=75%/keep=20000/max_bytes=8192 保留注释与插件配置并能恢复。使用本地可控的 OpenAI-compatible mock 模型（仅测试夹具，不随包发行）实际走宿主工具管线验证了 `fl_bash`、计划权限、批准后继续、交付门失败回灌与通过、工具/Token/证据统计及重启恢复。Desktop GUI 真实窗口交互由用户验收；详见 docs/验证记录.md。

## 已知边界与后续

- 已推送公开 GitHub 仓库并发布 v0.1.1 Release（修复 v0.1.0 真机缺陷）；npm registry 发布未做，Desktop 真实窗口布局/交互由用户最终验收。直接 `opencode2 plugin add github:…` 在本机 2.6.7 因上游 Git 依赖准备失败，当前请使用上面的 Release 手动安装。
- 不保证与未来 OpenCode 版本兼容；当前目标 2.6.7。Schema/RPC 不兼容时 Server 返回明确错误，TUI 显示提示，但无跨大版本迁移承诺。
- 不移植 DSH 的沙箱、Max 计划自动批准、旧会话别名、PTC 并发补丁或前缀缓存内部改写。
- 本包以 **GPL-3.0-or-later** 发布（GNU General Public License v3，或你选择的任何更高版本），全文见 LICENSE；随包 fl-bash 二进制和上游改写提示词的原 MIT 许可与声明继续保留，见 vendor/win32-x64 与 NOTICE。GPL 允许商业使用与再分发，但分发修改版或组合作品时须遵守 GPL 的源码提供与同许可要求。
