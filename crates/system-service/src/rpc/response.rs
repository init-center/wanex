use super::{protocol::ProtocolFailure, RpcOutput, STORAGE_RPC_VERSION};
use serde::Serialize;
use wanex_system_service::SystemServiceError;

#[derive(Serialize)]
struct ErrorBody<'a> {
    code: &'static str,
    message: &'a str,
}

#[derive(Serialize)]
struct ErrorEnvelope<'a> {
    storage_rpc_version: i64,
    request_id: Option<&'a str>,
    ok: bool,
    error: ErrorBody<'a>,
}

pub fn response_for_result(
    request_id: Option<String>,
    result: Result<String, SystemServiceError>,
) -> RpcOutput {
    match result {
        Ok(value_json) => success_response(
            request_id.expect("successful RPC response must have request id"),
            value_json,
        ),
        Err(error) => {
            let message = error.to_string();
            error_response(request_id.as_deref(), error_code(&error), &message)
        }
    }
}

pub(super) fn success_response(request_id: String, value_json: String) -> RpcOutput {
    let encoded_id = serde_json::to_string(&request_id).expect("request_id must serialize");
    let mut response_json = String::with_capacity(64 + encoded_id.len() + value_json.len());
    response_json.push_str("{\"storage_rpc_version\":");
    response_json.push_str(&STORAGE_RPC_VERSION.to_string());
    response_json.push_str(",\"request_id\":");
    response_json.push_str(&encoded_id);
    response_json.push_str(",\"ok\":true,\"value\":");
    response_json.push_str(&value_json);
    response_json.push('}');
    RpcOutput {
        response_json,
        ok: true,
    }
}

pub(super) fn protocol_error_response(error: ProtocolFailure) -> RpcOutput {
    error_response(error.request_id.as_deref(), error.code, &error.message)
}

fn error_response(request_id: Option<&str>, code: &'static str, message: &str) -> RpcOutput {
    let envelope = ErrorEnvelope {
        storage_rpc_version: STORAGE_RPC_VERSION,
        request_id,
        ok: false,
        error: ErrorBody { code, message },
    };
    RpcOutput {
        response_json: serde_json::to_string(&envelope).expect("error envelope must serialize"),
        ok: false,
    }
}

fn error_code(error: &SystemServiceError) -> &'static str {
    if error.is_sqlite_busy() {
        return "sqlite_busy";
    }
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
