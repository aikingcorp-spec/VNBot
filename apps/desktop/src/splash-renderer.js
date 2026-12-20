const params = new URLSearchParams(location.search);
document.documentElement.lang = params.get("locale") === "en" ? "en" : "vi";
const hint = document.querySelector(".hint");
const contact = document.querySelector("a");
contact.textContent = params.get("contact");
const progress = params.get("progress");
if (progress) {
  hint.textContent = progress;
  hint.hidden = false;
} else {
  setTimeout(() => {
    hint.textContent = `${params.get("slow")}\n${params.get("starting")}`;
    hint.hidden = false;
  }, 10_000);
  // A real failure replaces this window with the setup window, so never report one from a timer.
  setTimeout(() => {
    hint.textContent = params.get("waiting");
    hint.hidden = false;
    contact.hidden = false;
  }, 60_000);
}
