use super::ownership::ChildOwnership;
use super::protocol::{
    control_matches, invalid_input, read_control, spawn_output_reader, write_json, write_output,
    ControlResult, Event, InteractiveTerminalFrame, OutputState, ReadyFrame, StartFrame,
    TerminationRequest, MAX_STDIN_BYTES, PROTOCOL,
};
use super::runner::{SupervisedChild, TerminationTracker};
use crate::Result;
use base64::Engine;
use std::io::{self, Write};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::Duration;

#[cfg(any(unix, windows))]
trait TerminalMaster {
    fn write_input(&mut self, bytes: &[u8]) -> io::Result<()>;
    fn resize(&mut self, columns: u16, rows: u16) -> io::Result<()>;
    fn close_on_exit(&mut self);
}

#[cfg(unix)]
struct UnixTerminalMaster {
    file: std::fs::File,
}

#[cfg(unix)]
impl TerminalMaster for UnixTerminalMaster {
    fn write_input(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file.write_all(bytes)?;
        self.file.flush()
    }

    fn resize(&mut self, columns: u16, rows: u16) -> io::Result<()> {
        resize_unix_terminal(&self.file, columns, rows)
    }

    fn close_on_exit(&mut self) {}
}

#[cfg(unix)]
pub(super) fn run_terminal_child(start: &StartFrame) -> Result<()> {
    use crate::SystemServiceError;
    use std::process::Command;

    #[cfg(not(target_os = "linux"))]
    if start.sandbox.is_some() {
        return Err(invalid_input(
            "native helper sandbox is only supported on Linux and Windows",
        ));
    }

    let columns = start
        .terminal_columns
        .ok_or_else(|| invalid_input("workspace child terminal columns are missing"))?;
    let rows = start
        .terminal_rows
        .ok_or_else(|| invalid_input("workspace child terminal rows are missing"))?;

    #[cfg(target_os = "linux")]
    let mut linux_sandbox = if let Some(spec) = start.sandbox.as_ref() {
        Some(super::sandbox::linux::PreparedLinuxSandbox::prepare(
            spec, true,
        )?)
    } else {
        None
    };

    let (mut child, master_file) = {
        #[cfg(target_os = "linux")]
        let mut command = if let Some(prepared) = linux_sandbox.as_ref() {
            prepared.build_command(&start.program, &start.args, &start.cwd)?
        } else {
            let mut cmd = Command::new(&start.program);
            cmd.args(&start.args).current_dir(&start.cwd);
            cmd
        };
        #[cfg(not(target_os = "linux"))]
        let mut command = {
            let mut cmd = Command::new(&start.program);
            cmd.args(&start.args).current_dir(&start.cwd);
            cmd
        };
        command.env_clear().envs(&start.environment);
        #[cfg(target_os = "linux")]
        let sandbox_hook = linux_sandbox
            .as_mut()
            .and_then(super::sandbox::linux::PreparedLinuxSandbox::take_child_hook);
        #[cfg(not(target_os = "linux"))]
        let sandbox_hook: Option<()> = None;
        let master = prepare_unix_terminal_command(&mut command, columns, rows, sandbox_hook)?;
        let child = command.spawn().map_err(|error| {
            SystemServiceError::Io(io::Error::new(
                error.kind(),
                format!("workspace child terminal failed to spawn: {error}"),
            ))
        })?;
        (child, master)
    };
    #[cfg(target_os = "linux")]
    drop(linux_sandbox);
    let ownership = ChildOwnership::claim(&mut child)?;
    drop(child.stdin.take());
    drop(child.stdout.take());
    drop(child.stderr.take());

    let (events_tx, events_rx) = mpsc::channel();
    let reader = master_file.try_clone()?;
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

    let master = UnixTerminalMaster { file: master_file };
    run_terminal_child_loop(
        &mut child,
        master,
        ownership,
        &events_rx,
        &mut output,
        start,
    )
}

#[cfg(windows)]
struct PseudoConsoleGuard {
    handle: windows_sys::Win32::System::Console::HPCON,
}

