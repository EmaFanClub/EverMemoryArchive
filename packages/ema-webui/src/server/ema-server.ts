import "server-only";

import { Server } from "ema";

type EmaServerGlobal = typeof globalThis & {
  __emaWebuiEmaServerPromise?: Promise<Server>;
};

const emaServerGlobal = globalThis as EmaServerGlobal;

export async function ensureEmaServer(): Promise<Server> {
  const existing = emaServerGlobal.__emaWebuiEmaServerPromise;
  if (!existing) {
    return await (emaServerGlobal.__emaWebuiEmaServerPromise = Server.create());
  }

  try {
    return await existing;
  } catch {
    // A rejected promise can survive Next.js development hot reloads on
    // globalThis. Replace only that poisoned singleton so updated startup code
    // gets one fresh attempt to reconnect to the persistent development DB.
    const current = emaServerGlobal.__emaWebuiEmaServerPromise;
    if (current && current !== existing) {
      return await current;
    }

    const retry = Server.create();
    emaServerGlobal.__emaWebuiEmaServerPromise = retry;
    return await retry;
  }
}
