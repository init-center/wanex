use super::wire::project_wire;
use crate::generated::storage_rpc::ConnectorStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    FinishConnectorSession, HeartbeatConnectorSession, ListConnectorCredentials,
    ListConnectorRegistrations, ListConnectorSessions, PutConnectorCredential,
    PutConnectorRegistration, RevokeConnectorCredential, StartConnectorSession, SystemService,
    SystemServiceError, UpdateConnectorRegistrationState,
};

pub(super) fn handle_connector_request(
    service: &SystemService,
    request: ConnectorStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        ConnectorStorageRpcCommand::PutConnectorRegistrationCommand(command) => {
            let request: PutConnectorRegistration = project_wire(command.request)?;
            serde_json::to_value(service.put_connector_registration(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::ListConnectorRegistrationsCommand(command) => {
            let request: ListConnectorRegistrations = project_wire(command.request)?;
            serde_json::to_value(service.list_connector_registrations(&request)?)
                .map_err(Into::into)
        }
        ConnectorStorageRpcCommand::UpdateConnectorRegistrationStateCommand(command) => {
            let request: UpdateConnectorRegistrationState = project_wire(command.request)?;
            serde_json::to_value(service.update_connector_registration_state(&request)?)
                .map_err(Into::into)
        }
        ConnectorStorageRpcCommand::PutConnectorCredentialCommand(command) => {
            let request: PutConnectorCredential = project_wire(command.request)?;
            serde_json::to_value(service.put_connector_credential(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::ListConnectorCredentialsCommand(command) => {
            let request: ListConnectorCredentials = project_wire(command.request)?;
            serde_json::to_value(service.list_connector_credentials(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::RevokeConnectorCredentialCommand(command) => {
            let request: RevokeConnectorCredential = project_wire(command.request)?;
            serde_json::to_value(service.revoke_connector_credential(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::StartConnectorSessionCommand(command) => {
            let request: StartConnectorSession = project_wire(command.request)?;
            serde_json::to_value(service.start_connector_session(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::HeartbeatConnectorSessionCommand(command) => {
            let request: HeartbeatConnectorSession = project_wire(command.request)?;
            serde_json::to_value(service.heartbeat_connector_session(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::FinishConnectorSessionCommand(command) => {
            let request: FinishConnectorSession = project_wire(command.request)?;
            serde_json::to_value(service.finish_connector_session(&request)?).map_err(Into::into)
        }
        ConnectorStorageRpcCommand::ListConnectorSessionsCommand(command) => {
            let request: ListConnectorSessions = project_wire(command.request)?;
            serde_json::to_value(service.list_connector_sessions(&request)?).map_err(Into::into)
        }
    }
}
