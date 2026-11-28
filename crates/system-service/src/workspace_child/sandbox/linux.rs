use super::super::protocol::SandboxSpec;
use crate::{Result, SystemServiceError};
use std::ffi::CString;
use std::io;
use std::os::fd::RawFd;
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

// Universal Linux kernel syscall numbers (identical on x86_64 and aarch64).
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

const ACCESS_FS_READ_DIR_ALL: u64 = ACCESS_FS_EXECUTE | ACCESS_FS_READ_FILE | ACCESS_FS_READ_DIR;
const ACCESS_FS_FILE_RW_V1: u64 = ACCESS_FS_READ_FILE | ACCESS_FS_WRITE_FILE;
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
}

#[repr(C, packed)]
struct LandlockPathBeneathAttr {
    allowed_access: u64,
    parent_fd: i32,
}

const BPF_LD: u16 = 0x00;
const BPF_W: u16 = 0x00;
const BPF_ABS: u16 = 0x20;
const BPF_JMP: u16 = 0x05;
const BPF_JEQ: u16 = 0x10;
const BPF_K: u16 = 0x00;
const BPF_RET: u16 = 0x06;

const SECCOMP_RET_ALLOW: u32 = 0x7fff_0000;
const SECCOMP_RET_ERRNO: u32 = 0x0005_0000;

#[cfg(target_arch = "x86_64")]
const AUDIT_ARCH_CURRENT: u32 = 0xc000_003e;
#[cfg(target_arch = "aarch64")]
const AUDIT_ARCH_CURRENT: u32 = 0xc000_00b7;

pub(in super::super) struct PreparedLinuxSandbox {
    ruleset_fd: RawFd,
    network_filter: Option<Vec<libc::sock_filter>>,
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

        let attr = LandlockRulesetAttr {
            handled_access_fs: handled_fs,
        };
        let ruleset_fd = unsafe {
            libc::syscall(
                SYS_LANDLOCK_CREATE_RULESET,
                std::ptr::from_ref(&attr),
                std::mem::size_of::<LandlockRulesetAttr>(),
                0u32,
            )
        } as RawFd;
        if ruleset_fd < 0 {
            return Err(SystemServiceError::Io(io::Error::last_os_error()));
        }

        let guard = Self {
            ruleset_fd,
            network_filter: if spec.network == "denied" {
                Some(build_deny_network_bpf()?)
            } else {
                None
            },
        };

        // Always permit read-only access to the host filesystem (for system libraries, runtimes, and workspace reads).
        add_path_rule(
            guard.ruleset_fd,
            Path::new("/"),
            ACCESS_FS_READ_DIR_ALL,
            true,
        )?;

        // Always allow writing to /dev/null (and PTY devices when running an interactive terminal).
        let file_rw = (ACCESS_FS_FILE_RW_V1 | ACCESS_FS_TRUNCATE) & handled_fs;
        let _ = add_path_rule(guard.ruleset_fd, Path::new("/dev/null"), file_rw, false);
        if terminal {
            let _ = add_path_rule(guard.ruleset_fd, Path::new("/dev/tty"), file_rw, false);
            let _ = add_path_rule(guard.ruleset_fd, Path::new("/dev/pts"), handled_fs, false);
        }

        if spec.mode == "workspace_write" {
            for root in &spec.writable_roots {
                add_path_rule(guard.ruleset_fd, Path::new(root), handled_fs, true)?;
            }
            if let Some(temp_dir) = spec.temp_dir.as_deref() {
                add_path_rule(guard.ruleset_fd, Path::new(temp_dir), handled_fs, true)?;
            }
        }

        Ok(guard)
    }

    pub(in super::super) fn ruleset_fd(&self) -> RawFd {
        self.ruleset_fd
    }

    pub(in super::super) fn take_network_filter(&mut self) -> Option<Vec<libc::sock_filter>> {
        self.network_filter.take()
    }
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

/// Applies prebuilt Landlock ruleset and optional Seccomp-BPF network filter inside `pre_exec`.
/// Uses only async-signal-safe syscalls.
pub(in super::super) unsafe fn apply_in_child(
    ruleset_fd: RawFd,
    network_filter: Option<&[libc::sock_filter]>,
) -> io::Result<()> {
    if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 {
        return Err(io::Error::last_os_error());
    }
    if libc::syscall(SYS_LANDLOCK_RESTRICT_SELF, ruleset_fd, 0u32) != 0 {
        return Err(io::Error::last_os_error());
    }
    if let Some(filter) = network_filter {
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

fn add_path_rule(
    ruleset_fd: RawFd,
    path: &Path,
    allowed_access: u64,
    required: bool,
) -> Result<()> {
    let cpath = CString::new(path.as_os_str().as_bytes()).map_err(|error| {
        SystemServiceError::Io(io::Error::new(io::ErrorKind::InvalidInput, error))
    })?;
    let fd = unsafe { libc::open(cpath.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
    if fd < 0 {
        if !required {
            return Ok(());
        }
        return Err(SystemServiceError::Io(io::Error::last_os_error()));
    }
    let rule = LandlockPathBeneathAttr {
        allowed_access,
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

#[cfg(any(target_arch = "x86_64", target_arch = "aarch64"))]
fn build_deny_network_bpf() -> Result<Vec<libc::sock_filter>> {
    let socket_nr = libc::SYS_socket as u32;
    let af_unix = libc::AF_UNIX as u32;
    let eperm = SECCOMP_RET_ERRNO | (libc::EPERM as u32 & 0x0000_ffff);
    let eacces = SECCOMP_RET_ERRNO | (libc::EACCES as u32 & 0x0000_ffff);
    Ok(vec![
        // 0: load seccomp_data.arch
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 4),
        // 1: if arch == current -> 3, else -> 2
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, AUDIT_ARCH_CURRENT, 1, 0),
        // 2: return EPERM on arch mismatch
        bpf_stmt(BPF_RET | BPF_K, eperm),
        // 3: load seccomp_data.nr
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 0),
        // 4: if nr == SYS_socket -> 5, else -> 8 (ALLOW)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, socket_nr, 0, 3),
        // 5: load seccomp_data.args[0] (socket domain)
        bpf_stmt(BPF_LD | BPF_W | BPF_ABS, 16),
        // 6: if domain == AF_UNIX -> 8 (ALLOW), else -> 7 (EACCES)
        bpf_jump(BPF_JMP | BPF_JEQ | BPF_K, af_unix, 1, 0),
        // 7: deny non-UNIX socket creation
        bpf_stmt(BPF_RET | BPF_K, eacces),
        // 8: allow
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
