use std::cmp::Ordering;
use std::io::Write;

use agmusic_plugin_api::PluginPermissions;

use super::install;
use super::package::*;
use super::types::{IndexEntry, InstalledRecord};
use super::updates::*;

fn zip_with(files: &[(&str, &str)]) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    for (name, body) in files {
        w.start_file(*name, opts).unwrap();
        w.write_all(body.as_bytes()).unwrap();
    }
    w.finish().unwrap().into_inner()
}

fn plugin_zip(id: &str, version: &str) -> Vec<u8> {
    let manifest = format!(
        r#"{{"id":"{id}","name":"T","version":"{version}","description":"d","author":"a",
        "capabilities":["lyrics"],"apiVersion":2,"entry":"main.js"}}"#
    );
    zip_with(&[("plugin.json", &manifest), ("main.js", "// js")])
}

fn tmp(name: &str) -> std::path::PathBuf {
    let p = std::env::temp_dir().join(format!("vstore-{name}-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&p).unwrap();
    p
}

fn entry(version: &str, perms: PluginPermissions) -> IndexEntry {
    IndexEntry {
        id: "p".into(),
        name: "P".into(),
        version: version.into(),
        description: String::new(),
        author: String::new(),
        capabilities: vec![],
        permissions: perms,
        min_app_version: None,
        download_url: "https://example.com/p.vplugin".into(),
        sha256: String::new(),
        signature: None,
        changelog: None,
    }
}

fn record(version: &str, perms: PluginPermissions) -> InstalledRecord {
    InstalledRecord {
        version: version.into(),
        repo_url: "r".into(),
        verified: true,
        permissions: perms,
        previous_version: None,
    }
}

#[test]
fn semver_compare() {
    assert_eq!(compare_versions("1.2.3", "1.2.4").unwrap(), Ordering::Less);
    assert_eq!(compare_versions("1.10.0", "1.9.9").unwrap(), Ordering::Greater);
    assert_eq!(compare_versions("v2.0.0", "2.0.0").unwrap(), Ordering::Equal);
    assert_eq!(compare_versions("1.0.0-beta.1", "1.0.0").unwrap(), Ordering::Less);
    assert!(compare_versions("nope", "1.0.0").is_err());
}

#[test]
fn hash_mismatch_rejected() {
    let data = plugin_zip("p", "1.0.0");
    assert!(verify_sha256(&data, &sha256_hex(&data)).is_ok());
    assert!(verify_sha256(&data, &"0".repeat(64)).is_err());
}

#[test]
fn zip_slip_rejected() {
    for name in ["../evil.txt", "a/../../evil.txt", "/etc/passwd", "a\\..\\b"] {
        assert!(safe_entry_path(name).is_err(), "{name}");
    }
    assert!(safe_entry_path("sub/dir/ok.js").is_ok());

    let evil = zip_with(&[("plugin.json", "{}"), ("../evil.txt", "x")]);
    let dest = tmp("slip");
    assert!(extract_package(&evil, &dest).is_err());
    assert!(!dest.parent().unwrap().join("evil.txt").exists());
    let _ = std::fs::remove_dir_all(&dest);
}

#[test]
fn official_requires_signature_third_party_unverified() {
    let data = b"data";
    assert!(check_trust_with(super::OFFICIAL_PUBKEY, true, None, data).is_err());
    assert!(check_trust_with(super::OFFICIAL_PUBKEY, true, Some("garbage"), data).is_err());
    assert_eq!(check_trust_with(super::OFFICIAL_PUBKEY, false, None, data).unwrap(), false);
}

#[test]
fn permission_increase_blocks_auto_update() {
    let base = PluginPermissions { network: vec!["a.com".into()], ..Default::default() };
    let rec = record("1.0.0", base.clone());

    // Same permissions: auto-applies when enabled, otherwise just available.
    assert_eq!(decide(&rec, &entry("1.1.0", base.clone()), true).unwrap(), Decision::AutoApply);
    assert_eq!(decide(&rec, &entry("1.1.0", base.clone()), false).unwrap(), Decision::Available);
    assert_eq!(decide(&rec, &entry("1.0.0", base.clone()), true).unwrap(), Decision::UpToDate);

    // New host or new flag: needs approval even with auto-update on.
    let more_net = PluginPermissions { network: vec!["a.com".into(), "b.com".into()], ..base.clone() };
    assert!(matches!(
        decide(&rec, &entry("1.1.0", more_net), true).unwrap(),
        Decision::NeedsApproval(a) if a == vec!["network:b.com".to_string()]
    ));
    let secrets = PluginPermissions { secrets: true, ..base.clone() };
    assert!(matches!(decide(&rec, &entry("1.1.0", secrets), true).unwrap(), Decision::NeedsApproval(_)));

    // Fewer permissions is fine.
    assert_eq!(
        decide(&rec, &entry("1.1.0", PluginPermissions::default()), true).unwrap(),
        Decision::AutoApply
    );
}

#[test]
fn stage_swap_and_rollback() {
    let root = tmp("swap");
    let (s1, _) = install::stage(&root, "p", "1.0.0", &plugin_zip("p", "1.0.0")).unwrap();
    install::swap_in(&root, "p", &s1).unwrap();
    let (s2, _) = install::stage(&root, "p", "2.0.0", &plugin_zip("p", "2.0.0")).unwrap();
    install::swap_in(&root, "p", &s2).unwrap();
    assert_eq!(install::read_manifest(&root, "p").unwrap().version, "2.0.0");
    install::rollback(&root, "p").unwrap();
    assert_eq!(install::read_manifest(&root, "p").unwrap().version, "1.0.0");
    // Mismatched manifest id is rejected and leaves no staging dir behind.
    assert!(install::stage(&root, "other", "1.0.0", &plugin_zip("p", "1.0.0")).is_err());
    assert!(std::fs::read_dir(&root)
        .unwrap()
        .flatten()
        .all(|e| !e.file_name().to_string_lossy().starts_with(".staging-other")));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn zip_entry_names_with_colon_rejected() {
    assert!(safe_entry_path("C:evil.js").is_err());
    assert!(safe_entry_path("dir/a:b").is_err());
    assert!(safe_entry_path("dir/ok.js").is_ok());
}

#[test]
fn install_requires_matching_permissions_and_same_repo() {
    use super::service::check_install_allowed;
    let declared = PluginPermissions { secrets: true, ..Default::default() };
    let e = entry("1.0.0", declared.clone());
    assert!(check_install_allowed(None, "https://a/", &e, &declared).is_ok());
    assert!(check_install_allowed(None, "https://a/", &e, &PluginPermissions::default()).is_err());
    let rec = InstalledRecord {
        version: "1.0.0".into(),
        repo_url: "https://a/".into(),
        verified: false,
        permissions: declared.clone(),
        previous_version: None,
    };
    assert!(check_install_allowed(Some(&rec), "https://a/", &e, &declared).is_ok());
    assert!(check_install_allowed(Some(&rec), "https://b/", &e, &declared).is_err());
}

#[test]
fn builtin_ids_are_refused_at_install() {
    use super::service::check_install_allowed;
    let perms = PluginPermissions::default();
    let root = tmp("reserved");
    for id in ["ytmusic", "lrclib", "mock", "local", "YTMusic", " LrcLib\u{a0}", "ytmusic."] {
        let mut e = entry("1.0.0", perms.clone());
        e.id = id.into();
        let err = check_install_allowed(None, "https://a/", &e, &perms).unwrap_err();
        assert!(err.to_string().contains("reserved for a built-in"), "{id}: {err}");
    }
    assert!(install::stage(&root, "YTMusic", "1.0.0", &plugin_zip("YTMusic", "1.0.0")).is_err());
    assert!(!install::is_reserved_id("ytmusic-extra"));
    let _ = std::fs::remove_dir_all(&root);
}

/// A third-party copy installed before ids were reserved must neither replace nor unload the
/// built-in, and stays on disk until the user removes it.
#[tokio::test]
async fn installed_copy_of_a_builtin_leaves_the_builtin_registered() {
    use crate::plugins::js::{load_installed_plugins, load_single_plugin, LoadOutcome};
    use std::sync::Arc;

    let root = tmp("shadow");
    for id in ["mock", "Mock"] {
        let dir = root.join(id);
        std::fs::create_dir_all(&dir).unwrap();
        let manifest = format!(
            r#"{{"id":"{id}","name":"N","version":"1.0.0","description":"d","author":"a","capabilities":["lyrics"],"entry":"index.js"}}"#
        );
        std::fs::write(dir.join("plugin.json"), manifest).unwrap();
        std::fs::write(dir.join("index.js"), "function getLyrics(t) { return null; }").unwrap();
    }

    let db = Arc::new(crate::core::Database::open_in_memory().unwrap());
    let host = Arc::new(crate::plugins::PluginHost::new(Arc::clone(&db)));
    host.register(Arc::new(agmusic_plugin_mock::MockPlugin::new().unwrap())).unwrap();
    let backend: Arc<dyn crate::plugins::js::HostBackend> = Arc::new(
        crate::plugins::js::AppHostBackend::new(
            Arc::clone(&db),
            None,
            tokio::runtime::Handle::current(),
        )
        .unwrap(),
    );
    let builtin_only = |step: &str| {
        let list = host.list_plugins().unwrap();
        assert_eq!(list.len(), 1, "{step}");
        assert!(list[0].manifest.entry.is_none(), "{step}: built-in was replaced");
    };

    let reports = load_installed_plugins(&host, &root, "0.1.0", Arc::clone(&backend));
    assert!(reports.iter().all(|r| matches!(&r.outcome, LoadOutcome::Skipped(why) if why.contains("reserved"))));
    builtin_only("startup");

    let err = load_single_plugin(&host, &root, "mock", "0.1.0", &backend).unwrap_err();
    assert!(err.contains("reserved"), "{err}");
    builtin_only("hot reload");
    assert!(root.join("mock").join("plugin.json").is_file());

    let svc = super::StoreService::new(db, root.clone(), "0.1.0")
        .unwrap()
        .with_live_host(Arc::clone(&host), backend);
    svc.uninstall("mock").await.unwrap();
    builtin_only("uninstall");
    assert!(!root.join("mock").exists());
    let _ = std::fs::remove_dir_all(&root);
}

/// Secrets, settings and tokens go on uninstall, and only then.
#[tokio::test]
async fn uninstall_removes_the_plugins_data_and_nothing_else() {
    use crate::core::{Database, MemorySecretStore, SecretStore};
    use crate::plugins::js::{AppHostBackend, HostBackend};
    use std::sync::Arc;

    let root = tmp("purge");
    let db = Arc::new(Database::open_in_memory().unwrap());
    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecretStore::new());
    let backend = AppHostBackend::new(db.clone(), Some(secrets.clone()), tokio::runtime::Handle::current()).unwrap();
    let oauth = Arc::new(crate::plugins::oauth::OAuthManager::new(db.clone(), secrets.clone()).unwrap());

    let (staging, _) = install::stage(&root, "p", "1.0.0", &plugin_zip("p", "1.0.0")).unwrap();
    install::swap_in(&root, "p", &staging).unwrap();
    for id in ["p", "p.other"] {
        backend.set_secret(id, "token", "t").unwrap();
        db.set_setting(&format!("plugin:{id}:clientId"), "c").unwrap();
        secrets.set_secret(&format!("oauth:{id}:refresh_token"), "r").unwrap();
    }
    secrets.set_secret("ytmusic_cookie", "y").unwrap();

    // An update swaps the directory and keeps everything.
    let (staging, _) = install::stage(&root, "p", "2.0.0", &plugin_zip("p", "2.0.0")).unwrap();
    install::swap_in(&root, "p", &staging).unwrap();
    assert!(secrets.has_secret("plugin:p:token").unwrap());

    let svc = super::StoreService::new(db.clone(), root.clone(), "0.1.0")
        .unwrap()
        .with_plugin_secrets(secrets.clone(), oauth);
    svc.uninstall("p").await.unwrap();

    assert!(!secrets.has_secret("plugin:p:token").unwrap());
    assert!(!secrets.has_secret("oauth:p:refresh_token").unwrap());
    assert_eq!(db.get_setting("plugin:p:clientId").unwrap(), None);
    assert!(secrets.has_secret("plugin:p.other:token").unwrap());
    assert!(secrets.has_secret("oauth:p.other:refresh_token").unwrap());
    assert!(secrets.has_secret("ytmusic_cookie").unwrap());
    assert_eq!(db.get_setting("plugin:p.other:clientId").unwrap().as_deref(), Some("c"));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn update_that_adds_capabilities_or_changes_oauth_needs_approval() {
    use super::service::Outcome;
    use std::sync::Arc;

    let root = tmp("changes");
    let db = Arc::new(crate::core::Database::open_in_memory().unwrap());
    let svc = super::StoreService::new(db, root.clone(), "0.1.0").unwrap();
    let perms = PluginPermissions { network: vec!["a.example".into()], secrets: true, ..Default::default() };
    let apply = |version: &str, caps: &str, token_path: &str, approved: &[String]| {
        let manifest = format!(
            r#"{{"id":"p","name":"T","version":"{version}","description":"d","author":"a",
            "capabilities":[{caps}],"apiVersion":3,"entry":"main.js",
            "permissions":{{"network":["a.example"],"secrets":true}},
            "settings":[{{"key":"clientId","label":"c","kind":"string"}}],
            "oauth":{{"authorizeUrl":"https://a.example/auth","tokenUrl":"https://a.example/{token_path}","scopes":["read"]}}}}"#
        );
        let data = zip_with(&[("plugin.json", &manifest), ("main.js", "// js")]);
        let mut e = entry(version, perms.clone());
        e.sha256 = sha256_hex(&data);
        svc.apply_package(&e, "https://third.example/index.json", &data, approved).unwrap()
    };
    let version = || install::read_manifest(&root, "p").unwrap().version;

    // A new install was approved by its permissions dialog.
    assert!(matches!(apply("1.0.0", r#""lyrics""#, "token", &[]), Outcome::Installed(_)));
    assert!(matches!(apply("1.1.0", r#""lyrics""#, "token", &[]), Outcome::Installed(_)));

    let Outcome::NeedsApproval(changes) = apply("2.0.0", r#""lyrics","scrobbler""#, "token2", &[]) else {
        panic!("applied without asking");
    };
    assert_eq!(changes, ["capability:scrobbler", "oauth.tokenUrl:https://a.example/token2"]);
    assert_eq!(version(), "1.1.0");
    // Approving one set of changes does not cover another.
    assert!(matches!(apply("2.0.0", r#""lyrics","scrobbler""#, "token3", &changes), Outcome::NeedsApproval(_)));
    assert!(matches!(apply("2.0.0", r#""lyrics","scrobbler""#, "token2", &changes), Outcome::Installed(_)));
    assert_eq!(version(), "2.0.0");
    assert!(std::fs::read_dir(&root).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with(".staging")));
    let _ = std::fs::remove_dir_all(&root);
}
