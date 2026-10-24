# Workspace 文本编辑：设计审查与目标语义

日期：2026-10-22；验收更新：2026-10-23

状态：2026-10-23 已完成系统访问元数据所有权修正及相关功能测试。
本轮按用户要求不进行 Downloads 实机、安装版 Desktop、付费 Provider 或
全仓 verify 验收；用户负责实机复测。此前失败与验收记录保留用于追溯，
不能用本轮自动化测试声称真实 Downloads 已通过。

## 系统访问元数据修正（当前实现）

- 原生 helper 协议为 4。新生成的文件计划与回执带 `metadataPolicy:
  "platform-v1"`，从同一不可变 changeset / undo receipt 恢复此策略。
  没有此字段的历史计划仍使用原有精确属性语义，不忽略历史字段，也不
  自动改写数据库中的旧事务。Host propose/apply 工具绑定为 revision 4，
  undo/reapply 为 revision 2；底层 apply 工具绑定为 revision 3。
- 新策略不把 `com.apple.macl` 当作文档版本或原文件属性快照。只读检查
  仍验证当前文件是否支持安全替换，但返回的属性证据为空；内容哈希、
  目标存在状态、权限位、自有身份、硬链接/符号链接及当前授权检查保留。
- 新建文件保留系统为新 inode 生成的访问记录，不再要求其与不存在的
  文件的空属性相等。修改已有文件时，原生层用 Darwin `fcopyfile` 的
  xattr 回调仅复制当前源文件的访问记录，并在提交前再次按当前源刷新。
  未持有源访问记录时不启动此复制，避免清除暂存 inode 自带的系统记录。
  不解析/合并私有 macl 格式，不删除目标属性，不扩大 xattr/目录授权。
- 撤销更新使用撤销时当前文件的系统访问记录；删除后的还原创建新 inode，
  恢复内容和记录的权限位，由系统管理新的访问记录，不复活历史访问授权。
  系统访问记录变化不再影响 before/after 恢复判断。属性名枚举使用一次
  有界读取，避免系统增添属性时的 size-query/read 竞态；新策略的读取稳定性
  不依赖 ctime，但仍检查大小、mtime、inode、mode、uid/gid 和链接数。
- 支持边界仍是 macOS/Linux 普通自有文件；尚未实现的用户 xattr、资源叉、
  quarantine 与 ACL 保留继续明确拒绝，没有通过忽略全部元数据扩大支持。
- 原生失败通过结构化帧传递阶段、语义代码、errno 和有界诊断。事务准备
  失败且清理完成时，rolled_back 事务和 attempt 均保留原始失败证据；
  同一执行身份再次调用返回原失败而不重新写入。恢复过程中检查/准备失败
  也持久化原因并保持 recovery_required。提交已开始或清理不确定仍进入原
  有恢复流程，不能声明目标未修改。
- 模型结果只包含安全错误码、阶段、事务引用和局部目标状态；原生诊断不
  进入模型内容或 UI。工具契约新增可选 `diagnostic`，仅 failed 结果保存至工具执行记录 error，
  不进入模型 ToolResult；因此事务建立前的检查失败也保留有界原因。Host
  对未知失败保留诊断并返回安全通用结果；
  对已证明提交前失败使用 `targets_unchanged`，不声称没有目录/暂存副作用。
  UI 新增拒绝访问和提交前保存失败的中英文语义提示，不添加按钮或副标题。

功能覆盖：系统属性出现在新暂存文件上、准备后属性变化、当前源无记录时
保留暂存记录、读取期间仅 ctime 变化、实际内容与权限冲突、创建/读取/
修改/撤销、删除还原、部分提交恢复、恢复检查失败、失败持久化与执行身份
重放，以及模型/UI 的诊断隔离。属性自动出现由独立 fixture 确定性模拟；
不冒充真实受保护目录的 OS 行为验收。

验证记录：workspace 182 个功能测试通过；原生 helper 相关 10 个测试及
CLI 集成 19 个测试通过；Host 相关 127 个测试通过，随后新增的实际工具
链路、既有属性保留和诊断隔离三例定向通过；操作详情 UI 18 例、Runtime 工具契约 28 例通过。
最后诊断传递调整后重跑相关 workspace 43 例。相关类型检查、
浏览器资源生成及严格 Clippy 通过。日志位于 `/tmp/wanex-platform-metadata-*`。
本轮未运行全仓、SDK 消费者或安装版验收，也未重启用户应用、修改生产数据。

## 修正前诊断记录：Downloads 新建文件的根因

会话 `ses_a7751dce-fc47-44e5-8bb6-705c0c7b75cb`，写入轮次
`turn_runtime_bc96e812aa172faa0cd5897a4ab9e6b2`。只读数据库确认：工具
implementation revision 3、Seatbelt provider revision 3；Downloads 授权
确有 read/write/create/remove。不是旧版未重启，也不是只授予读取。
两次创建计划均记录 `baseAttributes: {}` / `targetAttributes: {}`；
事务回滚，文件状态仍 pending，没有进入提交。会话工作目录创建成功。

`captureChangeSetAttributes` 从不存在的目标取得空属性，并将其直接用作
新文件的目标属性。`prepare_exact_temp` 新建暂存文件后调用
`validate_extended`，将实际 `com.apple.macl` 与空属性严格比较。
在这台 macOS 的实际 Downloads 路径，新建暂存文件自动带有
`com.apple.macl`，触发：

`workspace transaction helper failed: io error: workspace transaction temporary access metadata changed`

