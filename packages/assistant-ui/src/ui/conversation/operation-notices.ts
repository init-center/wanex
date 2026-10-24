import type { OperationDetailNoticeCode } from "@wanex/assistant";
import { en } from "../../i18n/en.js";

// Product copy belongs to the frontend; Host evidence stays language-independent.
export const operationNotices: Record<OperationDetailNoticeCode, { readonly tone: "neutral" | "warning" | "error"; readonly message: string }> = {
  read_version_changed: { tone: "warning", message: en.operations.notices.read_version_changed },
  read_range_invalid: { tone: "error", message: en.operations.notices.read_range_invalid },
  read_encoding_invalid: { tone: "error", message: en.operations.notices.read_encoding_invalid },
  output_pending: { tone: "neutral", message: en.operations.notices.output_pending },
  details_unavailable: { tone: "neutral", message: en.operations.notices.details_unavailable },
  target_directory_invalid: { tone: "error", message: en.operations.notices.target_directory_invalid },
  tool_input_invalid: { tone: "error", message: en.operations.notices.tool_input_invalid },
  directory_access_unavailable: { tone: "error", message: en.operations.notices.directory_access_unavailable },
  edit_basis_invalid: { tone: "error", message: en.operations.notices.edit_basis_invalid },
  edit_version_changed: { tone: "error", message: en.operations.notices.edit_version_changed },
  edit_no_match: { tone: "error", message: en.operations.notices.edit_no_match },
  edit_ambiguous: { tone: "error", message: en.operations.notices.edit_ambiguous },
  edit_overlap: { tone: "error", message: en.operations.notices.edit_overlap },
  edit_access_denied: { tone: "error", message: en.operations.notices.edit_access_denied },
  edit_save_failed: { tone: "error", message: en.operations.notices.edit_save_failed },
  edit_attributes_unsupported: { tone: "error", message: en.operations.notices.edit_attributes_unsupported },
  directory_edit_required: { tone: "error", message: en.operations.notices.directory_edit_required },
  program_not_allowed: { tone: "error", message: en.operations.notices.program_not_allowed },
  command_failed: { tone: "error", message: en.operations.notices.command_failed },
  file_unavailable: { tone: "error", message: en.operations.notices.file_unavailable },
  file_too_large: { tone: "error", message: en.operations.notices.file_too_large },
  operation_timed_out: { tone: "error", message: en.operations.notices.operation_timed_out },
  operation_failed: { tone: "error", message: en.operations.notices.operation_failed },
  operation_denied: { tone: "error", message: en.operations.notices.operation_denied },
  operation_cancelled: { tone: "warning", message: en.operations.notices.operation_cancelled },
  recovery_required: { tone: "warning", message: en.operations.notices.recovery_required },
  additional_change_groups: { tone: "neutral", message: en.operations.notices.additional_change_groups },
};
