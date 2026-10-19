use super::wire::project_wire;
use crate::generated::storage_rpc::PluginStorageRpcCommand;
use serde_json::Value;
use wanex_system_service::{
    ActivatePluginInstall, GetPluginActionExecutionAdmission, GetPluginInstall, GetPluginManifest,
    ListPluginInstalls, ListPluginManifests, PutPluginInstall, PutPluginManifest,
    SubmitPluginAction, SystemService, SystemServiceError, UpdatePluginInstallState,
    UpdatePluginManifestState,
};

pub(super) fn handle_plugin_request(
    service: &SystemService,
    request: PluginStorageRpcCommand,
) -> Result<Value, SystemServiceError> {
    match request {
        PluginStorageRpcCommand::PutPluginManifestCommand(command) => {
            let request: PutPluginManifest = project_wire(command.request)?;
            serde_json::to_value(service.put_plugin_manifest(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::GetPluginManifestCommand(command) => {
            let request: GetPluginManifest = project_wire(command.request)?;
            serde_json::to_value(service.get_plugin_manifest(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::ListPluginManifestsCommand(command) => {
            let request: ListPluginManifests = project_wire(command.request)?;
            serde_json::to_value(service.list_plugin_manifests(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::PutPluginInstallCommand(command) => {
            let request: PutPluginInstall = project_wire(command.request)?;
            serde_json::to_value(service.put_plugin_install(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::ActivatePluginInstallCommand(command) => {
            let request: ActivatePluginInstall = project_wire(command.request)?;
            serde_json::to_value(service.activate_plugin_install(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::GetPluginInstallCommand(command) => {
            let request: GetPluginInstall = project_wire(command.request)?;
            serde_json::to_value(service.get_plugin_install(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::ListPluginInstallsCommand(command) => {
            let request: ListPluginInstalls = project_wire(command.request)?;
            serde_json::to_value(service.list_plugin_installs(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::UpdatePluginInstallStateCommand(command) => {
            let request: UpdatePluginInstallState = project_wire(command.request)?;
            serde_json::to_value(service.update_plugin_install_state(&request)?).map_err(Into::into)
        }
        PluginStorageRpcCommand::UpdatePluginManifestStateCommand(command) => {
            let request: UpdatePluginManifestState = project_wire(command.request)?;
            serde_json::to_value(service.update_plugin_manifest_state(&request)?)
                .map_err(Into::into)
        }
        PluginStorageRpcCommand::GetPluginActionExecutionAdmissionCommand(command) => {
            let request: GetPluginActionExecutionAdmission = project_wire(command.request)?;
            serde_json::to_value(service.get_plugin_action_execution_admission(&request)?)
                .map_err(Into::into)
        }
        PluginStorageRpcCommand::SubmitPluginActionCommand(command) => {
            let request: SubmitPluginAction = project_wire(command.request)?;
            serde_json::to_value(service.submit_plugin_action(&request)?).map_err(Into::into)
        }
    }
}