使用同一原生 helper、同一 Seatbelt policy，在各自独立临时目录做最小
对照，未调用 Provider：

| 目录 | 普通写入 | 本项目事务准备 |
| --- | --- | --- |
| 系统临时目录 | 成功 | 成功 |
| 实际 Downloads 下的独立临时目录 | 成功 | 访问属性比较失败 |

复制 Downloads 的目录 macl（并附同样的 deny-delete ACL）到系统临时
目录仍能准备成功，说明手工 xattr fixture 没有复现受保护路径上的系统
行为。该对照也不能把此行为归结为任意目录的普通 xattr 继承。
诊断目录及文件已清理，未修改既有用户文件；113 份生产/测试源码与
前轮 seal 全部一致。证据：`/tmp/wanex-downloads-control.log`、
`/tmp/wanex-downloads-root-cause.json`；私有诊断脚本：
`/tmp/wanex-downloads-control.mts`。

历史原始底层异常无法从该轮数据库取回：Host 的 mutation-tools 通用
catch 丢弃异常，替换为 `workspace_edit_failed`，事务回滚结算也没有记录
原始失败原因。上面的底层错误来自本轮最小复现，不冒充原聊天保存的
错误日志。这是第二个独立设计缺口，导致 UI 和模型都只能看到通用失败。

截图中的 `/bin/pwd` 是另一个独立问题：程序白名单接受别名 `pwd`，
调用却提供 `/bin/pwd`；ExactWorkspaceProgramPolicy 按原字符串查表而
拒绝。它不是 Downloads 写入失败的底层原因，当前工具声明也未向模型
明确列出允许的程序别名。

此前 Host/安装版属性测试主要覆盖临时目录中已有文件的手工属性保留，
没有覆盖 Downloads 新文件由系统自动产生访问属性。这些测试通过不能
外推为该真实场景通过，前轮交付结论过早。

本地对照实现：OpenCode `packages/core/src/fs-util.ts:127` 使用普通
writeFile；DSH `packages/fs/fs-local/src/fsio.ts:588` 使用暂存文件再
rename/link 发布；ZCode `packages/adapters/src/fs/index.ts` 的 atomicWrite
同样采用暂存后 rename。这些已检查的写入路径均没有 macl 全字节相等
检查，不能因此推断它们保留所有平台属性或不受系统权限约束。

修正方向应先重新界定系统管理属性与应用冲突证据的边界；尚不存在的
文件没有旧 macl 可保留，不能将系统对新文件生成的访问记录当作修改
冲突。不能通过批量删除 macl、扩大授权或忽略所有文件属性来掩盖问题。

## 先前实现契约（macl 冻结语义已被上文取代）

- `ChangeSetIntent` / `FileChangeIntent` 仅表达模型输入；`edits` 不进入持久化
  可执行 changeset。`materializeChangeSet` 严格校验基线、唯一匹配和重叠，
  一次生成完整旧/新内容。`WorkspaceRuntime.prepareChangeSet` 同时供直接
  调用和审批提案使用，持久化 `intentSha256`，重放先验证身份并取回原计划。
  摘要规范化片段属性顺序，同义 JSON 不因 `oldText/newText` 字段顺序不同
  产生新的编辑身份；编辑数组顺序仍属于明确输入的一部分。
- 更新/删除接受 `baseSha256`，不再强制模型回传 `baseText`。同时传入文本
  和哈希必须一致。局部编辑采用 `edits: [{oldText, newText}]`；所有片段在
  同一原文中定位，不模糊匹配、不自动重基。整体更新使用 `targetText`。
- Host 读取上限 4 MiB，输出窗口 64 KiB。`startLine` / `lineCount` 为一基
  行范围；模型接口不再接受 `offsetBytes`。分页（含超长行）原样传回
  `nextCursor` 为 `cursor`，与 `startLine` 互斥。续读标记绑定规范路径摘要
  和完整文件哈希，不是授权；每次仍检查当前权限。文件变化要求重新读取。
  所有窗口的哈希来自完整有界快照；输出包含实际范围、截断和半行状态。
  `nextStartLine` 在半行截断时为空，避免跳过长行剩余内容。
- Native filesystem 用一个打开句柄读取，并检查前后设备/inode、大小、mtime、
  ctime 与当前路径；Workspace 端额外验证端口元数据。UTF-8 严格解码，保留
  BOM，不改变 CRLF 或末尾换行；截断不会生成替换字符。检测到变化明确失败，
  没有自动循环读取或对任意外部原地写入的隔离承诺。
- 单次 Host 模型输入最多 32 文件、1 MiB；物化后每侧文件最多 4 MiB、
  每个根的 changeset 旧/新内容共 8 MiB。跨根按原有语义独立、依次执行，
  8 MiB 不是整个跨根调用的累计容量承诺。小 patch 不能绕过单根后端预算。
  局部替换一次拼接，避免重复整文件复制。
- POSIX 普通 mode 冻结在不可变 changeset 的 `baseMode/targetMode`，实际
  回执保留 `beforeMode/afterMode`。这些证据通过既有 JSON 存储与 codec
  往返；恢复由事务绑定的 changeset 或 undo-source receipt 重建属性计划，
  不读取当下磁盘来猜历史权限。无需新表或改动 schema 28。
- Native helper 协议升级到 3，旧 helper 会被拒绝，不能忽略新增属性检查。
  普通权限及执行位保留；新建文件使用 0600；临时文件始终先以 0600 创建。
  更新、删除恢复和撤销都保留已记录的 mode，后续 chmod 会阻止旧计划。
