use super::{
    repository::{
        append_channel_event_tx, collect_channel_projections, get_channel_inbound_event_by_id_tx,
        get_channel_projection_by_id_tx, get_channel_projection_by_inbound_kind_tx,
        get_scheduler_job_by_id_tx, CHANNEL_PROJECTION_SELECT,
    },
    validation::{
        validate_optional_filter, validate_project_channel_inbound_event,
        validate_projection_target_kind,
    },
};
use crate::{
    rows::row_to_channel_projection, scheduler::enqueue_job_tx, ChannelProjectionReceipt,
    ChannelProjectionRecord, EnqueueJob, ListChannelProjections, ProjectChannelInboundEvent,
    Result, SchedulerJobKind, SchedulerJobRecord, SubmitSessionTurn, SystemService,
    SystemServiceError,
};
use rusqlite::{params, OptionalExtension};
use uuid::Uuid;

fn apply_projection_target_tx(
    tx: &rusqlite::Transaction<'_>,
    projection_id: &str,
    inbound_event_id: &str,
    target: &ProjectionTarget,
    now: i64,
) -> Result<ProjectionOutcome> {
    match target {
        ProjectionTarget::SessionTurn(target) => {
            let receipt = submit_session_turn_projection_tx(
                tx,
                projection_id,
                inbound_event_id,
                target,
                now,
            )?;
            Ok(ProjectionOutcome {
                target_id: Some(receipt.turn.id),
                job: Some(receipt.job),
            })
        }
        ProjectionTarget::TeamMessage(target) => {
            let message_id = admit_team_message_projection_tx(tx, projection_id, target, now)?;
            Ok(ProjectionOutcome {
                target_id: Some(message_id),
                job: None,
            })
        }
        ProjectionTarget::WorkspaceTask(target) => {
            let job = enqueue_workspace_task_projection_tx(
                tx,
                projection_id,
                inbound_event_id,
                target,
                now,
            )?;
            Ok(ProjectionOutcome {
                target_id: target.task_id.clone(),
                job: Some(job),
            })
        }
        ProjectionTarget::Ignored(_) => Ok(ProjectionOutcome {
            target_id: None,
            job: None,
        }),
    }
}

fn submit_session_turn_projection_tx(
    tx: &rusqlite::Transaction<'_>,
    projection_id: &str,
    inbound_event_id: &str,
    target: &SessionTurnProjectionTarget,
    now: i64,
) -> Result<crate::SubmitSessionTurnReceipt> {
    crate::sessions::submit_session_turn_tx(
        tx,
        &SubmitSessionTurn {
            id: target
                .input_id
                .clone()
                .or_else(|| Some(format!("inp_{projection_id}"))),
            turn_id: target
                .turn_id
                .clone()
                .or_else(|| Some(format!("turn_{projection_id}"))),
            session_id: target.session_id.clone(),
            principal_id: target.principal_id.clone(),
            queue: None,
            idempotency_key: format!("channel.projection:{inbound_event_id}:session.turn"),
            input_type: target.input_type.clone(),
            content: target.content.clone(),
            origin: Some(serde_json::json!({
                "kind": "connector",
                "sourceRef": inbound_event_id,
                "parentRef": projection_id
            })),
            intent: Some("normal".to_string()),
            run_control_policy: None,
            expected_turn_id: None,
            job_id: target.job_id.clone(),
            job_idempotency_key: Some(format!(
                "channel.projection:{inbound_event_id}:session.turn:job"
            )),
            execution_binding: target.execution_binding.clone(),
            max_steps: target.max_steps,
            history_revision: None,
            regenerates_turn_id: target.regenerates_turn_id.clone(),
            scheduled_at: target.scheduled_at,
            not_before: target.not_before,
            priority: target.priority,
            budget_grant_id: target.budget_grant_id.clone(),
        },
        now,
    )
}

