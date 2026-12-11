use crate::AppState;

fn navigation_html() -> String {
    // UDP connect only asks the OS to select an outgoing interface; no datagram
    // is sent. Fall back to localhost when the machine has no default route.
    let ip = std::net::UdpSocket::bind("0.0.0.0:0")
        .ok()
        .and_then(|socket| {
            socket.connect("192.0.2.1:80").ok()?;
            socket
                .local_addr()
                .ok()
                .map(|address| address.ip().to_string())
        })
        .unwrap_or_else(|| "localhost".into());
    include_str!("../assets/navigation.html")
        .replace("__LAN_IP_JSON__", &serde_json::to_string(&ip).unwrap())
}
use std::{sync::atomic::Ordering, time::Duration};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::{sleep, timeout},
};

pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let port = 8000_u16;
        #[cfg(debug_assertions)]
        let port = std::env::var("EASY_BUILD_NAV_PORT")
            .ok()
            .and_then(|value| value.parse::<u16>().ok())
            .unwrap_or(port);
        let listener = match TcpListener::bind(("0.0.0.0", port)).await {
            Ok(listener) => listener,
            Err(error) => {
                eprintln!("导航页未启动 ({port}): {error}");
                return;
            }
        };
        while !app.state::<AppState>().exit_ready.load(Ordering::SeqCst) {
            tokio::select! {
                result = listener.accept() => {
                    let Ok((mut stream, _)) = result else { continue; };
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let mut request = vec![0_u8; 8192];
                        let mut used = 0;
                        loop {
                            let Ok(Ok(count)) = timeout(Duration::from_secs(5), stream.read(&mut request[used..])).await else { return; };
                            if count == 0 { return; }
                            used += count;
                            if request[..used].windows(4).any(|s| s == b"\r\n\r\n") { break; }
                            if used == request.len() { return; }
                        }
                        let line = String::from_utf8_lossy(&request[..used]);
                        let (status, content_type, body) = match line.lines().next().unwrap_or("") {
                            "GET /api/ports HTTP/1.1" | "GET /api/ports HTTP/1.0" => {
                                let ports: Vec<_> = app.state::<AppState>().tasks.ports.lock().unwrap().values().cloned().collect();
                                ("200 OK", "application/json; charset=utf-8", serde_json::to_string(&ports).unwrap())
                            }
                            "GET / HTTP/1.1" | "GET /index.html HTTP/1.1" | "GET / HTTP/1.0" =>
                                ("200 OK", "text/html; charset=utf-8", navigation_html()),
                            _ => ("404 Not Found", "text/plain; charset=utf-8", "Not Found".into()),
                        };
                        let response = format!("HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}", body.len());
                        let _ = timeout(Duration::from_secs(5), stream.write_all(response.as_bytes())).await;
                    });
                }
                _ = sleep(Duration::from_millis(250)) => {}
            }
        }
    });
}
