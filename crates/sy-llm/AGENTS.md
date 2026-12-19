# sy-llm — SEUL crate réseau

**Réponses HTTP** — `ureq` peut renvoyer les 3xx dans `Ok`. Le téléchargement et la capture web n’acceptent le corps que sur HTTP 200. Chaque saut doit repasser la validation de destination avant le GET suivant. Les fournisseurs refusent toute redirection. Ne jamais journaliser une URL de téléchargement temporaire.

**Livraison de l'application** — Avec une clé publique configurée, `update::check` vérifie les octets de `latest.json` avec `latest.json.sig` avant d'interpréter le manifeste. `download_verified` contrôle également l'installeur. Les tests de signature sont hors ligne. `cargo test --locked -p sy-llm --example verify_release` couvre le contrôle de distribution et `sh scripts/check-release-assets.sh DOSSIER sy-v1.0.0 --signed` l'applique à l'inventaire réel décrit dans `docs/RELEASE.md`.

**Rôle** : fournisseurs HTTP (Anthropic, OpenAI-compatible, Ollama) derrière `sy_types::provider::Provider`, garde-fou d'egress, sélection du fournisseur (`select`), prix (`pricing`), mises à jour de l'app (`update` : manifeste figé, liste blanche GitHub, signature minisign avec `update.pub`, ADR 0009).

**Invariants (`egress.rs`)**
- Liste blanche dérivée du profil (agents CLI exclus) ; vérification fournisseur + hôte + port + schéma.
- HTTPS obligatoire hors boucle locale ; identifiants dans l'URL refusés ; **0 redirection** sur les appels LLM, et redirections validées/bornées (max 5 sauts, aucun saut HTTP ni IP privée, 5 Mio / 15 s) pour `web-clipper` (`fetch_public_url_with_final`).
- DNS filtré : un hôte distant ne résout pas vers une IP privée (anti-rebinding) ; un local ne résout que vers la boucle ; `web-clipper` rejette en plus toute IP littérale privée/réservée avant connexion.
- Pas de proxy implicite. Chaque tentative (autorisée ou refusée, y compris les blocages SSRF précoces) → `EgressSink` (hash du payload, jamais le contenu).
- Un contenu `secret` n'est jamais envoyé à un fournisseur non local (vérifié avant tout réseau).
- Appels annulables en < 1 s (`run_cancellable`).

**Sélection** : routage explicite > repli local si le routé est en pause > ordre de la politique ; jamais de bascule silencieuse vers le cloud.

**Fournisseurs (v2)** : `enabled = false` ignoré par `select` (routé + désactivé = comme en pause : repli local ou `Err Config`) ; tri par `priority` puis ordre de déclaration. **Détection** (`detect.rs`) : `probe_ollama` ne contacte que http + 127.0.0.1/localhost/[::1] (refus sans connexion sinon, 0 redirection).

**Étendre** : `docs/extending/add-provider.md`.

**Tests** : `cargo test -p sy-llm` (faux serveurs HTTP locaux : redirection non suivie, hôte non déclaré jamais contacté, annulation).

**Routage (D2)** : `route.rs` (pur) — `resolve(profile, classification, paused) -> RoutePlan` (première route correspondante et utilisable, sinon `select(Distill)`), `select_classifier` (auto : local uniquement). Prédicat partagé `usable_kind`.

Un échec d’établissement de connexion HTTP est renvoyé comme
`ProviderUnreachable`, avec l’identifiant du fournisseur. Le moteur d’ingestion
peut ainsi mettre ce fournisseur en pause. Les réponses HTTP 429 et 5xx gardent
le chemin de réessai par job.
