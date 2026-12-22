//! axum server: `GET /health`, `POST /pair`, `GET /ws`.
//!
//! Security properties (see docs in `mod.rs`): plain `ws://` + per-device bearer token,
//! constant-time token check, Origin allow-list, 4 KiB message cap, idle drop,
//! bounded concurrent connections, pairing rate limiting. Request URIs are never logged
//! (the WebSocket token may travel in the query string). Only peers on loopback, private,
//! link-local or CGNAT/VPN addresses are served, and slow requests time out.

use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, DefaultBodyLimit, Query, State};
use axum::Extension;
use axum::http::{header, HeaderMap, HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use serde::{Deserialize, Serialize};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{broadcast, watch, OwnedSemaphorePermit, Semaphore};
use tokio::task::{JoinHandle, JoinSet};

use crate::audio::PlaybackController;
use crate::core::RemoteDevice;

use super::art::{self, ArtCache, ArtError, ArtKind};
use super::auth::{AuthService, PairError, TokenError};
use super::dispatcher::dispatch;
use super::protocol::{
    error_code, ClientMessage, ServerMessage, StatePayload, FEATURES, PROTOCOL_VERSION,
};
use super::{EventSink, RemoteEvent};

pub const MAX_MESSAGE_BYTES: usize = 4 * 1024;
pub const MAX_PAIR_BODY_BYTES: usize = 2 * 1024;
pub const PING_INTERVAL: Duration = Duration::from_secs(15);
/// A socket that sends nothing (not even a pong) for this long is dropped.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(45);
pub const MAX_CONNECTIONS: usize = 8;
/// Open HTTP connections (upgraded WebSockets are counted by [`MAX_CONNECTIONS`] instead).
pub const MAX_TCP_CONNECTIONS: usize = 64;
pub const MAX_TCP_CONNECTIONS_PER_PEER: usize = 16;
/// Time allowed to send request headers; also closes idle keep-alive connections.
pub const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Time allowed for a whole request, including its body.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
/// Upper bound on one HTTP connection, so a peer that never reads cannot hold it forever.
const MAX_HTTP_CONNECTION_AGE: Duration = Duration::from_secs(300);
/// Concurrent upstream artwork downloads across all phones.
const MAX_ART_FETCHES: usize = 4;

/// Origins allowed to call the server from a webview (the Tauri phone app). Native clients
/// send no `Origin` header. Any other origin (i.e. a random website) is refused.
const ALLOWED_ORIGINS: &[&str] = &[
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
];

pub struct ServerCtx {
    pub controller: Arc<PlaybackController>,
    pub auth: Arc<AuthService>,
    pub server_name: String,
    pub revoked_tx: broadcast::Sender<String>,
    pub events: Option<EventSink>,
    conn_limit: Arc<Semaphore>,
    shutdown: watch::Receiver<bool>,
    art_cache: ArtCache,
    art_limit: Semaphore,
    options: ServerOptions,
    /// Fired after any phone command succeeds so every connected phone refreshes at once.
    notify_tx: broadcast::Sender<()>,
}

/// Tunables that tests override.
#[derive(Debug, Clone, Copy, Default)]
pub struct ServerOptions {
    /// Allow fetching artwork from loopback/private hosts (tests only; never set in the app).
    pub allow_private_art_hosts: bool,
}

pub struct RunningServer {
    pub addr: SocketAddr,
    shutdown_tx: watch::Sender<bool>,
    task: JoinHandle<()>,
}

impl RunningServer {
    /// Signals shutdown (closing all sockets) and waits briefly for the server task.
    pub async fn stop(self) {
        let _ = self.shutdown_tx.send(true);
        let mut task = self.task;
        if tokio::time::timeout(Duration::from_secs(2), &mut task).await.is_err() {
            task.abort();
        }
    }
}

/// Binds `preferred`, then the next 9 ports, then an OS-assigned port.
pub async fn bind_with_fallback(host: IpAddr, preferred: u16) -> std::io::Result<TcpListener> {
    for offset in 0..10u16 {
        let Some(port) = preferred.checked_add(offset) else { break };
        if port == 0 {
            continue;
        }
        if let Ok(l) = TcpListener::bind(SocketAddr::new(host, port)).await {
            return Ok(l);
        }
    }
    TcpListener::bind(SocketAddr::new(host, 0)).await
}

pub fn start_server(
    controller: Arc<PlaybackController>,
    auth: Arc<AuthService>,
    server_name: String,
    revoked_tx: broadcast::Sender<String>,
    events: Option<EventSink>,
    listener: TcpListener,
) -> std::io::Result<RunningServer> {
    start_server_with(controller, auth, server_name, revoked_tx, events, listener, ServerOptions::default())
}

pub fn start_server_with(
    controller: Arc<PlaybackController>,
    auth: Arc<AuthService>,
    server_name: String,
    revoked_tx: broadcast::Sender<String>,
    events: Option<EventSink>,
    listener: TcpListener,
    options: ServerOptions,
) -> std::io::Result<RunningServer> {
    let addr = listener.local_addr()?;
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let ctx = Arc::new(ServerCtx {
        controller,
        auth,
        server_name,
        revoked_tx,
        events,
        conn_limit: Arc::new(Semaphore::new(MAX_CONNECTIONS)),
        shutdown: shutdown_rx.clone(),
        art_cache: ArtCache::default(),
        art_limit: Semaphore::new(MAX_ART_FETCHES),
        notify_tx: broadcast::channel(16).0,
        options,
    });
    let app = router(ctx);
    let task = tokio::spawn(serve(listener, app, shutdown_rx));
    Ok(RunningServer {
        addr,
        shutdown_tx,
        task,
    })
}

/// Peers allowed to connect: this machine, the home LAN and VPNs (Tailscale uses 100.64/10).
pub fn is_allowed_peer(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || (o[0] == 100 && (o[1] & 0xc0) == 64)
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_allowed_peer(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    }
}

/// Accept loop. `axum::serve` cannot set a header read timeout or filter peers, so
/// connections are handed to hyper here.
async fn serve(listener: TcpListener, app: Router, mut shutdown: watch::Receiver<bool>) {
    let mut conns: JoinSet<()> = JoinSet::new();
    // One entry per connection; it dies with the connection task, even if that task panics.
    let mut open: Vec<(IpAddr, Weak<()>)> = Vec::new();
    loop {
        tokio::select! {
            _ = async { let _ = shutdown.wait_for(|v| *v).await; } => break,
            Some(_) = conns.join_next() => {}
            accepted = listener.accept() => {
                let (stream, peer) = match accepted {
                    Ok(c) => c,
                    Err(err) => {
                        tracing::debug!(error = %err, "remote control accept failed");
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        continue;
                    }
                };
                let ip = peer.ip();
                open.retain(|(_, alive)| alive.strong_count() > 0);
                if !is_allowed_peer(ip)
                    || open.len() >= MAX_TCP_CONNECTIONS
                    || open.iter().filter(|(other, _)| *other == ip).count()
                        >= MAX_TCP_CONNECTIONS_PER_PEER
                {
                    continue; // drops the socket
                }
                let alive = Arc::new(());
                open.push((ip, Arc::downgrade(&alive)));
                let app = app.clone();
                let shutdown = shutdown.clone();
                conns.spawn(async move {
                    let _alive = alive;
                    serve_connection(stream, peer, app, shutdown).await;
                });
            }
        }
    }
    drop(listener);
    while conns.join_next().await.is_some() {}
}

async fn serve_connection(
    stream: TcpStream,
    peer: SocketAddr,
    app: Router,
    mut shutdown: watch::Receiver<bool>,
) {
    let service = TowerToHyperService::new(app.layer(Extension(ConnectInfo(peer))));
    let conn = http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(HEADER_READ_TIMEOUT)
        .serve_connection(TokioIo::new(stream), service)
        .with_upgrades();
    tokio::pin!(conn);
    // The watch guard is not `Send`, so it is dropped inside this future.
    let stopping = async move {
        let _ = shutdown.wait_for(|v| *v).await;
    };
    let served = async {
        tokio::select! {
            result = conn.as_mut() => result,
            _ = stopping => {
                conn.as_mut().graceful_shutdown();
                conn.as_mut().await
            }
        }
    };
    let _ = tokio::time::timeout(MAX_HTTP_CONNECTION_AGE, served).await;
}

/// Fails a request that takes too long, e.g. a body trickled in byte by byte.
async fn request_timeout(req: Request<axum::body::Body>, next: Next) -> Response {
    tokio::time::timeout(REQUEST_TIMEOUT, next.run(req))
        .await
        .unwrap_or_else(|_| StatusCode::REQUEST_TIMEOUT.into_response())
}

pub fn router(ctx: Arc<ServerCtx>) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/pair", post(pair))
        .route("/ws", get(ws_handler))
        .route("/art", get(art_handler))
        .layer(DefaultBodyLimit::max(MAX_PAIR_BODY_BYTES))
        .layer(middleware::from_fn(origin_guard))
        .layer(middleware::from_fn(request_timeout))
        .with_state(ctx)
}

