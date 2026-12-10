// Telegraph CLI for the workflow.
// Usage:
//   node scripts/telegraph.js check
//   CONTENT_JSON='...' node scripts/telegraph.js write
//   CONTENT_JSON='...' node scripts/telegraph.js heartbeat
//   node scripts/telegraph.js clear
//
// editPage requires a title on every call. If CHANNEL is not provided,
// the current page title is fetched and reused, so write/heartbeat/clear
// never fail with TITLE_REQUIRED regardless of caller env.

const TELEGRAPH_PATH = 'Anonymous-12-10-36';   // ← change after recreating the page
const API = 'https://api.telegra.ph';
const TOKEN = process.env.ACCESS_TOKEN;

if (!TOKEN) { console.error('ACCESS_TOKEN env var is required'); process.exit(1); }

async function getPage() {
  const res = await fetch(`${API}/getPage/${TELEGRAPH_PATH}?return_content=true`);
  if (!res.ok) throw new Error('getPage failed: ' + res.status);
  return res.json();
}

async function resolveTitle(title) {
  if (title !== undefined && title !== null && title !== '') return title;
  const page = await getPage();
  const current = page.result?.title;
  if (!current) throw new Error('Cannot resolve title: page has no title and CHANNEL was not provided');
  return current;
}

// POST body form — no URL-length limit, always includes a title.
async function editPage({ title, contentNodes }) {
  const finalTitle = await resolveTitle(title);

  const body = new URLSearchParams();
  body.set('access_token', TOKEN);
  body.set('title', finalTitle);
  if (contentNodes !== undefined) body.set('content', JSON.stringify(contentNodes));

  const res = await fetch(`${API}/editPage/${TELEGRAPH_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error('editPage HTTP ' + res.status + ' — ' + text.slice(0, 500));
  }

  let json = null;
  try { json = await res.json(); } catch {
    throw new Error('editPage returned non-JSON');
  }
  if (json && json.ok === false) {
    throw new Error('editPage rejected: ' + JSON.stringify(json));
  }
  return json;
}

const action = process.argv[2];

if (action === 'check') {
  const page = await getPage();
  const title = page.result?.title || '';
  const expected = process.env.CHANNEL || '';
  const ok = title === expected;
  console.log(JSON.stringify({ ok, title, expected }));
  process.exit(ok ? 0 : 1);

} else if (action === 'write' || action === 'heartbeat') {
  const content = JSON.parse(process.env.CONTENT_JSON);
  if (action === 'heartbeat') content.updatedAt = Date.now();
  const nodes = [{ tag: 'pre', children: [JSON.stringify(content)] }];
  const res = await editPage({
    title: process.env.CHANNEL,
    contentNodes: nodes,
  });
  console.log(JSON.stringify({ ok: true, path: res.result?.path || TELEGRAPH_PATH }));

} else if (action === 'clear') {
  const nodes = [{ tag: 'p', children: ['offline'] }];
  const res = await editPage({ contentNodes: nodes });
  console.log(JSON.stringify({ ok: true, path: res.result?.path || TELEGRAPH_PATH }));

} else {
  console.error('Usage: node scripts/telegraph.js <check|write|heartbeat|clear>');
  process.exit(1);
}
