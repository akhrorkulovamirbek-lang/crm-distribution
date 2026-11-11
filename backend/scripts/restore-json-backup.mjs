// Restores a JSON backup (every public table → its rows) made before loading demo data.
// DESTRUCTIVE: empties every table it restores first.
//
//   DATABASE_URL=postgres://… node scripts/restore-json-backup.mjs /path/to/backup.json

import { readFileSync } from 'node:fs';
import pg from 'pg';

const [file] = process.argv.slice(2);
if (!process.env.DATABASE_URL || !file) throw new Error('usage: DATABASE_URL=… node scripts/restore-json-backup.mjs backup.json');
const backup = JSON.parse(readFileSync(file, 'utf8'));

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
await client.query(`set time zone 'UTC'`);

const types = Object.fromEntries(
  (
    await client.query(`select table_name, column_name, data_type, udt_name from information_schema.columns where table_schema = 'public'`)
  ).rows.map((r) => [`${r.table_name}.${r.column_name}`, r]),
);
const tables = Object.keys(backup).filter((t) => t !== '_prisma_migrations');

await client.query('begin');
// foreign keys and the audit-log immutability trigger are switched off for this transaction only
await client.query(`set local session_replication_role = replica`);
await client.query(`truncate ${tables.map((t) => `public."${t}"`).join(', ')}`);
let rows = 0;
for (const t of tables) {
  for (const row of backup[t]) {
    const cols = Object.keys(row);
    const values = cols.map((c) => {
      const v = row[c];
      const type = types[`${t}.${c}`];
      if (v !== null && type && (type.data_type === 'jsonb' || type.data_type === 'json')) return JSON.stringify(v);
      return v;
    });
    await client.query(`insert into public."${t}" (${cols.map((c) => `"${c}"`).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, values);
    rows++;
  }
}
await client.query('commit');
await client.end();
console.log(`восстановлено строк: ${rows} в ${tables.length} таблицах`);
