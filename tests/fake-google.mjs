// Answers the Google Sheets web addresses the site uses, on top of an in-memory sheet.
export const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';
export const auth = () => ({ token: 'good', ready: true, asked: 0, forget() { this.ready = false; }, async renew() { this.asked++; this.token = 'good'; this.ready = true; } });
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const refuse = (status, message) => reply({ error: { message } }, status);
export function fakeGoogle(sheet) {
  let made = 0;
  return async (url, { method, headers, body }) => {
    const u = new URL(url), [, id, action = ''] = /^\/v4\/spreadsheets(?:\/([\w-]+))?((?:\/values)?:\w+)?$/.exec(u.pathname), b = body && JSON.parse(body);
    if (u.host !== 'sheets.googleapis.com') throw new TypeError('Failed to fetch');
    if (headers.Authorization !== 'Bearer good') return refuse(401, 'Request had invalid authentication credentials.');
    if (!id) { if (made++) throw new Error('created twice'); sheet.create(b.properties.title); return reply({ spreadsheetId: ID }); }
    if (id !== ID) return refuse(404, 'Requested entity was not found.');
    try {
      if (method === 'GET' && !action) return reply({ ...sheet.meta(), spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${ID}/edit` });
      if (method === 'GET' && action === '/values:batchGet') return reply({ valueRanges: sheet.read(u.searchParams.getAll('ranges')).map((values) => (values.length ? { values } : {})) });
      if (action === '/values:batchUpdate') { if (b.valueInputOption !== 'RAW') return refuse(400, 'not RAW'); sheet.write(b.data); return reply({}); }
      if (action === ':batchUpdate') { sheet.batch(b.requests); return reply({ replies: [] }); }
    } catch (e) { return refuse(400, e.message); }
    return refuse(400, 'Unknown address');
  };
}
