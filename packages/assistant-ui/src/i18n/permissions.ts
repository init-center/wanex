export const permissionsEn = {
  title: "File access", hostTitle: "File access for this conversation", fileAccess: "Access level",
  presets: { read_only: "Read only", workspace_edit: "Allow edits", full_access: "Allow more folders" },
  presetDescriptions: {
    read_only: "Files can only be read",
    workspace_edit: "Files can be edited",
    full_access: "Auto-allow new folders",
  },
  confirmTitle: "Allow automatic access to other folders?",
  confirmDescription: "Wanex can access other folders within the limits configured on this device without asking each time. External services remain separate.",
  confirm: "Allow automatic access",
} as const;
export const permissionsZhCN = {
  title: "文件访问", hostTitle: "此对话的文件访问权限", fileAccess: "访问级别",
  presets: { read_only: "只读", workspace_edit: "允许修改", full_access: "允许更多文件夹" },
  presetDescriptions: {
    read_only: "仅读取文件",
    workspace_edit: "可读取和修改",
    full_access: "自动访问新文件夹",
  },
  confirmTitle: "允许自动访问其他文件夹吗？",
  confirmDescription: "Wanex 可以在当前设备允许的范围内访问其他文件夹，不再逐次询问。外部服务仍需单独授权。",
  confirm: "允许自动访问",
} as const;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { permissions: typeof permissionsEn }
}
