use super::super::protocol::SandboxSpec;
use super::super::win_command::to_wide_null;
use super::{derive_capability_sid_subauthorities, windows_paths_overlap};
use crate::{Result, SystemServiceError};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, ERROR_SUCCESS, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW, DENY_ACCESS, EXPLICIT_ACCESS_W,
    GRANT_ACCESS, NO_MULTIPLE_TRUSTEE, REVOKE_ACCESS, SE_FILE_OBJECT, TRUSTEE_IS_SID,
    TRUSTEE_IS_UNKNOWN, TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_W,
};
use windows_sys::Win32::Security::{
    AddMandatoryAce, AllocateAndInitializeSid, CreateRestrictedToken, EqualSid, FreeSid, GetAce,
    GetLengthSid, GetTokenInformation, InitializeAcl, SetTokenInformation, TokenDefaultDacl,
    TokenIntegrityLevel, TokenLogonSid, ACCESS_ALLOWED_ACE, ACL, ACL_REVISION,
    CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION, DISABLE_MAX_PRIVILEGE,
    LABEL_SECURITY_INFORMATION, OBJECT_INHERIT_ACE, PSECURITY_DESCRIPTOR, PSID,
    SECURITY_MANDATORY_LABEL_AUTHORITY, SECURITY_WORLD_SID_AUTHORITY, SID_AND_ATTRIBUTES,
    SID_IDENTIFIER_AUTHORITY, TOKEN_ADJUST_DEFAULT, TOKEN_ASSIGN_PRIMARY, TOKEN_DEFAULT_DACL,
    TOKEN_DUPLICATE, TOKEN_GROUPS, TOKEN_MANDATORY_LABEL, TOKEN_QUERY, WRITE_RESTRICTED,
};
use windows_sys::Win32::Storage::FileSystem::{
    DELETE, FILE_ALL_ACCESS, FILE_DELETE_CHILD, FILE_GENERIC_WRITE,
};
use windows_sys::Win32::System::SystemServices::{
    ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE, SECURITY_MANDATORY_LOW_RID,
    SECURITY_MANDATORY_MEDIUM_RID, SE_GROUP_INTEGRITY, SYSTEM_MANDATORY_LABEL_ACE_TYPE,
    SYSTEM_MANDATORY_LABEL_NO_WRITE_UP,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

// Read + Write + Execute + Delete + DeleteChild without WRITE_DAC / WRITE_OWNER.
const CAPABILITY_DIR_ACCESS: u32 = 0x0013_01FF;
// Write + Delete + DeleteChild denied on read-only subpaths (e.g., .git) for capability SIDs.
const READ_ONLY_DENY_MASK: u32 = FILE_GENERIC_WRITE | DELETE | FILE_DELETE_CHILD;
const SECURITY_UNIQUE_SID_AUTHORITY: SID_IDENTIFIER_AUTHORITY = SID_IDENTIFIER_AUTHORITY {
    Value: [0, 0, 0, 0, 0, 4],
};

struct OwnedAllocatedSid(PSID);

impl OwnedAllocatedSid {
    fn everyone() -> io::Result<Self> {
        let mut sid: PSID = std::ptr::null_mut();
        let ok = unsafe {
            AllocateAndInitializeSid(
                &SECURITY_WORLD_SID_AUTHORITY,
                1,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                &mut sid,
            )
        };
        if ok == 0 || sid.is_null() {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(sid))
    }

    fn integrity(rid: i32) -> io::Result<Self> {
        let mut sid: PSID = std::ptr::null_mut();
        let ok = unsafe {
            AllocateAndInitializeSid(
                &SECURITY_MANDATORY_LABEL_AUTHORITY,
                1,
                rid as u32,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                &mut sid,
            )
        };
        if ok == 0 || sid.is_null() {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(sid))
    }

    fn for_path(domain: &str, path: &str) -> io::Result<Self> {
        let sub = derive_capability_sid_subauthorities(domain, path);
        let mut sid: PSID = std::ptr::null_mut();
        let ok = unsafe {
            AllocateAndInitializeSid(
                &SECURITY_UNIQUE_SID_AUTHORITY,
                4,
                sub[0],
                sub[1],
                sub[2],
                sub[3],
                0,
                0,
                0,
                0,
                &mut sid,
            )
        };
        if ok == 0 || sid.is_null() {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(sid))
    }

    fn as_psid(&self) -> PSID {
        self.0
    }
}

impl Drop for OwnedAllocatedSid {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                FreeSid(self.0);
            }
            self.0 = std::ptr::null_mut();
        }
    }
}

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                CloseHandle(self.0);
            }
            self.0 = std::ptr::null_mut();
        }
    }
}

