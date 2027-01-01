// Imita o D1 da Cloudflare com o SQLite do Node, só para os testes.
import { DatabaseSync } from 'node:sqlite';
export function d1(...sqls) {
  const db = new DatabaseSync(':memory:');
  sqls.forEach((s) => db.exec(s));
  const prep = (sql, args = []) => {
    const roda = () => { const s = db.prepare(sql); s.setAllowBareNamedParameters?.(true); return s; };
    const nums = /\?1/.test(sql) ? [Object.fromEntries(args.map((a, i) => ['?' + (i + 1), a]))] : args;
    return {
      bind: (...a) => prep(sql, a),
      all: async () => ({ results: roda().all(...nums).map((r) => ({ ...r })) }),
      first: async () => { const r = roda().get(...nums); return r ? { ...r } : null; },
      run: async () => { const r = roda().run(...nums); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
    };
  };
  return { prepare: (s) => prep(s), db, batch: async (sts) => { db.exec('BEGIN'); try { const o = []; for (const s of sts) o.push(await s.run()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