fn is_allowed_origin(origin: &str) -> bool {
    ALLOWED_ORIGINS.contains(&origin)
}

/// Rejects browser requests from non-allow-listed origins and answers CORS preflights for
/// allow-listed ones.
async fn origin_guard(req: Request<axum::body::Body>, next: Next) -> Response {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let Some(origin) = origin else {
        return next.run(req).await;
    };
    if !is_allowed_origin(&origin) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut resp = if req.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(req).await
    };
    let h = resp.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&origin) {
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, v);
    }
    h.insert(header::VARY, HeaderValue::from_static("Origin"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("content-type, authorization"),
    );
    resp
}

#[derive(Serialize)]
struct HealthBody {
    ok: bool,
    name: String,
    protocol_version: u32,
}

async fn health(State(ctx): State<Arc<ServerCtx>>) -> Json<HealthBody> {
    Json(HealthBody {
        ok: true,
        name: ctx.server_name.clone(),
        protocol_version: PROTOCOL_VERSION,
    })
}

#[derive(Deserialize)]
struct PairRequest {
    code: String,
    #[serde(default)]
    device_name: String,
}

#[derive(Serialize)]
struct PairResponse {
    device_id: String,
    token: String,
    server_name: String,
    protocol_version: u32,
}

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after_secs: Option<u64>,
}

