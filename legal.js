/* The Back button on the privacy and terms pages: to the page the customer came from, where they left it.
   Opened straight from a link elsewhere, there is nothing to go back to: the button's own link opens the home page. */
document.querySelector("[data-back]").addEventListener("click", (e) => {
  if (history.length > 1 && document.referrer.startsWith(location.origin + "/")) { e.preventDefault(); history.back(); }
});
