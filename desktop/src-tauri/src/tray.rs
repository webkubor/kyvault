//! Direct clipboard and credential actions. Sensitive previews never contain values.

use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIcon,
    AppHandle, Emitter, Manager,
};

use crate::commands::{self, DesktopState};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

/// The most recent entries surfaced in the menu bar.
const MENU_RECENT_MAX: usize = 8;

/// Truncate and collapse whitespace into a single-line, menu-friendly label.
fn label_of(text: &str) -> String {
    let line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let line = line.trim();
    let mut out = String::new();
    for ch in line.chars() {
        if ch.is_control() {
            out.push(' ');
        } else {
            out.push(ch);
        }
        if out.chars().count() >= 40 {
            out.push('…');
            break;
        }
    }
    if out.is_empty() {
        "(空白)".to_string()
    } else {
        out
    }
}

/// A planned menu row, resolved before any native object is created.
///
/// Keeping the decision pure makes the menu-bar content (lookup first, recent
/// clipboard items, and credentials) verifiable without a live UI session.
#[derive(Debug, PartialEq, Eq)]
pub enum PlanItem {
    Action {
        id: String,
        label: String,
    },
    Shortcut {
        id: String,
        label: String,
        accelerator: String,
    },
    Separator,
    Header {
        label: String,
    },
    Recent {
        id: String,
        label: String,
    },
    Credential {
        id: String,
        label: String,
    },
}

/// Recently used credentials shown in the menu (titles only, never values).
const MENU_CREDENTIALS_MAX: usize = 5;

/// Build the full menu plan for the current session state.
///
/// `credentials` are `(reference, human label)` pairs, newest first.
pub fn plan(
    monitoring: bool,
    zh: bool,
    entries: &[(u64, String)],
    credentials: &[(String, String)],
) -> Vec<PlanItem> {
    let pick = |a: &str, b: &str| if zh { a } else { b }.to_string();
    let mut items = vec![PlanItem::Shortcut {
        id: "lookup".into(),
        label: pick("查找密码…", "Find a Password…"),
        accelerator: crate::lookup::SHORTCUT.into(),
    }];
    items.push(PlanItem::Separator);
    if entries.is_empty() {
        items.push(PlanItem::Header {
            label: if monitoring {
                pick("暂无复制记录", "No Recent Copies")
            } else {
                pick("剪贴板记录已暂停", "Clipboard Capture Paused")
            },
        });
    } else {
        items.push(PlanItem::Header {
            label: pick("最近复制 · 点击复制", "Recent Copies · Click to Copy"),
        });
        items.extend(
            entries
                .iter()
                .take(MENU_RECENT_MAX)
                .map(|(id, text)| PlanItem::Recent {
                    id: format!("recent:{id}"),
                    label: label_of(text),
                }),
        );
    }
    if !credentials.is_empty() {
        items.push(PlanItem::Separator);
        items.push(PlanItem::Header {
            label: pick("最近使用的密码", "Recently Used"),
        });
        items.extend(
            credentials
                .iter()
                .take(MENU_CREDENTIALS_MAX)
                .map(|(reference, label)| PlanItem::Credential {
                    id: format!("cred:{reference}"),
                    label: label.clone(),
                }),
        );
    }
    items.push(PlanItem::Separator);
    items.push(PlanItem::Action {
        id: "open".into(),
        label: pick("打开 Ky", "Open Ky"),
    });

    items.push(PlanItem::Action {
        id: "toggle-monitor".into(),
        label: if monitoring {
            pick("停止记录剪贴板", "Stop Capturing Clipboard")
        } else {
            pick("记录剪贴板", "Capture Clipboard")
        },
    });
    items.push(PlanItem::Separator);
    items.push(PlanItem::Action {
        id: "lock".into(),
        label: pick("隐藏敏感内容", "Hide Sensitive Content"),
    });
    items.push(PlanItem::Action {
        id: "quit".into(),
        label: pick("退出 Ky", "Quit Ky"),
    });
    items
}

fn preview(entry: kyvault::desktop::HistoryEntry, zh: bool) -> (u64, String) {
    let label = if let Some(image) = entry.image {
        let name = if zh { "图片" } else { "Image" };
        format!("{name} · {} × {}", image.width, image.height)
    } else if entry.redacted || kyvault::secret_guard::detect(&entry.text).is_some() {
        if zh {
            "敏感内容"
        } else {
            "Sensitive Content"
        }
        .into()
    } else {
        entry.text
    };
    (entry.id, label)
}

fn prefs(app: &AppHandle) -> commands::Prefs {
    let state = app.state::<DesktopState>();
    commands::load_prefs(&state)
}

