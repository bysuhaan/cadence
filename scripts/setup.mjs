import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const text = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const env = text.replace(/^(POSTGRES_PASSWORD|JWT_SECRET|BOOTSTRAP_ADMIN_PASSWORD)=$/gm,
  (_, name) => name + '=' + randomBytes(32).toString('hex'));
writeFileSync(new URL('../.env', import.meta.url), env, { flag: 'wx', mode: 0o600 });
console.log('Created .env for local use. Read your login there. Keep it private.');
