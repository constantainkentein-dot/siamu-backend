import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const COOKIE_NAME = 'siamu_docs_session';

function safeCompare(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

function getExpectedCredentials() {
  return {
    user: process.env.DOCS_USER || 'siamu',
    pass: process.env.DOCS_PASSWORD || 'siamu!Database',
  };
}

function computeSessionToken(user: string, pass: string): string {
  const secret = process.env.JWT_SECRET || pass;
  return createHmac('sha256', secret).update(`${user}:${pass}`).digest('hex');
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function renderLoginHtml(errorMessage?: string): string {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Siamu API Docs — Login</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: grid; place-items: center; min-height: 100vh; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 28px; width: 100%; max-width: 360px; box-shadow: 0 20px 40px rgba(0,0,0,0.4); }
    h1 { font-size: 18px; margin: 0 0 6px; }
    p { font-size: 13px; color: #94a3b8; margin: 0 0 20px; }
    label { display: block; font-size: 12px; color: #cbd5e1; margin-bottom: 6px; }
    input { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; margin-bottom: 14px; font-size: 14px; }
    button { width: 100%; padding: 10px 14px; border-radius: 8px; border: 0; background: #10b981; color: #052e16; font-weight: 700; cursor: pointer; font-size: 14px; }
    button:hover { background: #34d399; }
    .err { background: #450a0a; border: 1px solid #991b1b; color: #fecaca; padding: 8px 10px; border-radius: 8px; font-size: 13px; margin-bottom: 14px; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="/docs/login">
    <h1>Siamu API Documentation</h1>
    <p>Masukkan username & password dokumentasi</p>
    ${errorMessage ? `<div class="err">${errorMessage}</div>` : ''}
    <label for="username">Username</label>
    <input id="username" name="username" type="text" value="siamu" required />
    <label for="password">Password</label>
    <input id="password" name="password" type="password" required autofocus />
    <button type="submit">Masuk ke Swagger Docs</button>
  </form>
</body>
</html>`;
}

export function swaggerAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const { user: expectedUser, pass: expectedPass } = getExpectedCredentials();
  const expectedToken = computeSessionToken(expectedUser, expectedPass);

  // Handle POST /docs/login form submission
  if (req.method === 'POST' && req.path === '/docs/login') {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const params = new URLSearchParams(raw);
      const user = params.get('username') ?? '';
      const pass = params.get('password') ?? '';
      if (safeCompare(user, expectedUser) && safeCompare(pass, expectedPass)) {
        res.setHeader(
          'Set-Cookie',
          `${COOKIE_NAME}=${encodeURIComponent(expectedToken)}; Path=/; HttpOnly; SameSite=Lax`,
        );
        res.redirect('/docs');
        return;
      }
      res.status(401).type('html').send(renderLoginHtml('Username atau password salah'));
    });
    return;
  }

  // Allow valid session cookie (doesn't pollute Authorization header!)
  const cookies = parseCookies(req.headers.cookie);
  const sessionCookie = cookies[COOKIE_NAME];
  if (sessionCookie && safeCompare(sessionCookie, expectedToken)) {
    next();
    return;
  }

  // Also allow programmatic Basic Auth (e.g. curl / scripts)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Basic ')) {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString(
      'utf8',
    );
    const sep = decoded.indexOf(':');
    if (sep !== -1) {
      const u = decoded.slice(0, sep);
      const p = decoded.slice(sep + 1);
      if (safeCompare(u, expectedUser) && safeCompare(p, expectedPass)) {
        next();
        return;
      }
    }
  }

  // Show login page for browser navigation, 401 JSON for non-HTML
  if (req.accepts('html')) {
    res.status(401).type('html').send(renderLoginHtml());
    return;
  }

  res.status(401).json({ message: 'Authentication required for API Docs' });
}
