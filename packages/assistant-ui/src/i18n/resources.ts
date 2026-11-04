export const resourcesEn = {
  results: "Results", allResults: "All results", closeResults: "Close results", openResult: "Open result", reading: "Loading preview…", readFailed: "Could not read this result. Check access and try again.", retry: "Retry",
  enlarge: "Enlarge {{label}}", close: "Close image", save: "Save original image", saving: "Preparing download", saveFailed: "Could not save the image. Try again.",
  generating: "Generating image", generationPending: "The image has not arrived yet.",
} as const;
export const resourcesZhCN: Record<keyof typeof resourcesEn, string> = {
  results: "成果", allResults: "所有成果", closeResults: "关闭成果", openResult: "打开成果", reading: "正在加载预览…", readFailed: "未能读取此成果，请检查访问权限后重试。", retry: "重试",
  enlarge: "放大{{label}}", close: "关闭图片", save: "保存原图", saving: "正在准备下载", saveFailed: "未能保存图片，请重试。",
  generating: "正在生成图像", generationPending: "图片尚未返回。",
};
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { resources: typeof resourcesEn }
}
