// Glossaire anglais des bulles d'aide « ? » : mêmes termes que `glossary.ts` (vérifié par help.test.ts).
import type { GlossaryEntry } from "./glossary";

export const GLOSSARY_EN: Record<string, GlossaryEntry> = {
  "mises-a-jour": {
    label: "Updates",
    text: "Synapse can check, at most every 12 h, whether a new version is published on GitHub. The downloaded installer is only opened if its signature matches the project's key: a modified file is refused. It's off by default.",
  },
  mcp: {
    label: "MCP server",
    text: "`sy mcp` lets a coding agent (Claude Code, Codex…) search your vaults and propose notes. It can't write anything on its own: every proposed note goes through the same review and stays undoable.",
  },
  consolidation: {
    label: "Consolidation",
    text: "A deterministic clean-up of your memory: old recaps are archived and duplicate bullets merged. Nothing is deleted, and `--dry-run` shows the changes before making them.",
  },
  "synchro-git": {
    label: "Git sync",
    text: "Each vault can be backed up in Git, then pushed to your own repository if you turn it on. It's off by default and visible in the audit log.",
  },
  "revue-lot": {
    label: "Batch review",
    text: "Tick several plans to accept them, send them to the Inbox or reject them in one go. “Accept ≥ 85 %” only approves the plans the AI is very sure about.",
  },
  "cli-sy": {
    label: "sy CLI",
    text: "The sy command does, in a terminal, everything the app does: drop a file, search the vaults, review the writes. Coding agents use it too. It ships with Synapse; installing it makes it available everywhere.",
  },
  "recherche-hybride": {
    label: "Hybrid search",
    text: "Search combines exact words and the meaning of sentences, thanks to a small local model (embeddings). “authentication problem” then finds a note about “JWT 401”. Without that model, it looks for the words as they are.",
  },
  coffre: {
    label: "Vault",
    text: "A vault is an Obsidian folder where the app files your notes. You can have several (courses, work, personal). The app only writes into the folders you allowed.",
  },
  pipeline: {
    label: "Pipeline",
    text: "The chain of steps each file goes through: reading, masking secrets, summary by the AI, then writing the note. You can follow it step by step in “How it works”.",
  },
  revue: {
    label: "Review",
    text: "Before writing into your vault, the app can show you what it plans to do. You accept or reject. Nothing is written without your consent when a review is requested.",
  },
  sensibilite: {
    label: "Sensitivity",
    text: "It says how private a content is (public, personal, confidential). The more sensitive, the more careful the app: for instance, it can keep the file on your machine or ask for your opinion.",
  },
  budget: {
    label: "Budget",
    text: "A token or cost limit per day or per month. When it's reached, the app puts the AI on hold instead of going over. Conversion and masking carry on.",
  },
  routage: {
    label: "Routing",
    text: "The rules that decide where each file goes (which vault, which folder) and which model processes it. The first matching case wins.",
  },
  thermique: {
    label: "Thermal mode",
    text: "If your computer heats up or the battery runs low, the app slows down on its own to spare it. The mode sets how much: quiet, balanced or full speed.",
  },
  "dossier-suivi": {
    label: "Watched folder",
    text: "A folder on your machine that the app watches. Each new file arriving there goes to the right vault on its own, without you dragging it.",
  },
  preset: {
    label: "Ready-made rule",
    text: "A set of rules already written (courses, code, journal…). You add it in one click. It's added to your rules without overwriting anything.",
  },
  fournisseur: {
    label: "Provider and model",
    text: "A provider is where the AI comes from: an online service (API), a program on your machine or a command-line agent. A model is the precise “brain” you pick from it.",
  },
  annulation: {
    label: "Undo",
    text: "Each write can be undone for a while. The app puts the vault back as it was, without deleting anything else.",
  },
  plan: {
    label: "Write plan",
    text: "The exact list of what the app wants to write: which notes, where, with what content. The code checks the plan, then writes it. The AI only proposes.",
  },
  token: {
    label: "Token",
    text: "A small piece of text (about three quarters of a word). The AI counts in tokens, and that's what makes the cost vary.",
  },
};
