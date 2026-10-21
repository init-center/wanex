export const WANEX_WORKSPACE_TASKS = "wanex-workspace-tasks" as const

export {
  createWorkspaceTaskExecutionPolicy,
  WorkspaceTaskRuntime
} from "./runtime.js"
export {
  workspaceTaskJobResultFromReceipt,
  workspaceTaskJobResultToJson
} from "./codec.js"
export {
  createWorkspaceTaskJobHandler,
  registerWorkspaceTaskJobHandler,
  submitWorkspaceTaskJob
} from "./job.js"
export { recoverExpiredWorkspaceTasks } from "./recovery-admission.js"
export {
  loadWorkspaceTaskProfile,
  parseWorkspaceTaskProfile,
  parseWorkspaceTaskProfileJson,
  WORKSPACE_TASK_PROFILE_MAX_BYTES,
  WORKSPACE_TASK_PROFILE_PATH,
  workspaceTaskProfileDigest
} from "./profile.js"
export type {
  SubmitWorkspaceTaskJobRequest,
  RecoverWorkspaceTaskRequest,
  ResumeWorkspaceTaskRequest,
  WorkspaceTaskContext,
  WorkspaceTaskError,
  WorkspaceTaskHandler,
  WorkspaceTaskHandlerResult,
  WorkspaceTaskJobHandlerOptions,
  WorkspaceTaskJobPayload,
  WorkspaceTaskJobResult,
  WorkspaceTaskReceipt,
  WorkspaceTaskRequest,
  WorkspaceTaskRuntimeOptions,
  WorkspaceTaskRecoveryAdmissionDiagnostic,
  WorkspaceTaskRecoveryAdmissionDiagnosticCode,
  WorkspaceTaskRecoveryAdmissionEntry,
  WorkspaceTaskRecoveryAdmissionOutcome,
  WorkspaceTaskRecoveryAdmissionRequest,
  WorkspaceTaskRecoveryAdmissionResult,
  WorkspaceTaskStatus
} from "./types.js"
export type {
  WorkspaceTaskCommand,
  WorkspaceTaskPreviewProfile,
  WorkspaceTaskProfile
} from "./profile.js"
export type { WorkspaceTaskAccess } from "@wanex/protocol"
export {
  WorkspaceTaskAttentionError,
  WorkspaceTaskJobFailedError
} from "./types.js"
