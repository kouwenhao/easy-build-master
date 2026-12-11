use crate::model::AppResult;
use std::process::Stdio;
use tokio::process::Command;

pub fn shell_command(command: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new(std::env::var_os("COMSPEC").unwrap_or_else(|| "cmd.exe".into()));
        // raw_arg preserves cmd.exe's quoting and supports npm.cmd, pipes and &&.
        cmd.arg("/D").arg("/S").arg("/C");
        cmd.raw_arg(format!("\"chcp 65001>nul && {command}\""));
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(command);
        cmd
    }
}

pub async fn open_editor(root: &str, command: &str) -> AppResult<()> {
    if command.trim().is_empty() {
        return Err("未配置编辑器命令".into());
    }
    if root.contains(['"', '\r', '\n']) {
        return Err("项目路径包含无效字符".into());
    }
    let path = format!("\"{root}\"");
    let text = if command.contains("{projectPath}") {
        command.replace("{projectPath}", &path)
    } else {
        format!("{command} {path}")
    };
    let mut child = shell_command(&text)
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("编辑器打开失败: {e}"))?;
    // Reap the launcher without waiting for the editor itself to close.
    tauri::async_runtime::spawn(async move {
        let _ = child.wait().await;
    });
    Ok(())
}

// Every task gets its own Windows job. Closing the handle also kills descendants
// after the command shell has exited, without relying on a possibly recycled PID.
#[cfg(windows)]
pub struct ProcessTree(windows_sys::Win32::Foundation::HANDLE);
#[cfg(windows)]
unsafe impl Send for ProcessTree {}
#[cfg(windows)]
unsafe impl Sync for ProcessTree {}

#[cfg(windows)]
impl ProcessTree {
    pub fn attach(pid: u32) -> AppResult<Self> {
        use windows_sys::Win32::{
            Foundation::CloseHandle,
            System::{JobObjects::*, Threading::*},
        };
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let tree = Self(job);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of_val(&info) as u32,
            ) == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if process.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let assigned = AssignProcessToJobObject(job, process);
            CloseHandle(process);
            if assigned == 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            Ok(tree)
        }
    }

    pub fn terminate(&self) -> AppResult<()> {
        use windows_sys::Win32::System::JobObjects::TerminateJobObject;
        if unsafe { TerminateJobObject(self.0, 1) } == 0 {
            Err(std::io::Error::last_os_error().to_string())
        } else {
            Ok(())
        }
    }
}

#[cfg(windows)]
impl Drop for ProcessTree {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

#[cfg(not(windows))]
pub struct ProcessTree;
#[cfg(not(windows))]
impl ProcessTree {
    pub fn attach(_pid: u32) -> AppResult<Self> {
        Ok(Self)
    }
    pub fn terminate(&self) -> AppResult<()> {
        Ok(())
    }
}
