"use strict";

const pages = JSON.parse(document.getElementById("pages").textContent);
const images = JSON.parse(document.getElementById("images").textContent);
const root = document.documentElement;
const shot = document.getElementById("shot");
const page = document.getElementById("page");
const detail = document.getElementById("detail");
const content = document.getElementById("zoom");
const picks = document.querySelectorAll("[data-width]");
const nav = document.getElementById("progress");
const toggle = document.getElementById("tone");
let selected = 0;
let width = window.innerWidth < 760 ? 720 : 1440;
let theme = "dark";

/** Affiche la vue et annonce l’écran choisi sans déplacer le focus. */
function render() {
  const [id, title, copy] = pages[selected];
  root.dataset.tone = theme;
  root.dataset.size = String(width);
  const target = theme === "dark" ? "clair" : "sombre";
  toggle.setAttribute("aria-label", "Passer au thème " + target);
  toggle.querySelector("span").textContent = target === "clair" ? "Clair" : "Sombre";
  picks.forEach((button) => button.setAttribute("aria-pressed", String(Number(button.dataset.width) === width)));

  const label = title + " · " + width + " × " + (width === 720 ? "520" : "900") + " · thème " + (theme === "dark" ? "sombre" : "clair");
  shot.src = images[id][width + "-" + theme];
  shot.alt = "Capture d’écran de Synapse. " + label;
  page.selectedIndex = selected;
  document.getElementById("current").textContent = String(selected + 1).padStart(2, "0") + " / " + pages.length;
  document.getElementById("info").textContent = copy;
  document.getElementById("zoomTitle").textContent = label;
  document.getElementById("nextLabel").textContent = selected === pages.length - 1 ? "Revoir" : "Suivant";
  Array.from(nav.children).forEach((el, i) => el.setAttribute("aria-current", i === selected ? "step" : "false"));
  document.title = title + " · Visite de Synapse";
}

/** Passe à la page demandée en bouclant sur les deux extrémités. */
function go(index) {
  selected = (index + pages.length) % pages.length;
  render();
}

pages.forEach(([id, title], index) => {
  page.add(new Option(title, id));
  const button = document.createElement("button");
  button.title = title;
  button.setAttribute("aria-label", "Voir " + title);
  button.addEventListener("click", () => go(index));
  nav.appendChild(button);
});
page.addEventListener("change", () => go(page.selectedIndex));
document.getElementById("prev").addEventListener("click", () => go(selected - 1));
document.getElementById("next").addEventListener("click", () => go(selected + 1));
toggle.addEventListener("click", () => {
  theme = theme === "dark" ? "light" : "dark";
  render();
});
picks.forEach((button) => button.addEventListener("click", () => {
  width = Number(button.dataset.width);
  render();
}));
document.getElementById("open").addEventListener("click", () => {
  content.src = shot.src;
  content.alt = shot.alt;
  detail.showModal();
  content.parentElement.scrollTo(0, 0);
});
content.addEventListener("click", () => detail.close());
document.getElementById("close").addEventListener("click", () => detail.close());
document.addEventListener("keydown", (event) => {
  if (detail.open || event.target === page || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const keys = { ArrowRight: selected + 1, ArrowLeft: selected - 1, Home: 0, End: pages.length - 1 };
  if (Object.hasOwn(keys, event.key)) {
    event.preventDefault();
    go(keys[event.key]);
  }
});
render();
