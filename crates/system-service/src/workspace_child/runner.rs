use super::ownership::{configure_process_group, signal_name, ChildOwnership};
use super::protocol::{
    control_matches, read_control, spawn_output_reader, write_json, write_output, ControlResult,
    Event, OutputState, ReadyFrame, StartFrame, TerminalFrame, TerminationRequest,
    DEFAULT_GRACE_MS, MAX_STDIN_BYTES, PROTOCOL,
};
use crate::{Result, SystemServiceError};
use base64::Engine;
use std::io::{self, Write};
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

pub(super) struct TerminationTracker {
    pub(super) termination: Option<TerminationRequest>,
    pub(super) cleanup: &'static str,
    pub(super) cleanup_error: Option<&'static str>,
    pub(super) status: Option<ExitStatus>,
    grace: Duration,
    termination_deadline: Option<Instant>,
    termination_sent: bool,
    force_sent: bool,
    final_deadline_reached: bool,
    terminate_failed: bool,
    force_terminate_failed: bool,
    membership_probe_failed: bool,
}

impl TerminationTracker {
    pub(super) fn new(start: &StartFrame) -> Self {
        Self {
            termination: None,
            cleanup: "completed",
            cleanup_error: None,
            status: None,
            grace: Duration::from_millis(start.termination_grace_ms.unwrap_or(DEFAULT_GRACE_MS)),
            termination_deadline: None,
            termination_sent: false,
            force_sent: false,
            final_deadline_reached: false,
            terminate_failed: false,
            force_terminate_failed: false,
            membership_probe_failed: false,
        }
    }

    pub(super) fn mark_ambiguous(&mut self, error: &'static str) {
        self.cleanup = "ambiguous";
        self.cleanup_error = Some(error);
        self.termination.get_or_insert(TerminationRequest::PipeEof);
    }

    /// Advances child exit polling and graceful/forced termination escalation.
    /// Returns `(ready_to_finalize, members_alive)`.
    pub(super) fn poll(
        &mut self,
        child: &mut Child,
        ownership: &mut ChildOwnership,
        streams_closed: bool,
    ) -> Result<(bool, bool)> {
        loop {
            if self.status.is_none() {
                self.status = child.try_wait()?;
            }
            if (self.termination.is_some() || self.status.is_some()) && !self.termination_sent {
                if ownership.terminate(child).is_err() {
                    self.terminate_failed = true;
                }
                self.termination_sent = true;
                self.termination_deadline = Some(Instant::now() + self.grace);
            }
            let mut members_alive = if self.status.is_none() {
                true
            } else {
                match ownership.has_live_members(child) {
                    Ok(value) => value,
                    Err(_) => {
                        self.membership_probe_failed = true;
                        true
                    }
                }
            };
            if members_alive && self.termination_sent {
                if let Some(deadline) = self.termination_deadline {
                    if Instant::now() >= deadline && !self.force_sent {
                        if ownership.force_terminate(child).is_err() {
                            self.force_terminate_failed = true;
                        }
                        self.force_sent = true;
                        self.termination_deadline = Some(Instant::now() + self.grace);
                    } else if Instant::now() >= deadline && self.force_sent {
                        self.status = child.try_wait()?.or(self.status);
                        members_alive = match ownership.has_live_members(child) {
                            Ok(value) => value,
                            Err(_) => {
                                self.membership_probe_failed = true;
                                true
                            }
                        };
                        if !members_alive {
                            self.termination_deadline = None;
                            continue;
                        }
                        self.cleanup = "ambiguous";
                        self.cleanup_error = Some(if self.force_terminate_failed {
                            "force_terminate_failed"
                        } else if self.terminate_failed {
                            "terminate_failed"
                        } else if self.membership_probe_failed {
                            "membership_probe_failed"
                        } else {
                            "termination_unproven"
                        });
                        self.final_deadline_reached = true;
                        self.termination_deadline = None;
                    }
                }
            }
            let ready = self.final_deadline_reached
                || (self.status.is_some() && streams_closed && !members_alive);
            if ready && !members_alive {
                ownership.disarm();
            }
            return Ok((ready, members_alive));
        }
    }

    pub(super) fn termination_reason(&self) -> &'static str {
        self.termination
            .as_ref()
            .map(TerminationRequest::label)
            .unwrap_or_else(|| {
                if self.status.as_ref().and_then(ExitStatus::code).is_some() {
                    "exited"
                } else {
                    "signaled"
                }
            })
    }
}

pub(super) fn run_pipe_child(start: &StartFrame, stdin_bytes: Vec<u8>) -> Result<()> {
    let mut command = Command::new(&start.program);
    command
        .args(&start.args)
        .current_dir(&start.cwd)
        .env_clear()
        .envs(&start.environment)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_process_group(&mut command);
    let mut child = command.spawn().map_err(|_| {
        SystemServiceError::Io(io::Error::other("workspace child process failed to spawn"))
    })?;
    let ownership = ChildOwnership::claim(&mut child)?;
    let mut child_stdin = child.stdin.take();
    if let Some(input) = child_stdin.as_mut() {
        input.write_all(&stdin_bytes)?;
        input.flush()?;
    }
    if start.stdin_mode == "closed" {
        drop(child_stdin.take());
    }

    let (events_tx, events_rx) = mpsc::channel();
    spawn_output_reader(child.stdout.take(), events_tx.clone(), false);
    spawn_output_reader(child.stderr.take(), events_tx.clone(), true);
    let control_tx = events_tx.clone();
    thread::Builder::new()
        .name("wanex-workspace-child-control".to_string())
        .spawn(move || {
            let stdin = io::stdin();
            read_control(stdin.lock(), control_tx);
        })?;
    drop(events_tx);

    let stdout = io::stdout();
    let mut output = stdout.lock();
    write_json(
        &mut output,
        &ReadyFrame {
            protocol: PROTOCOL,
            kind: "workspace_child_ready",
            run_id: &start.run_id,
            attempt_id: &start.attempt_id,
            child_id: &start.child_id,
            claim_token_sha256: &start.claim_token_sha256,
        },
    )?;

    run_child_loop(
        &mut child,
        child_stdin,
        ownership,
        &events_rx,
        &mut output,
        start,
    )
}

