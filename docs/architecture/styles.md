# Assistant UI 样式架构

Wanex 保留原生 CSS、CSS Modules 和现有主题变量，沿用 Vite+ 的样式编译链。
组件直接导入模块导出；`ui/cx.ts` 只拼接已解析的类名，不查表、不补全或保留未知名称。
不保留 StyleX、对照实验、全局样式模块注册表或专门维持旧加载顺序的入口。

## 动效

`packages/assistant-ui/scripts/motion-tokens.mjs` 是动效参数的单一来源。
Motion 作为 UI 构建依赖，通过官方 `spring().toString()` 生成 `assets/motion.css`；
浏览器资源构建会生成或校验该文件。常规控件继续使用生成的 CSS 曲线。主题切换图标复用 Motion 运行时的数值弹簧，
连续驱动同一个 SVG 的几何和光点，不通过 React 逐帧更新。不修改 Host CSP。控件与抽屉使用无回弹的弹簧曲线，颜色反馈、淡出和高度展开使用短过渡。
Motion 返回的实际时长与 easing 一起保存，不将输入 duration 误当成最终 CSS 时长。

组件引用语义变量：`--motion-feedback`、`--motion-enter`、`--motion-exit`、
`--motion-disclosure`，以及配对的 `--motion-control/--ease-control` 和
`--motion-panel/--ease-panel`、`--motion-context/--ease-context`。持续加载状态的周期独立于这些交互时长。
CSS spring 是预先采样的曲线；快速反向切换使用浏览器的 transition 接续，
不宣称具备运行时物理弹簧的速度继承。主题图标的运行时弹簧单独拥有数值与取消生命周期；其余控件不因此改用运行时。

主题按钮使用一个16px SVG，保持32px/触屏44px点击区。圆环、切口与旋转共享
一个 MotionValue，八个光点各自由数值弹簧拥有；不可混用直接样式隐藏与 Motion
元素缓存，否则反复切换会丢失光点。采用参考弹簧的原始节奏，不做挂载动画。整页主题过渡使用独立的500ms时长。
系统/应用减少动态、不可见和卸载会停止动画并落到正确状态；仅已接受的主题
驱动形态。独立的 View Transition 图层保留实时 SVG，避免整页旧快照遮挡变形。

Menu、Select、AlertDialog、ScrollArea、Collapsible 与模型 Combobox 统一使用 Base UI，
由 primitive 管理 portal、关闭、键盘及焦点，不添加第二个卸载或焦点管理器。
关闭态停止指针交互；键盘、Escape、焦点恢复和重复操作需用真实浏览器验证。
Base UI 模型搜索的 portal 保持立即 HTML-hidden，只增加入场动画；
设置子表单原有即时取消与焦点语义不为退出动画延迟。
设置内含输入项的 Disclosure 只转动箭头，不动画高度，保证展开后立即 Tab 到字段。
主过程显隐、流式正文、读秒、会话切换不增加布局或逐字动画。
原生滚动与 reader ownership 仍归原有会话模块，动效不成为第二个滚动控制器。

减少动态效果时同时消除动画/过渡的时长和延迟。浏览器验收：
`node apps/desktop/acceptance/motion/inspect.mjs <output-directory>`，使用实际 Host CSP、
生产组件、真实键盘/指针输入，并记录视频、进退场事件与焦点结果。

上下文入口使用 Lunar 月相和既有构成浮层。月相与色带共用 Motion 生成的无回弹曲线
（当前实际时长 650ms）；占用下降时，消息色带短暂分块后收拢，稳定态合为连续色带。
分块纯属装饰，不表示消息条数、删除条数或压缩进度；数值立即显示真实的新数据。
基础数据来自最近带 contextUsage 的已完成 Provider checkpoint。若之后有已激活的压缩摘要，
按同一摘要和保留消息重新估算对话部分，沿用 checkpoint 的系统/工具开销；不会改写历史计费用量。
不增加实时压缩进度推断。
统计组件以 Session 为身份，跨轮更新保留浮层与焦点；切换 Session、改变上下文容量、
首次打开浮层均建立新的视觉基线，不补播历史变化。隐藏页面取消分块，减少动态效果时
直接更新。连续更新使用浏览器 transition 接续，分块效果取消旧实例并释放监听器。
验收入口为 `apps/desktop/acceptance/context-motion/inspect.mjs`，仅运行后台浏览器。
占用条右侧的手动压缩行为见 [手动压缩上下文](manual-context-compaction.md)。

