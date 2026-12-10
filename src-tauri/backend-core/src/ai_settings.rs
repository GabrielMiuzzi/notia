//! AI provider preferences.
//!
//! Notia's AI runs on OpenCode Go. The settings screen sends what the person
//! typed; this module normalizes it (credential, models, thinking) and holds
//! the prompts of the one-shot AI tasks. What each model can do comes from
//! OpenCode Go's model list.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::BackendError;

/// OpenCode Go's inference API: chat at `/openai/v1/chat/completions`,
/// models at `/v1/models`, the plan's usage at `/v1/usage`.
pub const OPENCODE_GO_URL: &str = "https://opencode.ai/inference/go";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThinkingLevel {
    Low,
    #[default]
    Medium,
    High,
}

impl ThinkingLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
        }
    }
}

fn default_true() -> bool {
    true
}

/// Provider preferences as the settings screen edits them. The names are
/// the library configuration's (`ia.opencodeApiKey`, `ia.opencodeModel`…).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsInput {
    #[serde(default, rename = "opencodeApiKey")]
    pub api_key: String,
    #[serde(default, rename = "opencodeModel")]
    pub selected_model: String,
    /// Model of the calls that carry images; empty uses `selected_model`.
    #[serde(default, rename = "opencodeImageModel")]
    pub image_model: String,
    /// Model of the routing call, the first one of each turn; empty uses
    /// `selected_model`.
    #[serde(default, rename = "opencodeRoutingModel")]
    pub routing_model: String,
    #[serde(default = "default_true")]
    pub thinking_enabled: bool,
    #[serde(default, deserialize_with = "lenient_thinking_level")]
    pub thinking_level: ThinkingLevel,
}

fn lenient_thinking_level<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<ThinkingLevel, D::Error> {
    Ok(thinking_level(Some(&Value::deserialize(deserializer)?)))
}

/// A stored thinking level; anything unknown is medium.
fn thinking_level(value: Option<&Value>) -> ThinkingLevel {
    match value.and_then(Value::as_str) {
        Some("low") => ThinkingLevel::Low,
        Some("high") => ThinkingLevel::High,
        _ => ThinkingLevel::Medium,
    }
}

/// Normalized preferences: OpenCode Go's credential, models and thinking.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AiSettings {
    pub api_key: String,
    pub selected_model: String,
    pub image_model: String,
    pub routing_model: String,
    pub thinking_enabled: bool,
    pub thinking_level: ThinkingLevel,
}

impl AiSettingsInput {
    /// The `ia` section of a library configuration, as preferences: field
    /// by field, so one value of the wrong type loses only that field.
    pub fn from_library(ia: &Value) -> Self {
        let text = |key: &str| ia.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
        Self {
            api_key: text("opencodeApiKey"),
            selected_model: text("opencodeModel"),
            image_model: text("opencodeImageModel"),
            routing_model: text("opencodeRoutingModel"),
            thinking_enabled: ia.get("thinkingEnabled").and_then(Value::as_bool) != Some(false),
            thinking_level: thinking_level(ia.get("thinkingLevel")),
        }
    }

    pub fn normalize(&self) -> AiSettings {
        let trimmed = |value: &str| value.trim().to_string();
        AiSettings {
            api_key: trimmed(&self.api_key),
            selected_model: trimmed(&self.selected_model),
            image_model: trimmed(&self.image_model),
            routing_model: trimmed(&self.routing_model),
            thinking_enabled: self.thinking_enabled,
            thinking_level: self.thinking_level,
        }
    }
}

impl AiSettings {
    /// What the window left empty, taken from the `ia` section of the
    /// library configuration: the window may not have read it yet (a copy
    /// that just synced) and Rust owns the configuration. Without a key, the
    /// library's key; without a model, the library's models (general, images
    /// and routing), which the window chose together.
    pub fn completed_from_library(&self, ia: &Value) -> AiSettings {
        let library = AiSettingsInput::from_library(ia).normalize();
        let mut settings = self.clone();
        if settings.api_key.is_empty() {
            settings.api_key = library.api_key;
        }
        if settings.selected_model.is_empty() {
            settings.selected_model = library.selected_model;
            settings.image_model = library.image_model;
            settings.routing_model = library.routing_model;
        }
        settings
    }

