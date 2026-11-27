import type {
  ResourceKind,
  ResourceOrigin,
  ResourceSource,
  ResourceState,
} from "@wanex/protocol";
import { expectOneOf, expectRecord, optionalNumber, optionalString, withOptionalFields } from "./codec-common.js";

export const expectResourceKind = (value: unknown, name: string): ResourceKind =>
  expectOneOf(value, name, "resource kind", [
    "file", "image", "video", "audio", "document", "artifact", "log", "patch", "url",
  ]);

export const expectResourceOrigin = (value: unknown, name: string): ResourceOrigin =>
  expectOneOf(value, name, "resource origin", [
    "user_upload", "model_output", "tool_output", "provider_file", "remote_url", "system",
  ]);

export const expectResourceState = (value: unknown, name: string): ResourceState =>
  expectOneOf(value, name, "resource state", [
    "pending", "fetching", "available", "failed", "expired", "deleted",
  ]);

export function expectResourceSource(value: unknown): ResourceSource {
  const record = expectRecord(value, "resource.source");
  return withOptionalFields(
    {},
    {
      provider: optionalString(record.provider, "resource.source.provider"),
      providerFileId: optionalString(record.provider_file_id, "resource.source.provider_file_id"),
      providerOperationId: optionalString(record.provider_operation_id, "resource.source.provider_operation_id"),
      sourceUrl: optionalString(record.source_url, "resource.source.source_url"),
      sourceExpiresAt: optionalNumber(record.source_expires_at, "resource.source.source_expires_at"),
    },
  );
}
