use super::super::protocol::SandboxSpec;
use crate::{Result, SystemServiceError};
use std::ffi::CString;
use std::io;
use std::os::fd::RawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};

// Universal Linux kernel syscall numbers (identical on x86_64 and aarch64).
const SYS_IO_URING_SETUP: u32 = 425;
const SYS_IO_URING_ENTER: u32 = 426;
const SYS_IO_URING_REGISTER: u32 = 427;
const SYS_LANDLOCK_CREATE_RULESET: libc::c_long = 444;
const SYS_LANDLOCK_ADD_RULE: libc::c_long = 445;
const SYS_LANDLOCK_RESTRICT_SELF: libc::c_long = 446;

const LANDLOCK_CREATE_RULESET_VERSION: u32 = 1 << 0;
const LANDLOCK_RULE_PATH_BENEATH: u32 = 1;

const ACCESS_FS_EXECUTE: u64 = 1 << 0;
const ACCESS_FS_WRITE_FILE: u64 = 1 << 1;
const ACCESS_FS_READ_FILE: u64 = 1 << 2;
const ACCESS_FS_READ_DIR: u64 = 1 << 3;
const ACCESS_FS_REMOVE_DIR: u64 = 1 << 4;
const ACCESS_FS_REMOVE_FILE: u64 = 1 << 5;
const ACCESS_FS_MAKE_CHAR: u64 = 1 << 6;
const ACCESS_FS_MAKE_DIR: u64 = 1 << 7;
const ACCESS_FS_MAKE_REG: u64 = 1 << 8;
const ACCESS_FS_MAKE_SOCK: u64 = 1 << 9;
const ACCESS_FS_MAKE_FIFO: u64 = 1 << 10;
const ACCESS_FS_MAKE_BLOCK: u64 = 1 << 11;
const ACCESS_FS_MAKE_SYM: u64 = 1 << 12;
const ACCESS_FS_REFER: u64 = 1 << 13;
const ACCESS_FS_TRUNCATE: u64 = 1 << 14;
const ACCESS_FS_IOCTL_DEV: u64 = 1 << 15;

const ACCESS_NET_BIND_TCP: u64 = 1 << 0;
const ACCESS_NET_CONNECT_TCP: u64 = 1 << 1;

const LANDLOCK_SCOPE_ABSTRACT_UNIX_SOCKET: u64 = 1 << 0;
const LANDLOCK_SCOPE_SIGNAL: u64 = 1 << 1;

const ACCESS_FS_READ_DIR_ALL: u64 = ACCESS_FS_EXECUTE | ACCESS_FS_READ_FILE | ACCESS_FS_READ_DIR;
const ACCESS_FS_FILE_RW_V1: u64 = ACCESS_FS_READ_FILE | ACCESS_FS_WRITE_FILE;
const ACCESS_FS_FILE_MASK: u64 = ACCESS_FS_EXECUTE
    | ACCESS_FS_READ_FILE
    | ACCESS_FS_WRITE_FILE
    | ACCESS_FS_TRUNCATE
    | ACCESS_FS_IOCTL_DEV;
const ACCESS_FS_ALL_V1: u64 = ACCESS_FS_EXECUTE
    | ACCESS_FS_WRITE_FILE
    | ACCESS_FS_READ_FILE
    | ACCESS_FS_READ_DIR
    | ACCESS_FS_REMOVE_DIR
    | ACCESS_FS_REMOVE_FILE
    | ACCESS_FS_MAKE_CHAR
    | ACCESS_FS_MAKE_DIR
    | ACCESS_FS_MAKE_REG
    | ACCESS_FS_MAKE_SOCK
    | ACCESS_FS_MAKE_FIFO
    | ACCESS_FS_MAKE_BLOCK
    | ACCESS_FS_MAKE_SYM;

#[repr(C)]
struct LandlockRulesetAttr {
    handled_access_fs: u64,
    handled_access_net: u64,
    scoped: u64,
}

#[repr(C, packed)]
struct LandlockPathBeneathAttr {
    allowed_access: u64,
    parent_fd: i32,
}

const BPF_LD: u16 = 0x00;
const BPF_W: u16 = 0x00;
const BPF_ABS: u16 = 0x20;
const BPF_ALU: u16 = 0x04;
const BPF_AND: u16 = 0x50;
const BPF_JMP: u16 = 0x05;
const BPF_JEQ: u16 = 0x10;
const BPF_K: u16 = 0x00;
const BPF_RET: u16 = 0x06;

