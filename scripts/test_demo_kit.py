"""Vérifie les garde-fous du ZIP de découverte sans ouvrir de navigateur."""
import json
import re
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from demo_kit import FORMATS, GALLERY, ROOT, audit, collect_images, csp_hash, gallery, pack


class DemoKitTests(unittest.TestCase):
    """Isole chaque essai du dossier de la démo et des profils réels."""

    def setUp(self):
        """Prépare une série de vignettes avec l’icône du projet comme image de test."""
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.pages = json.loads((GALLERY / "pages.json").read_text(encoding="utf-8"))
        self.report = []
        png = (ROOT / "app/src-tauri/icons/32x32.png").read_bytes()
        for name, _, _ in self.pages:
            for width, theme in FORMATS:
                stem = f"showcase-{width}-{theme}-fixed-{name}"
                self.report.append({"file": stem, "issues": []})
                (self.root / (stem + ".png")).write_bytes(png)

    def test_gallery_matches_its_content_policy_and_the_release_inventory(self):
        """Aucun fichier voisin ne doit se retrouver dans l’archive destinée à des tiers."""
        (self.root / "profil-fictif.toml").write_text("test", encoding="utf-8")
        page = gallery(self.root, self.report)
        text = page.decode("utf-8")
        for tag in ("script", "style"):
            content = re.search(f"<{tag}>(.*?)</{tag}>", text, re.S).group(1)
            self.assertIn(csp_hash(content), text)
        self.assertIn("connect-src 'none'", text)
        self.assertEqual(text.count("data:image/png;base64,"), len(self.report))
        self.assertNotIn(str(self.root), text)
        self.assertNotRegex(text, "@[A-Z]+@")
        with zipfile.ZipFile(pack(self.root, b"simulation", page)) as bundle:
            self.assertEqual(bundle.namelist(), ["LIRE-MOI.txt", "Synapse-demo.html", "Synapse-visite.html"])
            self.assertEqual(bundle.read("Synapse-visite.html"), page)

    def test_missing_duplicate_or_malformed_screenshot_is_rejected(self):
        """Une vue absente, dupliquée ou invalide doit bloquer l’assemblage."""
        for incomplete in (self.report[:-1], self.report + self.report[:1]):
            with self.assertRaises(ValueError):
                collect_images(self.root, incomplete, self.pages)
        first = self.root / (self.report[0]["file"] + ".png")
        first.write_bytes(b"fichier inconnu")
        with self.assertRaises(ValueError):
            collect_images(self.root, self.report, self.pages)

    def test_failed_or_empty_audit_is_rejected(self):
        """Un code de sortie nul ne suffit pas si le rapport contient une anomalie."""
        with patch("demo_kit.subprocess.run"):
            for report in ([], [{"file": "offline-first", "issues": ["bouton absent"]}]):
                (self.root / "report.json").write_text(json.dumps(report), encoding="utf-8")
                with self.assertRaises(ValueError):
                    audit("--offline", self.root)


if __name__ == "__main__":
    unittest.main()
