//! Only reset a single existing decision, never edit macOS privacy databases.
#[cfg(any(target_os = "macos", test))]
fn label(bundle: &str, service: &str) -> Option<&'static str> {
    if bundle.len() > 255
        || !bundle.contains('.')
        || !bundle.split('.').all(|part| {
            !part.is_empty() && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        || !bundle.as_bytes()[0].is_ascii_alphanumeric()
    {
        return None;
    }
    Some(match service {
        "Microphone" => "麦克风",
        "Camera" => "摄像头",
        "ScreenCapture" => "屏幕录制",
        "Accessibility" => "辅助功能",
        "ListenEvent" => "输入监控",
        "AppleEvents" => "自动化（影响此应用控制的所有目标）",
        "SystemPolicyAllFiles" => "完全磁盘访问权限",
        "SystemPolicyDesktopFolder" => "桌面文件夹",
        "SystemPolicyDocumentsFolder" => "文稿文件夹",
        "SystemPolicyDownloadsFolder" => "下载文件夹",
        "Photos" => "照片",
        "Calendar" => "日历",
        "AddressBook" => "通讯录",
        "SpeechRecognition" => "语音识别",
        _ => return None,
    })
}

#[tauri::command]
pub(crate) async fn reset_app_permission(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::commands::DesktopState>,
    bundle: String,
    service: String,
) -> Result<bool, &'static str> {
    if window.label() != "main" {
        return Err("main only");
    }
    #[cfg(target_os = "macos")]
    {
        use crate::app_access::has_decision;
        use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
        drop(crate::commands::active(&state).map_err(|_| "locked")?);
        let name = label(&bundle, &service).ok_or("unsupported permission")?;
        if !has_decision(&bundle, &service) {
            return Err("missing decision");
        }
        let en = crate::commands::load_prefs(&state).lang == "en";
        let title = if en {
            "Reset permission?"
        } else {
            "重置这项权限？"
        };
        let message = if en {
            let scope = if service == "AppleEvents" {
                " (all automation targets)"
            } else {
                ""
            };
            format!("{bundle}\n{service}{scope}\n\nThis clears the current decision. The app may ask again when it next requests access.")
        } else {
            format!("{bundle}\n{name}\n\n将清除这项权限的允许或拒绝记录。应用下次访问时可能再次请求授权。")
        };
        let ok = if en { "Reset" } else { "重置" };
        let cancel = if en { "Cancel" } else { "取消" };
        let result = MessageDialog::new()
            .set_title(title)
            .set_description(message)
            .set_buttons(MessageButtons::OkCancelCustom(ok.into(), cancel.into()))
            .show();
        if result != MessageDialogResult::Custom(ok.into()) && result != MessageDialogResult::Ok {
            return Ok(false);
        }
        drop(crate::commands::active(&state).map_err(|_| "locked")?);
        if !has_decision(&bundle, &service) {
            return Err("missing decision");
        }
        let done = std::process::Command::new("/usr/bin/tccutil")
            .args(["reset", &service, &bundle])
            .output()
            .is_ok_and(|o| o.status.success());
        if done {
            Ok(true)
        } else {
            Err("reset failed")
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (bundle, service, state);
        Err("macOS only")
    }
}

#[cfg(test)]
mod tests {
    use super::label;

    #[test]
    fn no_global_reset_or_path_targets() {
        assert_eq!(label("com.example.app", "Microphone"), Some("麦克风"));
        for invalid in [
            "",
            "All",
            ".",
            "-flag.app",
            "com..app",
            "path:123",
            "/tmp/test.app",
        ] {
            assert!(label(invalid, "Camera").is_none());
        }
        assert!(label("com.example.app", "All").is_none());
        assert!(label("com.example.app", "Unknown").is_none());
    }
}
