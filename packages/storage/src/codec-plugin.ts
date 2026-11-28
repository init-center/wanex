import type {
  ActivatePluginInstallRequest,
  GetPluginActionExecutionAdmissionRequest,
  GetPluginInstallRequest,
  GetPluginManifestRequest,
  JsonValue,
  ListPluginInstallsRequest,
  ListPluginManifestsRequest,
  PluginActionSubmission,
  PluginActionExecutionAdmission,
  PluginInstallActivation,
  PluginInstallRecord,
  PluginManifestRecord,
  PutPluginInstallRequest,
  PutPluginManifestRequest,
  SubmitPluginActionRequest,
  UpdatePluginInstallStateRequest,
  UpdatePluginManifestStateRequest
} from "@wanex/protocol"

import { rpcRecord, toRpcJsonValue, withOptionalFields } from "./codec-helpers.js"
import type {
  ActivatePluginInstallWire,
  GetPluginActionExecutionAdmissionWire,
  GetPluginInstallWire,
  GetPluginManifestWire,
  ListPluginInstallsWire,
  ListPluginManifestsWire,
  PutPluginInstallWire,
  PutPluginManifestWire,
  SubmitPluginActionWire,
  UpdatePluginInstallStateWire,
  UpdatePluginManifestStateWire
} from "./generated/storage-rpc.js"
import {
  expectPluginCapabilities,
  expectPluginInstallState,
  expectPluginManifestState
} from "./codec-plugin-enums.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"

export function toRpcPutPluginManifestRequest(
  request: PutPluginManifestRequest
): PutPluginManifestWire {
  return {
    id: request.id ?? null,
    plugin_id: request.pluginId,
    version: request.version,
    name: request.name ?? null,
    entry: toRpcJsonValue(request.entry ?? null),
    capabilities: [...request.capabilities],
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcGetPluginManifestRequest(
  request: GetPluginManifestRequest
): GetPluginManifestWire {
  return { plugin_id: request.pluginId, version: request.version ?? null }
}

export function toRpcListPluginManifestsRequest(
  request: ListPluginManifestsRequest
): ListPluginManifestsWire {
  return {
    state: request.state ?? null,
    capability: request.capability ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcPutPluginInstallRequest(
  request: PutPluginInstallRequest
): PutPluginInstallWire {
  return {
    id: request.id ?? null,
    plugin_id: request.pluginId,
    version: request.version,
    layout: toRpcJsonValue(request.layout),
    trust: toRpcJsonValue(request.trust),
    install_root_dir: request.installRootDir,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcActivatePluginInstallRequest(
  request: ActivatePluginInstallRequest
): ActivatePluginInstallWire {
  return {
    manifest: toRpcPutPluginManifestRequest(request.manifest),
    install: toRpcPutPluginInstallRequest(request.install)
  }
}

export function toRpcGetPluginInstallRequest(
  request: GetPluginInstallRequest
): GetPluginInstallWire {
  return { plugin_id: request.pluginId, version: request.version ?? null }
}

export function toRpcListPluginInstallsRequest(
  request: ListPluginInstallsRequest
): ListPluginInstallsWire {
  return {
    plugin_id: request.pluginId ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcUpdatePluginManifestStateRequest(
  request: UpdatePluginManifestStateRequest
): UpdatePluginManifestStateWire {
  return { plugin_id: request.pluginId, version: request.version, state: request.state }
}

export function toRpcUpdatePluginInstallStateRequest(
  request: UpdatePluginInstallStateRequest
): UpdatePluginInstallStateWire {
  return {
    plugin_id: request.pluginId,
    version: request.version,
    expected_state: request.expectedState,
    state: request.state
  }
}

export function toRpcSubmitPluginActionRequest(
  request: SubmitPluginActionRequest
): SubmitPluginActionWire {
  return {
    plugin_id: request.pluginId,
    version: request.version,
    action_id: request.actionId,
    principal_id: request.principalId,
    payload: toRpcJsonValue(request.payload),
    required_capability: request.requiredCapability ?? null,
    job_id: request.jobId ?? null,
    job_idempotency_key: request.jobIdempotencyKey ?? null,
    scheduled_at: request.scheduledAt ?? null,
    not_before: request.notBefore ?? null,
    priority: request.priority ?? null,
    max_attempts: request.maxAttempts ?? null,
    retry_policy:
      request.retryPolicy === undefined
        ? null
        : {
            strategy: request.retryPolicy.strategy,
            initial_delay_ms: request.retryPolicy.initialDelayMs ?? null,
            max_delay_ms: request.retryPolicy.maxDelayMs ?? null
          },
    budget_grant_id: request.budgetGrantId ?? null
  }
}

export function toRpcGetPluginActionExecutionAdmissionRequest(
  request: GetPluginActionExecutionAdmissionRequest
): GetPluginActionExecutionAdmissionWire {
  return {
    plugin_id: request.pluginId,
    version: request.version,
    required_capability: request.requiredCapability
  }
}

export function fromRpcPluginManifestRecord(value: JsonValue): PluginManifestRecord {
  const r = rpcRecord(value, "plugin_manifest", "plugin manifest")
  return withOptionalFields(
    {
      id: r.str("id"),
      pluginId: r.str("plugin_id"),
      version: r.str("version"),
      capabilities: expectPluginCapabilities(r.raw.capabilities),
      state: expectPluginManifestState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      name: r.optStr("name"),
      entry: r.optJson("entry"),
      metadata: r.optJson("metadata"),
      disabledAt: r.optNum("disabled_at")
    }
  )
}

export function fromRpcPluginInstallRecord(value: JsonValue): PluginInstallRecord {
  const r = rpcRecord(value, "plugin_install", "plugin install")
  return withOptionalFields(
    {
      id: r.str("id"),
      pluginId: r.str("plugin_id"),
      version: r.str("version"),
      state: expectPluginInstallState(r.raw.state),
      layout: r.json("layout"),
      trust: r.json("trust"),
      installRootDir: r.str("install_root_dir"),
      installedAt: r.num("installed_at"),
      updatedAt: r.num("updated_at")
    },
    {
      metadata: r.optJson("metadata"),
      disabledAt: r.optNum("disabled_at"),
      removedAt: r.optNum("removed_at")
    }
  )
}

export function fromRpcPluginInstallActivation(value: JsonValue): PluginInstallActivation {
  const r = rpcRecord(value, "plugin_install_activation", "plugin install activation")
  return {
    manifest: r.field("manifest", fromRpcPluginManifestRecord),
    install: r.field("install", fromRpcPluginInstallRecord)
  }
}

export function fromRpcPluginActionSubmission(value: JsonValue): PluginActionSubmission {
  const r = rpcRecord(value, "plugin_action", "plugin action submission")
  return {
    manifest: r.field("manifest", fromRpcPluginManifestRecord),
    job: r.field("job", fromRpcSchedulerJobRecord)
  }
}

export function fromRpcPluginActionExecutionAdmission(
  value: JsonValue
): PluginActionExecutionAdmission {
  const r = rpcRecord(
    value,
    "plugin_action_execution_admission",
    "plugin action execution admission"
  )
  return {
    manifest: r.field("manifest", fromRpcPluginManifestRecord),
    install: r.field("install", fromRpcPluginInstallRecord)
  }
}
