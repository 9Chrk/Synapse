"""Contrôles négatifs de distribution, sans clé ni paquet réel."""
import io
import json
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path

from release_assets import ARCHIVES, CHECKSUMS, RELEASE, SBOMS, digest, installers, verify

VERSION = "1.2.3"


class AssetsTest(unittest.TestCase):
    """Isole un jeu de fichiers et reproduit les erreurs d'assemblage les plus courantes."""

    def setUp(self):
        """Fabrique un jeu complet avec de véritables conteneurs tar et zip."""
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        for name in set(installers(VERSION).values()) | {"Synapse_1.2.3_amd64.deb", "Synapse-1.2.3-1.x86_64.rpm"}:
            (self.folder / name).write_bytes(b"paquet de test")
        for name in ARCHIVES[:2]:
            with tarfile.open(self.folder / name, "w:gz") as archive:
                binary = tarfile.TarInfo("sy")
                binary.mode, binary.size = 0o755, 2
                archive.addfile(binary, io.BytesIO(b"sy"))
        with zipfile.ZipFile(self.folder / ARCHIVES[2], "w") as archive:
            archive.writestr("sy.exe", b"sy")
        for name in SBOMS:
            self.write(name + ".cdx.json", {"bomFormat": "CycloneDX", "components": [{"name": "exemple"}],
                       "metadata": {"component": {"version": VERSION, "name": name}}})
        self.sums()

    def write(self, name, data):
        """Sérialise une pièce générée pour le test."""
        (self.folder / name).write_text(json.dumps(data), encoding="utf-8")

    def sums(self):
        """Recalcule l'inventaire pour isoler les défauts de contenu des défauts de somme."""
        files = [p for p in self.folder.iterdir() if p.name not in (CHECKSUMS, "SHA256SUMS.sig")]
        (self.folder / CHECKSUMS).write_text("".join(f"{digest(p)}  {p.name}\n" for p in files), encoding="ascii")

    def manifest(self):
        """Les valeurs simulées testent uniquement la structure, les signatures sont testées en Rust."""
        data = {"version": VERSION, "notes": "Notes", "platforms": {}}
        for key, name in installers(VERSION).items():
            data["platforms"][key] = {"url": f"{RELEASE}{VERSION}/{name}", "signature": name}
            (self.folder / f"{name}.sig").write_text(name, encoding="utf-8")
        (self.folder / "SHA256SUMS.sig").write_bytes(b"fixture")
        (self.folder / "latest.json.sig").write_bytes(b"fixture")
        self.write("latest.json", data)
        self.sums()
        return data

    def test_complete_and_missing(self):
        """Une prévisualisation complète reste distincte d'une livraison signée."""
        verify(self.folder, "sy-v" + VERSION, False)
        with self.assertRaises(ValueError):
            verify(self.folder, VERSION, True)
        (self.folder / ARCHIVES[1]).rename(self.folder / "unexpected.tar.gz")
        self.sums()
        with self.assertRaises(ValueError):
            verify(self.folder, VERSION, False)

    def test_tampering(self):
        """Une modification postérieure au calcul des sommes doit être détectée."""
        (self.folder / ARCHIVES[2]).write_bytes(b"modification")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            verify(self.folder, VERSION, False)

    def test_inventory(self):
        """Empêche les sommes partielles, les doublons et les chemins extérieurs."""
        path = self.folder / CHECKSUMS
        text = path.read_text(encoding="ascii")
        for change in (text.split("\n", 1)[1], text + text, text + "0" * 64 + "  ../outside\n"):
            path.write_text(change, encoding="ascii")
            with self.assertRaises(ValueError):
                verify(self.folder, VERSION, False)

    def test_platforms(self):
        """Vérifie les quatre entrées, la version, les URL et les signatures associées."""
        data = self.manifest()
        verify(self.folder, VERSION, True)
        broken = [{**data, "version": "1.2.4"}, {**data, "platforms": {}}, {**data, "platforms": dict.fromkeys(data["platforms"], {})}]
        for key, entry in data["platforms"].items():
            for field in ("signature", "url"):
                broken.append({**data, "platforms": {**data["platforms"], key: {**entry, field: "autre"}}})
        for item in broken:
            self.write("latest.json", item)
            self.sums()
            with self.assertRaises(ValueError):
                verify(self.folder, VERSION, True)

    def test_duplicate_keys(self):
        """Deux noms identiques dans un JSON ne doivent pas se masquer mutuellement."""
        self.manifest()
        (self.folder / "latest.json").write_text('{"platforms": {}, "platforms": {}}', encoding="utf-8")
        self.sums()
        with self.assertRaisesRegex(ValueError, "double"):
            verify(self.folder, VERSION, True)

    def test_signed_manifest_required(self):
        """Le manifeste distribué doit avoir sa propre signature, même si les paquets sont signés."""
        self.manifest()
        (self.folder / "latest.json.sig").unlink()
        self.sums()
        with self.assertRaisesRegex(ValueError, "latest.json.sig"):
            verify(self.folder, VERSION, True)

    def test_npm_folder_name(self):
        """Le nom du dossier ne suffit pas à valider un inventaire produit par npm."""
        name = "synapse-ui.cdx.json"
        data = json.loads((self.folder / name).read_bytes())
        root = data["metadata"]["component"]
        root.update({"name": "ui", "purl": f"pkg:npm/synapse-ui@{VERSION}", "bom-ref": f"synapse-ui@{VERSION}"})
        self.write(name, data)
        self.sums()
        verify(self.folder, VERSION, False)
        root["purl"] = "pkg:npm/autre@1.2.3"
        self.write(name, data)
        self.sums()
        with self.assertRaisesRegex(ValueError, "Inventaire"):
            verify(self.folder, VERSION, False)

    def test_wrong_bom(self):
        """Refuse un inventaire de la CLI copié par erreur pour l'interface."""
        (self.folder / "synapse-ui.cdx.json").write_bytes((self.folder / "sy-cli.cdx.json").read_bytes())
        self.sums()
        with self.assertRaisesRegex(ValueError, "Inventaire"):
            verify(self.folder, VERSION, False)

    def test_archive_layout(self):
        """Une archive de la CLI ne doit pas embarquer de profil personnel."""
        with zipfile.ZipFile(self.folder / ARCHIVES[2], "a") as archive:
            archive.writestr("profile.toml", b"simulation")
        self.sums()
        with self.assertRaisesRegex(ValueError, "Archive Windows"):
            verify(self.folder, VERSION, False)


if __name__ == "__main__":
    unittest.main()
