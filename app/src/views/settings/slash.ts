// "Checks and tools" and friends: close Settings and put a slash command in the
// composer, ready to send (never sent by itself).
import { tick } from "svelte";
import { app, go } from "../../lib/store.svelte";

export function runSlash(command: string) {
  app.draft = command;
  go("chat");
  void tick().then(() => {
    requestAnimationFrame(() => {
      const box = document.querySelector<HTMLTextAreaElement>(".composer textarea");
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  });
}
