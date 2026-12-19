// Theme: "light" | "dark" | "auto" (follows the device). Saved in this browser.
const KEY = "examinator.theme";
const media = matchMedia("(prefers-color-scheme: dark)");

export const getTheme = () => localStorage.getItem(KEY) || "auto";

function apply() {
  const t = getTheme();
  const dark = t === "dark" || (t === "auto" && media.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0E1222" : "#1B2150");
  const btn = document.getElementById("themeBtn");
  if (btn) btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
}

export function setTheme(t) {
  localStorage.setItem(KEY, t);
  apply();
  document.dispatchEvent(new CustomEvent("themechange"));
}

export const isDark = () => document.documentElement.dataset.theme === "dark";

media.addEventListener("change", () => getTheme() === "auto" && apply());
apply();
