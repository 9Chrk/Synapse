//! Tests de `update` : signature, versions, manifeste, liste blanche, audit.

use super::*;

/// Paire de clés et signature générées à la volée (format texte minisign).
fn signed(data: &[u8]) -> (String, String) {
    let kp = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
    let pk = kp.pk.to_box().unwrap().into_string();
    let sig = minisign::sign(Some(&kp.pk), &kp.sk, data, None, None).unwrap().into_string();
    (pk, sig)
}

#[test]
fn signature_is_required_and_checked_in_text_or_base64_form() {
    let data = b"installer bytes";
    let (pk, sig) = signed(data);
    verify_signature(&pk, &sig, data).unwrap();
    let b64 = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
    verify_signature(&b64(&pk), &b64(&sig), data).unwrap();
    assert!(verify_signature(&pk, &sig, b"tampered").is_err());
    let (other_pk, _) = signed(data);
    assert!(verify_signature(&other_pk, &sig, data).is_err());
    assert!(verify_signature(&pk, "garbage", data).is_err());
}

/// L'offre complète doit être authentifiée avant que le moteur ne l'interprète.
#[test]
fn authenticated_manifest_covers_version_and_links() {
    let text = r#"{"version":"1.0.1","platforms":{"linux-x86_64":{"url":"https://github.com/exemple","signature":"abc"}}}"#;
    let (public, signature) = signed(text.as_bytes());
    let verify = |data: &str| verified_manifest(data.as_bytes(), signature.as_bytes(), &public);
    assert_eq!(verify(text).unwrap().version, "1.0.1");
    assert!(verify(&text.replace("1.0.1", "1.0.2")).is_err());
    assert!(verify(&text.replace("exemple", "autre")).is_err());
    assert!(verified_manifest(text.as_bytes(), b"", &public).is_err());
    assert!(verified_manifest(text.as_bytes(), &[0xff], &public).is_err());
}

#[test]
fn versions_compare_numerically() {
    assert!(is_newer("0.1.0", "0.2.0"));
    assert!(is_newer("0.9.9", "v1.0.0"));
    assert!(is_newer("1.0.0", "1.0.10"));
    assert!(!is_newer("1.0.0", "1.0.0"));
    assert!(!is_newer("1.2.0", "1.1.9"));
    assert!(!is_newer("1.0.0", "garbage"));
}

#[test]
fn manifest_is_parsed_strictly_and_described() {
    let json = format!(
        r#"{{"version":"9.0.0","notes":"Corrections","pub_date":"2026-12-01T00:00:00Z","platforms":{{"{}":{{"url":"https://github.com/9Chrk/synapse/releases/download/v9/Synapse.dmg","signature":"x"}}}}}}"#,
        platform_key()
    );
    let m = parse_manifest(&json).unwrap();
    let (pk, _) = signed(b"");
    let info = describe("0.1.0", &m, &pk);
    assert!(info.available && info.can_install, "{info:?}");
    assert!(!describe("0.1.0", &m, "# clé à générer\n").can_install);
    assert!(!describe("9.0.0", &m, &pk).available);
    assert!(parse_manifest(r#"{"version":"x","platforms":{}}"#).is_err());
    assert!(parse_manifest("not json").is_err());
}

#[test]
fn only_https_github_hosts_are_allowed() {
    assert!(check_update_url(MANIFEST_URL).is_ok());
    assert!(check_update_url("https://objects.githubusercontent.com/x").is_ok());
    for bad in [
        "http://github.com/x",
        "https://github.com:8443/x",
        "https://evil.example/latest.json",
        "https://user:pw@github.com/x",
        "https://127.0.0.1/x",
        "https://github.com.evil.example/x",
    ] {
        assert!(check_update_url(bad).is_err(), "{bad} doit être refusé");
    }
}

#[derive(Default)]
struct Sink(std::sync::Mutex<Vec<EgressRecord>>);
impl EgressSink for Sink {
    fn record(&self, r: EgressRecord) {
        self.0.lock().unwrap().push(r);
    }
}

/// Réponse telle que renvoyée par ureq avec le suivi automatique désactivé.
fn redirect(status: u16, location: &str) -> ureq::Response {
    format!("HTTP/1.1 {status} Found\r\nLocation: {location}\r\n\r\nintermédiaire").parse().unwrap()
}

#[test]
fn update_redirects_revalidate_relative_and_asset_hosts_before_reading_the_body() {
    let sink = Arc::new(Sink::default());
    let mut paths = Vec::new();
    let body = fetch_with(sink.clone(), MANIFEST_URL, 4, |host, url| {
        paths.push((host.host.clone(), url.path().to_string()));
        Ok(match paths.len() {
            1 => redirect(302, "/releases/download/latest.json"),
            2 => redirect(307, "https://release-assets.githubusercontent.com/asset?temporary=example"),
            3 => ureq::Response::new(200, "OK", "done").unwrap(),
            _ => panic!("requête supplémentaire"),
        })
    })
    .unwrap();
    assert_eq!(body, b"done");
    assert_eq!(paths[1].1, "/releases/download/latest.json");
    assert_eq!(paths[2].0, "release-assets.githubusercontent.com");
    let events = sink.0.lock().unwrap();
    assert_eq!(events.iter().map(|e| e.reason.as_str()).collect::<Vec<_>>(), ["redirect 302", "redirect 307", "ok"]);
    assert_eq!(events[2].bytes_in, 4);
    assert!(!format!("{events:?}").contains("temporary"));
}

#[test]
fn update_redirects_refuse_invalid_destinations_loops_and_incomplete_responses() {
    for location in ["", "http://github.com/download", "https://example.org/download", MANIFEST_URL] {
        let sink = Arc::new(Sink::default());
        let mut calls = 0;
        let result = fetch_with(sink.clone(), MANIFEST_URL, 1024, |_, _| {
            calls += 1;
            Ok(redirect(302, location))
        });
        assert!(result.is_err());
        assert_eq!(calls, 1);
        assert!(!sink.0.lock().unwrap().last().unwrap().allowed);
    }
    for status in [204, 206, 300, 302, 304, 500] {
        let result =
            fetch_with(Arc::new(Sink::default()), MANIFEST_URL, 1024, |_, _| Ok(ureq::Response::new(status, "Test", "incomplet").unwrap()));
        assert!(result.is_err(), "HTTP {status}");
    }
    let mut hops = 0;
    let result = fetch_with(Arc::new(Sink::default()), MANIFEST_URL, 1024, |_, _| {
        hops += 1;
        Ok(redirect(308, &format!("/redirect-{hops}")))
    });
    assert!(result.is_err());
    assert_eq!(hops, MAX_REDIRECTS + 1);
}

#[test]
fn refused_url_is_audited_without_network() {
    let sink = Arc::new(Sink::default());
    assert!(fetch_update_bytes(sink.clone(), "https://evil.example/x", 10).is_err());
    let recs = sink.0.lock().unwrap();
    assert_eq!(recs.len(), 1);
    assert!(!recs[0].allowed && recs[0].provider == "updater");
}

#[test]
fn embedded_pubkey_placeholder_disables_install() {
    let m = UpdateManifest { version: "99.0.0".into(), notes: String::new(), pub_date: None, platforms: BTreeMap::new() };
    if !pubkey_configured(UPDATE_PUBKEY) {
        assert!(download_verified(Arc::new(crate::NullSink), &m).unwrap_err().to_string().contains("clé publique"));
    }
}
