/* Standalone version: sign-in, the shared database, saving and sending files, backups. */
import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, terminate, clearIndexedDbPersistence } from 'firebase/firestore';
import { makeDb, readBackup } from './adapter.js';
import * as folder from './folder.js';
import { makeMail } from './mail.js';
import BANK_SCRIPT from './bankscript.gs';

const COLLS = __COLLS__;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const config = window.FIREBASE_CONFIG;

/* Before saying who is signed in, Firebase checks with Google and will wait 30 seconds for an answer.
   The records are already on this device, so while the app is opening that check gets 2 seconds,
   and after that the saved sign-in is used. */
let opening = true;
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  if (!opening || !/^https:\/\/(identitytoolkit|securetoken)\.googleapis\.com\//.test(String(input?.url || input))) return realFetch(input, init);
  return realFetch(input, { ...init, signal: AbortSignal.timeout(2000) });
};

let resolveDb, user = null, fs = null, auth = null, db = null, toastTimer;
const dbReady = new Promise(r => resolveDb = r);

function say(msg) {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 6000);
}

/* ---------- full-screen notices and sign-in ---------- */
function gate(html) {
  let g = $('#gate');
  if (!g) { g = document.createElement('div'); g.id = 'gate'; document.body.append(g); }
  g.innerHTML = `<div class="gatebox"><h1>Workbench</h1>${html}</div>`;
  return g;
}
const ungate = () => $('#gate')?.remove();

const why = code => ({
  'auth/invalid-credential': "That email or password isn't right.",
  'auth/wrong-password': "That email or password isn't right.",
  'auth/user-not-found': "That email or password isn't right.",
  'auth/invalid-email': "That doesn't look like an email address.",
  'auth/missing-password': 'Type your password.',
  'auth/network-request-failed': 'No connection. You need signal to sign in.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/operation-not-allowed': 'Email sign-in is switched off in Firebase. Turn on Email/Password under Authentication.'
}[code] || `Couldn't sign in (${code || 'unknown problem'}).`);

function signInScreen() {
  const g = gate(`<form id="signin" novalidate>
    <label class="f" for="si_email">Email<input id="si_email" type="email" autocomplete="username" required></label>
    <label class="f" for="si_pass">Password<input id="si_pass" type="password" autocomplete="current-password" required></label>
    <p class="err" role="alert"></p>
    <div class="actions"><button class="btn primary" type="submit">Sign in</button></div>
    <div class="actions"><button class="btn" type="button" id="si_forgot">Forgot password</button></div></form>`);
  const err = g.querySelector('.err'), email = () => g.querySelector('#si_email').value.trim();
  g.querySelector('#signin').addEventListener('submit', async e => {
    e.preventDefault(); e.stopPropagation(); err.textContent = '';
    if (!email()) return void (err.textContent = 'Type your email.');
    const btn = g.querySelector('button[type=submit]'); btn.disabled = true;
    try { await signInWithEmailAndPassword(auth, email(), g.querySelector('#si_pass').value); }
    catch (x) { err.textContent = why(x.code); btn.disabled = false; }
  });
  g.querySelector('#si_forgot').addEventListener('click', async e => {
    e.stopPropagation();
    if (!email()) return void (err.textContent = 'Type your email first.');
    try { await sendPasswordResetEmail(auth, email()); err.textContent = 'If that email has an account, a reset link is on its way.'; }
    catch (x) { err.textContent = why(x.code); }
  });
}

function refused() {
  const g = gate(`<p>The database turned this sign-in away.</p>
    <p class="muted">In Firebase, open Firestore, then Rules. The email there must be exactly <b>${esc(user?.email)}</b>. Press Publish, then try again.</p>
    <div class="actions"><button class="btn primary" id="retry">Try again</button></div>
    <div class="actions"><button class="btn" id="out">Sign out</button></div>`);
  g.querySelector('#retry').addEventListener('click', () => location.reload());
  g.querySelector('#out').addEventListener('click', leave);
}

/* ---------- files ---------- */
const typeOf = name => name.endsWith('.csv') ? 'text/csv;charset=utf-8' : name.endsWith('.pdf') ? 'application/pdf' : 'application/json';
function download(filename, data) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: typeOf(filename) }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
/* into the chosen folder if there is one, otherwise Downloads; says where it went */
async function put(filename, data, keep) {
  await folder.restored;
  const which = /^Invoice \d+\.pdf$/.test(filename) && folder.name('inv') ? 'inv' : 'all', to = folder.name(which);
  if (to) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: typeOf(filename) });
    if (await folder.save(which, filename, blob, keep)) return `Saved to your ${to} folder.`;
    download(filename, blob);
    return `Couldn't use your ${to} folder, so it's in Downloads.`;
  }
  download(filename, data);
  return 'Saved to your downloads.';
}
const downloads = { save: async ({ filename, data }) => { say(await put(filename, data)); return { status: 'saved' }; } };

