// Détection plateforme hôte côté UI (zéro IPC). Pose `platform-macos` sur <html>
// quand l'app tourne dans une fenêtre Tauri sous macOS (barre de titre en surimpression).

/** Vrai uniquement dans la fenêtre Tauri sous macOS (dans un navigateur, la barre native existe). */
export function isMacosWindow(userAgent: string, inTauri: boolean): boolean {
  return inTauri && /Mac OS X|Macintosh/.test(userAgent) && !/iPhone|iPad/.test(userAgent);
}

export function applyPlatformClass(root: HTMLElement, userAgent: string, inTauri: boolean): void {
  root.classList.toggle("platform-macos", isMacosWindow(userAgent, inTauri));
}

/** Vrai sur macOS / iOS (navigateur ou Tauri), d'après `navigator`. */
export function isApple(nav: { platform?: string; userAgent?: string } = typeof navigator === "undefined" ? {} : navigator): boolean {
  return /Mac|iPhone|iPad/.test(nav.platform || nav.userAgent || "");
}

/** Vrai sous Windows, d'après `navigator`. */
export function isWindows(nav: { platform?: string; userAgent?: string } = typeof navigator === "undefined" ? {} : navigator): boolean {
  return /Win/.test(nav.platform || nav.userAgent || "");
}

/** Préfixe d'un raccourci : `⌘` sur macOS, `Ctrl+` ailleurs. */
export function modKey(nav?: { platform?: string; userAgent?: string }): string {
  return isApple(nav) ? "⌘" : "Ctrl+";
}

/** Exemple de chemin adapté à l'OS, pour les placeholders (`Documents/cours.pdf` → `C:\Users\moi\Documents\cours.pdf`). */
export function pathExample(relative: string, nav?: { platform?: string; userAgent?: string }): string {
  return isWindows(nav) ? `C:\\Users\\moi\\${relative.replace(/\//g, "\\")}` : `~/${relative}`;
}
