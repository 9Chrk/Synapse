// Textes anglais de la visite guidée, par identifiant d'étape (mêmes ids que `steps.ts`, vérifié par steps.test.ts).
export const TOUR_UI_EN = {
  prev: "Previous",
  next: "Next",
  finish: "Finish",
  skip: "Skip",
  label: "Guided tour",
  restart: "Restart the guided tour",
};

export const TOUR_TEXT_EN: Record<string, { title: string; body: string }> = {
  nav: {
    title: "The menu, on the left",
    body: "Screens are grouped by use: Home, Search, Drop, then Activity, Configuration and Settings. Click a name to go there, or use ⌘ + a digit.",
  },
  home: {
    title: "The dashboard",
    body: "Home sums up your day: notes to review, jobs in progress, live activity and the Cortex graph.",
  },
  drop: {
    title: "Drop your files here",
    body: "Drag a PDF, a note or an image, paste text or type paths. The app reads the content, summarizes it and prepares a note for your Obsidian vault.",
  },
  queue: {
    title: "The queue",
    body: "Everything being processed goes through here. You can pause, change the priority or cancel a file.",
  },
  review: {
    title: "You approve before anything is written",
    body: "Nothing enters your vault without your consent: you see the plan, you accept or reject. What you accept stays undoable in the history.",
  },
  vaults: {
    title: "Your vaults",
    body: "Here you find your Obsidian vaults: their quality, their links, and the gardening that tidies the graph for you.",
  },
  routing: {
    title: "Rules and ready-made rules",
    body: "Routing decides where each file goes. Don't feel like writing everything? Ready-made rules are added in one click, without overwriting anything.",
  },
  watch: {
    title: "Watched folders",
    body: "Point to a folder (Downloads, scans…): everything arriving there goes to the right vault on its own, without you dragging anything.",
  },
  models: {
    title: "Models and budget",
    body: "Pick which LLM works for you (API, local or agent) and set a token or cost limit. The app stops before going over it.",
  },
  machine: {
    title: "Your machine, spared",
    body: "If your computer heats up or the battery runs low, the app slows down on its own. Here you pick your profile: quiet, balanced or full speed.",
  },
  howto: {
    title: "A file's journey",
    body: "Want to understand what happens when you drop a file? This screen shows it step by step, from its arrival to the note in your vault.",
  },
  palette: {
    title: "Quick search",
    body: "Press ⌘K (or Ctrl+K) to go anywhere or run an action without touching the mouse.",
  },
  "cli-updates": {
    title: "The CLI and updates",
    body: "Install the `sy` command in one click to drive Synapse from a terminal or an agent. Just below, turn on update checks if you want: the installer is only opened if its signature is valid.",
  },
  settings: {
    title: "Settings",
    body: "Theme, animated background, starting questionnaire… And if you want to see this tour again, you can restart it here anytime.",
  },
};
