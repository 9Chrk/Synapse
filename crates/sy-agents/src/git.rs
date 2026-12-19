//! `git` d'un coffre en sous-process sandboxé.
//!
//! * [`snapshot`] : commit local avant un lot d'écritures (`git_snapshot = true`) ;
//! * [`backup`] : sauvegarde locale périodique (`git_backup = true`), ne crée jamais de dépôt ;
//! * [`sync_remote`] : `pull --rebase` puis `push` vers `origin` (`git_push = true`).
//!
//! `snapshot` et `backup` n'ont **aucun accès réseau** (le helper `git` refuse
//! `push` / `fetch` / `pull` / `clone` / `remote` / `submodule`). `sync_remote` est la
//! **seule** exception opt-in : un sous-process sandboxé qui joint le dépôt git de
//! l'utilisateur lui-même (ADR 0007). Jamais de `--force`.

use crate::{run_sandboxed, run_sandboxed_with, which, RunOutput, RunSpec};
use std::path::{Path, PathBuf};
use std::time::Duration;
use sy_types::provider::CancelToken;
use sy_types::{SyError, SyResult};

const IDENT: [&str; 6] = ["-c", "user.name=Synapse", "-c", "user.email=synapse@localhost", "-c", "commit.gpgsign=false"];

#[cfg(test)]
thread_local! {
    static TEST_GIT_BIN: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

fn git_bin() -> SyResult<PathBuf> {
    #[cfg(test)]
    if let Some(p) = TEST_GIT_BIN.with(|b| b.borrow().clone()) {
        return Ok(p);
    }
    which("git").ok_or_else(|| SyError::Other("git introuvable".into()))
}

fn git(root: &Path, args: &[&str]) -> SyResult<RunOutput> {
    let bin = git_bin()?;
    // Défense : sous-commandes réseau interdites.
    if args.iter().any(|a| matches!(*a, "push" | "fetch" | "pull" | "clone" | "remote" | "submodule")) {
        return Err(SyError::Egress("commande git réseau interdite".into()));
    }
    run_sandboxed(
        RunSpec {
            program: &bin,
            args: args.iter().map(|s| s.to_string()).collect(),
            stdin: None,
            extra_env: &[],
            timeout: Duration::from_secs(120),
            cwd: Some(root),
        },
        &CancelToken::new(),
    )
}

fn git_checked(root: &Path, step: &str, args: &[&str]) -> SyResult<RunOutput> {
    let out = git(root, args)?;
    if out.status != Some(0) {
        return Err(SyError::Other(format!("git {step} (statut {:?}) : {}", out.status, short_err(&out.stderr))));
    }
    Ok(out)
}

/// Helper **réseau**, privé à [`sync_remote`] : liste blanche stricte de sous-commandes,
/// jamais `--force`, aucune invite interactive.
fn git_net(root: &Path, args: &[&str]) -> SyResult<RunOutput> {
    let bin = git_bin()?;
    let sub = args.iter().find(|a| !a.starts_with('-') && !a.contains('=')).copied().unwrap_or("");
    if !matches!(sub, "remote" | "fetch" | "pull" | "push" | "rebase" | "rev-parse" | "ls-remote") {
        return Err(SyError::Egress(format!("sous-commande git « {sub} » non autorisée")));
    }
    if args.iter().any(|a| *a == "-f" || a.starts_with("--force") || a.starts_with('+')) {
        return Err(SyError::Egress("git push --force interdit".into()));
    }
    run_sandboxed_with(
        RunSpec {
            program: &bin,
            args: args.iter().map(|s| s.to_string()).collect(),
            stdin: None,
            extra_env: &["SSH_AUTH_SOCK", "HOME"],
            timeout: Duration::from_secs(180),
            cwd: Some(root),
        },
        &[
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_SSH_COMMAND", "ssh -o BatchMode=yes"),
            // Messages d'erreur git non localisés (la détection « branche absente » en dépend).
            ("LC_ALL", "C"),
            ("LANGUAGE", "C"),
        ],
        &CancelToken::new(),
    )
}

fn commit(root: &Path, message: &str) -> SyResult<()> {
    let mut args: Vec<&str> = IDENT.to_vec();
    args.extend(["commit", "-q", "-m", message]);
    git_checked(root, "commit", &args)?;
    Ok(())
}

/// Initialise si besoin puis commit tout l'état courant. Renvoie `true` si un commit a été créé.
pub fn snapshot(root: &Path, message: &str) -> SyResult<bool> {
    if !root.join(".git").exists() {
        git_checked(root, "init", &["init", "-q"])?;
    }
    git_checked(root, "add", &["add", "-A"])?;
    let st = git_checked(root, "status", &["status", "--porcelain"])?;
    if st.stdout.trim().is_empty() {
        return Ok(false);
    }
    commit(root, message)?;
    Ok(true)
}

/// Résultat d'une sauvegarde locale.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupReport {
    /// Un commit a été créé.
    pub committed: bool,
    /// Nombre de fichiers du commit (0 si rien à sauvegarder).
    pub files: usize,
    /// Le coffre n'est pas un dépôt git : ignoré (on ne crée jamais de dépôt ici).
    pub skipped_no_repo: bool,
}