    /// Model of one call: the image model when the call carries images.
    pub fn model_for_call(&self, has_images: bool) -> &str {
        model_for_call(&self.selected_model, &self.image_model, has_images)
    }

    /// Whether the window sent everything a call needs.
    pub fn is_complete(&self) -> bool {
        !self.api_key.is_empty() && !self.selected_model.is_empty()
    }
}

/// A model of OpenCode Go and what it can do, for the settings screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelOptionDto {
    pub name: String,
    pub supports_thinking: bool,
    pub supports_thinking_levels: bool,
    pub supports_vision: bool,
    pub supports_tools: bool,
}

/// Model of one call: `image` when the call carries images and one is set,
/// `general` otherwise. The general model may not read images; the image
/// model reads them for every call that has them (an attached photo, the
/// pages of a PDF, the image a tool returned).
pub fn model_for_call<'a>(general: &'a str, image: &'a str, has_images: bool) -> &'a str {
    if has_images && !image.trim().is_empty() {
        image.trim()
    } else {
        general
    }
}

/// Model of the routing call, the first one of each turn: the routing model
/// when one is set, the general one otherwise. A routing call with images
/// goes to the image model instead (see [`model_for_call`]).
pub fn routing_model<'a>(general: &'a str, routing: &'a str) -> &'a str {
    if routing.trim().is_empty() {
        general
    } else {
        routing.trim()
    }
}

/// Model a one-shot task uses: the selected one, or the first available.
pub fn resolve_model(settings: &AiSettings, available: &[String]) -> Result<String, BackendError> {
    if !settings.selected_model.is_empty() {
        return Ok(settings.selected_model.clone());
    }
    available
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .min()
        .map(str::to_string)
        .ok_or_else(|| BackendError::invalid_input("No hay modelos disponibles en OpenCode Go."))
}

/// Temperature of a classification call (the routing call): low, so the
/// same message gets the same route.
pub const CLASSIFYING_TEMPERATURE: f64 = 0.1;

pub const INKMATH_SYSTEM_PROMPT: &str = "Sos un transcriptor preciso de formulas matematicas manuscritas a LaTeX.";
pub const INKMATH_USER_PROMPT: &str = "Transcribi exclusivamente la formula matematica manuscrita de la imagen a LaTeX. Responde solo con el codigo LaTeX, sin delimitadores, bloques Markdown ni explicaciones. Conserva fracciones, indices, exponentes, raices, integrales, sumatorias y saltos de linea visibles. No inventes simbolos que no aparezcan en la imagen.";

/// LaTeX of an InkMath answer without code fences or `$$` delimiters.
pub fn clean_latex_answer(answer: &str) -> Option<String> {
    let mut latex = answer.trim();
    for prefix in ["```latex", "```tex", "```"] {
        if let Some(rest) = latex.strip_prefix(prefix) {
            latex = rest.trim_start();
            break;
        }
    }
    latex = latex.strip_suffix("```").unwrap_or(latex).trim_end();
    if let Some(inner) = latex.strip_prefix("$$").and_then(|rest| rest.strip_suffix("$$")) {
        latex = inner;
    }
    let latex = latex.trim();
    (!latex.is_empty()).then(|| latex.to_string())
}

