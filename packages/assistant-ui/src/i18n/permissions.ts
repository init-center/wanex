export const permissionsEn = {
  title: "Permissions", hostTitle: "Permissions on {{host}}", fileAccess: "File access",
  presets: { read_only: "Read only", workspace_edit: "Workspace editing", full_access: "Full access" },
  confirmTitle: "Allow full access?",
  confirmDescription: "Directory requests on {{host}} may access files within this Host's configured limits without asking again. External service permissions remain separate.",
  confirm: "Allow full access",
} as const;
export const permissionsZhCN = {
  title: "访问权限", hostTitle: "{{host}}的访问权限", fileAccess: "文件访问权限",
  presets: { read_only: "只读", workspace_edit: "工作区内修改", full_access: "完全访问权限" },
  confirmTitle: "允许完全访问权限吗？",
  confirmDescription: "来自{{host}}的目录访问请求可在该主机配置的范围内直接执行，不再逐次询问。外部服务仍需单独授权。",
  confirm: "允许完全访问权限",
} as const;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { permissions: typeof permissionsEn }
}