- macOS Seatbelt 在同一个根同时具有 write/create 时，允许普通文件的
  `file-write-mode`，供临时文件恢复权限使用；不授予目录 chmod、owner、
  ACL 修改能力。恢复访问属性仅允许同一 write/create 根内普通事务暂存文件
  `.wanex-<digest>-<ordinal>.tmp` 的 `com.apple.macl` 写入；现有目标、目录、
  授权外文件、其他 xattr 和缺少任一效果的根均不获得该权限。
  execution provider revision 升为 3，旧冻结绑定不能静默使用新策略。
- 当前属性适配支持 macOS/Linux 普通单硬链接、自有 uid/gid、无特殊权限位、
  无其他用户 xattr/ACL 的文件。macOS 的 `com.apple.macl`（最多 4 KiB）
  由只读 native inspection 批量采集，作为不透明 hex 冻结在
  `baseAttributes/targetAttributes` 和 `beforeAttributes/afterAttributes`。
  准备、提交、撤销、删除还原和崩溃恢复都核对原属性；临时文件写回并验证
  完全一致后才替换。属性变化使旧计划失效，不从当前磁盘猜历史属性。
  元数据不暴露给模型 review/undo/reapply 工具（包括嵌套事务回执），不允许模型输入。
  `com.apple.provenance` 由系统管理；用户标签、资源叉、隔离属性、ACL 等
  尚不支持，仍明确拒绝，不能宣称已支持所有扩展属性。
  Windows/其他未实现属性适配的平台会明确拒绝替换，不能据 macOS 验收宣称
  它们已支持。历史删除记录若没有属性证据，自动撤销会拒绝恢复，而不是猜测原权限。
- 保留同根跨进程锁，新增按目标所在真实父目录与文件名定位的跨根锁。
  多目标按统一顺序获取；常见不区分大小写的平台合并大小写锁键；同批别名
  目标拒绝。锁位于目标父目录 `.wanex/locks/targets`，不删除被其他进程
  可能等待的锁文件；工具禁止编辑保留的锁目录。普通外部编辑器不参与这些锁。
- 提交前在目标锁内检查整批文件，属性不支持会在暂存前拒绝。helper 提前
  退出时可用新 helper 校验并清理精确归属的暂存文件；提交已开始则保持
  原有未知结果/恢复流程，不自动重放工具。
- 混合事务的 no-op 内容由冻结目标（删除为不存在）重建，不再读取恢复时
  的文件。撤销只校验实际修改的文件，不覆盖或阻塞后来对 no-op 文件的编辑。错误不再把缺少基线当作外部冲突；工具 failed 与 applied 分开。
  UI 使用中英文语义错误码，并把拟替换片段与完整文件 diff 分开展示。
- 全仓边界审计还发现 `workspace/tools.ts` 原有的直接 `realpath` 调用；
  已改为通过授权 ExecutionScope 解析已有根，授权范围之外继续由既有
  Host access coordinator 管理，未添加审计豁免。


## 2026-10-23 用户复测补充

实际只读聊天记录证明：第一次 hash + snippet 参数正确，失败来自
`com.apple.macl` 被整体 xattr 拒绝规则拦截。第二次调用把修改后的全文
同时放入 `baseText/targetText`，与旧哈希不符；该校验仍必须拒绝，不能
通过接受矛盾基线修复。此错误现在明确建议只传读取所得哈希和编辑意图。
原错误不能靠补全文解决，也不应指导模型用 Python 绕过属性保留。

后续两个失败是读取（不是修改）调用：`offsetBytes=1700/1690` 落在中文
UTF-8 字符内部；这次记录没有真实越界。旧 UI 没有映射后台原因，显示了
通用失败。现在以 app-owned 中英文语义代码显示原因，并识别旧记录的
确切诊断文本，不泄露任意后台错误。新增读取使用行范围和版本绑定续读标记。

本地源码对照：

- OpenCode `packages/opencode/src/tool/read.ts:32`：offset/limit 为一基行号/
  行数，流式解码；长行按字符截断，50 KiB 输出上限。
- DSH `packages/fs/tool-fs/src/read.ts:84`：一基行号和行数；
  `read-render.ts` 在解码后的文本上构建窗口。行号超出末尾仍会明确报错。
- ZCode `apps/zcode-cli/packages/contracts/src/tools/read.ts:72` 和
  `core/src/tool/handlers/read-text.ts`：行号读取；越界返回文件总行数提醒。

三者都没有让模型填写 UTF-8 字节位置。Wanex 保留大文件有界、完整哈希、
BOM/CRLF 和长行可续读要求，因此使用行号 + 不透明续读标记，而非让模型
计算编码长度，也不靠静默调整到邻近字符来掩盖错误。

只读属性采集每批一个受授权 helper，不创建锁、暂存文件或目录；可用于
只读提案 scope。实际提交仍使用已有事务/锁。隔离 Task 在进入 apply
阶段前完成内容和属性准备，保证 apply 期间取消仍有原来的持久回滚记录。

补充验证记录：

- 本轮 `pnpm verify` 完整退出 0，末尾为 `wanex verify passed`，日志
  `/tmp/wanex-macl-verify-accepted.log`。Runtime 626（1 项原有跳过）、
  Host 536、Workspace 171、Storage 100、Assistant 150、App 156、UI 628、
  Desktop 226、Server 57、TUI 143 及其他 TypeScript 包通过；Rust 213、
  fmt、严格 Clippy、Eval 64/64、打包 Server/Workspace、SDK 31 份 API
  报告、4 个外部消费者、安装版 TUI 和 SDK 确定性检查通过。模型输出属性
  过滤的最终源码补充检查见下；该日志不代表独立 Desktop 全旅程或依赖
  安全审计通过。
