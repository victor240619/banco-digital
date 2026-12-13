import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './worker.mjs';

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
db.exec(readFileSync(new URL('./drizzle/0000_recovery.sql', import.meta.url), 'utf8'));
const env = { DB: { prepare: sql => ({ first: () => db.prepare(sql).get() }) } };
const request = (headers, method = 'GET') => new Request('https://example.invalid/', { headers, method });
const visitor = { 'oai-authenticated-user-id': 'fixture' };
assert.equal((await worker.fetch(request({}), env)).status, 401);
assert.equal((await worker.fetch(request(visitor, 'POST'), env)).status, 405);
assert.equal((await worker.fetch(request(visitor), {})).status, 503);
const result = await worker.fetch(request(visitor), env);
assert.equal(result.status, 200);
assert.match(await result.text(), /Aguardando cópia/);
const digest = 'a'.repeat(64);
db.prepare("INSERT INTO imports VALUES (?, 1, 'fixture', 2, 1)").run(digest);
for (const id of ['100001','100002']) db.prepare('INSERT INTO accounts(number, source_id, import_digest) VALUES (?, ?, ?)').run(id,id,digest);
const insert = db.prepare("INSERT INTO transfers VALUES (?, '100001', ?, ?, 'fixture', ?)");
insert.run('a','100002',1,digest);
for (const [id, recipient, amount] of [['a','100002',1],['b','100001',1],['c','100002',0],['d','100002',1.5],['e','100003',1]]) {
  assert.throws(() => insert.run(id, recipient, amount, digest), /constraint/i);
}
assert.equal(db.prepare('SELECT count(*) AS n FROM transfers').get().n, 1);
assert.doesNotMatch(await (await worker.fetch(request(visitor), env)).text(), /100001|100002/);
db.close();
console.log('PASS isolated migration, read-only access, no account disclosure, unique transfers, integer cents and references');
