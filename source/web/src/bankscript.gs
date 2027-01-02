/* Workbench bank link.
   Passes your bank payments from Lunch Flow to your Workbench app. It only reads: nothing here can move money.
   Your Lunch Flow key does NOT go in this code. Put it in Project Settings, Script properties, as LUNCHFLOW_KEY. */
const OWNER = __OWNER__;     // only this Workbench sign-in gets an answer
const APP_KEY = __APPKEY__;  // the app's public key, used to check who is asking
const LUNCHFLOW = 'https://www.lunchflow.app/api/v1';

function doPost(e) {
  try {
    const ask = JSON.parse(e.postData.contents);
    checkOwner(ask.token);
    const key = String(PropertiesService.getScriptProperties().getProperty('LUNCHFLOW_KEY') || '').trim();
    if (!key) return reply({ error: 'nokey' });
    if (ask.do === 'accounts') return reply({ accounts: lunch('/accounts', key).accounts || [] });
    if (!ask.account) return reply({ error: 'noaccount' });
    const path = '/accounts/' + encodeURIComponent(ask.account);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(ask.from) ? '?from=' + ask.from : '';
    const out = { transactions: lunch(path + '/transactions' + from, key).transactions };
    try { out.balance = lunch(path + '/balance', key).balance; } catch (x) {}
    try { out.account = (lunch('/accounts', key).accounts || []).filter(a => String(a.id) === String(ask.account))[0]; } catch (x) {}
    return reply(out);
  } catch (x) {
    return reply({ error: String((x && x.message) || x) });
  }
}

function checkOwner(token) {
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + APP_KEY, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify({ idToken: String(token || '') }), muteHttpExceptions: true });
  const users = r.getResponseCode() === 200 && JSON.parse(r.getContentText()).users;
  if (!users || !users[0] || String(users[0].email).toLowerCase() !== OWNER.toLowerCase()) throw new Error('signin');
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
