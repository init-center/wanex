use crate::{Result, SystemServiceError};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};
use std::io::{self, BufRead, Read, Write};
use std::sync::mpsc::Sender;
use std::thread;

pub(super) const PROTOCOL: u8 = 1;
pub(super) const MAX_FRAME_BYTES: usize = 2 * 1024 * 1024;
pub(super) const MAX_ARGUMENTS: usize = 256;
pub(super) const MAX_ARGUMENT_BYTES: usize = 64 * 1024;
pub(super) const MAX_ENVIRONMENT_ENTRIES: usize = 512;
pub(super) const MAX_STDIN_BYTES: usize = 1024 * 1024;
pub(super) const MAX_OUTPUT_BYTES: u64 = 50 * 1024 * 1024;
pub(super) const OUTPUT_CHUNK_BYTES: usize = 16 * 1024;
pub(super) const DEFAULT_GRACE_MS: u64 = 250;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SandboxSpec {
    pub(super) mode: String,
    pub(super) writable_roots: Vec<String>,
    #[serde(default)]
    pub(super) read_only_subpaths: Vec<String>,
    pub(super) network: String,
    pub(super) temp_dir: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct StartFrame {
    pub(super) protocol: u8,
    pub(super) kind: String,
    pub(super) run_id: String,
    pub(super) attempt_id: String,
    pub(super) child_id: String,
    pub(super) claim_token_sha256: String,
    pub(super) program: String,
    pub(super) args: Vec<String>,
    pub(super) cwd: String,
    pub(super) environment: BTreeMap<String, String>,
    pub(super) stdin_mode: String,
    pub(super) stdin_base64: Option<String>,
    pub(super) stdout_limit_bytes: u64,
    pub(super) stderr_limit_bytes: u64,
    pub(super) termination_grace_ms: Option<u64>,
    pub(super) terminal: Option<bool>,
    #[serde(default)]
    pub(super) stream_unbounded: bool,
    pub(super) terminal_columns: Option<u16>,
    pub(super) terminal_rows: Option<u16>,
    #[serde(default)]
    pub(super) sandbox: Option<SandboxSpec>,
}

#[derive(Debug, Deserialize)]
pub(super) struct ControlFrame {
    pub(super) protocol: u8,
    pub(super) run_id: String,
    pub(super) attempt_id: String,
    pub(super) child_id: String,
    pub(super) claim_token_sha256: String,
    #[serde(flatten)]
    pub(super) command: ControlCommand,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "command", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum ControlCommand {
    Terminate { reason: TerminateReason },
    Stdin { data_base64: String },
    StdinClose {},
    Resize { columns: u16, rows: u16 },
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum TerminateReason {
    Cancelled,
    TimedOut,
}

#[derive(Debug, Serialize)]
pub(super) struct ReadyFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) run_id: &'a str,
    pub(super) attempt_id: &'a str,
    pub(super) child_id: &'a str,
    pub(super) claim_token_sha256: &'a str,
}

#[derive(Debug, Serialize)]
pub(super) struct OutputFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) run_id: &'a str,
    pub(super) attempt_id: &'a str,
    pub(super) child_id: &'a str,
    pub(super) claim_token_sha256: &'a str,
    pub(super) data_base64: String,
}

#[derive(Debug, Serialize)]
pub(super) struct TerminalFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) run_id: &'a str,
    pub(super) attempt_id: &'a str,
    pub(super) child_id: &'a str,
    pub(super) claim_token_sha256: &'a str,
    pub(super) exit_code: Option<i32>,
    pub(super) signal: Option<String>,
    pub(super) termination: &'static str,
    pub(super) cleanup: &'static str,
    pub(super) cleanup_error: Option<&'static str>,
    pub(super) stdout_observed_bytes: u64,
    pub(super) stderr_observed_bytes: u64,
    pub(super) stdout_truncated: bool,
    pub(super) stderr_truncated: bool,
}

#[derive(Debug, Serialize)]
pub(super) struct InteractiveTerminalFrame<'a> {
    pub(super) protocol: u8,
    pub(super) kind: &'static str,
    pub(super) run_id: &'a str,
    pub(super) attempt_id: &'a str,
    pub(super) child_id: &'a str,
    pub(super) claim_token_sha256: &'a str,
    pub(super) exit_code: Option<i32>,
    pub(super) signal: Option<String>,
    pub(super) termination: &'static str,
    pub(super) cleanup: &'static str,
    pub(super) cleanup_error: Option<&'static str>,
    pub(super) output_observed_bytes: u64,
    pub(super) output_truncated: bool,
}

