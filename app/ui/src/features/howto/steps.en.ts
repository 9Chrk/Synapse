// « How it works » en anglais : mêmes ids, glyphes et pages que `steps.ts` (vérifié par steps.test.ts).
import type { HowtoStep } from "./steps";

export const HOWTO_UI_EN = {
  eyebrow: "A file's journey",
  intro: "Here is what happens to a file, from its arrival to the note in your vault. Choose a step or start playback.",
  file: "Your file",
  prev: "Previous step",
  next: "Next step",
  play: "Play",
  pause: "Pause",
  stepOf: (i: number, n: number) => `Step ${i} of ${n}`,
  whereTitle: "Where to see it in the app",
  reduced: "Reduced motion: move step by step with the buttons.",
};

export const HOWTO_STEPS_EN: HowtoStep[] = [
  { id: "arrive", glyph: "◎", title: "A file arrives", body: "You drop it in Drop, or it lands in a watched source. The app spots it right away and puts it in the queue.", where: [{ page: "drop", label: "Drop" }, { page: "watch", label: "Sources" }] },
  { id: "convert", glyph: "≡", title: "Detection and conversion", body: "The app recognizes the file type (PDF, image, note…) then turns it into plain text the AI can read. The original file is kept as is.", where: [{ page: "queue", label: "Queue" }] },
  { id: "redact", glyph: "⊘", title: "Masking secrets", body: "Passwords, keys and sensitive numbers are hidden before anything is sent. The raw text with your secrets never leaves your machine.", where: [{ page: "audit", label: "Security" }] },
  { id: "sensitivity", glyph: "◐", title: "Sensitivity", body: "The app assesses how private the content is. The more sensitive, the more careful it is: it can ask for your opinion or stay local.", where: [{ page: "vaults", label: "Vaults" }] },
  { id: "route", glyph: "⇄", title: "Routing: where does it go?", body: "Your rules decide which vault and which folder the note goes to. Without a matching rule, the AI proposes where to file it.", where: [{ page: "routing", label: "Routing" }] },
  { id: "model", glyph: "∴", title: "Choosing the model", body: "The app picks which AI will work, based on your budget and your machine's state. If the limit is reached or the computer heats up, it waits or slows down.", where: [{ page: "models", label: "Models" }, { page: "machine", label: "Machine" }] },
  { id: "propose", glyph: "✦", title: "The AI proposes", body: "The AI summarizes the text and proposes a note, in a strict format. The code checks every field and never runs what it writes: it suggests, nothing more.", where: [{ page: "models", label: "Models" }] },
  { id: "plan", glyph: "▤", title: "Write plan", body: "The notes to create are gathered in a precise plan: which files, where, with what content. This plan, and only it, can touch your vault.", where: [{ page: "review", label: "Review" }, { page: "home", label: "Home" }] },
  { id: "review", glyph: "◇", title: "Your review, if needed", body: "If the note is delicate or the app hesitates, it shows you the plan before writing. You accept, edit or reject.", where: [{ page: "review", label: "Review" }, { page: "home", label: "Home" }] },
  { id: "write", glyph: "▣", title: "Safe, undoable writing", body: "The note is written in one go, never erasing or overwriting what exists. Any doubt? You can undo the write from the history.", where: [{ page: "history", label: "History" }, { page: "vaults", label: "Vaults" }] },
  { id: "find", glyph: "⌕", title: "Find it, here or from an agent", body: "Hybrid search mixes exact words and close meaning to find a note even with a poor name. A coding agent can run the same search with `sy mcp`, and propose a note that goes through your review.", where: [{ page: "search", label: "Search" }] },
  { id: "maintain", glyph: "✿", title: "Maintain and back up", body: "Gardening adds links and colors the graph; consolidation archives old recaps and merges duplicates. Each vault can also be backed up in Git, and pushed to your repository if you decide to.", where: [{ page: "vaults", label: "Vaults" }] },
];