- 真实 Host + macOS Seatbelt：带访问属性的中文文件只读提案、局部编辑、
  模型 review 不泄露属性、撤销通过；真实沙箱 11 项通过，包含逐项权限、
  临时文件之外/目录/其他属性/授权外路径的拒绝。
- 中文/emoji/BOM/CRLF/长行续读、文件变更/跨文件游标/格式错误，以及
  旧聊天诊断映射通过。原通用 UI 测试遍历全部 notice 的中英文和严重性。
- 实际 Host CSP 的六组浏览器检查通过，证据
  `/tmp/wanex-macl-detail-browser/evidence.json`。
- 第一轮全量 gate 在 core planner 的无属性测试夹具上失败；缺少历史属性
  的删除恢复限制应归 WorkspaceRuntime，而非纯文本 planner。已移动到
  实际恢复入口，新增真实删除回执缺失属性时禁止猜测恢复的测试，原纯
  planner 断言保持不变；定向 29 项通过。失败日志保留为
  `/tmp/wanex-macl-verify.log`。
- 更早定向总集发现隔离 Task 取消时未进入事务；采集归回准备阶段后，
  原回滚断言及属性 Host 回归 3 项通过。未删断言或增加截止时间。
- 第二轮全量 gate 的功能测试通过后，严格 Clippy 拒绝测试模块之后追加
  函数以及 `chunks_exact(2)` 的旧写法。已调整函数位置并使用
  `as_chunks::<2>()`，没有 lint 豁免；独立严格 Clippy 通过。失败日志：
  `/tmp/wanex-macl-verify-final.log`；修正验证：
  `/tmp/wanex-macl-clippy-final.log`。
- 最终 gate 启动后补充了模型输出的属性过滤，修改在 Host 全套测试开始前
  完成。最终 Host 类型检查、真实 Host 属性编辑/撤销回归，以及执行边界、
  工作区卫生和公共契约审计另行通过，分别记录在
  `/tmp/wanex-macl-model-evidence-check.log`、
  `/tmp/wanex-macl-model-evidence-test.log` 和
  `/tmp/wanex-macl-model-evidence-audits.log`。因此不称该次 gate 为从启动前
  即完全冻结的运行；各修改的最终检查覆盖单独记录。
- `/tmp/wanex-macl-source-seal.json` 记录 113 份新旧改动源文件；新增修正
  之外的旧改动保持原 hash，原 seal 也保留。完整 gate 后 113 份全部匹配，
  `git diff --check` 通过。
- 完整 verify 之后串行运行 `pnpm proof:desktop`。安装到独立临时目录的
  macOS arm64 应用完成 `relaunch-chat`：双目录原生访问属性 fixture、
  仅哈希全文替换、局部替换、权限切换、review、撤销/重应用、外部冲突和
  重载均通过。每次原有文件内容断言同时检查精确 `com.apple.macl`；保留
  原始断言、请求数量检查及期限。此结论依据驱动在 `relaunch-chat` 的
  运行结果、回执、Provider 账本检查全部返回后才进入下一步的顺序。
  临时成功回执随后由原驱动清理，没有另存该回执或冒充整套成功回执。
  随后的 `relaunch-remote-assistant` 重现既有
  `Remote Assistant proof timed out: chat location control`：当前产品有意
  在已有对话中隐藏该入口，旧驱动仍寻找它。本次未修改该产品行为或放宽
  无关远程隔离/授权检查，整个 Desktop 命令退出 1。失败报告记录 7 次
  已授权的 relaunch 请求，不能宣称完成 46 次全旅程请求。日志：
  `/tmp/wanex-macl-desktop-proof.log`；报告副本：
  `/tmp/wanex-macl-desktop-report.json`。
- 本轮没有变更依赖，也没有重新运行独立依赖审计；下文已有的 JavaScript
  Hono 传递依赖审计失败仍未解决，不能由功能门禁推导安全审计通过。

不得复用下文旧版验收宣称本次已通过。

## 目标与边界

用户要求修改文件时，应能理解将修改什么、是否完成、失败原因与下一步。
小范围修改不应要求模型重复生成完整原文和新文。减少模型传输不能以
静默覆盖其他改动、丢失文件属性、漂移审批内容或破坏恢复证据为代价。

设计分别回答：

1. 模型依据的是哪个文件版本，以及读取内容是否与版本一致。
2. 修改意图是否明确，是否存在多处匹配或重叠修改。
3. 哪些内容和属性将被修改，哪些必须保留。
4. 谁有权执行，权限撤销和恢复如何处理。
5. 什么已发生、什么未发生、什么尚不确定。
6. 模型上下文、本地内存、磁盘、历史与预览各自是否有界。

单文件原子替换、合作写入者之间的串行化、多个文件的可恢复提交，
以及所有外部程序参与的隔离，是不同保证。不能合称为“原子事务”
并暗示它们全部成立。普通本地文件系统没有统一可移植的内容 CAS 系统调用。

## 参考实现的实际证据

以下是本地检出的源码，不是对所有发布版本的概括。