async fn pair(
    State(ctx): State<Arc<ServerCtx>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Json(req): Json<PairRequest>,
) -> Response {
    // Code/name are bounded by the body limit; never logged.
    match ctx.auth.redeem(&req.code, &req.device_name, peer.ip()) {
        Ok(paired) => {
            if let Some(sink) = &ctx.events {
                sink(RemoteEvent::DevicePaired {
                    id: paired.device.id.clone(),
                    name: paired.device.name.clone(),
                });
            }
            Json(PairResponse {
                device_id: paired.device.id,
                token: paired.token,
                server_name: ctx.server_name.clone(),
                protocol_version: PROTOCOL_VERSION,
            })
            .into_response()
        }
        Err(PairError::InvalidCode) => (
            StatusCode::UNAUTHORIZED,
            Json(ErrorBody {
                error: "invalid_or_expired_code",
                retry_after_secs: None,
            }),
        )
            .into_response(),
        Err(PairError::RateLimited { retry_after_secs }) => {
            let mut resp = (
                StatusCode::TOO_MANY_REQUESTS,
                Json(ErrorBody {
                    error: "rate_limited",
                    retry_after_secs: Some(retry_after_secs),
                }),
            )
                .into_response();
            if let Ok(v) = HeaderValue::from_str(&retry_after_secs.to_string()) {
                resp.headers_mut().insert(header::RETRY_AFTER, v);
            }
            resp
        }
        Err(PairError::Internal(_)) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
}

fn bearer_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(|t| t.trim().to_string())
}

