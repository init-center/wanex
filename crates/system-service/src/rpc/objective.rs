use super::wire::{encode_response, take_request, take_str};
use serde_json::{Map, Value};
use wanex_system_service::{SystemService, SystemServiceError};

pub(super) fn handle_objective_request(
    service: &SystemService,
    command: &str,
    mut body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match command {
        "create-objective" => encode_response(service.create_objective(&take_request(&mut body)?)?),
        "get-objective" => {
            encode_response(service.get_objective(&take_str(&mut body, "objective_id")?)?)
        }
        "list-objectives" => encode_response(service.list_objectives(&take_request(&mut body)?)?),
        "pause-objective" => encode_response(service.pause_objective(&take_request(&mut body)?)?),
        "resume-objective" => encode_response(service.resume_objective(&take_request(&mut body)?)?),
        "admit-objective-attempt" => {
            encode_response(service.admit_objective_attempt(&take_request(&mut body)?)?)
        }
        "review-objective-attempt" => {
            encode_response(service.review_objective_attempt(&take_request(&mut body)?)?)
        }
        "request-objective-cancel" => {
            encode_response(service.request_objective_cancel(&take_request(&mut body)?)?)
        }
        "reconcile-objective-cancellation" => {
            encode_response(service.reconcile_objective_cancellation(&take_request(&mut body)?)?)
        }
        "list-objective-attempts" => {
            encode_response(service.list_objective_attempts(&take_request(&mut body)?)?)
        }
        "list-objective-attempt-reviews" => {
            encode_response(service.list_objective_attempt_reviews(&take_request(&mut body)?)?)
        }
        "list-objective-verifications" => {
            encode_response(service.list_objective_verifications(&take_request(&mut body)?)?)
        }
        other => Err(SystemServiceError::Invariant(format!(
            "unhandled objective RPC command: {other}"
        ))),
    }
}