| 项目 | 已核实行为 | 取舍 |
| --- | --- | --- |
| Codex | `apply-patch/src/file_update.rs` 接收上下文片段，系统读取全文生成修改，保留未修改上下文行的原始内容与终止符；`seek_sequence.rs` 有宽松匹配 | 借鉴局部意图与字节保留，不直接引入所有模糊匹配；patch 语法本身不提供全局事务保证 |
| OpenCode | `packages/core/src/tool/edit.ts` 提供旧、新片段和明确的多处匹配错误；`file-mutation.ts` 在进程内锁下比较字节再写入 | 局部输入、冲突分类值得采用；进程锁不等于跨进程或外部编辑器隔离 |
| ZCode | `handlers/edit.ts` 检查读取状态、修订信息，写入携带 `expectedRevision`；输入是局部片段，内部仍读取全文 | 区分模型输入与文件处理；接口存在 expectedRevision 不足以证明底层强 CAS |
| dsh | `fs-observation-policy` 按会话保存观察版本；编辑使用该版本和唯一片段匹配；读取支持范围 | 版本由系统产生；内存 WeakMap 不能直接满足 Wanex 的持久恢复要求；移除策略插件后的保证不同 |
| OpenHanako | 编辑接入 Pi SDK；文件历史有内容哈希、压缩、合并与容量策略 | 历史资源预算可参考；后台采集或合并的历史不能替代执行前冻结的事务证据 |
| Proma | `pi-agent-adapter.ts` 接入 Pi 的 read/edit/write，并包装权限；UI 独立汇总文件变更 | 工具实现与呈现分开；本地没有 SDK 实现，不能推断它的并发正确性 |

OpenHanako 与 Proma 的 Pi 集成不是两套独立编辑算法的验证。
参考源码位于 `/Users/asuna/workspace/study/` 下相应项目。

## 已确认的问题与证据级别

### 1. 模型接口与执行语义不一致

`apps/assistant-host/src/workspace/mutation-tools.ts` 将 `baseText`、
`baseSha256` 声明为可选；`packages/workspace/src/changesets/planner.ts`
却在更新或删除缺少原文时返回 `missing_base`，归入 conflicted。

2026-10-22 19:25 的实际调用记录中，第一次传入哈希等于当时文件哈希，
未传原文而失败；第二次保持哈希与目标内容不变，补上原文后成功。
这不是外部修改造成的冲突。

定向调用 planner 还确认：正确 `baseText` 加错误 `baseSha256` 会进入
成功计划，因为该分支仅检查 `current === baseText`。二者同时提供时
应先验证一致性，不能隐式忽略其中一个条件。

### 2. 读取结果不能保证是同一版本的内容

`packages/workspace/src/tools/read-tool.ts` 先取得大小，再多次调用
`readRange`，没有验证这些块属于同一稳定读取。
`packages/runtime/src/execution/native-filesystem.ts` 每次范围读取重新打开路径。

调用真实 Read tool、替换其文件系统端口的确定性实验：

- 文件 A 为 64 KiB 的 `a` 加 64 KiB 的 `b`。
- 文件 B 为 64 KiB 的 `c` 加 64 KiB 的 `d`。
- 第一块来自 A，第二块来自 B。
- 工具返回 succeeded，哈希既不等于 A，也不等于 B。

这证明端口允许的读取交错可产生混合版本结果；本实验没有声称已在用户
文件上观察到这种交错。单个打开句柄能固定目录项替换的目标，但也不能
单独防止其他进程对同一 inode 原地写入。

### 3. 文本边界与编码处理不正确

同一 Read tool 的内存实验：

- `ab中cd` 截留 4 字节，返回 `ab�`。
- 字节 `c3 28` 不是合法 UTF-8，仍返回 succeeded 和 `�(`。

截断不可制造原文件不存在的字符。有效编码检测和输出截断必须分别处理。
不能把渲染时替换字符后的字符串当作原始文件基线。

### 4. 原生替换未保留普通文件权限

在两个自动清理的私有临时目录中，运行现有本地
`target/debug/wanex-system-service --workspace-transaction` 的 prepare/commit：

| 原权限 | 修改后权限 | 内容修改 |
| --- | --- | --- |
| 0755 | 0644 | 成功 |
| 0600 | 0644 | 成功 |

没有重新编译该二进制；实验对应本机现有构建。
源码 `crates/system-service/src/workspace_transaction.rs:prepare_exact_temp`
以默认创建权限生成临时文件，随后替换目标，没有复制原权限。
因此编辑脚本可能丢失执行位，私有文件可能放宽读取权限。
此实验未验证 ACL、扩展属性、所有者或 Windows 行为，不能据此推断其结果。

### 5. 根目录锁不能独立覆盖重叠授权

`crates/system-service/src/workspace_lock.rs` 按根目录选择锁。
私有临时目录实验确认：

- 第一位父目录写入者取得锁后，同根第二位写入者阻塞。
- 其子目录的写入者仍能取得另一把锁。

同根跨进程串行化确实存在，应保留这一事实。问题是不同合法根可能指向
重叠目标，不能仅凭 root/grant ID 不同就认为写入互不影响。
此实验验证锁域不同，没有制造或证明实际文件内容丢失。

### 6. 部分恢复回执依赖恢复时的磁盘内容

`transactionFiles` 排除 before/after 相同的文件；
`packages/workspace/src/transaction/receipt.ts:rebuildTransactionReceipt`
对不在持久化文件计划里的项目重新读取磁盘。

对同一冻结 changeset 和同一事务快照，仅改变模拟 reader 的返回值，
恢复出的 no-op 文件 before/after 内容与哈希随之变化。
这是历史回执漂移的确定性复现，不是完整进程崩溃实验，也不等同于
已证明该分支会覆盖外部改动。

