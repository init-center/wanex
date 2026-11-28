use super::ownership::{configure_process_group, signal_name, ChildOwnership};
use super::protocol::{
    control_matches, read_control, spawn_output_reader, write_json, write_output, ControlResult,
    Event, OutputState, ReadyFrame, StartFrame, TerminalFrame, TerminationRequest,
    DEFAULT_GRACE_MS, MAX_STDIN_BYTES, PROTOCOL,
};
use crate::{Result, SystemServiceError};
use base64::Engine;
use std::io::{self, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Clone, Debug)]
pub(super) struct ObservedExit {
    pub(super) code: Option<i32>,
    pub(super) signal: Option<String>,
}

impl ObservedExit {
    pub(super) fn from_status(status: &ExitStatus) -> Self {
        Self {
            code: status.code(),
            signal: signal_name(status),
        }
    }

    #[cfg(windows)]
    pub(super) fn from_code(code: i32) -> Self {
        Self {
            code: Some(code),
            signal: None,
        }
    }
}

pub(super) trait SupervisedChild {
    fn try_wait_exit(&mut self) -> io::Result<Option<ObservedExit>>;
    fn terminate_with(&mut self, ownership: &ChildOwnership) -> io::Result<()>;
    fn force_terminate_with(&mut self, ownership: &ChildOwnership) -> io::Result<()>;
    fn has_live_members_with(&self, ownership: &ChildOwnership) -> io::Result<bool>;
}

impl SupervisedChild for Child {
    fn try_wait_exit(&mut self) -> io::Result<Option<ObservedExit>> {
        Ok(self.try_wait()?.as_ref().map(ObservedExit::from_status))
    }

    fn terminate_with(&mut self, ownership: &ChildOwnership) -> io::Result<()> {
        ownership.terminate(self)
    }

    fn force_terminate_with(&mut self, ownership: &ChildOwnership) -> io::Result<()> {
        ownership.force_terminate(self)
    }

    fn has_live_members_with(&self, ownership: &ChildOwnership) -> io::Result<bool> {
        ownership.has_live_members(self)
    }
}

