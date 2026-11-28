//! Text replacement supports ordinary single-link files owned by this user.
//! Refuse attributes we cannot preserve, rather than silently discarding them.
use crate::Result;
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io;
use std::path::Path;

pub(crate) fn read_mode(path: &Path) -> Result<Option<u32>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                Ok(Some(metadata.permissions().mode() & 0o7777))
            }
            #[cfg(not(unix))]
            {
                let _ = metadata;
                Ok(None)
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn set_mode(file: &File, mode: Option<u32>) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(mode.unwrap_or(0o600)))?;
    }
    #[cfg(not(unix))]
    {
        let _ = (file, mode);
    }
    Ok(())
}

pub(crate) fn validate(path: &Path, metadata: &fs::Metadata) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // A replacement creates a new inode. Refuse links, special bits and
        // foreign ownership instead of changing their meaning on replacement.
        if metadata.nlink() != 1
            || metadata.mode() & 0o7000 != 0
            || metadata.uid() != unsafe { libc::geteuid() }
            || metadata.gid() != unsafe { libc::getegid() }
        {
            return Err(io::Error::new(io::ErrorKind::Unsupported, "workspace text editing does not support hard links, special modes or foreign ownership").into());
        }
    }
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let path = CString::new(path.as_os_str().as_bytes())
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
        // Read a bounded snapshot once. A size-query/read pair can race with
        // macOS adding its own attributes and reject an otherwise valid file.
        let mut names = vec![0u8; 65536];
        #[cfg(target_os = "macos")]
        let read = unsafe {
            libc::listxattr(
                path.as_ptr(),
                names.as_mut_ptr().cast(),
                names.len(),
                libc::XATTR_NOFOLLOW,
            )
        };
        #[cfg(target_os = "linux")]
        let read =
            unsafe { libc::llistxattr(path.as_ptr(), names.as_mut_ptr().cast(), names.len()) };
        if read < 0 {
            let error = io::Error::last_os_error();
            if error.raw_os_error() == Some(libc::ENOTSUP)
                || error.raw_os_error() == Some(libc::EOPNOTSUPP)
            {
                names.clear();
            } else {
                return Err(error.into());
            }
        } else {
            names.truncate(read as usize);
        }
        if !names.is_empty() {
            // macOS assigns OS-owned provenance/MACL markers and SELinux Linux
            // assigns security.selinux to newly created files too; other
            // extended attributes remain unsupported.
            if names
                .split(|byte| *byte == 0)
                .filter(|name| !name.is_empty())
                .any(|name| {
                    let allowed_os_attr = (cfg!(target_os = "macos")
                        && (name == b"com.apple.provenance" || name == b"com.apple.macl"))
                        || (cfg!(target_os = "linux") && name == b"security.selinux");
                    !allowed_os_attr
                })
            {
                return Err(io::Error::new(
                    io::ErrorKind::Unsupported,
                    "workspace text editing does not support extended attributes or ACLs",
                )
                .into());
            }
        }
        #[cfg(target_os = "macos")]
        reject_macos_acl(&path)?;
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Foundation::{CloseHandle, ERROR_HANDLE_EOF, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::Storage::FileSystem::{
            CreateFileW, FindClose, FindFirstStreamW, FindNextStreamW, FindStreamInfoStandard,
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DEVICE,
            FILE_ATTRIBUTE_ENCRYPTED, FILE_ATTRIBUTE_READONLY, FILE_ATTRIBUTE_REPARSE_POINT,
            FILE_ATTRIBUTE_SYSTEM, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
            FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
            WIN32_FIND_STREAM_DATA,
        };

        const UNSUPPORTED_ATTRIBUTES: u32 = FILE_ATTRIBUTE_READONLY
            | FILE_ATTRIBUTE_SYSTEM
            | FILE_ATTRIBUTE_DEVICE
            | FILE_ATTRIBUTE_REPARSE_POINT
            | FILE_ATTRIBUTE_ENCRYPTED;

        if metadata.file_attributes() & UNSUPPORTED_ATTRIBUTES != 0 {
            return Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "workspace text editing does not support read-only, system, encrypted, device or reparse-point files",
            )
            .into());
        }

        let wide_path: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let handle = unsafe {
            CreateFileW(
                wide_path.as_ptr(),
                FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_FLAG_OPEN_REPARSE_POINT,
                std::ptr::null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error().into());
        }

        let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::zeroed();
        let ok = unsafe { GetFileInformationByHandle(handle, info.as_mut_ptr()) };
        let info_error = if ok == 0 {
            Some(io::Error::last_os_error())
        } else {
            None
        };
        unsafe {
            CloseHandle(handle);
        }
        if let Some(error) = info_error {
            return Err(error.into());
        }
        let info = unsafe { info.assume_init() };
        if info.nNumberOfLinks != 1 {
            return Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "workspace text editing does not support hard links",
            )
            .into());
        }
        if info.dwFileAttributes & UNSUPPORTED_ATTRIBUTES != 0 {
            return Err(io::Error::new(
                io::ErrorKind::Unsupported,
                "workspace text editing does not support read-only, system, encrypted, device or reparse-point files",
            )
            .into());
        }

        let mut stream_data = WIN32_FIND_STREAM_DATA::default();
        let find_handle = unsafe {
            FindFirstStreamW(
                wide_path.as_ptr(),
                FindStreamInfoStandard,
                std::ptr::from_mut(&mut stream_data).cast(),
                0,
            )
        };
        if find_handle == INVALID_HANDLE_VALUE {
            let error = io::Error::last_os_error();
            if error.raw_os_error().map(|code| code as u32) != Some(ERROR_HANDLE_EOF) {
                return Err(error.into());
            }
        } else {
            let mut stream_result: Result<()> = Ok(());
            loop {
                let len = stream_data
                    .cStreamName
                    .iter()
                    .position(|&unit| unit == 0)
                    .unwrap_or(stream_data.cStreamName.len());
                let name = String::from_utf16_lossy(&stream_data.cStreamName[..len]);
                if !name.eq_ignore_ascii_case("::$DATA") {
                    stream_result = Err(io::Error::new(
                        io::ErrorKind::Unsupported,
                        "workspace text editing does not support alternate data streams",
                    )
                    .into());
                    break;
                }
                stream_data = WIN32_FIND_STREAM_DATA::default();
                let next = unsafe {
                    FindNextStreamW(find_handle, std::ptr::from_mut(&mut stream_data).cast())
                };
                if next == 0 {
                    let error = io::Error::last_os_error();
                    if error.raw_os_error().map(|code| code as u32) != Some(ERROR_HANDLE_EOF) {
                        stream_result = Err(error.into());
                    }
                    break;
                }
            }
            unsafe {
                FindClose(find_handle);
            }
            stream_result?;
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let _ = (path, metadata);
        return Err(io::Error::other(
            "workspace text replacement attribute preservation is unsupported on this platform",
        )
        .into());
    }
    #[allow(unreachable_code)]
    Ok(())
}

