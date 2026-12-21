"""Vérifie les paquets Windows ou Linux produits localement par Tauri avant publication."""
import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from release_assets import digest, require
from stage_release import one, regular

ROOT = Path(__file__).resolve().parents[1]


def configure_output():
    """Conserve accents et symboles dans les journaux redirigés de Windows et de la CI."""
    for stream in (sys.stdout, sys.stderr):
        if not stream.isatty():
            stream.reconfigure(encoding="utf-8", errors="backslashreplace")


def binary_x64(path, windows):
    """Vérifie le type de fichier et l’architecture sans ouvrir l’application graphique."""
    with regular(path).open("rb") as stream:
        header = stream.read(64)
        if windows:
            require(len(header) == 64 and header[:2] == b"MZ", f"En-tête DOS manquant — {path}")
            stream.seek(int.from_bytes(header[60:64], "little"))
            require(stream.read(6) == b"PE\0\0\x64\x86", f"Programme PE x64 attendu — {path}")
        else:
            require(header[:6] == b"\x7fELF\x02\x01" and header[18:20] == b"\x3e\0", f"Programme ELF x86-64 attendu — {path}")
            require(path.stat().st_mode & 0o111, f"Permission d’exécution manquante — {path}")


def exactly_one(folder, names):
    """Refuse une entrée absente, ambiguë ou liée à un fichier hors du paquet."""
    matches = [p for p in folder.rglob("*") if p.name.lower() in names and (p.is_symlink() or p.is_file())]
    require(len(matches) == 1, f"Une seule entrée attendue pour {sorted(names)} dans {folder}")
    path = matches[0]
    require(path.resolve() == path and path.is_file(), f"Fichier ordinaire requis — {path}")
    return path


def inspect_tree(folder, windows, source, files):
    """Retrouve les deux exécutables voisins et les ressources lues par l’application."""
    folder = folder.resolve()
    suffix = ".exe" if windows else ""
    cli = exactly_one(folder, {"sy" + suffix})
    app = exactly_one(folder, {"synapse-app" + suffix, "synapse" + suffix})
    require(cli.parent == app.parent, "La CLI doit se trouver à côté de l’application")
    for path in (cli, app):
        binary_x64(path, windows)
    pricing = exactly_one(folder, {"pricing.toml"})
    require(pricing.parent.name == "presets", "Dossier des presets absent")
    resources = pricing.parent.parent
    require("presets/pricing.toml" in files and "docs/extending/add-screen.md" in files, "Inventaire source incomplet")
    for name in files:
        item = resources / name
        require(item.resolve() == item and item.is_file(), f"Ressource absente ou liée — {name}")
        require(digest(item) == digest(source / name), f"Ressource modifiée — {name}")
    return cli, pricing.parent


def run(args, cwd=ROOT, **kwargs):
    """Exécute un outil du runner sans shell, avec un délai borné."""
    return subprocess.run(args, cwd=cwd, timeout=300, check=True, **kwargs)


def extract(package, work, version):
    """Extrait uniquement les paquets du build courant, sans installation sur le poste."""
    if package.suffix == ".msi":
        run(["msiexec.exe", "/a", package, "/qn", "/norestart", f"TARGETDIR={work}"])
    elif package.suffix == ".deb":
        for field, expected in (("Version", version), ("Architecture", "amd64")):
            value = run(["dpkg-deb", "--field", package, field], capture_output=True, text=True).stdout.strip()
            require(value == expected, f"Champ Debian {field} inattendu — {value}")
        run(["dpkg-deb", "--extract", package, work])
    elif package.suffix == ".rpm":
        query = ["rpm", "-qp", "--queryformat", "%{VERSION} %{ARCH}", package]
        metadata = run(query, capture_output=True, text=True).stdout.strip()
        require(metadata == f"{version} x86_64", f"Version ou architecture RPM inattendue — {metadata}")
        with tempfile.TemporaryFile() as cpio:
            run(["rpm2cpio", package], stdout=cpio)
            cpio.seek(0)
            run(["cpio", "-id", "--no-absolute-filenames", "--quiet"], cwd=work, stdin=cpio)
    elif package.suffix == ".AppImage":
        run([package, "--appimage-extract"], cwd=work, stdout=subprocess.DEVNULL)
        work = work / "squashfs-root"
    else:
        raise ValueError(f"Format non pris en charge — {package.name}")
    return work


