/* Workbench bank link.
   Passes your bank payments from Lunch Flow to your Workbench app, checks for new ones every hour by itself,
   and can send your devices a notification when there are some.
   It only reads your bank: nothing here can move money.
   To check by itself it keeps a sign-in to your Workbench, so don't share this script or give anyone else access to it.
   Your Lunch Flow key does NOT go in this code. Put it in Project Settings, Script properties, as LUNCHFLOW_KEY. */
const OWNER = __OWNER__;     // only this Workbench sign-in gets an answer
const APP_KEY = __APPKEY__;  // the app's public key, used to check who is asking
const PROJECT = __PROJECT__; // your Workbench database
const LUNCHFLOW = 'https://www.lunchflow.app/api/v1';
const RECORDS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents/settings/';

// Only needed if Workbench asks you to: choose allow next to Run, press Run, and give permission.
function allow() { ScriptApp.getProjectTriggers(); }

function doPost(e) {
  try {
    const ask = JSON.parse(e.postData.contents);
    checkOwner(ask.token);
    if (ask.do === 'pushKey') return reply({ key: pushKeys().pub });
    if (ask.do === 'pushAdd') return reply(addDevice(ask.endpoint));
    if (ask.do === 'pushDrop') return reply(dropDevice(ask.endpoint));
    const key = lunchKey();
    if (!key) return reply({ error: 'nokey' });
    if (ask.do === 'accounts') return reply({ accounts: lunch('/accounts', key).accounts || [] });
    if (!ask.account) return reply({ error: 'noaccount' });
    if (ask.do === 'auto') return reply(startChecking(ask, key));
    return reply(fetchBank(ask.account, ask.from, key));
  } catch (x) {
    return reply({ error: String((x && x.message) || x) });
  }
}

function fetchBank(account, from, key) {
  const path = '/accounts/' + encodeURIComponent(account);
  const since = /^\d{4}-\d{2}-\d{2}$/.test(from) ? '?from=' + from : '';
  const out = { transactions: lunch(path + '/transactions' + since, key).transactions };
  try { out.balance = lunch(path + '/balance', key).balance; } catch (x) {}
  try { out.account = (lunch('/accounts', key).accounts || []).filter(a => String(a.id) === String(account))[0]; } catch (x) {}
  return out;
}

/* ---------- checking by itself ---------- */
function startChecking(ask, key) {
  const me = signIn(ask.refresh);
  const first = /^\d{4}-\d{2}-\d{2}$/.test(ask.first) ? ask.first : '';
  PropertiesService.getScriptProperties().setProperties({ WB_SIGNIN: me.refresh, WB_FIRST: first });
  if (!timers().length) ScriptApp.newTrigger('checkBank').timeBased().everyHours(1).create();
  leave(me.token, String(ask.account), first, key);
  return { auto: true };
}

// Google runs this every hour.
function checkBank() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('WB_SIGNIN');
  if (!saved) return stopChecking();
  let me;
  try { me = signIn(saved); } catch (x) { if (x.message === 'signin') stopChecking(); throw x; }
  if (me.refresh !== saved) props.setProperty('WB_SIGNIN', me.refresh);
  const link = record(me.token, 'bankfeed');
  const account = link && link.fields && link.fields.account && link.fields.account.stringValue;
  if (!account) {  // disconnected in Workbench: after a day of that, forget the sign-in and stop
    const since = Number(props.getProperty('WB_GONE')) || Date.now();
    props.setProperty('WB_GONE', String(since));
    if (Date.now() - since > 864e5) stopChecking();
    return;
  }
  props.deleteProperty('WB_GONE');
  const key = lunchKey();
  if (key) leave(me.token, account, props.getProperty('WB_FIRST'), key);
}

// fetch the payments and leave them in your records, where Workbench picks them up
function leave(token, account, first, key) {
  const checked = new Date().toISOString();
  let from = Utilities.formatDate(new Date(Date.now() - 45 * 864e5), 'Europe/London', 'yyyy-MM-dd');
  if (first && first > from) from = first;
  let found;
  try { found = fetchBank(account, from, key); } catch (x) { found = { error: String((x && x.message) || x) }; }
  if (found.transactions) found.transactions = found.transactions.map(t =>
    ({ id: t.id, date: t.date, amount: t.amount, currency: t.currency, merchant: t.merchant, description: t.description, isPending: t.isPending }));
  found.from = from;
  found.accountId = account;
  const r = UrlFetchApp.fetch(RECORDS + 'bankinbox', {
    method: 'patch', contentType: 'application/json', headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true,
    payload: JSON.stringify({ fields: { checked: { stringValue: checked }, json: { stringValue: JSON.stringify(found) } } }) });
  if (r.getResponseCode() !== 200) throw new Error('records ' + r.getResponseCode());
  // only after they are saved, so that they are there when the notification is tapped
  if (found.transactions && newPayments(found.transactions)) {
    try { notifyAll(); } catch (x) { console.log('notification: ' + x.message); }
  }
}

