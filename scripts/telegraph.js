// Telegraph CLI for the workflow.
// Usage:
//   node scripts/telegraph.js check
//   CONTENT_JSON='...' node scripts/telegraph.js write
//   CONTENT_JSON='...' node scripts/telegraph.js heartbeat
//   node scripts/telegraph.js clear

const TELEGRAPH_PATH = 'Anonymous-12-10-36';   // ← change after recreating the page
const API = 'https://api.telegra.ph';
const TOKEN = process.env.ACCESS_TOKEN;

if (!TOKEN) { console.error('ACCESS_TOKEN env var is required'); process.exit(1); }

async function getPage() {
  const res = await fetch(`${API}/getPage/${TELEGRAPH_PATH}?return_content=true`);
  if (!res.ok) throw new Error('getPage failed: ' + res.status);
  return res.json();
}

// editPage requires access_token, title, AND content as query parameters.
async function editPage({ title, contentNodes }) {
  const url = new URL(`${API}/editPage/${TELEGRAPH_PATH}`);
  url.searchParams.set('access_token', TOKEN);
  if (title !== undefined) url.searchParams.set('title', title);
  if (contentNodes !== undefined) url.searchParams.set('content', JSON.stringify(contentNodes));

  const res = await fetch(url.toString(), { method: 'POST' });
  if (!res.ok) throw new Error('editPage HTTP ' + res.status);
  const json = await res.json();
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
  const res = await editPage({ title: process.env.CHANNEL || undefined, contentNodes: nodes });
  console.log(JSON.stringify(res));
} else if (action === 'clear') {
  const nodes = [{ tag: 'p', children: ['offline'] }];
  const res = await editPage({ contentNodes: nodes });
  console.log(JSON.stringify(res));
} else {
  console.error('Usage: node scripts/telegraph.js <check|write|heartbeat|clear>');
  process.exit(1);
    }
