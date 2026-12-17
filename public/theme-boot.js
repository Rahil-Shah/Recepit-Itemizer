// Applies the saved light/dark choice before the stylesheet paints, along
// with the matching favicon. The toggle itself lives in the app bundle
// (src/ui/motion.view.ts), which saves the same key.
(function () {
  try {
    var saved = localStorage.getItem("receipt-ring-theme");
    var theme = saved === "dark" || saved === "light" ? saved : null;
    if (theme === "dark") document.documentElement.dataset.theme = "dark";
    if (theme === "dark") {
      var icons = document.querySelectorAll("link[data-dark-href]");
      for (var i = 0; i < icons.length; i++) {
        icons[i].setAttribute("href", icons[i].getAttribute("data-dark-href"));
      }
    }
  } catch (e) {
    /* storage blocked: stay light */
  }
})();