async fn ws_handler(
    State(ctx): State<Arc<ServerCtx>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Query(q): Query<WsQuery>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let token = q.token.or_else(|| bearer_token(&headers)).unwrap_or_default();
    let device = match ctx.auth.authenticate_ws(&token, peer.ip()) {
        Ok(d) => d,
        // Browsers cannot see the HTTP status of a failed upgrade, so accept the upgrade
        // and close immediately with an application close code the client can act on.
        Err(TokenError::Invalid) => {
            return ws.on_upgrade(|socket| close_with(socket, CLOSE_UNAUTHORIZED, "unauthorized"));
        }
        Err(TokenError::Internal) => {
            return ws.on_upgrade(|socket| close_with(socket, CLOSE_SERVER_ERROR, "server error"));
        }
        Err(TokenError::RateLimited { retry_after_secs }) => {
            let mut resp = StatusCode::TOO_MANY_REQUESTS.into_response();
            if let Ok(v) = HeaderValue::from_str(&retry_after_secs.to_string()) {
                resp.headers_mut().insert(header::RETRY_AFTER, v);
            }
            return resp;
        }
    };
    let Ok(permit) = Arc::clone(&ctx.conn_limit).try_acquire_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    ws.max_message_size(MAX_MESSAGE_BYTES)
        .max_frame_size(MAX_MESSAGE_BYTES)
        .on_upgrade(move |socket| handle_socket(socket, ctx, device, permit))
}

#[derive(Deserialize)]
struct ArtParams {
    kind: Option<ArtKind>,
    plugin_id: Option<String>,
    id: Option<String>,
}

