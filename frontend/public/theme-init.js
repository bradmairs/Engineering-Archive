// Applies the saved theme before first paint so a dark-mode user never sees a light flash.
// Kept as a file rather than inline because the CSP only allows same-origin scripts.
(function () {
  var choice = "system";
  try {
    choice = localStorage.getItem("theme") || "system";
  } catch (e) {}
  var dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
})();
