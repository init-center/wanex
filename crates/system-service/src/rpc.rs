mod channel;
mod connector;
mod context;
mod delegation;
mod media_generation;
mod objective;
mod plan;
mod plugin;
mod protocol;
mod response;
mod runtime;
mod scheduler;
mod sessions;
mod team;
mod tools;
mod transport;
mod wire;
mod workspace;

pub use response::response_for_result;

pub use transport::{run_once, run_serve};

const STORAGE_RPC_VERSION: i64 = 1;

pub struct RpcOutput {
    pub response_json: String,
    pub ok: bool,
}