def check_first_launch(home, cli, env):
    """Relit les choix du profil d’essai, puis le rouvre avec la CLI du même paquet."""
    import tomllib

    destination = home / "Coffre de démonstration"
    with (home / "profil/config/profile.toml").open("rb") as stream:
        profile = tomllib.load(stream)
    require(destination.is_dir() and not destination.is_symlink() and len(profile.get("vaults", [])) == 1,
            "Le premier démarrage doit créer un seul coffre de démonstration")
    vault = profile["vaults"][0]
    require(vault.get("path") == str(destination) and vault.get("policy") == "review"
            and "01-Cours" in vault.get("folders", {}),
            "La destination, la revue ou le modèle de cours n’ont pas été enregistrés")
    require(profile.get("llm", {}).get("policy") == "off" and not profile.get("watchers"),
            "Le mode sans IA et sans surveillance n’a pas été respecté")
    run([cli, "profile", "validate"], cwd=home, env=env)
    status = run([cli, "--json", "status"], cwd=home, env=env, capture_output=True)
    require(json.loads(status.stdout).get("allowed_hosts") == [], "Un hôte est autorisé en mode sans IA")
    print("✓ Profil de la fenêtre rouvert par sy, revue humaine, sans IA ni surveillance", flush=True)


def check_linux_window(cli):
    """Démarre la fenêtre voisine de la CLI dans une session graphique et un profil jetables."""
    binary = exactly_one(cli.parent, {"synapse-app", "synapse"})
    with tempfile.TemporaryDirectory(prefix="synapse-fenetre-") as work:
        home = Path(work).resolve()
        runtime = home / "runtime"
        runtime.mkdir(mode=0o700)
        env = {
            "PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": str(home),
            "SY_HOME": str(home / "profil"), "SY_SECRETS": "memory",
            "XDG_RUNTIME_DIR": str(runtime), "GDK_BACKEND": "x11", "LIBGL_ALWAYS_SOFTWARE": "1",
            "TAURI_WEBVIEW_AUTOMATION": "true", "WEBKIT_DISABLE_DMABUF_RENDERER": "1",
        }
        run(["xvfb-run", "-a", "dbus-run-session", "--", "/usr/bin/python3", "-B",
             ROOT / "scripts/check_linux_window.py", binary], cwd=home, env=env)
        check_first_launch(home, cli, env)


def check(system, signed, window=False):
    """Vérifie le contenu et rejoue le parcours de la CLI réellement embarquée."""
    windows = system == "windows"
    require(not window or not windows, "L’essai de fenêtre sous Xvfb demande Linux")
    require(sys.platform == ("win32" if windows else "linux"), "Utiliser le système natif du paquet")
    release = ROOT / "target/release"
    bundle = release / "bundle"
    version = json.loads((ROOT / "app/ui/package.json").read_text(encoding="utf-8"))["version"]
    listing = run(["git", "ls-files", "-z", "--", "presets", "plugins", "docs/extending"], capture_output=True)
    files = [os.fsdecode(name) for name in listing.stdout.split(b"\0") if name]
    # La fenêtre du paquet Debian passe en dernier, après le contrôle indépendant des trois CLI Linux.
    formats = [("msi", ".msi")] if windows else [("rpm", ".rpm"), ("appimage", ".AppImage"), ("deb", ".deb")]
    for subdir, extension in formats:
        package = one(bundle / subdir, extension)
        with tempfile.TemporaryDirectory(prefix="synapse-paquet-") as work:
            extracted = extract(package, Path(work).resolve(), version)
            cli, presets = inspect_tree(extracted, windows, ROOT, files)
            if windows and signed:
                # La signature du MSI seul ne garantit pas celle des deux exécutables internes.
                for exe in cli.parent.glob("*.exe"):
                    cmd = "if ((Get-AuthenticodeSignature -LiteralPath $env:SY_CHECK_EXE).Status -ne 'Valid') {exit 1}"
                    run(["pwsh", "-NoProfile", "-NonInteractive", "-Command", cmd], env={**os.environ, "SY_CHECK_EXE": str(exe)})
            print(f"✓ {package.name} — application, CLI x64 et {len(files)} ressources", flush=True)
            run(["node", ROOT / "scripts/test-bundled-cli.mjs", cli, "--presets", presets])
            if window and extension == ".deb":
                check_linux_window(cli)


if __name__ == "__main__":
    configure_output()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("system", choices=("linux", "windows"))
    parser.add_argument("--signed", action="store_true", help="Contrôler aussi les signatures Authenticode dans le MSI")
    parser.add_argument("--window", action="store_true", help="Démarrer aussi la fenêtre du paquet Debian sous Xvfb")
    args = parser.parse_args()
    try:
        check(args.system, args.signed, args.window)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Contrôle du paquet interrompu — {exc}\n")
