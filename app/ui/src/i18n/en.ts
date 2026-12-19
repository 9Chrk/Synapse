import type { frCore } from "./fr";
import type { Dict } from "./index";
import { common } from "./screens/common";
import { shell } from "./screens/shell";
import { vaults } from "./screens/vaults";
import { review } from "./screens/review";
import { drop } from "./screens/drop";
import { home } from "./screens/home";
import { cortex } from "./screens/cortex";
import { llm } from "./screens/llm";
import { settings } from "./screens/settings";
import { search } from "./screens/search";
import { routing } from "./screens/routing";
import { history } from "./screens/history";
import { watch } from "./screens/watch";
import { machine } from "./screens/machine";
import { queue } from "./screens/queue";
import { audit } from "./screens/audit";
import { notif } from "./screens/notif";
import { splash } from "./screens/splash";
import { recovery } from "./screens/recovery";
import { onb } from "./screens/onb";
import { updates } from "./screens/updates";

// Traduction anglaise : `Dict` impose exactement les clés de `fr.ts` (ni manque, ni surplus).
/** Traduction du socle (`frCore`). */
const core: { [K in keyof typeof frCore]: string } = {
  "nav.home": "Home",
  "nav.home.blurb": "Your note brain and live activity.",
  "nav.search": "Search",
  "nav.search.blurb": "Search all your vaults: titles, tags and content.",
  "nav.drop": "Drop",
  "nav.drop.blurb": "Files, paths or pasted text: pick the vault and follow each drop.",
  "nav.review": "To review",
  "nav.review.blurb": "Writes waiting for your approval before they reach the vault.",
  "nav.queue": "In progress",
  "nav.queue.blurb": "What is being processed: priority, pause, cancel, retry.",
  "nav.history": "History",
  "nav.history.blurb": "What was written, file by file — and how to undo it.",
  "nav.watch": "Sources",
  "nav.watch.blurb": "Watched folders and what they send to your vaults.",
  "nav.routing": "Routing",
  "nav.routing.blurb": "Where each file goes, and which model handles it.",
  "nav.models": "Models",
  "nav.models.blurb": "Your LLMs: switches, usage, guided setup.",
  "nav.vaults": "Vaults",
  "nav.vaults.blurb": "Your Obsidian vaults: what comes in, what may go out, how they are organised.",
  "nav.settings": "Settings",
  "nav.settings.tab": "General",
  "nav.settings.blurb": "Appearance, guided setup, advanced profile.",
  "nav.machine": "Machine",
  "nav.machine.blurb": "Temperature, load, battery: how the app throttles itself.",
  "nav.audit": "Security",
  "nav.audit.blurb": "Allowed network, guarantees and audit log.",
  "nav.howto": "How it works",
  "nav.howto.blurb": "The journey of a file, from its arrival to the note in your vault.",
  "nav.onboarding": "Guided setup",
  "nav.onboarding.blurb": "A few questions to prepare your profile.",
  "section.start": "Essentials",
  "section.activity": "Activity",
  "section.config": "Configuration",
  "section.system": "System",

  "shell.settingsGroup": "Settings",
  "shell.foldSection": "Collapse section",
  "shell.unfoldSection": "Expand section",
  "shell.expandSidebar": "Expand sidebar",
  "shell.collapseSidebar": "Collapse sidebar",
  "shell.sidebarTitle": "{action} sidebar ({mod}B)",
  "shell.expand": "Expand",
  "shell.collapse": "Collapse",
  "shell.tools": "Tools",
  "shell.pendingTitle": "Pending jobs and estimate",
  "shell.pending": "{n} pending · {tokens} tok",
  "shell.paletteTitle": "Command palette ({mod}K)",
  "shell.tabsOf": "Sections of {page}",

  "palette.label": "Command palette and note search",
  "palette.placeholder": "Search a note, go to a screen, run an action…",
  "palette.empty": "No results",
  "palette.navigate": "navigate",
  "palette.open": "open",
  "palette.close": "close",
  "palette.group.goto": "Go to",
  "palette.group.actions": "Actions",
  "palette.group.notes": "Notes",
  "palette.group.vaults": "Vaults",
  "palette.group.globalKeys": "Global shortcuts",
  "palette.group.reviewKeys": "Review shortcuts",
  "palette.shortcutsQuery": "Shortcuts",
  "palette.appearance": "Appearance",
  "palette.history": "History",
  "palette.key": "Key {key}",
  "palette.light": "Use light theme",
  "palette.dark": "Use dark theme",
  "palette.pauseAll": "Pause everything",
  "palette.resumeAll": "Resume everything",
  "palette.undoWarning": "This will undo writes to all vaults from the last hour. Files modified since then will be kept and reported.",
  "palette.confirmUndo": "Confirm undo",
  "palette.undoHour": "Undo the writes of the last hour",
  "palette.refresh": "Refresh",
  "palette.kb.palette": "Open the command palette",
  "palette.kb.help": "Show this shortcut cheat sheet",
  "palette.kb.side": "Collapse / expand the sidebar",
  "palette.kb.notif": "Notification centre",
  "palette.kb.pause": "Pause / resume everything",
  "palette.kb.close": "Close a window or drawer",
  "palette.kb.escape": "Esc",
  "palette.rev.nav": "Review — Next / previous",
  "palette.rev.approve": "Review — Approve the selected plan",
  "palette.rev.edit": "Review — Edit the selected plan",
  "palette.rev.inbox": "Review — Send to Inbox",
  "palette.rev.reject": "Review — Reject the selected plan",
  "palette.rev.undo": "Review — Undo the last write",
  "palette.garden": "Tidy vault {vault}",
  "palette.gardened": "{n} file(s) updated",
  "palette.openedInObsidian": "Opening in Obsidian: {title}",

  "settings.language": "Interface language",
  "settings.languageHint": "French or English. Notes written in your vaults keep their own language.",
  "settings.languageSaved": "Interface in English.",

  "updates.title": "Updates",
  "updates.intro":
    "Synapse only queries the project's GitHub releases, over HTTPS. The installer is opened only after its signature is verified. Every request shows up in Security.",
  "updates.auto": "Check automatically",
  "updates.autoHint": "At most every 12 h, never blocking when offline.",
  "updates.autoLabel": "Check for updates automatically",
  "updates.autoOn": "Automatic check enabled (at most every 12 h).",
  "updates.autoOff": "Automatic check disabled.",
  "updates.checkNow": "Check now",
  "updates.checking": "Checking…",
  "updates.install": "Update and restart",
  "updates.installing": "Downloading and verifying…",
  "updates.retry": "Retry",
  "updates.later": "Later",
  "updates.hideLabel": "Hide until next launch",
  "updates.available": "is available",
};

/** Dictionnaire complet : socle puis dictionnaires d'écran (`screens/`). */
export const en: Dict = {
  ...core,
  ...common.en,
  ...shell.en,
  ...vaults.en,
  ...review.en,
  ...drop.en,
  ...home.en,
  ...cortex.en,
  ...llm.en,
  ...settings.en,
  ...search.en,
  ...routing.en,
  ...history.en,
  ...watch.en,
  ...machine.en,
  ...queue.en,
  ...audit.en,
  ...notif.en,
  ...splash.en,
  ...recovery.en,
  ...onb.en,
  ...updates.en,
  // @screens-en
};
