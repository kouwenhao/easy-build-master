use crate::model::AppResult;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortUsage {
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub process_started_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_title: Option<String>,
    pub can_stop: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<String>,
}

#[cfg(windows)]
mod windows {
    use super::*;
    use crate::AppState;
    use std::{
        collections::{HashMap, HashSet},
        mem::{offset_of, size_of},
        net::{Ipv4Addr, Ipv6Addr},
        sync::atomic::Ordering,
    };
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    use tauri::Manager;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, ERROR_INSUFFICIENT_BUFFER, FILETIME, HANDLE, WAIT_OBJECT_0},
        NetworkManagement::IpHelper::*,
        Networking::WinSock::{AF_INET, AF_INET6},
        System::Threading::*,
    };

    struct ProcessHandle(HANDLE);
    impl Drop for ProcessHandle {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
    impl ProcessHandle {
        fn open(pid: u32, terminate: bool) -> AppResult<Self> {
            let access = PROCESS_QUERY_LIMITED_INFORMATION
                | if terminate {
                    PROCESS_TERMINATE | PROCESS_SYNCHRONIZE
                } else {
                    0
                };
            let handle = unsafe { OpenProcess(access, 0, pid) };
            if handle.is_null() {
                return Err(format!(
                    "无法访问进程 {pid}: {}",
                    std::io::Error::last_os_error()
                ));
            }
            Ok(Self(handle))
        }
        fn identity(&self) -> AppResult<String> {
            let mut creation: FILETIME = unsafe { std::mem::zeroed() };
            let mut exit = creation;
            let mut kernel = creation;
            let mut user = creation;
            if unsafe { GetProcessTimes(self.0, &mut creation, &mut exit, &mut kernel, &mut user) }
                == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            Ok(
                (((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64)
                    .to_string(),
            )
        }
        fn critical(&self) -> bool {
            let mut critical = 0;
            unsafe { IsProcessCritical(self.0, &mut critical) == 0 || critical != 0 }
        }
    }

    #[derive(Clone)]
    struct Endpoint {
        protocol: &'static str,
        address: String,
        port: u16,
        pid: u32,
    }

    // Windows returns a variable-sized table. Retry when sockets are opened while
    // querying, and read rows with their documented table offset and bounds.
    fn table<T: Copy>(tcp: bool, family: u16, offset: usize) -> AppResult<Vec<T>> {
        let query = |ptr, size| unsafe {
            if tcp {
                GetExtendedTcpTable(ptr, size, 0, family as u32, TCP_TABLE_OWNER_PID_LISTENER, 0)
            } else {
                GetExtendedUdpTable(ptr, size, 0, family as u32, UDP_TABLE_OWNER_PID, 0)
            }
        };
        let mut size = 0;
        let result = query(std::ptr::null_mut(), &mut size);
        if result != 0 && result != ERROR_INSUFFICIENT_BUFFER {
            return Err(format!("扫描端口失败（Windows 错误 {result}）"));
        }
        for _ in 0..5 {
            // u64 backing storage provides enough alignment for every table.
            let mut data = vec![0_u64; (size as usize).max(4).div_ceil(8)];
            let result = query(data.as_mut_ptr().cast(), &mut size);
            if result == ERROR_INSUFFICIENT_BUFFER {
                continue;
            }
            if result != 0 {
                return Err(format!("扫描端口失败（Windows 错误 {result}）"));
            }
            let count = unsafe { std::ptr::read_unaligned(data.as_ptr().cast::<u32>()) } as usize;
            if offset + count.saturating_mul(size_of::<T>()) > size as usize
                || size as usize > data.len() * 8
            {
                return Err("端口表长度无效".into());
            }
            let rows = (0..count)
                .map(|index| unsafe {
                    std::ptr::read_unaligned(
                        data.as_ptr()
                            .cast::<u8>()
                            .add(offset + index * size_of::<T>())
                            .cast::<T>(),
                    )
                })
                .collect();
            return Ok(rows);
        }
        Err("端口占用变化较快，请重新扫描".into())
    }

    fn endpoints() -> AppResult<Vec<Endpoint>> {
        let mut rows = Vec::new();
        for row in
            table::<MIB_TCPROW_OWNER_PID>(true, AF_INET, offset_of!(MIB_TCPTABLE_OWNER_PID, table))?
        {
            rows.push(Endpoint {
                protocol: "TCP",
                address: Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()).to_string(),
                port: u16::from_be(row.dwLocalPort as u16),
                pid: row.dwOwningPid,
            });
        }
        for row in table::<MIB_TCP6ROW_OWNER_PID>(
            true,
            AF_INET6,
            offset_of!(MIB_TCP6TABLE_OWNER_PID, table),
        )? {
            let address = Ipv6Addr::from(row.ucLocalAddr).to_string();
            rows.push(Endpoint {
                protocol: "TCP",
                address: if row.dwLocalScopeId == 0 {
                    address
                } else {
                    format!("{address}%{}", row.dwLocalScopeId)
                },
                port: u16::from_be(row.dwLocalPort as u16),
                pid: row.dwOwningPid,
            });
        }
        for row in table::<MIB_UDPROW_OWNER_PID>(
            false,
            AF_INET,
            offset_of!(MIB_UDPTABLE_OWNER_PID, table),
        )? {
            rows.push(Endpoint {
                protocol: "UDP",
                address: Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()).to_string(),
                port: u16::from_be(row.dwLocalPort as u16),
                pid: row.dwOwningPid,
            });
        }
        for row in table::<MIB_UDP6ROW_OWNER_PID>(
            false,
            AF_INET6,
            offset_of!(MIB_UDP6TABLE_OWNER_PID, table),
        )? {
            let address = Ipv6Addr::from(row.ucLocalAddr).to_string();
            rows.push(Endpoint {
                protocol: "UDP",
                address: if row.dwLocalScopeId == 0 {
                    address
                } else {
                    format!("{address}%{}", row.dwLocalScopeId)
                },
                port: u16::from_be(row.dwLocalPort as u16),
                pid: row.dwOwningPid,
            });
        }
        rows.retain(|row| row.port != 0);
        Ok(rows)
    }

    fn ancestor(pid: u32, target: u32, system: &System) -> bool {
        let mut current = Pid::from_u32(pid);
        let mut seen = HashSet::new();
        while seen.insert(current) {
            if current.as_u32() == target {
                return true;
            }
            let Some(parent) = system.process(current).and_then(|process| process.parent()) else {
                break;
            };
            current = parent;
        }
        false
    }

    pub fn scan(app: &AppHandle) -> AppResult<Vec<PortUsage>> {
        let endpoints = endpoints()?;
        let mut system = System::new();
        system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );
        let roots: HashMap<u32, (String, String)> = app
            .state::<AppState>()
            .tasks
            .active
            .lock()
            .map_err(|e| e.to_string())?
            .iter()
            .filter_map(|(id, runtime)| {
                let pid = runtime.process_id.load(Ordering::SeqCst);
                (pid != 0).then(|| {
                    (
                        pid,
                        (
                            id.clone(),
                            runtime.port_info["title"].as_str().unwrap_or("").to_owned(),
                        ),
                    )
                })
            })
            .collect();
        let mut metadata = HashMap::new();
        let mut rows = Vec::new();
        for endpoint in endpoints {
            let (name, identity, task, blocked) =
                metadata.entry(endpoint.pid).or_insert_with(|| {
                    let name = system
                        .process(Pid::from_u32(endpoint.pid))
                        .map(|p| p.name().to_string_lossy().into_owned())
                        .unwrap_or_else(|| "未知进程".into());
                    let task = roots
                        .iter()
                        .find(|(root, _)| ancestor(endpoint.pid, **root, &system))
                        .map(|(_, task)| task.clone());
                    let handle = ProcessHandle::open(endpoint.pid, false).ok();
                    let identity = handle
                        .as_ref()
                        .and_then(|handle| handle.identity().ok())
                        .unwrap_or_default();
                    let system_process = [
                        "system",
                        "registry",
                        "smss.exe",
                        "csrss.exe",
                        "wininit.exe",
                        "services.exe",
                        "lsass.exe",
                        "winlogon.exe",
                        "svchost.exe",
                    ]
                    .contains(&name.to_ascii_lowercase().as_str());
                    let blocked = if endpoint.pid <= 4
                        || system_process
                        || handle.as_ref().is_some_and(ProcessHandle::critical)
                    {
                        Some("系统或受保护进程".into())
                    } else if (ancestor(endpoint.pid, std::process::id(), &system)
                        && task.is_none())
                        || ancestor(std::process::id(), endpoint.pid, &system)
                    {
                        Some("当前应用及其运行环境".into())
                    } else if identity.is_empty()
                        || (task.is_none() && ProcessHandle::open(endpoint.pid, true).is_err())
                    {
                        Some("当前权限无法结束此进程".into())
                    } else {
                        None
                    };
                    (name, identity, task, blocked)
                });
            rows.push(PortUsage {
                protocol: endpoint.protocol.into(),
                address: endpoint.address,
                port: endpoint.port,
                pid: endpoint.pid,
                process_name: name.clone(),
                process_started_at: identity.clone(),
                task_id: task.as_ref().map(|t| t.0.clone()),
                task_title: task.as_ref().map(|t| t.1.clone()),
                can_stop: blocked.is_none(),
                blocked_reason: blocked.clone(),
            });
        }
        rows.sort_by(|a, b| {
            (a.port, &a.protocol, a.pid, &a.address).cmp(&(b.port, &b.protocol, b.pid, &b.address))
        });
        rows.dedup_by(|a, b| {
            a.port == b.port && a.protocol == b.protocol && a.pid == b.pid && a.address == b.address
        });
        Ok(rows)
    }

    // Return a managed task ID to stop asynchronously; otherwise terminate the
    // exact process handle after checking both socket ownership and creation time.
    pub fn stop(app: &AppHandle, requested: &PortUsage) -> AppResult<Option<String>> {
        let current = scan(app)?
            .into_iter()
            .find(|row| {
                row.protocol == requested.protocol
                    && row.address == requested.address
                    && row.port == requested.port
                    && row.pid == requested.pid
                    && row.process_started_at == requested.process_started_at
            })
            .ok_or("端口占用已变化，请重新扫描后操作")?;
        if !current.can_stop {
            return Err(current
                .blocked_reason
                .unwrap_or_else(|| "此进程不允许结束".into()));
        }
        let handle = ProcessHandle::open(current.pid, current.task_id.is_none())?;
        if handle.identity()? != requested.process_started_at {
            return Err("进程已发生变化，请重新扫描".into());
        }
        if handle.critical() {
            return Err("不允许结束系统关键进程".into());
        }
        if current.task_id.is_some() {
            return Ok(current.task_id);
        }
        if unsafe { TerminateProcess(handle.0, 1) } == 0 {
            return Err(format!("结束进程失败: {}", std::io::Error::last_os_error()));
        }
        if unsafe { WaitForSingleObject(handle.0, 5000) } != WAIT_OBJECT_0 {
            return Err("已发送结束指令，进程尚未退出，请刷新查看".into());
        }
        Ok(None)
    }
}

#[cfg(windows)]
pub use windows::{scan, stop};

#[cfg(not(windows))]
pub fn scan(_app: &AppHandle) -> AppResult<Vec<PortUsage>> {
    Err("端口管理目前支持 Windows".into())
}
#[cfg(not(windows))]
pub fn stop(_app: &AppHandle, _requested: &PortUsage) -> AppResult<Option<String>> {
    Err("端口管理目前支持 Windows".into())
}
