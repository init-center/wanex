use crate::Result;
use std::io;
use std::process::{Child, Command, ExitStatus};

#[cfg(unix)]
use super::process_group;
#[cfg(windows)]
use super::win_command::OwnedHandle;

#[cfg(unix)]
pub(super) fn signal_name(status: &ExitStatus) -> Option<String> {
    use std::os::unix::process::ExitStatusExt;
    status.signal().map(|value| match value {
        libc::SIGHUP => "SIGHUP".to_string(),
        libc::SIGINT => "SIGINT".to_string(),
        libc::SIGQUIT => "SIGQUIT".to_string(),
        libc::SIGABRT => "SIGABRT".to_string(),
        libc::SIGKILL => "SIGKILL".to_string(),
        libc::SIGALRM => "SIGALRM".to_string(),
        libc::SIGTERM => "SIGTERM".to_string(),
        other => format!("SIGNAL_{other}"),
    })
}

#[cfg(not(unix))]
pub(super) fn signal_name(_: &ExitStatus) -> Option<String> {
    None
}

pub(super) struct ChildOwnership {
    armed: bool,
    #[cfg(unix)]
    process_group: libc::pid_t,
    #[cfg(windows)]
    job: OwnedHandle,
}

#[cfg(windows)]
fn create_and_assign_job(
    process_handle: windows_sys::Win32::Foundation::HANDLE,
) -> io::Result<OwnedHandle> {
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_BASIC_LIMIT_INFORMATION,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    let job_raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if job_raw.is_null() {
        return Err(io::Error::last_os_error());
    }
    let job = OwnedHandle::new(job_raw);
    let limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        BasicLimitInformation: JOBOBJECT_BASIC_LIMIT_INFORMATION {
            LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            ..Default::default()
        },
        ..Default::default()
    };
    let configured = unsafe {
        SetInformationJobObject(
            job.as_raw(),
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast::<std::ffi::c_void>(),
            std::mem::size_of_val(&limits) as u32,
        )
    };
    if configured == 0 {
        return Err(io::Error::last_os_error());
    }
    let assigned = unsafe { AssignProcessToJobObject(job.as_raw(), process_handle) };
    if assigned == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(job)
}

impl ChildOwnership {
    #[cfg(windows)]
    pub(super) fn claim_windows_handles(
        process_handle: windows_sys::Win32::Foundation::HANDLE,
        thread_handle: windows_sys::Win32::Foundation::HANDLE,
    ) -> Result<Self> {
        use windows_sys::Win32::System::Threading::{ResumeThread, TerminateProcess};

        let thread = OwnedHandle::new(thread_handle);
        let job = match create_and_assign_job(process_handle) {
            Ok(job) => job,
            Err(error) => {
                unsafe {
                    TerminateProcess(process_handle, 1);
                }
                return Err(error.into());
            }
        };
        let resumed = unsafe { ResumeThread(thread.as_raw()) };
        drop(thread);
        if resumed == u32::MAX {
            return Err(io::Error::last_os_error().into());
        }
        Ok(Self { armed: true, job })
    }

    #[cfg(windows)]
    pub(super) fn terminate_windows(&self) -> io::Result<()> {
        let result = unsafe {
            windows_sys::Win32::System::JobObjects::TerminateJobObject(self.job.as_raw(), 1)
        };
        if result == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    #[cfg(windows)]
    pub(super) fn has_live_windows_members(&self) -> io::Result<bool> {
        use windows_sys::Win32::System::JobObjects::{
            JobObjectBasicAccountingInformation, QueryInformationJobObject,
            JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
        };
        let mut accounting = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        let result = unsafe {
            QueryInformationJobObject(
                self.job.as_raw(),
                JobObjectBasicAccountingInformation,
                std::ptr::from_mut(&mut accounting).cast::<std::ffi::c_void>(),
                std::mem::size_of_val(&accounting) as u32,
                std::ptr::null_mut(),
            )
        };
        if result == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(accounting.ActiveProcesses > 0)
    }

    pub(super) fn claim(child: &mut Child) -> Result<Self> {
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            let job = match create_and_assign_job(child.as_raw_handle() as _) {
                Ok(job) => job,
                Err(error) => return Err(kill_unclaimed_child(child, error).into()),
            };
            if let Err(error) = resume_suspended_child(child.id()) {
                drop(job);
                let _ = child.wait();
                return Err(error.into());
            }
            Ok(Self { armed: true, job })
        }
        #[cfg(not(windows))]
        {
            #[cfg(unix)]
            {
                Ok(Self {
                    armed: true,
                    process_group: child.id() as libc::pid_t,
                })
            }
            #[cfg(not(unix))]
            {
                let _ = child;
                Ok(Self { armed: true })
            }
        }
    }

