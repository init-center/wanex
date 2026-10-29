# Assistant UI 样式架构

Wanex 保留原生 CSS、CSS Modules 和现有主题变量，沿用 Vite+ 的样式编译链。
组件直接导入模块导出；`ui/cx.ts` 只拼接已解析的类名，不查表、不补全或保留未知名称。
不保留 StyleX、对照实验、全局样式模块注册表或专门维持旧加载顺序的入口。

## 动效

`packages/assistant-ui/scripts/motion-tokens.mjs` 是动效参数的单一来源。
Motion 作为 UI 构建依赖，通过官方 `spring().toString()` 生成 `assets/motion.css`；
浏览器资源构建会生成或校验该文件。浏览器不加载 Motion 的运行时代码，不注入样式，
不修改 Host CSP。控件与抽屉使用无回弹的弹簧曲线，颜色反馈、淡出和高度展开使用短过渡。
Motion 返回的实际时长与 easing 一起保存，不将输入 duration 误当成最终 CSS 时长。

组件引用语义变量：`--motion-feedback`、`--motion-enter`、`--motion-exit`、
`--motion-disclosure`，以及配对的 `--motion-control/--ease-control` 和
`--motion-panel/--ease-panel`。持续加载状态的周期独立于这些交互时长。
CSS spring 是预先采样的曲线；快速反向切换使用浏览器的 transition 接续，
不宣称具备运行时物理弹簧的速度继承。若未来引入拖拽等连续手势，再评估 Motion runtime。

Radix 浮层通过自己的 Presence 管理 CSS 退出，不添加第二个卸载或焦点管理器。
关闭态停止指针交互；键盘、Escape、焦点恢复和重复操作需用真实浏览器验证。
Base UI 模型搜索的 portal 保持立即 HTML-hidden，只增加入场动画；
设置子表单原有即时取消与焦点语义不为退出动画延迟。
设置内含输入项的 details 只转动箭头，不动画高度，保证展开后立即 Tab 到字段。
主过程显隐、流式正文、读秒、会话切换不增加布局或逐字动画。
原生滚动与 reader ownership 仍归原有会话模块，动效不成为第二个滚动控制器。

减少动态效果时同时消除动画/过渡的时长和延迟。浏览器验收：
`node apps/desktop/acceptance/motion/inspect.mjs <output-directory>`，使用实际 Host CSP、
生产组件、真实键盘/指针输入，并记录视频、进退场事件与焦点结果。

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

字段引用 `--radius-control`（12px），内容容器与浮层为 16px，对话输入区为 24px。
动作使用独立的 `--radius-action` 胶囊，图标操作使用圆形；菜单内部行保留 8px。
主要动作组为 40px，行内操作为 32px，触屏至少 44px。形状、尺寸和视觉权重分别表达，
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
滚动位置。Chromium 使用 12px 轨道和 3px 透明边界，实际可见滑块为 6px，轨道透明，
悬停时增加滑块对比。支持 WebKit 伪元素的浏览器把标准 scrollbar 属性恢复为 auto，
避免标准属性覆盖伪元素；其他浏览器使用标准 thin 回退。强制色彩使用系统色。

会话继续使用既有 Radix ScrollArea，原生滚动条隐藏规则保持不变，自定义滑块只复用共享
颜色 token。不要同时显示原生和自定义轨道，也不要为了统一外观增加第二个滚动控制器。
