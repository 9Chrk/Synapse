# Ajouter une question au QCM (aucun code)

Éditer `presets/questionnaire.yaml` (ou une copie dans `<config>/presets/`) :
```yaml
- id: ascii_background
  question: "Activer le fond ASCII ?"
  question_en: "Enable the ASCII background?"
  kind: single            # single | multi | text | path | number
  default: oui
  options:
    - { id: oui, label: "Oui", label_en: "Yes", effects: [{ set: { "app.ascii_background": true } }] }
    - { id: non, label: "Non", label_en: "No", effects: [{ set: { "app.ascii_background": false } }] }
  # next: { oui: autre_question }      # branchement
  # only_if: "llm_mode=api"            # affichée seulement si…
```
Effets : `{ preset: profiles/x.toml }` (fusion profonde) ou `{ set: { chemin.pointé: valeur } }`.
Dans `vaults`, `providers`, `watchers`, un segment désigne l'élément par `id` (`vaults.main.policy`).
Réponse libre : `{{value}}` (texte) ou `{{number}}`.

Presets d'usage : `docs/extending/add-preset.md`.

Fournir `question_en`, `label_en` et, si nécessaire, `help_en` pour la variante anglaise. Les champs français servent de repli aux anciens questionnaires.

Pour un modèle API, l’effet `{ set: { "providers.{{choice:api_provider}}.model_fast": "{{model}}" } }` résout le fournisseur à partir d’un choix simple déclaré. Le moteur vérifie l’identifiant du modèle avant de construire le profil. Ne jamais demander de clé API dans une réponse libre.

Exécuter `cargo test -p sy-onboarding`, puis `just gen-questionnaire` pour mettre à jour le questionnaire du mode démo. Le contrôle `just lint` vérifie sa concordance avec le fichier embarqué.
Garder `custom_needs` en dernière question.
