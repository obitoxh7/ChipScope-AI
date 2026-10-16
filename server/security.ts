import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { MAX_REPORT_REQUEST_BYTES } from '../src/lib/reportUploadLimits';

export interface SecurityConfig {
  mode: 'firebase' | 'local';
  production: boolean;
  host: string;
  projectId?: string;
  allowedUids: string[];
  externalAI: boolean;
  appOrigin?: string;
  rateLimit: number;
  bodyLimit: string;
}
const loopback = (host?: string) => ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost'].includes(host || '');

export function readSecurityConfig(env = process.env): SecurityConfig {
  const mode = env.AUTH_MODE || 'firebase';
  if (mode !== 'firebase' && mode !== 'local') throw new Error('AUTH_MODE must be firebase or local');
  const production = env.NODE_ENV === 'production';
  const host = env.HOST || '127.0.0.1';
  if (mode === 'local' && (production || !loopback(host))) throw new Error('Local authentication requires non-production loopback binding');
  if (production && !env.FIREBASE_PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID is required in production');
  if (production && !env.APP_URL) throw new Error('APP_URL is required in production');
  if (env.FIREBASE_AUTH_EMULATOR_HOST && production) throw new Error('Authentication emulator is forbidden in production');
  const appOrigin = env.APP_URL ? new URL(env.APP_URL).origin : undefined;
  if (production && !appOrigin?.startsWith('https://')) throw new Error('Production APP_URL must use HTTPS');
  return { mode, production, host, projectId: env.FIREBASE_PROJECT_ID,
    allowedUids: (env.AUTH_ALLOWED_UIDS || '').split(',').map(s => s.trim()).filter(Boolean),
    externalAI: env.ENABLE_EXTERNAL_AI === 'true', appOrigin, rateLimit: 60, bodyLimit: '2mb' };
}

export type TokenVerifier = (token: string) => Promise<{ uid: string; chipscope?: boolean }>;
export function firebaseVerifier(config: SecurityConfig): TokenVerifier {
  return async token => {
    if (!config.projectId) throw new Error('Authentication unavailable');
    const app = getApps().find(app => app.name === 'chipscope-server') || initializeApp({
      credential: applicationDefault(), projectId: config.projectId,
    }, 'chipscope-server');
    return getAuth(app).verifyIdToken(token, true);
  };
}

export const isAIRoute = (route: string) => route.startsWith('/api/copilot/') || route === '/processor/chat';
const isRecord = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);

export function validateAIInput(route: string, body: unknown): string | undefined {
  if (!isRecord(body)) return 'A JSON object is required';
  const stringField = (key: string, required = false) => (required && typeof body[key] !== 'string') ||
    (body[key] !== undefined && (typeof body[key] !== 'string' || body[key].length > 200000 || (required && !body[key].trim())));
  if ((route.endsWith('/intent') || route.endsWith('/explain')) && stringField('request', true)) return 'Invalid request';
  if (route === '/processor/chat' && stringField('message', true)) return 'Invalid message';
  if (body.history !== undefined && (!Array.isArray(body.history) || body.history.length > 40 || body.history.some((h: any) =>
    !isRecord(h) || !['user', 'assistant', 'model'].includes(h.role) || !Array.isArray(h.parts) || h.parts.length !== 1 ||
    !isRecord(h.parts[0]) || typeof h.parts[0].text !== 'string' || h.parts[0].text.length > 20000))) return 'Invalid history';
  for (const key of ['stdout', 'stderr', 'tcl', 'errorType', 'requiredTool', 'imageData']) if (stringField(key)) return `Invalid ${key}`;
  if (body.imageData !== undefined && !/^(?:data:image\/png;base64,)?[A-Za-z0-9+/=\r\n]+$/.test(body.imageData)) return 'Invalid image data';
  if (route === '/processor/chat' && stringField('fileContext')) return 'Invalid fileContext';
  if (route !== '/processor/chat' && body.fileContext !== undefined && !isRecord(body.fileContext)) return 'Invalid fileContext';
  for (const key of ['metrics', 'currentMetrics', 'designSnapshot', 'currentSession', 'compareSession']) {
    if (body[key] !== undefined && !isRecord(body[key])) return `Invalid ${key}`;
  }
  if ((route.endsWith('/analyze-report') || route.endsWith('/generate-eco')) && !isRecord(body.metrics)) return 'Metrics are required';
  if (route.endsWith('/decision-intelligence') && (!isRecord(body.designSnapshot) || !Array.isArray(body.designSnapshot.rootCauses))) return 'Invalid design snapshot';
  if (route.endsWith('/compare-sessions') && (!isRecord(body.currentSession?.metrics) || !isRecord(body.compareSession?.metrics))) return 'Session metrics are required';
  if (body.parsedReports !== undefined && (!Array.isArray(body.parsedReports) || body.parsedReports.length > 100 ||
      body.parsedReports.some((report: any) => !isRecord(report) || (report.content !== undefined && typeof report.content !== 'string')))) return 'Invalid reports';
  return undefined;
}

