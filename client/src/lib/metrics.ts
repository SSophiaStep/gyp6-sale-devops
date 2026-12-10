// Метрики Prometheus, JSON-логи запитів і (для демонстрації відкату) ін'єкція помилок FAIL_RATE.
// Підключається з instrumentation.ts. Стан зберігається в globalThis, бо модуль може бути
// завантажений у кількох бандлах Next.js.
import http from 'node:http';
import client from 'prom-client';

type Metrics = { registry: client.Registry };
const store = globalThis as typeof globalThis & { __gyp6Metrics?: Metrics };

const SKIP_PATHS = new Set(['/metrics', '/health']);

// Шаблон маршруту замість реального URL, щоб не розганяти кількість міток (кардинальність).
function routeOf(path: string): string {
  if (path === '/') return '/';
  if (path.startsWith('/_next')) return '/_next';
  const parts = path
    .split('/')
    .filter(Boolean)
    .slice(0, 3)
    .map((s) => (/^\d+$|^[0-9a-f-]{8,}$/i.test(s) ? ':id' : s));
  return '/' + parts.join('/');
}

export function setupMetrics(): client.Registry {
  const existing = store.__gyp6Metrics;
  if (existing) return existing.registry;

  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });
  const requests = new client.Counter({
    name: 'http_requests_total',
    help: 'HTTP requests',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });
  const latency = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Request latency',
    labelNames: ['route'],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  store.__gyp6Metrics = { registry };

  const failRate = Number(process.env.FAIL_RATE ?? '0') || 0;
  const version = process.env.APP_VERSION ?? 'dev';

  const proto = http.Server.prototype as unknown as {
    emit: (this: http.Server, event: string, ...args: unknown[]) => boolean;
  };
  const originalEmit = proto.emit;

  proto.emit = function (this: http.Server, event: string, ...args: unknown[]): boolean {
    if (event === 'request') {
      const req = args[0] as http.IncomingMessage;
      const res = args[1] as http.ServerResponse;
      const path = (req.url ?? '/').split('?')[0];
      const probe = (req.headers['user-agent'] ?? '').startsWith('kube-probe');
      if (!SKIP_PATHS.has(path) && !probe) {
        const t0 = process.hrtime.bigint();
        res.once('finish', () => {
          const route = routeOf(path);
          const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
          requests.labels(req.method ?? 'GET', route, String(res.statusCode)).inc();
          latency.labels(route).observe(seconds);
          if (route !== '/_next') {
            console.log(
              JSON.stringify({
                level: res.statusCode >= 500 ? 'error' : 'info',
                msg: 'request',
                method: req.method,
                route,
                status: res.statusCode,
                duration_ms: Math.round(seconds * 10000) / 10,
                version,
              }),
            );
          }
        });
        // Імітація збійної версії: частина запитів отримує 500 (probes і статику не чіпаємо)
        if (failRate > 0 && !path.startsWith('/_next') && Math.random() < failRate) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end('{"error":"injected failure"}');
          return true;
        }
      }
    }
    return originalEmit.call(this, event, ...args);
  };

  return registry;
}
