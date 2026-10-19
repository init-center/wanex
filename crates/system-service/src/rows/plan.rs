use super::json::json_from_column;
use crate::{
    PlanProposalContentRecord, PlanProposalExecutionBindingRecord, PlanProposalGenerationRecord,
    PlanProposalOperationRecord, PlanProposalRecord, PlanProposalReferenceRecord,
    PlanProposalSourceRecord,
};

pub(crate) fn row_to_plan_proposal(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<PlanProposalRecord> {
    let planning_request_json: String = row.get(8)?;
    let generation_output_json: String = row.get(16)?;
    let steps_json: String = row.get(19)?;
    let references_json: String = row.get(20)?;
    let execution_input_id: Option<String> = row.get(22)?;
    let execution = execution_input_id
        .map(|input_id| {
            Ok::<PlanProposalExecutionBindingRecord, rusqlite::Error>(
                PlanProposalExecutionBindingRecord {
                    input_id,
                    turn_id: required_plan_execution_column(row, 23, "turn_id")?,
                    job_id: required_plan_execution_column(row, 24, "job_id")?,
                    execution_binding_digest: required_plan_execution_column(
                        row,
                        25,
                        "execution_binding_digest",
                    )?,
                    digest: required_plan_execution_column(row, 26, "digest")?,
                    bound_at: row
                        .get::<_, Option<i64>>(27)?
                        .ok_or_else(|| invalid_plan_execution_column(27, "bound_at"))?,
                },
            )
        })
        .transpose()?;
    Ok(PlanProposalRecord {
        id: row.get(0)?,
        principal_id: row.get(1)?,
        revision: row.get(2)?,
        source: PlanProposalSourceRecord {
            session_id: row.get(3)?,
            head_sequence: row.get(4)?,
            head_message_id: row.get(5)?,
            head_turn_id: row.get(6)?,
            analysis_input_digest: row.get(7)?,
            planning_request: json_from_column(&planning_request_json, 8)?,
        },
        generation: PlanProposalGenerationRecord {
            endpoint_id: row.get(9)?,
            endpoint_digest: row.get(10)?,
            protocol_id: row.get(11)?,
            provider_id: row.get(12)?,
            model_id: row.get(13)?,
            generated_at: row.get(14)?,
            output_digest: row.get(15)?,
            output: json_from_column(&generation_output_json, 16)?,
        },
        title: row.get(17)?,
        summary: row.get(18)?,
        steps: json_from_column(&steps_json, 19)?,
        references: plan_references_from_json(&references_json, 20)?,
        state: row.get(21)?,
        execution,
        created_at: row.get(28)?,
        updated_at: row.get(29)?,
        decided_at: row.get(30)?,
    })
}

pub(crate) fn row_to_plan_proposal_operation(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<PlanProposalOperationRecord> {
    let content_json: Option<String> = row.get(9)?;
    let content = content_json
        .map(|raw| json_from_column::<PlanProposalContentRecord>(&raw, 9))
        .transpose()?;
    Ok(PlanProposalOperationRecord {
        id: row.get(0)?,
        proposal_id: row.get(1)?,
        operation: row.get(2)?,
        actor_kind: row.get(3)?,
        actor_id: row.get(4)?,
        from_state: row.get(5)?,
        to_state: row.get(6)?,
        from_revision: row.get(7)?,
        to_revision: row.get(8)?,
        content,
        reason: row.get(10)?,
        created_at: row.get(11)?,
    })
}

fn required_plan_execution_column(
    row: &rusqlite::Row<'_>,
    column: usize,
    name: &str,
) -> rusqlite::Result<String> {
    row.get::<_, Option<String>>(column)?
        .ok_or_else(|| invalid_plan_execution_column(column, name))
}

fn invalid_plan_execution_column(column: usize, name: &str) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        column,
        rusqlite::types::Type::Null,
        Box::new(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("plan execution binding is missing {name}"),
        )),
    )
}

fn plan_references_from_json(
    raw: &str,
    column: usize,
) -> rusqlite::Result<Vec<PlanProposalReferenceRecord>> {
    json_from_column(raw, column)
}
