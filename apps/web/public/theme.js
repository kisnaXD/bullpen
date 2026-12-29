// Runs before the first paint, so a dark page never flashes white. The rest is in src/lib/theme.ts.
const choice = localStorage.getItem("bullpen.theme");
const prefersDark = matchMedia("(prefers-color-scheme: dark)").matches;
if (choice === "dark" || (choice === "system" && prefersDark)) {
  document.documentElement.dataset.theme = "dark";
}
