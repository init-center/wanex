export const resourcesEn = {
  enlarge: "Enlarge {{label}}", close: "Close image", save: "Save original image", saving: "Preparing download", saveFailed: "Could not save the image. Try again.",
  generating: "Generating image", generationPending: "The image has not arrived yet.",
} as const;
export const resourcesZhCN: Record<keyof typeof resourcesEn, string> = {
  enlarge: "放大{{label}}", close: "关闭图片", save: "保存原图", saving: "正在准备下载", saveFailed: "未能保存图片，请重试。",
  generating: "正在生成图像", generationPending: "图片尚未返回。",
};
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { resources: typeof resourcesEn }
}
