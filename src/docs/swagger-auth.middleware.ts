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

function getRequestPath(req: Request): string {
  const raw = req.originalUrl || req.url || req.path || '/';
  return raw.split('?')[0];
}

function getDocsBasePath(req: Request): string {
  const forwardedPrefix = req.headers['x-forwarded-prefix'];
  const prefix = Array.isArray(forwardedPrefix)
    ? forwardedPrefix[0]
    : forwardedPrefix;
  const cleanPrefix = prefix ? prefix.replace(/\/+$/, '') : '';
  return `${cleanPrefix}/docs`;
}

async function readFormCredentials(
  req: Request,
): Promise<{ user: string; pass: string }> {
  if (
    req.body &&
    typeof req.body === 'object' &&
    ('username' in req.body || 'password' in req.body)
  ) {
    const body = req.body as Record<string, unknown>;
    return {
      user: typeof body.username === 'string' ? body.username : '',
      pass: typeof body.password === 'string' ? body.password : '',
    };
  }

  if (req.readableEnded) {
    return { user: '', pass: '' };
  }

  const raw = await new Promise<string>((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
  const params = new URLSearchParams(raw);
  return {
    user: params.get('username') ?? '',
    pass: params.get('password') ?? '',
  };
}

function renderLoginHtml(loginAction: string, errorMessage?: string): string {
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
  <form class="card" method="POST" action="${loginAction}">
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
  const requestPath = getRequestPath(req);
  const docsBasePath = getDocsBasePath(req);
  const loginPath = `${docsBasePath}/login`;
  const isLoginRoute =
    requestPath === '/docs/login' ||
    requestPath === loginPath ||
    req.path === '/login';

  // Allow public read-only Swagger browsing when DOCS_PUBLIC=true (e.g., hackathon evaluation without auth barrier)
  if (process.env.DOCS_PUBLIC === 'true') {
    if (isLoginRoute) {
      res.redirect(302, `${docsBasePath}/`);
      return;
    }
    next();
    return;
  }

  const { user: expectedUser, pass: expectedPass } = getExpectedCredentials();
  const expectedToken = computeSessionToken(expectedUser, expectedPass);

  // Handle POST /docs/login form submission
  if (req.method === 'POST' && isLoginRoute) {
    void readFormCredentials(req).then(({ user, pass }) => {
      if (safeCompare(user, expectedUser) && safeCompare(pass, expectedPass)) {
        res.setHeader(
          'Set-Cookie',
          `${COOKIE_NAME}=${encodeURIComponent(expectedToken)}; Path=/; HttpOnly; SameSite=Lax`,
        );
        res.redirect(303, `${docsBasePath}/`);
        return;
      }
      res
        .status(401)
        .type('html')
        .send(renderLoginHtml(loginPath, 'Username atau password salah'));
    });
    return;
  }

  // Check session cookie or Basic Auth
  const cookies = parseCookies(req.headers.cookie);
  const sessionCookie = cookies[COOKIE_NAME];
  let authenticated = Boolean(
    sessionCookie && safeCompare(sessionCookie, expectedToken),
  );

  if (!authenticated) {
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
          authenticated = true;
        }
      }
    }
  }

  if (authenticated) {
    // If already logged in and visiting /docs/login, send user directly to Swagger UI
    if (isLoginRoute) {
      res.redirect(302, `${docsBasePath}/`);
      return;
    }
    next();
    return;
  }

  // Show login page for browser navigation, 401 JSON for non-HTML
  if (req.accepts('html')) {
    const statusCode = isLoginRoute ? 200 : 401;
    res.status(statusCode).type('html').send(renderLoginHtml(loginPath));
    return;
  }

  res.status(401).json({ message: 'Authentication required for API Docs' });
}
