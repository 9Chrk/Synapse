# sy-secrets

**Rôle** : **seul** accès au trousseau de l'OS (Keychain / Credential Manager / Secret Service). `MemoryStore` pour les tests et `SY_SECRETS=memory`.

**Invariants**
- API publique : `set`, `delete`, `has`. Lecture (`reveal_for_provider`) réservée au client HTTP de `sy-llm`.
- `Secret` masque sa valeur dans `Debug`/`Display` et efface sa mémoire au `drop`.
- Ids validés, valeurs sans retour à la ligne.

**Tests** : `cargo test -p sy-secrets`