const SECCOMP_RET_ALLOW: u32 = 0x7fff_0000;
const SECCOMP_RET_ERRNO: u32 = 0x0005_0000;

#[cfg(target_arch = "x86_64")]
const AUDIT_ARCH_CURRENT: u32 = 0xc000_003e;
#[cfg(target_arch = "x86_64")]
const X32_SYSCALL_BIT: u32 = 0x4000_0000;
#[cfg(target_arch = "aarch64")]
const AUDIT_ARCH_CURRENT: u32 = 0xc000_00b7;

pub(in super::super) struct PreparedReadOnlyMount {
    raw_path: PathBuf,
    path: CString,
    remount_flags: libc::c_ulong,
}

pub(in super::super) struct PreparedMountPlan {
    uid_map: Vec<u8>,
    gid_map: Vec<u8>,
    mounts: Vec<PreparedReadOnlyMount>,
}

struct BwrapLaunch {
    bwrap_path: PathBuf,
    writable_roots: Vec<PathBuf>,
    ro_paths: Vec<PathBuf>,
    inner_spec_json: String,
    terminal: bool,
}

pub(in super::super) struct LinuxChildSandboxHook {
    ruleset_fd: RawFd,
    network_filter: Option<Vec<libc::sock_filter>>,
    mount_plan: Option<PreparedMountPlan>,
}

pub(in super::super) struct PreparedLinuxSandbox {
    ruleset_fd: RawFd,
    network_filter: Option<Vec<libc::sock_filter>>,
    mount_plan: Option<PreparedMountPlan>,
    bwrap_launch: Option<BwrapLaunch>,
}

impl PreparedLinuxSandbox {
    pub(in super::super) fn prepare(spec: &SandboxSpec, terminal: bool) -> Result<Self> {
        let abi = unsafe {
            libc::syscall(
                SYS_LANDLOCK_CREATE_RULESET,
                std::ptr::null::<LandlockRulesetAttr>(),
                0usize,
                LANDLOCK_CREATE_RULESET_VERSION,
            )
        };
        if abi < 1 {
            return Err(SystemServiceError::Io(io::Error::new(
                io::ErrorKind::Unsupported,
                "linux landlock sandbox is unavailable on this kernel",
            )));
        }

        let mut handled_fs = ACCESS_FS_ALL_V1;
        if abi >= 2 {
            handled_fs |= ACCESS_FS_REFER;
        }
        if abi >= 3 {
            handled_fs |= ACCESS_FS_TRUNCATE;
        }
        if abi >= 5 {
            handled_fs |= ACCESS_FS_IOCTL_DEV;
        }

        let handled_net = if abi >= 4 && spec.network == "denied" {
            ACCESS_NET_BIND_TCP | ACCESS_NET_CONNECT_TCP
        } else {
            0
        };
        let scoped = if abi >= 6 {
            LANDLOCK_SCOPE_ABSTRACT_UNIX_SOCKET | LANDLOCK_SCOPE_SIGNAL
        } else {
            0
        };

        let attr = LandlockRulesetAttr {
            handled_access_fs: handled_fs,
            handled_access_net: handled_net,
            scoped,
        };
        let attr_size = if abi >= 6 {
            std::mem::size_of::<LandlockRulesetAttr>()
        } else if abi >= 4 {
            std::mem::size_of::<u64>() * 2
        } else {
            std::mem::size_of::<u64>()
        };
        let ruleset_fd = unsafe {
            libc::syscall(
                SYS_LANDLOCK_CREATE_RULESET,
                std::ptr::from_ref(&attr),
                attr_size,
                0u32,
            )
        } as RawFd;
        if ruleset_fd < 0 {
            return Err(SystemServiceError::Io(io::Error::last_os_error()));
        }

        if spec.mode == "workspace_write" && !spec.read_only_subpaths.is_empty() {
            let plan = prepare_read_only_mounts(&spec.read_only_subpaths)?;
            if !plan.mounts.is_empty() {
                if let Err(unshare_err) = probe_direct_unshare_mounts(&plan) {
                    let ro_paths: Vec<PathBuf> =
                        plan.mounts.iter().map(|m| m.raw_path.clone()).collect();
                    let mut writable_roots: Vec<PathBuf> = Vec::new();
                    for root in &spec.writable_roots {
                        if let Ok(canonical) = std::fs::canonicalize(root) {
                            writable_roots.push(canonical);
                        }
                    }
                    if let Some(temp_dir) = spec.temp_dir.as_deref() {
                        std::fs::create_dir_all(temp_dir)?;
                        if let Ok(canonical) = std::fs::canonicalize(temp_dir) {
                            writable_roots.push(canonical);
                        }
                    }
                    let bwrap_path = match find_working_bwrap(&writable_roots, &ro_paths) {
                        Ok(path) => path,
                        Err(bwrap_err) => {
                            unsafe {
                                libc::close(ruleset_fd);
                            }
                            return Err(SystemServiceError::Io(io::Error::new(
                                io::ErrorKind::PermissionDenied,
                                format!(
                                    "linux sandbox cannot enforce read_only_subpaths (direct unshare failed: {unshare_err}; bwrap probe failed: {bwrap_err})"
                                ),
                            )));
                        }
                    };
                    unsafe {
                        libc::close(ruleset_fd);
                    }
                    let inner_spec = SandboxSpec {
                        mode: spec.mode.clone(),
                        writable_roots: spec.writable_roots.clone(),
                        read_only_subpaths: Vec::new(),
                        network: spec.network.clone(),
                        temp_dir: spec.temp_dir.clone(),
                    };
                    let inner_spec_json = serde_json::to_string(&inner_spec).map_err(|error| {
                        SystemServiceError::Io(io::Error::new(io::ErrorKind::InvalidInput, error))
                    })?;
                    return Ok(Self {
                        ruleset_fd: -1,
                        network_filter: None,
                        mount_plan: None,
                        bwrap_launch: Some(BwrapLaunch {
                            bwrap_path,
                            writable_roots,
                            ro_paths,
                            inner_spec_json,
                            terminal,
                        }),
                    });
                }
            }
            let mount_plan = if plan.mounts.is_empty() {
                None
            } else {
                Some(plan)
            };
            return Self::finalize_direct(ruleset_fd, handled_fs, spec, terminal, mount_plan);
        }

        Self::finalize_direct(ruleset_fd, handled_fs, spec, terminal, None)
    }

