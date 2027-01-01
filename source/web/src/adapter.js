/* The app was written against a small database interface. This gives it the same one on top of Firestore. */
import { collection, doc, setDoc, deleteDoc, onSnapshot, writeBatch, getDocsFromCache, getDocsFromServer } from 'firebase/firestore';
import { startAgain } from './fresh.js';

const clean = d => JSON.parse(JSON.stringify(d));

export function makeDb(fs, { colls, trusted, onSynced, onWriteError, onReadError }) {
  const confirmed = new Set(), latest = new Map();
  return {
    collection: name => ({
      onSnapshot(next) {
        let last = null;
        const show = snap => {
          const rows = snap.docs.map(d => [d.id, clean(d.data())]);
          latest.set(name, rows);
          const key = JSON.stringify(rows);
          if (key === last) return;
          last = key;
          next({ docs: rows.map(([id, v]) => ({ id, data: () => clean(v) })), metadata: { fromCache: false } });
        };
        /* On a device that has been fully up to date before, show its own copy straight away. Left to itself
           Firestore can hold back an empty list for 10 seconds while it tries to reach the server. */
        if (trusted()) getDocsFromCache(collection(fs, name)).then(snap => { if (last === null) show(snap); }).catch(() => {});
        return onSnapshot(collection(fs, name), { includeMetadataChanges: true }, snap => {
          const cached = snap.metadata.fromCache;
          /* a saved copy on this device only counts once the device has been fully up to date before */
          const ready = !cached || trusted();
          if (!ready) return;   /* until then the app says it is loading, and nothing can be saved over unseen records */
          show(snap);
          if (!cached && !confirmed.has(name)) { confirmed.add(name); if (confirmed.size === colls.length) onSynced(); }
        }, err => onReadError(err, name));
      }
    }),
    /* A write is kept on the device at once and sent when there is signal, so nothing here waits for the server. */
    doc: path => ({
      set: async data => { setDoc(doc(fs, path), clean(data)).catch(onWriteError); },
      delete: async () => { deleteDoc(doc(fs, path)).catch(onWriteError); }
    }),

    /* backup copies */
    ready: () => latest.size === colls.length,
    dump: () => Object.fromEntries(colls.map(c => [c, Object.fromEntries(latest.get(c) || [])])),
    async load(collections) {
      const rows = colls.flatMap(c => Object.entries(collections[c] || {}).map(([id, v]) => [c, id, v]));
      for (let i = 0; i < rows.length; i += 400) {
        const batch = writeBatch(fs);
        for (const [c, id, v] of rows.slice(i, i + 400)) batch.set(doc(fs, c, id), clean(v));
        await batch.commit();
      }
      return rows.length;
    },
    /* reads what the server holds (so an entry made on another device is not missed), then changes it in one go */
    async startAgain(collections) {
      const now = {};
      for (const c of colls) now[c] = Object.fromEntries((await getDocsFromServer(collection(fs, c))).docs.map(d => [d.id, clean(d.data())]));
      const plan = startAgain(now, collections, colls);
      const ops = [...plan.set.map(([c, id, v]) => b => b.set(doc(fs, c, id), clean(v))), ...plan.remove.map(([c, id]) => b => b.delete(doc(fs, c, id)))];
      for (let i = 0; i < ops.length; i += 450) {
        const batch = writeBatch(fs);
        for (const op of ops.slice(i, i + 450)) op(batch);
        await batch.commit();
      }
      return { loaded: Object.values(collections).reduce((n, d) => n + Object.keys(d).length, 0), removed: plan.remove.length, bookings: plan.bookings };
    }
  };
}

/* what a backup file must look like */
export function readBackup(text, colls) {
  let f;
  try { f = JSON.parse(text); } catch { return null; }
  if (!['job-book', 'job-book-fresh'].includes(f?.app) || typeof f.collections !== 'object' || !f.collections) return null;
  let count = 0;
  for (const [name, docs] of Object.entries(f.collections)) {
    if (!colls.includes(name) || typeof docs !== 'object' || !docs) return null;
    for (const [id, v] of Object.entries(docs)) {
      if (!id || id.includes('/') || typeof v !== 'object' || !v || Array.isArray(v)) return null;
      count++;
    }
  }
  return { collections: f.collections, count, saved: f.saved || '', fresh: f.app === 'job-book-fresh' };
}
