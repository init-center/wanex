export const markdownEn = {
  wrap: "Wrap code", expand: "Expand code", collapse: "Collapse code", downloadCode: "Download code", table: "Table", copyTable: "Copy table",
  diagram: "Diagram", source: "Source", copySource: "Copy source", enlarge: "Enlarge diagram", close: "Close", loading: "Rendering diagram",
  unavailable: "Preview unavailable. The source is preserved.", image: "Image: {{alt}}",
} as const;
export const markdownZhCN: Record<keyof typeof markdownEn, string> = {
  wrap: "代码换行", expand: "展开代码", collapse: "收起代码", downloadCode: "下载代码", table: "表格", copyTable: "复制表格",
  diagram: "图表", source: "源码", copySource: "复制源码", enlarge: "放大图表", close: "关闭", loading: "正在绘制图表",
  unavailable: "暂时无法预览，源码已保留。", image: "图片：{{alt}}",
};
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { markdown: typeof markdownEn }
}
