// Second half of demo-data.mjs: moves every row created inside a simulated day's clock window
// onto that calendar day (spread over 09:00–18:00 Tashkent time), in every timestamp column of
// every table — except audit_logs (append-only by design, a DB trigger forbids UPDATE) and
// refresh_tokens (sessions, not business data).
//
//   DATABASE_URL=postgres://… node scripts/demo-data-backdate.mjs

import { readFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const { windows, now, days } = JSON.parse(readFileSync(new URL('./demo-data-windows.json', import.meta.url), 'utf8'));
if (!now) throw new Error('demo-data-windows.json is from a failed run — nothing to backdate');

const SKIP = new Set(['audit_logs', 'refresh_tokens', '_prisma_migrations']);
const WORK_START_UTC = 4; // 09:00 Asia/Tashkent
const WORK_MS = 9 * 3600_000;

const client = new pg.Client({ connectionString: url });
await client.connect();
// Prisma stores DateTime as UTC in `timestamp without time zone`
await client.query(`set time zone 'UTC'`);

const columns = (
  await client.query(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' and data_type like 'timestamp%'`,
  )
).rows.filter((c) => !SKIP.has(c.table_name));

let moved = 0;
await client.query('begin');
for (const w of windows) {
  const day = new Date(new Date(now).getTime() - (days - w.day) * 86_400_000);
  const target = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), WORK_START_UTC);
  const start = new Date(w.start).getTime() - 500;
  const end = new Date(w.end).getTime() + 500;
  const scale = WORK_MS / Math.max(end - start, 1);
  for (const { table_name: t, column_name: c } of columns) {
    const res = await client.query(
      `update public."${t}" set "${c}" = to_timestamp($1::double precision / 1000 + extract(epoch from ("${c}" - to_timestamp($2::double precision / 1000))) * $3)
       where "${c}" between to_timestamp($2::double precision / 1000) and to_timestamp($4::double precision / 1000)`,
      [target, start, scale, end],
    );
    moved += res.rowCount;
  }
}
await client.query('commit');
await client.end();
console.log(`перенесено значений дат: ${moved}`);
