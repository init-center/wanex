mod attempts;
mod cancellation;
mod query;
mod recovery;
mod repository;
mod settlement;
mod validation;

pub(crate) use cancellation::{abandon_provider_response_tx, request_session_turn_cancel_tx};

pub(crate) use recovery::{
    fail_session_turn_job_tx, reconcile_expired_session_turn_job_tx, recovery_bounds,
    require_session_turn_recovery_tx, SessionTurnRecoveryRequirement,
};

pub(crate) use repository::get_attempt_tx;

pub(crate) use settlement::get_terminal_assistant_message_tx;

pub(crate) use validation::{is_terminal_turn_state, validate_turn_attempt_lease_tx};

pub(crate) struct TurnAttemptLeaseIdentity<'a> {
    pub session_id: &'a str,
    pub turn_id: &'a str,
    pub attempt_id: &'a str,
    pub input_id: &'a str,
    pub job_id: &'a str,
    pub worker_id: &'a str,
    pub lease_token: &'a str,
}
