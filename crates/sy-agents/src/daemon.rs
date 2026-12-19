//! Gestion du service utilisateur OS pour `sy daemon` (`launchd` sur macOS, `systemd --user` sur Linux).
//!
//! Seule frontière autorisée à invoquer `launchctl` / `systemctl` (via [`run_sandboxed`]).

#[cfg(any(target_os = "macos", target_os = "linux"))]
use crate::{run_sandboxed, RunOutput, RunSpec};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "macos", target_os = "linux"))]
use std::time::Duration;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use sy_types::provider::CancelToken;
use sy_types::{SyError, SyResult};

pub const LAUNCHD_LABEL: &str = "org.synapse.daemon";
pub const SYSTEMD_SERVICE: &str = "synapse.service";

/// État du service de fond OS (`sy daemon install|uninstall|status`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DaemonStatus {
    pub installed: bool,
    pub running: bool,
    pub service_path: String,
    pub platform: String,
    pub detail: String,
}

/// Emplacement du plist LaunchAgent macOS (`~/Library/LaunchAgents/org.synapse.daemon.plist`).
pub fn launchd_plist_path(home: &Path) -> PathBuf {
    home.join("Library").join("LaunchAgents").join(format!("{LAUNCHD_LABEL}.plist"))
}

/// Emplacement de l'unité systemd utilisateur (`~/.config/systemd/user/synapse.service`).
pub fn systemd_unit_path(config_dir: &Path) -> PathBuf {
    config_dir.join("systemd").join("user").join(SYSTEMD_SERVICE)
}

fn xml_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            other => out.push(other),
        }
    }
    out
}

fn systemd_quote_arg(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '%' => out.push_str("%%"),
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' | '\r' => out.push(' '),
            other => out.push(other),
        }
    }
    out.push('"');
    out
}

/// Génère le fichier plist `launchd` pointant vers `<exe> daemon`.
pub fn render_launchd_plist(exe: &Path, log_dir: &Path, sy_home: Option<&Path>) -> String {
    let exe_s = xml_escape(&exe.to_string_lossy());
    // Le format launchd exige des chemins POSIX, y compris dans les tests lancés sur Windows.
    let logs = log_dir.to_string_lossy();
    let logs = logs.trim_end_matches('/');
    let out_log = xml_escape(&format!("{logs}/daemon.stdout.log"));
    let err_log = xml_escape(&format!("{logs}/daemon.stderr.log"));
    let env_block = match sy_home {
        Some(home) => format!(
            "  <key>EnvironmentVariables</key>\n  <dict>\n    <key>SY_HOME</key>\n    <string>{}</string>\n  </dict>\n",
            xml_escape(&home.to_string_lossy())
        ),
        None => String::new(),
    };
    format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
            "<plist version=\"1.0\">\n",
            "<dict>\n",
            "  <key>Label</key>\n",
            "  <string>{label}</string>\n",
            "  <key>ProgramArguments</key>\n",
            "  <array>\n",
            "    <string>{exe}</string>\n",
            "    <string>daemon</string>\n",
            "  </array>\n",
            "  <key>RunAtLoad</key>\n",
            "  <true/>\n",
            "  <key>KeepAlive</key>\n",
            "  <true/>\n",
            "  <key>StandardOutPath</key>\n",
            "  <string>{out}</string>\n",
            "  <key>StandardErrorPath</key>\n",
            "  <string>{err}</string>\n",
            "{env}",
            "</dict>\n",
            "</plist>\n"
        ),
        label = LAUNCHD_LABEL,
        exe = exe_s,
        out = out_log,
        err = err_log,
        env = env_block,
    )
}

/// Génère l'unité systemd utilisateur (`~/.config/systemd/user/synapse.service`).
pub fn render_systemd_unit(exe: &Path, sy_home: Option<&Path>) -> String {
    let exec = systemd_quote_arg(&exe.to_string_lossy());
    let env_line = match sy_home {
        Some(home) => format!("Environment={}\n", systemd_quote_arg(&format!("SY_HOME={}", home.to_string_lossy()))),
        None => String::new(),
    };
    format!(
        "[Unit]\n\
         Description=Synapse daemon (ingestion et synchronisation Obsidian)\n\
         After=default.target\n\
         \n\
         [Service]\n\
         Type=simple\n\
         ExecStart={exec} daemon\n\
         Restart=on-failure\n\
         RestartSec=5\n\
         {env_line}\
         \n\
         [Install]\n\
         WantedBy=default.target\n"
    )
}