### 7. 大小限制不形成完整编辑契约

Assistant 当前读取上限为 256 KiB，最多输出前 64 KiB，没有范围参数。
编辑参数默认按路径、旧全文、新全文累计限制 1 MiB。
因此“能读取”和“能构造合法完整修改”没有衔接。

改为局部输入后，必须另外限制物化后的内容、备份和协议帧大小；
不能让很小的 patch 绕过后端文件处理预算。

## 推荐的目标设计

### A. 区分编辑意图、冻结计划、执行回执

- **编辑意图**：模型表达版本条件和改动。局部修改使用旧、新片段；
  新建和明确整体重写使用新全文；删除使用存在性与版本条件。
- **冻结计划**：Workspace 解析真实授权目标，读取和核验稳定内容，
  生成精确旧、新内容及应保留的属性。以固定操作身份持久化一次。
- **执行回执**：记录实际应用、无变化、已拒绝、部分完成或需要恢复，
  来源是冻结证据和真实执行观察。

三个对象可以在现有包内实现，不要求新增通用框架。现有 changeset、
存储字段和原生协议若不能准确表达这些语义，应修订，不以“保持 schema
不变”为本次设计正确性的前提。实现仍按协议、原生服务、存储、Workspace、
Host、UI 的依赖顺序推进。

### B. 可靠读取与版本依据

范围读取返回实际范围、截断状态和对应稳定版本。内容与哈希必须来自
同一个受控读取过程；检测到读中变化应重试有限次数或明确失败，不返回
看似有效的混合结果。预算内文件可先建立有界快照再投影范围。

版本是系统产生的比较条件，不是授权凭据。复用已有哈希和持久化来源，
无需先引入全局可变“最近读过”缓存。若增加 opaque read reference，必须
明确来源、目标、生命周期、重启解析和失效行为。

仅用 mtime、仅持有打开句柄、仅比较大小，都不能宣称证明任意原地写入
场景下的读取隔离。需要按实际执行后端能力定义保证和检测策略。

### C. 局部编辑与过期版本

默认确定性唯一匹配。同文件多项编辑基于同一版本定位，拒绝重叠和歧义，
再一次生成目标内容。保留未修改字节，明确编码、BOM、换行和末尾换行语义。

整体覆盖、删除、已批准计划采用严格版本条件。局部修改若发现文件其他
位置已变化，初版也先返回 stale；模型可重新读取相关上下文并创建新操作，
已确认零修改且原权限仍有效时无需重复询问用户。

以后可评估对局部修改进行明确的重新定位，但它必须生成新版本上的新计划。
不能把“片段还能找到”当作整份审批或语义上下文仍有效的证明，不能静默
替换已批准计划的基线。这个选择需要根据真实冲突频率与任务需求评估，
不是认为所有工具都应永远拒绝无关行变化。

### D. 原生写入与文件身份

合作写入者应按真实重叠目标协调，而非仅按授权根字符串分组。
多个目标按稳定顺序获取锁，避免死锁；路径别名、大小写和目录身份变化
必须纳入解析与校验。目录锁可作为优化，不能成为唯一正确性依据。

默认保留已有普通权限和执行位；创建新文件采用明确的权限策略。
特殊权限位、ACL、所有者、扩展属性、符号链接和硬链接分别定义支持范围，
不能通过简单复制 mode 就宣称解决所有平台属性问题。

提交前再次验证目标。文件系统不支持强条件替换时，要如实记录外部并发
保证的边界；增加一次 stat 或把 rename 命名为 CAS 都不会消除竞争窗口。
需要绝对写入隔离的任务应使用受控副本或独占执行环境，不能靠 UI 文案承诺。

### E. 审批、幂等、恢复和撤销

审批绑定冻结计划。重试先解析持久化操作身份，不能再次根据当前文件物化
同一个已执行计划。提交后的取消或应答丢失不能自动重跑工具。

no-op 项也必须有固定的观察证据；无须对它执行写入，但不能在恢复时
凭当前磁盘内容重写它的历史。结果未知应保留未知，不制造成功或零副作用。

撤销依据实际已应用计划，检测后续变化；属性恢复也需纳入语义。
多个文件可能发生可恢复的部分提交，跨根更不应假定全局原子性。
权限撤销、来源/接收会话的权限上限、恢复所有权继续独立检查。

### F. 资源与历史

分别设置模型输出、读取窗口、单文件、整批物化内容、临时文件、历史和
预览预算。局部编辑减少模型成本，本地处理仍可能与文件大小成正比。

小文件可有界内联保存；大文件若需改为不可变内容引用，应同时设计
完整性校验、事务/审批/撤销引用的保留、垃圾回收及权限，不直接复用
可能被清理的 UI 预览缓存。是否引入内容存储，由实际容量目标和测量决定。

超限不自动转为无保护 shell 覆盖。能力不足应明确失败或走专用处理路径。

### G. 呈现与错误

参数缺失或矛盾、版本变化、匹配失败、歧义、超限、权限失败、部分完成、
恢复待处理分别表达。工具调用完成不等于文件应用成功。

操作历史保留每次尝试；最终产物展示已应用结果。不能仅按同名路径合并
独立操作，也不能把历史失败表示为当前文件仍冲突。

## 必须通过的场景矩阵