#[cfg(target_os = "macos")]
fn reject_macos_acl(path: &std::ffi::CStr) -> Result<()> {
    // Darwin's extended ACL is separate from listxattr.
    unsafe extern "C" {
        fn acl_get_file(path: *const libc::c_char, kind: libc::c_int) -> *mut libc::c_void;
        fn acl_get_entry(
            acl: *mut libc::c_void,
            entry_id: libc::c_int,
            entry: *mut *mut libc::c_void,
        ) -> libc::c_int;
        fn acl_free(object: *mut libc::c_void) -> libc::c_int;
    }
    let acl = unsafe { acl_get_file(path.as_ptr(), 0x100) }; // ACL_TYPE_EXTENDED
    if acl.is_null() {
        let error = io::Error::last_os_error();
        if error.raw_os_error() == Some(libc::ENOENT)
            || error.raw_os_error() == Some(libc::ENOTSUP)
            || error.raw_os_error() == Some(libc::EOPNOTSUPP)
        {
            return Ok(());
        }
        return Err(error.into());
    }
    let mut entry = std::ptr::null_mut();
    let found = unsafe { acl_get_entry(acl, 0, &mut entry) }; // ACL_FIRST_ENTRY
    let error = io::Error::last_os_error();
    unsafe {
        acl_free(acl);
    }
    // Darwin returns -1/EINVAL for an empty ACL (unlike Linux's 0).
    if found == 0 {
        return Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "workspace text editing does not support extended ACLs",
        )
        .into());
    }
    if error.raw_os_error() != Some(libc::EINVAL) {
        return Err(error.into());
    }
    Ok(())
}

/// Bounded, opaque preservation evidence. Never supplied by a model tool.
pub(crate) type ExtendedAttributes = BTreeMap<String, String>;