fn admit_team_message_projection_tx(
    tx: &rusqlite::Transaction<'_>,
    projection_id: &str,
    target: &TeamMessageProjectionTarget,
    now: i64,
) -> Result<String> {
    crate::team::admit_team_message_tx(
        tx,
        &crate::AdmitTeamMessage {
            id: target
                .message_id
                .clone()
                .or_else(|| Some(format!("tmsg_{projection_id}"))),
            conversation_id: target.conversation_id.clone(),
            author_participant_id: target.author_participant_id.clone(),
            parent_message_id: target.parent_message_id.clone(),
            kind: target.message_kind.clone(),
            targets: target.targets.clone(),
            content: target.content.clone(),
            metadata: target.metadata.clone(),
            idempotency_key: format!("channel.projection:{projection_id}:team.message"),
        },
        now,
    )
    .map(|message| message.id)
}

fn enqueue_workspace_task_projection_tx(
    tx: &rusqlite::Transaction<'_>,
    projection_id: &str,
    inbound_event_id: &str,
    target: &WorkspaceTaskProjectionTarget,
    now: i64,
) -> Result<SchedulerJobRecord> {
    enqueue_job_tx(
        tx,
        &EnqueueJob {
            id: target
                .job_id
                .clone()
                .or_else(|| Some(format!("job_{projection_id}"))),
            kind: SchedulerJobKind::WorkspaceTask,
            queue: None,
            principal_id: target.principal_id.clone(),
            payload: workspace_task_payload(target),
            scheduled_at: target.scheduled_at,
            not_before: target.not_before,
            priority: target.priority,
            concurrency_key: None,
            max_attempts: target.max_attempts,
            retry_policy: target.retry_policy.clone(),
            idempotency_key: Some(format!(
                "channel.projection:{inbound_event_id}:workspace.task:job"
            )),
            budget_grant_id: target.budget_grant_id.clone(),
        },
        now,
    )
}

fn workspace_task_payload(target: &WorkspaceTaskProjectionTarget) -> serde_json::Value {
    let mut payload = serde_json::json!({
        "handlerId": target.handler_id,
        "principalId": target.principal_id,
        "access": target.access,
        "strategy": target.strategy,
        "input": target.input
    });
    if let Some(task_id) = &target.task_id {
        payload["taskId"] = serde_json::json!(task_id);
    }
    if let Some(workspace_id) = &target.workspace_id {
        payload["workspaceId"] = serde_json::json!(workspace_id);
    }
    if let Some(job_id) = &target.job_id {
        payload["jobId"] = serde_json::json!(job_id);
    }
    if let Some(agent_id) = &target.agent_id {
        payload["agentId"] = serde_json::json!(agent_id);
    }
    payload
}

struct ProjectionOutcome {
    target_id: Option<String>,
    job: Option<SchedulerJobRecord>,
}

#[derive(Debug)]
enum ProjectionTarget {
    SessionTurn(SessionTurnProjectionTarget),
    TeamMessage(TeamMessageProjectionTarget),
    WorkspaceTask(WorkspaceTaskProjectionTarget),
    Ignored(()),
}

impl ProjectionTarget {
    fn parse(value: &serde_json::Value) -> Result<Self> {
        let kind = expect_json_string(value, "kind")?;
        validate_projection_target_kind(kind)?;
        match kind {
            "session.turn" => Ok(Self::SessionTurn(SessionTurnProjectionTarget::parse(
                value,
            )?)),
            "team.message" => Ok(Self::TeamMessage(TeamMessageProjectionTarget::parse(
                value,
            )?)),
            "workspace.task" => Ok(Self::WorkspaceTask(WorkspaceTaskProjectionTarget::parse(
                value,
            )?)),
            "ignored" => {
                let reason = expect_json_string(value, "reason")?;
                if reason.is_empty() {
                    return Err(SystemServiceError::Invariant(
                        "ignored projection reason must not be empty".to_string(),
                    ));
                }
                Ok(Self::Ignored(()))
            }
            _ => unreachable!("projection target kind already validated"),
        }
    }