/// Conserve le dossier de données explicite dans le service utilisateur.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn current_sy_home() -> Option<PathBuf> {
    std::env::var_os("SY_HOME").filter(|v| !v.is_empty()).map(PathBuf::from)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn home_dir() -> SyResult<PathBuf> {
    std::env::var_os("HOME").filter(|v| !v.is_empty()).map(PathBuf::from).ok_or_else(|| SyError::Other("variable HOME absente".into()))
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn write_service_file(path: &Path, content: &str) -> SyResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| SyError::Other(format!("création {} : {e}", parent.display())))?;
    }
    let tmp = path.with_extension(format!("tmp.{}", std::process::id()));
    std::fs::write(&tmp, content.as_bytes()).map_err(|e| SyError::Other(format!("écriture {} : {e}", tmp.display())))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        SyError::Other(format!("installation {} : {e}", path.display()))
    })
}

/// Délègue la gestion du service à l’outil natif de la plateforme.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn run_sys_tool(program: &str, args: &[&str], extra_env: &[&str]) -> SyResult<RunOutput> {
    run_sandboxed(
        RunSpec {
            program: Path::new(program),
            args: args.iter().map(|s| (*s).to_string()).collect(),
            stdin: None,
            extra_env,
            timeout: Duration::from_secs(15),
            cwd: None,
        },
        &CancelToken::new(),
    )
}

#[cfg(target_os = "macos")]
fn launchd_domain() -> SyResult<String> {
    let out = run_sys_tool("id", &["-u"], &[])?;
    let uid = out.stdout.trim();
    if out.status != Some(0) || uid.is_empty() {
        return Err(SyError::Other(format!("impossible de déterminer l'UID utilisateur : {}", out.stderr.trim())));
    }
    Ok(format!("gui/{uid}"))
}

#[cfg(target_os = "macos")]
pub fn install_daemon(exe: &Path, log_dir: &Path) -> SyResult<DaemonStatus> {
    std::fs::create_dir_all(log_dir).map_err(|e| SyError::Other(format!("création {} : {e}", log_dir.display())))?;
    let plist = launchd_plist_path(&home_dir()?);
    let sy_home = current_sy_home();
    let content = render_launchd_plist(exe, log_dir, sy_home.as_deref());
    write_service_file(&plist, &content)?;
    let dom = launchd_domain()?;
    let target = format!("{dom}/{LAUNCHD_LABEL}");
    let _ = run_sys_tool("launchctl", &["bootout", &target], &[]);
    let plist_s = plist.to_string_lossy().into_owned();
    let boot = run_sys_tool("launchctl", &["bootstrap", &dom, &plist_s], &[])?;
    if boot.status != Some(0) {
        return Err(SyError::Other(format!("launchctl bootstrap : {}", boot.stderr.trim())));
    }
    Ok(DaemonStatus {
        installed: true,
        running: true,
        service_path: plist_s,
        platform: "launchd".into(),
        detail: "service chargé et activé au démarrage".into(),
    })
}

#[cfg(target_os = "macos")]
pub fn uninstall_daemon() -> SyResult<DaemonStatus> {
    let plist = launchd_plist_path(&home_dir()?);
    let dom = launchd_domain()?;
    let target = format!("{dom}/{LAUNCHD_LABEL}");
    let _ = run_sys_tool("launchctl", &["bootout", &target], &[]);
    if plist.exists() {
        std::fs::remove_file(&plist).map_err(|e| SyError::Other(format!("suppression {} : {e}", plist.display())))?;
    }
    Ok(DaemonStatus {
        installed: false,
        running: false,
        service_path: plist.display().to_string(),
        platform: "launchd".into(),
        detail: "service déchargé et supprimé".into(),
    })
}

