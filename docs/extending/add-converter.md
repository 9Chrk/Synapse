# Ajouter un format de fichier

**Contexte** : `sy-ingest` transforme des octets en texte (`Converted::Docs`). Aucun réseau, aucune écriture.

**Fichiers**
1. `crates/sy-ingest/src/lib.rs` : variante de `FileKind` + détection dans `detect()` (extension **et** octets magiques).
2. `crates/sy-ingest/src/converters.rs` : un `impl Converter`.
3. `Registry::default()` : l'enregistrer.
4. `crates/sy-ingest/src/tests.rs` : un test avec un fichier minimal construit en mémoire.

**Squelette**
```rust
pub struct EpubConverter;
impl Converter for EpubConverter {
    fn id(&self) -> &'static str { "epub" }
    fn accepts(&self, k: FileKind) -> bool { k == FileKind::Epub }
    fn convert(&self, name: &str, bytes: &[u8]) -> SyResult<Converted> {
        // ex. lire les chapitres XHTML du zip avec read_zip_entry (borné) puis html2text
        Ok(Converted::Docs(vec![Doc { title: title_from_name(name), text, meta: vec![] }]))
    }
}
```

**Exports multi-éléments (ChatGPT/Claude, Notion ZIP)** : `ChatExportConverter` émet un `Doc` par page/conversation (`.md`, `.csv` convertis en tables, médias Notion recensés sans réseau et suffixes UUID 32 hex retirés). Renseigner `("item_sha256", sha)` dans `Doc.meta` permet au pipeline (`sy-engine`) d'éviter de ré-ingérer les éléments inchangés d'un nouvel export.

**Format nécessitant un outil local (`NeedsTool`)** : renvoyer `Converted::NeedsTool("ocr")` quand le texte n'est pas extractible (ex. PDF scanné). Le moteur (`sy-engine/src/ocr.rs`) exécute l'outil via `sy-agents`, **depuis l'artefact `raw`** ; un PDF est rasterisé page par page (`sy_ingest::pdf::PdfRaster`) puis OCRisé image par image, jamais passé brut à tesseract (ADR 0008). Bornes : `sy_ingest::pdf::limits`.

**Vérifier** : `cargo test -p sy-ingest && just lint`

**Checklist sécurité**
- [ ] Aucune requête réseau (pas de résolution d'images / feuilles de style distantes).
- [ ] Taille bornée (`MAX_UNZIPPED`, lecture via `take()`), pas de panique non capturée.
- [ ] Pas d'entités XML externes résolues.
- [ ] Le texte produit passe ensuite par `Redact` (automatique).
