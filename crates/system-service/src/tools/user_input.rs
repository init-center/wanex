//! Human clarification is a durable deferred Tool, separate from permission approval.
//! The immutable Tool input owns the questions; the terminal result owns the answer.
use super::{get_tool_attempt_tx, get_tool_execution_tx};
use crate::{
    DeferToolExecution, DeferToolExecutionReceipt, DeferredToolOperationReceipt,
    ResolveToolUserInput, Result, SystemService, SystemServiceError, ToolExecutionRecord,
    ToolResultContentPart,
};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

fn invalid(message: &str) -> SystemServiceError {
    SystemServiceError::Invariant(message.into())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Questions {
    questions: Vec<Question>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Question {
    id: String,
    question: String,
    options: Vec<OptionItem>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OptionItem {
    id: String,
    label: String,
    description: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Response {
    status: String,
    answers: Vec<Answer>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    #[serde(rename = "questionId")]
    question_id: String,
    #[serde(rename = "optionId")]
    option_id: Option<String>,
    text: Option<String>,
}

fn text_valid(value: &str, max: usize) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= max
        && !value
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
}
fn bounded_text(value: &str, max: usize) -> String {
    let mut result = String::new();
    for c in value.chars() {
        let c = if c.is_control() { ' ' } else { c };
        if result.len() + c.len_utf8() > max {
            break;
        }
        result.push(c);
    }
    if result.trim().is_empty() {
        "—".into()
    } else {
        result
    }
}
fn id_valid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn questions(execution: &ToolExecutionRecord) -> Result<Questions> {
    if execution.tool_name != "request_user_input"
        || execution.descriptor["runtimeBinding"]["implementationId"] != "wanex.runtime.user-input"
        || execution.input.to_string().len() > 24_576
    {
        return Err(invalid("invalid user input Tool owner"));
    }
    let value: Questions = serde_json::from_value(execution.input.clone())?;
    if value.questions.is_empty() || value.questions.len() > 3 {
        return Err(invalid("ask one to three questions"));
    }
    let mut ids = HashSet::new();
    for question in &value.questions {
        if !id_valid(&question.id)
            || !ids.insert(&question.id)
            || !text_valid(&question.question, 1000)
            || question.options.len() > 4
        {
            return Err(invalid("invalid user input question"));
        }
        let mut options = HashSet::new();
        for option in &question.options {
            if !id_valid(&option.id)
                || !options.insert(&option.id)
                || !text_valid(&option.label, 120)
                || option
                    .description
                    .as_ref()
                    .is_some_and(|text| !text_valid(text, 240))
            {
                return Err(invalid("invalid user input option"));
            }
        }
    }
    Ok(value)
}
fn validate_response(execution: &ToolExecutionRecord, response: &Value) -> Result<()> {
    let questions = questions(execution)?;
    if response.to_string().len() > 65_536 {
        return Err(invalid("user input answer too large"));
    }
    let value: Response = serde_json::from_value(response.clone())?;
    if value.status == "skipped" && value.answers.is_empty() {
        return Ok(());
    }
    if value.status != "answered" || value.answers.len() != questions.questions.len() {
        return Err(invalid("answer every question or explicitly skip"));
    }
    let mut ids = HashSet::new();
    for answer in &value.answers {
        let question = questions
            .questions
            .iter()
            .find(|q| q.id == answer.question_id)
            .ok_or_else(|| invalid("answer belongs to another question"))?;
        if !ids.insert(&answer.question_id)
            || (answer.option_id.is_none() && answer.text.is_none())
            || answer
                .option_id
                .as_ref()
                .is_some_and(|id| !question.options.iter().any(|o| o.id == *id))
            || answer
                .text
                .as_ref()
                .is_some_and(|text| !text_valid(text, 4000))
        {
            return Err(invalid("invalid user input answer"));
        }
    }
    Ok(())
}

pub(crate) fn waiting_tx(tx: &rusqlite::Transaction<'_>, turn: &str) -> Result<Option<String>> {
    let mut stmt = tx.prepare("SELECT id FROM tool_execution WHERE turn_id=? AND state='waiting' AND tool_name='request_user_input' LIMIT 2")?;
    let ids = stmt
        .query_map(params![turn], |row| row.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if ids.len() > 1 {
        return Err(invalid("multiple waiting user input owners"));
    }
    Ok(ids.into_iter().next())
}
pub(crate) fn cancel_tx(
    tx: &rusqlite::Transaction<'_>,
    execution_id: &str,
    now: i64,
) -> Result<()> {
    let content = [ToolResultContentPart::Json {
        value: json!({"status":"cancelled","answers":[]}),
    }];
    let execution = super::settle_waiting_tool_execution_tx(
        tx,
        execution_id,
        "failed",
        &content,
        Some(&json!({"code":"user_input_cancelled"})),
        now,
    )?;
    super::wake_waiting_tool_parent_tx(tx, &execution, "user_input", execution_id, "cancelled", now)
}

impl SystemService {
    pub(crate) fn defer_tool_execution_to_user_input(
        &self,
        request: &DeferToolExecution,
    ) -> Result<DeferToolExecutionReceipt> {
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let existing = get_tool_execution_tx(&tx, &request.tool_execution_id)?;
        let repeated = existing.state == "waiting"
            && existing.session_id == request.session_id
            && existing.turn_id == request.turn_id
            && existing.input_id == request.input_id
            && existing.source_message_id == request.source_message_id
            && existing.tool_call_id == request.tool_call_id
            && existing.current_invocation_attempt_id.as_deref()
                == Some(&request.tool_invocation_attempt_id);
        questions(&existing)?;
        let ordinary: bool = tx.query_row(
            "SELECT scope_kind IS NULL FROM session WHERE id=?",
            params![request.session_id],
            |row| row.get(0),
        )?;
        if !ordinary {
            return Err(invalid("user questions require a root conversation"));
        }
        if repeated {
            let attempt = get_tool_attempt_tx(&tx, &request.tool_invocation_attempt_id)?;
            let turn = crate::sessions::get_turn_tx(&tx, &request.turn_id)?;
            if attempt.state != "suspended"
                || attempt.session_attempt_id != request.session_attempt_id
                || attempt.job_id != request.session_job_id
                || attempt.worker_id != request.worker_id
                || crate::turns::get_attempt_tx(&tx, &request.session_attempt_id)?.lease_token
                    != request.lease_token
                || turn.state != "waiting"
                || turn.job_id != request.session_job_id
                || turn.current_attempt_id.is_some()
            {
                return Err(invalid("repeated question handoff changed its owner"));
            }
        } else {
            super::validate_deferred_tool_owner_tx(&tx, request, now)?;
            super::suspend_deferred_tool_owner_tx(
                &tx,
                request,
                &json!({"kind":"user_input"}),
                "user_input",
                now,
            )?;
        }
        let receipt = DeferToolExecutionReceipt {
            turn: crate::sessions::get_turn_tx(&tx, &request.turn_id)?,
            session_attempt: crate::turns::get_attempt_tx(&tx, &request.session_attempt_id)?,
            session_job: crate::scheduler::get_job_tx(&tx, &request.session_job_id)?,
            tool_execution: get_tool_execution_tx(&tx, &request.tool_execution_id)?,
            tool_invocation_attempt: get_tool_attempt_tx(&tx, &request.tool_invocation_attempt_id)?,
            operation: DeferredToolOperationReceipt::UserInput {},
        };
        tx.commit()?;
        Ok(receipt)
    }

    pub fn resolve_tool_user_input(
        &self,
        request: &ResolveToolUserInput,
    ) -> Result<ToolExecutionRecord> {
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;
        let execution = get_tool_execution_tx(&tx, &request.execution_id)?;
        let turn = crate::sessions::get_turn_tx(&tx, &request.turn_id)?;
        if execution.session_id != request.session_id
            || execution.turn_id != request.turn_id
            || execution.input_id != request.input_id
            || execution.source_message_id != request.source_message_id
            || execution.tool_call_id != request.tool_call_id
            || execution.created_at != request.expected_created_at
            || turn.session_id != request.session_id
            || turn.primary_input_id != request.input_id
            || turn.job_id != request.job_id
        {
            return Err(invalid("user input request identity changed"));
        }
        validate_response(&execution, &request.response)?;
        let content = [ToolResultContentPart::Json {
            value: json!({"response":request.response,"questions":execution.input["questions"]}),
        }];
        if execution.state == "succeeded" && execution.content.as_deref() == Some(&content) {
            // Exact retries remain valid even after the resumed Turn has finished.
            return Ok(execution);
        }
        if turn.state != "waiting"
            || turn.current_attempt_id.is_some()
            || execution.state != "waiting"
            || waiting_tx(&tx, &turn.id)?.as_deref() != Some(&execution.id)
        {
            return Err(invalid("user input request is no longer pending"));
        }
        let settled = super::settle_waiting_tool_execution_tx(
            &tx,
            &execution.id,
            "succeeded",
            &content,
            None,
            now,
        )?;
        if let Some(mut activity) = execution.activity.clone() {
            let input = questions(&execution)?;
            let response: Response = serde_json::from_value(request.response.clone())?;
            activity.result = Some(crate::ToolActivityPresentation {
                summary: if response.status == "skipped" {
                    "Skipped question"
                } else {
                    "User answered"
                }
                .into(),
                action: Some("inspect".into()),
                targets: None,
                details: Some(
                    input
                        .questions
                        .iter()
                        .map(|question| {
                            let answer = response
                                .answers
                                .iter()
                                .find(|answer| answer.question_id == question.id);
                            let label = answer
                                .and_then(|answer| answer.option_id.as_ref())
                                .and_then(|id| {
                                    question.options.iter().find(|option| option.id == *id)
                                })
                                .map(|option| option.label.clone());
                            let text = answer.and_then(|answer| answer.text.clone());
                            crate::ToolActivityPresentationDetail {
                                label: bounded_text(&question.question, 128),
                                value: bounded_text(
                                    &[label, text]
                                        .into_iter()
                                        .flatten()
                                        .collect::<Vec<_>>()
                                        .join(" · "),
                                    1024,
                                ),
                            }
                        })
                        .collect(),
                ),
            });
            tx.execute(
                "UPDATE tool_execution SET activity_json=? WHERE id=?",
                params![serde_json::to_string(&activity)?, execution.id],
            )?;
        }
        super::wake_waiting_tool_parent_tx(
            &tx,
            &settled,
            "user_input",
            &execution.id,
            "answered",
            now,
        )?;
        let result = get_tool_execution_tx(&tx, &execution.id)?;
        tx.commit()?;
        Ok(result)
    }
}