## 规则归属

- `assets/tokens.css` 和 `assets/global.css` 管理主题变量、重置和全局可访问性规则。
- `ui/shell` 管理窗口和主列布局。跨组件布局通过已有的 `data-ui-*` 根节点和布局状态定位。
- 导航、会话、输入框、资源、设置等领域管理自己的外观、交互状态及媒体查询。
- `ui/shared/styles.module.css` 管理复用的图标按钮、操作行、加载和辅助技术样式；页面继续拥有局部尺寸与状态。
- 已有独立组件模块，如 Markdown、模型选择和队列，保持各自边界。

父布局不导入子组件的内部类。需要局部布局或尺寸的共享控件通过明确的 DOM 部位暴露，例如 `data-ui-icon-button`、`data-ui-inline-actions` 和图片预览部位。子组件拥有基础外观，容器只定位公开部位，不猜测或复制 CSS Modules 哈希。组件之间不通过样式模块互相导入，以免带入重复基础规则和隐式层叠依赖。

动态状态优先使用组件已有的语义属性，如工具组状态、差异行种类和能力状态。必要的条件类使用明确的导出和 `cx`，不再将 `is-${任意值}` 交给全局解析器。显示语言不参与类名、组件身份或执行状态身份。

响应式、触控、减少动态效果和透明度回退规则紧邻其拥有者。修改样式时同时检查桌面/窄屏、键盘/触控、明暗主题和中英文。保留原有双光源、原生窗口定位、读者滚动、流式展开和严格 CSP。

## 精确类型与开发流程

`pnpm --filter @wanex/assistant-ui build:browser` 使用 Vite 的 `css.modules.getJSON` 实际导出生成相邻的 `*.module.d.css.ts`。声明只包含真实导出，不提供任意字符串索引；TypeScript 的 `allowArbitraryExtensions` 按 NodeNext 规则解析它们。全局样式入口有单独的副作用声明，不使用 `*.css` 通配类型掩盖模块错误。

`check` 重建并核对浏览器资源与声明，过期、缺失和孤立的声明会使检查失败。生成模式更新声明并移除孤立声明。开发服务器使用同一声明生成规则，CSS 热更新同时更新类名类型；仅颜色等声明值变化不会改写类型文件。

`pnpm test:styles` 通过实际 Vite 构建验证选择器导出（含全局选择器和转义类名），并用 TypeScript 编译验证类型约束。`pnpm proof:renderer-dev` 验证 React 状态保留、CSS 热更新、类型更新和开发 CSP。产品的浏览器夹具及打包 Desktop 验收继续验证真实交互；不能用类型检查替代视觉和实机验收。

## 形态与操作尺寸

字段与菜单行引用 `--radius-control`（14px），内容容器与浮层为 20px，对话输入区与弹窗为 28px。
动作使用独立的 `--radius-action` 胶囊，图标操作使用圆形。
默认控件 36px，工具栏内操作 28px，触屏至少 44px。形状、尺寸和视觉权重分别表达，
不把输入字段、代码、表格或所有按钮统一改成胶囊。禁用文案保持可读。
助手、记忆、群组和 Desktop 连接表单复用这套变量，不复制原型的全局覆盖表。

