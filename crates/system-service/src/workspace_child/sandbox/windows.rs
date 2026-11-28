use super::super::protocol::SandboxSpec;
use super::super::win_command::to_wide_null;
use super::{derive_capability_sid_subauthorities, windows_paths_overlap};
use crate::{Result, SystemServiceError};
use std::collections::BTreeMap;
use std::io;
use std::path::Path;
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, ERROR_SUCCESS, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW, DENY_ACCESS, EXPLICIT_ACCESS_W,
    GRANT_ACCESS, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, TRUSTEE_IS_SID, TRUSTEE_IS_UNKNOWN,
    TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_W,
};
use windows_sys::Win32::Security::{
    AddMandatoryAce, AllocateAndInitializeSid, CreateRestrictedToken, FreeSid, GetLengthSid,
    GetTokenInformation, InitializeAcl, SetTokenInformation, TokenDefaultDacl, TokenIntegrityLevel,
    TokenLogonSid, ACL, ACL_REVISION, CONTAINER_INHERIT_ACE, DACL_SECURITY_INFORMATION,
    DISABLE_MAX_PRIVILEGE, LABEL_SECURITY_INFORMATION, OBJECT_INHERIT_ACE, PSECURITY_DESCRIPTOR,
    PSID, SECURITY_MANDATORY_LABEL_AUTHORITY, SECURITY_WORLD_SID_AUTHORITY, SID_AND_ATTRIBUTES,
    SID_IDENTIFIER_AUTHORITY, TOKEN_ADJUST_DEFAULT, TOKEN_ASSIGN_PRIMARY, TOKEN_DEFAULT_DACL,
    TOKEN_DUPLICATE, TOKEN_GROUPS, TOKEN_MANDATORY_LABEL, TOKEN_QUERY, WRITE_RESTRICTED,
};
use windows_sys::Win32::Storage::FileSystem::{FILE_ALL_ACCESS, FILE_DELETE_CHILD};
use windows_sys::Win32::System::SystemServices::{
    SECURITY_MANDATORY_LOW_RID, SE_GROUP_INTEGRITY, SYSTEM_MANDATORY_LABEL_NO_WRITE_UP,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

// Read + Write + Execute + Delete + DeleteChild without WRITE_DAC / WRITE_OWNER.
const CAPABILITY_DIR_ACCESS: u32 = 0x0013_01FF;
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

    fn low_integrity() -> io::Result<Self> {
        let mut sid: PSID = std::ptr::null_mut();
        let ok = unsafe {
            AllocateAndInitializeSid(
                &SECURITY_MANDATORY_LABEL_AUTHORITY,
                1,
                SECURITY_MANDATORY_LOW_RID as u32,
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
    _keep_sids: Vec<OwnedAllocatedSid>,
    _logon_buf: Vec<u8>,
}

impl PreparedWindowsSandbox {
    pub(in super::super) fn prepare(
        spec: &SandboxSpec,
        environment: &mut BTreeMap<String, String>,
    ) -> Result<Self> {
        if let Some(temp_dir) = spec.temp_dir.as_deref() {
            for root in &spec.writable_roots {
                if windows_paths_overlap(root, temp_dir) {
                    return Err(SystemServiceError::InvalidInput(
                        "windows sandbox temp_dir must not overlap a writable workspace root"
                            .to_string(),
                    ));
                }
            }
        }

        let everyone = OwnedAllocatedSid::everyone()?;
        let low_integrity = OwnedAllocatedSid::low_integrity()?;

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
        let mut default_dacl_sid: PSID = everyone.as_psid();

        if spec.mode == "workspace_write" {
            for root in &spec.writable_roots {
                let canonical = canonical_windows_path(root)?;
                let cap_sid = OwnedAllocatedSid::for_path("wanex.workspace", &canonical)?;
                apply_directory_write_grant(
                    &canonical,
                    cap_sid.as_psid(),
                    everyone.as_psid(),
                    low_integrity.as_psid(),
                )?;
                default_dacl_sid = cap_sid.as_psid();
                capability_sids.push(cap_sid);
            }
            if let Some(temp_dir) = spec.temp_dir.as_deref() {
                std::fs::create_dir_all(temp_dir)?;
                let canonical_temp = canonical_windows_path(temp_dir)?;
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
            return Err(SystemServiceError::Io(io::Error::last_os_error()));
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
            return Err(SystemServiceError::Io(io::Error::last_os_error()));
        }

        // Configure token default DACL so newly created kernel objects (pipes/events) remain accessible.
        set_token_default_dacl(restricted.0, default_dacl_sid)?;

        let mut keep_sids = vec![everyone, low_integrity];
        keep_sids.extend(capability_sids);

        Ok(Self {
            token: restricted,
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
    Ok(text.strip_prefix(r"\\?\").unwrap_or(&text).to_string())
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

fn query_logon_sid(token: HANDLE) -> io::Result<(Vec<u8>, PSID)> {
    let mut needed: u32 = 0;
    unsafe {
        GetTokenInformation(token, TokenLogonSid, std::ptr::null_mut(), 0, &mut needed);
    }
    if needed == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut buffer = vec![0u8; needed as usize];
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

fn apply_directory_write_grant(
    path: &str,
    capability_sid: PSID,
    everyone_sid: PSID,
    low_integrity_sid: PSID,
) -> io::Result<()> {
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

    // Build Low Mandatory Label SACL (NO_WRITE_UP) with container/object inheritance.
    let sid_len = unsafe { GetLengthSid(low_integrity_sid) } as usize;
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
                CONTAINER_INHERIT_ACE | OBJECT_INHERIT_ACE,
                SYSTEM_MANDATORY_LABEL_NO_WRITE_UP,
                low_integrity_sid,
            ) != 0
    };
    if !sacl_ok {
        let error = io::Error::last_os_error();
        unsafe {
            LocalFree(new_dacl.cast());
        }
        return Err(error);
    }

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
    let mut buf = vec![0u8; needed as usize];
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