pub(in super::super) struct PreparedWindowsSandbox {
    token: OwnedHandle,
    revocable_temp: Option<(String, PSID)>,
    _keep_sids: Vec<OwnedAllocatedSid>,
    _logon_buf: Vec<usize>,
}

impl Drop for PreparedWindowsSandbox {
    fn drop(&mut self) {
        if let Some((temp_path, temp_sid)) = self.revocable_temp.take() {
            let _ = revoke_directory_write_grant(&temp_path, temp_sid);
        }
    }
}

impl PreparedWindowsSandbox {
    pub(in super::super) fn prepare(
        spec: &SandboxSpec,
        environment: &mut BTreeMap<String, String>,
    ) -> Result<Self> {
        if spec.network == "denied" {
            return Err(SystemServiceError::Io(io::Error::new(
                io::ErrorKind::Unsupported,
                "windows sandbox does not support OS-level network denial",
            )));
        }

        let everyone = OwnedAllocatedSid::everyone()?;
        let low_integrity = OwnedAllocatedSid::integrity(SECURITY_MANDATORY_LOW_RID)?;
        let medium_integrity = OwnedAllocatedSid::integrity(SECURITY_MANDATORY_MEDIUM_RID)?;

        let mut current_token_raw: HANDLE = std::ptr::null_mut();
        if unsafe {
            OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ADJUST_DEFAULT | TOKEN_ASSIGN_PRIMARY,
                &mut current_token_raw,
            )
        } == 0
        {
            return Err(SystemServiceError::Io(io::Error::last_os_error()));
        }
        let current_token = OwnedHandle(current_token_raw);

        let (logon_buf, logon_sid) = query_logon_sid(current_token.0)?;

        let mut capability_sids: Vec<OwnedAllocatedSid> = Vec::new();
        let mut workspace_sids: Vec<PSID> = Vec::new();
        let mut default_dacl_sid: PSID = everyone.as_psid();
        let mut revocable_temp: Option<(String, PSID)> = None;

        if spec.mode == "workspace_write" {
            let mut canonical_roots = Vec::with_capacity(spec.writable_roots.len());
            for root in &spec.writable_roots {
                canonical_roots.push(canonical_windows_path(root)?);
            }
            let canonical_temp = if let Some(temp_dir) = spec.temp_dir.as_deref() {
                std::fs::create_dir_all(temp_dir)?;
                let resolved = canonical_windows_path(temp_dir)?;
                for root in &canonical_roots {
                    if windows_paths_overlap(root, &resolved) {
                        return Err(SystemServiceError::InvalidInput(
                            "windows sandbox temp_dir must not overlap a writable workspace root"
                                .to_string(),
                        ));
                    }
                }
                Some(resolved)
            } else {
                None
            };

            for canonical in &canonical_roots {
                let cap_sid = OwnedAllocatedSid::for_path("wanex.workspace", canonical)?;
                apply_directory_write_grant(
                    canonical,
                    cap_sid.as_psid(),
                    everyone.as_psid(),
                    low_integrity.as_psid(),
                )?;
                default_dacl_sid = cap_sid.as_psid();
                workspace_sids.push(cap_sid.as_psid());
                capability_sids.push(cap_sid);
            }

            if !spec.read_only_subpaths.is_empty() && !workspace_sids.is_empty() {
                for raw_subpath in &spec.read_only_subpaths {
                    let subpath = Path::new(raw_subpath);
                    let metadata = match std::fs::symlink_metadata(subpath) {
                        Ok(meta) => meta,
                        Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                        Err(error) => return Err(error.into()),
                    };
                    let canonical_subpath = canonical_windows_path(raw_subpath)?;
                    apply_read_only_subpath_protection(
                        &canonical_subpath,
                        metadata.is_dir(),
                        &workspace_sids,
                        medium_integrity.as_psid(),
                    )?;
                }
            }

            if let Some(canonical_temp) = canonical_temp {
                let temp_sid = OwnedAllocatedSid::for_path("wanex.temp", &canonical_temp)?;
                apply_directory_write_grant(
                    &canonical_temp,
                    temp_sid.as_psid(),
                    everyone.as_psid(),
                    low_integrity.as_psid(),
                )?;
                set_env_case_insensitive(environment, "TMP", &canonical_temp);
                set_env_case_insensitive(environment, "TEMP", &canonical_temp);
                default_dacl_sid = temp_sid.as_psid();
                revocable_temp = Some((canonical_temp, temp_sid.as_psid()));
                capability_sids.push(temp_sid);
            }
        }