/** Install before every API handler. No report bodies or tokens are logged or persisted. */
export function installSecurity(app: Express, config: SecurityConfig, verify = firebaseVerifier(config)) {
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  const requests = new Map<string, { start: number; count: number }>();
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (config.production) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://lh3.googleusercontent.com; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com; frame-src https://*.firebaseapp.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    }
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', authentication: config.mode, externalAI: config.externalAI, executionAvailable: false }));
  app.use(['/api', '/processor'], async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.locals.requestId = randomUUID();
    res.setHeader('X-Request-Id', res.locals.requestId);
    const route = req.originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '');
    const origin = req.get('Origin');
    const expectedOrigin = config.appOrigin || `http://${req.get('Host')}`;
    if (origin && origin !== expectedOrigin) return res.status(403).json({ error: 'Cross-origin API requests are forbidden' });
    if (req.get('Sec-Fetch-Site') === 'cross-site') return res.status(403).json({ error: 'Cross-site API requests are forbidden' });
    const now = Date.now();
    for (const [key, value] of requests) if (now - value.start >= 60000) requests.delete(key);
    const key = req.socket.remoteAddress || 'unknown';
    const bucket = requests.get(key) || { start: now, count: 0 };
    bucket.count++;
    requests.set(key, bucket);
    if (bucket.count > config.rateLimit || requests.size > 10000) {
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: 'Too many requests' });
    }
    if (config.mode === 'local') {
      if (!loopback(req.socket.remoteAddress) || !loopback(req.hostname) || req.get('X-Forwarded-For')) return res.status(403).json({ error: 'Local mode accepts direct loopback requests only' });
      res.locals.uid = 'local-developer';
    } else {
      if (!config.projectId) return res.status(503).json({ error: 'Server authentication is not configured' });
      const authorization = req.get('Authorization');
      if (!authorization || !/^Bearer [A-Za-z0-9._-]{1,8192}$/.test(authorization)) return res.status(401).json({ error: 'Authentication required' });
      try {
        const claims = await verify(authorization.slice(7));
        if (!claims.uid || (!config.allowedUids.includes(claims.uid) && claims.chipscope !== true)) return res.status(403).json({ error: 'ChipScope access has not been granted' });
        res.locals.uid = claims.uid;
      } catch { return res.status(401).json({ error: 'Invalid or expired authentication' }); }
    }
    if (route === '/api/execute-tcl' || route === '/api/sessions' || route.startsWith('/api/sessions/')) {
      return res.status(503).json({ success: false, toolAvailable: false, executionState: 'EXECUTION_UNAVAILABLE',
        error: 'EDA execution unavailable: no isolated, authorized EDA adapter is configured. No script was executed.' });
    }
    if (isAIRoute(route) && (!config.externalAI || req.get('X-ChipScope-AI-Consent') !== 'true')) return res.status(403).json({
      error: config.externalAI ? 'Explicit consent is required before sending report data to the external AI provider' : 'External AI data transfer is disabled by server policy',
      code: 'AI_DATA_TRANSFER_DISABLED',
    });
    const json = res.json.bind(res);
    res.json = (body: any) => {
      if (res.statusCode >= 500) body = { error: 'Service unavailable; no validated result was produced', requestId: res.locals.requestId };
      else if (isAIRoute(route) && isRecord(body)) {
        body = { ...body, analysisKind: 'ai-interpretation', signoffValidated: false, executed: false };
      }
      return json(body);
    };
    next();
  });
  const ordinaryJson = express.json({ limit: config.bodyLimit, strict: true });
  const reportJson = express.json({ limit: MAX_REPORT_REQUEST_BYTES, strict: true });
  app.use(['/api', '/processor'], (req, res, next) => {
    // Authentication/origin/rate gates above run before either bounded parser.
    const route = req.originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '');
    (route === '/api/reports/ingest' ? reportJson : ordinaryJson)(req, res, next);
  });
  app.use(['/api', '/processor'], (req, res, next) => {
    const route = req.originalUrl.split('?')[0].toLowerCase().replace(/\/+$/, '');
    if (isAIRoute(route) && req.method === 'POST') {
      if (!req.is('application/json')) return res.status(415).json({ error: 'Content-Type must be application/json' });
      const error = validateAIInput(route, req.body);
      if (error) return res.status(400).json({ error });
    }
    next();
  });
}

export function apiErrorHandler(error: any, _req: Request, res: Response, _next: NextFunction) {
  if (res.headersSent) return res.end();
  const status = error?.type === 'entity.too.large' ? 413 : error instanceof SyntaxError ? 400 : 500;
  res.status(status).json({ error: status === 413 ? 'Request exceeds size limit' : status === 400 ? 'Invalid JSON body' : 'Internal server error' });
}