    fn finalize_direct(
        ruleset_fd: RawFd,
        handled_fs: u64,
        spec: &SandboxSpec,
        terminal: bool,
        mount_plan: Option<PreparedMountPlan>,
    ) -> Result<Self> {
        let guard = Self {
            ruleset_fd,
            network_filter: if spec.network == "denied" {
                Some(build_deny_network_bpf()?)
            } else {
                None
            },
            mount_plan,
            bwrap_launch: None,
        };

        // Always permit read-only access to the host filesystem (for system libraries, runtimes, and workspace reads).
        add_path_rule(
            guard.ruleset_fd,
            Path::new("/"),
            ACCESS_FS_READ_DIR_ALL,
            handled_fs,
            true,
        )?;

        // Always allow writing to /dev/null (and /dev/tty when running an interactive terminal;
        // never grant broad /dev/pts write access — the child already holds fds 0/1/2 on its own slave PTY).
        let file_rw = (ACCESS_FS_FILE_RW_V1 | ACCESS_FS_TRUNCATE) & handled_fs;
        let _ = add_path_rule(
            guard.ruleset_fd,
            Path::new("/dev/null"),
            file_rw,
            handled_fs,
            false,
        );
        if terminal {
            let tty_rw = (file_rw | ACCESS_FS_IOCTL_DEV) & handled_fs;
            let _ = add_path_rule(
                guard.ruleset_fd,
                Path::new("/dev/tty"),
                tty_rw,
                handled_fs,
                false,
            );
        }

        if spec.mode == "workspace_write" {
            for root in &spec.writable_roots {
                add_path_rule(
                    guard.ruleset_fd,
                    Path::new(root),
                    handled_fs,
                    handled_fs,
                    true,
                )?;
            }
            if let Some(temp_dir) = spec.temp_dir.as_deref() {
                std::fs::create_dir_all(temp_dir)?;
                add_path_rule(
                    guard.ruleset_fd,
                    Path::new(temp_dir),
                    handled_fs,
                    handled_fs,
                    true,
                )?;
            }
        }

        Ok(guard)
    }