助手编辑根节点显式占满所属列的可用宽度，不能通过自动外边距按页签内容收缩。
群组内新建助手使用固定的编辑视口：最高 800px，并为窗口上下各预留 24px；普通新建群组
仍按内容确定高度。页签共用相同的标题、内容列与底部操作位置，长表单由原有弹窗滚动，
短表单的操作栏通过表单布局保持在底部。弹窗预留原生滚动条槽，避免内容长短改变列宽。
不测量页签高度、不引入第二个滚动容器，也不使用位置动画掩盖布局跳动。

## 控件聚焦

`assets/global.css` 是公共焦点状态的唯一拥有者。普通原生输入、多行文本、搜索字段和
表单选择器声明 `data-ui-field`；页面继续管理布局与尺寸，不再定义自己的 focus 边框或
光圈。字段聚焦使用 `--color-line-accent` 边框和 `--shadow-field-focus`（贴边 3px 浅色
光圈），鼠标与键盘输入保持一致，不叠加外移 outline。选择器只在 `:focus-visible`
时显示这层反馈，保留控件库的焦点与弹层行为。

带图标的搜索框和历史问题编辑器使用 `data-ui-field-container`，由容器的
`:focus-within` 表达一个整体焦点，内部文本框不再重复画圈。聊天输入区保留自己的容器
反馈。复选框、开关、隐藏/文件输入不声明字段标记。

其他操作使用共享 `--outline-focus` 和零 outline-offset；受裁切的代码/差异查看区允许
向内的轮廓。强制色彩模式使用系统 Highlight 边框和贴边 outline，不能依赖会被系统移除的
box-shadow。样式状态通过真实浏览器中的键盘、指针、明暗主题和强制色彩检查。

助手能力使用私有 `Switch` primitive：原生 checkbox 保留表单、标签、Space 和禁用语义，
视觉滑轨独立绘制，暴露 `role="switch"`。整行标签提供点击区域，键盘焦点和强制色彩有独立
反馈。能力设置采用平铺行，不再叠加 fieldset 卡片背景。粘性操作栏通过
`--assistant-editor-surface` 继承当前编辑器表面；设置页和弹窗分别拥有自己的背景。
弹窗还声明自身底部内边距，操作栏用 `--assistant-editor-bottom-inset` 覆盖到底，
避免滚动中的字段从操作栏下方露出；滚动容器为聚焦字段预留操作栏空间。

## 滚动条

`assets/scrollbars.css` 只统一 Assistant shell 内原生滚动条的外观，不替换滚动容器或保存
滚动位置。Chromium 使用 12px 交互宽度和 3px 透明边界，实际可见滑块为 6px；滚动条底层、
轨道、轨道片段和角落均透明，不绘制方向按钮或阴影。中性灰滑块按浅色/深色分别提供静止、
悬停和拖动颜色。支持 WebKit 伪元素的浏览器把标准 scrollbar 属性恢复为 auto，避免标准属性
覆盖伪元素；其他浏览器使用标准 thin 回退。强制色彩使用系统色。

设置和助手编辑器保留稳定的滚动条占位，避免内容或标签切换时横向跳动。共享固定弹窗以
inset/margin 居中，只做淡入，不用 transform 创建固定定位包含块；这样内嵌弹窗的遮罩可以
覆盖整个视口以及外层滚动条占位，不会在被遮罩的弹窗右侧留下白条。保留原有 Portal、焦点
边界和原生滚动容器。

会话通过 Base UI ScrollArea 保留原有视口、原生滚动与 reader ownership，隐藏重复原生轨道，自定义滑块只复用共享
颜色 token。不要同时显示原生和自定义轨道，也不要为了统一外观增加第二个滚动控制器。

## 助手头像动效