/* the Settings part for it; only where the browser can do it */
const folderPart = () => {
  if (!folder.supported()) return '';
  const all = folder.name('all'), inv = folder.name('inv'), its = n => `the folder <b dir="auto">${esc(n)}</b>`;
  const button = (web, text) => `<div class="actions"><button type="button" class="btn" data-web="${web}">${text}</button></div>`;
  return `<h3 style="margin-top:20px">Where files are saved</h3>
    <p class="small muted" style="margin:4px 0 0">Choose these once on each device.</p>
    <p class="small" style="margin:12px 0 6px"><b>Invoices</b> go to ${inv ? its(inv) : all ? its(all) + ', with everything else' : 'Downloads'}.</p>
    ${button('invfolder', inv ? 'Change invoices folder' : 'Choose a folder for invoices')}
    ${inv ? button('noinvfolder', 'Keep invoices with everything else') : ''}
    <p class="small" style="margin:16px 0 6px"><b>Everything else</b> (spreadsheets, reports, backups) goes to ${all ? its(all) : 'Downloads'}.</p>
    ${button('folder', all ? 'Change folder' : 'Choose a folder')}
    ${all ? button('nofolder', 'Use Downloads again') : ''}`;
};
const drawFolder = () => { const box = $('#folderbox'); if (box) box.innerHTML = folderPart(); };
folder.restored.then(drawFolder);
async function setFolder(which) {
  try {
    await folder.choose(which); drawFolder();
    say(`${which === 'inv' ? 'Invoices' : folder.name('inv') ? 'Other files' : 'Files'} will now be saved to your ${folder.name(which)} folder.`);
  }
  catch (e) { if (e?.name !== 'AbortError') { console.warn(e); say("Couldn't use that folder. Try making a new one and choosing it."); } }
}

const canSend = (() => {
  try { return !!navigator.canShare?.({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; }
})();
const share = canSend ? {
  async file({ filename, data, title }) {
    try { await navigator.share({ files: [new File([data], filename, { type: 'application/pdf' })], title }); }
    catch (e) { if (e.name !== 'AbortError') throw e; }
  }
} : null;

/* sending from Gmail is on only once a Google client ID has been set up */
const mail = makeMail(window.GMAIL_CLIENT_ID);

/* ---------- the bank link ---------- */
/* The user's own Google script holds the Lunch Flow key. The sign-in token only ever goes to a script.google.com address. */
const SCRIPT_URL = /^https:\/\/script\.google\.com\/(a\/macros\/[\w.-]+\/|macros\/)s\/[\w-]+\/exec$/;
const bankfeed = {
  script: () => BANK_SCRIPT.replace('__OWNER__', () => JSON.stringify(user.email)).replace('__APPKEY__', () => JSON.stringify(config.apiKey)).replace('__PROJECT__', () => JSON.stringify(config.projectId)),
  valid: url => SCRIPT_URL.test(url),
  async ask(url, what) {
    if (!SCRIPT_URL.test(url)) throw new Error('address');
    try {
      const token = await user.getIdToken();
      /* to check by itself the script needs to stay signed in, so that one request hands it the lasting sign-in too */
      const lasting = what.do === 'auto' ? { refresh: user.refreshToken } : {};
      /* sent as plain text: Google scripts don't answer the browser's advance check that a JSON type would set off */
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...what, ...lasting, token }), signal: AbortSignal.timeout(45000) });
      return await r.json();
    } catch (e) { console.warn(e); throw new Error(navigator.onLine ? 'unreachable' : 'offline'); }
  }
};

