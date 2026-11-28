use super::wire::{encode_response, project_wire};
use crate::generated::storage_rpc::PluginStorageRpcCommand;
use wanex_system_service::{
    ActivatePluginInstall, GetPluginActionExecutionAdmission, GetPluginInstall, GetPluginManifest,
    ListPluginInstalls, ListPluginManifests, PutPluginInstall, PutPluginManifest,
    SubmitPluginAction, SystemService, SystemServiceError, UpdatePluginInstallState,
    UpdatePluginManifestState,
};

pub(super) fn handle_plugin_request(
    service: &SystemService,
    request: PluginStorageRpcCommand,
) -> Result<String, SystemServiceError> {
    match request {
        PluginStorageRpcCommand::PutPluginManifestCommand(command) => {
            let request: PutPluginManifest = project_wire(command.request)?;
            encode_response(service.put_plugin_manifest(&request)?)
        }
        PluginStorageRpcCommand::GetPluginManifestCommand(command) => {
            let request: GetPluginManifest = project_wire(command.request)?;
            encode_response(service.get_plugin_manifest(&request)?)
        }
        PluginStorageRpcCommand::ListPluginManifestsCommand(command) => {
            let request: ListPluginManifests = project_wire(command.request)?;
            encode_response(service.list_plugin_manifests(&request)?)
        }
        PluginStorageRpcCommand::PutPluginInstallCommand(command) => {
            let request: PutPluginInstall = project_wire(command.request)?;
            encode_response(service.put_plugin_install(&request)?)
        }
        PluginStorageRpcCommand::ActivatePluginInstallCommand(command) => {
            let request: ActivatePluginInstall = project_wire(command.request)?;
            encode_response(service.activate_plugin_install(&request)?)
        }
        PluginStorageRpcCommand::GetPluginInstallCommand(command) => {
            let request: GetPluginInstall = project_wire(command.request)?;
            encode_response(service.get_plugin_install(&request)?)
        }
        PluginStorageRpcCommand::ListPluginInstallsCommand(command) => {
            let request: ListPluginInstalls = project_wire(command.request)?;
            encode_response(service.list_plugin_installs(&request)?)
        }
        PluginStorageRpcCommand::UpdatePluginInstallStateCommand(command) => {
            let request: UpdatePluginInstallState = project_wire(command.request)?;
            encode_response(service.update_plugin_install_state(&request)?)
        }
        PluginStorageRpcCommand::UpdatePluginManifestStateCommand(command) => {
            let request: UpdatePluginManifestState = project_wire(command.request)?;
            encode_response(service.update_plugin_manifest_state(&request)?)
        }
        PluginStorageRpcCommand::GetPluginActionExecutionAdmissionCommand(command) => {
            let request: GetPluginActionExecutionAdmission = project_wire(command.request)?;
            encode_response(service.get_plugin_action_execution_admission(&request)?)
        }
        PluginStorageRpcCommand::SubmitPluginActionCommand(command) => {
            let request: SubmitPluginAction = project_wire(command.request)?;
            encode_response(service.submit_plugin_action(&request)?)
        }
    }
}