八张原始 SVG 是唯一画稿来源。`scripts/assistant-avatars.mjs` 在浏览器构建时生成可信的
React SVG 部件，并在 check 中校验；不使用用户 SVG、运行时 HTML 注入或重复维护的动画图稿。
外部 CSS Modules 控制整体、眼神和眨眼三个分组，保持原有画稿变换与严格 Host CSP。
眼睛按 `eye-far` / `eye-near` 语义组识别，不依赖颜色或椭圆标签。脸部裁切通过每个
`AssistantAvatar` 的 React `useId` 加前缀，即使同一助手在列表、资料、弹窗同时出现也不共享
DOM ID；切换人物或卸载其他实例不会改变当前裁切。原始 SVG 的几何与配色保持原样。
头像循环独立于控件动效变量：完整交互动作 2.4 秒，工作循环 12 秒，包含停顿和一次轻跳；
所有人物复用批准设计稿的同一套身体、目光与眨眼动作，不另设人物跳跃幅度。

现有操作控件的悬停或键盘焦点触发一次动作；装饰头像不增加焦点或点击动作。
指向重叠头像时只播放当前头像，控件的文字区或键盘焦点播放第一个头像，不同时启动整组。
侧栏成员头像、输入框的当前助手（20px）和菜单选项（24px）均使用实际交互模式。
群组顶栏使用24px头像、2px sheet白边和−8px重叠，只读取当前选中群组的匹配page中
尚未离开的agent成员；缺失或属于其他群组的page不提供头像，不增加读取或猜测来源。
头像选择器的大预览播放一次，尺寸样例和历史消息始终静止。群组只让当前成员响应的
运行中头像循环；批准等待、工具等待、恢复、取消和终态覆盖旧流式阶段，不按助手 ID
全局播放，也不因文本增量重启动画。外部盒子保持固定，不改变读者滚动或布局。

UI 按 document 共享 IntersectionObserver、可见性与减少动态效果监听；最后一个订阅卸载时
释放全部资源。离屏/后台暂停循环并取消一次动作，返回时不重播已取消的动作。
减少动态效果同时用 CSS 和控制器禁用头像动画；没有逐帧 JS 或每个头像的计时器。
实际入口验收为 `apps/desktop/acceptance/lunar/avatar-consumers.mjs`；
`lunar/avatar-motion.mjs` 单独比较八人物的全动作。组件试验页通过不能替代真实入口验证。

2026-11-04 接入 `materials-v2` 七位人物与 `wrap-folds` 珍珠少女。全组统一无眉无嘴、细长
圆头眼睛；人物差异由脸型、朝向、发型与配饰承担。布、毛皮和须发分别通过外轮廓、转面
和局部明暗表达，避免等距毛簇、贯穿亮条和厚重肩部底座。逐人取舍与原作来源保存在
`src/assets/assistant-avatars/SOURCES.md` 和 `manifest.json`；选择器继续只显示简短人物名。

## 群组与助手表单

共享按钮用同一 flex 对齐和 SVG 固定盒子；不要通过图标位移逐项补偿文字基线。
普通多选框保留原生 input、label 与键盘行为，统一 18px / 5px 圆角；布尔设置复用
Switch（包含模型、扩展和记忆），高对比度使用系统色。

群组创建先显示名称和讨论/协作选择，再选择成员；成员较多时显示搜索，筛选不会清除
已选项。侧栏使用最多两个真实成员头像和模式文字，缺少头像证据时使用中性图标。
头像与模型引用仅是有界只读投影，严格传输校验与 Host 执行授权各自保留。
群组输入框由内容自动伸缩至 180px，禁止手动拖拽；助手指令等长文本编辑区由内容与所属视口管理尺寸。
模型提示检查当前实际接收者，配置入口沿用 Settings 导航并保留群组草稿。
规则导入使用成对文件图标，撤销仅恢复尚未被继续编辑的当前导入，保存后清除撤销状态。

验收入口为 `apps/desktop/acceptance/group-polish/inspect.mjs` 和
`scripts/prove-team-desktop.mjs`，分别检查生产 CSP 下的表单交互与真实 Electron 群组流程。


## 选择列表与群组详情

成员选择行之间保留 6px 间隔，不在外层再叠加同色托盘。选中使用
`--color-control-selected` 和原生勾选语义，悬停使用较轻的 `--color-control-hover`；
焦点另有贴边轮廓。权限菜单采用相同的状态区分和 4px 行距，权限说明直接随选项展示，
不通过遮挡其他选项的原生 title 承担说明。