| 场景 | 预期行为 |
| --- | --- |
| 正确版本，不回传旧全文 | 系统构造基线并完成修改 |
| 同时提供的文本与哈希矛盾 | 参数错误；进入文件变更前拒绝 |
| 分块读取中替换或原地修改文件 | 不发布混合内容/版本；明确重试或失败 |
| 中文跨截断边界、非法 UTF-8、BOM、CRLF、无末尾换行 | 有效输出与明确编码策略；未修改部分不漂移 |
| 目标片段不存在、多处出现、多个编辑重叠 | 明确拒绝，不猜位置 |
| 新建时别人已创建、删除时版本变化 | 不覆盖或删除新对象 |
| 只读到文件一部分 | 可编辑明确范围；不能把截断内容当全文覆盖 |
| 授权后等待期间版本变化 | 原计划不静默变形；重新计划或返回 stale |
| 同根、父子根、路径别名、多会话并发 | 同一真实目标在合作写入者间得到协调 |
| 0755、0600、ACL、扩展属性、链接、路径替换 | 按明确的平台策略保留或拒绝，不静默改变 |
| 计划持久化前后、临时文件准备后、单文件提交后、应答前崩溃 | 恢复只使用冻结证据；不重复应用 |
| no-op 与实际改动混合，之后有外部编辑 | 历史回执不因恢复时磁盘变化而漂移 |
| 提交前取消、提交中取消、提交完成后取消 | 准确区分未修改、部分/未知、已完成 |
| 同一幂等键重复调用、相同内容的不同操作 | 不混淆重放与独立操作 |
| 撤销前有人修改内容或属性 | 不覆盖后续修改；给出真实可恢复结果 |
| 小 patch 指向大文件、批量文件、空间不足、长时间预览 | 预算生效、失败副作用分类准确、UI不全量渲染 |
| 重启、权限撤销、不同来源/接收会话 | 来源与实时授权检查仍成立 |

## 实施与验收顺序

1. 将上述复现整理为会在旧实现失败的回归测试；冻结目标保证与不保证的范围。
2. 修正读取一致性/编码、原生属性与目标协调，并补齐所需下层契约。
3. 实现编辑意图到冻结计划的转换，修正 no-op 证据与恢复生命周期。
4. 接入范围读取、局部编辑和一致的 Host 工具声明、错误分类及 UI。
5. 在真实临时文件系统和安装版链路验证审批、撤销、恢复、权限与容量。

初始审查使用内存端口与 macOS 私有临时目录实验；实现阶段新增确定性
回归和真实 native helper 测试。首轮定向验证 103 项通过，native CLI
事务 5 项通过；新增属性/审批测试及标准门禁的分段结果见下节。
没有修改用户 Downloads 文件或运行中的应用数据库，没有付费
Provider 请求、提交或推送。旧验收和本次单平台检查不能替代跨平台验收。

## 前一版验收记录（本次补充修正前）

- 最终重新从头执行 `pnpm verify`，单次完整退出 0，日志末尾为
  `wanex verify passed`：`/tmp/wanex-text-edit-verify-final.log`。
  Runtime 625（1 项原有跳过）、Host 530、Workspace 163、Storage 100、
  Assistant 150、App 156、UI 628、Desktop 226、Server 57、TUI 143 及其余
  TypeScript 包均通过；Rust 212、fmt、严格 Clippy、Eval 64/64、打包
  Server/Workspace、SDK 31 份 API 报告、4 个外部消费者、安装版 TUI 和
  SDK 确定性检查通过。`pnpm verify` 不含独立的 Desktop 图形全旅程和
  依赖安全审计，不能据此宣称这两项通过。以下保留早期分段与失败证据。
- 早期 TypeScript 包通过结果：Runtime 624（1 项原有跳过）、Host 530、
  Workspace 163、Storage 100、Assistant 150、App 156、UI 628、Desktop 226、
  Server 57、TUI 143，其余包亦通过。完整调用最后停在 TUI 的三个旧
  `commandCount: 86` 断言；当前已有 Surface 契约为 87，修正精确计数后
  单独重跑 TUI 全套通过。未改生产命令或放宽数量检查。
  证据：`/tmp/wanex-text-edit-verify-tui-fixture.log`、
  `/tmp/wanex-text-edit-tui.log`。
- 当时未修改已通过的生产源码；后续通过 `createVerifySteps('all')` 顺序执行
  TypeScript 包测试之后的全部原有步骤，未修改脚本、断言或超时。这是
  早期分段门禁记录，当时尚无 `pnpm verify` 单次退出 0 的结果。
  Rust 212 项、fmt、严格 Clippy、Eval 64/64、打包 Server/Workspace、
  SDK 31 份报告/4 个外部消费者、安装版 TUI 与 SDK 确定性检查全部通过。
  日志：`/tmp/wanex-text-edit-verify-remaining.log`。
- 独立 Host 验证通过：读取约 360 KiB 文件的第 40001 行，使用完整快照
  哈希和不足 512 字节的局部编辑参数完成修改，验证未修改前缀及 CRLF。
  日志：`/tmp/wanex-text-edit-host-window.log`。
- 重放属性顺序回归通过：在外部已经改动文件之后，同一操作把片段对象
  字段顺序调换，仍取回原操作，既不重物化也不再次写入。
  日志：`/tmp/wanex-text-edit-replay.log`。
- 两条远程 Server 完整旅程通过，覆盖审批重启、文件修改、review、撤销、
  重应用和重生成。旧测试的“审批不含目录”断言与已存在的完整目录呈现
  冲突，现改为核对精确 canonical 目录；普通 transcript 的内部路径不泄露
  断言仍保留。未改变包内既有 30 秒测试期限。最初从仓库根直接运行命令
  未加载包配置，触发 Vitest 默认 5 秒超时；按原包配置执行后通过。
  日志：`/tmp/wanex-text-edit-server.log`。