pub(super) struct TerminationTracker {
    pub(super) termination: Option<TerminationRequest>,
    pub(super) cleanup: &'static str,
    pub(super) cleanup_error: Option<&'static str>,
    pub(super) status: Option<ObservedExit>,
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
        child: &mut impl SupervisedChild,
        ownership: &mut ChildOwnership,
        streams_closed: bool,
    ) -> Result<(bool, bool)> {
        loop {
            if self.status.is_none() {
                self.status = child.try_wait_exit()?;
            }
            if (self.termination.is_some() || self.status.is_some()) && !self.termination_sent {
                if child.terminate_with(ownership).is_err() {
                    self.terminate_failed = true;
                }
                self.termination_sent = true;
                self.termination_deadline = Some(Instant::now() + self.grace);
            }
            let mut members_alive = if self.status.is_none() {
                true
            } else {
                match child.has_live_members_with(ownership) {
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
                        if child.force_terminate_with(ownership).is_err() {
                            self.force_terminate_failed = true;
                        }
                        self.force_sent = true;
                        self.termination_deadline = Some(Instant::now() + self.grace);
                    } else if Instant::now() >= deadline && self.force_sent {
                        self.status = child.try_wait_exit()?.or_else(|| self.status.clone());
                        members_alive = match child.has_live_members_with(ownership) {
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
                if self.status.as_ref().and_then(|s| s.code).is_some() {
                    "exited"
                } else {
                    "signaled"
                }
            })
    }
}

pub(super) fn run_pipe_child(start: &StartFrame, stdin_bytes: Vec<u8>) -> Result<()> {
    #[cfg(windows)]
    if let Some(spec) = start.sandbox.as_ref() {
        return run_sandboxed_windows_pipe_child(start, spec, stdin_bytes);
    }

    #[cfg(not(any(target_os = "linux", windows)))]
    if start.sandbox.is_some() {
        return Err(super::protocol::invalid_input(
            "native helper sandbox is only supported on Linux and Windows",
        ));
    }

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

    #[cfg(target_os = "linux")]
    let _linux_sandbox = if let Some(spec) = start.sandbox.as_ref() {
        use std::os::unix::process::CommandExt;
        let mut prepared = super::sandbox::linux::PreparedLinuxSandbox::prepare(spec, false)?;
        let ruleset_fd = prepared.ruleset_fd();
        let network_filter = prepared.take_network_filter();
        unsafe {
            command.pre_exec(move || {
                super::sandbox::linux::apply_in_child(ruleset_fd, network_filter.as_deref())
            });
        }
        Some(prepared)
    } else {
        None
    };

    let mut child = command.spawn().map_err(|_| {
        SystemServiceError::Io(io::Error::other("workspace child process failed to spawn"))
    })?;
    #[cfg(target_os = "linux")]
    drop(_linux_sandbox);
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

#[cfg(windows)]
fn create_inheritable_pipe(
    child_reads: bool,
) -> io::Result<(
    windows_sys::Win32::Foundation::HANDLE,
    windows_sys::Win32::Foundation::HANDLE,
)> {
    use windows_sys::Win32::Foundation::{
        CloseHandle, SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT,
    };
    use windows_sys::Win32::System::Pipes::CreatePipe;

    let mut read_handle: HANDLE = std::ptr::null_mut();
    let mut write_handle: HANDLE = std::ptr::null_mut();
    if unsafe { CreatePipe(&mut read_handle, &mut write_handle, std::ptr::null(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let inherit_target = if child_reads {
        read_handle
    } else {
        write_handle
    };
    if unsafe { SetHandleInformation(inherit_target, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) }
        == 0
    {
        let error = io::Error::last_os_error();
        unsafe {
            CloseHandle(read_handle);
            CloseHandle(write_handle);
        }
        return Err(error);
    }
    Ok((read_handle, write_handle))
}

#[cfg(windows)]
fn run_sandboxed_windows_pipe_child(
    start: &StartFrame,
    spec: &super::protocol::SandboxSpec,
    stdin_bytes: Vec<u8>,
) -> Result<()> {
    use super::sandbox::windows::PreparedWindowsSandbox;
    use super::win_command::{
        format_windows_command_line, format_windows_environment_block, to_wide_null,
        WindowsProcessHandle,
    };
    use std::os::windows::io::FromRawHandle;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        CreateProcessAsUserW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, PROCESS_INFORMATION,
        STARTF_USESHOWWINDOW, STARTF_USESTDHANDLES, STARTUPINFOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    let mut env = start.environment.clone();
    let sandbox = PreparedWindowsSandbox::prepare(spec, &mut env)?;

    let (stdin_r, stdin_w) = create_inheritable_pipe(true)?;
    let (stdout_r, stdout_w) = match create_inheritable_pipe(false) {
        Ok(pair) => pair,
        Err(error) => {
            unsafe {
                CloseHandle(stdin_r);
                CloseHandle(stdin_w);
            }
            return Err(error.into());
        }
    };
    let (stderr_r, stderr_w) = match create_inheritable_pipe(false) {
        Ok(pair) => pair,
        Err(error) => {
            unsafe {
                CloseHandle(stdin_r);
                CloseHandle(stdin_w);
                CloseHandle(stdout_r);
                CloseHandle(stdout_w);
            }
            return Err(error.into());
        }
    };

    let mut cmd_line = format_windows_command_line(&start.program, &start.args);
    let env_block = format_windows_environment_block(&env);
    let cwd_wide = to_wide_null(&start.cwd);

    let mut startup: STARTUPINFOW = unsafe { std::mem::zeroed() };
    startup.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    startup.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    startup.wShowWindow = SW_HIDE as u16;
    startup.hStdInput = stdin_r;
    startup.hStdOutput = stdout_w;
    startup.hStdError = stderr_w;

    let mut proc_info: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
    let created = unsafe {
        CreateProcessAsUserW(
            sandbox.token_handle(),
            std::ptr::null(),
            cmd_line.as_mut_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
            CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
            env_block.as_ptr().cast(),
            cwd_wide.as_ptr(),
            &startup,
            &mut proc_info,
        )
    };
    unsafe {
        CloseHandle(stdin_r);
        CloseHandle(stdout_w);
        CloseHandle(stderr_w);
    }
    if created == 0 {
        unsafe {
            CloseHandle(stdin_w);
            CloseHandle(stdout_r);
            CloseHandle(stderr_r);
        }
        return Err(SystemServiceError::Io(io::Error::other(
            "workspace child sandboxed process failed to spawn",
        )));
    }

    let mut child = WindowsProcessHandle::new(proc_info.hProcess);
    let ownership = ChildOwnership::claim_windows_handles(proc_info.hProcess, proc_info.hThread)?;
    let mut child_stdin = Some(unsafe { std::fs::File::from_raw_handle(stdin_w as _) });
    let child_stdout = unsafe { std::fs::File::from_raw_handle(stdout_r as _) };
    let child_stderr = unsafe { std::fs::File::from_raw_handle(stderr_r as _) };

    if let Some(input) = child_stdin.as_mut() {
        input.write_all(&stdin_bytes)?;
        input.flush()?;
    }
    if start.stdin_mode == "closed" {
        drop(child_stdin.take());
    }

    let (events_tx, events_rx) = mpsc::channel();
    spawn_output_reader(Some(child_stdout), events_tx.clone(), false);
    spawn_output_reader(Some(child_stderr), events_tx.clone(), true);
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

    let result = run_child_loop(
        &mut child,
        child_stdin,
        ownership,
        &events_rx,
        &mut output,
        start,
    );
    drop(sandbox);
    result
}

pub(super) fn run_child_loop(
    child: &mut impl SupervisedChild,
    mut child_stdin: Option<impl Write>,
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
                    exit_code: tracker.status.as_ref().and_then(|s| s.code),
                    signal: tracker.status.as_ref().and_then(|s| s.signal.clone()),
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
