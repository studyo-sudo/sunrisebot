document.addEventListener("DOMContentLoaded", () => {
  const copyButton = document.querySelector("[data-copy-discord]");

  if (!copyButton) {
    return;
  }

  const originalLabel = copyButton.textContent;

  copyButton.addEventListener("click", async () => {
    const discordUser = copyButton.getAttribute("data-copy-discord");

    try {
      await navigator.clipboard.writeText(discordUser);
      copyButton.textContent = "Copiado";
      copyButton.disabled = true;

      window.setTimeout(() => {
        copyButton.textContent = originalLabel;
        copyButton.disabled = false;
      }, 1800);
    } catch {
      copyButton.textContent = "No se pudo copiar";

      window.setTimeout(() => {
        copyButton.textContent = originalLabel;
      }, 1800);
    }
  });
});
