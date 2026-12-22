import pg from 'pg';

export type Db = pg.Pool;

export function createPool(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 15_000 });
  // Neon closes idle connections. Without this handler that would crash the server.
  pool.on('error', (err) => console.error('Idle database connection closed:', err.message));
  return pool;
}
