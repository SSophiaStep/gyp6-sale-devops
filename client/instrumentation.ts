// Next.js викликає register() один раз при старті сервера. Тут вмикаємо метрики Prometheus і JSON-логи.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { setupMetrics } = await import('./src/lib/metrics');
  setupMetrics();
}