function record(token, name) {
  const r = UrlFetchApp.fetch(RECORDS + name, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  if (r.getResponseCode() === 404) return null;
  if (r.getResponseCode() !== 200) throw new Error('records ' + r.getResponseCode());
  return JSON.parse(r.getContentText());
}

function timers() {
  return ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'checkBank');
}

function stopChecking() {
  timers().forEach(t => ScriptApp.deleteTrigger(t));
  const props = PropertiesService.getScriptProperties();
  ['WB_SIGNIN', 'WB_FIRST', 'WB_GONE', 'WB_TOLD'].forEach(k => props.deleteProperty(k));
}

/* ---------- notifications ---------- */
// how many payments have turned up since the last time. Recent ones only, and nothing the first time round
function newPayments(list) {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('WB_TOLD');
  const told = saved ? JSON.parse(saved) : null;
  const since = Utilities.formatDate(new Date(Date.now() - 10 * 864e5), 'Europe/London', 'yyyy-MM-dd');
  const now = {};
  list.forEach(t => {
    const date = String(t.date || '').slice(0, 10);
    if (String(t.isPending) === 'true' || !Number(t.amount) || date < since) return;
    const mark = date + ':' + b64url(sha256(bytesOf([Number(t.amount), t.merchant, t.description].join('|')))).slice(0, 8);
    now[mark] = (now[mark] || 0) + 1;
  });
  let fresh = 0;
  const keep = {};
  Object.keys(Object.assign({}, told, now)).sort().reverse().slice(0, 300).forEach(mark => {
    if (mark.slice(0, 10) < since) return;
    const before = (told && told[mark]) || 0;
    keep[mark] = Math.max(before, now[mark] || 0);
    if (told) fresh += Math.max(0, (now[mark] || 0) - before);
  });
  props.setProperty('WB_TOLD', JSON.stringify(keep));
  return fresh;
}

function devices() {
  return JSON.parse(PropertiesService.getScriptProperties().getProperty('WB_DEVICES') || '[]');
}

function keepDevices(list) {
  PropertiesService.getScriptProperties().setProperty('WB_DEVICES', JSON.stringify(list.slice(-6)));
}

function addDevice(endpoint) {
  if (!/^https:\/\/[^\s\/]+\/\S+$/.test(endpoint)) return { error: 'noendpoint' };
  const code = notify(endpoint);  // a test straight away
  if (code >= 300) return { error: 'push ' + code };
  keepDevices(devices().filter(d => d !== endpoint).concat(endpoint));
  return { push: true };
}

function dropDevice(endpoint) {
  keepDevices(devices().filter(d => d !== endpoint));
  return { push: false };
}

function notifyAll() {
  const list = devices();
  // 404 and 410 mean that device has stopped listening
  const keep = list.filter(d => { const code = notify(d); return code !== 404 && code !== 410; });
  if (keep.length !== list.length) keepDevices(keep);
}