        let mut restricting_sids: Vec<SID_AND_ATTRIBUTES> = vec![
            SID_AND_ATTRIBUTES {
                Sid: logon_sid,
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: everyone.as_psid(),
                Attributes: 0,
            },
        ];
        for cap in &capability_sids {
            restricting_sids.push(SID_AND_ATTRIBUTES {
                Sid: cap.as_psid(),
                Attributes: 0,
            });
        }

        // Never pass LUA_TOKEN: built-in Administrator accounts (including CI runners) fail spawn with LUA_TOKEN.
        let mut restricted_raw: HANDLE = std::ptr::null_mut();
        if unsafe {
            CreateRestrictedToken(
                current_token.0,
                DISABLE_MAX_PRIVILEGE | WRITE_RESTRICTED,
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
                restricting_sids.len() as u32,
                restricting_sids.as_ptr(),
                &mut restricted_raw,
            )
        } == 0
        {
            let err = io::Error::last_os_error();
            if let Some((temp_path, temp_sid)) = revocable_temp.take() {
                let _ = revoke_directory_write_grant(&temp_path, temp_sid);
            }
            return Err(SystemServiceError::Io(err));
        }
        let restricted = OwnedHandle(restricted_raw);

        // Downgrade integrity level to Low so ambient writes/deletes outside Low-labeled roots fail closed.
        let sid_len = unsafe { GetLengthSid(low_integrity.as_psid()) } as usize;
        let label_bytes = std::mem::size_of::<TOKEN_MANDATORY_LABEL>() + sid_len;
        let mut label_buf = vec![0usize; label_bytes.div_ceil(std::mem::size_of::<usize>())];
        unsafe {
            label_buf
                .as_mut_ptr()
                .cast::<TOKEN_MANDATORY_LABEL>()
                .write(TOKEN_MANDATORY_LABEL {
                    Label: SID_AND_ATTRIBUTES {
                        Sid: low_integrity.as_psid(),
                        Attributes: SE_GROUP_INTEGRITY as u32,
                    },
                });
        }
        if unsafe {
            SetTokenInformation(
                restricted.0,
                TokenIntegrityLevel,
                label_buf.as_ptr().cast(),
                label_bytes as u32,
            )
        } == 0
        {
            let err = io::Error::last_os_error();
            if let Some((temp_path, temp_sid)) = revocable_temp.take() {
                let _ = revoke_directory_write_grant(&temp_path, temp_sid);
            }
            return Err(SystemServiceError::Io(err));
        }

        // Configure token default DACL so newly created kernel objects (pipes/events) remain accessible.
        if let Err(err) = set_token_default_dacl(restricted.0, default_dacl_sid) {
            if let Some((temp_path, temp_sid)) = revocable_temp.take() {
                let _ = revoke_directory_write_grant(&temp_path, temp_sid);
            }
            return Err(SystemServiceError::Io(err));
        }

        let mut keep_sids = vec![everyone, low_integrity, medium_integrity];
        keep_sids.extend(capability_sids);

        Ok(Self {
            token: restricted,
            revocable_temp,
            _keep_sids: keep_sids,
            _logon_buf: logon_buf,
        })
    }

    pub(in super::super) fn token_handle(&self) -> HANDLE {
        self.token.0
    }
}

fn canonical_windows_path(raw: &str) -> io::Result<String> {
    let canonical = std::fs::canonicalize(Path::new(raw))?;
    let text = canonical.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        Ok(format!(r"\\{unc}"))
    } else if let Some(local) = text.strip_prefix(r"\\?\") {
        Ok(local.to_string())
    } else {
        Ok(text.into_owned())
    }
}

fn set_env_case_insensitive(environment: &mut BTreeMap<String, String>, key: &str, value: &str) {
    let existing: Vec<String> = environment
        .keys()
        .filter(|candidate| candidate.eq_ignore_ascii_case(key))
        .cloned()
        .collect();
    for old in existing {
        environment.remove(&old);
    }
    environment.insert(key.to_string(), value.to_string());
}