#[cfg(target_os = "macos")]
pub fn daemon_status() -> SyResult<DaemonStatus> {
    let plist = launchd_plist_path(&home_dir()?);
    let installed = plist.exists();
    let (running, detail) = if installed {
        let dom = launchd_domain()?;
        let target = format!("{dom}/{LAUNCHD_LABEL}");
        match run_sys_tool("launchctl", &["print", &target], &[]) {
            Ok(out) if out.status == Some(0) => (true, "actif dans launchd".into()),
            Ok(out) => (false, out.stderr.trim().to_string()),
            Err(e) => (false, e.to_string()),
        }
    } else {
        (false, "non installé".into())
    };
    Ok(DaemonStatus { installed, running, service_path: plist.display().to_string(), platform: "launchd".into(), detail })
}

#[cfg(target_os = "linux")]
fn linux_config_dir() -> SyResult<PathBuf> {
    if let Some(xdg) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        return Ok(PathBuf::from(xdg));
    }
    Ok(home_dir()?.join(".config"))
}

#[cfg(target_os = "linux")]
const SYSTEMD_ENV: &[&str] = &["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "HOME"];

#[cfg(target_os = "linux")]
pub fn install_daemon(exe: &Path, _log_dir: &Path) -> SyResult<DaemonStatus> {
    let unit = systemd_unit_path(&linux_config_dir()?);
    let sy_home = current_sy_home();
    let content = render_systemd_unit(exe, sy_home.as_deref());
    write_service_file(&unit, &content)?;
    let reload = run_sys_tool("systemctl", &["--user", "daemon-reload"], SYSTEMD_ENV)?;
    if reload.status != Some(0) {
        return Err(SyError::Other(format!("systemctl --user daemon-reload : {}", reload.stderr.trim())));
    }
    let enable = run_sys_tool("systemctl", &["--user", "enable", "--now", SYSTEMD_SERVICE], SYSTEMD_ENV)?;
    if enable.status != Some(0) {
        return Err(SyError::Other(format!("systemctl --user enable --now : {}", enable.stderr.trim())));
    }
    Ok(DaemonStatus {
        installed: true,
        running: true,
        service_path: unit.display().to_string(),
        platform: "systemd --user".into(),
        detail: "service activé et démarré".into(),
    })
}

#[cfg(target_os = "linux")]
pub fn uninstall_daemon() -> SyResult<DaemonStatus> {
    let unit = systemd_unit_path(&linux_config_dir()?);
    let _ = run_sys_tool("systemctl", &["--user", "disable", "--now", SYSTEMD_SERVICE], SYSTEMD_ENV);
    if unit.exists() {
        std::fs::remove_file(&unit).map_err(|e| SyError::Other(format!("suppression {} : {e}", unit.display())))?;
    }
    let _ = run_sys_tool("systemctl", &["--user", "daemon-reload"], SYSTEMD_ENV);
    Ok(DaemonStatus {
        installed: false,
        running: false,
        service_path: unit.display().to_string(),
        platform: "systemd --user".into(),
        detail: "service désactivé et supprimé".into(),
    })
}

#[cfg(target_os = "linux")]
pub fn daemon_status() -> SyResult<DaemonStatus> {
    let unit = systemd_unit_path(&linux_config_dir()?);
    let installed = unit.exists();
    let (running, detail) = if installed {
        match run_sys_tool("systemctl", &["--user", "is-active", SYSTEMD_SERVICE], SYSTEMD_ENV) {
            Ok(out) => {
                let state = out.stdout.trim();
                (
                    out.status == Some(0) && state == "active",
                    if state.is_empty() { out.stderr.trim().to_string() } else { state.to_string() },
                )
            }
            Err(e) => (false, e.to_string()),
        }
    } else {
        (false, "non installé".into())
    };
    Ok(DaemonStatus { installed, running, service_path: unit.display().to_string(), platform: "systemd --user".into(), detail })
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn install_daemon(_exe: &Path, _log_dir: &Path) -> SyResult<DaemonStatus> {
    Err(SyError::Other(
        "`sy daemon install` supporte macOS (launchd) et Linux (systemd --user) ; utilisez l'app desktop sous Windows".into(),
    ))
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn uninstall_daemon() -> SyResult<DaemonStatus> {
    Err(SyError::Other("`sy daemon uninstall` supporte macOS (launchd) et Linux (systemd --user)".into()))
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn daemon_status() -> SyResult<DaemonStatus> {
    Ok(DaemonStatus {
        installed: false,
        running: false,
        service_path: String::new(),
        platform: std::env::consts::OS.into(),
        detail: "service CLI non supporté sur cette plateforme".into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn service_paths_follow_os_conventions() {
        let home = Path::new("/Users/alice");
        assert_eq!(launchd_plist_path(home), PathBuf::from("/Users/alice/Library/LaunchAgents/org.synapse.daemon.plist"));
        let cfg = Path::new("/home/alice/.config");
        assert_eq!(systemd_unit_path(cfg), PathBuf::from("/home/alice/.config/systemd/user/synapse.service"));
    }

    #[test]
    fn launchd_plist_renders_exact_content_and_escapes_xml() {
        let exe = Path::new("/Applications/Synapse & Tools/bin/sy <dev> '1' \"x\"");
        let logs = Path::new("/Users/a&b/Library/Logs/Synapse");
        let sy_home = Path::new("/Users/a&b/.synapse");
        let plist = render_launchd_plist(exe, logs, Some(sy_home));
        assert_eq!(
            plist,
            concat!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
                "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
                "<plist version=\"1.0\">\n",
                "<dict>\n",
                "  <key>Label</key>\n",
                "  <string>org.synapse.daemon</string>\n",
                "  <key>ProgramArguments</key>\n",
                "  <array>\n",
                "    <string>/Applications/Synapse &amp; Tools/bin/sy &lt;dev&gt; &apos;1&apos; &quot;x&quot;</string>\n",
                "    <string>daemon</string>\n",
                "  </array>\n",
                "  <key>RunAtLoad</key>\n",
                "  <true/>\n",
                "  <key>KeepAlive</key>\n",
                "  <true/>\n",
                "  <key>StandardOutPath</key>\n",
                "  <string>/Users/a&amp;b/Library/Logs/Synapse/daemon.stdout.log</string>\n",
                "  <key>StandardErrorPath</key>\n",
                "  <string>/Users/a&amp;b/Library/Logs/Synapse/daemon.stderr.log</string>\n",
                "  <key>EnvironmentVariables</key>\n",
                "  <dict>\n",
                "    <key>SY_HOME</key>\n",
                "    <string>/Users/a&amp;b/.synapse</string>\n",
                "  </dict>\n",
                "</dict>\n",
                "</plist>\n"
            )
        );

        let no_env = render_launchd_plist(Path::new("/usr/local/bin/sy"), Path::new("/tmp/logs"), None);
        assert!(!no_env.contains("EnvironmentVariables"));
    }

    #[test]
    fn systemd_unit_renders_exact_content_and_escapes_paths() {
        let exe = Path::new("/opt/My Apps/100%/\"sy\"\\bin");
        let sy_home = Path::new("/home/alice/sy %dev");
        let unit = render_systemd_unit(exe, Some(sy_home));
        assert_eq!(
            unit,
            "[Unit]\n\
             Description=Synapse daemon (ingestion et synchronisation Obsidian)\n\
             After=default.target\n\
             \n\
             [Service]\n\
             Type=simple\n\
             ExecStart=\"/opt/My Apps/100%%/\\\"sy\\\"\\\\bin\" daemon\n\
             Restart=on-failure\n\
             RestartSec=5\n\
             Environment=\"SY_HOME=/home/alice/sy %%dev\"\n\
             \n\
             [Install]\n\
             WantedBy=default.target\n"
        );

        let bare = render_systemd_unit(Path::new("/usr/bin/sy"), None);
        assert!(!bare.contains("Environment="));
    }

    /// Les plateformes sans service CLI renvoient un état explicite et ne modifient rien.
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    #[test]
    fn unsupported_service_reports_its_status() {
        let status = daemon_status().unwrap();
        assert!(!status.installed && !status.running);
        assert!(status.service_path.is_empty());
        assert!(install_daemon(Path::new("sy.exe"), Path::new("logs")).is_err());
        assert!(uninstall_daemon().is_err());
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn write_service_file_creates_parents_and_replaces_atomically() {
        let d = tempfile::tempdir().unwrap();
        let target = d.path().join("systemd/user/synapse.service");
        write_service_file(&target, "v1").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "v1");
        write_service_file(&target, "v2").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "v2");
    }
}
