use std::collections::BTreeMap;

/// Quotes a single argument following Microsoft C runtime (`CommandLineToArgvW`) rules.
pub(super) fn quote_windows_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| c == ' ' || c == '\t' || c == '"') {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            out.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

/// Builds a NUL-terminated UTF-16 command line suitable for `CreateProcessW` / `CreateProcessAsUserW`.
pub(super) fn format_windows_command_line(program: &str, args: &[String]) -> Vec<u16> {
    let mut command_line = quote_windows_arg(program);
    for arg in args {
        command_line.push(' ');
        command_line.push_str(&quote_windows_arg(arg));
    }
    command_line
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect()
}

/// Builds a double-NUL-terminated UTF-16 `CREATE_UNICODE_ENVIRONMENT` block sorted case-insensitively.
pub(super) fn format_windows_environment_block(environment: &BTreeMap<String, String>) -> Vec<u16> {
    let mut entries: Vec<(&String, &String)> = environment.iter().collect();
    entries.sort_by(|(left, _), (right, _)| {
        left.to_ascii_uppercase()
            .cmp(&right.to_ascii_uppercase())
            .then_with(|| left.cmp(right))
    });
    let mut block = Vec::new();
    for (key, value) in entries {
        block.extend(key.encode_utf16());
        block.push(b'=' as u16);
        block.extend(value.encode_utf16());
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    block
}

#[cfg(windows)]
pub(super) fn to_wide_null(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub(super) struct OwnedHandle(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl OwnedHandle {
    pub(super) fn new(handle: windows_sys::Win32::Foundation::HANDLE) -> Self {
        Self(handle)
    }

    pub(super) fn as_raw(&self) -> windows_sys::Win32::Foundation::HANDLE {
        self.0
    }

    pub(super) fn into_raw(mut self) -> windows_sys::Win32::Foundation::HANDLE {
        let handle = self.0;
        self.0 = std::ptr::null_mut();
        handle
    }
}

#[cfg(windows)]
impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.0);
            }
            self.0 = std::ptr::null_mut();
        }
    }
}

#[cfg(windows)]
pub(super) struct WindowsProcessHandle(OwnedHandle);

#[cfg(windows)]
impl WindowsProcessHandle {
    pub(super) fn new(handle: windows_sys::Win32::Foundation::HANDLE) -> Self {
        Self(OwnedHandle::new(handle))
    }
}

#[cfg(windows)]
impl super::runner::SupervisedChild for WindowsProcessHandle {
    fn try_wait_exit(&mut self) -> std::io::Result<Option<super::runner::ObservedExit>> {
        use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
        use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};

        let wait = unsafe { WaitForSingleObject(self.0.as_raw(), 0) };
        if wait != WAIT_OBJECT_0 {
            return Ok(None);
        }
        let mut exit_code = 0u32;
        if unsafe { GetExitCodeProcess(self.0.as_raw(), &mut exit_code) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(Some(super::runner::ObservedExit::from_code(
            exit_code as i32,
        )))
    }

    fn terminate_with(
        &mut self,
        ownership: &super::ownership::ChildOwnership,
    ) -> std::io::Result<()> {
        ownership.terminate_windows()
    }

    fn force_terminate_with(
        &mut self,
        ownership: &super::ownership::ChildOwnership,
    ) -> std::io::Result<()> {
        ownership.terminate_windows()
    }

    fn has_live_members_with(
        &self,
        ownership: &super::ownership::ChildOwnership,
    ) -> std::io::Result<bool> {
        ownership.has_live_windows_members()
    }
}

#[cfg(test)]
mod tests {
    use super::{format_windows_command_line, format_windows_environment_block, quote_windows_arg};
    use std::collections::BTreeMap;

    #[test]
    fn quotes_windows_arguments_preserving_embedded_quotes_and_trailing_backslashes() {
        assert_eq!(quote_windows_arg("simple"), "simple");
        assert_eq!(quote_windows_arg(""), "\"\"");
        assert_eq!(quote_windows_arg("hello world"), "\"hello world\"");
        assert_eq!(quote_windows_arg("a\"b"), "\"a\\\"b\"");
        assert_eq!(quote_windows_arg("C:\\dir\\"), "C:\\dir\\");
        assert_eq!(quote_windows_arg("C:\\my dir\\"), "\"C:\\my dir\\\\\"");
        assert_eq!(quote_windows_arg("a\\\"b"), "\"a\\\\\\\"b\"");
    }

    #[test]
    fn formats_utf16_command_line_and_environment_block() {
        let cmd = format_windows_command_line(
            "C:\\Program Files\\nodejs\\node.exe",
            &["-e".to_string(), "console.log(\"ok\")".to_string()],
        );
        assert_eq!(cmd.last().copied(), Some(0));
        let decoded = String::from_utf16(&cmd[..cmd.len() - 1]).unwrap();
        assert_eq!(
            decoded,
            "\"C:\\Program Files\\nodejs\\node.exe\" -e \"console.log(\\\"ok\\\")\""
        );

        let mut env = BTreeMap::new();
        env.insert("z_var".to_string(), "2".to_string());
        env.insert("A_VAR".to_string(), "1".to_string());
        let block = format_windows_environment_block(&env);
        let text = String::from_utf16(&block).unwrap();
        assert_eq!(text, "A_VAR=1\0z_var=2\0\0");

        let empty = format_windows_environment_block(&BTreeMap::new());
        assert_eq!(empty, vec![0, 0]);
    }
}