    fn kind(&self) -> &'static str {
        match self {
            Self::SessionTurn(_) => "session.turn",
            Self::TeamMessage(_) => "team.message",
            Self::WorkspaceTask(_) => "workspace.task",
            Self::Ignored(_) => "ignored",
        }
    }
}

#[derive(Debug)]
struct SessionTurnProjectionTarget {
    session_id: String,
    principal_id: String,
    content: serde_json::Value,
    input_id: Option<String>,
    turn_id: Option<String>,
    input_type: Option<String>,
    execution_binding: serde_json::Value,
    max_steps: Option<i64>,
    regenerates_turn_id: Option<String>,
    job_id: Option<String>,
    scheduled_at: Option<i64>,
    not_before: Option<i64>,
    priority: Option<i64>,
    budget_grant_id: Option<String>,
}

impl SessionTurnProjectionTarget {
    fn parse(value: &serde_json::Value) -> Result<Self> {
        Ok(Self {
            session_id: required_string(value, "sessionId")?,
            principal_id: required_string(value, "principalId")?,
            content: required_json(value, "content")?.clone(),
            input_id: optional_string_json(value, "inputId")?,
            turn_id: optional_string_json(value, "turnId")?,
            input_type: optional_string_json(value, "inputType")?,
            execution_binding: required_json(value, "executionBinding")?.clone(),
            max_steps: optional_i64_json(value, "maxSteps")?,
            regenerates_turn_id: optional_string_json(value, "regeneratesTurnId")?,
            job_id: optional_string_json(value, "jobId")?,
            scheduled_at: optional_i64_json(value, "scheduledAt")?,
            not_before: optional_i64_json(value, "notBefore")?,
            priority: optional_i64_json(value, "priority")?,
            budget_grant_id: optional_string_json(value, "budgetGrantId")?,
        })
    }
}

#[derive(Debug)]
struct TeamMessageProjectionTarget {
    conversation_id: String,
    author_participant_id: String,
    content: serde_json::Value,
    message_id: Option<String>,
    parent_message_id: Option<String>,
    message_kind: Option<String>,
    targets: Vec<crate::TeamTarget>,
    metadata: Option<serde_json::Value>,
}

impl TeamMessageProjectionTarget {
    fn parse(value: &serde_json::Value) -> Result<Self> {
        Ok(Self {
            conversation_id: required_string(value, "conversationId")?,
            author_participant_id: required_string(value, "authorParticipantId")?,
            content: required_json(value, "content")?.clone(),
            message_id: optional_string_json(value, "messageId")?,
            parent_message_id: optional_string_json(value, "parentMessageId")?,
            message_kind: optional_string_json(value, "messageKind")?,
            targets: optional_team_targets_json(value, "targets")?.unwrap_or_default(),
            metadata: optional_json(value, "metadata").cloned(),
        })
    }
}

#[derive(Debug)]
struct WorkspaceTaskProjectionTarget {
    handler_id: String,
    principal_id: String,
    access: String,
    strategy: String,
    input: serde_json::Value,
    task_id: Option<String>,
    workspace_id: Option<String>,
    job_id: Option<String>,
    agent_id: Option<String>,
    scheduled_at: Option<i64>,
    not_before: Option<i64>,
    priority: Option<i64>,
    max_attempts: Option<i64>,
    retry_policy: Option<crate::RetryPolicy>,
    budget_grant_id: Option<String>,
}

