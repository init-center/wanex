export const permissionsEn = {
  title: "File access", hostTitle: "File access for this conversation", fileAccess: "Access level",
  presets: { read_only: "Read only", workspace_edit: "Edit added folders", full_access: "Full access" },
  presetDescriptions: {
    read_only: "Can only read files",
    workspace_edit: "Can read and edit; asks before other folders",
    full_access: "Can read or edit device files; no prompts for new folders",
  },
  confirmTitle: "Allow full access?",
  confirmDescription: "Wanex can read or edit files on this device and will not ask before accessing new folders. External services remain separate.",
  confirm: "Allow full access",
} as const;
export const permissionsZhCN = {
  title: "文件访问", hostTitle: "此对话的文件访问权限", fileAccess: "访问级别",
  presets: { read_only: "只读", workspace_edit: "修改已添加文件夹", full_access: "完全访问权限" },
  presetDescriptions: {
    read_only: "只能读取文件",
    workspace_edit: "可读取和修改；访问其他文件夹时询问",
    full_access: "可读取或修改电脑上的文件；访问新文件夹不再询问",
  },
  confirmTitle: "允许完全访问权限吗？",
  confirmDescription: "Wanex 可以读取或修改此设备上的文件，访问新文件夹时不再询问。外部服务仍需单独授权。",
  confirm: "允许完全访问",
} as const;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { permissions: typeof permissionsEn }
}
