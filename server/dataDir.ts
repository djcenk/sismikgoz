import fs from 'fs';
import path from 'path';

/** Persistent app data. Production volume is mounted at /app/.data. */
export function resolveDataDir(): string {
  const fromEnv = process.env.SISMIKGOZ_DATA_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  if (process.env.NODE_ENV === 'production' && fs.existsSync('/app')) {
    return '/app/.data';
  }
  return path.resolve(process.cwd(), '.data');
}
