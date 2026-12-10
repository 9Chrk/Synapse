// États vides en anglais : mêmes clés que `empty.ts` (vérifié par help.test.ts).
import type { EmptyText } from "./empty";

export const EMPTY_EN: Record<string, EmptyText> = {
  queue: {
    title: "Nothing in the queue",
    why: "Here you see each file being processed. It's empty because no file has arrived (or none matches this filter).",
    action: { label: "Drop a file", to: "drop" },
  },
  review: {
    title: "Nothing to review for now",
    why: "When the app wants to write a note and waits for your consent, the plan shows up here. Everything already handled is in the history.",
    action: { label: "See the history", to: "history" },
  },
  history: {
    title: "No write yet",
    why: "Each note written into a vault is listed here, with a button to undo it. It's empty because no file has been processed all the way yet.",
    action: { label: "Drop a file", to: "drop" },
  },
  watch: {
    title: "No watched folder",
    why: "A watched folder sends its new files to a vault on its own. You don't have one yet: click “+ Add” just above. Drag and drop on Home works without it.",
  },
  models: {
    title: "No model configured",
    why: "Without a model, the app can read and file your files, but not summarize them. A wizard detects what's already installed on your machine.",
  },
  destinations: {
    title: "No destination rule",
    why: "Without a rule, the AI picks where to file each file. To decide yourself, add a rule or a ready-made rule.",
    action: { label: "See the ready-made rules", to: "routing" },
  },
  routes: {
    title: "No model route",
    why: "Without a route, each file goes to the default model. Add a route to send some files to another model.",
    action: { label: "See the models", to: "models" },
  },
  presets: {
    title: "No ready-made rule found",
    why: "Ready-made rules come from the app's presets folder. It's empty or missing. You can write your own rules by hand.",
  },
  audit: {
    title: "No network egress recorded",
    why: "Each call to the Internet is logged here. It's empty because the app hasn't sent anything yet: that's normal if you only use local models.",
    action: { label: "See the models", to: "models" },
  },
  hosts: {
    title: "No allowed host",
    why: "The app can't reach any site. Hosts are added when you configure an online model.",
    action: { label: "Configure a model", to: "models" },
  },
  plugins: {
    title: "No plugin installed",
    why: "A plugin transforms a file's text before it reaches the vault, in a sandbox with no network or disk access. Put a plugin folder in plugins/ or in your configuration folder, then reload.",
  },
  activity: {
    title: "Nothing running",
    why: "Each step of a file will show up here as soon as it arrives.",
    action: { label: "Add a watched folder", to: "watch" },
  },
};