#[cfg(windows)]
impl Drop for PseudoConsoleGuard {
    fn drop(&mut self) {
        if self.handle != 0 {
            unsafe {
                windows_sys::Win32::System::Console::ClosePseudoConsole(self.handle);
            }
            self.handle = 0;
        }
    }
}

#[cfg(windows)]
struct ProcThreadAttributeListGuard {
    _buffer: Vec<usize>,
    ptr: windows_sys::Win32::System::Threading::LPPROC_THREAD_ATTRIBUTE_LIST,
}

#[cfg(windows)]
impl ProcThreadAttributeListGuard {
    fn for_pseudoconsole(hpc: windows_sys::Win32::System::Console::HPCON) -> io::Result<Self> {
        use windows_sys::Win32::System::Threading::{
            InitializeProcThreadAttributeList, UpdateProcThreadAttribute,
            LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE,
        };

        let mut bytes_required: usize = 0;
        unsafe {
            InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut bytes_required);
        }
        if bytes_required == 0 {
            return Err(io::Error::last_os_error());
        }
        let words = bytes_required.div_ceil(std::mem::size_of::<usize>());
        let mut buffer = vec![0usize; words];
        let ptr = buffer.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if unsafe { InitializeProcThreadAttributeList(ptr, 1, 0, &mut bytes_required) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let guard = Self {
            _buffer: buffer,
            ptr,
        };
        let updated = unsafe {
            UpdateProcThreadAttribute(
                guard.ptr,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                hpc as *const std::ffi::c_void,
                std::mem::size_of::<windows_sys::Win32::System::Console::HPCON>(),
                std::ptr::null_mut(),
                std::ptr::null(),
            )
        };
        if updated == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(guard)
    }
}

#[cfg(windows)]
impl Drop for ProcThreadAttributeListGuard {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::Threading::DeleteProcThreadAttributeList(self.ptr);
        }
    }
}

#[cfg(windows)]
struct WindowsTerminalMaster {
    input: Option<std::fs::File>,
    console: Option<PseudoConsoleGuard>,
}

#[cfg(windows)]
impl TerminalMaster for WindowsTerminalMaster {
    fn write_input(&mut self, bytes: &[u8]) -> io::Result<()> {
        let Some(input) = self.input.as_mut() else {
            return Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "windows terminal input is closed",
            ));
        };
        input.write_all(bytes)?;
        input.flush()
    }

    fn resize(&mut self, columns: u16, rows: u16) -> io::Result<()> {
        use windows_sys::Win32::System::Console::{ResizePseudoConsole, COORD};

        let Some(console) = self.console.as_ref() else {
            return Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "windows pseudoconsole is closed",
            ));
        };
        let hr = unsafe {
            ResizePseudoConsole(
                console.handle,
                COORD {
                    X: columns as i16,
                    Y: rows as i16,
                },
            )
        };
        if hr < 0 {
            return Err(io::Error::from_raw_os_error(hr));
        }
        Ok(())
    }

    fn close_on_exit(&mut self) {
        // Closing the pseudo console causes conhost to flush buffered output
        // and close the output pipe so the output reader reaches EOF cleanly.
        drop(self.input.take());
        drop(self.console.take());
    }
}

