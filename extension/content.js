const button = document.createElement("a");
button.id = "kyauta-button";
button.textContent = "🎁 Kyauta";
button.title = "Send a tip on Stellar";
button.target = "_blank";
button.rel = "noopener noreferrer";

/** Show the button on pull requests and issues, and hide it everywhere else. */
function update() {
  const url = tipUrl(APP_URL, location.pathname);
  if (!url) {
    button.remove();
    return;
  }
  button.href = url;
  // Outside <body>, which GitHub replaces when it navigates.
  if (!button.isConnected) document.documentElement.append(button);
}

update();
// GitHub changes pages without reloading, so content scripts only run once.
if (window.navigation) {
  window.navigation.addEventListener("currententrychange", update);
} else {
  setInterval(update, 1000);
}
