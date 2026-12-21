"""Teste les contrôles du contenu extrait sans démarrer d’installeur."""
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from check_native_packages import check_first_launch, check_linux_window, configure_output, inspect_tree


class NativePackageTest(unittest.TestCase):
    """Reproduit les dispositions attendues des paquets natifs."""

    def test_windows_redirected_log_preserves_unicode(self):
        """Le marqueur de succès du MSI ne doit pas interrompre le test de la CLI."""
        message = "✓ Synapse — vérification du paquet"
        with io.TextIOWrapper(io.BytesIO(), encoding="cp1252") as stream:
            with self.assertRaises(UnicodeEncodeError):
                stream.write(message)
            with patch("sys.stdout", stream), patch("sys.stderr", stream):
                configure_output()
                print(message, flush=True)
            self.assertEqual(stream.buffer.getvalue().decode("utf-8").strip(), message)

    def setUp(self):
        """Sépare les fichiers source du dossier qui reproduit un paquet décompressé."""
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.image = self.root / "image"
        self.source = self.root / "source"
        self.files = ["presets/pricing.toml", "plugins/test/plugin.toml", "docs/extending/add-screen.md"]
        for item in self.files:
            path = self.source / item
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(item, encoding="utf-8")

    def build(self, windows=False):
        """Produit des en-têtes PE ou ELF minimaux, sans code exécutable."""
        folder = self.image / ("Synapse" if windows else "usr/bin")
        resources = folder if windows else self.image / "usr/lib/synapse-app"
        folder.mkdir(parents=True)
        header = bytearray(256)
        if windows:
            header[:2] = b"MZ"
            header[60:64] = (128).to_bytes(4, "little")
            header[128:134] = b"PE\0\0\x64\x86"
        else:
            header[:6] = b"\x7fELF\x02\x01"
            header[18:20] = b"\x3e\0"
        for name in ("sy", "synapse-app"):
            binary = folder / (name + (".exe" if windows else ""))
            binary.write_bytes(header)
            binary.chmod(0o755)
        for item in self.files:
            path = resources / item
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((self.source / item).read_bytes())
        return folder, resources

    def inspect(self, windows=False):
        """Contrôle le paquet artificiel sans exécuter la CLI."""
        return inspect_tree(self.image, windows, self.source, self.files)

    def test_linux_window_stays_in_a_fresh_environment(self):
        """Le profil, le trousseau et la session graphique de l’hôte restent à l’écart."""
        folder, _ = self.build()
        with patch("check_native_packages.run") as start, patch("check_native_packages.check_first_launch") as readback:
            cli, _ = self.inspect()
            check_linux_window(cli)
        start.assert_called_once()
        args, kwargs = start.call_args
        self.assertEqual(args[0][:4], ["xvfb-run", "-a", "dbus-run-session", "--"])
        self.assertEqual(args[0][-1], folder / "synapse-app")
        env = kwargs["env"]
        home = kwargs["cwd"]
        readback.assert_called_once_with(home, cli, env)
        self.assertEqual(Path(env["HOME"]), home)
        self.assertEqual(Path(env["SY_HOME"]), home / "profil")
        self.assertEqual(Path(env["XDG_RUNTIME_DIR"]), home / "runtime")
        self.assertEqual(env["SY_SECRETS"], "memory")
        self.assertNotIn("DISPLAY", env)
        self.assertNotIn("DBUS_SESSION_BUS_ADDRESS", env)
        self.assertFalse(home.exists())

    def test_first_launch_checks_saved_profile_and_packaged_cli(self):
        """Même après une fenêtre de succès, la CLI doit relire uniquement le profil choisi."""
        vault = self.root / "Coffre de démonstration"
        vault.mkdir()
        profile = self.root / "profil/config/profile.toml"
        profile.parent.mkdir(parents=True)
        expected = f"""[llm]
policy = "off"
[[vaults]]
path = '{vault}'
policy = "review"
[vaults.folders."01-Cours"]
"""
        cli = self.root / "sy"
        env = {"SY_HOME": str(self.root / "profil"), "SY_SECRETS": "memory"}
        with patch("check_native_packages.run") as run:
            for old, new in (("review", "auto"), ("off", "local_first"), ("01-Cours", "Divers"),
                             ("démonstration", "test"), ("[llm]", "[[watchers]]\n[llm]")):
                with self.subTest(field=old), self.assertRaises(ValueError):
                    profile.write_text(expected.replace(old, new), encoding="utf-8")
                    check_first_launch(self.root, cli, env)
            run.assert_not_called()
            profile.write_text(expected, encoding="utf-8")
            run.return_value.stdout = b'{"allowed_hosts": ["example.org"]}'
            with self.assertRaisesRegex(ValueError, "hôte"):
                check_first_launch(self.root, cli, env)
            run.return_value.stdout = b'{"allowed_hosts": []}'
            check_first_launch(self.root, cli, env)
            run.assert_any_call([cli, "profile", "validate"], cwd=self.root, env=env)
            run.assert_called_with([cli, "--json", "status"], cwd=self.root, env=env, capture_output=True)

    def test_linux_requires_both_binaries_in_the_same_directory(self):
        """Un binaire autonome dans le dossier de compilation ne suffit pas."""
        folder, resources = self.build()
        self.assertEqual(self.inspect(), (folder / "sy", resources / "presets"))
        (folder / "sy").rename(self.image / "sy")
        with self.assertRaises(ValueError):
            self.inspect()

    def test_windows_rejects_mismatched_cpu(self):
        """Un exécutable ARM64 renommé ne doit pas passer le contrôle x64."""
        folder, resources = self.build(windows=True)
        self.assertEqual(self.inspect(True), (folder / "sy.exe", resources / "presets"))
        binary = folder / "synapse-app.exe"
        data = bytearray(binary.read_bytes())
        data[132:134] = b"\x64\xaa"
        binary.write_bytes(data)
        with self.assertRaises(ValueError):
            self.inspect(True)

    def test_incomplete_or_altered_resource_is_rejected(self):
        """L’empreinte des ressources doit correspondre aux fichiers du dépôt."""
        _, resources = self.build()
        path = resources / self.files[1]
        path.write_text("autre contenu", encoding="utf-8")
        with self.assertRaises(ValueError):
            self.inspect()
        path.rename(self.image / "hors-dossier")
        with self.assertRaises(ValueError):
            self.inspect()

    def test_ambiguous_binary_is_rejected(self):
        """Un deuxième sy empêche de conclure quel exécutable est installé."""
        folder, _ = self.build()
        (self.image / "sy").write_bytes((folder / "sy").read_bytes())
        with self.assertRaises(ValueError):
            self.inspect()

    def test_link_to_external_resource_is_rejected(self):
        """Une ressource présente sur le poste peut manquer sur la machine destinataire."""
        _, resources = self.build()
        path = resources / self.files[1]
        path.rename(self.root / "hors-paquet")
        path.symlink_to(self.source / self.files[1])
        with self.assertRaises(ValueError):
            self.inspect()


if __name__ == "__main__":
    unittest.main()
