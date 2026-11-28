use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_scheduler_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "reserve-budget" => encode_response(service.reserve_budget(&take_request(&mut body)?)?),
        "commit-budget" => encode_response(service.commit_budget(&take_request(&mut body)?)?),
        "record-budget-usage" => {
            encode_response(service.record_budget_usage(&take_request(&mut body)?)?)
        }
        "release-budget" => {
            encode_response(service.release_budget(&take_str(&mut body, "grant_id")?)?)
        }
        "get-budget-scope" => {
            encode_response(service.get_budget_scope(&take_str(&mut body, "scope_id")?)?)
        }
        "list-budget-grants" => {
            encode_response(service.list_budget_grants(&take_str(&mut body, "scope_id")?)?)
        }
        "enqueue-job" => encode_response(service.enqueue_job(&take_request(&mut body)?)?),
        "claim-job" => encode_response(service.claim_job(&take_request(&mut body)?)?),
        "heartbeat-job" => encode_response(service.heartbeat_job(&take_request(&mut body)?)?),
        "complete-job" => encode_response(service.complete_job(&take_request(&mut body)?)?),
        "fail-job" => encode_response(service.fail_job(&take_request(&mut body)?)?),
        "cancel-job" => encode_response(service.cancel_job(&take_request(&mut body)?)?),
        "get-job" => encode_response(service.get_job(&take_request(&mut body)?)?),
        "list-jobs" => encode_response(service.list_jobs(&take_request(&mut body)?)?),
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled scheduler RPC command: {other}"
        ))),
    }
}
