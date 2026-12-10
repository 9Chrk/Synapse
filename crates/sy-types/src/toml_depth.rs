//! Garde de profondeur pour le TOML venu de l'extérieur (profil, presets, plugins, tarifs).
//!
//! Le parseur `toml` est récursif : quelques centaines de `[` ou `{` imbriqués suffisent à
//! dépasser la pile et à faire avorter le processus. Ce parcours linéaire, sans allocation,
//! refuse le texte avant l'analyse. Les chaînes (simples, littérales, multilignes) et les
//! commentaires sont ignorés : un `[` dans une valeur ne compte pas.

use crate::{SyError, SyResult};

/// Profondeur maximale de tableaux / tables en ligne imbriqués (les profils réels restent sous 5).
pub const MAX_TOML_DEPTH: usize = 64;

/// Erreur `Config` si `text` imbrique plus de `MAX_TOML_DEPTH` niveaux de `[` / `{`.
pub fn check(text: &str) -> SyResult<()> {
    if exceeds(text, MAX_TOML_DEPTH) {
        return Err(SyError::Config(format!("TOML trop imbriqué (plus de {MAX_TOML_DEPTH} niveaux)")));
    }
    Ok(())
}

/// Vrai si la profondeur d'imbrication de `text` dépasse `limit`.
pub fn exceeds(text: &str, limit: usize) -> bool {
    let b = text.as_bytes();
    let (mut i, mut depth) = (0usize, 0usize);
    while i < b.len() {
        match b[i] {
            b'#' => i = skip_until(b, i, b"\n"),
            b'"' if b[i..].starts_with(b"\"\"\"") => i = skip_string(b, i + 3, b"\"\"\"", true),
            b'\'' if b[i..].starts_with(b"'''") => i = skip_string(b, i + 3, b"'''", false),
            b'"' => i = skip_string(b, i + 1, b"\"", true),
            b'\'' => i = skip_string(b, i + 1, b"'", false),
            b'[' | b'{' => {
                depth += 1;
                if depth > limit {
                    return true;
                }
                i += 1;
            }
            b']' | b'}' => {
                depth = depth.saturating_sub(1);
                i += 1;
            }
            _ => i += 1,
        }
    }
    false
}

/// Position juste après la prochaine occurrence de `end` (ou fin du texte).
fn skip_until(b: &[u8], from: usize, end: &[u8]) -> usize {
    b[from..].windows(end.len()).position(|w| w == end).map_or(b.len(), |p| from + p + end.len())
}

/// Position juste après la fin d'une chaîne ; `escapes` : la barre oblique inverse échappe.
fn skip_string(b: &[u8], mut i: usize, end: &[u8], escapes: bool) -> usize {
    while i < b.len() {
        if escapes && b[i] == b'\\' {
            i += 2;
        } else if b[i..].starts_with(end) {
            return i + end.len();
        } else {
            i += 1;
        }
    }
    b.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profondeur_normale_acceptee() {
        let t = "version = 1\n[[vaults]]\nid = 'a'\nx = [[1, 2], [3, {a = [4]}]]\n[vaults.folders.\"01-Cours\"]\n";
        assert!(check(t).is_ok());
    }

    #[test]
    fn imbrication_excessive_refusee() {
        let t = format!("x = {}{}\n", "[".repeat(65), "]".repeat(65));
        assert!(check(&t).is_err());
        let t = format!("x = {}1{}\n", "{a = ".repeat(65), "}".repeat(65));
        assert!(check(&t).is_err());
    }

    #[test]
    fn crochets_dans_chaines_et_commentaires_ignores() {
        let many = "[".repeat(500);
        for t in [
            format!("x = \"{many}\"\n"),
            format!("x = '{many}'\n"),
            format!("x = \"\"\"\n{many}\n\"\"\"\n"),
            format!("x = '''\n{many}\n'''\n"),
            format!("# {many}\nx = 1\n"),
            format!("x = \"a\\\"{many}\"\n"),
        ] {
            assert!(check(&t).is_ok(), "{}", &t[..20]);
        }
    }
}
