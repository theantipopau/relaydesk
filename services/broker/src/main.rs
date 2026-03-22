use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, env, sync::Arc};
use tokio::sync::{mpsc, RwLock};
use tokio::time::{sleep, Duration};
use tower_http::{
    cors::{Any, CorsLayer},
    trace::TraceLayer,
};
use tracing::{error, info, warn};
use uuid::Uuid;

#[derive(Clone)]
struct AppConfig {
    port: u16,
    cors_origin: String,
}

impl AppConfig {
    fn from_env() -> Self {
        let port = env::var("BROKER_PORT")
            .ok()
            .and_then(|raw| raw.parse::<u16>().ok())
            .unwrap_or(8787);
        let cors_origin = env::var("BROKER_CORS_ORIGIN").unwrap_or_else(|_| "*".to_string());
        Self { port, cors_origin }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
    now: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiError {
    code: &'static str,
    message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserRecord {
    id: String,
    email: Option<String>,
    display_name: String,
    created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceRecord {
    id: String,
    owner_user_id: String,
    name: String,
    platform: String,
    mode: String,
    host_enabled: bool,
    online: bool,
    last_seen_at: String,
    public_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionRecord {
    id: String,
    target_device_id: String,
    target_connection_id: Option<String>,
    requested_by_device_id: Option<String>,
    requested_by_connection_id: Option<String>,
    requested_by_client_type: String,
    view_only: bool,
    clipboard: bool,
    file_transfer: bool,
    state: String,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignInStartRequest {
    email: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SignInStartResponse {
    challenge_id: String,
    methods: Vec<&'static str>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DevSignInRequest {
    email: Option<String>,
    display_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthResponse {
    access_token: String,
    user: UserRecord,
    expires_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceRegistrationRequest {
    name: String,
    platform: String,
    mode: String,
    host_enabled: bool,
    public_key: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceRegistrationResponse {
    device: DeviceRecord,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceHeartbeatRequest {
    mode: String,
    host_enabled: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairingLinkRequest {
    device_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PairingLinkResponse {
    device: DeviceRecord,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionRequest {
    target_connection_id: Option<String>,
    target_device_id: String,
    requested_by_device_id: Option<String>,
    requested_by_connection_id: Option<String>,
    requested_by_client_type: String,
    view_only: bool,
    clipboard: bool,
    file_transfer: bool,
    note: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionRequestResponse {
    session: SessionRecord,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionDecisionRequest {
    approved: bool,
    reason: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionDecisionResponse {
    session: SessionRecord,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionEndRequest {
    state: String,
    reason: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionEndResponse {
    session: SessionRecord,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionTimelineEvent {
    session_id: String,
    seq: u64,
    timestamp: String,
    #[serde(rename = "type")]
    event_type: String,
    actor: String,
    message: String,
    metadata: Option<serde_json::Map<String, serde_json::Value>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionTimelineResponse {
    session_id: String,
    window: SessionTimelineWindow,
    events: Vec<SessionTimelineEvent>,
    has_more: bool,
    next_after_seq: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionTimelineWindow {
    after_seq: Option<u64>,
    from_seq: Option<u64>,
    to_seq: Option<u64>,
    limit: u64,
}

#[derive(Debug, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct SessionEventsQuery {
    after_seq: Option<u64>,
    from_seq: Option<u64>,
    to_seq: Option<u64>,
    limit: Option<u64>,
}

#[derive(Debug)]
struct TimelinePage {
    window: SessionTimelineWindow,
    events: Vec<SessionTimelineEvent>,
    has_more: bool,
    next_after_seq: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WsConnectQuery {
    token: String,
    device_id: Option<String>,
    client_type: Option<String>,
}

#[derive(Debug, Clone)]
struct SocketPeer {
    connection_id: String,
    user_id: String,
    device_id: Option<String>,
    client_type: String,
    tx: mpsc::UnboundedSender<String>,
}

#[derive(Default)]
struct BrokerStore {
    users: HashMap<String, UserRecord>,
    tokens: HashMap<String, String>,
    devices: HashMap<String, DeviceRecord>,
    sessions: HashMap<String, SessionRecord>,
    session_events: HashMap<String, Vec<SessionTimelineEvent>>,
    peers: HashMap<String, SocketPeer>,
    device_to_connection: HashMap<String, String>,
}

#[derive(Clone, Default)]
struct AppState {
    inner: Arc<RwLock<BrokerStore>>,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let config = AppConfig::from_env();
    let app_state = AppState::default();

    let app = Router::new()
        .route("/health", get(health))
        .route("/auth/start", post(sign_in_start))
        .route("/auth/dev-signin", post(dev_sign_in))
        .route("/auth/me", get(auth_me))
        .route("/devices", get(list_devices))
        .route("/devices/register", post(register_device))
        .route("/devices/{id}/heartbeat", post(device_heartbeat))
        .route("/pairing/link", post(pairing_link))
        .route("/sessions/request", post(session_request))
        .route("/sessions/{id}/decision", post(session_decision))
        .route("/sessions/{id}/end", post(session_end))
        .route("/sessions/{id}/events", get(session_events))
        .route("/ws", get(ws_handler))
        .with_state(app_state)
        .layer(build_cors(&config.cors_origin))
        .layer(TraceLayer::new_for_http());

    let bind = format!("0.0.0.0:{}", config.port);
    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .expect("bind failed");

    info!(
        "relaydesk-broker listening on http://{} (cors_origin={})",
        bind, config.cors_origin
    );

    axum::serve(listener, app).await.expect("server failed");
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        service: "relaydesk-broker",
        now: Utc::now().to_rfc3339(),
    })
}

async fn sign_in_start(Json(payload): Json<SignInStartRequest>) -> Json<SignInStartResponse> {
    if let Some(email) = payload.email {
        info!("sign-in start requested for {}", email);
    }

    Json(SignInStartResponse {
        challenge_id: Uuid::new_v4().to_string(),
        methods: vec!["passkey", "magic_link", "sso_google", "sso_microsoft"],
    })
}

async fn dev_sign_in(
    State(state): State<AppState>,
    Json(payload): Json<DevSignInRequest>,
) -> Result<Json<AuthResponse>, (StatusCode, Json<ApiError>)> {
    let now = Utc::now();
    let user_id = Uuid::new_v4().to_string();
    let user = UserRecord {
        id: user_id.clone(),
        email: payload.email,
        display_name: payload
            .display_name
            .unwrap_or_else(|| "RelayDesk Dev User".to_string()),
        created_at: now.to_rfc3339(),
    };
    let token = format!("rd_dev_{}", Uuid::new_v4());
    let expires_at = (now + chrono::Duration::hours(12)).to_rfc3339();

    {
        let mut store = state.inner.write().await;
        store.users.insert(user.id.clone(), user.clone());
        store.tokens.insert(token.clone(), user.id.clone());
    }

    Ok(Json(AuthResponse {
        access_token: token,
        user,
        expires_at,
    }))
}

async fn auth_me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<UserRecord>, (StatusCode, Json<ApiError>)> {
    let user = authenticate_user(&state, &headers).await?;
    Ok(Json(user))
}

async fn register_device(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<DeviceRegistrationRequest>,
) -> Result<Json<DeviceRegistrationResponse>, (StatusCode, Json<ApiError>)> {
    let user = authenticate_user(&state, &headers).await?;
    let now = Utc::now().to_rfc3339();

    let device = DeviceRecord {
        id: Uuid::new_v4().to_string(),
        owner_user_id: user.id,
        name: payload.name,
        platform: payload.platform,
        mode: payload.mode,
        host_enabled: payload.host_enabled,
        online: false,
        last_seen_at: now,
        public_key: Some(payload.public_key),
    };

    {
        let mut store = state.inner.write().await;
        store.devices.insert(device.id.clone(), device.clone());
    }

    Ok(Json(DeviceRegistrationResponse { device }))
}

async fn list_devices(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<DeviceRecord>>, (StatusCode, Json<ApiError>)> {
    let user = authenticate_user(&state, &headers).await?;
    let mut devices = {
        let store = state.inner.read().await;
        store
            .devices
            .values()
            .filter(|device| device.owner_user_id == user.id)
            .cloned()
            .collect::<Vec<_>>()
    };
    devices.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Json(devices))
}

async fn device_heartbeat(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(device_id): Path<String>,
    Json(payload): Json<DeviceHeartbeatRequest>,
) -> Result<Json<DeviceRecord>, (StatusCode, Json<ApiError>)> {
    let user = authenticate_user(&state, &headers).await?;

    let updated = {
        let mut store = state.inner.write().await;
        let Some(device) = store.devices.get_mut(&device_id) else {
            return Err(not_found("device_not_found", "Device was not found"));
        };
        if device.owner_user_id != user.id {
            return Err(forbidden("device_forbidden", "Device does not belong to this user"));
        }

        device.mode = payload.mode;
        device.host_enabled = payload.host_enabled;
        device.online = payload.host_enabled;
        device.last_seen_at = Utc::now().to_rfc3339();
        device.clone()
    };

    broadcast_presence(&state, &updated).await;
    Ok(Json(updated))
}

async fn pairing_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<PairingLinkRequest>,
) -> Result<Json<PairingLinkResponse>, (StatusCode, Json<ApiError>)> {
    let user = authenticate_user(&state, &headers).await?;
    let device = {
        let mut store = state.inner.write().await;
        let Some(existing) = store.devices.get_mut(&payload.device_id) else {
            return Err(not_found("device_not_found", "Device was not found"));
        };
        existing.owner_user_id = user.id;
        existing.clone()
    };
    Ok(Json(PairingLinkResponse { device }))
}

async fn session_request(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SessionRequest>,
) -> Result<Json<SessionRequestResponse>, (StatusCode, Json<ApiError>)> {
    let _user = authenticate_user(&state, &headers).await?;

    let requester_actor = match payload.requested_by_client_type.as_str() {
        "web" => "web_viewer",
        _ => "desktop_viewer",
    };

    let target_connection_id = if let Some(connection_id) = payload.target_connection_id.clone() {
        connection_id
    } else {
        let store = state.inner.read().await;
        store
            .device_to_connection
            .get(&payload.target_device_id)
            .cloned()
            .ok_or_else(|| {
                conflict(
                    "target_offline",
                    "Target device is offline or has no active signaling connection",
                )
            })?
    };

    let now = Utc::now().to_rfc3339();
    let session = SessionRecord {
        id: Uuid::new_v4().to_string(),
        target_device_id: payload.target_device_id,
        target_connection_id: Some(target_connection_id.clone()),
        requested_by_device_id: payload.requested_by_device_id,
        requested_by_connection_id: payload.requested_by_connection_id,
        requested_by_client_type: payload.requested_by_client_type,
        view_only: payload.view_only,
        clipboard: payload.clipboard,
        file_transfer: payload.file_transfer,
        state: "requested".to_string(),
        created_at: now.clone(),
        updated_at: now,
    };

    {
        let mut store = state.inner.write().await;
        store.sessions.insert(session.id.clone(), session.clone());
    }

    append_session_event(
        &state,
        &session.id,
        "session_requested",
        requester_actor,
        "Session request created",
        None,
    )
    .await;

    emit_session_status(&state, &session, None).await;

    if let Err(err) = send_to_connection(
        &state,
        &target_connection_id,
        serde_json::json!({ "type": "session_requested", "session": &session }),
    )
    .await
    {
        return Err(conflict(
            "target_offline",
            format!("Failed to deliver session request: {}", err),
        ));
    }

    if let Some(note) = payload.note {
        info!("session note: {}", note);
    }

    let timeout_state = state.clone();
    let timeout_session_id = session.id.clone();
    tokio::spawn(async move {
        sleep(Duration::from_secs(90)).await;
        expire_session_if_pending(&timeout_state, &timeout_session_id).await;
    });

    Ok(Json(SessionRequestResponse { session }))
}

async fn session_decision(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
    Json(payload): Json<SessionDecisionRequest>,
) -> Result<Json<SessionDecisionResponse>, (StatusCode, Json<ApiError>)> {
    let _user = authenticate_user(&state, &headers).await?;

    let (updated, requester_connection, target_connection) = {
        let mut store = state.inner.write().await;
        let Some(session) = store.sessions.get_mut(&session_id) else {
            return Err(not_found("session_not_found", "Session was not found"));
        };

        session.state = if payload.approved {
            "approved".to_string()
        } else {
            "rejected".to_string()
        };
        session.updated_at = Utc::now().to_rfc3339();

        (
            session.clone(),
            session.requested_by_connection_id.clone(),
            session.target_connection_id.clone(),
        )
    };

    let _ = requester_connection;
    let _ = target_connection;
    let decision_type = if payload.approved {
        "session_approved"
    } else {
        "session_rejected"
    };
    append_session_event(
        &state,
        &updated.id,
        decision_type,
        "desktop_host",
        if payload.approved {
            "Host approved session"
        } else {
            "Host rejected session"
        },
        None,
    )
    .await;
    if payload.approved {
        append_session_event(
            &state,
            &updated.id,
            "peer_connecting",
            "system",
            "Session approved, peers can start negotiation",
            None,
        )
        .await;
    }
    emit_session_status(&state, &updated, payload.reason).await;

    Ok(Json(SessionDecisionResponse { session: updated }))
}

async fn session_end(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
    Json(payload): Json<SessionEndRequest>,
) -> Result<Json<SessionEndResponse>, (StatusCode, Json<ApiError>)> {
    let _user = authenticate_user(&state, &headers).await?;

    if payload.state != "ended" && payload.state != "cancelled" {
        return Err(conflict(
            "invalid_session_state",
            "Session end state must be ended or cancelled",
        ));
    }

    let updated = {
        let mut store = state.inner.write().await;
        let Some(session) = store.sessions.get_mut(&session_id) else {
            return Err(not_found("session_not_found", "Session was not found"));
        };
        session.state = payload.state;
        session.updated_at = Utc::now().to_rfc3339();
        session.clone()
    };

    append_session_event(
        &state,
        &updated.id,
        if updated.state == "cancelled" {
            "session_cancelled"
        } else {
            "session_ended"
        },
        "system",
        if updated.state == "cancelled" {
            "Session cancelled"
        } else {
            "Session ended"
        },
        None,
    )
    .await;

    emit_session_status(&state, &updated, payload.reason).await;
    Ok(Json(SessionEndResponse { session: updated }))
}

async fn session_events(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(session_id): Path<String>,
    Query(query): Query<SessionEventsQuery>,
) -> Result<Json<SessionTimelineResponse>, (StatusCode, Json<ApiError>)> {
    let _user = authenticate_user(&state, &headers).await?;

    let events = {
        let store = state.inner.read().await;
        store
            .session_events
            .get(&session_id)
            .cloned()
            .unwrap_or_default()
    };

    let page = timeline_page(events, query).map_err(|message| {
        (
            StatusCode::BAD_REQUEST,
            Json(ApiError {
                code: "invalid_timeline_window",
                message,
            }),
        )
    })?;

    Ok(Json(SessionTimelineResponse {
        session_id,
        window: page.window,
        events: page.events,
        has_more: page.has_more,
        next_after_seq: page.next_after_seq,
    }))
}

fn build_cors(origin: &str) -> CorsLayer {
    if origin == "*" {
        CorsLayer::new().allow_origin(Any)
    } else {
        match origin.parse::<header::HeaderValue>() {
            Ok(parsed) => CorsLayer::new().allow_origin(parsed),
            Err(_) => CorsLayer::new().allow_origin(Any),
        }
    }
}

async fn ws_handler(
    State(state): State<AppState>,
    Query(query): Query<WsConnectQuery>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    let user_id = {
        let store = state.inner.read().await;
        match store.tokens.get(&query.token) {
            Some(user_id) => user_id.clone(),
            None => {
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(ApiError {
                        code: "auth_required",
                        message: "Missing or invalid dev token".to_string(),
                    }),
                )
                    .into_response();
            }
        }
    };

    ws.on_upgrade(move |socket| handle_socket(state, socket, query, user_id))
}

async fn handle_socket(
    state: AppState,
    socket: WebSocket,
    query: WsConnectQuery,
    user_id: String,
) {
    let connection_id = Uuid::new_v4().to_string();
    let client_type = query.client_type.unwrap_or_else(|| "desktop".to_string());
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    {
        let mut store = state.inner.write().await;
        store.peers.insert(
            connection_id.clone(),
            SocketPeer {
                connection_id: connection_id.clone(),
                user_id: user_id.clone(),
                device_id: query.device_id.clone(),
                client_type,
                tx: tx.clone(),
            },
        );

        if let Some(device_id) = query.device_id.clone() {
            store
                .device_to_connection
                .insert(device_id.clone(), connection_id.clone());
            if let Some(device) = store.devices.get_mut(&device_id) {
                device.online = true;
                device.last_seen_at = Utc::now().to_rfc3339();
            }
        }
    }

    let connected_message = serde_json::json!({
        "type": "connected",
        "connectionId": connection_id,
        "userId": user_id,
        "deviceId": query.device_id,
    });
    let _ = tx.send(connected_message.to_string());

    let (mut sender, mut receiver) = socket.split();
    let send_task = tokio::spawn(async move {
        while let Some(payload) = rx.recv().await {
            if sender.send(Message::Text(payload.into())).await.is_err() {
                break;
            }
        }
    });

    while let Some(next) = receiver.next().await {
        let Ok(message) = next else {
            warn!("websocket receive error");
            break;
        };

        match message {
            Message::Text(text) => {
                if let Err(err) = route_signal(&state, &connection_id, text.to_string()).await {
                    error!("signal route error: {}", err);
                    let _ = send_to_connection(
                        &state,
                        &connection_id,
                        serde_json::json!({
                            "type": "error",
                            "code": "signal_route_failed",
                            "message": err,
                        }),
                    )
                    .await;
                }
            }
            Message::Close(_) => break,
            Message::Ping(_) | Message::Pong(_) => {}
            Message::Binary(_) => {
                let _ = send_to_connection(
                    &state,
                    &connection_id,
                    serde_json::json!({
                        "type": "error",
                        "code": "binary_not_supported",
                        "message": "Binary websocket messages are not supported",
                    }),
                )
                .await;
            }
        }
    }

    send_task.abort();
    cleanup_socket(&state, &connection_id).await;
}

async fn cleanup_socket(state: &AppState, connection_id: &str) {
    let (maybe_presence, failed_sessions) = {
        let mut store = state.inner.write().await;
        let peer = store.peers.remove(connection_id);
        let Some(peer) = peer else {
            return;
        };

        let mut failed_sessions = Vec::new();
        for session in store.sessions.values_mut() {
            let is_related = session
                .requested_by_connection_id
                .as_deref()
                .map(|current| current == connection_id)
                .unwrap_or(false)
                || session
                    .target_connection_id
                    .as_deref()
                    .map(|current| current == connection_id)
                    .unwrap_or(false);

            if !is_related {
                continue;
            }

            let active_or_pending = matches!(
                session.state.as_str(),
                "requested" | "approved" | "offer_sent" | "answer_received" | "ice_exchanging"
            );
            if active_or_pending {
                session.state = "failed".to_string();
                session.updated_at = Utc::now().to_rfc3339();
                failed_sessions.push(session.clone());
            }
        }

        if let Some(device_id) = peer.device_id {
            store.device_to_connection.remove(&device_id);
            if let Some(device) = store.devices.get_mut(&device_id) {
                device.online = false;
                device.last_seen_at = Utc::now().to_rfc3339();
                (Some(device.clone()), failed_sessions)
            } else {
                (None, failed_sessions)
            }
        } else {
            (None, failed_sessions)
        }
    };

    if let Some(device) = maybe_presence {
        broadcast_presence(state, &device).await;
    }

    for session in failed_sessions {
        append_session_event(
            state,
            &session.id,
            "peer_failed",
            "system",
            "Peer signaling socket closed",
            None,
        )
        .await;
        emit_session_status(
            state,
            &session,
            Some("signaling_connection_closed".to_string()),
        )
        .await;
    }
}

async fn route_signal(state: &AppState, from_connection_id: &str, text: String) -> Result<(), String> {
    let mut value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| "Invalid signaling payload JSON".to_string())?;

    let message_type = value
        .get("type")
        .and_then(|current| current.as_str())
        .ok_or_else(|| "Missing signaling message type".to_string())?
        .to_string();

    if message_type == "ping" {
        return Ok(());
    }

    let session_id = value
        .get("sessionId")
        .and_then(|current| current.as_str())
        .ok_or_else(|| "Missing sessionId for signaling message".to_string())?
        .to_string();

    let target = value
        .get("toConnectionId")
        .and_then(|current| current.as_str())
        .ok_or_else(|| "Missing toConnectionId for signaling message".to_string())?
        .to_string();

    let sender_actor = {
        let store = state.inner.read().await;
        match store.sessions.get(&session_id) {
            Some(session) => actor_for_connection(session, from_connection_id),
            None => "system",
        }
        .to_string()
    };

    let (sent_event, sent_message, forwarded_event, forwarded_message, state_update) =
        match message_type.as_str() {
            "offer" => (
                Some("offer_sent"),
                Some("Offer created by sender"),
                Some("offer_forwarded"),
                Some("Offer forwarded by broker"),
                Some("offer_sent"),
            ),
            "answer" => (
                Some("answer_sent"),
                Some("Answer created by sender"),
                Some("answer_forwarded"),
                Some("Answer forwarded by broker"),
                Some("answer_received"),
            ),
            "ice_candidate" => (
                Some("ice_candidate_sent"),
                Some("ICE candidate generated by sender"),
                Some("ice_candidate_forwarded"),
                Some("ICE candidate forwarded by broker"),
                Some("ice_exchanging"),
            ),
            "peer_connected" => (
                Some("peer_connected"),
                Some("Peer reported connected"),
                None,
                None,
                Some("connected"),
            ),
            "peer_failed" => (
                Some("peer_failed"),
                Some("Peer reported failure"),
                None,
                None,
                Some("failed"),
            ),
            _ => (None, None, None, None, None),
        };

    if let (Some(kind), Some(message)) = (sent_event, sent_message) {
        append_session_event(
            state,
            &session_id,
            kind,
            &sender_actor,
            message,
            Some(serde_json::json!({ "fromConnectionId": from_connection_id })),
        )
        .await;
    }

    value["fromConnectionId"] = serde_json::Value::String(from_connection_id.to_string());
    send_to_connection(state, &target, value).await?;

    if let (Some(kind), Some(message)) = (forwarded_event, forwarded_message) {
        append_session_event(
            state,
            &session_id,
            kind,
            "broker",
            message,
            Some(serde_json::json!({ "toConnectionId": target })),
        )
        .await;
    }

    if let Some(next_state) = state_update {
        let updated = {
            let mut store = state.inner.write().await;
            let Some(session) = store.sessions.get_mut(&session_id) else {
                return Err(format!("Session {} not found", session_id));
            };
            if session.state == next_state {
                session.clone()
            } else {
                session.state = next_state.to_string();
                session.updated_at = Utc::now().to_rfc3339();
                session.clone()
            }
        };

        emit_session_status(state, &updated, Some(format!("{}_processed", message_type))).await;

    }

    Ok(())
}

async fn emit_session_status(state: &AppState, session: &SessionRecord, reason: Option<String>) {
    let payload = serde_json::json!({
        "type": "session_status",
        "sessionId": session.id,
        "state": session.state,
        "reason": reason,
    });

    if let Some(connection_id) = session.requested_by_connection_id.clone() {
        let _ = send_to_connection(state, &connection_id, payload.clone()).await;
    }
    if let Some(connection_id) = session.target_connection_id.clone() {
        let _ = send_to_connection(state, &connection_id, payload).await;
    }
}

fn actor_for_connection(session: &SessionRecord, connection_id: &str) -> &'static str {
    let is_requester = session
        .requested_by_connection_id
        .as_deref()
        .map(|current| current == connection_id)
        .unwrap_or(false);

    if is_requester {
        if session.requested_by_client_type == "web" {
            return "web_viewer";
        }
        return "desktop_viewer";
    }

    "desktop_host"
}

fn timeline_page(
    mut events: Vec<SessionTimelineEvent>,
    query: SessionEventsQuery,
) -> Result<TimelinePage, String> {
    const DEFAULT_LIMIT: u64 = 200;
    const MAX_LIMIT: u64 = 1000;

    if query.after_seq.is_some() && (query.from_seq.is_some() || query.to_seq.is_some()) {
        return Err("afterSeq cannot be combined with fromSeq/toSeq".to_string());
    }
    if let (Some(from_seq), Some(to_seq)) = (query.from_seq, query.to_seq) {
        if from_seq > to_seq {
            return Err("fromSeq must be less than or equal to toSeq".to_string());
        }
    }

    let limit = query.limit.unwrap_or(DEFAULT_LIMIT);
    if limit == 0 || limit > MAX_LIMIT {
        return Err(format!("limit must be between 1 and {}", MAX_LIMIT));
    }

    events.sort_by_key(|event| event.seq);

    let filtered = events
        .into_iter()
        .filter(|event| {
            if let Some(after_seq) = query.after_seq {
                return event.seq > after_seq;
            }

            if let Some(from_seq) = query.from_seq {
                if event.seq < from_seq {
                    return false;
                }
            }
            if let Some(to_seq) = query.to_seq {
                if event.seq > to_seq {
                    return false;
                }
            }
            true
        })
        .collect::<Vec<_>>();

    let has_more = (filtered.len() as u64) > limit;
    let page_events = filtered
        .into_iter()
        .take(limit as usize)
        .collect::<Vec<_>>();
    let next_after_seq = page_events.last().map(|event| event.seq);

    Ok(TimelinePage {
        window: SessionTimelineWindow {
            after_seq: query.after_seq,
            from_seq: query.from_seq,
            to_seq: query.to_seq,
            limit,
        },
        events: page_events,
        has_more,
        next_after_seq,
    })
}

async fn append_session_event(
    state: &AppState,
    session_id: &str,
    event_type: &str,
    actor: &str,
    message: &str,
    metadata: Option<serde_json::Value>,
) {
    let metadata_map = metadata.and_then(|value| value.as_object().cloned());

    let (event, requester, target) = {
        let mut store = state.inner.write().await;
        let Some(session) = store.sessions.get(session_id).cloned() else {
            return;
        };

        let events = store
            .session_events
            .entry(session_id.to_string())
            .or_insert_with(Vec::new);
        let seq = (events.len() as u64) + 1;
        let event = SessionTimelineEvent {
            session_id: session_id.to_string(),
            seq,
            timestamp: Utc::now().to_rfc3339(),
            event_type: event_type.to_string(),
            actor: actor.to_string(),
            message: message.to_string(),
            metadata: metadata_map,
        };
        events.push(event.clone());

        (
            event,
            session.requested_by_connection_id,
            session.target_connection_id,
        )
    };

    let payload = serde_json::json!({
        "type": "session_timeline",
        "event": event,
    });

    if let Some(connection_id) = requester {
        let _ = send_to_connection(state, &connection_id, payload.clone()).await;
    }
    if let Some(connection_id) = target {
        let _ = send_to_connection(state, &connection_id, payload).await;
    }
}

async fn expire_session_if_pending(state: &AppState, session_id: &str) {
    let maybe_session = {
        let mut store = state.inner.write().await;
        let Some(session) = store.sessions.get_mut(session_id) else {
            return;
        };
        let pending = matches!(
            session.state.as_str(),
            "requested" | "approved" | "offer_sent" | "answer_received" | "ice_exchanging"
        );
        if !pending {
            return;
        }

        session.state = "failed".to_string();
        session.updated_at = Utc::now().to_rfc3339();
        Some(session.clone())
    };

    if let Some(session) = maybe_session {
        append_session_event(
            state,
            &session.id,
            "session_timeout",
            "system",
            "Session timed out",
            None,
        )
        .await;
        emit_session_status(state, &session, Some("timeout".to_string())).await;
    }
}

async fn send_to_connection(
    state: &AppState,
    connection_id: &str,
    payload: serde_json::Value,
) -> Result<(), String> {
    let tx = {
        let store = state.inner.read().await;
        store
            .peers
            .get(connection_id)
            .map(|peer| peer.tx.clone())
            .ok_or_else(|| format!("Connection {} not found", connection_id))?
    };

    tx.send(payload.to_string())
        .map_err(|_| format!("Connection {} channel send failed", connection_id))
}

async fn broadcast_presence(state: &AppState, device: &DeviceRecord) {
    let payload = serde_json::json!({
        "type": "device_presence",
        "deviceId": device.id,
        "online": device.online,
        "hostEnabled": device.host_enabled,
        "lastSeenAt": device.last_seen_at,
    })
    .to_string();

    let targets = {
        let store = state.inner.read().await;
        store
            .peers
            .values()
            .map(|peer| peer.tx.clone())
            .collect::<Vec<_>>()
    };

    for tx in targets {
        let _ = tx.send(payload.clone());
    }
}

async fn authenticate_user(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<UserRecord, (StatusCode, Json<ApiError>)> {
    let token = bearer_token(headers).ok_or_else(|| {
        unauthorized(
            "auth_required",
            "Missing Authorization: Bearer <token> header",
        )
    })?;

    let user_id = {
        let store = state.inner.read().await;
        store.tokens.get(&token).cloned().ok_or_else(|| {
            unauthorized("auth_required", "Invalid or expired development token")
        })?
    };

    let user = {
        let store = state.inner.read().await;
        store.users.get(&user_id).cloned().ok_or_else(|| {
            unauthorized("auth_required", "User was not found for this token")
        })?
    };

    Ok(user)
}

fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    value.strip_prefix("Bearer ").map(|raw| raw.to_string())
}

fn unauthorized(code: &'static str, message: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (
        StatusCode::UNAUTHORIZED,
        Json(ApiError {
            code,
            message: message.into(),
        }),
    )
}

fn forbidden(code: &'static str, message: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (
        StatusCode::FORBIDDEN,
        Json(ApiError {
            code,
            message: message.into(),
        }),
    )
}

fn not_found(code: &'static str, message: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (
        StatusCode::NOT_FOUND,
        Json(ApiError {
            code,
            message: message.into(),
        }),
    )
}

fn conflict(code: &'static str, message: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (
        StatusCode::CONFLICT,
        Json(ApiError {
            code,
            message: message.into(),
        }),
    )
}