群组详情只列一次成员，在成员行标注协调者或异常状态。添加成员按需展开，保留草稿和
未完成的提交身份，成功后收起；无候选和人数上限分别反馈。项目和群组资料使用同一设置行，
关闭群组通过标题操作菜单和确认对话框执行。已有权限、CAS 与变更所有者保持原有边界。

头像网格使用简短展示名，完整名称保留于预览和可访问名称。窄屏使用三列，避免中文孤字换行。
头像本身是选择器重点，不展示重复的小尺寸样品。选中边框与背景低于人物的视觉权重。
预览只展示头像与名称；作品出处、年份和参考说明保留在素材 manifest 中，不作为选择器副标题。

## 设置页的一致性

通用管理语言、提问建议与后台通知；外观独立管理主题预览与密度。首次打开进入通用，
后续保留当前 Client 的选择；显式配置模型或运行环境仍直达对应页面。设置侧栏按语义
使用不同轮廓：通用滑杆、外观调色板、助手原创标志、模型芯片、技能手册、工具扳手、
定时任务日历、扩展拼图、运行环境设备互联。对话中的模型响应仍使用 Atom。

字段型下拉复用 Base UI Select，模型搜索使用 Base UI Combobox；筛选器使用紧凑的
胶囊形 Select，不新增可见原生下拉或单页焦点规则。开关统一使用 Switch，保留原生
checkbox 的标签、表单与键盘语义。字段使用共享高度与 14px 圆角，短操作为胶囊圆角，
粗指针至少 44px。表单 label 布局规则不能覆盖开关和复选框的横向对齐。

技能范围用一个入口选择个人、已有项目或显式选择其他目录；取消目录选择保留原范围。
空库突出导入，不展示无作用的搜索；搜索无结果仍保留查询框。工具服务器的高级字段
使用轻量 Disclosure 行，展开后才出现字段，不为折叠状态保留空卡片。页面标题共用字体
尺度与内容宽度；模型管理采用托盘行原位展开，编辑时进入表单，保留草稿离开保护与返回焦点。

修改这些页面时运行 UI 测试与 `node scripts/prove-skills-mcp-desktop.mjs`。后者使用隔离
profile 和后台 Electron，检查实际 CSP、下拉键盘焦点、草稿保护、技能导入以及工具资料
预览，并采集明暗主题、中英文和 1440/768/390px 截图。截图需人工检查，不能仅凭测试
通过宣称视觉质量；交互式 OS 验收继续使用专用 runner。

## Lunar presentation (2026-11-13)

See [the design audit](lunar-design-audit.md) for the implemented fidelity matrix,
current acceptance evidence and explicit boundaries. Functional gates alone do not
establish pixel fidelity. The approved HTML remains visual authority.

The approved `wanex-lunar-app.html` and `wanex-lunar-system.html` now define the
presentation vocabulary. `tokens.css` owns Moon/Sand/Jade/Ink palettes independently
of system/light/dark mode, the 768px reading column, 268px sidebar, 8px window frame,
and 6/10/14/20/28px radius scale (plus 2/4px details for code/geometry). Controls and navigation rows use 14px, content
containers and reading sheets 20px, dialogs and composer 28px; actions remain pills.
These values supersede the historical radius numbers above. Keep component-level
ownership: no blanket last-loaded radius override or private library wrapper rules.

The sidebar collapses completely, rather than leaving an icon rail. Archives and
memory scopes are Settings destinations. Memory keeps the existing explicit
assistant, group and project owners; this entry does not invent global memory or
automatic ingestion. Locale changes relabel existing scope options without fetching
again or remounting an edited memory. Browser/terminal tools and conversation
results share one WorkspacePanel with roving keyboard tabs and one panel close
control. Tab closing releases that tool; closing the panel preserves its tabs.

