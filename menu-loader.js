/* Fetches the menu and the cafe's rules from the server (which reads Supabase) and swaps them into menu-data.js.
   If that can't happen (the demo, or the server is down), the pages keep the starting menu in menu-data.js.
   Resolves to true when the Supabase menu was swapped in. Asked twice, it fetches once. */
import { api } from "./api-client.js";
import { applyMenu } from "./menu-data.js";

let loading;
export function loadMenu() {
  loading ||= api("menu").then((answer) => applyMenu(answer.menu)).catch(() => false);
  return loading;
}
