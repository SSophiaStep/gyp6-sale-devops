// Ендпоінт /metrics для Prometheus
import { connection } from 'next/server';
import { setupMetrics } from '../../src/lib/metrics';

export async function GET() {
  await connection(); // динамічний ендпоінт: не кешувати під час збірки (cacheComponents)
  const registry = setupMetrics();
  return new Response(await registry.metrics(), {
    headers: { 'Content-Type': registry.contentType },
  });
}
