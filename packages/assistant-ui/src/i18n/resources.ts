export const resourcesEn = {
  copyText: "Copy file contents",
  deliveries: "Delivered files", changes: "Changed files", format: { markdown: "Markdown document", web: "Webpage", image: "Image", audio: "Audio", video: "Video", pdf: "PDF document", text: "Text document", file: "File" }, formatMark: { markdown: "MD", web: "HTML", image: "IMG", audio: "AUDIO", video: "VIDEO", pdf: "PDF", text: "TXT", file: "FILE" },
  emptyTitle: "No results in this conversation", emptyDescription: "Files delivered or changed by the assistant appear here.",
  noResults: "No results yet", results: "Results", fileCount: "{{count}} files", allResults: "All results", closeResults: "Close results", openResult: "Open result", reading: "Loading preview…", readFailed: "Could not read this result. Check access and try again.", retry: "Retry",
  playAudioLabel: "Play {{label}}", pauseAudioLabel: "Pause {{label}}", audioPosition: "Playback position of {{label}}", unknownDuration: "Unknown duration", audioPlaybackFailed: "Playback failed. Try playing again.",
  viewer: "Image viewer", previousImage: "Previous image", nextImage: "Next image",
  enlarge: "Enlarge {{label}}", close: "Close image", save: "Save original image", saving: "Preparing download", saveFailed: "Could not save the image. Try again.",
  generating: "Generating image", generationPending: "The image has not arrived yet.",
} as const;
export const resourcesZhCN: { readonly [K in keyof typeof resourcesEn]: typeof resourcesEn[K] extends string ? string : { readonly [P in keyof typeof resourcesEn[K]]: string } } = {
  copyText: "复制文件内容",
  deliveries: "交付文件", changes: "更改的文件", format: { markdown: "Markdown 文档", web: "网页", image: "图片", audio: "音频", video: "视频", pdf: "PDF 文档", text: "文本文档", file: "文件" }, formatMark: { markdown: "MD", web: "HTML", image: "IMG", audio: "音频", video: "视频", pdf: "PDF", text: "TXT", file: "文件" },
  emptyTitle: "这个对话还没有成果", emptyDescription: "助手交付的文件，和它改动过的文件，都会出现在这里。",
  noResults: "暂无成果", results: "成果", fileCount: "{{count}} 个文件", allResults: "所有成果", closeResults: "关闭成果", openResult: "打开成果", reading: "正在加载预览…", readFailed: "未能读取此成果，请检查访问权限后重试。", retry: "重试",
  playAudioLabel: "播放{{label}}", pauseAudioLabel: "暂停{{label}}", audioPosition: "{{label}}的播放位置", unknownDuration: "时长未知", audioPlaybackFailed: "播放失败，请重新播放。",
  viewer: "图片查看", previousImage: "上一张", nextImage: "下一张",
  enlarge: "放大{{label}}", close: "关闭图片", save: "保存原图", saving: "正在准备下载", saveFailed: "未能保存图片，请重试。",
  generating: "正在生成图像", generationPending: "图片尚未返回。",
};
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { resources: typeof resourcesEn }
}
