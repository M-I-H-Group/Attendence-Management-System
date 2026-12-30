import { Readable } from 'node:stream';

export const config = { api: { bodyParser: false, responseLimit: '30mb' } };
export const maxDuration = 300;

const PROXY_TIMEOUT_MS = 110000;
const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);

export function normalizeBackendOrigin(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch { throw new Error('AMS_BACKEND_URL must be a valid HTTPS origin.'); }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if ((!localHttp && url.protocol !== 'https:') || url.username || url.password ||
      (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error('AMS_BACKEND_URL must be an HTTPS origin without a path, credentials, query, or fragment.');
  }
  return url.origin;
}

export function buildBackendTargetUrl(backendOrigin, requestUrl) {
  const origin = normalizeBackendOrigin(backendOrigin);
  if (!origin) throw new Error('AMS_BACKEND_URL is not configured.');
  const incoming = new URL(String(requestUrl || '/api'), 'https://vercel.invalid');
  let pathname = incoming.pathname;
  if (pathname === '/api/socket.io' || pathname.startsWith('/api/socket.io/')) {
    pathname = pathname.slice(4);
  } else if (!pathname.startsWith('/api/')) {
    const suffix = pathname.replace(/^\/+/, '');
    pathname = suffix ? '/api/' + suffix : '/api';
  }
  const target = new URL(origin);
  target.pathname = pathname;
  target.search = incoming.search;
  return target.toString();
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function requestPath(req) {
  const host = String(req.headers?.host || 'mih-ams-attendance.vercel.app');
  const parsed = new URL(String(req.url || '/api'), 'https://' + host);
  if (!parsed.pathname.startsWith('/api/')) {
    const value = req.query?.path;
    const suffix = Array.isArray(value) ? value.join('/') : String(value || '');
    if (suffix) parsed.pathname = '/api/' + suffix.replace(/^\/+/, '');
  }
  return parsed;
}

function createUpstreamHeaders(req) {
  const headers = new Headers();
  const source = req.headers || {};
  for (const name of ['accept', 'authorization', 'content-type', 'cookie', 'origin', 'user-agent',
    'x-request-id', 'x-forwarded-for', 'x-real-ip']) {
    if (typeof source[name] === 'string' && source[name]) headers.set(name, source[name]);
  }
  if (typeof source.host === 'string') headers.set('x-forwarded-host', source.host);
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-ams-upstream-proxy', 'vercel');
  return headers;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Cache-Control', 'no-store');
    return res.end();
  }
  if (!ALLOWED_METHODS.has(String(req.method || '').toUpperCase())) {
    res.setHeader('Allow', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
    return sendJson(res, 405, { ok: false, code: 'AMS_METHOD_NOT_ALLOWED', error: 'HTTP method is not supported.' });
  }

  let backendOrigin;
  try {
    backendOrigin = normalizeBackendOrigin(process.env.AMS_BACKEND_URL);
  } catch (error) {
    console.error('[AMS API proxy] Invalid backend configuration:', error.message);
    return sendJson(res, 503, {
      ok: false, code: 'AMS_BACKEND_MISCONFIGURED',
      error: 'The office attendance server address is invalid. Check the AMS_BACKEND_URL deployment setting.',
    });
  }
  if (!backendOrigin) {
    return sendJson(res, 503, {
      ok: false, code: 'AMS_BACKEND_NOT_CONFIGURED',
      error: 'The office attendance server has not been connected to this deployment yet.',
      hint: 'Start the office AMS server and set AMS_BACKEND_URL to its public HTTPS tunnel origin.',
    });
  }

  let targetUrl;
  try {
    targetUrl = buildBackendTargetUrl(backendOrigin, requestPath(req).toString());
  } catch (error) {
    console.error('[AMS API proxy] Could not build upstream URL:', error.message);
    return sendJson(res, 400, { ok: false, code: 'AMS_INVALID_API_PATH', error: 'Invalid API request path.' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  timeout.unref?.();
  const abortOnClientDisconnect = () => { if (!res.writableEnded) controller.abort(); };
  req.on?.('aborted', abortOnClientDisconnect);
  res.on?.('close', abortOnClientDisconnect);

  try {
    const method = String(req.method).toUpperCase();
    const init = { method, headers: createUpstreamHeaders(req), redirect: 'manual', signal: controller.signal };
    if (!['GET', 'HEAD'].includes(method)) {
      init.body = req;
      init.duplex = 'half';
    }
    const upstream = await fetch(targetUrl, init);
    res.statusCode = upstream.status;
    for (const name of ['content-type', 'content-disposition', 'cache-control', 'etag', 'last-modified', 'retry-after', 'vary']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    const cookies = typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    const body = method === 'HEAD' || upstream.status === 204 || upstream.status === 304
      ? Buffer.alloc(0)
      : Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(body.length));
    return res.end(body);
  } catch (error) {
    const timedOut = error?.name === 'AbortError';
    console.error('[AMS API proxy] Office backend request failed:', timedOut ? 'timeout' : error?.message || 'network error');
    if (!res.writableEnded && !res.destroyed) {
      return sendJson(res, timedOut ? 504 : 503, {
        ok: false,
        code: timedOut ? 'AMS_BACKEND_TIMEOUT' : 'AMS_BACKEND_OFFLINE',
        error: timedOut
          ? 'The office attendance server did not respond in time.'
          : 'The office attendance server is not reachable. Check that the office PC and secure tunnel are online.',
      });
    }
  } finally {
    clearTimeout(timeout);
    req.off?.('aborted', abortOnClientDisconnect);
    res.off?.('close', abortOnClientDisconnect);
  }
}
