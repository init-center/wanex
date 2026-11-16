export const workbenchEn = {
  panel: "Workspace panel", closePanel: "Close panel", openPanel: "Open panel", newTab: "New tool tab", closeTab: "Close {{title}}",
  aside: "Temporary question", results: "Results", goal: "Goal", members: "Members", browser: "Browser", terminal: "Terminal",
  address: "Address", back: "Back", forward: "Forward", reload: "Reload", stop: "Stop", addToChat: "Add to chat",
  openFolder: "Choose folder", pageFailed: "Could not load this page", toolFailed: "Could not open this tool", retry: "Retry",
  terminalExited: "Shell exited ({{code}})", restartTerminal: "Open another shell", clearTerminal: "Clear terminal",
} as const;
export const workbenchZhCN: Record<keyof typeof workbenchEn, string> = {
  panel: "工作面板", closePanel: "关闭面板", openPanel: "打开面板", newTab: "新建工具标签", closeTab: "关闭{{title}}",
  aside: "临时提问", results: "成果", goal: "目标", members: "成员", browser: "浏览器", terminal: "终端",
  address: "地址", back: "后退", forward: "前进", reload: "刷新", stop: "停止", addToChat: "加入对话",
  openFolder: "选择工作目录", pageFailed: "无法载入此页面", toolFailed: "无法打开此工具", retry: "重试",
  terminalExited: "终端已退出（{{code}}）", restartTerminal: "打开新终端", clearTerminal: "清空终端",
};
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { workbench: typeof workbenchEn }
}