fn acl_lock_path(canonical_path: &str) -> PathBuf {
    let mut hasher = Sha256::new();
    hasher.update(canonical_path.to_ascii_lowercase().as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest[..8].iter().map(|b| format!("{b:02x}")).collect();
    std::env::temp_dir()
        .join("wanex-acl-locks")
        .join(format!("{hex}.lock"))
}

fn query_logon_sid(token: HANDLE) -> io::Result<(Vec<usize>, PSID)> {
    let mut needed: u32 = 0;
    unsafe {
        GetTokenInformation(token, TokenLogonSid, std::ptr::null_mut(), 0, &mut needed);
    }
    if needed == 0 {
        return Err(io::Error::last_os_error());
    }
    let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
    let mut buffer = vec![0usize; words];
    if unsafe {
        GetTokenInformation(
            token,
            TokenLogonSid,
            buffer.as_mut_ptr().cast(),
            needed,
            &mut needed,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let groups = unsafe { &*(buffer.as_ptr().cast::<TOKEN_GROUPS>()) };
    if groups.GroupCount == 0 || groups.Groups[0].Sid.is_null() {
        return Err(io::Error::other("windows token logon SID is missing"));
    }
    let sid = groups.Groups[0].Sid;
    Ok((buffer, sid))
}

unsafe fn acl_has_exact_ace(
    acl: *const ACL,
    ace_type: u8,
    ace_flags: u8,
    mask: u32,
    sid: PSID,
) -> bool {
    if acl.is_null() {
        return false;
    }
    let count = u32::from((*acl).AceCount);
    for index in 0..count {
        let mut raw_ace: *mut std::ffi::c_void = std::ptr::null_mut();
        if GetAce(acl, index, &mut raw_ace) == 0 || raw_ace.is_null() {
            return false;
        }
        let ace = &*(raw_ace.cast::<ACCESS_ALLOWED_ACE>());
        if ace.Header.AceType == ace_type && ace.Header.AceFlags == ace_flags && ace.Mask == mask {
            let inline_sid = std::ptr::from_ref(&ace.SidStart).cast_mut().cast();
            if EqualSid(inline_sid, sid) != 0 {
                return true;
            }
        }
    }
    false
}

fn build_mandatory_label_sacl(label_sid: PSID, inheritance: u32) -> io::Result<Vec<usize>> {
    let sid_len = unsafe { GetLengthSid(label_sid) } as usize;
    let sacl_bytes = std::mem::size_of::<ACL>() + 16 + sid_len;
    let mut sacl_buf = vec![0usize; sacl_bytes.div_ceil(std::mem::size_of::<usize>())];
    let sacl_ptr = sacl_buf.as_mut_ptr().cast::<ACL>();
    let sacl_ok = unsafe {
        InitializeAcl(
            sacl_ptr,
            (sacl_buf.len() * std::mem::size_of::<usize>()) as u32,
            ACL_REVISION,
        ) != 0
            && AddMandatoryAce(
                sacl_ptr,
                ACL_REVISION,
                inheritance,
                SYSTEM_MANDATORY_LABEL_NO_WRITE_UP,
                label_sid,
            ) != 0
    };
    if !sacl_ok {
        return Err(io::Error::last_os_error());
    }
    Ok(sacl_buf)
}

fn apply_directory_write_grant(
    path: &str,
    capability_sid: PSID,
    everyone_sid: PSID,
    low_integrity_sid: PSID,
) -> io::Result<()> {
    let _lock = crate::atomic_file::acquire_path_write_lock(&acl_lock_path(path))?;
    let wide_path = to_wide_null(path);

    let mut old_dacl: *mut ACL = std::ptr::null_mut();
    let mut old_sacl: *mut ACL = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let read_status = unsafe {
        GetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut old_dacl,
            &mut old_sacl,
            &mut sd,
        )
    };
    if read_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(read_status as i32));
    }

    // Idempotent fast-path: skip SetNamedSecurityInfoW (and full-tree ACL re-propagation)
    // when the exact capability grant, ambient-delete deny, and Low label already stand.
    let already_applied = unsafe {
        acl_has_exact_ace(
            old_dacl,
            ACCESS_ALLOWED_ACE_TYPE as u8,
            (CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE) as u8,
            CAPABILITY_DIR_ACCESS,
            capability_sid,
        ) && acl_has_exact_ace(
            old_dacl,
            ACCESS_DENIED_ACE_TYPE as u8,
            CONTAINER_INHERIT_ACE as u8,
            FILE_DELETE_CHILD,
            everyone_sid,
        ) && acl_has_exact_ace(
            old_sacl,
            SYSTEM_MANDATORY_LABEL_ACE_TYPE as u8,
            (CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE) as u8,
            SYSTEM_MANDATORY_LABEL_NO_WRITE_UP,
            low_integrity_sid,
        )
    };
    if already_applied {
        if !sd.is_null() {
            unsafe {
                LocalFree(sd.cast());
            }
        }
        return Ok(());
    }

    let entries = [
        // Deny ambient FILE_DELETE_CHILD to Everyone on containers only so one Low-integrity root cannot
        // delete another root's files without spreading bit 0x40 onto individual files.
        EXPLICIT_ACCESS_W {
            grfAccessPermissions: FILE_DELETE_CHILD,
            grfAccessMode: DENY_ACCESS,
            grfInheritance: CONTAINER_INHERIT_ACE,
            Trustee: TRUSTEE_W {
                pMultipleTrustee: std::ptr::null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP,
                ptstrName: everyone_sid.cast(),
            },
        },
        // Grant the capability SID full workspace file operations (excluding WRITE_DAC/WRITE_OWNER).
        EXPLICIT_ACCESS_W {
            grfAccessPermissions: CAPABILITY_DIR_ACCESS,
            grfAccessMode: GRANT_ACCESS,
            grfInheritance: CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE,
            Trustee: TRUSTEE_W {
                pMultipleTrustee: std::ptr::null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_UNKNOWN,
                ptstrName: capability_sid.cast(),
            },
        },
    ];

    let mut new_dacl: *mut ACL = std::ptr::null_mut();
    let acl_status = unsafe {
        SetEntriesInAclW(
            entries.len() as u32,
            entries.as_ptr(),
            old_dacl,
            &mut new_dacl,
        )
    };
    if !sd.is_null() {
        unsafe {
            LocalFree(sd.cast());
        }
    }
    if acl_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(acl_status as i32));
    }

    let sacl_buf = match build_mandatory_label_sacl(
        low_integrity_sid,
        CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE,
    ) {
        Ok(buf) => buf,
        Err(error) => {
            unsafe {
                LocalFree(new_dacl.cast());
            }
            return Err(error);
        }
    };
    let sacl_ptr = sacl_buf.as_ptr().cast::<ACL>();

    let set_status = unsafe {
        SetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            new_dacl,
            sacl_ptr,
        )
    };
    unsafe {
        LocalFree(new_dacl.cast());
    }
    if set_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(set_status as i32));
    }
    Ok(())
}

