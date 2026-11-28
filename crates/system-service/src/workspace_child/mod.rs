use crate::Result;
use base64::Engine;
use std::io;

mod ownership;
#[cfg(unix)]
mod process_group;
mod protocol;
mod pty;
mod runner;
mod sandbox;
#[cfg(any(windows, test))]
mod win_command;

#[cfg(all(test, unix))]
mod tests;

#[cfg(all(test, unix))]
use ownership::ChildOwnership;
#[cfg(all(test, unix))]
use protocol::{ControlFrame, ControlResult, Event, StartFrame};
#[cfg(all(test, unix))]
use runner::run_child_loop;
#[cfg(all(test, unix))]
use std::process::{Child, Command};
#[cfg(all(test, unix))]
use std::sync::mpsc;

use protocol::{invalid_input, read_frame, validate_start, MAX_STDIN_BYTES};

pub fn run_workspace_child_helper() -> Result<()> {
    let start = {
        let stdin = io::stdin();
        let mut input = stdin.lock();
        read_frame::<protocol::StartFrame>(&mut input)?
            .ok_or_else(|| invalid_input("workspace child start frame is missing"))?
    };
    validate_start(&start)?;
    let stdin_bytes = match start.stdin_base64.as_deref() {
        Some(value) => base64::engine::general_purpose::STANDARD
            .decode(value)
            .map_err(|_| invalid_input("workspace child stdin is not valid base64"))?,
        None => Vec::new(),
    };
    if stdin_bytes.len() > MAX_STDIN_BYTES {
        return Err(invalid_input("workspace child stdin exceeds its limit"));
    }

    if start.terminal.unwrap_or(false) {
        return pty::run_terminal_child(&start);
    }

    runner::run_pipe_child(&start, stdin_bytes)
}
