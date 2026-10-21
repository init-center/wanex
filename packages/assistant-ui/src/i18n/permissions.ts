export const permissionsEn = {
  title: "Conversation access", hostTitle: "Conversation access on {{host}}", fileAccess: "Modification access",
  presets: { read_only: "Read only", workspace_edit: "Edit added workspaces", full_access: "Host-approved scope" },
  confirmTitle: "Allow Host-approved directory access?",
  confirmDescription: "Directory requests on {{host}} may access files within this Host's configured limits without asking again. External service permissions remain separate.",
  confirm: "Allow Host scope",
} as const;
export const permissionsZhCN = {
  title: "此对话的访问权限", hostTitle: "{{host}}上此对话的访问权限", fileAccess: "修改权限",
  presets: { read_only: "只读", workspace_edit: "修改已添加工作区", full_access: "Host 授权范围" },
  confirmTitle: "允许访问 Host 授权范围吗？",
  confirmDescription: "来自{{host}}的目录访问请求可在该主机配置的范围内直接执行，不再逐次询问。外部服务仍需单独授权。",
  confirm: "允许 Host 授权范围",
} as const;
declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { permissions: typeof permissionsEn }
}