The design's Lucide vocabulary is shared across Settings, composer and process
controls, with Wanex assistant/permission marks preserved. Approved Lunar SVGs
replace bundled portraits; source attribution stays in the existing manifest.
A prototype's simulation, sample statistics and capabilities are never copied as
production facts. Existing authority, immutable previews and draft owners remain.

`apps/desktop/acceptance/lunar/browser.mjs` renders the real app with controlled
fixtures at 1440/768/390px under a strict CSP. `native.mjs` checks real hidden
Electron browser views and PTYs. These do not replace installed functional or
explicit dedicated-runner native chrome acceptance.

The 1923 completion replaces native details and remaining UI Radix dependencies.
Color, radius, font size and duration declarations outside tokens/motion sources
are checked by `test/lunar-tokens.test.ts`. Settings use one heading/tray/row
structure; model rows are accordions, not a second sidebar. Sidebar buckets are
pinned/groups/today/earlier; groups show four by default. Preferences persist
`sendKey`, `showReasoning`, palette and motion through the existing App/Host owner.

Delivered files and actual changes share a result bundle and separate sections in
the reader. Changed files deduplicate only within the same session/folder/path,
retain their exact review owner, and do not count partial summaries as files.
Opening the list does not eagerly read bytes or diffs. Operation details retain
independent authority and bounded output.

Ordinary conversation approvals stay above the composer, without autofocus or
Enter-to-approve; embedded group work keeps its existing local interaction owner.
Multi-question input preserves answers, supports numeric choices outside text
fields and IME, and requires review before submission. Running steps use the
animated moon; model waiting keeps Atom. Terminal process attention owns the red
status; details remain readable in neutral text. No adjacent-call inference is
used to claim that a failed tool recovered.

Code blocks share a dark header/body and grow in the conversation instead of a
second vertical scroll box. Composer controls collapse by container width:
permission text, reasoning selector, then assistant text. Theme View Transitions
expand light and contract dark from the initiating control; rapid reversal,
cleanup, API fallback and reduced motion are covered. Digit rolling uses the
reported formatted value without altering statistics or creating progress.

Responsive layout follows the approved HTML's 1180/860/560px breakpoints. Below
1180px the 420px workbench floats at the right with a scrim; below 860px both
conversation and Settings navigation are vertical left drawers, never horizontal
tabs. Below 560px the frame gap and reading-sheet radius are zero. Appearance
choices use the original auto-fit 140px columns. Drawer Escape closes that layer
first, restores its opener and preserves the selected page; breakpoint changes
cannot leave focus inside an inert navigation region. Prototype comparisons live
in `apps/desktop/acceptance/lunar/responsive.mjs` and inspect both sides of each
breakpoint rather than equating no overflow with design fidelity.


### Lunar editor and control repair (2026-11-14)

`EditorDialog` owns the shared560px modal frame, shell-local portals and return
focus. Settings retain their own draft guards, busy state and save authority. Nested confirmations inherit the editor's
portal. The editor remembers its latest live control so a parent-popup safety
focus after child removal does not override the return target. This is handled
by focus events, never a delayed timer; hidden, disabled and detached controls
are excluded. Provider and assistant errors remain with their form actions or
confirmation, with a sticky action surface inside short editor viewports.
Assistant, provider and schedule editors keep the list behind the modal; inline
assistant creation inside a group remains in that group's existing frame.
`Segmented` owns a single measured thumb, including portal mount and resize;
page code owns its value. Fields use well fill,14px radius, no resting border,
1px inset hover and2px inset accent focus. Switch uses the38×22px accent track.
These values supersede earlier field/switch records in this document.

The composer card and reading column share the768px content width after dock
padding. The aside question is a local card above that dock, not another workspace
tab. It uses the same query and compare-and-set draft owner. Sidebar search and
command search share one modal, mounted outside the ordinary/group composer;
shortcuts preserve IME and nested dialog ownership. See the1936 table in
[lunar-design-audit.md](lunar-design-audit.md) for exact evidence and remaining
contract/visual boundaries.
