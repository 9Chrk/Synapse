import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { useSy } from "../../store";

/** Synchronise le texte avancé sans écraser un brouillon pendant une autre opération de réglage. */
export function useProfileEditor() {
  const { b, refresh, toast, setCachedProfile } = useSy();
  const { t } = useT();
  const [draft, setDraft] = useState("");
  const [base, setBase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const dirty = base !== null && draft !== base;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const baseRef = useRef(base);
  baseRef.current = base;
  const locked = useRef(false);

  /** La réponse la plus récente gagne, même si deux lectures arrivent dans l’ordre inverse. */
  const read = useCallback(async (discard = false) => {
    if (!b) return;
    const token = ++sequence.current;
    try {
      const current = await b.getProfile();
      if (sequence.current !== token) return;
      if (typeof current !== "string") throw new Error(t("settings.invalidResponse"));
      setError(null);
      if (dirtyRef.current && !discard) {
        setStale(baseRef.current !== current);
        return;
      }
      setDraft(current);
      setBase(current);
      setStale(false);
    } catch (e) {
      if (sequence.current === token) {
        setError(String(e));
        toast(String(e), "error");
      }
    }
  }, [b, toast, t]);

  useEffect(() => {
    void read();
    return () => { sequence.current++; };
  }, [read]);

  /** Met également à jour le profil partagé après une écriture du formulaire. */
  const changed = useCallback(async (discard = false) => {
    await read(discard);
    if (b?.profileJson && setCachedProfile) {
      try { setCachedProfile(await b.profileJson()); }
      catch (e) { toast(String(e), "warn"); }
    }
    await refresh();
  }, [b, read, refresh, setCachedProfile, toast]);

  const canSave = base !== null && !error && !busy && !stale && !!draft.trim();
  /** Compare le dernier profil lu au brouillon de départ avant d’envoyer le remplacement complet. */
  async function save() {
    if (!b || !canSave || locked.current || base === null) return;
    locked.current = true;
    setBusy(true);
    try {
      if ((await b.getProfile()) !== base) {
        setStale(true);
        return;
      }
      await b.saveProfile(draft, base);
      await changed(true);
      toast(t("settings.profileSaved"), "ok");
      return true;
    } catch (e) {
      toast(String(e), "error");
      await read();
    }
    finally { locked.current = false; setBusy(false); }
  }
  return { draft, setDraft, dirty, stale, busy, canSave, error, save, changed, read };
}
