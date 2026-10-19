use super::{protocol::ProtocolFailure, RpcOutput, STORAGE_RPC_VERSION};
use serde_json::Value;
use wanex_system_service::SystemServiceError;

pub fn response_for_result(
    request_id: Option<String>,
    result: Result<Value, SystemServiceError>,
) -> RpcOutput {
    match result {
        Ok(value) => success_response(
            request_id.expect("successful RPC response must have request id"),
            value,
        ),
        Err(error) => RpcOutput {
            response: serde_json::json!({
                "storage_rpc_version": STORAGE_RPC_VERSION,
                "request_id": request_id,
                "ok": false,
                "error": {
                    "code": error_code(&error),
                    "message": error.to_string(),
                }
            }),
            ok: false,
        },
    }
}

pub(super) fn success_response(request_id: String, value: Value) -> RpcOutput {
    RpcOutput {
        response: serde_json::json!({
            "storage_rpc_version": STORAGE_RPC_VERSION,
            "request_id": request_id,
            "ok": true,
            "value": value,
        }),
        ok: true,
    }
}

pub(super) fn protocol_error_response(error: ProtocolFailure) -> RpcOutput {
    RpcOutput {
        response: serde_json::json!({
            "storage_rpc_version": STORAGE_RPC_VERSION,
            "request_id": error.request_id,
            "ok": false,
            "error": {
                "code": error.code,
                "message": error.message,
            },
        }),
        ok: false,
    }
}

fn error_code(error: &SystemServiceError) -> &'static str {
    match error {
        SystemServiceError::Sqlite(_) => "sqlite",
        SystemServiceError::Io(_) => "io",
        SystemServiceError::Json(_) => "json",
        SystemServiceError::InvalidLogicalPath(_) => "invalid_input",
        SystemServiceError::InvalidInput(_) => "invalid_input",
        SystemServiceError::NotFound(_) => "not_found",
        SystemServiceError::Conflict(_) => "conflict",
        SystemServiceError::Sha256Mismatch { .. } => "sha256_mismatch",
        SystemServiceError::BudgetDenied { .. } => "budget_denied",
        SystemServiceError::InvalidJobRequest(_) => "invalid_job_request",
        SystemServiceError::Invariant(_) => "invariant",
    }
}
