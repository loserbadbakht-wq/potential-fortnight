// Telegraph CLI for the workflow.
// Usage:
//   node scripts/telegraph.js check
//   CONTENT_JSON='...' node scripts/telegraph.js write
//   CONTENT_JSON='...' node scripts/telegraph.js heartbeat
//   node scripts/telegraph.js clear
//
// editPage sends access_token / title / content in the POST body, not the
// query string, because Telegraph's nginx front-end rejects URLs longer
// than ~3115 chars with 400 — even though the documented content limit is
// 64 KB. The POST body has no such URL-length constraint.

const TELEGRAPH_PATH = 'Anonymous-12-10-36';   // ← change after recreating the page
const API = 'https://api.telegra.ph';
const TOKEN = process.env.ACCESS_TOKEN;

if (!TOKEN) { console.error('ACCESS_TOKEN env var is required'); process.exit(1); }

async function getPage() {
  const res = await fetch(`${API}/getPage/${TELEGRAPH_PATH}?return_content=true`);
  if (!res.ok) throw new Error('getPage failed: ' + res.status);
  return res.json();
}

// POST body form — no URL-length limit.
async function editPage({ title, contentNodes }) {
  const body = new URLSearchParams();
  body.set('access_token', TOKEN);
  if (title !== undefined) body.set('title', title);
  if (contentNodes !== undefined) body.set('content', JSON.stringify(contentNodes));

  const res = await fetch(`${API}/editPage/${TELEGRAPH_PATH}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    // Read the body so the log shows the actual error, not just the status.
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
    title: process.env.CHANNEL || undefined,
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