    pub(in super::super) fn build_command(
        &self,
        program: &str,
        args: &[String],
        cwd: &str,
    ) -> Result<std::process::Command> {
        if let Some(bwrap) = self.bwrap_launch.as_ref() {
            let self_exe = std::env::current_exe()?;
            let mut command = std::process::Command::new(&bwrap.bwrap_path);
            command.args([
                "--die-with-parent",
                "--ro-bind",
                "/",
                "/",
                "--dev",
                "/dev",
                "--bind-try",
                "/dev/shm",
                "/dev/shm",
            ]);
            for root in &bwrap.writable_roots {
                command.arg("--bind").arg(root).arg(root);
            }
            for path in &bwrap.ro_paths {
                command.arg("--ro-bind").arg(path).arg(path);
            }
            command
                .args(["--unshare-user", "--cap-drop", "ALL"])
                .arg("--chdir")
                .arg(cwd)
                .arg("--")
                .arg(&self_exe)
                .arg("--workspace-child-sandbox-exec")
                .arg("--sandbox-json")
                .arg(&bwrap.inner_spec_json);
            if bwrap.terminal {
                command.arg("--terminal");
            }
            command.arg("--").arg(program).args(args);
            command.current_dir(cwd);
            Ok(command)
        } else {
            let mut command = std::process::Command::new(program);
            command.args(args).current_dir(cwd);
            Ok(command)
        }
    }

    pub(in super::super) fn take_child_hook(&mut self) -> Option<LinuxChildSandboxHook> {
        if self.bwrap_launch.is_some() {
            return None;
        }
        Some(LinuxChildSandboxHook {
            ruleset_fd: self.ruleset_fd,
            network_filter: self.network_filter.take(),
            mount_plan: self.mount_plan.take(),
        })
    }
}

pub(in super::super) fn exec_inner_sandbox(
    sandbox_json: &str,
    terminal: bool,
    program: &str,
    args: &[String],
) -> Result<()> {
    use std::os::unix::process::CommandExt;
    let spec: SandboxSpec = serde_json::from_str(sandbox_json).map_err(|error| {
        SystemServiceError::Io(io::Error::new(io::ErrorKind::InvalidInput, error))
    })?;
    if !spec.read_only_subpaths.is_empty() {
        return Err(SystemServiceError::Io(io::Error::new(
            io::ErrorKind::InvalidInput,
            "inner sandbox exec requires read_only_subpaths to be mounted beforehand",
        )));
    }
    let mut prepared = PreparedLinuxSandbox::prepare(&spec, terminal)?;
    if let Some(hook) = prepared.take_child_hook() {
        unsafe { apply_in_child(&hook) }?;
    }
    drop(prepared);
    let err = std::process::Command::new(program).args(args).exec();
    Err(SystemServiceError::Io(err))
}

impl Drop for PreparedLinuxSandbox {
    fn drop(&mut self) {
        if self.ruleset_fd >= 0 {
            unsafe {
                libc::close(self.ruleset_fd);
            }
            self.ruleset_fd = -1;
        }
    }
}