    pub(super) fn disarm(&mut self) {
        self.armed = false;
    }

    pub(super) fn terminate(&self, _child: &mut Child) -> io::Result<()> {
        #[cfg(windows)]
        {
            self.terminate_windows()
        }
        #[cfg(unix)]
        {
            let pid = _child.id() as libc::pid_t;
            let result = unsafe { libc::kill(-pid, libc::SIGTERM) };
            if result != 0 && io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH) {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
        #[cfg(not(any(windows, unix)))]
        {
            _child.kill()
        }
    }

    pub(super) fn force_terminate(&self, child: &mut Child) -> io::Result<()> {
        #[cfg(windows)]
        {
            let _ = child;
            self.terminate_windows()
        }
        #[cfg(unix)]
        {
            let pid = child.id() as libc::pid_t;
            let result = unsafe { libc::kill(-pid, libc::SIGKILL) };
            if result != 0 && io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH) {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }
        #[cfg(not(any(windows, unix)))]
        {
            child.kill()
        }
    }

    pub(super) fn has_live_members(&self, child: &Child) -> io::Result<bool> {
        #[cfg(windows)]
        {
            let _ = child;
            self.has_live_windows_members()
        }
        #[cfg(unix)]
        {
            let _ = child;
            process_group::has_live_members(self.process_group)
        }
        #[cfg(not(any(windows, unix)))]
        {
            Ok(child.try_wait()?.is_none())
        }
    }
}

impl Drop for ChildOwnership {
    fn drop(&mut self) {
        #[cfg(unix)]
        if self.armed {
            unsafe {
                libc::kill(-self.process_group, libc::SIGKILL);
            }
        }
    }
}

#[cfg(unix)]
pub(super) fn configure_process_group(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
}

#[cfg(not(unix))]
pub(super) fn configure_process_group(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_SUSPENDED;
        command.creation_flags(CREATE_SUSPENDED);
    }
}

#[cfg(windows)]
fn kill_unclaimed_child(child: &mut Child, error: io::Error) -> io::Error {
    let _ = child.kill();
    let _ = child.wait();
    error
}

#[cfg(windows)]
fn resume_suspended_child(process_id: u32) -> io::Result<()> {
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
    };
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME};

    let snapshot_raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) };
    if snapshot_raw == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    let snapshot = OwnedHandle::new(snapshot_raw);
    let mut entry = THREADENTRY32 {
        dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
        ..Default::default()
    };
    let mut found = unsafe { Thread32First(snapshot.as_raw(), &mut entry) } != 0;
    loop {
        if !found {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "workspace child suspended thread was not found",
            ));
        }
        if entry.th32OwnerProcessID == process_id {
            let thread_raw = unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID) };
            if thread_raw.is_null() {
                return Err(io::Error::last_os_error());
            }
            let thread = OwnedHandle::new(thread_raw);
            let resumed = unsafe { ResumeThread(thread.as_raw()) };
            if resumed == u32::MAX {
                return Err(io::Error::last_os_error());
            }
            return Ok(());
        }
        found = unsafe { Thread32Next(snapshot.as_raw(), &mut entry) } != 0;
    }
}
