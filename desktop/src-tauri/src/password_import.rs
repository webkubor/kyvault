use crate::commands::{active, vault, DesktopState};
use kyvault::analytics::{FailureReason, Feature};
use kyvault::store::PasswordImport;
use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult};
use std::io::Read;
use tauri::{State, Url};
use zeroize::Zeroizing;

const LIMIT: u64 = 16 * 1024 * 1024;
const FORMAT: &str = "请使用 Chrome 或 Apple「密码」导出的原始 UTF-8 CSV 文件";
const STORE_ERROR: &str = "无法导入，请检查本地密码库和目录权限";

#[derive(serde::Serialize, Default)]
pub struct Counts {
    imported: usize,
    skipped: usize,
    invalid: usize,
}

struct Login {
    platform: String,
    name: String,
    account: String,
    password: Zeroizing<String>,
}

impl Login {
    fn parse(source: &str, url: &str, account: &str, password: &str) -> Option<Self> {
        if password.is_empty()
            || password.len() > 65536
            || account.len() > 1024
            || account.chars().any(char::is_control)
        {
            return None;
        }
        let site = Url::parse(url).ok()?;
        if !matches!(site.scheme(), "http" | "https")
            || !site.has_host()
            || site.password().is_some()
            || !site.username().is_empty()
        {
            return None;
        }
        let platform = &site[url::Position::BeforeHost..url::Position::AfterPort];
        let digest = kyvault::model::sha256_hex(&format!("{platform}\0{account}"));
        let name = format!("{source}-{}", &digest[..16]);
        if platform.starts_with('_')
            || platform.chars().any(char::is_control)
            || crate::commands::validate_reference(&format!("secret://{platform}/{name}")).is_err()
        {
            return None;
        }
        Some(Self {
            platform: platform.into(),
            name,
            account: account.into(),
            password: Zeroizing::new(password.to_owned()),
        })
    }

    fn row(&self) -> PasswordImport<'_> {
        PasswordImport {
            platform: &self.platform,
            name: &self.name,
            account: &self.account,
            password: &self.password,
        }
    }
}

fn parse_csv(bytes: &[u8]) -> Result<(Vec<Login>, usize), String> {
    let mut csv = csv::Reader::from_reader(bytes);
    let headers = csv.headers().map_err(|_| FORMAT)?;
    let column = |label: &str| {
        let mut found = headers
            .iter()
            .enumerate()
            .filter(|(_, h)| h.trim().eq_ignore_ascii_case(label));
        let (index, _) = found.next()?;
        found.next().is_none().then_some(index)
    };
    let source = match (column("name"), column("title")) {
        (Some(_), None) => "chrome",
        (None, Some(_)) => "apple",
        _ => return Err(FORMAT.into()),
    };
    let url = column("url").ok_or(FORMAT)?;
    let user = column("username").ok_or(FORMAT)?;
    let pass = column("password").ok_or(FORMAT)?;
    let mut logins = Vec::new();
    let mut invalid = 0;
    for (index, record) in csv.records().enumerate() {
        if index >= 50000 {
            return Err(String::from("每次最多导入 5 万条记录"));
        }
        let record = record.map_err(|_| FORMAT)?;
        if let Some(login) = Login::parse(source, &record[url], &record[user], &record[pass]) {
            logins.push(login);
        } else {
            invalid += 1;
        }
    }
    if logins.is_empty() && invalid == 0 {
        return Err("文件里没有密码记录".into());
    }
    Ok((logins, invalid))
}

fn classify_import_error(err: &str) -> FailureReason {
    if err.contains("内容已隐藏") || err.contains("仅限主窗口") || err.contains("会话不可用")
    {
        FailureReason::Auth
    } else if err.contains("16 MB") || err.contains("5 万") {
        FailureReason::Quota
    } else if err.contains("CSV") || err.contains("没有密码记录") {
        FailureReason::InvalidInput
    } else if err.contains("无法读取") || err.contains("无法导入") || err.contains("密钥库")
    {
        FailureReason::Storage
    } else {
        FailureReason::Unknown
    }
}

