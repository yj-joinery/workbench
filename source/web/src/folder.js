/* A folder on this device for invoices and downloads. Chrome (computer and Android) lets a page write into a
   folder the person has chosen; the choice is kept on this device only. Anything wrong: back to Downloads. */
const store = () => new Promise((ok, no) => {
  const r = indexedDB.open('workbench-folder', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function kv(mode, act) {
  const db = await store();
  try {
    return await new Promise((ok, no) => { const t = db.transaction('kv', mode), q = act(t.objectStore('kv')); t.oncomplete = () => ok(q.result); t.onabort = t.onerror = () => no(t.error); });
  } finally { db.close(); }
}

export const supported = () => typeof window.showDirectoryPicker === 'function';
let dir = null;
export const name = () => dir?.name || '';
export const restored = supported() ? kv('readonly', s => s.get('dir')).then(d => { dir = d || null; }, () => {}) : Promise.resolve();

export async function choose() {
  const picked = await window.showDirectoryPicker({ id: 'workbench', mode: 'readwrite', startIn: 'documents' });
  dir = picked;
  try { await kv('readwrite', s => s.put(picked, 'dir')); } catch (e) { console.warn('folder not remembered', e?.name); }
}
export async function forget() {
  dir = null;
  try { await kv('readwrite', s => s.delete('dir')); } catch {}
}

/* a name not already taken, for copies that must never replace an older one */
async function free(wanted) {
  const dot = wanted.lastIndexOf('.'), stem = wanted.slice(0, dot), ext = wanted.slice(dot);
  let n = wanted;
  for (let i = 2; i < 100; i++) {
    try { await dir.getFileHandle(n); } catch { return n; }
    n = `${stem} (${i})${ext}`;
  }
  return n;
}
/* true once the file is in the folder; false if it has to go to Downloads instead */
export async function save(filename, blob, keep) {
  await restored;
  if (!dir) return false;
  try {
    let may = await dir.queryPermission({ mode: 'readwrite' });
    if (may !== 'granted') may = await dir.requestPermission({ mode: 'readwrite' });
    if (may !== 'granted') return false;
    const file = await dir.getFileHandle(keep ? await free(filename) : filename, { create: true });
    const w = await file.createWritable();
    await w.write(blob); await w.close();
    return true;
  } catch (e) { console.warn('not saved to the folder', e?.name); return false; }
}
