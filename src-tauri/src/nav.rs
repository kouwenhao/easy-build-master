use crate::AppState;
use serde::Serialize;
use std::{
    io::ErrorKind,
    sync::{atomic::Ordering, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::watch,
    time::{sleep, timeout},
};

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavServerStatus {
    pub configured_port: u16,
    pub active_port: Option<u16>,
    pub lan_share: bool,
    pub lan_ip: String,
    pub fallback_used: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub struct NavController {
    tx: watch::Sender<(u16, bool)>,
    status: Mutex<NavServerStatus>,
}

impl NavController {
    pub fn new(initial_port: u16, initial_lan_share: bool) -> (Self, watch::Receiver<(u16, bool)>) {
        let (tx, rx) = watch::channel((initial_port, initial_lan_share));
        let status = NavServerStatus {
            configured_port: initial_port,
            active_port: None,
            lan_share: initial_lan_share,
            lan_ip: detect_lan_ip(),
            fallback_used: false,
            error: None,
        };
        (
            Self {
                tx,
                status: Mutex::new(status),
            },
            rx,
        )
    }

    pub fn reconfigure(&self, port: u16, lan_share: bool) {
        let _ = self.tx.send((port, lan_share));
    }

    pub fn status(&self) -> NavServerStatus {
        self.status
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    fn set_status(&self, next: NavServerStatus) {
        if let Ok(mut guard) = self.status.lock() {
            *guard = next;
        }
    }
}

fn detect_lan_ip() -> String {
    // UDP connect only asks the OS to select an outgoing interface; no datagram
    // is sent. Fall back to localhost when the machine has no default route.
    std::net::UdpSocket::bind("0.0.0.0:0")
        .ok()
        .and_then(|socket| {
            socket.connect("192.0.2.1:80").ok()?;
            socket
                .local_addr()
                .ok()
                .map(|address| address.ip().to_string())
        })
        .unwrap_or_else(|| "localhost".into())
}

fn navigation_html(lan_share: bool) -> String {
    let ip = if lan_share {
        detect_lan_ip()
    } else {
        "localhost".into()
    };
    include_str!("../assets/navigation.html")
        .replace("__LAN_IP_JSON__", &serde_json::to_string(&ip).unwrap())
        .replace("__LAN_SHARE_JSON__", if lan_share { "true" } else { "false" })
}

async fn bind_with_fallback(
    host: &str,
    configured_port: u16,
    allow_fallback: bool,
) -> Result<(TcpListener, u16, bool), String> {
    match TcpListener::bind((host, configured_port)).await {
        Ok(listener) => {
            let actual = listener
                .local_addr()
                .map(|addr| addr.port())
                .unwrap_or(configured_port);
            return Ok((listener, actual, false));
        }
        Err(err) if !allow_fallback || err.kind() != ErrorKind::AddrInUse => {
            return Err(err.to_string());
        }
        Err(_) => {}
    }

    for offset in 1..=20_u16 {
        if let Some(candidate) = configured_port.checked_add(offset) {
            if let Ok(listener) = TcpListener::bind((host, candidate)).await {
                let actual = listener
                    .local_addr()
                    .map(|addr| addr.port())
                    .unwrap_or(candidate);
                return Ok((listener, actual, true));
            }
        }
    }

    let listener = TcpListener::bind((host, 0))
        .await
        .map_err(|e| e.to_string())?;
    let actual = listener.local_addr().map_err(|e| e.to_string())?.port();
    Ok((listener, actual, true))
}

async fn handle_connection(app: AppHandle, mut stream: tokio::net::TcpStream, lan_share: bool) {
    let mut request = vec![0_u8; 8192];
    let mut used = 0;
    loop {
        let Ok(Ok(count)) =
            timeout(Duration::from_secs(5), stream.read(&mut request[used..])).await
        else {
            return;
        };
        if count == 0 {
            return;
        }
        used += count;
        if request[..used].windows(4).any(|s| s == b"\r\n\r\n") {
            break;
        }
        if used == request.len() {
            return;
        }
    }
    let line = String::from_utf8_lossy(&request[..used]);
    let (status, content_type, body) = match line.lines().next().unwrap_or("") {
        "GET /api/ports HTTP/1.1" | "GET /api/ports HTTP/1.0" => {
            let ports: Vec<_> = app
                .state::<AppState>()
                .tasks
                .ports
                .lock()
                .unwrap()
                .values()
                .cloned()
                .collect();
            (
                "200 OK",
                "application/json; charset=utf-8",
                serde_json::to_string(&ports).unwrap(),
            )
        }
        "GET / HTTP/1.1" | "GET /index.html HTTP/1.1" | "GET / HTTP/1.0" => {
            ("200 OK", "text/html; charset=utf-8", navigation_html(lan_share))
        }
        _ => ("404 Not Found", "text/plain; charset=utf-8", "Not Found".into()),
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    let _ = timeout(Duration::from_secs(5), stream.write_all(response.as_bytes())).await;
}

pub fn start(app: AppHandle, mut rx: watch::Receiver<(u16, bool)>) {
    tauri::async_runtime::spawn(async move {
        #[cfg(debug_assertions)]
        let forced_debug_port = std::env::var("EASY_BUILD_NAV_PORT")
            .ok()
            .and_then(|value| value.parse::<u16>().ok());
        #[cfg(not(debug_assertions))]
        let forced_debug_port: Option<u16> = None;

        while !app.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
            let (setting_port, lan_share) = *rx.borrow_and_update();
            let configured_port = forced_debug_port.unwrap_or(setting_port);
            let host = if lan_share { "0.0.0.0" } else { "127.0.0.1" };
            let allow_fallback = forced_debug_port.is_none();
            let lan_ip = detect_lan_ip();

            match bind_with_fallback(host, configured_port, allow_fallback).await {
                Ok((listener, active_port, fallback_used)) => {
                    app.state::<AppState>().nav.set_status(NavServerStatus {
                        configured_port,
                        active_port: Some(active_port),
                        lan_share,
                        lan_ip,
                        fallback_used,
                        error: None,
                    });

                    while !app.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
                        tokio::select! {
                            changed = rx.changed() => {
                                if changed.is_err() {
                                    return;
                                }
                                break;
                            }
                            result = listener.accept() => {
                                let Ok((stream, _)) = result else { continue; };
                                let conn_app = app.clone();
                                tauri::async_runtime::spawn(handle_connection(conn_app, stream, lan_share));
                            }
                            _ = sleep(Duration::from_millis(250)) => {}
                        }
                    }
                }
                Err(error) => {
                    eprintln!("导航页未启动 ({configured_port}): {error}");
                    app.state::<AppState>().nav.set_status(NavServerStatus {
                        configured_port,
                        active_port: None,
                        lan_share,
                        lan_ip,
                        fallback_used: false,
                        error: Some(error),
                    });
                    tokio::select! {
                        changed = rx.changed() => {
                            if changed.is_err() {
                                return;
                            }
                        }
                        _ = sleep(Duration::from_secs(2)) => {
                            if app.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
                                return;
                            }
                        }
                    }
                }
            }
        }
    });
}
