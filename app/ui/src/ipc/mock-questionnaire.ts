// Copie de présentation du questionnaire. Régénérer avec `just gen-questionnaire`.
import type { Question } from "./api";

export const MOCK_QUESTIONNAIRE: Question[] = [
  {
    "default": "~/Obsidian/Main",
    "id": "vault_path",
    "kind": "path",
    "next": {},
    "options": [],
    "question": "Où se trouve ton coffre Obsidian ? (existant, ou dossier à créer)",
    "question_en": "Where is your Obsidian vault? (an existing folder or one to create)"
  },
  {
    "id": "usage",
    "kind": "multi",
    "next": {},
    "options": [
      {
        "id": "cours",
        "label": "Cours / études",
        "label_en": "Courses and study"
      },
      {
        "id": "dev",
        "label": "Mémoire technique de dev",
        "label_en": "Developer knowledge base"
      },
      {
        "id": "recherche",
        "label": "Recherche / lectures",
        "label_en": "Research and reading"
      },
      {
        "id": "perso",
        "label": "Vie perso / admin",
        "label_en": "Personal records and admin"
      },
      {
        "id": "pro",
        "label": "Travail / réunions / clients",
        "label_en": "Work, meetings and clients"
      },
      {
        "id": "veille",
        "label": "Lecture / veille (articles, newsletters)",
        "label_en": "Reading list and newsletters"
      },
      {
        "id": "journal",
        "label": "Journal du quotidien",
        "label_en": "Daily journal"
      },
      {
        "id": "recettes",
        "label": "Recettes de cuisine",
        "label_en": "Recipes"
      }
    ],
    "question": "À quoi va servir ton coffre principalement ?",
    "question_en": "What will you mostly use your vault for?"
  },
  {
    "default": "keep",
    "id": "structure",
    "kind": "single",
    "next": {},
    "options": [
      {
        "id": "para",
        "label": "PARA (Projets, Domaines, Ressources, Archives)",
        "label_en": "PARA (Projects, Areas, Resources, Archives)"
      },
      {
        "id": "zettel",
        "label": "Zettelkasten (notes atomiques)",
        "label_en": "Zettelkasten (atomic notes)"
      },
      {
        "id": "johnny",
        "label": "Johnny.Decimal (10-19, 20-29…)",
        "label_en": "Johnny.Decimal (10–19, 20–29…)"
      },
      {
        "id": "keep",
        "label": "Garde la mienne (détection automatique des dossiers)",
        "label_en": "Keep my folders (detect them automatically)"
      }
    ],
    "question": "Quelle organisation de dossiers veux-tu ?",
    "question_en": "How would you like to organise your folders?"
  },
  {
    "default": "local",
    "id": "llm_mode",
    "kind": "single",
    "next": {
      "agent": "agent_choice",
      "api": "api_provider",
      "local": "local_model"
    },
    "options": [
      {
        "id": "local",
        "label": "100 % local (Ollama…) — rien ne sort",
        "label_en": "Local only (Ollama) — nothing leaves your computer"
      },
      {
        "id": "api",
        "label": "Clé API (Anthropic, OpenAI, Mistral…)",
        "label_en": "API key (Anthropic, OpenAI, Mistral…)"
      },
      {
        "id": "agent",
        "label": "Mon agent CLI (Claude Code, Codex, Gemini…)",
        "label_en": "My CLI agent (Claude Code, Codex, Gemini…)"
      },
      {
        "id": "none",
        "label": "Pas d'IA : classement par règles seulement",
        "label_en": "No AI — organise using rules only"
      }
    ],
    "question": "Quel moteur d'IA veux-tu utiliser ?",
    "question_en": "Which AI engine would you like to use?"
  },
  {
    "id": "api_provider",
    "kind": "single",
    "next": {},
    "only_if": "llm_mode=api",
    "options": [
      {
        "id": "anthropic",
        "label": "Anthropic",
        "label_en": "Anthropic"
      },
      {
        "id": "openai",
        "label": "OpenAI",
        "label_en": "OpenAI"
      },
      {
        "id": "mistral",
        "label": "Mistral",
        "label_en": "Mistral"
      },
      {
        "id": "openrouter",
        "label": "OpenRouter",
        "label_en": "OpenRouter"
      }
    ],
    "question": "Quel fournisseur API ? (la clé sera demandée ensuite et rangée dans le trousseau)",
    "question_en": "Which API provider? (you will save your key in the system keychain later)"
  },
  {
    "help": "Indique l’identifiant exact donné par le fournisseur. Tu ajouteras la clé API séparément dans Modèles.",
    "help_en": "Enter the exact model ID from your provider. You will add the API key separately in Models.",
    "id": "api_model",
    "kind": "text",
    "next": {},
    "only_if": "llm_mode=api",
    "options": [],
    "question": "Quel modèle veux-tu utiliser ?",
    "question_en": "Which model would you like to use?"
  },
  {
    "id": "agent_choice",
    "kind": "single",
    "next": {
      "claude": "sensitivity",
      "codex": "sensitivity",
      "gemini": "sensitivity"
    },
    "only_if": "llm_mode=agent",
    "options": [
      {
        "id": "claude",
        "label": "Claude Code",
        "label_en": "Claude Code"
      },
      {
        "id": "codex",
        "label": "Codex",
        "label_en": "Codex"
      },
      {
        "id": "gemini",
        "label": "Gemini CLI",
        "label_en": "Gemini CLI"
      }
    ],
    "question": "Quel agent CLI ? (il doit déjà être installé et connecté)",
    "question_en": "Which CLI agent? (it must already be installed and signed in)"
  },
  {
    "default": "qwen2.5:7b",
    "id": "local_model",
    "kind": "text",
    "next": {},
    "only_if": "llm_mode=local",
    "options": [],
    "question": "Quel modèle local utiliser ? (doit être installé dans Ollama)",
    "question_en": "Which local model? (it must be installed in Ollama)"
  },
  {
    "default": "private",
    "help": "« secret » = ne quitte jamais la machine (LLM local uniquement).",
    "help_en": "Secret notes never leave your computer. Only a local model can process them.",
    "id": "sensitivity",
    "kind": "single",
    "next": {},
    "options": [
      {
        "id": "public",
        "label": "Publiques (rien de sensible)",
        "label_en": "Public (no sensitive content)"
      },
      {
        "id": "private",
        "label": "Privées (cloud autorisé après masquage des secrets)",
        "label_en": "Private (cloud allowed after secrets are masked)"
      },
      {
        "id": "secret",
        "label": "Secrètes (100 % local)",
        "label_en": "Secret (local only)"
      }
    ],
    "question": "Par défaut, tes notes sont plutôt…",
    "question_en": "How private are your notes by default?"
  },
  {
    "default": "review",
    "id": "automation",
    "kind": "single",
    "next": {},
    "options": [
      {
        "id": "review",
        "label": "Je valide tout (recommandé au début)",
        "label_en": "I review everything (recommended to start)"
      },
      {
        "id": "auto",
        "label": "Auto si la confiance est haute (≥ 0,8)",
        "label_en": "Apply automatically at high confidence (at least 0.8)"
      },
      {
        "id": "full",
        "label": "Auto total (tout est appliqué, annulable)",
        "label_en": "Apply everything automatically (can be undone)"
      }
    ],
    "question": "Quel niveau d'automatisation ?",
    "question_en": "How much would you like to automate?"
  },
  {
    "id": "file_types",
    "kind": "multi",
    "next": {},
    "options": [
      {
        "id": "pdf",
        "label": "PDF",
        "label_en": "PDF"
      },
      {
        "id": "office",
        "label": "Word / LibreOffice",
        "label_en": "Word / LibreOffice"
      },
      {
        "id": "web",
        "label": "Pages web enregistrées (HTML)",
        "label_en": "Saved web pages (HTML)"
      },
      {
        "id": "all",
        "label": "Un peu de tout",
        "label_en": "A bit of everything"
      }
    ],
    "question": "Quels types de fichiers vas-tu déposer ?",
    "question_en": "What kinds of files will you add?"
  },
  {
    "id": "watch_dir",
    "kind": "path",
    "next": {},
    "options": [],
    "question": "Un dossier à surveiller ? (laisser vide pour aucun)",
    "question_en": "Which folder should Synapse watch? (leave blank for none)"
  },
  {
    "default": "fr",
    "id": "language",
    "kind": "single",
    "next": {},
    "options": [
      {
        "id": "fr",
        "label": "Français",
        "label_en": "French"
      },
      {
        "id": "en",
        "label": "English",
        "label_en": "English"
      }
    ],
    "question": "Langue de l’interface et des nouvelles notes ?",
    "question_en": "Language for the interface and new notes?"
  },
  {
    "default": "5",
    "id": "budget",
    "kind": "number",
    "next": {},
    "options": [],
    "question": "Budget mensuel maximum pour les IA cloud (USD, 0 = pas de limite) ?",
    "question_en": "Maximum monthly cloud AI budget? (USD, 0 for no global limit)"
  },
  {
    "help": "Génère CUSTOM_NEEDS.md + un prompt prêt à coller dans ton agent.",
    "help_en": "Creates CUSTOM_NEEDS.md with a prompt you can paste into your agent.",
    "id": "custom_needs",
    "kind": "text",
    "next": {},
    "options": [],
    "question": "Un besoin que ces options ne couvrent pas ? (texte libre, facultatif)",
    "question_en": "Anything else you need? (optional)"
  },
];