/// `GET /art?kind=current|track|album|artist|playlist[&plugin_id=..&id=..]` with a device token
/// (`Authorization: Bearer` only; tokens never go in URLs). Returns the cached or freshly fetched image.
async fn art_handler(
    State(ctx): State<Arc<ServerCtx>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Query(q): Query<ArtParams>,
    headers: HeaderMap,
) -> Response {
    let token = bearer_token(&headers).unwrap_or_default();
    match ctx.auth.authenticate_ws(&token, peer.ip()) {
        Ok(_) => {}
        Err(TokenError::RateLimited { retry_after_secs }) => {
            let mut resp = StatusCode::TOO_MANY_REQUESTS.into_response();
            if let Ok(v) = HeaderValue::from_str(&retry_after_secs.to_string()) {
                resp.headers_mut().insert(header::RETRY_AFTER, v);
            }
            return resp;
        }
        Err(TokenError::Invalid) => return StatusCode::UNAUTHORIZED.into_response(),
        Err(TokenError::Internal) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
    let kind = q.kind.unwrap_or(ArtKind::Current);
    let url = match art::resolve_url(&ctx.controller, kind, q.plugin_id.as_deref(), q.id.as_deref()) {
        Ok(u) => u,
        Err(ArtError::BadRequest) => return StatusCode::BAD_REQUEST.into_response(),
        Err(_) => return StatusCode::NOT_FOUND.into_response(),
    };
    let result = if let Some(hit) = ctx.art_cache.get(&url) {
        Ok(hit)
    } else {
        let Ok(_permit) = ctx.art_limit.try_acquire() else {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        };
        art::fetch(&ctx.art_cache, &url, ctx.options.allow_private_art_hosts).await
    };
    match result {
        Ok(a) => (
            [
                (header::CONTENT_TYPE, a.content_type),
                (header::CACHE_CONTROL, "private, max-age=3600"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            a.bytes.clone(),
        )
            .into_response(),
        Err(ArtError::NotFound) => StatusCode::NOT_FOUND.into_response(),
        Err(_) => StatusCode::BAD_GATEWAY.into_response(),
    }
}

/// WebSocket close code for an invalid/unknown/revoked token (client must re-pair).
pub const CLOSE_UNAUTHORIZED: u16 = 4401;

/// WebSocket close code sent when the desktop turns remote control off or quits. Clients should
/// show "desktop offline" and keep retrying.
pub const CLOSE_DESKTOP_SHUTDOWN: u16 = 4503;

/// WebSocket close code for a transient server-side failure (client should keep retrying).
pub const CLOSE_SERVER_ERROR: u16 = 1011;

async fn close_with(mut socket: WebSocket, code: u16, reason: &'static str) {
    let _ = socket
        .send(Message::Close(Some(CloseFrame { code, reason: reason.into() })))
        .await;
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

async fn snapshot(ctx: &ServerCtx) -> Option<StatePayload> {
    let state = ctx.controller.sync_state().await.ok()?;
    let rev = ctx.controller.queue_revision();
    let liked = state
        .current_track
        .as_ref()
        .and_then(|t| ctx.controller.db().is_track_liked(&t.plugin_id, &t.id).ok());
    let mut payload = StatePayload::from_state(state, rev, now_ms());
    payload.sleep_timer = Some(ctx.controller.get_sleep_timer());
    payload.liked = liked;
    Some(payload)
}

async fn send_msg(socket: &mut WebSocket, msg: &ServerMessage) -> bool {
    match serde_json::to_string(msg) {
        // A phone that stops reading must not hold its connection slot forever.
        Ok(text) => matches!(
            tokio::time::timeout(IDLE_TIMEOUT, socket.send(Message::Text(text))).await,
            Ok(Ok(()))
        ),
        Err(_) => false,
    }
}

/// Sends a fresh state if it differs from the last one sent (ignoring `ts`), or if `force`.
async fn push_state(
    socket: &mut WebSocket,
    ctx: &ServerCtx,
    last: &mut Option<StatePayload>,
    force: bool,
) -> bool {
    let Some(payload) = snapshot(ctx).await else {
        return true;
    };
    let unchanged = last.as_ref().is_some_and(|prev| {
        let mut a = prev.clone();
        a.ts = payload.ts;
        a == payload
    });
    if unchanged && !force {
        return true;
    }
    *last = Some(payload.clone());
    send_msg(socket, &ServerMessage::State(Box::new(payload))).await
}

async fn handle_socket(
    mut socket: WebSocket,
    ctx: Arc<ServerCtx>,
    device: RemoteDevice,
    _permit: OwnedSemaphorePermit,
) {
    if let Some(sink) = &ctx.events {
        sink(RemoteEvent::DeviceConnected {
            id: device.id.clone(),
            name: device.name.clone(),
        });
    }
    let mut state_rx = ctx.controller.subscribe();
    let mut revoked_rx = ctx.revoked_tx.subscribe();
    let mut notify_rx = ctx.notify_tx.subscribe();
    let mut shutdown = ctx.shutdown.clone();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(1));
    let mut ping_timer = tokio::time::interval(PING_INTERVAL);
    let mut last_rx = Instant::now();
    let mut last_sent: Option<StatePayload> = None;
    let mut was_revoked = false;
    let mut was_shutdown = false;

    let hello = ServerMessage::Hello {
        server_name: ctx.server_name.clone(),
        protocol_version: PROTOCOL_VERSION,
        features: FEATURES.iter().map(|s| (*s).to_string()).collect(),
    };
    if !send_msg(&mut socket, &hello).await
        || !push_state(&mut socket, &ctx, &mut last_sent, true).await
    {
        return;
    }

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                let Some(Ok(msg)) = incoming else { break };
                last_rx = Instant::now();
                match msg {
                    Message::Text(text) => {
                        if !handle_text(&mut socket, &ctx, &mut last_sent, &text).await {
                            break;
                        }
                    }
                    Message::Binary(_) => {
                        let err = ServerMessage::Error {
                            id: None,
                            code: error_code::BAD_REQUEST.into(),
                            message: "binary frames are not supported".into(),
                        };
                        if !send_msg(&mut socket, &err).await { break; }
                    }
                    Message::Close(_) => break,
                    Message::Ping(_) | Message::Pong(_) => {}
                }
            }
            changed = state_rx.recv() => {
                match changed {
                    Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {
                        // Coalesce bursts: drop anything already queued.
                        while state_rx.try_recv().is_ok() {}
                        if !push_state(&mut socket, &ctx, &mut last_sent, false).await { break; }
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            _ = heartbeat.tick() => {
                // Position heartbeat while playing; when paused this only sends on change
                // (also catches desktop-side changes that did not notify).
                if !push_state(&mut socket, &ctx, &mut last_sent, false).await { break; }
            }
            _ = ping_timer.tick() => {
                if last_rx.elapsed() > IDLE_TIMEOUT { break; }
                if socket.send(Message::Ping(Vec::new())).await.is_err() { break; }
            }
            revoked = revoked_rx.recv() => {
                if let Ok(id) = revoked {
                    if id == device.id { was_revoked = true; break; }
                }
            }
            notified = notify_rx.recv() => {
                if !matches!(notified, Err(broadcast::error::RecvError::Closed)) {
                    while notify_rx.try_recv().is_ok() {}
                    if !push_state(&mut socket, &ctx, &mut last_sent, false).await { break; }
                }
            }
            _ = shutdown.changed() => {
                was_shutdown = true;
                break;
            }
        }
    }
    let frame = if was_revoked {
        Some(CloseFrame { code: CLOSE_UNAUTHORIZED, reason: "revoked".into() })
    } else if was_shutdown {
        Some(CloseFrame { code: CLOSE_DESKTOP_SHUTDOWN, reason: "desktop_shutdown".into() })
    } else {
        None
    };
    let _ = socket.send(Message::Close(frame)).await;
}

/// Returns false if the connection should be closed.
async fn handle_text(
    socket: &mut WebSocket,
    ctx: &ServerCtx,
    last_sent: &mut Option<StatePayload>,
    text: &str,
) -> bool {
    let msg: ClientMessage = match serde_json::from_str(text) {
        Ok(m) => m,
        Err(_) => {
            let err = ServerMessage::Error {
                id: serde_json::from_str::<serde_json::Value>(text)
                    .ok()
                    .and_then(|v| v.get("id").and_then(|i| i.as_u64())),
                code: error_code::BAD_REQUEST.into(),
                message: "malformed or unknown message".into(),
            };
            return send_msg(socket, &err).await;
        }
    };
    if matches!(msg.command, super::protocol::ClientCommand::Ping) {
        return send_msg(socket, &ServerMessage::Pong).await;
    }
    let read_only = msg.command.is_read_only();
    match dispatch(&ctx.controller, msg.command).await {
        Ok(reply) => {
            if !read_only {
                let _ = ctx.notify_tx.send(());
            }
            let reply_msg = match reply {
                Some(data) => ServerMessage::Data { id: msg.id, data },
                None => ServerMessage::Ack { id: msg.id },
            };
            send_msg(socket, &reply_msg).await && push_state(socket, ctx, last_sent, false).await
        }
        Err(e) => {
            let stale = e.code == error_code::STALE_QUEUE;
            let ok = send_msg(
                socket,
                &ServerMessage::Error {
                    id: Some(msg.id),
                    code: e.code.to_string(),
                    message: e.message,
                },
            )
            .await;
            if stale {
                ok && push_state(socket, ctx, last_sent, true).await
            } else {
                ok
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peer_filter_accepts_lan_and_vpn_only() {
        for ok in [
            "127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.5", "169.254.3.4",
            "100.64.0.1", "100.127.255.254", "::1", "fd7a:115c:a1e0::1", "fe80::1",
            "::ffff:192.168.0.2",
        ] {
            assert!(is_allowed_peer(ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "8.8.8.8", "100.63.255.255", "100.128.0.1", "172.32.0.1", "192.169.0.1",
            "2001:4860:4860::8888", "::ffff:8.8.8.8",
        ] {
            assert!(!is_allowed_peer(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn origin_allow_list() {
        assert!(is_allowed_origin("http://tauri.localhost"));
        assert!(is_allowed_origin("tauri://localhost"));
        assert!(!is_allowed_origin("https://evil.example"));
        assert!(!is_allowed_origin("http://localhost:8080"));
        assert!(!is_allowed_origin("null"));
    }

    #[test]
    fn bearer_header_parsing() {
        let mut h = HeaderMap::new();
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Bearer abc123"));
        assert_eq!(bearer_token(&h).as_deref(), Some("abc123"));
        h.insert(header::AUTHORIZATION, HeaderValue::from_static("Basic abc"));
        assert_eq!(bearer_token(&h), None);
    }
}