impl WorkspaceTaskProjectionTarget {
    fn parse(value: &serde_json::Value) -> Result<Self> {
        for removed in ["keepLease", "isolation", "metadata"] {
            if value.get(removed).is_some() {
                return Err(SystemServiceError::Invariant(format!(
                    "workspace.task projection contains unsupported field: {removed}"
                )));
            }
        }
        let access = required_string(value, "access")?;
        if access != "read_only" && access != "writable" {
            return Err(SystemServiceError::Invariant(
                "workspace.task projection access must be read_only or writable".to_string(),
            ));
        }
        let strategy = required_string(value, "strategy")?;
        if !matches!(
            (strategy.as_str(), access.as_str()),
            ("direct", "read_only") | ("git_worktree", "writable")
        ) {
            return Err(SystemServiceError::Invariant(
                "workspace.task projection strategy and access are inconsistent".to_string(),
            ));
        }
        Ok(Self {
            handler_id: required_string(value, "handlerId")?,
            principal_id: required_string(value, "principalId")?,
            access,
            strategy,
            input: required_json(value, "input")?.clone(),
            task_id: optional_string_json(value, "taskId")?,
            workspace_id: optional_string_json(value, "workspaceId")?,
            job_id: optional_string_json(value, "jobId")?,
            agent_id: optional_string_json(value, "agentId")?,
            scheduled_at: optional_i64_json(value, "scheduledAt")?,
            not_before: optional_i64_json(value, "notBefore")?,
            priority: optional_i64_json(value, "priority")?,
            max_attempts: optional_i64_json(value, "maxAttempts")?,
            retry_policy: optional_retry_policy_json(value, "retryPolicy")?,
            budget_grant_id: optional_string_json(value, "budgetGrantId")?,
        })
    }
}

fn required_string(value: &serde_json::Value, field: &str) -> Result<String> {
    let raw = expect_json_string(value, field)?;
    if raw.is_empty() {
        return Err(SystemServiceError::Invariant(format!(
            "channel projection {field} must not be empty"
        )));
    }
    Ok(raw.to_string())
}

fn expect_json_string<'a>(value: &'a serde_json::Value, field: &str) -> Result<&'a str> {
    required_json(value, field)?.as_str().ok_or_else(|| {
        SystemServiceError::Invariant(format!("channel projection {field} must be a string"))
    })
}

fn required_json<'a>(value: &'a serde_json::Value, field: &str) -> Result<&'a serde_json::Value> {
    value.get(field).ok_or_else(|| {
        SystemServiceError::Invariant(format!("channel projection {field} is required"))
    })
}

fn optional_json<'a>(value: &'a serde_json::Value, field: &str) -> Option<&'a serde_json::Value> {
    value.get(field).filter(|value| !value.is_null())
}

fn optional_string_json(value: &serde_json::Value, field: &str) -> Result<Option<String>> {
    optional_json(value, field)
        .map(|raw| {
            raw.as_str()
                .map(ToOwned::to_owned)
                .ok_or_else(|| {
                    SystemServiceError::Invariant(format!(
                        "channel projection {field} must be a string"
                    ))
                })
                .and_then(|item| {
                    if item.is_empty() {
                        Err(SystemServiceError::Invariant(format!(
                            "channel projection {field} must not be empty"
                        )))
                    } else {
                        Ok(item)
                    }
                })
        })
        .transpose()
}

fn optional_i64_json(value: &serde_json::Value, field: &str) -> Result<Option<i64>> {
    optional_json(value, field)
        .map(|raw| {
            raw.as_i64().ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel projection {field} must be an integer"
                ))
            })
        })
        .transpose()
}

fn optional_team_targets_json(
    value: &serde_json::Value,
    field: &str,
) -> Result<Option<Vec<crate::TeamTarget>>> {
    optional_json(value, field)
        .map(|raw| serde_json::from_value(raw.clone()).map_err(Into::into))
        .transpose()
}

fn optional_retry_policy_json(
    value: &serde_json::Value,
    field: &str,
) -> Result<Option<crate::RetryPolicy>> {
    optional_json(value, field)
        .map(|raw| serde_json::from_value(raw.clone()).map_err(Into::into))
        .transpose()
}

