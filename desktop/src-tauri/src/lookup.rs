//! Spotlight-style "find a password" panel opened from the menu bar or ⌥⌘K.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::{self, DesktopState, Secret};

type Result<T> = std::result::Result<T, String>;

pub const LABEL: &str = "lookup";
pub const SHORTCUT: &str = "Alt+CommandOrControl+K";

/// Show the panel; `query` prefills the search (e.g. a platform from the menu).
pub fn show(app: &AppHandle, query: Option<String>) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.center();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit_to(LABEL, "lookup-open", query);
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
}

#[derive(Serialize)]
pub struct LookupIndex {
    locked: bool,
    lang: String,
    secrets: Vec<Secret>,
    recent: Vec<String>,
}

/// Metadata only; values are fetched solely by `copy_secret` / `reveal_in_main`.
#[tauri::command]
pub fn lookup_index(state: State<DesktopState>) -> Result<LookupIndex> {
    let lang = commands::load_prefs(&state).lang;
    let locked = state.session.lock().map_err(|_| "会话不可用")?.locked;
    if locked {
        return Ok(LookupIndex {
            locked,
            lang,
            secrets: vec![],
            recent: vec![],
        });
    }
    Ok(LookupIndex {
        locked,
        lang,
        secrets: commands::list_secrets()?,
        recent: crate::recent::load(&state.data_root),
    })
}

#[tauri::command]
pub fn close_lookup(app: AppHandle) {
    hide(&app);
}

/// Reveal in the main window: the native sheet needs a regular titled window.
#[tauri::command]
pub fn reveal_in_main(app: AppHandle, reference: String, state: State<DesktopState>) -> Result<()> {
    commands::validate_reference(&reference)?;
    let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
    hide(&app);
    let _ = main.show();
    let _ = main.set_focus();
    let _ = app.emit_to("main", "focus-credential", reference.clone());
    commands::reveal_on(&app, &main, &reference, &state)
}