/// Applies optional read-only subpath bind mounts, prebuilt Landlock ruleset, and
/// optional Seccomp-BPF network filter inside `pre_exec`.
/// Uses only async-signal-safe syscalls and pre-allocated buffers.
pub(in super::super) unsafe fn apply_in_child(hook: &LinuxChildSandboxHook) -> io::Result<()> {
    if let Some(plan) = hook.mount_plan.as_ref() {
        apply_read_only_mounts_in_child(plan)?;
    }
    if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 {
        return Err(io::Error::last_os_error());
    }
    if libc::syscall(SYS_LANDLOCK_RESTRICT_SELF, hook.ruleset_fd, 0u32) != 0 {
        return Err(io::Error::last_os_error());
    }
    if let Some(filter) = hook.network_filter.as_deref() {
        let prog = libc::sock_fprog {
            len: filter.len() as u16,
            filter: filter.as_ptr().cast_mut(),
        };
        if libc::prctl(
            libc::PR_SET_SECCOMP,
            libc::SECCOMP_MODE_FILTER,
            std::ptr::from_ref(&prog),
        ) != 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

fn prepare_read_only_mounts(subpaths: &[String]) -> Result<PreparedMountPlan> {
    let mut mounts = Vec::new();
    for raw in subpaths {
        let path = Path::new(raw);
        let canonical = match std::fs::canonicalize(path) {
            Ok(resolved) => resolved,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        let cpath = CString::new(canonical.as_os_str().as_bytes()).map_err(|error| {
            SystemServiceError::Io(io::Error::new(io::ErrorKind::InvalidInput, error))
        })?;
        let mut vfs: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(cpath.as_ptr(), &mut vfs) } != 0 {
            return Err(SystemServiceError::Io(io::Error::last_os_error()));
        }
        // Preserve locked mount flags required by Linux do_remount inside user namespaces.
        // Note: MS_REC is valid on the initial bind mount, not on MS_REMOUNT.
        let mut remount_flags: libc::c_ulong = libc::MS_BIND | libc::MS_REMOUNT | libc::MS_RDONLY;
        if (vfs.f_flag & libc::ST_NOSUID) != 0 {
            remount_flags |= libc::MS_NOSUID;
        }
        if (vfs.f_flag & libc::ST_NODEV) != 0 {
            remount_flags |= libc::MS_NODEV;
        }
        if (vfs.f_flag & libc::ST_NOEXEC) != 0 {
            remount_flags |= libc::MS_NOEXEC;
        }
        if (vfs.f_flag & libc::ST_NOATIME) != 0 {
            remount_flags |= libc::MS_NOATIME;
        }
        if (vfs.f_flag & libc::ST_NODIRATIME) != 0 {
            remount_flags |= libc::MS_NODIRATIME;
        }
        if (vfs.f_flag & libc::ST_RELATIME) != 0 {
            remount_flags |= libc::MS_RELATIME;
        }
        mounts.push(PreparedReadOnlyMount {
            raw_path: canonical,
            path: cpath,
            remount_flags,
        });
    }
    let uid = unsafe { libc::geteuid() };
    let gid = unsafe { libc::getegid() };
    Ok(PreparedMountPlan {
        uid_map: format!("{uid} {uid} 1\n").into_bytes(),
        gid_map: format!("{gid} {gid} 1\n").into_bytes(),
        mounts,
    })
}

fn probe_direct_unshare_mounts(plan: &PreparedMountPlan) -> std::result::Result<(), String> {
    let pid = unsafe { libc::fork() };
    if pid < 0 {
        return Err(format!("fork failed: {}", io::Error::last_os_error()));
    }
    if pid == 0 {
        let code = match unsafe { apply_read_only_mounts_in_child(plan) } {
            Ok(()) => 0,
            Err(error) => error.raw_os_error().unwrap_or(1).clamp(1, 125),
        };
        unsafe { libc::_exit(code) };
    }
    let mut status: libc::c_int = 0;
    loop {
        let waited = unsafe { libc::waitpid(pid, &mut status, 0) };
        if waited == pid {
            if libc::WIFEXITED(status) && libc::WEXITSTATUS(status) == 0 {
                return Ok(());
            }
            if libc::WIFEXITED(status) {
                let code = libc::WEXITSTATUS(status);
                return Err(format!(
                    "errno={code} ({})",
                    io::Error::from_raw_os_error(code)
                ));
            }
            return Err(format!("probe terminated abnormally (status={status})"));
        }
        if waited < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
            continue;
        }
        return Err(format!("waitpid failed: {}", io::Error::last_os_error()));
    }
}

fn find_working_bwrap(
    writable_roots: &[PathBuf],
    ro_paths: &[PathBuf],
) -> std::result::Result<PathBuf, String> {
    let Some(first) = ro_paths.first() else {
        return Err("no read-only subpath to bind".to_string());
    };
    let mut candidates = vec![PathBuf::from("/usr/bin/bwrap"), PathBuf::from("/bin/bwrap")];
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("bwrap");
            if !candidates.contains(&candidate) {
                candidates.push(candidate);
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    let mut last_error = "bwrap binary not found".to_string();
    for candidate in candidates {
        if !candidate.is_file() {
            continue;
        }
        let canonical = std::fs::canonicalize(&candidate).unwrap_or_else(|_| candidate.clone());
        if !seen.insert(canonical) {
            continue;
        }
        let mut cmd = std::process::Command::new(&candidate);
        cmd.args([
            "--die-with-parent",
            "--ro-bind",
            "/",
            "/",
            "--dev",
            "/dev",
            "--bind-try",
            "/dev/shm",
            "/dev/shm",
        ]);
        for root in writable_roots {
            cmd.arg("--bind").arg(root).arg(root);
        }
        cmd.arg("--ro-bind")
            .arg(first)
            .arg(first)
            .args(["--unshare-user", "--cap-drop", "ALL", "--", "/bin/true"])
            .stdin(std::process::Stdio::null());
        match cmd.output() {
            Ok(out) if out.status.success() => return Ok(candidate),
            Ok(out) => {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                last_error = format!(
                    "{} exited {:?}: {}",
                    candidate.display(),
                    out.status.code(),
                    stderr
                );
            }
            Err(error) => {
                last_error = format!("{}: {error}", candidate.display());
            }
        }
    }
    Err(last_error)
}

unsafe fn write_proc_self_file(path: &[u8], data: &[u8]) -> io::Result<()> {
    let fd = libc::open(path.as_ptr().cast(), libc::O_WRONLY | libc::O_CLOEXEC);
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    let written = libc::write(fd, data.as_ptr().cast(), data.len());
    let err = if written < 0 {
        Some(io::Error::last_os_error())
    } else if (written as usize) != data.len() {
        Some(io::Error::new(
            io::ErrorKind::WriteZero,
            "short write to procfs map",
        ))
    } else {
        None
    };
    libc::close(fd);
    match err {
        Some(error) => Err(error),
        None => Ok(()),
    }
}

unsafe fn apply_read_only_mounts_in_child(plan: &PreparedMountPlan) -> io::Result<()> {
    if plan.mounts.is_empty() {
        return Ok(());
    }
    if libc::unshare(libc::CLONE_NEWUSER | libc::CLONE_NEWNS) != 0 {
        return Err(io::Error::last_os_error());
    }
    // Writing "deny" to setgroups is required before writing gid_map as an unprivileged user.
    let _ = write_proc_self_file(b"/proc/self/setgroups\0", b"deny");
    write_proc_self_file(b"/proc/self/uid_map\0", &plan.uid_map)?;
    write_proc_self_file(b"/proc/self/gid_map\0", &plan.gid_map)?;
    if libc::mount(
        std::ptr::null(),
        c"/".as_ptr(),
        std::ptr::null(),
        libc::MS_REC | libc::MS_PRIVATE,
        std::ptr::null(),
    ) != 0
    {
        return Err(io::Error::last_os_error());
    }
    for item in &plan.mounts {
        if libc::mount(
            item.path.as_ptr(),
            item.path.as_ptr(),
            std::ptr::null(),
            libc::MS_BIND | libc::MS_REC,
            std::ptr::null(),
        ) != 0
        {
            return Err(io::Error::last_os_error());
        }
        if libc::mount(
            std::ptr::null(),
            item.path.as_ptr(),
            std::ptr::null(),
            item.remount_flags,
            std::ptr::null(),
        ) != 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(())
}

fn add_path_rule(
    ruleset_fd: RawFd,
    path: &Path,
    allowed_access: u64,
    handled_fs: u64,
    required: bool,
) -> Result<()> {
    let resolved = match std::fs::canonicalize(path) {
        Ok(canonical) => canonical,
        Err(_) if !required => return Ok(()),
        Err(error) => return Err(SystemServiceError::Io(error)),
    };
    let cpath = CString::new(resolved.as_os_str().as_bytes()).map_err(|error| {
        SystemServiceError::Io(io::Error::new(io::ErrorKind::InvalidInput, error))
    })?;
    let fd = unsafe { libc::open(cpath.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
    if fd < 0 {
        if !required {
            return Ok(());
        }
        return Err(SystemServiceError::Io(io::Error::last_os_error()));
    }
    let mut stat_buf: libc::stat = unsafe { std::mem::zeroed() };
    let effective_access = if unsafe { libc::fstat(fd, &mut stat_buf) } == 0 {
        if (stat_buf.st_mode & libc::S_IFMT) == libc::S_IFDIR {
            allowed_access & handled_fs
        } else {
            allowed_access & ACCESS_FS_FILE_MASK & handled_fs
        }
    } else {
        allowed_access & handled_fs
    };
    let rule = LandlockPathBeneathAttr {
        allowed_access: effective_access,
        parent_fd: fd,
    };
    let result = unsafe {
        libc::syscall(
            SYS_LANDLOCK_ADD_RULE,
            ruleset_fd,
            LANDLOCK_RULE_PATH_BENEATH,
            std::ptr::from_ref(&rule),
            0u32,
        )
    };
    let err = if result != 0 {
        Some(io::Error::last_os_error())
    } else {
        None
    };
    unsafe {
        libc::close(fd);
    }
    if let Some(error) = err {
        return Err(SystemServiceError::Io(error));
    }
    Ok(())
}

#[cfg(target_arch = "x86_64")]
fn build_deny_network_bpf() -> Result<Vec<libc::sock_filter>> {
    let socket_nr = libc::SYS_socket as u32;
    let af_unix = libc::AF_UNIX as u32;
    let eperm = SECCOMP_RET_ERRNO | (libc::EPERM as u32 & 0x0000_ffff);
    let eacces = SECCOMP_RET_ERRNO | (libc::EACCES as u32 & 0x0000_ffff);
    Ok(vec![
        // 0: load seccomp_data.arch
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 4),
        // 1: if arch == x86_64 -> 3, else -> 2
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_CURRENT, 1, 0),
        // 2: return EPERM on arch mismatch
        bpf_stmt(BPF_RET | BPF_K, eperm),
        // 3: load seccomp_data.nr
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 0),
        // 4: reject x32 ABI syscalls (nr & 0x4000_0000 != 0)
        bpf_stmt(BPF_ALU | BPF_AND | BPF_K, X32_SYSCALL_BIT),
        // 5: if 0 -> 7, else -> 6 (EPERM)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, 0, 1, 0),
        // 6: return EPERM for x32 ABI
        bpf_stmt(BPF_RET | BPF_K, eperm),
        // 7: reload seccomp_data.nr
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 0),
        // 8: block io_uring_setup / enter / register (IORING_OP_SOCKET bypass)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_IO_URING_SETUP, 5, 0),
        // 9:
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_IO_URING_ENTER, 4, 0),
        // 10:
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_IO_URING_REGISTER, 3, 0),
        // 11: if nr == SYS_socket -> 12, else -> 15 (ALLOW)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, socket_nr, 0, 3),
        // 12: load seccomp_data.args[0] (socket domain)
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 16),
        // 13: if domain == AF_UNIX -> 15 (ALLOW), else -> 14 (EACCES)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, af_unix, 1, 0),
        // 14: deny non-UNIX socket or io_uring
        bpf_stmt(BPF_RET | BPF_K, eacces),
        // 15: allow
        bpf_stmt(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    ])
}