fn apply_read_only_subpath_protection(
    path: &str,
    is_dir: bool,
    workspace_sids: &[PSID],
    medium_integrity_sid: PSID,
) -> io::Result<()> {
    let _lock = crate::atomic_file::acquire_path_write_lock(&acl_lock_path(path))?;
    let wide_path = to_wide_null(path);
    let inheritance = if is_dir {
        CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE
    } else {
        0
    };

    let mut old_dacl: *mut ACL = std::ptr::null_mut();
    let mut old_sacl: *mut ACL = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let read_status = unsafe {
        GetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut old_dacl,
            &mut old_sacl,
            &mut sd,
        )
    };
    if read_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(read_status as i32));
    }

    let already_protected = unsafe {
        acl_has_exact_ace(
            old_sacl,
            SYSTEM_MANDATORY_LABEL_ACE_TYPE as u8,
            inheritance as u8,
            SYSTEM_MANDATORY_LABEL_NO_WRITE_UP,
            medium_integrity_sid,
        ) && workspace_sids.iter().all(|sid| {
            acl_has_exact_ace(
                old_dacl,
                ACCESS_DENIED_ACE_TYPE as u8,
                inheritance as u8,
                READ_ONLY_DENY_MASK,
                *sid,
            )
        })
    };
    if already_protected {
        if !sd.is_null() {
            unsafe {
                LocalFree(sd.cast());
            }
        }
        return Ok(());
    }

    let entries: Vec<EXPLICIT_ACCESS_W> = workspace_sids
        .iter()
        .map(|sid| EXPLICIT_ACCESS_W {
            grfAccessPermissions: READ_ONLY_DENY_MASK,
            grfAccessMode: DENY_ACCESS,
            grfInheritance: inheritance,
            Trustee: TRUSTEE_W {
                pMultipleTrustee: std::ptr::null_mut(),
                MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
                TrusteeForm: TRUSTEE_IS_SID,
                TrusteeType: TRUSTEE_IS_UNKNOWN,
                ptstrName: (*sid).cast(),
            },
        })
        .collect();

    let mut new_dacl: *mut ACL = std::ptr::null_mut();
    let acl_status = unsafe {
        SetEntriesInAclW(
            entries.len() as u32,
            entries.as_ptr(),
            old_dacl,
            &mut new_dacl,
        )
    };
    if !sd.is_null() {
        unsafe {
            LocalFree(sd.cast());
        }
    }
    if acl_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(acl_status as i32));
    }

    let sacl_buf = match build_mandatory_label_sacl(medium_integrity_sid, inheritance) {
        Ok(buf) => buf,
        Err(error) => {
            unsafe {
                LocalFree(new_dacl.cast());
            }
            return Err(error);
        }
    };
    let set_status = unsafe {
        SetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            new_dacl,
            sacl_buf.as_ptr().cast::<ACL>(),
        )
    };
    unsafe {
        LocalFree(new_dacl.cast());
    }
    if set_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(set_status as i32));
    }
    Ok(())
}