pub(super) enum Event {
    Stdout(Vec<u8>),
    Stderr(Vec<u8>),
    StdoutClosed,
    StderrClosed,
    Control(ControlResult),
}

pub(super) enum ControlResult {
    Frame(ControlFrame),
    Eof,
    Invalid,
}

pub(super) enum TerminationRequest {
    Cancelled,
    TimedOut,
    PipeEof,
}

impl TerminationRequest {
    pub(super) fn label(&self) -> &'static str {
        match self {
            Self::Cancelled => "cancelled",
            Self::TimedOut => "timed_out",
            Self::PipeEof => "pipe_eof",
        }
    }
}

pub(super) struct OutputState {
    pub(super) observed: u64,
    limit: u64,
    streamed: u64,
    retain_buffered: bool,
    stream_unbounded: bool,
    head: Vec<u8>,
    tail: VecDeque<u8>,
}

impl OutputState {
    pub(super) fn new(limit: u64) -> Result<Self> {
        Self::with_retention(limit, true, false)
    }

    pub(super) fn new_streaming(limit: u64) -> Result<Self> {
        Self::with_retention(limit, false, false)
    }

    pub(super) fn new_unbounded_streaming(limit: u64) -> Result<Self> {
        Self::with_retention(limit, false, true)
    }

    fn with_retention(limit: u64, retain_buffered: bool, stream_unbounded: bool) -> Result<Self> {
        if limit > MAX_OUTPUT_BYTES {
            return Err(SystemServiceError::InvalidInput(
                "workspace child output limit exceeds the hard maximum".to_string(),
            ));
        }
        Ok(Self {
            observed: 0,
            limit,
            streamed: 0,
            retain_buffered,
            stream_unbounded,
            head: Vec::new(),
            tail: VecDeque::new(),
        })
    }

    pub(super) fn append(&mut self, bytes: &[u8]) -> Vec<u8> {
        self.observed = self.observed.saturating_add(bytes.len() as u64);
        let live = if self.stream_unbounded {
            self.streamed = self.streamed.saturating_add(bytes.len() as u64);
            bytes.to_vec()
        } else {
            let live_limit = self.limit.saturating_sub(self.streamed) as usize;
            let live_size = live_limit.min(bytes.len());
            self.streamed = self.streamed.saturating_add(live_size as u64);
            bytes[..live_size].to_vec()
        };
        if !self.retain_buffered {
            return live;
        }
        let head_limit = self.limit.div_ceil(2) as usize;
        let tail_limit = (self.limit / 2) as usize;
        let mut offset = 0;
        if self.head.len() < head_limit {
            let retained = (head_limit - self.head.len()).min(bytes.len());
            self.head.extend_from_slice(&bytes[..retained]);
            offset = retained;
        }
        if tail_limit == 0 || offset >= bytes.len() {
            return live;
        }
        let remaining = &bytes[offset..];
        if remaining.len() >= tail_limit {
            self.tail.clear();
            self.tail.extend(&remaining[remaining.len() - tail_limit..]);
        } else {
            let excess = (self.tail.len() + remaining.len()).saturating_sub(tail_limit);
            if excess > 0 {
                self.tail.drain(..excess);
            }
            self.tail.extend(remaining);
        }
        live
    }

    pub(super) fn retained(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(self.head.len() + self.tail.len());
        bytes.extend_from_slice(&self.head);
        let (front, back) = self.tail.as_slices();
        bytes.extend_from_slice(front);
        bytes.extend_from_slice(back);
        bytes
    }

    pub(super) fn truncated(&self) -> bool {
        self.observed > self.limit
    }
}

pub(super) fn write_output(
    output: &mut impl Write,
    start: &StartFrame,
    kind: &'static str,
    bytes: &[u8],
) -> Result<()> {
    for chunk in bytes.chunks(OUTPUT_CHUNK_BYTES) {
        write_json(
            output,
            &OutputFrame {
                protocol: PROTOCOL,
                kind,
                run_id: &start.run_id,
                attempt_id: &start.attempt_id,
                child_id: &start.child_id,
                claim_token_sha256: &start.claim_token_sha256,
                data_base64: base64::engine::general_purpose::STANDARD.encode(chunk),
            },
        )?;
    }
    Ok(())
}