pub const TRANSCRIPT_SYSTEM_PROMPT: &str = "Sos el asistente de Notia. Responde con claridad, prioriza el contexto provisto y usa markdown solo cuando aporte valor.";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latex_answers_lose_fences_and_delimiters() {
        assert_eq!(clean_latex_answer("```latex\n\\frac{a}{b}\n```").as_deref(), Some("\\frac{a}{b}"));
        assert_eq!(clean_latex_answer("$$x^2$$").as_deref(), Some("x^2"));
        assert_eq!(clean_latex_answer("  "), None);
    }

    #[test]
    fn calls_with_images_and_the_routing_call_use_their_own_models() {
        assert_eq!(model_for_call("qwen3", "gemma4", true), "gemma4");
        assert_eq!(model_for_call("qwen3", "gemma4", false), "qwen3");
        assert_eq!(model_for_call("qwen3", " ", true), "qwen3");
        assert_eq!(routing_model("qwen3", "qwen3:4b"), "qwen3:4b");
        assert_eq!(routing_model("qwen3", ""), "qwen3");
        let settings = AiSettingsInput { selected_model: "qwen3".into(), image_model: " gemma4 ".into(), ..Default::default() }.normalize();
        assert_eq!(settings.model_for_call(true), "gemma4");
        assert_eq!(settings.model_for_call(false), "qwen3");
    }

    #[test]
    fn a_selected_model_wins_over_the_available_list() {
        let mut settings = AiSettingsInput::default().normalize();
        assert_eq!(resolve_model(&settings, &["b".into(), "a".into()]).unwrap(), "a");
        settings.selected_model = "c".into();
        assert_eq!(resolve_model(&settings, &[]).unwrap(), "c");
        settings.selected_model.clear();
        assert!(resolve_model(&settings, &[]).is_err());
    }

    #[test]
    fn preferences_use_the_library_names_of_opencode_go() {
        let input: AiSettingsInput = serde_json::from_value(serde_json::json!({
            "opencodeApiKey": " oc-key ",
            "opencodeModel": " kimi-k3 ",
            "opencodeRoutingModel": "glm-5.3-flash",
            "thinkingLevel": "high",
            "apiKey": "otra",
            "selectedModel": "otro"
        }))
        .unwrap();
        let settings = input.normalize();
        assert_eq!((settings.api_key.as_str(), settings.selected_model.as_str(), settings.routing_model.as_str()), ("oc-key", "kimi-k3", "glm-5.3-flash"));
        assert_eq!(settings.thinking_level, ThinkingLevel::High);
        assert!(settings.thinking_enabled);
        let written = serde_json::to_value(&input).unwrap();
        assert_eq!(written["opencodeApiKey"], " oc-key ");
        assert!(written.get("apiKey").is_none());
    }

    #[test]
    fn empty_window_settings_are_completed_from_the_library() {
        let window = AiSettingsInput { thinking_enabled: true, ..Default::default() }.normalize();
        let ia = serde_json::json!({
            "opencodeApiKey": " clave ",
            "opencodeModel": "glm-5.3",
            "opencodeImageModel": "kimi-k3",
            "opencodeRoutingModel": "glm-5.3-flash"
        });
        let completed = window.completed_from_library(&ia);
        assert_eq!((completed.api_key.as_str(), completed.selected_model.as_str()), ("clave", "glm-5.3"));
        assert_eq!((completed.image_model.as_str(), completed.routing_model.as_str()), ("kimi-k3", "glm-5.3-flash"));
        assert!(completed.is_complete());

        let own = AiSettings { api_key: "propia".into(), selected_model: "otro".into(), ..window.clone() };
        assert_eq!(own.completed_from_library(&ia), own);

        // The window's own choice stays, also an empty image model.
        let chosen = AiSettings { selected_model: "otro".into(), ..window.clone() };
        assert_eq!(chosen.completed_from_library(&ia).image_model, "");

        // A value of the wrong type loses only its own field.
        let odd = AiSettingsInput::from_library(&serde_json::json!({ "opencodeModel": 3, "opencodeApiKey": "k", "thinkingEnabled": "no" }));
        assert_eq!((odd.api_key.as_str(), odd.selected_model.as_str(), odd.thinking_enabled), ("k", "", true));

        let without = window.completed_from_library(&serde_json::json!({}));
        assert_eq!(without, window);
        assert!(!without.is_complete());
    }
}
