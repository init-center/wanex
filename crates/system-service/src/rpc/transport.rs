use super::{
    channel::handle_channel_request,
    connector::handle_connector_request,
    context::handle_context_request,
    delegation::handle_delegation_request,
    media_generation::handle_media_generation_request,
    objective::handle_objective_request,
    plan::handle_plan_request,
    plugin::handle_plugin_request,
    protocol::{parse_request_envelope, protocol_descriptor_json, ParsedRequest, ProtocolFailure},
    response::{protocol_error_response, response_for_result, success_response},
    runtime::handle_runtime_request,
    scheduler::handle_scheduler_request,
    sessions::handle_sessions_request,
    team::handle_team_request,
    tools::handle_tools_request,
    workspace::handle_workspace_request,
    RpcOutput,
};
use crate::generated::storage_rpc::StorageRpcDomain;
use serde_json::{Map, Value};
use std::{
    io::{self, BufRead, Read, Write},
    path::PathBuf,
};
use wanex_system_service::{SystemService, SystemServiceError};

fn dispatch_domain(
    service: &SystemService,
    domain: StorageRpcDomain,
    command: &str,
    body: Map<String, Value>,
) -> Result<String, SystemServiceError> {
    match domain {
        StorageRpcDomain::Describe => Ok(protocol_descriptor_json()),
        StorageRpcDomain::Runtime => handle_runtime_request(service, command, body),
        StorageRpcDomain::Sessions => handle_sessions_request(service, command, body),
        StorageRpcDomain::Context => handle_context_request(service, command, body),
        StorageRpcDomain::Scheduler => handle_scheduler_request(service, command, body),
        StorageRpcDomain::Tools => handle_tools_request(service, command, body),
        StorageRpcDomain::Workspace => handle_workspace_request(service, command, body),
        StorageRpcDomain::Plan => handle_plan_request(service, command, body),
        StorageRpcDomain::Objective => handle_objective_request(service, command, body),
        StorageRpcDomain::Delegation => handle_delegation_request(service, command, body),
        StorageRpcDomain::Team => handle_team_request(service, command, body),
        StorageRpcDomain::Plugin => handle_plugin_request(service, command, body),
        StorageRpcDomain::Connector => handle_connector_request(service, command, body),
        StorageRpcDomain::Channel => handle_channel_request(service, command, body),
        StorageRpcDomain::MediaGeneration => {
            handle_media_generation_request(service, command, body)
        }
    }
}

pub fn run_once(store_dir: PathBuf) -> RpcOutput {
    match read_request().and_then(parse_request_envelope) {
        Ok(ParsedRequest {
            request_id,
            domain: StorageRpcDomain::Describe,
            ..
        }) => success_response(request_id, protocol_descriptor_json()),
        Ok(ParsedRequest {
            request_id,
            domain,
            command,
            body,
        }) => {
            let result = SystemService::open(store_dir)
                .and_then(|service| dispatch_domain(&service, domain, &command, body));
            response_for_result(Some(request_id), result)
        }
        Err(error) => protocol_error_response(error),
    }
}

