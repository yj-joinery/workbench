/* "Start again": the file becomes the records, except that bookings, what they hang on and the person's own
   settings stay. Works out the result from what is there now; nothing is written here. */
const same = s => String(s || '').trim().toLowerCase();
const filled = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== '' && v != null));

export function startAgain(now, file, colls) {
  const next = Object.fromEntries(colls.map(c => [c, { ...(file[c] || {}) }]));
  const had = c => now[c] || {};
  const bookings = Object.entries(had('bookings'));
  for (const [id, b] of bookings) next.bookings[id] = { ...b };
  const names = new Set(bookings.map(([, b]) => same(b.customer)).filter(Boolean));

  /* a day booked on a big job keeps that job */
  for (const [, b] of bookings) if (b.jobId && had('jobs')[b.jobId] && !next.jobs[b.jobId]) next.jobs[b.jobId] = had('jobs')[b.jobId];
  /* their details, and anything listed to buy for them, go with the booking */
  const cids = [...bookings.map(([, b]) => b.cid), ...bookings.map(([, b]) => had('jobs')[b.jobId]?.cid)].filter(Boolean);
  for (const id of cids) if (had('customers')[id]) next.customers[id] = { ...(next.customers[id] || {}), ...filled(had('customers')[id]), id };
  for (const [id, c] of Object.entries(had('customers')))   /* saved under the same name but not linked */
    if (!next.customers[id] && names.has(same(c.name)) && !Object.values(next.customers).some(x => same(x.name) === same(c.name))) next.customers[id] = c;
  for (const [id, x] of Object.entries(had('tobuy'))) if (x.customer && names.has(same(x.customer))) next.tobuy[id] = x;
  /* a booking keeps pointing at its customer */
  for (const [id] of bookings) {
    const b = next.bookings[id];
    if (!b.customer || (b.cid && next.customers[b.cid])) continue;
    const match = Object.values(next.customers).filter(c => same(c.name) === same(b.customer));
    b.cid = match.length === 1 ? match[0].id : '';
  }

  /* settings: what has been set up stays; only the opening money and start date come from the file */
  next.settings = { ...had('settings') };
  for (const [id, v] of Object.entries(file.settings || {})) {
    if (id === 'main') {
      const main = { ...(had('settings').main || {}), ...v, lastCount: null };
      if (v.cash != null) { delete main.notes; delete main.coins; }
      next.settings.main = main;
    } else next.settings[id] = { ...v, ...filled(had('settings')[id]) };
  }

  const set = [], remove = [];
  for (const c of colls) {
    for (const [id, v] of Object.entries(next[c])) set.push([c, id, v]);
    for (const id of Object.keys(had(c))) if (!(id in next[c])) remove.push([c, id]);
  }
  return { next, set, remove, bookings: bookings.length };
}
