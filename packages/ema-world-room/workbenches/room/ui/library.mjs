// Keep actual copies, not picker handles or references to a download directory.
// The three slots change atomically; directories, permissions and actor grants
// are deliberately absent. The database is private to this browser origin.
const keys = ["world", "partner", "player"];
async function transact(key, write) {
  const db = await new Promise((yes, no) => {
    const open = indexedDB.open("ema-rooms", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("installed");
    open.onsuccess = () => yes(open.result);
    open.onerror = open.onblocked = () => no(Error("房间存储暂不可用"));
  });
  try {
    return await new Promise((yes, no) => {
      const tx = db.transaction("installed", write ? "readwrite" : "readonly");
      const store = tx.objectStore("installed");
      const request = write ? write(store, key) : store.get(key);
      tx.oncomplete = () => yes(request.result);
      tx.onabort = () => no(tx.error);
    });
  } finally { db.close(); }
}

export function library(scope) {
  let saved;
  return {
    async load() {
      const record = await transact(scope);
      if (!record) return;
      const result = {};
      for (const key of keys) {
        const entry = record[key];
        if (!entry && key === "player") { result[key] = null; continue; }
        if (!(entry?.bytes instanceof ArrayBuffer) || !entry.name) throw Error("资源不完整");
        result[key] = new File([entry.bytes], entry.name);
      }
      saved = result;
      return result;
    },
    async install(files) {
      if (saved && keys.every(key => files[key] === saved[key])) return;
      const record = {};
      for (const key of keys) {
        const f = files[key];
        if (f) record[key] = { name: f.name, bytes: await f.arrayBuffer() };
      }
      await transact(scope, (store, key) => store.put(record, key));
      saved = { ...files };
    },
    async clear() {
      await transact(scope, (store, key) => store.delete(key));
      saved = undefined;
    },
  };
}