#[tauri::command]
pub async fn import_passwords(
    window: tauri::WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<Option<Counts>, String> {
    let outcome = (|| -> Result<Option<Counts>, String> {
        if window.label() != "main" {
            return Err("仅限主窗口".into());
        }
        drop(active(&state)?);
        let Some(path) = FileDialog::new()
            .set_title("选择 Chrome 或 Apple 密码导出的 CSV")
            .add_filter("CSV", &["csv"])
            .pick_file()
        else {
            return Ok(None);
        };
        if !path.is_file() {
            return Err(FORMAT.into());
        }
        let mut bytes = Zeroizing::new(Vec::new());
        std::fs::File::open(path)
            .and_then(|file| file.take(LIMIT + 1).read_to_end(&mut bytes))
            .map_err(|_| "无法读取密码文件")?;
        if bytes.len() as u64 > LIMIT {
            return Err("请选择不超过 16 MB 的密码文件".into());
        }
        let (logins, invalid) = parse_csv(&bytes)?;
        drop(bytes);
        let rows: Vec<_> = logins.iter().map(Login::row).collect();
        let store = vault()?;
        let pending = {
            let _session = active(&state)?;
            store.load_meta().map_err(|_| STORE_ERROR)?;
            store.new_passwords(&rows).map_err(|_| STORE_ERROR)?
        };
        let mut counts = Counts {
            imported: 0,
            skipped: rows.len() - pending.len(),
            invalid,
        };
        if pending.is_empty() {
            return Ok(Some(counts));
        }
        let confirmed = MessageDialog::new().set_title("导入网站密码")
            .set_description(format!(
                "新增 {} 条，跳过重复 {} 条、无效 {} 条。同一网站和账号只保留首条，已有密码不变。\n\n密码加密保存。域名和账号以明文保存在 Ky 元数据中，能读取密码库文件的人可见，启用同步后也可能一起同步。备注和验证码不导入。\n\n导入后请删除明文 CSV 文件并清空废纸篓。",
                pending.len(), counts.skipped, invalid))
            .set_buttons(MessageButtons::OkCancelCustom("导入".into(),"取消".into())).show();
        if confirmed != MessageDialogResult::Custom("导入".into())
            && confirmed != MessageDialogResult::Ok
        {
            return Ok(None);
        }
        let _session = active(&state)?;
        counts.imported = store.import_passwords(&pending).map_err(|_| STORE_ERROR)?;
        counts.skipped = rows.len() - counts.imported;
        Ok(Some(counts))
    })();
    match &outcome {
        Ok(Some(_)) => state.record_feature_used(Feature::PasswordImport),
        Ok(None) => {}
        Err(err) => {
            state.record_feature_failed(Feature::PasswordImport, classify_import_error(err))
        }
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chrome_apple_merge_is_additive() {
        let dir = tempfile::tempdir().unwrap();
        let store = kyvault::store::Store::new(dir.path());
        let (chrome,invalid) = parse_csv("\u{feff}name,url,username,password,note\r\nExample,https://EXAMPLE.test/a?ignored=1,user,\" abc,123 \",\"two\nlines\"\r\nEmpty,https://example.test/,,,\r\n".as_bytes()).unwrap();
        assert_eq!(invalid, 1);
        assert_eq!(chrome[0].platform, "example.test");
        let (apple,_) = parse_csv(b"Title,URL,Username,Password,Notes,OTPAuth\nA,https://example.test,user,other,,\nA,https://example.test,second,fixture,,\n").unwrap();
        let rows: Vec<_> = chrome.iter().chain(&apple).map(Login::row).collect();
        assert_eq!(store.new_passwords(&rows).unwrap().len(), 2);
        assert_eq!(store.import_passwords(&rows).unwrap(), 2);
        assert_eq!(store.import_passwords(&rows).unwrap(), 0);
        let reference = format!("secret://example.test/{}", chrome[0].name);
        assert!(store.get_secret(&reference).unwrap().as_deref() == Some(" abc,123 "));
        let meta = store.load_meta().unwrap();
        assert!(meta
            .values()
            .all(|v| v["kind"] == "Password" && v.get("last4").is_none()));
        assert!(!store.load().unwrap().to_string().contains("abc,123"));
    }

    #[test]
    fn preserves_edits_made_after_preview() {
        let dir = tempfile::tempdir().unwrap();
        let store = kyvault::store::Store::new(dir.path());
        let login = Login::parse("chrome", "https://site.test", "user", "fixture").unwrap();
        let pending = store.new_passwords(&[login.row()]).unwrap();
        assert_eq!(pending.len(), 1);
        store.prepare_desktop_key().unwrap();
        store
            .set_secret_with_meta(
                "secret://site.test/work",
                "newer",
                Some("Password"),
                Some("user"),
            )
            .unwrap();
        assert_eq!(store.import_passwords(&pending).unwrap(), 0);
        assert_eq!(store.list_secrets().unwrap().len(), 1);
        assert!(
            store
                .get_secret("secret://site.test/work")
                .unwrap()
                .as_deref()
                == Some("newer")
        );
    }

    #[test]
    fn rejects_ambiguous_headers_and_bad_rows() {
        for input in [
            "name,url,password,password\na,b,c,d",
            "name,url,username,password\na,b,c,d,e",
        ] {
            assert!(matches!(parse_csv(input.as_bytes()),Err(e) if e==FORMAT));
        }
    }
}
