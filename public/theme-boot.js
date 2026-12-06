// Applies the saved light/dark choice before the stylesheet paints. The
// toggle itself lives in the app bundle (src/ui/motion.view.ts).
(function () {
  try {
    var saved = localStorage.getItem("receipt-ring-theme");
    var theme = saved === "dark" || saved === "light" ? saved : null;
    if (theme === "dark") document.documentElement.dataset.theme = "dark";
  } catch (e) {
    /* storage blocked: stay light */
  }
})();
