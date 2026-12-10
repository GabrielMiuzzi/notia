//! AI provider checks and one-shot AI tasks of the interface.
//!
//! The settings screen checks OpenCode Go, lists its models and reads the
//! plan's usage with the preferences being edited, and tests the SearXNG
//! server of the web search; the editor turns handwriting into LaTeX, and
//! Meeting uses [`complete`] and [`stream_complete`] for its live answers and
//! insights. Every platform makes the same HTTP calls from Rust; the
//! interface only sends the preferences and the input.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notia_backend_core::ai_settings::{self, AiModelOptionDto, AiSettings, AiSettingsInput};
use notia_backend_core::RequestControl;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use crate::host::{AppHandle, Manager};

use crate::async_wait::wait;
use crate::backend::{BackendError, BackendErrorCode};
use crate::backend_ai::ChatTransport;
use crate::backend_opencode::OpenCodeTransport;
use crate::services::ai_service::{AiChatMessage, AiHttpSettings};
use crate::services::{opencode_service, web_search_service};

const HEALTH_CACHE_TTL: Duration = Duration::from_secs(10);
const MODEL_LIST_CACHE_TTL: Duration = Duration::from_secs(30);
const TASK_TIMEOUT: Duration = Duration::from_secs(180);

/// Recent provider answers, so opening settings or a chat does not hit the
/// provider on every render.
#[derive(Default)]
pub(crate) struct AiTasksState {
    health: Mutex<Option<(String, Instant, AiHealthDto)>>,
    models: Mutex<HashMap<String, (Instant, Vec<AiModelOptionDto>)>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiHealthDto {
    ok: bool,
    message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiSettingsPayload {
    settings: AiSettingsInput,
    /// Skip the cached answer (the person asked to check again).
    #[serde(default)]
    fresh: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InkMathPayload {
    settings: AiSettingsInput,
    image_base64: String,
}

fn http(settings: &AiSettings) -> AiHttpSettings {
    AiHttpSettings { api_key: settings.api_key.clone() }
}

fn provider_error(message: String) -> BackendError {
    BackendError::new(BackendErrorCode::ProviderUnavailable, message, true)
}

fn blocking_error() -> BackendError {
    BackendError::new(BackendErrorCode::Internal, "La operación de IA se interrumpió.", true)
}

fn credential_state(settings: &AiSettings) -> &'static str {
    if settings.api_key.is_empty() { "missing" } else { "configured" }
}

fn health_key(settings: &AiSettings) -> String {
    format!("{}::{}", settings.selected_model, credential_state(settings))
}

fn check_health(app: &AppHandle, settings: &AiSettings, fresh: bool) -> AiHealthDto {
    let state = app.state::<AiTasksState>();
    let key = health_key(settings);
    if !fresh {
        if let Ok(guard) = state.health.lock() {
            if let Some((cached_key, at, result)) = guard.as_ref() {
                if *cached_key == key && at.elapsed() < HEALTH_CACHE_TTL {
                    return result.clone();
                }
            }
        }
    }
    let result = opencode_health(settings);
    if let Ok(mut guard) = state.health.lock() {
        *guard = Some((key, Instant::now(), result.clone()));
    }
    result
}

fn list_models(app: &AppHandle, settings: &AiSettings) -> Result<Vec<AiModelOptionDto>, BackendError> {
    let state = app.state::<AiTasksState>();
    let key = credential_state(settings).to_string();
    if let Ok(guard) = state.models.lock() {
        if let Some((at, models)) = guard.get(&key) {
            if at.elapsed() < MODEL_LIST_CACHE_TTL {
                return Ok(models.clone());
            }
        }
    }
    let models = opencode_model_options(settings)?;
    if let Ok(mut guard) = state.models.lock() {
        guard.insert(key, (Instant::now(), models.clone()));
    }
    Ok(models)
}

/// The chat models of OpenCode Go, as its model list describes them.
fn opencode_model_options(settings: &AiSettings) -> Result<Vec<AiModelOptionDto>, BackendError> {
    let api_key = settings.api_key.clone();
    let models = wait(async move { opencode_service::catalog(&api_key, false).await })?;
    Ok(models
        .into_iter()
        .map(|model| AiModelOptionDto {
            supports_thinking: model.reasoning,
            // Levels only when it takes more than one effort for thinking.
            supports_thinking_levels: model.efforts.iter().filter(|effort| effort.as_str() != "none").count() > 1,
            supports_vision: model.vision,
            supports_tools: model.tools,
            name: model.id,
        })
        .collect())
}

/// Whether OpenCode Go takes the credential (it answers the plan's usage
/// only to a valid key of an account with Go).
fn opencode_health(settings: &AiSettings) -> AiHealthDto {
    if settings.api_key.is_empty() {
        return AiHealthDto { ok: false, message: "Falta la API key de OpenCode Go.".to_string() };
    }
    match opencode_usage(settings) {
        Ok(_) => AiHealthDto { ok: true, message: "Conexión correcta con OpenCode Go.".to_string() },
        Err(error) => AiHealthDto { ok: false, message: error.message },
    }
}

/// How much of each limit of the OpenCode Go plan is used and left.
fn opencode_usage(settings: &AiSettings) -> Result<Vec<opencode_service::OpenCodeUsageMeter>, BackendError> {
    let api_key = settings.api_key.clone();
    wait(async move { opencode_service::usage(&api_key).await })
}

fn resolve_model(app: &AppHandle, settings: &AiSettings) -> Result<String, BackendError> {
    if !settings.selected_model.is_empty() {
        return Ok(settings.selected_model.clone());
    }
    let names = list_models(app, settings)?.into_iter().map(|model| model.name).collect::<Vec<_>>();
    ai_settings::resolve_model(settings, &names)
}

fn task_messages(system: &str, user: &str, images: Vec<String>) -> Vec<AiChatMessage> {
    let message = |role: &str, content: &str, images: Vec<String>| AiChatMessage {
        role: role.to_string(),
        content: content.to_string(),
        images,
        tool_calls: Vec::new(),
        tool_name: None,
    };
    vec![message("system", system, Vec::new()), message("user", user, images)]
}

/// The window's settings, completed from the active library's configuration
/// when the window left the key or the model empty.
fn with_library_settings(app: &AppHandle, settings: &AiSettings) -> AiSettings {
    if settings.is_complete() {
        return settings.clone();
    }
    let ia = crate::library_catalog::selected_library_id(app)
        .and_then(|library_id| crate::library_config::read_library_config(app, &library_id).ok().flatten())
        .and_then(|config| config.get("ia").cloned());
    match ia {
        Some(ia) => settings.completed_from_library(&ia),
        None => settings.clone(),
    }
}

/// One answer from the provider, without tools and without thinking.
pub(crate) fn complete(app: &AppHandle, settings: &AiSettings, system: &str, user: &str, images: Vec<String>) -> Result<String, BackendError> {
    let settings = &with_library_settings(app, settings);
    // A task with images (a handwritten formula, a photo) goes to the image model.
    let model = match settings.image_model.as_str() {
        image if !images.is_empty() && !image.is_empty() => image.to_string(),
        _ => resolve_model(app, settings)?,
    };
    let answer = OpenCodeTransport::new().chat(
        &http(settings),
        &model,
        &task_messages(system, user, images),
        &Value::Bool(false),
        &Value::Null,
        &RequestControl::new(Some(TASK_TIMEOUT)),
    )?;
    let answer = answer.answer.trim().to_string();
    if answer.is_empty() {
        return Err(provider_error("La IA no devolvió contenido.".to_string()));
    }
    Ok(answer)
}

/// Like [`complete`], hearing the text as it arrives. `control` can cancel it.
pub(crate) fn stream_complete(
    app: &AppHandle,
    settings: &AiSettings,
    system: &str,
    user: &str,
    control: &RequestControl,
    on_text: &mut dyn FnMut(&str),
) -> Result<String, BackendError> {
    let settings = &with_library_settings(app, settings);
    let model = resolve_model(app, settings)?;
    let mut text = String::new();
    let answer = OpenCodeTransport::new().stream_chat(
        &http(settings),
        &model,
        &task_messages(system, user, Vec::new()),
        &Value::Bool(false),
        &Value::Null,
        control,
        &mut |delta| {
            if let crate::services::ai_service::AiChatStreamDelta::Content(delta) = delta {
                text.push_str(&delta);
                on_text(&text);
            }
            Ok(())
        },
    )?;
    let answer = if answer.trim().is_empty() { text } else { answer };
    let answer = answer.trim().to_string();
    if answer.is_empty() {
        return Err(provider_error("La IA no devolvió contenido.".to_string()));
    }
    Ok(answer)
}

/// Timeout of one AI task.
pub(crate) fn task_control() -> RequestControl {
    RequestControl::new(Some(TASK_TIMEOUT))
}

pub(crate) async fn ai_check_health(app: AppHandle, payload: AiSettingsPayload) -> Result<AiHealthDto, BackendError> {
    crate::host::async_runtime::spawn_blocking(move || check_health(&app, &with_library_settings(&app, &payload.settings.normalize()), payload.fresh))
        .await
        .map_err(|_| blocking_error())
}

pub(crate) async fn ai_list_models(app: AppHandle, payload: AiSettingsPayload) -> Result<Vec<AiModelOptionDto>, BackendError> {
    crate::host::async_runtime::spawn_blocking(move || list_models(&app, &with_library_settings(&app, &payload.settings.normalize())))
        .await
        .map_err(|_| blocking_error())?
}

/// The limits of the OpenCode Go plan: how much of each is used and left,
/// and when it resets.
pub(crate) async fn ai_opencode_usage(
    app: AppHandle,
    payload: AiSettingsPayload,
) -> Result<Vec<opencode_service::OpenCodeUsageMeter>, BackendError> {
    crate::host::async_runtime::spawn_blocking(move || opencode_usage(&with_library_settings(&app, &payload.settings.normalize())))
        .await
        .map_err(|_| blocking_error())?
}

/// Model a chat uses with these preferences.
pub(crate) async fn ai_resolve_model(app: AppHandle, payload: AiSettingsPayload) -> Result<String, BackendError> {
    crate::host::async_runtime::spawn_blocking(move || resolve_model(&app, &with_library_settings(&app, &payload.settings.normalize())))
        .await
        .map_err(|_| blocking_error())?
}

/// Handwritten formula to LaTeX.
pub(crate) async fn ai_recognize_inkmath(app: AppHandle, payload: InkMathPayload) -> Result<String, BackendError> {
    let image = payload.image_base64.trim().to_string();
    if image.is_empty() {
        return Err(BackendError::invalid_input("La imagen de InkMath esta vacia."));
    }
    crate::host::async_runtime::spawn_blocking(move || {
        let answer = complete(
            &app,
            &payload.settings.normalize(),
            ai_settings::INKMATH_SYSTEM_PROMPT,
            ai_settings::INKMATH_USER_PROMPT,
            vec![image],
        )?;
        ai_settings::clean_latex_answer(&answer)
            .ok_or_else(|| provider_error("La IA no devolvió una fórmula LaTeX.".to_string()))
    })
    .await
    .map_err(|_| blocking_error())?
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WebSearchCheckPayload {
    /// The `webSearch` section the settings are editing (host, port, https);
    /// none checks the saved one.
    #[serde(default)]
    settings: Option<Value>,
}

/// «Probar conexión» of Configuración → Búsqueda web: whether the SearXNG
/// server answers JSON at that host and port.
pub(crate) async fn web_search_check(app: AppHandle, payload: WebSearchCheckPayload) -> Result<web_search_service::WebSearchCheck, BackendError> {
    let section = payload.settings.unwrap_or_else(|| crate::device_preferences::section(&app, "webSearch"));
    let base_url = notia_backend_core::device_preferences::searxng_base_url(&section);
    Ok(web_search_service::check(&base_url).await)
}