// A web push with nothing in it: the app on the device supplies the words, so nothing about your money is sent
function notify(endpoint) {
  const keys = pushKeys();
  const part = o => b64url(bytesOf(JSON.stringify(o)));
  const unsigned = part({ typ: 'JWT', alg: 'ES256' }) + '.'
    + part({ aud: endpoint.match(/^https:\/\/[^\/]+/)[0], exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:' + OWNER });
  const jwt = unsigned + '.' + b64url(sign(bytesOf(unsigned), keys.secret));
  return UrlFetchApp.fetch(endpoint, {
    method: 'post', payload: '', muteHttpExceptions: true,
    headers: { Authorization: 'vapid t=' + jwt + ', k=' + keys.pub, TTL: '86400', Urgency: 'high' } }).getResponseCode();
}

/* Notifications must be signed to show they come from you. The maths below is the standard one for that
   (ECDSA on the P-256 curve, SHA-256, RFC 6979). The secret is made here and never leaves the script. */
const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), THREE = BigInt(3);
const FIELD = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const ORDER = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const BASE = [BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
              BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')];

function pushKeys() {
  const props = PropertiesService.getScriptProperties();
  let seed = props.getProperty('WB_PUSHKEY');
  if (!seed) {
    seed = b64url(sha256(bytesOf(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid())));
    props.setProperty('WB_PUSHKEY', seed);
  }
  const secret = numberOf(sha256(bytesOf(seed))) % (ORDER - ONE) + ONE;
  const point = times(secret, BASE);
  return { secret: secret, pub: b64url([4].concat(bytes32(point[0]), bytes32(point[1]))) };
}

function mod(a, m) { const r = a % m; return r < ZERO ? r + m : r; }

function inverse(a, m) {
  let r = mod(a, m), s = m, x = ONE, y = ZERO;
  while (s !== ZERO) { const q = r / s; [r, s] = [s, r - q * s]; [x, y] = [y, x - q * y]; }
  return mod(x, m);
}

function plus(p, q) {
  if (!p) return q;
  if (!q) return p;
  let slope;
  if (p[0] === q[0]) {
    if (mod(p[1] + q[1], FIELD) === ZERO) return null;
    slope = mod((THREE * p[0] * p[0] - THREE) * inverse(TWO * p[1], FIELD), FIELD);
  } else {
    slope = mod((q[1] - p[1]) * inverse(q[0] - p[0], FIELD), FIELD);
  }
  const x = mod(slope * slope - p[0] - q[0], FIELD);
  return [x, mod(slope * (p[0] - x) - p[1], FIELD)];
}

function times(k, p) {
  let total = null;
  for (; k > ZERO; k = k >> ONE) {
    if ((k & ONE) === ONE) total = plus(total, p);
    p = plus(p, p);
  }
  return total;
}

function sign(message, secret) {
  const digest = sha256(message), x = bytes32(secret), z = mod(numberOf(digest), ORDER), h = bytes32(z);
  let v = new Array(32).fill(1), k = new Array(32).fill(0);
  k = hmac(k, v.concat(0, x, h)); v = hmac(k, v);
  k = hmac(k, v.concat(1, x, h)); v = hmac(k, v);
  for (;;) {
    v = hmac(k, v);
    const nonce = numberOf(v);
    if (nonce > ZERO && nonce < ORDER) {
      const r = mod(times(nonce, BASE)[0], ORDER);
      const s = mod(inverse(nonce, ORDER) * (z + r * secret), ORDER);
      if (r !== ZERO && s !== ZERO) return bytes32(r).concat(bytes32(s));
    }
    k = hmac(k, v.concat(0)); v = hmac(k, v);
  }
}

// Google's tools count bytes from -128 to 127, the maths from 0 to 255
function signedBytes(a) { return a.map(b => b > 127 ? b - 256 : b); }
function plainBytes(a) { return a.map(b => b & 255); }
function bytesOf(text) { return plainBytes(Utilities.newBlob(text).getBytes()); }
function sha256(a) { return plainBytes(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, signedBytes(a))); }
function hmac(key, a) { return plainBytes(Utilities.computeHmacSha256Signature(signedBytes(a), signedBytes(key))); }
function b64url(a) { return Utilities.base64EncodeWebSafe(signedBytes(a)).replace(/=+$/, ''); }
function numberOf(a) { return a.reduce((n, b) => (n << BigInt(8)) | BigInt(b), ZERO); }
function bytes32(n) {
  const out = [];
  for (let i = 0; i < 32; i++) { out.unshift(Number(n & BigInt(255))); n = n >> BigInt(8); }
  return out;
}

/* ---------- who is asking ---------- */
function signIn(saved) {
  const r = UrlFetchApp.fetch('https://securetoken.googleapis.com/v1/token?key=' + APP_KEY, {
    method: 'post', payload: { grant_type: 'refresh_token', refresh_token: String(saved || '') }, muteHttpExceptions: true });
  if (r.getResponseCode() === 400) throw new Error('signin');
  if (r.getResponseCode() !== 200) throw new Error('google ' + r.getResponseCode());
  const t = JSON.parse(r.getContentText());
  checkOwner(t.id_token);
  return { token: t.id_token, refresh: t.refresh_token };
}

function checkOwner(token) {
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + APP_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: String(token || '') }), muteHttpExceptions: true });
  const users = r.getResponseCode() === 200 && JSON.parse(r.getContentText()).users;
  if (!users || !users[0] || String(users[0].email).toLowerCase() !== OWNER.toLowerCase()) throw new Error('signin');
}

function lunchKey() {
  return String(PropertiesService.getScriptProperties().getProperty('LUNCHFLOW_KEY') || '').trim();
}

function lunch(path, key) {
  const r = UrlFetchApp.fetch(LUNCHFLOW + path, { headers: { 'x-api-key': key }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('lunch ' + r.getResponseCode());
  return JSON.parse(r.getContentText());
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return reply({ workbench: 'The bank link is running.' });
}
