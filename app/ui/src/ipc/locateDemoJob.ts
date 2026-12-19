import type { HistoryEntry, Job, JobState } from "./api";

/** Reproduit l'ordre de la liste de démo sans trier en place les tâches simulées. */
export function locateDemoJob(
  id: string, states: JobState[], jobs: Job[], history: HistoryEntry[], orderedByDate = false,
): [JobState, number | null] | null {
  const state = jobs.find((j) => j.id === id)?.state ?? history.find((h) => h.job_id === id)?.state;
  if (!state) return null;
  if (!states.includes(state)) return [state, null];
  if (states.includes("applied")) {
    const rank = history.findIndex((h) => h.job_id === id);
    return rank < 0 ? null : [state, rank];
  }
  const visible = jobs.filter((j) => states.includes(j.state));
  if (orderedByDate) visible.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const rank = visible.findIndex((j) => j.id === id);
  return rank < 0 ? null : [state, rank];
}