- Desktop 安装验收的既有双目录 fixture 分别使用仅哈希的全文替换和局部
  片段替换，不回传 `baseText`；保留原有文件结果、请求数量和超时检查。
  首轮驱动无条件点击已打开的过程入口，将其关闭；改为先检查展开状态。
  次轮驱动仍寻找当前 UI 已移除的嵌套元数据入口；改为核对实际工具成功
  状态、空目录零条目、两组 Applied 结果及精确旧/新行。原有文件读写、
  审批、权限、review、撤销/重应用、外部冲突和重载检查继续保留，没有
  强制点击或放宽期限。两次失败日志分别为
  `/tmp/wanex-text-edit-desktop-disclosure-fixture.log`、
  `/tmp/wanex-text-edit-desktop-proof.log`。
  第三次在旧主界面文件夹定位停止：文件夹现位于权限弹层的管理页，驱动
  改为实际进入该页检查空列表/授权名称/精确数量/访问级别，再用两次 Escape
  返回和关闭；权限模式改用弹层触发器点击，完全访问经过既有勾选确认。
  对应失败日志 `/tmp/wanex-text-edit-desktop-proof-final.log` 保留。
  后续真实写入暴露了 Seatbelt 集成问题：inspect 成功，但 prepare 在
  为临时文件设置原 mode 时被 OS 拒绝，第一根返回 failed、第二根
  not_attempted。诊断日志 `/tmp/wanex-text-edit-desktop-internal-diagnostic.log`
  中记录 `WorkspaceTransactionHelperError` 与 prepare 栈；这是本次
  新增权限保留与原沙箱策略缺少配套的实现问题，不能归因于 UI 驱动。
  已按上述同根 write/create 普通文件范围补齐 mode 规则，升级 provider
  revision；临时调试代码已移除。新增真实 OS 测试验证四种效果组合、
  授权外文件及目录的拒绝行为；两份 Seatbelt 测试共 10 项通过。
  日志：`/tmp/wanex-text-edit-seatbelt.log`。修正后 Runtime 全套 625 项通过，
  1 项原有跳过；类型检查通过。对应日志为
  `/tmp/wanex-text-edit-runtime-final.log`、
  `/tmp/wanex-text-edit-runtime-check-final.log`。
  安装版重验又纠正了三处旧驱动预期：用真实 `code` 与相邻计数节点分别
  核对文件名和 `+1`；权限名称使用当前 View only / Edit workspace；
  外部编辑导致撤销冲突后，重载详情须精确核对两组状态为
  conflicted / applied，而非仍断言两组 applied。原始 diff 单元格、
  文件结果、权限、撤销/重应用、冲突、重载、请求数量和期限检查均保留。
  对应失败记录保留在
  `/tmp/wanex-text-edit-desktop-proof-final-candidate2.log`、
  `/tmp/wanex-text-edit-desktop-proof-final-candidate3.log`。
  最后一次安装版运行已通过整个 relaunch-chat 文件编辑旅程：仅哈希更新、
  局部更新、审批、review、撤销/重应用、外部冲突和重载均完成。
  总流程随后在未改动的远程聊天验收处停止：旧驱动要求在已有对话中点击
  chat location control，但当前产品有意仅在空白对话显示该入口。
  `shell/app.tsx` 的现有条件和 renderer 测试明确要求对话开始后移除
  composerContext；本次不为通过无关检查而改动该产品行为或放宽远程
  隔离/授权断言。因此不宣称完整 Desktop 验收通过，也不宣称完成 46 次
  授权请求；失败回执记录 7 次已授权的 relaunch Provider 请求。
  日志：`/tmp/wanex-text-edit-desktop-proof-final-candidate4.log`；回执：
  `target/distribution/desktop/desktop-report.json`。
- macOS 真实 xattr/ACL 拒绝测试 2 项通过，并核对原文件内容与属性没有
  改变：`/tmp/wanex-text-edit-attributes.log`。ACL 初始夹具误用数字 uid，
  Darwin `chmod` 无法解析；已改用当前用户名。加载该旧夹具的失败门禁
  留存在 `/tmp/wanex-text-edit-verify-acl-fixture.log`，不作为验收结果。
- 操作详情真实 Host CSP 浏览器检查 6 组通过（明暗主题 × 1440/390/320px），
  覆盖中英文切换、读者位置、命令错误、失败编辑计划与撤销授权后的清理。
  日志：`/tmp/wanex-text-edit-details.log`。该检查使用既有详情夹具；新增
  `text_edits` 分支另外由 Host 投影与 UI 渲染测试验证，不冒充浏览器全覆盖。
- Rust 依赖审计通过：`/tmp/wanex-text-edit-security-rust.log`。
  JavaScript 依赖审计未通过：既有 MCP SDK 的传递依赖 Hono 4.13.7
  命中中危公告 GHSA-5r4p-p66f-jhc7（`serveStatic` 路径二次解码，修复版
  >=4.13.11）。本次未修改 manifest/lockfile，没有添加忽略或豁免；功能门禁
  不代表该项已解决。日志：`/tmp/wanex-text-edit-security-js.log`。

上次 native helper 协议为 2；本次补充修正升级为 3、工具实现声明也已更新。运行中的旧开发实例
应在本次工作完成后正常退出并重新启动，加载配套 Host 与 helper；不要在
未完成执行中替换单侧版本。本次没有代为关闭用户正在使用的应用。
