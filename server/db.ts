import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';

declare global {
  var _smartparkPgPool: Pool | undefined;
}

export function isPostgresConfigured(): boolean {
  if (process.env.DEMO_MODE === 'true') return false;
  return Boolean(
    process.env.DATABASE_URL ||
      (process.env.PGHOST && process.env.PGDATABASE) ||
      (process.env.SQL_HOST && process.env.SQL_DB_NAME),
  );
}

export function getPool(): Pool {
  if (!global._smartparkPgPool) {
    const useObject = Boolean(
      process.env.PGHOST || process.env.SQL_HOST,
    );
    if (useObject) {
      global._smartparkPgPool = new Pool({
        host: process.env.PGHOST || process.env.SQL_HOST,
        port: Number(process.env.PGPORT || 5432),
        database: process.env.PGDATABASE || process.env.SQL_DB_NAME || 'smartpark',
        user: process.env.PGUSER || process.env.SQL_USER,
        password: process.env.PGPASSWORD || process.env.SQL_PASSWORD,
        max: 10,
        connectionTimeoutMillis: 15000,
      });
    } else if (process.env.DATABASE_URL) {
      global._smartparkPgPool = new Pool({
        connectionString: process.env.DATABASE_URL,
        max: 10,
        connectionTimeoutMillis: 15000,
      });
    } else {
      throw new Error('PostgreSQL environment variables are not configured.');
    }

    global._smartparkPgPool.on('error', (err) => {
      console.error('Unexpected idle PostgreSQL client error:', err);
    });
  }
  return global._smartparkPgPool;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function runMigrations(): Promise<void> {
  const migrationsDir = path.resolve(process.cwd(), 'db', 'migrations');
  if (!fs.existsSync(migrationsDir)) return;
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const pool = getPool();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.query(sql);
  }
}