/* ---------- notifications on this device ---------- */
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function subscribed() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
bankfeed.push = {
  async state() {
    if (!canPush()) return 'none';
    if (Notification.permission === 'denied') return 'blocked';
    return Notification.permission === 'granted' && await subscribed() ? 'on' : 'off';
  },
  /* the permission question has to be the first thing after the tap */
  async on(url) {
    if (await Notification.requestPermission() !== 'granted') throw new Error('blocked');
    const got = await bankfeed.ask(url, { do: 'pushKey' });
    if (!got.key) throw new Error(got.error || 'noaccount');
    const reg = await navigator.serviceWorker.ready;
    const key = keyBytes(got.key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && String(new Uint8Array(sub.options.applicationServerKey || [])) !== String(key)) { await sub.unsubscribe(); sub = null; }
    sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    reg.active?.postMessage('push-test');
    const added = await bankfeed.ask(url, { do: 'pushAdd', endpoint: sub.endpoint });
    if (!added.push) { await sub.unsubscribe(); throw new Error(added.error || 'noaccount'); }
  },
  async off(url) {
    const sub = await subscribed();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    try { await bankfeed.ask(url, { do: 'pushDrop', endpoint }); } catch (e) { console.warn(e); }   /* the script drops it anyway when it finds it gone */
  }
};

/* ---------- account and backups (shown under Settings) ---------- */
const account = {
  html: () => `<div id="folderbox">${folderPart()}</div><h3 style="margin-top:20px">Backup and sign-in</h3>
    <p class="small muted" style="margin:4px 0 8px">Signed in as ${esc(user?.email)}.</p>
    <div class="actions"><button type="button" class="btn" data-web="backup">Save a backup copy</button></div>
    <div class="actions"><button type="button" class="btn" data-web="load">Load a backup or transfer file</button></div>
    <div class="actions"><button type="button" class="btn" data-web="signout">Sign out</button></div>`
};

async function backup(name = 'Workbench backup') {
  if (!db?.ready()) return say('Still loading your records. Try again in a moment.');
  const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const where = await put(`${name} ${day}.json`, JSON.stringify({ app: 'job-book', version: 1, saved: day, collections: db.dump() }), true);
  say(`${where} Keep it private: it has your customers in it.`);
  return true;
}

function load() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.json,application/json'; input.hidden = true; input.id = 'loadfile';
  $('#loadfile')?.remove(); document.body.append(input);
  input.addEventListener('change', async () => {
    const file = input.files[0]; input.remove();
    if (!file) return;
    const got = readBackup(await file.text(), COLLS);
    if (!got) return say("That isn't a Workbench backup file.");
    if (!navigator.onLine) return say('Connect to the internet first, then load it.');
    if (got.fresh) return startOver(got);
    if (!confirm(`Load ${got.count} records${got.saved ? ' saved on ' + got.saved : ''}? Records with the same entry are replaced. Nothing else is removed.`)) return;
    say('Loading…');
    try { const n = await db.load(got.collections); say(`Loaded ${n} records.`); }
    catch (e) { console.error(e); say("Couldn't load it. Check your signal and try again."); }
  });
  input.click();
}

/* a file that replaces the records: bookings and settings stay, and a copy of how things were is saved first */
async function startOver(got) {
  if (!db?.ready()) return say('Still loading your records. Try again in a moment.');
  if (!confirm('Start again from this file?\n\nYour bookings and settings are kept. Everything else in the app is cleared and replaced with the figures in the file.\n\nA copy of how it is now is saved to your downloads first.')) return;
  if (!await backup('Workbench before starting again')) return;
  say('Loading…');
  try {
    const r = await db.startAgain(got.collections);
    say(`Done. ${r.bookings} ${r.bookings === 1 ? 'booking' : 'bookings'} kept and the new figures loaded.`);
  } catch (e) { console.error(e); say("Couldn't load it. Check your signal and try again."); }
}

async function leave() {
  if (!confirm('Sign out on this device? Anything not yet sent is lost if you have no signal.')) return;
  try { localStorage.removeItem(trustKey()); } catch {}
  forget = true;
  await signOut(auth);
  try { await terminate(fs); await clearIndexedDbPersistence(fs); } catch {}
  location.reload();
}

document.addEventListener('click', e => {
  const what = e.target.closest('[data-web]')?.dataset.web;
  if (what === 'backup') backup();
  if (what === 'load') load();
  if (what === 'signout') leave();
  if (what === 'folder') setFolder('all');
  if (what === 'invfolder') setFolder('inv');
  if (what === 'nofolder') folder.forget('all').then(() => { drawFolder(); say('Back to Downloads.'); });
  if (what === 'noinvfolder') folder.forget('inv').then(() => { drawFolder(); say('Invoices now go with everything else.'); });
});

