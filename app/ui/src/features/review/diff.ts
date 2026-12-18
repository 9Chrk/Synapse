// Diff partagé par l’accueil, la revue et l’historique.
export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

const MAX_CELLS = 4_000_000;

/** Compare les lignes en écartant d’abord les extrémités identiques, cas courant d’ajout à une note. */
export function compareLines(before: string, after: string) {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const lines: DiffLine[] = [];
  for (let i = 0; i < start; i++) lines.push({ kind: "same", text: a[i] });
  const n = endA - start, m = endB - start;
  const coarse = n > 0 && m > 0 && (n + 1) * (m + 1) > MAX_CELLS;
  let i = 0, j = 0;
  if (!coarse && n && m) {
    // Une seule allocation bornée, même pour une colonne de plusieurs centaines de milliers de lignes.
    const stride = m + 1;
    const dp = new Uint32Array((n + 1) * stride);
    for (let x = n - 1; x >= 0; x--) {
      for (let y = m - 1; y >= 0; y--) {
        const pos = x * stride + y;
        dp[pos] = a[start + x] === b[start + y]
          ? dp[pos + stride + 1] + 1
          : Math.max(dp[pos + stride], dp[pos + 1]);
      }
    }
    while (i < n && j < m) {
      const pos = i * stride + j;
      if (a[start + i] === b[start + j]) {
        lines.push({ kind: "same", text: a[start + i++] });
        j++;
      } else if (dp[pos + stride] >= dp[pos + 1]) lines.push({ kind: "del", text: a[start + i++] });
      else lines.push({ kind: "add", text: b[start + j++] });
    }
  }
  // Au-delà du plafond, les deux blocs sont montrés intégralement, comme remplacement.
  while (i < n) lines.push({ kind: "del", text: a[start + i++] });
  while (j < m) lines.push({ kind: "add", text: b[start + j++] });
  for (let k = endB; k < b.length; k++) lines.push({ kind: "same", text: b[k] });
  return { lines, coarse };
}

/** Retourne les seules lignes pour les calculs de compteurs. */
export const diffLines = (before: string, after: string) => compareLines(before, after).lines;
