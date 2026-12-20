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
    body: "The menu brings together Home, Search and Drop, then your activity. Open Settings to configure vaults, models and watched folders.",
  },
  home: {
    title: "The dashboard",
    body: "Explore your notes and their connections in Cortex. Scroll down to follow active imports and review proposed changes.",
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
    body: "Home highlights notes to check. Open review to read the changes and accept or reject. Depending on the vault policy, some notes can be applied automatically.",
  },
  vaults: {
    title: "Your vaults",
    body: "In Settings, find your Obsidian vaults, their writing policies and the tools that maintain their links.",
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
    body: "Open this command in the sidebar, or press ⌘K (Ctrl+K). Find a screen or run an action from your keyboard.",
  },
  pause: {
    title: "A pause within reach",
    body: "At the bottom of the menu, pause or resume processing. Files stay in the queue until you resume.",
  },
  notifications: {
    title: "Your notifications",
    body: "The bell at the bottom of the menu gathers events and actions that need your attention.",
  },
  "cli-updates": {
    title: "The CLI and updates",
    body: "Install the `sy` command in one click to drive Synapse from a terminal or an agent. Just below, turn on update checks if you want: the installer is only opened if its signature is valid.",
  },
  settings: {
    title: "Settings",
    body: "Configure everything here: vaults, sources, models, appearance and the starting questionnaire. After your first launch, you can also restart this tour.",
  },
};