/// Sauvegarde locale : `add -A` puis commit **seulement s'il y a des changements indexés**.
/// Le message final est `"<message> (<N> fichiers)"`. Ne fait jamais `git init` : un coffre
/// sans `.git` est ignoré. Aucun réseau.
pub fn backup(root: &Path, message: &str) -> SyResult<BackupReport> {
    if !root.join(".git").exists() {
        return Ok(BackupReport { committed: false, files: 0, skipped_no_repo: true });
    }
    git_checked(root, "add", &["add", "-A"])?;
    let staged = git_checked(root, "diff --cached", &["diff", "--cached", "--name-only"])?;
    let files = staged.stdout.lines().filter(|l| !l.trim().is_empty()).count();
    if files == 0 {
        return Ok(BackupReport { committed: false, files: 0, skipped_no_repo: false });
    }
    // Un rapport régénéré dont seul l'horodatage bouge n'est pas un vrai changement :
    // on le laisse dans l'arbre de travail, il partira avec le prochain vrai commit.
    let diff = git_checked(root, "diff --cached", &["diff", "--cached", "-U0", "--no-color", "--no-ext-diff"])?;
    if only_timestamps_changed(&diff.stdout) {
        git_checked(root, "reset", &["reset", "-q"])?;
        return Ok(BackupReport { committed: false, files: 0, skipped_no_repo: false });
    }
    commit(root, &format!("{message} ({files} fichiers)"))?;
    Ok(BackupReport { committed: true, files, skipped_no_repo: false })
}

/// Vrai si des commits locaux ne sont pas encore sur la branche suivie (ou s'il n'y en a pas :
/// premier push). Local, sans réseau : se fie au dernier état connu de `origin`.
pub fn has_unpushed(root: &Path) -> bool {
    match git(root, &["rev-list", "--count", "@{u}..HEAD"]) {
        Ok(out) if out.status == Some(0) => out.stdout.trim().parse::<u64>().map(|n| n > 0).unwrap_or(true),
        _ => true,
    }
}

