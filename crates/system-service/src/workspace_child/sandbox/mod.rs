#[cfg(target_os = "linux")]
pub(super) mod linux;
#[cfg(windows)]
pub(super) mod windows;

#[cfg(any(windows, test))]
use sha2::{Digest, Sha256};

/// Derives four deterministic 32-bit SID sub-authorities from a domain-separated canonical path.
/// Used by the Windows ACL restricted-token backend (`S-1-4-<a0>-<a1>-<a2>-<a3>`).
#[cfg(any(windows, test))]
pub(super) fn derive_capability_sid_subauthorities(domain: &str, canonical_path: &str) -> [u32; 4] {
    let normalized = canonical_path
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_uppercase();
    let mut hasher = Sha256::new();
    hasher.update(domain.as_bytes());
    hasher.update([0]);
    hasher.update(normalized.as_bytes());
    let digest = hasher.finalize();
    [
        u32::from_le_bytes([digest[0], digest[1], digest[2], digest[3]]),
        u32::from_le_bytes([digest[4], digest[5], digest[6], digest[7]]),
        u32::from_le_bytes([digest[8], digest[9], digest[10], digest[11]]),
        u32::from_le_bytes([digest[12], digest[13], digest[14], digest[15]]),
    ]
}

/// Checks whether two Windows paths overlap (either equals or contains the other).
#[cfg(any(windows, test))]
pub(super) fn windows_paths_overlap(left: &str, right: &str) -> bool {
    let normalize = |value: &str| {
        value
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_uppercase()
    };
    let a = normalize(left);
    let b = normalize(right);
    if a.is_empty() || b.is_empty() {
        return false;
    }
    a == b
        || a.strip_prefix(&b)
            .is_some_and(|rest| rest.starts_with('\\'))
        || b.strip_prefix(&a)
            .is_some_and(|rest| rest.starts_with('\\'))
}

#[cfg(test)]
mod tests {
    use super::{derive_capability_sid_subauthorities, windows_paths_overlap};

    #[test]
    fn capability_sid_derivation_is_deterministic_case_insensitive_and_domain_separated() {
        let a = derive_capability_sid_subauthorities("wanex.workspace", "C:\\Repo\\Project\\");
        let b = derive_capability_sid_subauthorities("wanex.workspace", "c:/repo/project");
        let temp = derive_capability_sid_subauthorities("wanex.temp", "C:\\Repo\\Project");
        assert_eq!(a, b);
        assert_ne!(a, temp);
    }

    #[test]
    fn detects_windows_path_overlap_across_case_and_separators() {
        assert!(windows_paths_overlap("C:\\repo", "c:/repo/sub"));
        assert!(windows_paths_overlap("C:\\repo\\sub", "C:\\repo\\"));
        assert!(windows_paths_overlap("C:\\repo", "C:\\repo"));
        assert!(!windows_paths_overlap("C:\\repo", "C:\\repo2"));
        assert!(!windows_paths_overlap("C:\\repo", "D:\\temp"));
    }
}