pub(super) fn run_child_loop(
    child: &mut Child,
    mut child_stdin: Option<ChildStdin>,
    mut ownership: ChildOwnership,
    events: &Receiver<Event>,
    output: &mut impl Write,
    start: &StartFrame,
) -> Result<()> {
    let mut stdout_state = OutputState::new(start.stdout_limit_bytes)?;
    let mut stderr_state = OutputState::new(start.stderr_limit_bytes)?;
    let mut stdout_closed = false;
    let mut stderr_closed = false;
    let mut tracker = TerminationTracker::new(start);

    loop {
        let (ready, _) = tracker.poll(child, &mut ownership, stdout_closed && stderr_closed)?;
        if ready {
            if start.stdin_mode == "closed" {
                write_output(
                    output,
                    start,
                    "workspace_child_stdout",
                    &stdout_state.retained(),
                )?;
                write_output(
                    output,
                    start,
                    "workspace_child_stderr",
                    &stderr_state.retained(),
                )?;
            }
            write_json(
                output,
                &TerminalFrame {
                    protocol: PROTOCOL,
                    kind: "workspace_child_terminal",
                    run_id: &start.run_id,
                    attempt_id: &start.attempt_id,
                    child_id: &start.child_id,
                    claim_token_sha256: &start.claim_token_sha256,
                    exit_code: tracker.status.as_ref().and_then(ExitStatus::code),
                    signal: tracker.status.as_ref().and_then(signal_name),
                    termination: tracker.termination_reason(),
                    cleanup: tracker.cleanup,
                    cleanup_error: tracker.cleanup_error,
                    stdout_observed_bytes: stdout_state.observed,
                    stderr_observed_bytes: stderr_state.observed,
                    stdout_truncated: stdout_state.truncated(),
                    stderr_truncated: stderr_state.truncated(),
                },
            )?;
            return Ok(());
        }

        match events.recv_timeout(Duration::from_millis(20)) {
            Ok(Event::Stdout(bytes)) => {
                let live = stdout_state.append(&bytes);
                if start.stdin_mode == "open" {
                    write_output(output, start, "workspace_child_stdout", &live)?;
                }
            }
            Ok(Event::Stderr(bytes)) => {
                let live = stderr_state.append(&bytes);
                if start.stdin_mode == "open" {
                    write_output(output, start, "workspace_child_stderr", &live)?;
                }
            }
            Ok(Event::StdoutClosed) => stdout_closed = true,
            Ok(Event::StderrClosed) => stderr_closed = true,
            Ok(Event::Control(ControlResult::Frame(frame))) => {
                if !control_matches(&frame, start) {
                    tracker.mark_ambiguous("control_identity_mismatch");
                    continue;
                }
                if frame.command == "terminate"
                    && tracker.termination.is_none()
                    && matches!(frame.reason.as_deref(), Some("cancelled" | "timed_out"))
                    && frame.data_base64.is_none()
                {
                    tracker.termination = Some(match frame.reason.as_deref() {
                        Some("timed_out") => TerminationRequest::TimedOut,
                        _ => TerminationRequest::Cancelled,
                    });
                } else if frame.command == "stdin"
                    && start.stdin_mode == "open"
                    && frame.reason.is_none()
                    && frame.data_base64.is_some()
                    && child_stdin.is_some()
                {
                    let decoded = frame.data_base64.as_deref().and_then(|value| {
                        base64::engine::general_purpose::STANDARD.decode(value).ok()
                    });
                    if let Some(bytes) = decoded.filter(|bytes| bytes.len() <= MAX_STDIN_BYTES) {
                        if child_stdin.as_mut().is_some_and(|input| {
                            input.write_all(&bytes).and_then(|_| input.flush()).is_ok()
                        }) {
                            continue;
                        }
                    }
                    tracker.mark_ambiguous("stdin_write_failed");
                } else if frame.command == "stdin_close"
                    && start.stdin_mode == "open"
                    && frame.reason.is_none()
                    && frame.data_base64.is_none()
                    && child_stdin.is_some()
                {
                    drop(child_stdin.take());
                } else {
                    tracker.mark_ambiguous("control_command_invalid");
                }
            }
            Ok(Event::Control(ControlResult::Eof)) => {
                tracker
                    .termination
                    .get_or_insert(TerminationRequest::PipeEof);
            }
            Ok(Event::Control(ControlResult::Invalid)) => {
                tracker.mark_ambiguous("control_frame_invalid");
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                tracker
                    .termination
                    .get_or_insert(TerminationRequest::PipeEof);
            }
        }
    }
}