/// Preserve access records from the *current* file using the platform copier.
/// They are OS-owned, not frozen content/version evidence. New files have no
/// source: leave their system-generated access records alone.
pub(crate) fn preserve_access(source: &Path, staging: &File) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        use std::os::fd::AsRawFd;
        use std::os::unix::fs::OpenOptionsExt;
        let current = match fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(source)
        {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        validate(source, &current.metadata()?)?;
        let access_size = unsafe {
            libc::fgetxattr(
                current.as_raw_fd(),
                c"com.apple.macl".as_ptr(),
                std::ptr::null_mut(),
                0,
                0,
                0,
            )
        };
        if access_size < 0 {
            let error = io::Error::last_os_error();
            if error.raw_os_error() == Some(libc::ENOATTR) {
                return Ok(());
            }
            return Err(error.into());
        }
        // Only the supported access record is copied. Provenance is managed by
        // macOS on the new inode, not transferred as user-owned metadata.
        unsafe extern "C" {
            fn copyfile_state_alloc() -> *mut libc::c_void;
            fn copyfile_state_free(state: *mut libc::c_void) -> libc::c_int;
            fn copyfile_state_set(
                state: *mut libc::c_void,
                flag: u32,
                value: *const libc::c_void,
            ) -> libc::c_int;
            fn copyfile_state_get(
                state: *mut libc::c_void,
                flag: u32,
                value: *mut libc::c_void,
            ) -> libc::c_int;
            fn fcopyfile(
                source: libc::c_int,
                destination: libc::c_int,
                state: *mut libc::c_void,
                flags: u32,
            ) -> libc::c_int;
        }
        unsafe extern "C" fn access_only(
            what: libc::c_int,
            stage: libc::c_int,
            state: *mut libc::c_void,
            _: *const libc::c_char,
            _: *const libc::c_char,
            _: *mut libc::c_void,
        ) -> libc::c_int {
            if stage == 3 {
                return 2;
            } // COPYFILE_ERR -> COPYFILE_QUIT
            if what == 5 && stage == 1 {
                // COPYFILE_COPY_XATTR / COPYFILE_START
                let mut name: *const libc::c_char = std::ptr::null();
                if unsafe {
                    copyfile_state_get(state, 9, (&mut name as *mut *const libc::c_char).cast())
                } != 0
                    || name.is_null()
                {
                    return 2;
                }
                if unsafe { std::ffi::CStr::from_ptr(name) } != c"com.apple.macl" {
                    return 1;
                } // COPYFILE_SKIP
            }
            0 // COPYFILE_CONTINUE
        }
        let state = unsafe { copyfile_state_alloc() };
        if state.is_null() {
            return Err(io::Error::last_os_error().into());
        }
        let result = unsafe {
            if copyfile_state_set(state, 6, access_only as *const libc::c_void) != 0 {
                -1
            } else {
                fcopyfile(current.as_raw_fd(), staging.as_raw_fd(), state, 1 << 2)
            } // COPYFILE_XATTR
        };
        let error = io::Error::last_os_error();
        unsafe {
            copyfile_state_free(state);
        }
        if result != 0 {
            return Err(error.into());
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (source, staging);
    Ok(())
}

pub(crate) fn validate_snapshot(attributes: &ExtendedAttributes) -> Result<()> {
    for (name, value) in attributes {
        if name != "com.apple.macl"
            || !cfg!(target_os = "macos")
            || value.len() > 8192
            || value.len() % 2 != 0
            || !value
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(
                io::Error::other("workspace extended attribute evidence is invalid").into(),
            );
        }
    }
    Ok(())
}

pub(crate) fn read_extended(path: &Path) -> Result<ExtendedAttributes> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let path = std::ffi::CString::new(path.as_os_str().as_bytes())
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidInput, error))?;
        let name = c"com.apple.macl";
        let count = unsafe {
            libc::getxattr(
                path.as_ptr(),
                name.as_ptr(),
                std::ptr::null_mut(),
                0,
                0,
                libc::XATTR_NOFOLLOW,
            )
        };
        if count < 0 {
            let error = io::Error::last_os_error();
            if matches!(error.raw_os_error(), Some(libc::ENOATTR | libc::ENOENT)) {
                return Ok(BTreeMap::new());
            }
            return Err(error.into());
        }
        if count > 4096 {
            return Err(io::Error::other(
                "workspace text editing does not support oversized access metadata",
            )
            .into());
        }
        let mut bytes = vec![0u8; count as usize];
        let read = unsafe {
            libc::getxattr(
                path.as_ptr(),
                name.as_ptr(),
                bytes.as_mut_ptr().cast(),
                bytes.len(),
                0,
                libc::XATTR_NOFOLLOW,
            )
        };
        if read != count {
            return Err(io::Error::other(
                "workspace extended attributes changed during inspection",
            )
            .into());
        }
        let hex = bytes
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        Ok(BTreeMap::from([("com.apple.macl".into(), hex)]))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Ok(BTreeMap::new())
    }
}

pub(crate) fn restore_extended(file: &File, attributes: &ExtendedAttributes) -> Result<()> {
    validate_snapshot(attributes)?;
    #[cfg(target_os = "macos")]
    {
        use std::os::fd::AsRawFd;
        if let Some(hex) = attributes.get("com.apple.macl") {
            let bytes = hex
                .as_bytes()
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| {
                    u8::from_str_radix(std::str::from_utf8(pair).expect("validated hex"), 16)
                        .expect("validated hex")
                })
                .collect::<Vec<_>>();
            if unsafe {
                libc::fsetxattr(
                    file.as_raw_fd(),
                    c"com.apple.macl".as_ptr(),
                    bytes.as_ptr().cast(),
                    bytes.len(),
                    0,
                    0,
                )
            } != 0
            {
                return Err(io::Error::last_os_error().into());
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = file;
    Ok(())
}