pub(super) fn spawn_output_reader(
    stream: Option<impl Read + Send + 'static>,
    sender: Sender<Event>,
    stderr: bool,
) {
    thread::spawn(move || {
        let Some(mut stream) = stream else {
            let _ = sender.send(if stderr {
                Event::StderrClosed
            } else {
                Event::StdoutClosed
            });
            return;
        };
        let mut buffer = [0_u8; OUTPUT_CHUNK_BYTES];
        loop {
            match stream.read(&mut buffer) {
                Ok(0) => {
                    let _ = sender.send(if stderr {
                        Event::StderrClosed
                    } else {
                        Event::StdoutClosed
                    });
                    return;
                }
                Ok(size) => {
                    let event = if stderr {
                        Event::Stderr(buffer[..size].to_vec())
                    } else {
                        Event::Stdout(buffer[..size].to_vec())
                    };
                    if sender.send(event).is_err() {
                        return;
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => {
                    let _ = sender.send(if stderr {
                        Event::StderrClosed
                    } else {
                        Event::StdoutClosed
                    });
                    return;
                }
            }
        }
    });
}

pub(super) fn read_control(mut input: impl BufRead, sender: Sender<Event>) {
    loop {
        match read_line(&mut input) {
            Ok(Some(line)) => {
                let result = serde_json::from_str::<ControlFrame>(&line)
                    .map(ControlResult::Frame)
                    .unwrap_or(ControlResult::Invalid);
                if sender.send(Event::Control(result)).is_err() {
                    return;
                }
            }
            Ok(None) => {
                let _ = sender.send(Event::Control(ControlResult::Eof));
                return;
            }
            Err(_) => {
                let _ = sender.send(Event::Control(ControlResult::Invalid));
                return;
            }
        }
    }
}

pub(super) fn read_frame<T: for<'de> Deserialize<'de>>(
    input: &mut impl BufRead,
) -> Result<Option<T>> {
    let Some(line) = read_line(input)? else {
        return Ok(None);
    };
    serde_json::from_str(&line)
        .map(Some)
        .map_err(|_| invalid_input("workspace child frame is invalid JSON"))
}

fn read_line(input: &mut impl BufRead) -> Result<Option<String>> {
    let mut raw = Vec::new();
    let mut found_newline = false;
    loop {
        let available = match input.fill_buf() {
            Ok(buf) => buf,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error.into()),
        };
        if available.is_empty() {
            break;
        }
        let consume = if let Some(pos) = available.iter().position(|byte| *byte == b'\n') {
            found_newline = true;
            pos + 1
        } else {
            available.len()
        };
        if raw.len().saturating_add(consume) > MAX_FRAME_BYTES {
            input.consume(consume);
            return Err(invalid_input("workspace child frame exceeded its limit"));
        }
        raw.extend_from_slice(&available[..consume]);
        input.consume(consume);
        if found_newline {
            break;
        }
    }
    if raw.is_empty() {
        return Ok(None);
    }
    if !found_newline {
        return Err(invalid_input("workspace child frame exceeded its limit"));
    }
    raw.pop();
    if raw.last() == Some(&b'\r') {
        raw.pop();
    }
    String::from_utf8(raw)
        .map(Some)
        .map_err(|_| invalid_input("workspace child frame is not valid UTF-8"))
}

pub(super) fn validate_start(start: &StartFrame) -> Result<()> {
    if start.protocol != PROTOCOL || start.kind != "workspace_child_start" {
        return Err(invalid_input(
            "workspace child start frame is not supported",
        ));
    }
    if !matches!(start.stdin_mode.as_str(), "closed" | "open") {
        return Err(invalid_input("workspace child stdin mode is invalid"));
    }
    let terminal = start.terminal.unwrap_or(false);
    if terminal {
        if start.stdin_mode != "open"
            || start.stderr_limit_bytes != 0
            || start.terminal_columns.is_none()
            || start.terminal_rows.is_none()
            || start
                .stdin_base64
                .as_deref()
                .is_some_and(|value| !value.is_empty())
        {
            return Err(invalid_input(
                "workspace child terminal start frame is incomplete",
            ));
        }
        let columns = start.terminal_columns.unwrap_or_default();
        let rows = start.terminal_rows.unwrap_or_default();
        if !(1..=1_000).contains(&columns) || !(1..=1_000).contains(&rows) {
            return Err(invalid_input("workspace child terminal size is invalid"));
        }
    } else if start.terminal_columns.is_some() || start.terminal_rows.is_some() {
        return Err(invalid_input(
            "workspace child non-terminal start frame contains terminal size",
        ));
    }
    if !opaque_id(&start.run_id)
        || !opaque_id(&start.attempt_id)
        || !opaque_id(&start.child_id)
        || start.program.is_empty()
        || start.cwd.is_empty()
        || start.program.contains('\0')
        || start.cwd.contains('\0')
        || start.args.iter().any(|value| value.contains('\0'))
    {
        return Err(invalid_input(
            "workspace child start frame contains invalid input",
        ));
    }
    if !is_sha256(&start.claim_token_sha256)
        || start.args.len() > MAX_ARGUMENTS
        || start.args.iter().map(|value| value.len()).sum::<usize>() > MAX_ARGUMENT_BYTES
        || start.environment.len() > MAX_ENVIRONMENT_ENTRIES
        || start
            .environment
            .keys()
            .any(|key| key.is_empty() || key.contains('\0'))
        || start.environment.values().any(|value| value.contains('\0'))
    {
        return Err(invalid_input(
            "workspace child start frame exceeds its limits",
        ));
    }
    if start.termination_grace_ms.unwrap_or(DEFAULT_GRACE_MS) > 60_000 {
        return Err(invalid_input(
            "workspace child termination grace exceeds its limit",
        ));
    }
    if let Some(sandbox) = start.sandbox.as_ref() {
        validate_sandbox(sandbox)?;
    }
    let _ = OutputState::new(start.stdout_limit_bytes)?;
    let _ = OutputState::new(start.stderr_limit_bytes)?;
    Ok(())
}

fn validate_sandbox(sandbox: &SandboxSpec) -> Result<()> {
    if !matches!(sandbox.mode.as_str(), "read_only" | "workspace_write") {
        return Err(invalid_input("workspace child sandbox mode is invalid"));
    }
    if !matches!(sandbox.network.as_str(), "denied" | "unrestricted") {
        return Err(invalid_input("workspace child sandbox network is invalid"));
    }
    if sandbox.mode == "read_only" && !sandbox.writable_roots.is_empty() {
        return Err(invalid_input(
            "workspace child read-only sandbox cannot grant writable roots",
        ));
    }
    if sandbox.writable_roots.len() > 64 || sandbox.read_only_subpaths.len() > 64 {
        return Err(invalid_input(
            "workspace child sandbox path list exceeds its limit",
        ));
    }
    for path in sandbox
        .writable_roots
        .iter()
        .chain(sandbox.read_only_subpaths.iter())
        .chain(sandbox.temp_dir.iter())
    {
        if path.is_empty()
            || path.len() > 4096
            || path.contains('\0')
            || !std::path::Path::new(path).is_absolute()
        {
            return Err(invalid_input(
                "workspace child sandbox path must be a bounded absolute path",
            ));
        }
    }
    Ok(())
}

fn opaque_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(super) fn control_matches(frame: &ControlFrame, start: &StartFrame) -> bool {
    frame.protocol == PROTOCOL
        && frame.run_id == start.run_id
        && frame.attempt_id == start.attempt_id
        && frame.child_id == start.child_id
        && frame.claim_token_sha256 == start.claim_token_sha256
}

pub(super) fn write_json(output: &mut impl Write, value: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut *output, value)?;
    output.write_all(b"\n")?;
    output.flush()?;
    Ok(())
}

