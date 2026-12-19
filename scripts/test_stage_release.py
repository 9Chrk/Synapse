"""Vérifie la structure de sortie des trois runners à partir de bundles factices."""
import shutil
import tempfile
import unittest
from pathlib import Path

from release_assets import ARCHIVES, check_archives, installers
from stage_release import stage


class StageTest(unittest.TestCase):
    """Réunit uniquement les artefacts dont la livraison a besoin."""

    def setUp(self):
        """Reproduit les dossiers de Tauri sans signer ni exécuter de programme."""
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.target = self.root / "target"
        self.version = "1.2.3"
        self.release = self.target / "release"
        self.mac = self.target / "universal-apple-darwin/release/bundle"
        for binary in (self.mac / "macos/Synapse.app/Contents/MacOS/sy", self.release / "sy", self.release / "sy.exe"):
            binary.parent.mkdir(parents=True, exist_ok=True)
            binary.write_bytes(b"sy")
            binary.chmod(0o755)
            (binary.parent / "profile.toml").write_text("privé", encoding="utf-8")
        for path in ("appimage/test.AppImage", "rpm/test.rpm", "deb/test.deb", "msi/test.msi", "dmg/test.dmg"):
            bundle = self.mac if path.startswith("dmg/") else self.release / "bundle"
            file = bundle / path
            file.parent.mkdir(parents=True)
            file.write_bytes(b"exemple")

    def test_exact_outputs(self):
        """Les cinq installeurs et les trois archives doivent conserver leur contenu."""
        merged = self.root / "distribution"
        for os in ("macos", "linux", "windows"):
            stage(os, self.version, self.target, self.root / os)
            shutil.copytree(self.root / os, merged, dirs_exist_ok=True)
        packages = set(installers(self.version).values()) | {"Synapse_1.2.3_amd64.deb", "Synapse-1.2.3-1.x86_64.rpm"}
        self.assertEqual({p.name for p in merged.iterdir()}, set(ARCHIVES) | packages)
        for name in packages:
            self.assertEqual((merged / name).read_bytes(), b"exemple")
        check_archives(merged)

    def test_ambiguous_installer(self):
        """Une sortie résiduelle du build précédent doit arrêter l'assemblage."""
        (self.release / "bundle/msi/second.msi").write_bytes(b"autre")
        with self.assertRaisesRegex(ValueError, "Un seul fichier"):
            stage("windows", self.version, self.target, self.root / "windows")

    def test_stale_output(self):
        """Une nouvelle exécution ne doit pas écraser un assemblage existant."""
        stage("linux", self.version, self.target, self.root / "linux")
        with self.assertRaisesRegex(ValueError, "dossier de sortie vide"):
            stage("linux", self.version, self.target, self.root / "linux")


if __name__ == "__main__":
    unittest.main()
