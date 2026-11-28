use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::ConnectorStorageRpcCommand;
use wanex_system_service::{
    FinishConnectorSession, HeartbeatConnectorSession, ListConnectorCredentials,
    ListConnectorRegistrations, ListConnectorSessions, PutConnectorCredential,
    PutConnectorRegistration, RevokeConnectorCredential, StartConnectorSession, SystemService,
    SystemServiceError, UpdateConnectorRegistrationState,
};

pub(super) fn handle_connector_request(
    service: &SystemService,
    request: ConnectorStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        ConnectorStorageRpcCommand::PutConnectorRegistrationCommand(command) => {
            let request: PutConnectorRegistration = project_wire(command.request)?;
            encode_response(service.put_connector_registration(&request)?)
        }
        ConnectorStorageRpcCommand::ListConnectorRegistrationsCommand(command) => {
            let request: ListConnectorRegistrations = project_wire(command.request)?;
            encode_response(service.list_connector_registrations(&request)?)
        }
        ConnectorStorageRpcCommand::UpdateConnectorRegistrationStateCommand(command) => {
            let request: UpdateConnectorRegistrationState = project_wire(command.request)?;
            encode_response(service.update_connector_registration_state(&request)?)
        }
        ConnectorStorageRpcCommand::PutConnectorCredentialCommand(command) => {
            let request: PutConnectorCredential = project_wire(command.request)?;
            encode_response(service.put_connector_credential(&request)?)
        }
        ConnectorStorageRpcCommand::ListConnectorCredentialsCommand(command) => {
            let request: ListConnectorCredentials = project_wire(command.request)?;
            encode_response(service.list_connector_credentials(&request)?)
        }
        ConnectorStorageRpcCommand::RevokeConnectorCredentialCommand(command) => {
            let request: RevokeConnectorCredential = project_wire(command.request)?;
            encode_response(service.revoke_connector_credential(&request)?)
        }
        ConnectorStorageRpcCommand::StartConnectorSessionCommand(command) => {
            let request: StartConnectorSession = project_wire(command.request)?;
            encode_response(service.start_connector_session(&request)?)
        }
        ConnectorStorageRpcCommand::HeartbeatConnectorSessionCommand(command) => {
            let request: HeartbeatConnectorSession = project_wire(command.request)?;
            encode_response(service.heartbeat_connector_session(&request)?)
        }
        ConnectorStorageRpcCommand::FinishConnectorSessionCommand(command) => {
            let request: FinishConnectorSession = project_wire(command.request)?;
            encode_response(service.finish_connector_session(&request)?)
        }
        ConnectorStorageRpcCommand::ListConnectorSessionsCommand(command) => {
            let request: ListConnectorSessions = project_wire(command.request)?;
            encode_response(service.list_connector_sessions(&request)?)
        }
    }
}
