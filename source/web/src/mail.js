/* Send an email with a file attached from the owner's own Gmail.
   Only the "send" permission is asked for: the app cannot read any mail. */
const SCOPE = 'https://www.googleapis.com/auth/gmail.send';

const problem = (code, detail) => Object.assign(new Error(code), { code, detail });

const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const utf8 = s => new TextEncoder().encode(s);
const lines = s => s.replace(/.{76}/g, '$&\r\n');
const oneLine = s => String(s).replace(/[\r\n]+/g, ' ');
const header = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(utf8(s))}?=`;

export function makeMime({ to, subject, text, filename, pdf }) {
  const edge = 'workbench-' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  return [
    `To: ${oneLine(to)}`, `Subject: ${header(oneLine(subject))}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${edge}"`, '',
    `--${edge}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', lines(b64(utf8(text.replace(/\r?\n/g, '\r\n')))),
    `--${edge}`, `Content-Type: application/pdf; name="${filename}"`, `Content-Disposition: attachment; filename="${filename}"`, 'Content-Transfer-Encoding: base64', '', lines(b64(pdf)),
    `--${edge}--`, ''
  ].join('\r\n');
}

export function makeMail(clientId) {
  if (!clientId) return null;
  let loading = null, token = '', until = 0;
  const google = () => window.google?.accounts?.oauth2;

  /* Google's sign-in script, fetched ahead so that its window can open straight from a tap */
  function ready() {
    if (google()) return Promise.resolve();
    return loading ||= new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = () => ok();
      s.onerror = () => { loading = null; s.remove(); no(problem('unreachable')); };
      document.head.append(s);
    });
  }

  /* must be called while the tap still counts, so nothing is awaited before Google's window opens */
  function permit(from) {
    if (token && Date.now() < until) return Promise.resolve(token);
    if (!google()) { ready().catch(() => {}); return Promise.reject(problem('loading')); }
    return new Promise((ok, no) => {
      google().initTokenClient({
        client_id: clientId, scope: SCOPE, prompt: '', ...(from ? { login_hint: from } : {}),
        callback: r => {
          if (r.error || !google().hasGrantedAllScopes(r, SCOPE)) return no(problem('denied'));
          token = r.access_token; until = Date.now() + (Number(r.expires_in || 3600) - 60) * 1000; ok(token);
        },
        error_callback: e => no(problem(e?.type === 'popup_failed_to_open' ? 'blocked' : 'closed'))
      }).requestAccessToken();
    });
  }

  async function send({ to, subject, text, filename, data, from }) {
    if (!navigator.onLine) throw problem('offline');
    const access = await permit(from);
    const pdf = new Uint8Array(await new Blob([data]).arrayBuffer());
    const raw = b64(utf8(makeMime({ to, subject, text, filename, pdf }))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    let res;
    try {
      res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' }, body: JSON.stringify({ raw })
      });
    } catch { throw problem('unsure'); }
    if (res.ok) return;
    const info = await res.json().catch(() => null), said = info?.error?.message || String(res.status);
    if (res.status === 401) { token = ''; throw problem('expired'); }
    if (res.status === 403 && /has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(JSON.stringify(info))) throw problem('off');
    if (res.status >= 500) throw problem('unsure');
    throw problem('refused', said);
  }

  return { ready, send };
}