impl SystemService {
    pub fn project_channel_inbound_event(
        &self,
        request: &ProjectChannelInboundEvent,
    ) -> Result<ChannelProjectionReceipt> {
        validate_project_channel_inbound_event(request)?;
        let projection_id = request
            .id
            .clone()
            .unwrap_or_else(|| format!("chproj_{}", Uuid::now_v7()));
        let target = ProjectionTarget::parse(&request.target)?;
        let target_json = serde_json::to_string(&request.target)?;
        let metadata_json = request
            .metadata
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let now = crate::util::now_ms();
        let mut conn = self.connect()?;
        let tx = crate::db::begin_write_transaction(&mut conn)?;

        let inbound = get_channel_inbound_event_by_id_tx(&tx, &request.inbound_event_id)?
            .ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel inbound event does not exist: {}",
                    request.inbound_event_id
                ))
            })?;

        if let Some(idempotency_key) = &request.idempotency_key {
            let existing = tx
                .query_row(
                    &format!("{CHANNEL_PROJECTION_SELECT} WHERE idempotency_key = ?"),
                    params![idempotency_key],
                    row_to_channel_projection,
                )
                .optional()?;
            if let Some(projection) = existing {
                let job = projection
                    .target_job_id
                    .as_deref()
                    .map(|job_id| get_scheduler_job_by_id_tx(&tx, job_id))
                    .transpose()?;
                tx.commit()?;
                return Ok(ChannelProjectionReceipt { projection, job });
            }
        }

        if let Some(projection) =
            get_channel_projection_by_inbound_kind_tx(&tx, &inbound.id, target.kind())?
        {
            let job = projection
                .target_job_id
                .as_deref()
                .map(|job_id| get_scheduler_job_by_id_tx(&tx, job_id))
                .transpose()?;
            tx.commit()?;
            return Ok(ChannelProjectionReceipt { projection, job });
        }

        let outcome = apply_projection_target_tx(&tx, &projection_id, &inbound.id, &target, now)?;
        tx.execute(
            "INSERT INTO channel_projection (
                id, inbound_event_id, target_kind, target_id, target_job_id,
                state, target_json, metadata_json, idempotency_key, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                projection_id,
                inbound.id,
                target.kind(),
                outcome.target_id,
                outcome.job.as_ref().map(|job| job.id.clone()),
                if target.kind() == "ignored" {
                    "ignored"
                } else {
                    "projected"
                },
                target_json,
                metadata_json,
                request.idempotency_key,
                now,
                now
            ],
        )?;
        tx.execute(
            "UPDATE channel_inbound_event
             SET state = ?, updated_at = ?
             WHERE id = ?",
            params![
                if target.kind() == "ignored" {
                    "ignored"
                } else {
                    "projected"
                },
                now,
                inbound.id
            ],
        )?;
        append_channel_event_tx(
            &tx,
            "channel.inbound.projected",
            &serde_json::json!({
                "projectionId": projection_id,
                "inboundEventId": inbound.id,
                "targetKind": target.kind(),
                "targetId": outcome.target_id,
                "targetJobId": outcome.job.as_ref().map(|job| job.id.clone())
            }),
            now,
        )?;
        let projection =
            get_channel_projection_by_id_tx(&tx, &projection_id)?.ok_or_else(|| {
                SystemServiceError::Invariant(format!(
                    "channel projection insert missing: {projection_id}"
                ))
            })?;
        tx.commit()?;
        Ok(ChannelProjectionReceipt {
            projection,
            job: outcome.job,
        })
    }

    pub fn list_channel_projections(
        &self,
        request: &ListChannelProjections,
    ) -> Result<Vec<ChannelProjectionRecord>> {
        validate_optional_filter("inbound_event_id", request.inbound_event_id.as_deref())?;
        if let Some(target_kind) = &request.target_kind {
            validate_projection_target_kind(target_kind)?;
        }
        let conn = self.connect()?;
        let limit = request.limit.unwrap_or(100).clamp(1, 1000);
        let mut stmt = conn.prepare(&format!(
            "{CHANNEL_PROJECTION_SELECT}
             WHERE (?1 IS NULL OR inbound_event_id = ?1)
               AND (?2 IS NULL OR target_kind = ?2)
             ORDER BY created_at ASC, id ASC
             LIMIT ?3"
        ))?;
        let records = collect_channel_projections(stmt.query_map(
            params![request.inbound_event_id, request.target_kind, limit],
            row_to_channel_projection,
        )?)?;
        Ok(records)
    }
}