/// Remplace dates et heures (`2026-12-03`, `2026-12-03 17:48`, `2026-12-03T17:48:05Z`…) par `#`.
fn mask_timestamps(line: &str) -> String {
    let b = line.as_bytes();
    let digits = |i: usize, n: usize| i + n <= b.len() && b[i..i + n].iter().all(u8::is_ascii_digit);
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < b.len() {
        if digits(i, 4) && b.get(i + 4) == Some(&b'-') && digits(i + 5, 2) && b.get(i + 7) == Some(&b'-') && digits(i + 8, 2) {
            let mut j = i + 10;
            if matches!(b.get(j), Some(b' ' | b'T')) && digits(j + 1, 2) && b.get(j + 3) == Some(&b':') && digits(j + 4, 2) {
                j += 6;
                if b.get(j) == Some(&b':') && digits(j + 1, 2) {
                    j += 3;
                }
                while j < b.len() && (b[j].is_ascii_digit() || matches!(b[j], b'.' | b'Z' | b'+' | b':')) {
                    j += 1;
                }
            }
            out.push('#');
            i = j;
        } else {
            let ch = line[i..].chars().next().unwrap_or(' ');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// Diff `-U0` dont toutes les lignes retirées/ajoutées ne diffèrent que par des horodatages.
fn only_timestamps_changed(diff: &str) -> bool {
    let (mut removed, mut added) = (Vec::new(), Vec::new());
    for l in diff.lines() {
        if l.starts_with("+++") || l.starts_with("---") {
            continue;
        }
        if l.starts_with("Binary files") || l.starts_with("new file") || l.starts_with("deleted file") || l.starts_with("rename ") {
            return false;
        }
        if let Some(r) = l.strip_prefix('-') {
            removed.push(mask_timestamps(r));
        } else if let Some(a) = l.strip_prefix('+') {
            added.push(mask_timestamps(a));
        }
    }
    if removed.is_empty() && added.is_empty() {
        return false;
    }
    removed.sort();
    added.sort();
    removed == added
}

/// Résultat d'une synchronisation avec `origin`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncReport {
    pub branch: String,
    /// `true` lorsque la branche distante existe et a été vérifiée / synchronisée sans conflit.
    pub pulled: bool,
    /// Nombre exact de commits distants tirés depuis `origin`.
    pub pulled_commits: usize,
    pub pushed: bool,
    /// `true` en cas de conflit de rebase (annulé immédiatement via `git rebase --abort`).
    pub conflict: bool,
    pub conflict_detail: Option<String>,
    /// Pas de remote `origin` : rien fait.
    pub skipped_no_origin: bool,
}

fn rev_list_count(root: &Path, range: &str) -> usize {
    git(root, &["rev-list", "--count", range])
        .ok()
        .filter(|o| o.status == Some(0))
        .and_then(|o| o.stdout.trim().parse::<usize>().ok())
        .unwrap_or(0)
}

/// **Seul accès réseau hors `sy-llm`**, opt-in (`git_push = true`, ADR 0007) :
/// `fetch` puis `pull --rebase --autostash origin <branche>` si `origin` est en avance, puis
/// `push origin <branche>` si la branche locale a des commits d'avance. Jamais `--force` ; en
/// cas de conflit lors du pull, le rebase est abandonné (`rebase --abort`), le push n'a pas
/// lieu et `conflict = true` est retourné sans corrompre le dépôt. Sans `origin`, ne fait rien.
pub fn sync_remote(root: &Path) -> SyResult<SyncReport> {
    let none = |branch: String| SyncReport {
        branch,
        pulled: false,
        pulled_commits: 0,
        pushed: false,
        conflict: false,
        conflict_detail: None,
        skipped_no_origin: true,
    };
    if !root.join(".git").exists() {
        return Ok(none(String::new()));
    }
    let origin = git_net(root, &["remote", "get-url", "origin"])?;
    if origin.status != Some(0) {
        return Ok(none(String::new()));
    }
    let br = git_net(root, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let branch = br.stdout.trim().to_string();
    if br.status != Some(0) || branch.is_empty() || branch == "HEAD" {
        return Err(SyError::Other("git : pas de branche courante (HEAD détachée ?) — synchronisation annulée".into()));
    }
    // Branche encore absente côté origin (premier push) : rien à rapatrier. Détection par
    // `ls-remote --exit-code` (code 2 = aucune référence), indépendante de la langue de git.
    let probe = git_net(root, &["ls-remote", "--exit-code", "--heads", "origin", &branch])?;
    let remote_exists = match probe.status {
        Some(0) => true,
        Some(2) => false,
        other => {
            return Err(SyError::Other(format!("git ls-remote (statut {:?}) : {}", other, short_err(&probe.stderr))));
        }
    };

    let mut did_pull = false;
    let mut pulled_commits = 0usize;
    let mut needs_push = false;

    if remote_exists {
        let fetched = git_net(root, &["fetch", "-q", "origin", &branch])?;
        if fetched.status != Some(0) {
            return Err(SyError::Other(format!("git fetch (statut {:?}) : {}", fetched.status, short_err(&fetched.stderr))));
        }
        let behind = rev_list_count(root, "HEAD..FETCH_HEAD");
        if behind > 0 {
            let mut pull: Vec<&str> = IDENT.to_vec();
            pull.extend(["pull", "-q", "--rebase", "--autostash", "origin", &branch]);
            let pulled = git_net(root, &pull)?;
            if pulled.status != Some(0) {
                if pulled.stderr.contains("couldn't find remote ref") {
                    did_pull = false;
                } else {
                    let combined = format!("{}{}", pulled.stdout, pulled.stderr);
                    let rebase_dir = root.join(".git").join("rebase-merge").exists() || root.join(".git").join("rebase-apply").exists();
                    let is_conflict = rebase_dir
                        || combined.contains("CONFLICT")
                        || combined.contains("could not apply")
                        || combined.contains("Merge conflict");
                    let _ = git_net(root, &["rebase", "--abort"]);
                    if is_conflict {
                        return Ok(SyncReport {
                            branch,
                            pulled: false,
                            pulled_commits: 0,
                            pushed: false,
                            conflict: true,
                            conflict_detail: Some(short_err(&combined)),
                            skipped_no_origin: false,
                        });
                    }
                    return Err(SyError::Other(format!("git pull --rebase — push annulé : {}", short_err(&pulled.stderr))));
                }
            } else {
                did_pull = true;
                pulled_commits = behind;
            }
        } else {
            did_pull = true;
        }
        needs_push = rev_list_count(root, "FETCH_HEAD..HEAD") > 0;
    } else if git(root, &["rev-parse", "--verify", "HEAD"]).is_ok_and(|o| o.status == Some(0)) {
        needs_push = true;
    }

    let mut did_push = false;
    if needs_push {
        let pushed = git_net(root, &["push", "-q", "origin", &branch])?;
        if pushed.status != Some(0) {
            return Err(SyError::Other(format!("git push (statut {:?}) : {}", pushed.status, short_err(&pushed.stderr))));
        }
        did_push = true;
    }

    Ok(SyncReport {
        branch,
        pulled: did_pull,
        pulled_commits,
        pushed: did_push,
        conflict: false,
        conflict_detail: None,
        skipped_no_origin: false,
    })
}

/// Masque les identifiants d'une URL (`https://user:token@hôte` → `https://***@hôte`).
pub(crate) fn redact_urls(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("//") {
        out.push_str(&rest[..i + 2]);
        rest = &rest[i + 2..];
        let end = rest.find(|c: char| c == '@' || c == '/' || c.is_whitespace()).unwrap_or(rest.len());
        if rest[end..].starts_with('@') && end > 0 {
            out.push_str("***");
        } else {
            out.push_str(&rest[..end]);
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// Début de stderr (200 caractères) pour un message d'erreur, identifiants d'URL masqués
/// (le message part dans l'audit et les logs).
fn short_err(stderr: &str) -> String {
    redact_urls(stderr).chars().take(200).collect()
}

/// Accès de test au helper local (vérifie le refus des sous-commandes réseau).
#[cfg(all(test, unix))]
pub(crate) fn local_for_tests(root: &Path, args: &[&str]) -> SyResult<RunOutput> {
    git(root, args)
}

/// Remplace temporairement le binaire `git` sur le thread de test courant (sans toucher à `PATH`).
#[cfg(all(test, unix))]
pub(crate) fn with_git_bin_for_tests<T>(bin: &Path, f: impl FnOnce() -> T) -> T {
    struct Reset(Option<PathBuf>);
    impl Drop for Reset {
        fn drop(&mut self) {
            TEST_GIT_BIN.with(|b| *b.borrow_mut() = self.0.take());
        }
    }
    let prev = TEST_GIT_BIN.with(|b| b.borrow_mut().replace(bin.to_path_buf()));
    let _guard = Reset(prev);
    f()
}

#[cfg(test)]
mod timestamp_noise_tests {
    use super::*;

    #[test]
    fn timestamp_only_report_is_not_a_change() {
        let diff = "diff --git a/00-Index/QUALITE.md b/00-Index/QUALITE.md\n--- a/00-Index/QUALITE.md\n+++ b/00-Index/QUALITE.md\n@@ -5 +5 @@\n-Retour · Généré le 2026-12-03 16:48 par `kb lint`.\n+Retour · Généré le 2026-12-03 17:48 par `kb lint`.\n";
        assert!(only_timestamps_changed(diff));
    }

    #[test]
    fn real_edit_is_a_change() {
        let diff = "--- a/x.md\n+++ b/x.md\n@@ -5,2 +5,2 @@\n-Généré le 2026-12-03 16:48\n-**17 point(s)**\n+Généré le 2026-12-03 17:48\n+**18 point(s)**\n";
        assert!(!only_timestamps_changed(diff));
        let new_file = "diff --git a/n.md b/n.md\nnew file mode 100644\n--- /dev/null\n+++ b/n.md\n@@ -0,0 +1 @@\n+2026-12-03\n";
        assert!(!only_timestamps_changed(new_file));
    }

    #[test]
    fn masks_iso_and_plain_dates() {
        assert_eq!(mask_timestamps("updated: 2026-12-03"), "updated: #");
        assert_eq!(mask_timestamps("at 2026-12-03T17:48:05.123+01:00 ok"), "at # ok");
        assert_eq!(mask_timestamps("17 points"), "17 points");
    }
}
