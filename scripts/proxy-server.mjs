// Minimal reverse proxy running on the GitHub runner.
// - /master.m3u8?channel=NAME  -> returns the *rewritten* master playlist
// - /proxy?url=…               -> proxies any *.ttvnw.net / *.jtvnw.net file
// All upstream requests originate from the runner's IP.

import http from 'node:http';
import { URL } from 'node:url';

const PORT = Number(process.env.PORT || 8080);
const CHANNEL = (process.env.CHANNEL || '').toLowerCase();

const CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const TWITCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

const ACCESS_TOKEN_QUERY = {
  operationName: 'PlaybackAccessToken',
  extensions: {
    persistedQuery: {
      version: 1,
      sha256Hash:
        'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9',
    },
  },
  variables: {
    isLive: true,
    login: '',
    isVod: false,
    vodID: '',
    playerType: 'embed',
    platform: 'site',
  },
};

const ALLOWED_SUFFIXES = ['.ttvnw.net', '.jtvnw.net'];

function hostAllowed(hostname) {
  return ALLOWED_SUFFIXES.some(
    (s) => hostname === s.slice(1) || hostname.endsWith(s)
  );
}

// ---------- Twitch token / Usher ----------

async function gqlFetch(payload) {
  const res = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: {
      'Client-ID': CLIENT_ID,
      'Content-Type': 'application/json',
      'User-Agent': TWITCH_UA,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`GQL HTTP ${res.status}`);
  return res.json();
}

async function getPlaybackToken(channel) {
  const payload = structuredClone(ACCESS_TOKEN_QUERY);
  payload.variables.login = channel;

  const data = await gqlFetch(payload);
  if (data.errors?.length) {
    throw new Error('GQL errors: ' + JSON.stringify(data.errors));
  }
  const t = data?.data?.streamPlaybackAccessToken;
  if (!t?.value || !t?.signature) throw new Error('Stream is offline');
  return { value: t.value, signature: t.signature };
}

function buildUsherUrl(channel, token) {
  const params = new URLSearchParams({
    platform: 'web',
    p: String(Math.floor(Math.random() * 1e6)),
    allow_source: 'true',
    allow_audio_only: 'true',
    playlist_include_framerate: 'true',
    multigroup_video: 'true',
    supported_codecs: 'h264',
    sig: token.signature,
    token: token.value,
    fast_bread: 'true',
  });
  return `https://usher.ttvnw.net/api/v2/channel/hls/${channel}.m3u8?${params}`;
}

// ---------- m3u8 rewriting ----------

function rewriteM3U8(text, baseUrl, publicBase) {
  const lines = text.split('\n');
  const out = [];

  for (const line of lines) {
    const t = line.trim();
    if (!t) { out.push(line); continue; }

    if (t.startsWith('#')) {
      // rewrite URI="…" attributes (e.g. #EXT-X-MEDIA, #EXT-X-KEY, #EXT-X-MAP)
      const replaced = t.replace(/URI="([^"]+)"/g, (m, u) => {
        try {
          const abs = new URL(u, baseUrl).href;
          return `URI="${publicBase}/proxy?url=${encodeURIComponent(abs)}"`;
        } catch { return m; }
      });
      out.push(replaced);
    } else {
      try {
        const abs = new URL(t, baseUrl).href;
        out.push(`${publicBase}/proxy?url=${encodeURIComponent(abs)}`);
      } catch {
        out.push(line);
      }
    }
  }
  return out.join('\n');
}

// ---------- Upstream proxy ----------

async function proxyUpstream(targetUrl, publicBase, clientRange) {
  const parsed = new URL(targetUrl);
  if (!hostAllowed(parsed.hostname)) {
    const err = new Error('Forbidden host: ' + parsed.hostname);
    err.status = 403;
    throw err;
  }

  const headers = {
    'User-Agent': TWITCH_UA,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://player.twitch.tv',
    Origin: 'https://player.twitch.tv',
  };
  if (clientRange) headers.Range = clientRange;

  const upstream = await fetch(parsed.href, {
    method: 'GET',
    headers,
    redirect: 'follow',
  });

  const contentType = upstream.headers.get('content-type') || '';
  const isM3U8 =
    contentType.includes('mpegurl') || parsed.pathname.endsWith('.m3u8');

  const baseHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Cache-Control': 'no-cache',
  };

  if (isM3U8) {
    const text = await upstream.text();
    const rewritten = rewriteM3U8(text, parsed.href, publicBase);
    return {
      status: upstream.status,
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/vnd.apple.mpegurl',
      },
      body: rewritten,
    };
  }

  // Forward Range-related headers so media players can seek.
  const passthrough = [
    'content-type',
    'content-length',
    'content-range',
    'accept-ranges',
    'last-modified',
    'etag',
  ];
  const outHeaders = { ...baseHeaders };
  for (const h of passthrough) {
    if (upstream.headers.has(h)) outHeaders[h] = upstream.headers.get(h);
  }

  return {
    status: upstream.status,
    headers: outHeaders,
    body: Buffer.from(await upstream.arrayBuffer()),
  };
}

// ---------- HTTP server ----------

function publicBaseFromReq(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${PORT}`;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${host}`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    });
    res.end();
    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  const publicBase = publicBaseFromReq(req);

  try {
    if (url.pathname === '/master.m3u8') {
      const channel = (url.searchParams.get('channel') || CHANNEL).toLowerCase();
      if (!channel) {
        res.writeHead(400); res.end('missing channel'); return;
      }

      const token = await getPlaybackToken(channel);
      const usherUrl = buildUsherUrl(channel, token);

      // NOTE: We fetch Usher *from the runner* so the playlist is signed
      // against the runner's egress IP, then rewrite it to point back here.
      const result = await proxyUpstream(
        usherUrl,
        publicBase,
        req.headers.range
      );
      res.writeHead(result.status, result.headers);
      res.end(result.body);
      return;
    }

    if (url.pathname === '/proxy') {
      const target = url.searchParams.get('url');
      if (!target) { res.writeHead(400); res.end('missing url'); return; }

      const result = await proxyUpstream(
        target,
        publicBase,
        req.headers.range
      );
      res.writeHead(result.status, result.headers);
      res.end(result.body);
      return;
    }

    res.writeHead(404);
    res.end('not found');
  } catch (e) {
    console.error('[proxy]', e.message);
    if (!res.headersSent) {
      res.writeHead(e.status || 502, { 'Content-Type': 'text/plain' });
    }
    res.end(String(e.message || e));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[proxy] listening on :${PORT} (channel=${CHANNEL || '<query>'})`);
});
