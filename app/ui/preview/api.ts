import { demoBackend } from "../src/ipc/demo";
import type { Backend } from "../src/ipc/api";
export { fmtCost, fmtTokens, STATE_LABEL } from "../src/ipc/api";

let example: Promise<Backend> | undefined;

/** La démonstration ne possède aucune passerelle vers le bureau. */
export function isTauri(): boolean {
  return false;
}

/** Chaque nouvelle fenêtre isolée repart des mêmes exemples. */
export function api(): Promise<Backend> {
  const scenario = window.name === "first" ? "?scenario=empty&vaults=0" : "?scenario=showcase";
  return example ??= Promise.resolve(demoBackend(scenario));
}
