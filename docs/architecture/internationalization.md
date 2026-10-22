# 中英国际化方案

状态：1837首期中英国际化已完成并验证。更新日期：2026-10-18。
1833修复操作提示与语义边界，1835建立基础，1837完成其余第一方界面、原生
菜单/自有选择器文案、TUI/CLI人类可读输出，并开放语言切换。结果见1838完成记录。

## 现状与范围

初始审计时没有翻译资源、语言上下文或语言设置。现已使用本地资源、独立
语言上下文及可选RendererPreferences.language，缺省等同system；已有偏好
对象不强行补字段。语言选择沿用既有偏好owner和用户/profile作用域，不新增
进程全局配置；切换到另一Host/profile时，采用该作用域的偏好和当前设备语言。

- Web/Desktop：设置 → 外观 → 语言，可选“跟随系统”“简体中文”“English”。
- 全屏TUI：F9打开语言选择；行式TUI：`language system|en|zh-CN`。
- CLI：`wanex --human --language zh-CN help`；默认JSON输出保持原有契约。
- TUI显式启动覆盖只影响本次调用，直到用户成功保存新的语言选择；随后采用
  既有owner发布的偏好。保存失败不伪装成功，旧刷新结果不能覆盖新选择。

首期为简体中文zh-CN和英语en，选择器显示“简体中文”“English”“跟随系统”。
范围覆盖第一方Web/Desktop界面、原生菜单/对话框、TUI/CLI面向人的提示与帮助。
技术日志、结构化JSON、命令/选项标识、协议字段不翻译。第三方工具自定义描述
与模型生成内容属于内容，不承诺随界面语言翻译。

用户消息、模型回复、过程原文、代码、命令、文件内容/名称/路径、diff、Provider
与模型标识原样保留。界面语言与期望AI回复的语言是独立偏好；不能切换界面
语言就修改系统提示或重新执行会话。

## 技术与所有权

使用i18next与react-i18next，复数/插值沿用成熟库，日期/数字采用Intl。两种
语言随应用打包，不依赖翻译CDN或后端在线服务，不放宽CSP。已锁定经依赖审计
的版本并通过包体门禁。1835固定i18next26.4.2/react-i18next17.0.15，
满足发布时间策略，不加入minimumReleaseAgeExclude豁免。

- 应用拥有自己的资源：Assistant共享纯common/activity资源；UI在src/i18n
  拥有operations、conversation、permissions、settings、workflows、commands、
  controls、changes、shell资源。Desktop原生/产品和TUI的全屏/行式各自拥有资源。
- Desktop通过Assistant UI的纯localization导出复用语言解析，不新增直接
  Desktop→Assistant依赖；TUI通过现有Assistant依赖复用纯资源，不导入React。
  CLI有独立轻量i18next实例/资源，不因帮助文案增加Assistant依赖。无新通用包。
- 不新增通用国际化包或Kernel locale字段。只共享确有需求的应用语义代码/
  术语；共享纯数据放现有Assistant应用边界，不放Runtime/Storage。
- Host提供安全的语义代码和参数，Renderer决定文案与语言，不靠匹配英文
  来翻译。模型需要的工具修正说明与用户提示分开。
- 沿用应用UI preference的读写/验证/持久化owner，增加language:
  system | zh-CN | en，不属于Session执行绑定、权限或模型配置。旧偏好
  无此字段时默认system。国际化不改变SQLite结构，不要求新profile或重置数据；
  这不代表支持此前其他开发阶段产生的不兼容数据库结构。
- system在客户端解析：Desktop设备语言、Web navigator.languages、终端locale。
  远端Host机器语言不能覆盖客户端。沿用UI偏好的用户/profile作用域；新增
  多用户入口前必须验证偏好隔离，不能把不同用户语言写成全局Host设置。
- zh-CN/zh-Hans/zh-SG及未指定脚本的zh匹配zh-CN，en及英语地区变体匹配en。
  明确zh-Hant不是已支持的繁体中文，继续匹配下一语言，最终回退en；用户
  可以主动选择简体中文，不宣称支持额外语言。
- 每个渲染根有独立i18n实例/provider，初始化时语言与资源一起就绪，更新
  根的lang。document.lang由拥有整页的启动入口更新，嵌入根不得互相覆盖；
  当前生产入口同步活动界面与自有原生菜单的展示语言。禁止全局可变单例
  跨Host请求/窗口串语言；原生同步IPC只接收校验后的en/zh-CN，不写执行权限。

## 展示与执行边界

1835建立语言偏好校验、可信Config读写、失败回滚和首批只读详情；1837完成
导航/对话/输入框/队列/权限/恢复/操作/设置/模型服务商/工作流/群组/资源/
可访问名称，以及原生自有控件和终端第一方提示。不通过替换DOM文本实现翻译。

资源同步就绪，每个根/终端会话/原生owner有独立实例，无在线加载、全局检测器
或可变单例。嵌入组件缺少provider时使用自己的英语实例，不继承另一窗口语言。
Web使用navigator.languages及languagechange，Desktop使用设备语言候选，TUI/
CLI使用客户端LC_ALL、LC_MESSAGES、LANG。远端Host的操作系统语言不参与选择。