#[cfg(windows)]
pub(super) fn run_terminal_child(start: &StartFrame) -> Result<()> {
    use super::win_command::{
        format_windows_command_line, format_windows_environment_block, to_wide_null,
        WindowsProcessHandle,
    };
    use crate::SystemServiceError;
    use std::os::windows::io::FromRawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Console::{CreatePseudoConsole, COORD, HPCON};
    use windows_sys::Win32::System::Pipes::CreatePipe;
    use windows_sys::Win32::System::Threading::{
        CreateProcessW, CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT,
        PROCESS_INFORMATION, STARTF_USESHOWWINDOW, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    struct RawHandleGuard(HANDLE);
    impl Drop for RawHandleGuard {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe {
                    CloseHandle(self.0);
                }
                self.0 = std::ptr::null_mut();
            }
        }
    }

    let columns = start
        .terminal_columns
        .ok_or_else(|| invalid_input("workspace child terminal columns are missing"))?;
    let rows = start
        .terminal_rows
        .ok_or_else(|| invalid_input("workspace child terminal rows are missing"))?;

    let mut pty_in_read: HANDLE = std::ptr::null_mut();
    let mut pty_in_write: HANDLE = std::ptr::null_mut();
    if unsafe { CreatePipe(&mut pty_in_read, &mut pty_in_write, std::ptr::null(), 0) } == 0 {
        return Err(SystemServiceError::Io(io::Error::last_os_error()));
    }
    let pty_in_read_guard = RawHandleGuard(pty_in_read);
    let mut pty_out_read: HANDLE = std::ptr::null_mut();
    let mut pty_out_write: HANDLE = std::ptr::null_mut();
    if unsafe { CreatePipe(&mut pty_out_read, &mut pty_out_write, std::ptr::null(), 0) } == 0 {
        let error = io::Error::last_os_error();
        unsafe {
            CloseHandle(pty_in_write);
        }
        return Err(SystemServiceError::Io(error));
    }
    let pty_out_write_guard = RawHandleGuard(pty_out_write);

    let mut hpc: HPCON = 0;
    let hr = unsafe {
        CreatePseudoConsole(
            COORD {
                X: columns as i16,
                Y: rows as i16,
            },
            pty_in_read_guard.0,
            pty_out_write_guard.0,
            0,
            &mut hpc,
        )
    };
    if hr < 0 {
        unsafe {
            CloseHandle(pty_in_write);
            CloseHandle(pty_out_read);
        }
        return Err(SystemServiceError::Io(io::Error::from_raw_os_error(hr)));
    }
    let console = PseudoConsoleGuard { handle: hpc };
    let input_file = unsafe { std::fs::File::from_raw_handle(pty_in_write as _) };
    let output_file = unsafe { std::fs::File::from_raw_handle(pty_out_read as _) };

    let attr_list = ProcThreadAttributeListGuard::for_pseudoconsole(console.handle)?;
    let mut env = start.environment.clone();
    let windows_sandbox = if let Some(spec) = start.sandbox.as_ref() {
        Some(super::sandbox::windows::PreparedWindowsSandbox::prepare(
            spec, &mut env,
        )?)
    } else {
        None
    };
    let mut cmd_line = format_windows_command_line(&start.program, &start.args);
    let env_block = format_windows_environment_block(&env);
    let cwd_wide = to_wide_null(&start.cwd);

    let mut startup: STARTUPINFOEXW = unsafe { std::mem::zeroed() };
    startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
    // Explicitly set STARTF_USESTDHANDLES with NULL handles so Windows attaches
    // the child's stdio to the pseudoconsole instead of copying the helper's redirected pipes.
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    startup.StartupInfo.wShowWindow = SW_HIDE as u16;
    startup.StartupInfo.hStdInput = std::ptr::null_mut();
    startup.StartupInfo.hStdOutput = std::ptr::null_mut();
    startup.StartupInfo.hStdError = std::ptr::null_mut();
    startup.lpAttributeList = attr_list.ptr;

    let mut proc_info: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
    let created = if let Some(sandbox) = windows_sandbox.as_ref() {
        unsafe {
            windows_sys::Win32::System::Threading::CreateProcessAsUserW(
                sandbox.token_handle(),
                std::ptr::null(),
                cmd_line.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
                env_block.as_ptr().cast(),
                cwd_wide.as_ptr(),
                &startup.StartupInfo,
                &mut proc_info,
            )
        }
    } else {
        unsafe {
            CreateProcessW(
                std::ptr::null(),
                cmd_line.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
                env_block.as_ptr().cast(),
                cwd_wide.as_ptr(),
                &startup.StartupInfo,
                &mut proc_info,
            )
        }
    };
    let spawn_err = if created == 0 {
        Some(io::Error::last_os_error())
    } else {
        None
    };
    drop(attr_list);
    // Close our copies of the ConPTY slave pipe ends once the child process is attached
    // so output_file observes EOF cleanly when the pseudoconsole closes.
    drop(pty_in_read_guard);
    drop(pty_out_write_guard);
    if let Some(error) = spawn_err {
        return Err(SystemServiceError::Io(io::Error::new(
            error.kind(),
            format!("workspace child terminal failed to spawn: {error}"),
        )));
    }

    let mut child = WindowsProcessHandle::new(proc_info.hProcess);
    let ownership = ChildOwnership::claim_windows_handles(proc_info.hProcess, proc_info.hThread)?;

    let (events_tx, events_rx) = mpsc::channel();
    spawn_output_reader(Some(output_file), events_tx.clone(), false);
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

    let master = WindowsTerminalMaster {
        input: Some(input_file),
        console: Some(console),
    };
    let result = run_terminal_child_loop(
        &mut child,
        master,
        ownership,
        &events_rx,
        &mut output,
        start,
    );
    drop(windows_sandbox);
    result
}

