/** Open a native modal, including when mounted by a keyboard shortcut. */
export function modal(dialog: HTMLDialogElement) {
  const previous = document.activeElement;
  dialog.showModal();
  return {
    destroy() {
      if (!dialog.open) return;
      dialog.close();
      // On removal, some browsers have already moved focus to the body.
      if (document.activeElement === document.body && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    },
  };
}
