"""Assemble une démonstration autonome et une visite illustrée à partir des seuls exemples de Synapse."""
import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UI = ROOT / "app/ui"
GALLERY = UI / "preview/gallery"
DESTINATION = ROOT / "target/synapse-v1"
FORMATS = [(width, theme) for width in (720, 1440) for theme in ("dark", "light")]


def audit(mode, directory):
    """Exécute le contrôle headless dans sa propre session et refuse un rapport vide ou en erreur."""
    result = subprocess.run(
        ["node", "scripts/audit-ui.mjs", mode], cwd=ROOT, check=True, timeout=600,
        env={**os.environ, "SY_UI_OUT": str(directory)}, stdout=subprocess.PIPE, encoding="utf-8",
    )
    report = json.loads((directory / "report.json").read_text(encoding="utf-8"))
    if not report or any(record["issues"] for record in report):
        raise ValueError(f"Contrôle incomplet ou en erreur — {mode}")
    print(f"{mode} — {len(report)} contrôles réussis", flush=True)
    return report, result.stdout.strip()


def data_uri(file, mime):
    """Intègre une ressource au lieu de créer un lien vers la machine qui fabrique l’archive."""
    if file.is_symlink() or not file.is_file():
        raise ValueError(f"Ressource absente ou liée — {file.name}")
    contents = file.read_bytes()
    if mime == "image/png" and not contents.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"Capture PNG invalide — {file.name}")
    return f"data:{mime};base64," + base64.b64encode(contents).decode("ascii")


def csp_hash(text):
    """Calcule l’empreinte sur le texte normalisé tel que le navigateur le lit."""
    value = hashlib.sha256(text.encode("utf-8")).digest()
    return "'sha256-" + base64.b64encode(value).decode("ascii") + "'"


def collect_images(directory, report, pages):
    """Exige une capture validée par combinaison écran, taille et thème. Ignore les fichiers étrangers."""
    ids = [row[0] for row in pages]
    if not ids or len(ids) != len(set(ids)) or not all(re.fullmatch(r"[a-z]+", name) for name in ids):
        raise ValueError("Identifiant d’écran invalide ou dupliqué")
    expected = {f"showcase-{width}-{theme}-fixed-{name}" for name in ids for width, theme in FORMATS}
    if {entry["file"] for entry in report} != expected or len(report) != len(expected):
        raise ValueError("La liste des écrans et le rapport de captures divergent")
    return {
        name: {
            f"{width}-{theme}": data_uri(directory / f"showcase-{width}-{theme}-fixed-{name}.png", "image/png")
            for width, theme in FORMATS
        } for name in ids
    }


def gallery(directory, report):
    """Réunit images, légendes, polices locales et commandes de navigation dans un HTML sans réseau."""
    fonts = UI / "src/design/fonts"
    pages = json.loads((GALLERY / "pages.json").read_text(encoding="utf-8"))
    shots = collect_images(directory, report, pages)
    css = (GALLERY / "style.css").read_text(encoding="utf-8")
    css = css.replace("@SANS@", data_uri(fonts / "Geist.woff2", "font/woff2"))
    css = css.replace("@MONO@", data_uri(fonts / "GeistMono.woff2", "font/woff2"))
    controls = (GALLERY / "controls.js").read_text(encoding="utf-8")
    fields = {
        "VERSION": json.loads((UI / "package.json").read_text(encoding="utf-8"))["version"],
        "LOGO": data_uri(UI / "public/favicon.svg", "image/svg+xml"),
        "CSS": css, "CSSHASH": csp_hash(css), "JS": controls, "JSHASH": csp_hash(controls),
        "PAGES": json.dumps(pages, ensure_ascii=False).replace("<", "\\u003c"),
        "SHOTS": json.dumps(shots, separators=(",", ":")),
    }
    template = (GALLERY / "index.html").read_text(encoding="utf-8")
    page = re.sub(r"@([A-Z]+)@", lambda match: fields[match[1]], template)
    license_text = (fonts / "OFL.txt").read_text(encoding="utf-8").replace("-->", "→")
    return (page + "\n<!-- Geist / Geist Mono\n" + license_text + "\n-->\n").encode("utf-8")


def pack(output, demo, visit):
    """N’inclut que le guide, la démo et la visite. Relit chaque entrée après compression."""
    files = {"LIRE-MOI.txt": (GALLERY / "LIRE-MOI.txt").read_bytes(), "Synapse-demo.html": demo, "Synapse-visite.html": visit}
    archive = output / "Synapse-decouverte.zip"
    with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED) as bundle:
        for name, contents in files.items():
            bundle.writestr(name, contents)
    with zipfile.ZipFile(archive) as bundle:
        if bundle.namelist() != list(files) or any(bundle.read(name) != contents for name, contents in files.items()):
            raise ValueError("Le contenu de l’archive ne correspond pas à la visite testée")
    return archive


def build():
    """Produit le ZIP seulement après vérification du fichier hors ligne et de tous les écrans."""
    with tempfile.TemporaryDirectory(prefix="synapse-visite-") as work:
        root = Path(work)
        _, log = audit("--offline", root / "parcours")
        demo = Path(log.splitlines()[-1])
        if demo.name != "Synapse-demo.html" or demo.is_symlink() or demo.resolve().parent.parent != DESTINATION.resolve():
            raise ValueError("Chemin de démonstration inattendu")
        captures = root / "captures"
        report, _ = audit("--capture", captures)
        visit = gallery(captures, report)
        return pack(demo.parent, demo.read_bytes(), visit)


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__).parse_args()
    print(build())