Host只提供可信第一方语义代码/参数，不匹配英文翻译。展示补充必须核对
implementation、Session/Turn/source/call/name、状态和原始证据指纹。1864将
静态动作语义与受保护结果分开：身份和证据核对通过后，内置动作名称及已有
详情能力不因详情权限失效而丢失；结果参数和审阅内容仍在读取前后检查冻结
上限及当前权限。详情能力不代表当前有权读取，详情接口保持独立授权检查。
对已分页的会话按每批最多64项顺序补充语义，优先当前审阅，覆盖后续工具；
单批失败不影响其余批次，响应只能绑定本批的精确引用及最后出现的原始条目。
只用已捕获记录，不重读目标文件、执行工具或重新准备资源。未知、自定义或
身份/状态/证据不匹配的记录不猜测语义。缺少详情权限时只保留静态动作信息。
详情标签按明确blockIndex映射，保留原始块、revision和绑定；恢复/批准还核对
对应execution/kind/revision。显示语言不改变任何授权决定。

第一方校验错误和状态使用显式代码；自定义命令、扩展、MCP描述与原始技术
诊断保留原文。内置命令必须验证来源/信任/handler后才本地化，ID相同的插件
不能冒充内置命令。生成的默认对话标题有独立标记，用户同名标题不被误翻译。

原生菜单的自有label及文件夹选择器的title/button随界面切换；Finder、钥匙串、
系统对话框内部按钮等OS自有文案仍由OS语言控制，不宣称可以全部替换。

语言不进入详情懒加载或Resource delivery的identity/effect依赖。语言切换复用
provider实例与子树，不重置展开、焦点或原文，不重放工具/模型。阅读位置验收
以可见内容锚点为准：字体和行高变化时浏览器可调整scrollTop保持锚点，不能
把滚动数值的微调误判为自动跟随；同时验证后续流式追加不拉回底部。

App保持同一Client、订阅、流式缓冲、组件树和计时器。语言只触发展示重渲染；
详情/批准行使用稳定位置，不用翻译后的label/value作key。桌面语言同步只更新
展示；TUI保留终端控制字符过滤、宽度计算和输入命令，不改变解析标识。

## 文案标准

信：只陈述已知事实，不把失败等同于没有副作用，不把参数错误说成用户没授权。
达：先说结果/影响，再说必要下一步，不要求理解grantId、captured evidence或
Metadata。雅：简洁、克制、自然，避免逐词硬译、责备、夸张承诺和无用红色警告。

| 场景 | 简体中文 | English |
| --- | --- | --- |
| 对话文件夹列表为空 | 当前对话未添加文件夹。 | No folders have been added to this conversation. |
| 目录内容为空 | 此目录为空。 | This directory is empty. |
| 执行前目录参数错误 | 未能确定要修改的目录，本次调用未修改文件。 | Could not determine which directory to change. No files were changed by this call. |
| 目录访问不可用 | 目前无法访问此目录，请检查文件夹访问设置。 | This directory is not accessible. Check its access settings. |
| 结果不确定 | 无法确认此次操作的结果。请先检查恢复信息，再决定是否重试。 | The result of this operation is uncertain. Review recovery before trying again. |
| 已停止 | 操作已停止，已执行的更改可能仍需检查。 | This operation was stopped. Changes already made may need review. |
| 摘要之外无更多详情 | 不额外提示，只展示摘要。 | Show the summary without an extra notice. |
| 已知详情不可用 | 此操作的详细结果暂不可用。 | Details for this operation are unavailable. |
| 重新加载详情按钮 | 重新加载详情 | Reload details |
| 恢复审阅按钮 | 检查恢复信息 | Review recovery |

术语：Conversation=对话，Workspace=工作区，Working directory=工作目录，
Folder=文件夹，Access=访问权限，Read only=只读，Workspace editing=工作区内修改，
Full access=完全访问权限，Stop=停止，Retry=重试，Resume=继续，Recovery=恢复。
“操作摘要”不是“技术详情”，简单数量/完成状态不称为元数据。Review按对象
写为“查看更改”“检查恢复信息”，不机械统一成含糊动词。

使用稳定语义key，例如operations.targetDirectoryInvalid，不拿英文句子当key。
风险/权限/恢复文案须中英文逐条人工对照，附触发条件与行为后果。未知副作用
场景严禁“未修改任何内容”“可安全重试”。

## 格式、安全与流式行为

翻译完整句子，不拼“数量+名词”处理复数，交给i18next count规则。typed keys
加资源/参数校验，逻辑消息键双语齐全；复数后缀遵循各语言规则，检查有效分支
及占位符集合，不机械要求全部物理键相同。

保留既有时间戳，用Intl.DateTimeFormat显示，语言与时区分开。沿用准确起止
时间及1Hz显示更新，切换语言不重置读秒；数字用Intl.NumberFormat。中文例如
“2分29秒”，英语“2m 29s”；总回复耗时不能误写成纯思考耗时。