/* ---------- the phone's back button goes back one screen instead of leaving the app ---------- */
function backButton() {
  const overlay = $('#overlay');
  let have = 0, moving = false;   // history entries added for the screens that are open
  // a page opened inside a tab counts as one step, and each screen over it as one more
  const want = () => Number(document.body.dataset.page || 0) + (overlay.hidden ? 0 : Number(overlay.dataset.depth || 1));
  function sync() {
    if (moving) return;
    const n = want();
    while (have < n) history.pushState({ sheet: ++have }, '');
    if (have > n) { const by = n - have; have = n; moving = true; history.go(by); }
  }
  const watch = new MutationObserver(sync);
  watch.observe(overlay, { attributes: true, attributeFilter: ['hidden', 'data-depth'] });
  watch.observe(document.body, { attributes: true, attributeFilter: ['data-page'] });
  addEventListener('popstate', () => {
    if (moving) { moving = false; return sync(); }
    if (!have) return;
    have--;
    if (overlay.hidden) return void $('#view [data-act=pageBack]')?.click();
    const close = $('#sheet [data-act=close]');
    if (close) close.click(); else overlay.hidden = true;
  });
}

/* The app opens from the copy kept on the device. A newer version is fetched behind it: taken up straight away
   if nothing has been touched yet, otherwise mentioned. */
function keepUpToDate() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  const sw = navigator.serviceWorker, hadOne = !!sw.controller;
  let touched = false;
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { touched = true; }, { capture: true, once: true });
  sw.addEventListener('controllerchange', () => {
    if (!hadOne) return;
    if (!touched) location.reload(); else say('A newer version is ready. Close the app and open it again.');
  });
  sw.register('sw.js').then(r => document.addEventListener('visibilitychange', () => { if (!document.hidden) r?.update().catch(() => {}); })).catch(() => {});
}

/* ---------- start ---------- */
const trustKey = () => `jobbook-synced:${config.projectId}:${user?.uid}`;
const trusted = () => { try { return localStorage.getItem(trustKey()) === '1'; } catch { return false; } };

const things = { db: () => dbReady, downloads: () => downloads, share: () => share, account: () => account, mail: () => mail, bankfeed: () => bankfeed };
/* where you were in the app, kept so that a reload (or the phone restarting the app) puts you back there */
const PLACE = 'wb-place', BACK_WITHIN = 30 * 60000;
let whereNow = null, forget = false;
function lastPlace() {
  try { const p = JSON.parse(localStorage.getItem(PLACE)); localStorage.removeItem(PLACE); return p && Date.now() - p.at < BACK_WITHIN ? p : undefined; }
  catch { return undefined; }
}
function keepPlace() {
  if (!whereNow || forget) return;
  try { localStorage.setItem(PLACE, JSON.stringify({ ...whereNow(), at: Date.now() })); } catch {}
}
addEventListener('pagehide', keepPlace);
document.addEventListener('visibilitychange', () => { if (document.hidden) keepPlace(); });
window.claude = { use: async name => things[name] ? things[name]() : null, hot: { data: lastPlace(), snapshot: fn => { whereNow = fn; } } };

document.addEventListener('DOMContentLoaded', () => {
  backButton();
  for (const f of ['400 20px Barlow', '500 20px Barlow', '600 20px Barlow', '600 20px "Barlow Semi Condensed"', '700 20px "Barlow Semi Condensed"', '500 20px "Frank Ruhl Libre"', '700 20px "Frank Ruhl Libre"'])
    document.fonts?.load(f, 'A£א').catch(() => {});
  keepUpToDate();
  if (navigator.onLine) mail?.ready().catch(() => {});
  if (!config?.apiKey || !config?.projectId) return gate('<p>This copy isn\'t connected to a database yet.</p>');

  const app = initializeApp(config);
  auth = getAuth(app);
  onAuthStateChanged(auth, u => {
    opening = false;
    if (!u) { if (!user) signInScreen(); return; }
    if (user) return;
    user = u; ungate();
    navigator.storage?.persist?.().catch(() => {});
    fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
    db = makeDb(fs, {
      colls: COLLS, trusted,
      onSynced: () => { try { localStorage.setItem(trustKey(), '1'); } catch {} },
      onWriteError: e => { console.error(e); e.code === 'permission-denied' ? refused() : say("That didn't save. Try it again."); },
      onReadError: e => { console.error(e); e.code === 'permission-denied' ? refused() : say("Your records stopped loading. Close the app and open it again."); }
    });
    resolveDb(db);
  });
});