pub fn run_serve(store_dir: PathBuf) -> Result<(), SystemServiceError> {
    let service = SystemService::open(store_dir)?;
    let stdin = io::stdin();
    let stdout = std::sync::Mutex::new(io::stdout());
    std::thread::scope(|scope| {
        let (sender, receiver) = std::sync::mpsc::sync_channel::<(String, Map<String, Value>)>(2);
        let worker = scope.spawn(|| {
            run_image_worker(receiver, &stdout, |body| {
                handle_runtime_request(&service, "prepare-image-resource", body)
            })
        });
        let result = (|| -> Result<(), SystemServiceError> {
            for line in stdin.lock().lines() {
                let line = line?;
                if line.trim().is_empty() {
                    continue;
                }
                let response = match parse_request_envelope(line) {
                    Ok(ParsedRequest {
                        request_id,
                        domain: StorageRpcDomain::Describe,
                        ..
                    }) => success_response(request_id, protocol_descriptor_json()),
                    Ok(ParsedRequest {
                        request_id,
                        domain: StorageRpcDomain::Runtime,
                        command,
                        body,
                    }) if command == "prepare-image-resource" => {
                        match sender.try_send((request_id, body)) {
                            Ok(()) => continue,
                            Err(std::sync::mpsc::TrySendError::Full((request_id, _))) => {
                                response_for_result(
                                    Some(request_id),
                                    Err(SystemServiceError::Conflict(
                                        "image processing capacity exhausted".into(),
                                    )),
                                )
                            }
                            Err(std::sync::mpsc::TrySendError::Disconnected(_)) => {
                                return Err(SystemServiceError::Invariant(
                                    "image processing worker stopped".into(),
                                ))
                            }
                        }
                    }
                    Ok(ParsedRequest {
                        request_id,
                        domain,
                        command,
                        body,
                    }) => response_for_result(
                        Some(request_id),
                        dispatch_domain(&service, domain, &command, body),
                    ),
                    Err(error) => protocol_error_response(error),
                };
                write_response(&stdout, response)?;
            }
            Ok(())
        })();
        drop(sender);
        let worker_result = worker.join().map_err(|_| {
            SystemServiceError::Invariant("image processing worker panicked".into())
        })?;
        result.and(worker_result)
    })
}

fn run_image_worker<W: Write>(
    receiver: std::sync::mpsc::Receiver<(String, Map<String, Value>)>,
    stdout: &std::sync::Mutex<W>,
    mut prepare: impl FnMut(Map<String, Value>) -> Result<String, SystemServiceError>,
) -> Result<(), SystemServiceError> {
    for (request_id, body) in receiver {
        let response = response_for_result(Some(request_id), prepare(body));
        write_response(stdout, response)?;
    }
    Ok(())
}

fn write_response<W: Write>(
    stdout: &std::sync::Mutex<W>,
    response: RpcOutput,
) -> Result<(), SystemServiceError> {
    let mut writer = stdout
        .lock()
        .map_err(|_| SystemServiceError::Invariant("RPC output lock poisoned".into()))?;
    writeln!(writer, "{}", response.response_json)?;
    writer.flush()?;
    Ok(())
}

fn read_request() -> Result<String, ProtocolFailure> {
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .map_err(|error| ProtocolFailure {
            request_id: None,
            code: "invalid_storage_rpc_envelope",
            message: error.to_string(),
        })?;
    Ok(input)
}

#[cfg(test)]
mod image_lane_tests {
    use super::*;
    use serde_json::Value;
    use std::sync::{mpsc, Mutex};

    #[test]
    fn image_lane_is_bounded_and_does_not_hold_response_lock_while_processing() {
        let output = Mutex::new(Vec::<u8>::new());
        let (sender, receiver) = mpsc::sync_channel(2);
        let (started, wait_started) = mpsc::sync_channel(0);
        let (resume, wait_resume) = mpsc::sync_channel(0);
        let request = || Map::new();
        std::thread::scope(|scope| {
            let output = &output;
            let worker = scope.spawn(move || {
                let mut first = true;
                run_image_worker(receiver, output, |_| {
                    if first {
                        first = false;
                        started.send(()).unwrap();
                        wait_resume.recv().unwrap();
                    }
                    Ok("null".to_string())
                })
            });
            sender.send(("running".into(), request())).unwrap();
            wait_started.recv().unwrap();
            sender.try_send(("queued_1".into(), request())).unwrap();
            sender.try_send(("queued_2".into(), request())).unwrap();
            assert!(matches!(
                sender.try_send(("overflow".into(), request())),
                Err(mpsc::TrySendError::Full(_))
            ));
            write_response(
                output,
                response_for_result(Some("ordinary".into()), Ok("null".to_string())),
            )
            .unwrap();
            assert!(String::from_utf8(output.lock().unwrap().clone())
                .unwrap()
                .contains("ordinary"));
            resume.send(()).unwrap();
            drop(sender);
            worker.join().unwrap().unwrap();
        });
        let bytes = output.into_inner().unwrap();
        let responses: Vec<Value> = String::from_utf8(bytes)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let ids: Vec<_> = responses
            .iter()
            .map(|v| v["request_id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["ordinary", "running", "queued_1", "queued_2"]);
    }
}