/// Rebuild the menu bar menu.
///
/// Native menu objects must be created and swapped on the main thread; the
/// clipboard worker thread therefore asks the event loop to do it.
pub fn refresh(app: &AppHandle) -> Result<()> {
    let handle = app.clone();
    let _ = handle.clone().run_on_main_thread(move || {
        if let Err(err) = refresh_now(&handle) {
            eprintln!("Ky: menu refresh failed: {err}");
        }
    });
    Ok(())
}

/// Recent references resolved to labels; deleted ones drop out.
fn recent_credentials(state: &DesktopState, zh: bool) -> Vec<(String, String)> {
    let refs = crate::recent::load(&state.data_root);
    if refs.is_empty() {
        return vec![];
    }
    let Ok(secrets) = commands::list_secrets() else {
        return vec![];
    };
    refs.into_iter()
        .filter_map(|reference| {
            let meta = secrets.iter().find(|s| s.reference == reference)?;
            let label = crate::recent::credential_label(&meta.platform, &meta.name, &meta.kind, zh);
            Some((reference, label))
        })
        .collect()
}

type Item = Box<dyn tauri::menu::IsMenuItem<tauri::Wry>>;

fn native(app: &AppHandle, plan: &[PlanItem]) -> Result<Vec<Item>> {
    let mut out: Vec<Item> = Vec::new();
    for entry in plan {
        out.push(match entry {
            PlanItem::Action { id, label }
            | PlanItem::Recent { id, label }
            | PlanItem::Credential { id, label } => Box::new(MenuItem::with_id(
                app,
                id.as_str(),
                label.as_str(),
                true,
                None::<&str>,
            )?),
            PlanItem::Shortcut {
                id,
                label,
                accelerator,
            } => Box::new(MenuItem::with_id(
                app,
                id.as_str(),
                label.as_str(),
                true,
                Some(accelerator.as_str()),
            )?),
            PlanItem::Header { label } => Box::new(MenuItem::with_id(
                app,
                "__header__",
                label.as_str(),
                false,
                None::<&str>,
            )?),
            PlanItem::Separator => Box::new(PredefinedMenuItem::separator(app)?),
        });
    }
    Ok(out)
}

fn refresh_now(app: &AppHandle) -> Result<()> {
    let state = app.state::<DesktopState>();
    let prefs = commands::load_prefs(&state);
    let zh = prefs.lang == "zh-CN";
    let monitoring = state.session.lock().map(|s| s.monitoring).unwrap_or(false);

    let entries: Vec<(u64, String)> = state
        .history
        .list()
        .unwrap_or_default()
        .into_iter()
        .take(MENU_RECENT_MAX)
        .map(|entry| preview(entry, zh))
        .collect();
    let credentials = recent_credentials(&state, zh);
    let plan = plan(monitoring, zh, &entries, &credentials);
    let owned = native(app, &plan)?;
    let items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        owned.iter().map(|b| b.as_ref()).collect();
    let menu = Menu::with_items(app, &items)?;
    let tray: tauri::State<'_, Mutex<TrayIcon>> = app.state();
    if let Ok(tray) = tray.lock() {
        tray.set_menu(Some(menu))?;
    }
    Ok(())
}

/// Copy a recently used credential; a covered workspace opens the lookup panel
/// so the owner unlocks first.
fn copy_credential(app: &AppHandle, reference: &str) {
    let state = app.state::<DesktopState>();
    let locked = state.session.lock().map(|s| s.locked).unwrap_or(true);
    if locked || commands::copy_secret_now(app, &state, reference).is_err() {
        let zh = commands::load_prefs(&state).lang == "zh-CN";
        let query = recent_credentials(&state, zh)
            .into_iter()
            .find(|(r, _)| r == reference)
            .and_then(|(_, label)| label.split(" · ").next().map(str::to_string));
        crate::lookup::show(app, query);
    }
}

