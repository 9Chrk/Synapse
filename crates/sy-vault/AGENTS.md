# sy-vault — SEULE écriture de coffre

**Rôle** : applique les `WritePlan` ; archive brute immuable ; annulation ; `.obsidian/graph.json` (couleurs).

**Invariants (testés dans `tests/security.rs`)**
- **Jail** : relatif, lexicalement sûr, segments portables (noms réservés Windows), ancêtre canonicalisé sous la racine, cible non symlink.
- Dossier de premier niveau autorisé (inbox toujours).
- Plan tout-ou-rien : simulation complète avant écriture, rollback si échec en cours.
- Empreinte (`base`) ≠ disque ⇒ `Conflict` (Obsidian/synchro a modifié) ⇒ replanification + revue.
- Jamais d'écrasement : `CreateNote` sur un fichier existant ⇒ section datée. Notes `sy_lock: true` / `kb_lock: true` intouchables.
- Frontmatter : clés filtrées, valeurs échappées (pas d'injection YAML).
- Annulation refusée si le fichier a été modifié depuis.
- `purge_raw_archive` : **seule exception de suppression** ; uniquement le dossier d'archive, jail, jamais un symlink, sha256 vérifié (sinon `Conflict`).
- `AppendBullet` d'un lien `[[cible|…]]` : doublon jugé sur la cible exacte (pas de similarité floue : `cours-1` vs `cours-2`).
- `render.rs` est pur et partagé avec l'aperçu de revue : ce qui est montré = ce qui est écrit (`replace_marked_block`, `prune_bullets`, `archive_section` exigent des marqueurs valides / des puces exactes / une archive cible préalablement créée, et restent 100 % annulables).

**Tests** : `cargo test -p sy-vault`

**Premier lancement** — `Vault::bootstrap` prépare la racine choisie puis appelle `Vault::open`. Un volume déjà configuré doit passer par `open` pour éviter la création silencieuse d’un double local quand le volume manque. Toute note passe par un `WritePlan`.
