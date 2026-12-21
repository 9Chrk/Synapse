"""Contrôle hors ligne des fichiers finaux, des sommes et du manifeste de mise à jour."""
import argparse
import hashlib
import json
import re
import tarfile
import zipfile
from pathlib import Path

RELEASE = "https://github.com/9Chrk/Synapse/releases/download/sy-v"
CHECKSUMS = "SHA256SUMS"
SBOMS = ("sy-cli", "synapse-app", "synapse-ui")
ARCHIVES = ("sy-macos-universal.tar.gz", "sy-linux-x86_64.tar.gz", "sy-windows-x86_64.zip")


def require(ok, message):
    """Refuse une anomalie même en mode Python optimisé."""
    if not ok:
        raise ValueError(message)


def unique(items):
    """Refuse deux définitions d'une même propriété JSON."""
    result = {}
    for key, value in items:
        require(key not in result, "Propriété JSON en double")
        result[key] = value
    return result


def read_object(file, size):
    """Décode un objet JSON de taille bornée."""
    require(file.stat().st_size <= size, f"{file.name} trop volumineux")
    value = json.loads(file.read_text(encoding="utf-8"), object_pairs_hook=unique)
    require(isinstance(value, dict), f"{file.name} doit être un objet JSON")
    return value


def digest(file):
    """Hache un installeur sans le charger en mémoire."""
    result = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(chunk)
    return result.hexdigest()


def installers(version):
    """Noms de publication utilisés par l'updater et les gestionnaires de paquets."""
    return {
        "darwin-aarch64": f"Synapse_{version}_universal.dmg",
        "darwin-x86_64": f"Synapse_{version}_universal.dmg",
        "windows-x86_64": f"Synapse_{version}_x64_en-US.msi",
        "linux-x86_64": f"Synapse_{version}_amd64.AppImage",
    }


def check_archives(folder):
    """Inspecte les archives de la CLI sans en extraire ni exécuter le contenu."""
    for name in ARCHIVES[:2]:
        with tarfile.open(folder / name, "r:gz") as archive:
            binary = archive.next()
            require(binary and binary.name == "sy" and binary.isfile() and 0 < binary.size <= 512 * 1024 * 1024 and
                    binary.mode & 0o111 and archive.next() is None, f"{name} doit contenir uniquement sy exécutable")
    with zipfile.ZipFile(folder / ARCHIVES[2]) as archive:
        require(archive.namelist() == ["sy.exe"] and 0 < archive.getinfo("sy.exe").file_size <= 512 * 1024 * 1024 and
                archive.testzip() is None, "Archive Windows invalide")


def check_manifest(folder, version, platforms):
    """Contrôle tous les liens avant la vérification cryptographique effectuée par sy-llm."""
    data = read_object(folder / "latest.json", 256 * 1024)
    require(data.get("version") == version, "Version incorrecte dans latest.json")
    require(isinstance(data.get("notes"), str) and data["notes"].strip(), "Notes de version manquantes")
    entries = data.get("platforms")
    require(isinstance(entries, dict) and entries.keys() == platforms.keys(), "Plateformes de mise à jour incomplètes ou inconnues")
    for platform, name in platforms.items():
        record = entries[platform]
        require(isinstance(record, dict) and record.get("url") == f"{RELEASE}{version}/{name}", f"URL incorrecte pour {platform}")
        signature = folder / (name + ".sig")
        require(signature.stat().st_size <= 32768, f"Signature trop grande pour {platform}")
        expected = signature.read_text(encoding="utf-8").strip()
        require(expected and record.get("signature") == expected, f"Signature incohérente pour {platform}")


def check_sums(folder, files):
    """Exige une somme unique par fichier et n'ouvre jamais de chemin fourni par la liste."""
    path = folder / CHECKSUMS
    require(path.stat().st_size <= 65536, "Liste des sommes trop volumineuse")
    seen = set()
    for line in path.read_text(encoding="ascii").splitlines():
        item = re.fullmatch(r"([0-9a-f]{64}) [ *]([A-Za-z0-9_.-]+)", line)
        require(item, "Ligne invalide dans SHA256SUMS")
        value, name = item.groups()
        require(name in files and name not in seen, "Entrée inattendue ou répétée dans SHA256SUMS")
        require(digest(folder / name) == value, f"SHA-256 incorrect pour {name}")
        seen.add(name)
    require(seen == files, "Fichier absent de SHA256SUMS")


def verify(folder, tag, signed):
    """Vérifie l'inventaire exact de la version, sans accepter de fichiers résiduels."""
    match = re.fullmatch(r"(?:(?:sy-)?v)?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))", tag, re.ASCII)
    require(match, "Version de publication invalide")
    version = match[1]
    platforms = installers(version)
    files = set(platforms.values()) | set(ARCHIVES) | {f"{name}.cdx.json" for name in SBOMS}
    files.update((f"Synapse_{version}_amd64.deb", f"Synapse-{version}-1.x86_64.rpm"))
    if signed:
        files.update(name + ".sig" for name in platforms.values())
        files.update(("latest.json", "latest.json.sig"))
    expected = files | {CHECKSUMS} | ({"SHA256SUMS.sig"} if signed else set())
    actual = {file.name for file in folder.iterdir()}
    require(not expected - actual, "Fichiers manquants — " + ", ".join(sorted(expected - actual)))
    require(actual == expected, "Fichier inattendu dans le dossier de publication")
    for file in folder.iterdir():
        require(not file.is_symlink() and file.is_file() and file.stat().st_size > 0, f"Fichier vide ou irrégulier — {file.name}")
    check_sums(folder, files)
    check_archives(folder)
    for name in SBOMS:
        data = read_object(folder / f"{name}.cdx.json", 64 * 1024 * 1024)
        component = data.get("metadata", {}).get("component", {})
        # npm peut utiliser le nom du dossier « ui » comme libellé, mais le PURL
        # et le bom-ref restent ceux du package déclaré dans package.json.
        identity = component.get("name") == name
        if name == "synapse-ui" and component.get("name") == "ui":
            identity = (component.get("purl") == f"pkg:npm/{name}@{version}" and
                        component.get("bom-ref") == f"{name}@{version}")
        require(data.get("bomFormat") == "CycloneDX" and isinstance(data.get("components"), list) and data["components"] and
                identity and component.get("version") == version, f"Inventaire logiciel invalide — {name}")
    if signed:
        check_manifest(folder, version, platforms)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("version")
    parser.add_argument("--signed", action="store_true")
    args = parser.parse_args()
    try:
        verify(args.folder, args.version, args.signed)
    except (ValueError, OSError, AttributeError, EOFError, tarfile.TarError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"Vérification refusée — {exc}\n")
    print("✓ Inventaire des paquets, archives CLI, SBOM et sommes SHA-256")