fn revoke_directory_write_grant(path: &str, capability_sid: PSID) -> io::Result<()> {
    if !Path::new(path).exists() {
        return Ok(());
    }
    let _lock = crate::atomic_file::acquire_path_write_lock(&acl_lock_path(path))?;
    let wide_path = to_wide_null(path);

    let mut old_dacl: *mut ACL = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let read_status = unsafe {
        GetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut old_dacl,
            std::ptr::null_mut(),
            &mut sd,
        )
    };
    if read_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(read_status as i32));
    }
    let entry = EXPLICIT_ACCESS_W {
        grfAccessPermissions: 0,
        grfAccessMode: REVOKE_ACCESS,
        grfInheritance: CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE,
        Trustee: TRUSTEE_W {
            pMultipleTrustee: std::ptr::null_mut(),
            MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: TRUSTEE_IS_UNKNOWN,
            ptstrName: capability_sid.cast(),
        },
    };
    let mut new_dacl: *mut ACL = std::ptr::null_mut();
    let acl_status = unsafe { SetEntriesInAclW(1, &entry, old_dacl, &mut new_dacl) };
    if !sd.is_null() {
        unsafe {
            LocalFree(sd.cast());
        }
    }
    if acl_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(acl_status as i32));
    }
    let set_status = unsafe {
        SetNamedSecurityInfoW(
            wide_path.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | LABEL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            new_dacl,
            std::ptr::null(),
        )
    };
    unsafe {
        LocalFree(new_dacl.cast());
    }
    if set_status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(set_status as i32));
    }
    Ok(())
}

fn set_token_default_dacl(token: HANDLE, sid: PSID) -> io::Result<()> {
    let mut needed: u32 = 0;
    unsafe {
        GetTokenInformation(
            token,
            TokenDefaultDacl,
            std::ptr::null_mut(),
            0,
            &mut needed,
        );
    }
    if needed == 0 {
        return Err(io::Error::last_os_error());
    }
    let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
    let mut buf = vec![0usize; words];
    if unsafe {
        GetTokenInformation(
            token,
            TokenDefaultDacl,
            buf.as_mut_ptr().cast(),
            needed,
            &mut needed,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    let current = unsafe { &*(buf.as_ptr().cast::<TOKEN_DEFAULT_DACL>()) };
    let entry = EXPLICIT_ACCESS_W {
        grfAccessPermissions: FILE_ALL_ACCESS,
        grfAccessMode: GRANT_ACCESS,
        grfInheritance: 0,
        Trustee: TRUSTEE_W {
            pMultipleTrustee: std::ptr::null_mut(),
            MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: TRUSTEE_IS_UNKNOWN,
            ptstrName: sid.cast(),
        },
    };
    let mut new_dacl: *mut ACL = std::ptr::null_mut();
    let status = unsafe { SetEntriesInAclW(1, &entry, current.DefaultDacl, &mut new_dacl) };
    if status != ERROR_SUCCESS {
        return Err(io::Error::from_raw_os_error(status as i32));
    }
    let updated = TOKEN_DEFAULT_DACL {
        DefaultDacl: new_dacl,
    };
    let set_ok = unsafe {
        SetTokenInformation(
            token,
            TokenDefaultDacl,
            std::ptr::from_ref(&updated).cast(),
            std::mem::size_of::<TOKEN_DEFAULT_DACL>() as u32,
        )
    };
    unsafe {
        LocalFree(new_dacl.cast());
    }
    if set_ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}
