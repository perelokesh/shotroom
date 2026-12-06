/**
 * A random id this browser keeps, so a client's likes come back when they open the gallery again.
 * It names nobody. When the browser blocks storage, the id lasts for this page only.
 */
const KEY = 'shotroom.visitor.v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let pageOnly: string | null = null;

export function visitorId(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()) {
  try {
    const saved = storage?.getItem(KEY);
    if (saved && UUID.test(saved)) return saved;
    const made = crypto.randomUUID();
    storage?.setItem(KEY, made);
    return made;
  } catch {
    pageOnly ??= crypto.randomUUID();
    return pageOnly;
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const ASKED_KEY = 'shotroom.visitor.asked.v1';

/** Whether this browser was already asked for a name (and gave it or skipped). */
export function wasAskedForName(storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(ASKED_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberAskedForName(storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  try {
    storage?.setItem(ASKED_KEY, '1');
  } catch {
    // Without storage the question comes back on the next visit. That is acceptable.
  }
}
