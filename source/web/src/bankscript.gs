/* Workbench bank link.
   Passes your bank payments from Lunch Flow to your Workbench app, and checks for new ones every hour by itself.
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
  ['WB_SIGNIN', 'WB_FIRST', 'WB_GONE'].forEach(k => props.deleteProperty(k));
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
