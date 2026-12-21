"""Teste le premier écran de l’application extraite sous Xvfb et WebKitGTK."""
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


def check_window(binary):
    """Charge les ressources de production et parcourt les premières questions sans créer de coffre."""
    home = Path(os.environ["HOME"])
    root = Path(os.environ["SY_HOME"])
    if root.parent != home or root.exists() or os.environ.get("SY_SECRETS") != "memory":
        raise ValueError("Un profil d’essai neuf et un trousseau en mémoire sont nécessaires")
    options = Options()
    options.binary_location = str(binary)
    # Selenium impose MiniBrowser par défaut. Wry déclare son propre nom à WebKitGTK.
    # Le binaire extrait est le seul à pouvoir ouvrir cette session d’automatisation.
    options.capabilities.pop("browserName", None)
    capabilities = options.to_capabilities()
    if "browserName" in capabilities or capabilities.get("webkitgtk:browserOptions", {}).get("binary") != str(binary):
        raise RuntimeError("Le pilote ne cible pas le binaire Synapse extrait du paquet")
    driver_path = shutil.which("WebKitWebDriver")
    if not driver_path:
        raise FileNotFoundError("Pilote WebKitGTK introuvable")
    service = Service(executable_path=driver_path)
    with WebDriver(options=options, service=service) as driver:
        wait = WebDriverWait(driver, 30)
        path_input = (By.CSS_SELECTOR, 'input[aria-labelledby="q-vault_path"]')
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, help="Exécutable Synapse extrait du paquet Debian")
    check_window(parser.parse_args().binary.resolve(strict=True))
