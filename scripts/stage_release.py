"""Prépare un lot par OS à partir de la sortie de Tauri, sans publier de fichiers."""
import argparse
import re
import shutil
import tarfile
import zipfile
from pathlib import Path

from release_assets import ARCHIVES, installers, require


def one(directory, suffix):
    """Refuse les sélections arbitraires si un build a laissé plusieurs paquets."""
    files = list(directory.glob(f"*{suffix}"))
    require(len(files) == 1, f"Un seul fichier {suffix} attendu dans {directory}")
    return regular(files[0])


def regular(file):
    """Vérifie une entrée de l'assemblage sans suivre les liens symboliques."""
    require(not file.is_symlink() and file.is_file() and file.stat().st_size, f"Fichier absent ou irrégulier — {file}")
    return file


def stage(platform, version, target, out):
    """Conserve les octets signés des installeurs et archive seulement la CLI contrôlée."""
    require(re.fullmatch(r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)", version, re.ASCII), "Version invalide")
    out.mkdir(parents=True, exist_ok=True)
    require(not any(out.iterdir()), "Un dossier de sortie vide est requis")
    names = installers(version)
    release = target / "release"
    if platform == "macos":
        bundle = target / "universal-apple-darwin/release/bundle"
        binary = bundle / "macos/Synapse.app/Contents/MacOS/sy"
        packages = {names["darwin-aarch64"]: one(bundle / "dmg", ".dmg")}
        archive = ARCHIVES[0]
    elif platform == "linux":
        bundle = release / "bundle"
        binary = release / "sy"
        packages = {
            names["linux-x86_64"]: one(bundle / "appimage", ".AppImage"),
            f"Synapse_{version}_amd64.deb": one(bundle / "deb", ".deb"),
            f"Synapse-{version}-1.x86_64.rpm": one(bundle / "rpm", ".rpm"),
        }
        archive = ARCHIVES[1]
    elif platform == "windows":
        binary = release / "sy.exe"
        packages = {names["windows-x86_64"]: one(release / "bundle/msi", ".msi")}
        archive = ARCHIVES[2]
    else:
        raise ValueError(f"Système inconnu — {platform}")

    regular(binary)
    if platform == "windows":
        with zipfile.ZipFile(out / archive, "x", zipfile.ZIP_DEFLATED) as zipped:
            zipped.write(binary, "sy.exe")
    else:
        require(binary.stat().st_mode & 0o111, "Le binaire sy n'est pas exécutable")
        with tarfile.open(out / archive, "x:gz") as zipped:
            zipped.add(binary, "sy", recursive=False)
    for name, file in packages.items():
        shutil.copyfile(file, out / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=("macos", "linux", "windows"))
    parser.add_argument("version")
    parser.add_argument("target", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    try:
        stage(args.platform, args.version, args.target, args.out)
    except (ValueError, OSError) as exc:
        parser.exit(1, f"Assemblage interrompu — {exc}\n")
