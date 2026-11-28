export const permissionsEn = {
  title: "Workspace permissions",
  assistantReadOnly:
    "This assistant can only view files. Change its capabilities in assistant settings.",
  mode: "Access mode, current: {{name}}",
  presets: { read_only: "View only", workspace_edit: "Edit workspace", full_access: "Full access" },
  presetDescriptions: {
    read_only: "Read files in added folders without changing them",
    workspace_edit: "Edit added folders; ask before accessing other folders",
    full_access: "Read or edit files in allowed locations with fewer confirmations",
  },
  presetDescriptionsWithCommands: {
    read_only: "Read files and run read-only commands without changing them",
    read_only_unrestricted_network:
      "Read files and run read-only commands without changing files; commands can still access the network on this platform",
    workspace_edit:
      "Edit added folders, run workspace commands with network access, and ask before accessing other folders",
    full_access:
      "Read and edit files, run any program, and use the network without further confirmations",
  },
  confirmTitle: "Enable full access?",
  confirmDescription:
    "Full access lets Wanex read and edit any files the app can access, run any program, and use the network without further confirmations. This can include sensitive files, destructive actions, and external data transfers. Only use it when you trust this task.",
  confirmAcknowledge: "I understand the risks and want to continue",
  confirmCancel: "Cancel",
  confirmEnable: "Enable full access",
  confirmFailed: "Full access could not be enabled. Review the current permissions and try again.",
  close: "Close",
} as const;
export const permissionsZhCN = {
  title: "工作区权限",
  assistantReadOnly: "此助手仅可查看文件，可在助手设置中调整能力。",
  mode: "访问模式，当前：{{name}}",
  presets: { read_only: "仅可查看", workspace_edit: "可修改工作区", full_access: "完全权限" },
  presetDescriptions: {
    read_only: "只能读取已添加的文件夹，不能修改",
    workspace_edit: "可修改已添加的文件夹；访问其他文件夹时询问",
    full_access: "减少文件确认，可读取或修改允许范围内的更多文件",
  },
  presetDescriptionsWithCommands: {
    read_only: "只能读取已添加的文件夹和运行只读命令，不能修改",
    read_only_unrestricted_network:
      "只能读取已添加的文件夹和运行只读命令，不能修改文件；当前平台上的命令仍可访问网络",
    workspace_edit: "可修改已添加文件夹，运行工作区内命令并访问网络；访问其他文件夹时询问",
    full_access: "无需进一步确认，即可读写文件、运行任意程序并访问网络",
  },
  confirmTitle: "确认启用完全权限？",
  confirmDescription:
    "启用完全权限后，Wanex 可读取和修改应用有权访问的文件、运行任意程序并访问网络，不再逐项确认。这可能涉及敏感文件、破坏性操作和外部数据传输。仅在你信任当前任务时使用。",
  confirmAcknowledge: "我已了解风险，并愿意继续",
  confirmCancel: "取消",
  confirmEnable: "启用完全权限",
  confirmFailed: "未能启用完全权限。请核对当前权限后重试。",
  close: "关闭",
} as const;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces {
    permissions: typeof permissionsEn;
  }
}