#[cfg(not(any(unix, windows)))]
pub(super) fn run_terminal_child(_: &StartFrame) -> Result<()> {
    Err(invalid_input(
        "workspace child terminal is unsupported on this platform",
    ))
}

#[cfg(unix)]
fn prepare_unix_terminal_command(
    command: &mut std::process::Command,
    columns: u16,
    rows: u16,
    #[cfg(target_os = "linux")] sandbox_hook: Option<super::sandbox::linux::LinuxChildSandboxHook>,
    #[cfg(not(target_os = "linux"))] _sandbox_hook: Option<()>,
) -> Result<std::fs::File> {
    use crate::SystemServiceError;
    use std::os::fd::FromRawFd;
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;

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
    // Prevent leaking the PTY master (and temporary slave handle) across execve.
    unsafe {
        libc::fcntl(master, libc::F_SETFD, libc::FD_CLOEXEC);
        libc::fcntl(slave, libc::F_SETFD, libc::FD_CLOEXEC);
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
        command.pre_exec(move || {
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
            #[cfg(target_os = "linux")]
            if let Some(ref hook) = sandbox_hook {
                super::sandbox::linux::apply_in_child(hook)?;
            }
            Ok(())
        });
    }
    Ok(master_file)
}

#[cfg(unix)]
fn resize_unix_terminal(master: &std::fs::File, columns: u16, rows: u16) -> io::Result<()> {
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

#[cfg(any(unix, windows))]
fn run_terminal_child_loop(
    child: &mut impl SupervisedChild,
    mut master: impl TerminalMaster,
    mut ownership: ChildOwnership,
    events: &Receiver<Event>,
    output: &mut impl Write,
    start: &StartFrame,
) -> Result<()> {
    let mut output_state = if start.stream_unbounded {
        OutputState::new_unbounded_streaming(start.stdout_limit_bytes)?
    } else {
        OutputState::new_streaming(start.stdout_limit_bytes)?
    };
    let mut output_closed = false;
    let mut tracker = TerminationTracker::new(start);

    loop {
        let (ready, members_alive) = tracker.poll(child, &mut ownership, output_closed)?;
        if tracker.status.is_some() && !members_alive {
            master.close_on_exit();
        }
        if ready {
            if !members_alive {
                master.close_on_exit();
            }
            write_json(
                output,
                &InteractiveTerminalFrame {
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
                    output_observed_bytes: output_state.observed,
                    output_truncated: output_state.truncated(),
                },
            )?;
            // Release job/process ownership before closing master so ClosePseudoConsole
            // cannot deadlock against surviving children after final_deadline_reached.
            drop(ownership);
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
                    && matches!(frame.reason.as_deref(), Some("cancelled" | "timed_out"))
                    && frame.data_base64.is_none()
                    && frame.columns.is_none()
                    && frame.rows.is_none()
                {
                    if tracker.termination.is_none() {
                        tracker.termination = Some(match frame.reason.as_deref() {
                            Some("timed_out") => TerminationRequest::TimedOut,
                            _ => TerminationRequest::Cancelled,
                        });
                    }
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
                        if master.write_input(&bytes).is_ok() {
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
                        && master.resize(columns, rows).is_ok()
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