翻译按普通文本渲染；富文本只用受控组件插值，禁止把翻译/文件名/错误串当HTML。
终端继续过滤控制字符，不引入远程资源或动态代码求值。

语言切换不得重挂Timeline、改变Session/operation/detailRef或重置展开、草稿、
焦点、上滚位置、权限选择与资源授权。不把译文放进懒加载的identity/evidence key：
只能重渲染，不能再次调用工具或模型。aria名称、tooltip、按钮、dialog和原生
窗口标题一同翻译；流式读秒不能变成每秒重复的读屏播报。

工具行采用渐进展开：已知富详情、多目标或存在额外元数据时提供默认折叠
入口，单项元数据也不再直接摊开。没有可展示内容且没有详情能力时不显示
空开关。只按可信语义代码消除重复执行状态，不比较译文或过滤第三方原文。
有详情入口时，在内部完整展示已捕获的目标文本，不推测或补造绝对路径。
展开状态由读者选择；语言变化、追加工具和执行完成不覆盖已有选择。
失败/等待/恢复状态保留在摘要行，批准和恢复仍使用各自独立交互owner。
详情失败使用本地化提示及只读重试；触屏重试目标为44px。没有新增工具协议
字段、逐工具UI设置或通用JSON查看器。
详情缓存签名包含与语言无关的语义投影；受保护参数消失时，即使文件夹快照
尚未变化，也立即清除旧正文并重新校验。译文和locale不进入缓存签名。

## 实施与验收

1. A：文案/语义审计，建立字符串清单、术语表与风险文案对照表，优先权限/
   恢复/重试/操作详情。1833先完成操作提示，1837补齐其余文案与语义展示。
2. B：基础与完整Assistant UI，接入库/独立provider、本地双语资源、偏好验证/
   持久化、系统语言解析、语言设置；迁移导航/对话/操作/设置/工作流/Provider/
   error/a11y和第一方投影文案，不翻译用户数据。
3. C：Desktop原生与TUI/CLI，按应用所有权接入菜单/选择器/提示/帮助。Web与
   远端使用客户端语言，JSON/日志和执行契约保持语言无关。
4. D：质量门禁与交付，资源/占位符/复数检查、第一方硬编码审计、中英浏览器/
   桌面真实验收、完整verify和依赖/包体审计。1837已完成上述首期交付。

验收覆盖语言选择与重启、旧偏好默认、远端/多窗口隔离、中英光暗主题与
320/390/1440宽度、长文件名/错误/按钮/菜单不溢出、读屏名称；流式中切换语言
而读秒/上滚/展开/草稿不变，详情不重复读取，工具/模型不重放，继承权限冻结/
撤权/恢复和副作用防重保留原断言。

发布缺失翻译受控回退英语，但开发/CI对缺键/参数错配失败，不把原始key漏到
界面。保留英文测试配置，增加中文配置；核心行为用语义定位和稳定data属性，
文案仍精确验证两种语言，不能删英文断言来让中文通过。

最终验收（macOS arm64，2026-10-18）：

- `1837-verify-closure.log`完整通过：Host394、Assistant145、UI471、Desktop196、
  TUI143、CLI31、Rust212、Eval64、SDK31份报告及4个外部消费者；安装Server/
  TUI和确定性审计通过。Runtime583通过并保留原有1项skip，未新增跳过。
- 原有串行安装版桌面验收通过：46次授权的本地夹具请求，截图非空、无遗留
  自有进程；所有英文断言/时限保留。此前远端语言夹具失败已记录，未隐藏。
- 独立安装版双语验收通过：en/zh-CN/system、中文重启恢复、原生复制菜单、
  自有选择器文案及服务器表单，Provider请求为0，隔离凭据通过既有owner移除。
- 六组真实Host CSP浏览器验收通过：光暗主题×320/390/1440，144张截图。
  每组仅1次订阅、1次对应清理、1次显式详情读取、4次偏好更新，没有额外
  快照读取/工具/模型/资源准备；阅读锚点移动0px，读秒7→8秒且同一计时器。
- JS生产/全量依赖审计及Rust审计通过；2264项封存源码/契约、238项原生源码、
  原有桌面驱动和受保护v7/CSS-E哈希一致。未放宽CSP、依赖年龄或包体门禁。

复现入口：`packages/assistant-ui/acceptance/bilingual/README.md`及
`apps/desktop/scripts/proof-bilingual.mjs`。完整日志、失败修正和边界见
[1838完成记录](/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/1838-complete-bilingual-interface-completion.md)。

## 官方参考

- [i18next TypeScript](https://www.i18next.com/overview/typescript)：类型化资源与键。
- [i18next Plurals](https://www.i18next.com/translation-function/plurals)：count/复数规则。
- [i18next Formatting](https://www.i18next.com/translation-function/formatting)：Intl格式化。
- [react-i18next Instance](https://react.i18next.com/latest/i18next-instance)：实例与React绑定。
