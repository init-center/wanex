use super::protocol::{invalid_input, StartFrame};
use crate::Result;

#[cfg(unix)]
use super::ownership::{signal_name, ChildOwnership};
#[cfg(unix)]
use super::protocol::{
    control_matches, read_control, spawn_output_reader, write_json, write_output, ControlResult,
    Event, InteractiveTerminalFrame, OutputState, ReadyFrame, TerminationRequest, MAX_STDIN_BYTES,
    PROTOCOL,
};
#[cfg(unix)]
use super::runner::TerminationTracker;
#[cfg(unix)]
use crate::SystemServiceError;
#[cfg(unix)]
use base64::Engine;
#[cfg(unix)]
use std::io::{self, Write};
#[cfg(unix)]
use std::process::{Child, Command, ExitStatus, Stdio};
#[cfg(unix)]
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
#[cfg(unix)]
use std::thread;
#[cfg(unix)]
use std::time::Duration;

#[cfg(unix)]
pub(super) fn run_terminal_child(start: &StartFrame) -> Result<()> {
    let columns = start
        .terminal_columns
        .ok_or_else(|| invalid_input("workspace child terminal columns are missing"))?;
    let rows = start
        .terminal_rows
        .ok_or_else(|| invalid_input("workspace child terminal rows are missing"))?;
    let (mut child, master) = {
        let mut command = Command::new(&start.program);
        command
            .args(&start.args)
            .current_dir(&start.cwd)
            .env_clear()
            .envs(&start.environment);
        let master = prepare_terminal_command(&mut command, columns, rows)?;
        let child = command.spawn().map_err(|_| {
            SystemServiceError::Io(io::Error::other("workspace child terminal failed to spawn"))
        })?;
        (child, master)
    };
    let ownership = ChildOwnership::claim(&mut child)?;
    drop(child.stdin.take());
    drop(child.stdout.take());
    drop(child.stderr.take());

    let (events_tx, events_rx) = mpsc::channel();
    let reader = master.try_clone()?;
    spawn_output_reader(Some(reader), events_tx.clone(), false);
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

    run_terminal_child_loop(
        &mut child,
        master,
        ownership,
        &events_rx,
        &mut output,
        start,
    )
}

#[cfg(not(unix))]
pub(super) fn run_terminal_child(_: &StartFrame) -> Result<()> {
    Err(invalid_input(
        "workspace child terminal is only supported on Unix",
    ))
}

#[cfg(unix)]
fn prepare_terminal_command(
    command: &mut Command,
    columns: u16,
    rows: u16,
) -> Result<std::fs::File> {
    use std::os::fd::FromRawFd;
    use std::os::unix::process::CommandExt;

    let mut master = -1;
    let mut slave = -1;
    let window = libc::winsize {
        ws_row: rows,
        ws_col: columns,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    let result = unsafe {
        libc::openpty(
            &mut master,
            &mut slave,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::from_ref(&window).cast_mut(),
        )
    };
    if result != 0 {
        return Err(SystemServiceError::Io(io::Error::last_os_error()));
    }

    let master_file = unsafe { std::fs::File::from_raw_fd(master) };
    let slave_file = unsafe { std::fs::File::from_raw_fd(slave) };
    let stdin = slave_file.try_clone()?;
    let stdout = slave_file.try_clone()?;
    command
        .stdin(Stdio::from(stdin))
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(slave_file));
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(io::Error::last_os_error());
            }
            #[cfg(target_vendor = "apple")]
            let request = libc::c_ulong::from(libc::TIOCSCTTY);
            #[cfg(not(target_vendor = "apple"))]
            let request = libc::TIOCSCTTY;
            if libc::ioctl(libc::STDIN_FILENO, request, 0) == -1 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Ok(master_file)
}

#[cfg(unix)]
fn resize_terminal(master: &std::fs::File, columns: u16, rows: u16) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    let window = libc::winsize {
        ws_row: rows,
        ws_col: columns,
        ws_xpixel: 0,
        ws_ypixel: 0,
    };
    let result = unsafe {
        libc::ioctl(
            master.as_raw_fd(),
            libc::TIOCSWINSZ,
            std::ptr::from_ref(&window),
        )
    };
    if result == -1 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(unix)]
fn run_terminal_child_loop(
    child: &mut Child,
    mut master: std::fs::File,
    mut ownership: ChildOwnership,
    events: &Receiver<Event>,
    output: &mut impl Write,
    start: &StartFrame,
) -> Result<()> {
    let mut output_state = OutputState::new(start.stdout_limit_bytes)?;
    let mut output_closed = false;
    let mut tracker = TerminationTracker::new(start);

    loop {
        let (ready, _) = tracker.poll(child, &mut ownership, output_closed)?;
        if ready {
            write_json(
                output,
                &InteractiveTerminalFrame {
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
                    output_observed_bytes: output_state.observed,
                    output_truncated: output_state.truncated(),
                },
            )?;
            drop(master);
            return Ok(());
        }

        match events.recv_timeout(Duration::from_millis(20)) {
            Ok(Event::Stdout(bytes)) => {
                let live = output_state.append(&bytes);
                write_output(output, start, "workspace_child_stdout", &live)?;
            }
            Ok(Event::StdoutClosed) => output_closed = true,
            Ok(Event::Stderr(_) | Event::StderrClosed) => {
                tracker.mark_ambiguous("unexpected_terminal_stderr");
            }
            Ok(Event::Control(ControlResult::Frame(frame))) => {
                if !control_matches(&frame, start) {
                    tracker.mark_ambiguous("control_identity_mismatch");
                    continue;
                }
                if frame.command == "terminate"
                    && tracker.termination.is_none()
                    && matches!(frame.reason.as_deref(), Some("cancelled" | "timed_out"))
                    && frame.data_base64.is_none()
                    && frame.columns.is_none()
                    && frame.rows.is_none()
                {
                    tracker.termination = Some(match frame.reason.as_deref() {
                        Some("timed_out") => TerminationRequest::TimedOut,
                        _ => TerminationRequest::Cancelled,
                    });
                } else if frame.command == "stdin"
                    && frame.reason.is_none()
                    && frame.data_base64.is_some()
                    && frame.columns.is_none()
                    && frame.rows.is_none()
                {
                    let decoded = frame.data_base64.as_deref().and_then(|value| {
                        base64::engine::general_purpose::STANDARD.decode(value).ok()
                    });
                    if let Some(bytes) = decoded.filter(|bytes| bytes.len() <= MAX_STDIN_BYTES) {
                        if master
                            .write_all(&bytes)
                            .and_then(|_| master.flush())
                            .is_ok()
                        {
                            continue;
                        }
                    }
                    tracker.mark_ambiguous("terminal_write_failed");
                } else if frame.command == "resize"
                    && frame.reason.is_none()
                    && frame.data_base64.is_none()
                    && frame.columns.is_some()
                    && frame.rows.is_some()
                {
                    let columns = frame.columns.unwrap_or_default();
                    let rows = frame.rows.unwrap_or_default();
                    if (1..=1_000).contains(&columns)
                        && (1..=1_000).contains(&rows)
                        && resize_terminal(&master, columns, rows).is_ok()
                    {
                        continue;
                    }
                    tracker.mark_ambiguous("terminal_resize_failed");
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