#[cfg(target_arch = "aarch64")]
fn build_deny_network_bpf() -> Result<Vec<libc::sock_filter>> {
    let socket_nr = libc::SYS_socket as u32;
    let af_unix = libc::AF_UNIX as u32;
    let eperm = SECCOMP_RET_ERRNO | (libc::EPERM as u32 & 0x0000_ffff);
    let eacces = SECCOMP_RET_ERRNO | (libc::EACCES as u32 & 0x0000_ffff);
    Ok(vec![
        // 0: load seccomp_data.arch
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 4),
        // 1: if arch == aarch64 -> 3, else -> 2
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_CURRENT, 1, 0),
        // 2: return EPERM on arch mismatch
        bpf_stmt(BPF_RET | BPF_K, eperm),
        // 3: load seccomp_data.nr
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 0),
        // 4: block io_uring_setup / enter / register (IORING_OP_SOCKET bypass)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_IO_URING_SETUP, 5, 0),
        // 5:
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_IO_URING_ENTER, 4, 0),
        // 6:
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, SYS_IO_URING_REGISTER, 3, 0),
        // 7: if nr == SYS_socket -> 8, else -> 11 (ALLOW)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, socket_nr, 0, 3),
        // 8: load seccomp_data.args[0] (socket domain)
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 16),
        // 9: if domain == AF_UNIX -> 11 (ALLOW), else -> 10 (EACCES)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, af_unix, 1, 0),
        // 10: deny non-UNIX socket or io_uring
        bpf_stmt(BPF_RET | BPF_K, eacces),
        // 11: allow
        bpf_stmt(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    ])
}

#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
fn build_deny_network_bpf() -> Result<Vec<libc::sock_filter>> {
    Err(SystemServiceError::Io(io::Error::new(
        io::ErrorKind::Unsupported,
        "linux seccomp network filter is unsupported on this architecture",
    )))
}

fn bpf_stmt(code: u16, k: u32) -> libc::sock_filter {
    libc::sock_filter {
        code,
        jt: 0,
        jf: 0,
        k,
    }
}

fn bpf_jump(code: u16, k: u32, jt: u8, jf: u8) -> libc::sock_filter {
    libc::sock_filter { code, jt, jf, k }
}
