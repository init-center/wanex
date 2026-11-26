mod admission;
mod binding;
mod deletion;
pub(crate) mod fork;
pub(crate) mod history;
mod lifecycle;
mod model_reasoning;
mod query;
mod regeneration;
pub(crate) use regeneration::regeneration_blocker_tx;
mod repository;
mod title;
mod validation;

pub(crate) use admission::submit_session_turn_tx;

pub(crate) use binding::{
    execution_binding_digest, validate_capability_model_endpoint_binding,
    validate_endpoint_supports_requirement, validate_resource_bindings,
};

pub(crate) use repository::{
    get_input_tx, get_optional_turn_tx, get_turn_tx, session_has_unfinished_work_tx,
};

pub(crate) use validation::validate_sha256;

pub(crate) const SESSION_TURN_SELECT: &str = "SELECT id, session_id, primary_input_id,
    job_id, state, execution_binding_json, execution_binding_digest, max_steps,
    current_attempt_id, regenerates_turn_id, cancel_requested_at,
    cancel_reason, result_json, error_json, created_at, updated_at, finished_at
    FROM session_turn";
