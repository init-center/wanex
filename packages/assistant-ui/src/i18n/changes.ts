export const changesEn = {
  changedFiles: "Changed {{count}} files",
  history: "Edit history", observationPartial: "Some files could not be checked.",
  partiallyUndone: "Partially undone",
  edits_one: "{{count}} edit", edits_other: "{{count}} edits",
  kinds: { create: "Created", update: "Modified", delete: "Deleted" },
  documentPreview: "Preview", fileChanges: "Changes", savedVersion: "Saved version",
  statuses: { observed: "Observed", applied: "Applied", undone: "Undone", conflicted: "Conflict", proposed: "Awaiting review", approved: "Approved", rejected: "Rejected", failed: "Failed", needs_attention: "Needs attention" },
  proposed: "Proposed changes", changed: "Changed files", files_one: "{{count}} file", files_other: "{{count}} files",
  unavailable: "This folder is no longer available, so the change cannot be reviewed or applied.",
  incomplete: "This task did not finish. Review these partial changes carefully before applying.",
  conflict: "Some files changed since this was prepared", fileList: "Files in this change", more: "+{{count}} more",
  preview: "Change preview", loading: "Loading changes...", tryAgain: "Try again", hide: "Hide changes", review: "Review changes",
  reject: "Reject", undo: "Undo", approve: "Approve", apply: "Apply changes", reapply: "Reapply",
  previewFailed: "Could not load the change preview. Try again.",
  mutationUnconfirmed: "The change request could not be confirmed. Check the current state before trying again.",
  conflicts: { missingBase: "The original file is unavailable", contentChanged: "The file content has changed", alreadyExists: "The file already exists", missingFile: "The file no longer exists", attributesChanged: "The file permissions or attributes have changed", undoTargetChanged: "The file changed after this edit", changed: "The file has changed" },
  previewMissing: "The change preview was not returned. Try again.", previewMismatch: "The change preview did not match this request. Try again.", failed: "The change request failed",
} as const;

export const changesZhCN = {
  changedFiles: "更改了 {{count}} 个文件",
  history: "修改记录", observationPartial: "部分文件未能检查。",
  partiallyUndone: "部分已撤销",
  edits_other: "{{count}} 次修改",
  kinds: { create: "新建", update: "修改", delete: "删除" },
  documentPreview: "预览", fileChanges: "更改", savedVersion: "保存时的版本",
  statuses: { observed: "检测到更改", applied: "已应用", undone: "已撤销", conflicted: "存在冲突", proposed: "等待审查", approved: "已批准", rejected: "已拒绝", failed: "失败", needs_attention: "需要处理" },
  proposed: "拟议更改", changed: "更改的文件", files_other: "{{count}} 个文件",
  unavailable: "此文件夹已不可用，无法审查或应用更改。",
  incomplete: "此任务未完成。请仔细审查这些部分更改后再应用。",
  conflict: "部分文件在准备更改后发生了变化", fileList: "本次更改的文件", more: "另有 {{count}} 项",
  preview: "更改预览", loading: "正在加载更改…", tryAgain: "重试", hide: "收起更改", review: "审查更改",
  reject: "拒绝", undo: "撤销", approve: "批准", apply: "应用更改", reapply: "重新应用",
  previewFailed: "无法加载更改预览，请重试。",
  mutationUnconfirmed: "未能确认更改结果，请检查当前状态后再重试。",
  conflicts: { missingBase: "原始文件不可用", contentChanged: "文件内容已发生变化", alreadyExists: "文件已存在", missingFile: "文件已不存在", attributesChanged: "文件权限或属性已发生变化", undoTargetChanged: "文件在此次修改后又发生了变化", changed: "文件已发生变化" },
  previewMissing: "未收到更改预览，请重试。", previewMismatch: "更改预览与本次请求不符，请重试。", failed: "更改请求失败",
} as const;

declare module "@wanex/assistant/localization" {
  interface TranslationNamespaces { changes: typeof changesEn }
}
