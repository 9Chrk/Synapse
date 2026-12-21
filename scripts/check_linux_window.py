"""Configure un coffre temporaire depuis la fenêtre extraite sous Xvfb et WebKitGTK."""
import argparse
import os
import shutil
from pathlib import Path

from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as conditions
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.webkitgtk.options import Options
from selenium.webdriver.webkitgtk.service import Service
from selenium.webdriver.webkitgtk.webdriver import WebDriver


class SynapseOptions(Options):
    """Sépare la recherche locale du pilote et le choix de l’application GTK à tester."""

    def to_capabilities(self):
        """Conserve le nom requis par DriverFinder, sans imposer MiniBrowser à WebKitGTK."""
        requested = super().to_capabilities().copy()
        requested.pop("browserName", None)
        return requested


def confirm_choices(driver, wait, destination):
    """Choisit les cours, sans IA ni surveillance, en laissant la revue humaine par défaut."""
    for question in ("usage", "structure", "llm_mode", "sensitivity", "automation", "file_types",
                     "watch_dir", "language", "budget", "custom_needs"):
        wait.until(conditions.element_to_be_clickable((By.CSS_SELECTOR, ".onb-actions .btn-primary"))).click()
        wait.until(conditions.visibility_of_element_located((By.ID, f"q-{question}")),
                   message=f"Question attendue — {question}")
        if destination.exists():
            raise RuntimeError(f"Le dossier a été créé avant la confirmation du questionnaire ({question})")
        # Le libellé visible compte ici, pas l’ordre des options dans le questionnaire.
        prefix = {"usage": "Cours / études", "llm_mode": "Pas d'IA", "automation": "Je valide tout"}.get(question)
        if prefix:
            matches = [option for option in driver.find_elements(By.CSS_SELECTOR, ".onb-options label")
                       if option.find_element(By.CSS_SELECTOR, ".onb-label").text.startswith(prefix)]
            if len(matches) != 1:
                raise RuntimeError(f"Choix attendu absent ou ambigu — {prefix}")
            control = matches[0].find_element(By.TAG_NAME, "input")
            if question == "automation" and not control.is_selected():
                raise RuntimeError("La revue humaine n’est plus le choix par défaut")
            if not control.is_selected():
                matches[0].click()
                wait.until(conditions.element_to_be_selected(control))
    wait.until(conditions.element_to_be_clickable((By.CSS_SELECTOR, ".onb-actions .btn-primary"))).click()
    wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".onb-done")))
    wait.until(conditions.visibility_of_element_located((By.CSS_SELECTOR, ".sidebar .logo-synapse")))


def check_window(binary):
    """Charge les ressources de production et contrôle le premier démarrage isolé."""
    home = Path(os.environ["HOME"])
    root = Path(os.environ["SY_HOME"])
    if (home != Path.cwd() or not home.name.startswith("synapse-fenetre-") or root != home / "profil"
            or root.exists() or root.is_symlink() or os.environ.get("SY_SECRETS") != "memory"):
        raise ValueError("Un profil d’essai neuf et un trousseau en mémoire sont nécessaires")
    options = SynapseOptions()
    options.binary_location = str(binary)
    capabilities = options.to_capabilities()
    if not options.capabilities.get("browserName"):
        raise RuntimeError("Selenium a perdu le nom utilisé pour trouver le pilote")
    if "browserName" in capabilities or capabilities.get("webkitgtk:browserOptions", {}).get("binary") != str(binary):
        raise RuntimeError("Le pilote ne cible pas le binaire Synapse extrait du paquet")
    driver_path = shutil.which("WebKitWebDriver")
    if not driver_path:
        raise FileNotFoundError("Pilote WebKitGTK introuvable")
    service = Service(executable_path=driver_path)
    with WebDriver(options=options, service=service) as driver:
        wait = WebDriverWait(driver, 30)
        path_input = (By.CSS_SELECTOR, 'input[aria-labelledby="q-vault_path"]')
        wait.until(conditions.element_to_be_clickable((By.CSS_SELECTOR, ".onb-lang [lang=fr]"))).click()
        field = wait.until(conditions.visibility_of_element_located(path_input))
        if not (root / "data/sy.sqlite").is_file():
            raise RuntimeError("Le moteur de la fenêtre n’a pas ouvert la base temporaire")
        # Le bouton est débloqué par la réponse de la commande native de diagnostic.
        destination = home / "Coffre de démonstration"
        field.clear()
        field.send_keys(str(destination))
        submit = (By.CSS_SELECTOR, ".onb-actions .btn-primary")
        wait.until(conditions.element_to_be_clickable(submit)).click()
        wait.until(conditions.visibility_of_element_located((By.ID, "q-usage")))
        driver.find_element(By.CSS_SELECTOR, ".onb-actions .btn-ghost").click()
        previous = wait.until(conditions.visibility_of_element_located(path_input))
        if previous.get_attribute("value") != str(destination):
            raise RuntimeError("Le retour à la première question a perdu le chemin choisi")
        if destination.exists():
            raise RuntimeError("Un dossier a été créé avant la confirmation du questionnaire")
        print("✓ Fenêtre de production, moteur SQLite, questionnaire, contrôle du chemin et retour sans écriture", flush=True)
        confirm_choices(driver, wait, destination)
    print("✓ Questionnaire terminé et emblème Synapse visible dans la fenêtre", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, help="Exécutable Synapse extrait du paquet Debian")
    check_window(parser.parse_args().binary.resolve(strict=True))