pub(super) fn invalid_input(message: &str) -> SystemServiceError {
    SystemServiceError::InvalidInput(message.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn control_frame_tagged_enum_enforces_command_fields() {
        let base = |extra: &str| {
            format!(
                r#"{{"protocol":1,"run_id":"r","attempt_id":"a","child_id":"c","claim_token_sha256":"{}","command":{extra}}}"#,
                "a".repeat(64)
            )
        };
        assert!(matches!(
            serde_json::from_str::<ControlFrame>(&base(r#""terminate","reason":"cancelled""#))
                .unwrap()
                .command,
            ControlCommand::Terminate {
                reason: TerminateReason::Cancelled
            }
        ));
        assert!(matches!(
            serde_json::from_str::<ControlFrame>(&base(r#""stdin","data_base64":"YQ==""#))
                .unwrap()
                .command,
            ControlCommand::Stdin { .. }
        ));
        assert!(matches!(
            serde_json::from_str::<ControlFrame>(&base(r#""stdin_close""#))
                .unwrap()
                .command,
            ControlCommand::StdinClose {}
        ));
        assert!(matches!(
            serde_json::from_str::<ControlFrame>(&base(r#""resize","columns":80,"rows":24"#))
                .unwrap()
                .command,
            ControlCommand::Resize {
                columns: 80,
                rows: 24
            }
        ));
        for bad in [
            r#""terminate","reason":"cancelled","columns":80"#,
            r#""stdin","data_base64":"YQ==","reason":"cancelled""#,
            r#""stdin_close","extra":true"#,
            r#""resize","columns":80"#,
        ] {
            assert!(
                serde_json::from_str::<ControlFrame>(&base(bad)).is_err(),
                "expected invalid control frame to be rejected: {bad}"
            );
        }
    }
}
