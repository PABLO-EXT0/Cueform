//! Offline equivalent of tauri-plugin-updater 2.14.1's old-client verification.
//! Uses the exact minisign-verify version locked by historic .18/.71 clients.
//! No signing materials, network requests, process launch or installation.
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn verify(data: &[u8], encoded: &str, key: &str, version: &str) -> Result<(), String> {
    let key_text = String::from_utf8(STANDARD.decode(key).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let signature_text =
        String::from_utf8(STANDARD.decode(encoded.trim()).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let key = PublicKey::decode(&key_text).map_err(|e| e.to_string())?;
    let signature = Signature::decode(&signature_text).map_err(|e| e.to_string())?;
    // Same allow-legacy argument and authenticated trusted-comment handling as
    // historical tauri-plugin-updater::verify_signature, under MIT/Apache-2.0.
    key.verify(data, &signature, true)
        .map_err(|e| e.to_string())?;
    let signed = signature
        .trusted_comment()
        .split('\t')
        .find_map(|f| f.strip_prefix("version:"));
    // Newly built assets must include a signed version, even though old clients
    // also permit older signatures lacking it by default.
    let signed = signed.ok_or("new artifact lacks a signed version")?;
    let signed =
        semver::Version::parse(signed.trim_start_matches('v')).map_err(|e| e.to_string())?;
    let announced =
        semver::Version::parse(version.trim_start_matches('v')).map_err(|e| e.to_string())?;
    if signed != announced {
        return Err("authenticated version does not match manifest version".into());
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    assert_eq!(
        args.len(),
        5,
        "usage: verifier ARTIFACT SIGNATURE HISTORIC_CONFIG VERSION"
    );
    let bytes = fs::read(&args[1]).expect("read artifact");
    assert!(
        bytes.starts_with(b"MZ"),
        "legacy Windows entry must be a raw PE executable, not a ZIP/APK"
    );
    let signature = fs::read_to_string(&args[2]).expect("read detached updater signature");
    let config: serde_json::Value =
        serde_json::from_slice(&fs::read(&args[3]).expect("read historical config"))
            .expect("parse historical config");
    assert_eq!(
        config["identifier"], "com.agmusic.app",
        "wrong historic installation identity"
    );
    let key = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .expect("historic public key");
    verify(&bytes, &signature, key, &args[4])
        .expect("historical client signature/version verification failed");
    let mut tampered = bytes.clone();
    let last = tampered.len() - 1;
    tampered[last] ^= 1;
    assert!(
        verify(&tampered, &signature, key, &args[4]).is_err(),
        "tampered bytes must be rejected"
    );
    assert!(
        verify(&bytes, &signature, key, "999.0.0").is_err(),
        "manifest/signature version mismatch must be rejected"
    );
    println!("Historical verifier accepted exact raw EXE and signed version; tamper and version-mismatch checks rejected.");
}