/// Handle a tray menu click without plumbing into the main closure.
pub fn on_menu_event(app: &AppHandle, id: &str) {
    match id {
        "lookup" => crate::lookup::show(app, None),
        "open" => crate::show(app),
        "toggle-monitor" => {
            let state = app.state::<DesktopState>();
            let enabled = if let Ok(mut s) = state.session.lock() {
                s.monitoring = !s.monitoring;
                s.monitoring
            } else {
                return;
            };
            let _ = commands::save_prefs(
                &state,
                &commands::Prefs {
                    monitoring: enabled,
                    ..prefs(app)
                },
            );
            let _ = refresh(app);
            let _ = app.emit("tray-refresh", ());
        }
        "lock" => {
            let _ = commands::lock(app);
            let _ = refresh(app);
        }
        "quit" => app.exit(0),
        _ => {
            if let Some(reference) = id.strip_prefix("cred:") {
                copy_credential(app, reference);
            } else if let Some(rest) = id.strip_prefix("recent:") {
                if let Ok(id) = rest.parse::<u64>() {
                    if let Err(message) = commands::copy_from_tray(id, &app.state::<DesktopState>())
                    {
                        let _ = refresh(app);
                        let _ = rfd::MessageDialog::new()
                            .set_title("Ky")
                            .set_description(message)
                            .show();
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{label_of, plan, PlanItem};

    #[test]
    fn label_uses_the_first_non_empty_line() {
        assert_eq!(label_of("\n\n  hello world  \nsecond"), "hello world");
    }

    #[test]
    fn label_replaces_control_characters() {
        // Only the first non-empty line is shown, so the trailing line is dropped.
        assert_eq!(label_of("a\tb\nc"), "a b");
    }

    #[test]
    fn label_truncates_long_text() {
        let label = label_of(&"x".repeat(80));
        assert_eq!(
            label.chars().count(),
            41,
            "long labels are cut with an ellipsis"
        );
        assert!(label.ends_with('…'));
    }

    #[test]
    fn label_marks_blank_entries() {
        assert_eq!(label_of("   \n\t"), "(空白)");
    }

    fn labels(items: &[PlanItem]) -> Vec<String> {
        let mut out = vec![];
        for item in items {
            match item {
                PlanItem::Action { label, .. }
                | PlanItem::Shortcut { label, .. }
                | PlanItem::Header { label }
                | PlanItem::Recent { label, .. }
                | PlanItem::Credential { label, .. } => out.push(label.clone()),
                PlanItem::Separator => out.push("---".into()),
            }
        }
        out
    }

    #[test]
    fn plan_shows_direct_copy_before_credentials() {
        let creds = vec![(
            "secret://alipay/password".to_string(),
            "支付宝 · 登录密码".to_string(),
        )];
        let items = plan(true, true, &[(7, "菜单栏测试".to_string())], &creds);
        assert_eq!(
            labels(&items),
            vec![
                "查找密码…",
                "---",
                "最近复制 · 点击复制",
                "菜单栏测试",
                "---",
                "最近使用的密码",
                "支付宝 · 登录密码",
                "---",
                "打开 Ky",
                "停止记录剪贴板",
                "---",
                "隐藏敏感内容",
                "退出 Ky",
            ]
        );
        assert!(matches!(
            &items[0],
            PlanItem::Shortcut { id, accelerator, .. } if id == "lookup" && accelerator == crate::lookup::SHORTCUT
        ));
        assert!(items.iter().any(|i| matches!(
            i,
            PlanItem::Credential { id, .. } if id == "cred:secret://alipay/password"
        )));
    }

    #[test]
    fn plan_localizes_to_english_and_handles_empty_lists() {
        let items = plan(false, false, &[], &[]);
        assert_eq!(
            labels(&items),
            vec![
                "Find a Password…",
                "---",
                "Clipboard Capture Paused",
                "---",
                "Open Ky",
                "Capture Clipboard",
                "---",
                "Hide Sensitive Content",
                "Quit Ky",
            ]
        );
    }

    #[test]
    fn image_and_sensitive_previews_do_not_show_original_text() {
        let mut entry = kyvault::desktop::HistoryEntry {
            id: 12,
            created_at: 0,
            text: "fixture".into(),
            redacted: true,
            name: None,
            version: None,
            source: None,
            image: None,
        };
        assert_eq!(super::preview(entry.clone(), true), (12, "敏感内容".into()));
        entry.redacted = false;
        entry.image = Some(kyvault::desktop::ImageMeta {
            width: 640,
            height: 480,
            png_len: 100,
        });
        assert_eq!(
            super::preview(entry, false),
            (12, "Image · 640 × 480".into())
        );
    }

    #[test]
    fn plan_keeps_recent_history_while_covered() {
        let items = plan(true, true, &[(3, "secret-ish".to_string())], &[]);
        let joined = labels(&items).join("\n");
        assert!(
            joined.contains("secret-ish"),
            "the tray is user-initiated; the screen cover must not hide recent entries"
        );
    }

    #[test]
    fn plan_caps_recent_entries_and_credentials() {
        let entries: Vec<(u64, String)> = (0..20).map(|i| (i, format!("item {i}"))).collect();
        let creds: Vec<(String, String)> = (0..9)
            .map(|i| (format!("secret://demo/{i}"), format!("Demo {i}")))
            .collect();
        let items = plan(true, true, &entries, &creds);
        assert!(
            matches!(&items[3], PlanItem::Recent { id, label } if id == "recent:0" && label == "item 0")
        );
        let recent = items
            .iter()
            .filter(|i| matches!(i, PlanItem::Recent { .. }))
            .count();
        assert_eq!(recent, super::MENU_RECENT_MAX);
        let shown = items
            .iter()
            .filter(|i| matches!(i, PlanItem::Credential { .. }))
            .count();
        assert_eq!(shown, super::MENU_CREDENTIALS_MAX);
    }
}
