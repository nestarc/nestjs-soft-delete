import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { SoftDeleteService } from '@nestarc/soft-delete';
import { PrismaClient } from './generated/client';
import { createApp } from './app';

async function check(base: PrismaClient) {
  const member = `Bearer ${randomUUID()}`;
  const admin = `Bearer ${randomUUID()}`;
  const app = await createApp(
    base,
    new Map([
      [member, { id: 'reader', admin: false }],
      [admin, { id: 'editor', admin: true }],
    ]),
  );
  try {
    await app.listen(0, '127.0.0.1');
    const url = (await app.getUrl()) + '/articles';
    async function request(method: string, path: string, token: string, status: number) {
      const response = await fetch(url + path, { method, headers: { authorization: token } });
      assert.equal(response.status, status, `${method} /articles${path}`);
      return response.json();
    }

    // Only the fixture uses the unextended client, for seeding and physical row checks.
    await base.article.create({ data: { id: 'note' } });
    await request('DELETE', '/note', '', 401);
    assert.deepEqual(await request('GET', '', member, 200), [{ id: 'note' }]);
    await request('DELETE', '/note', admin, 200);
    const row = await base.article.findUniqueOrThrow({ where: { id: 'note' } });
    assert.ok(row.deletedAt instanceof Date);
    assert.equal(row.deletedBy, 'editor');
    assert.deepEqual(await request('GET', '', member, 200), []);
    console.log('PASS  Anonymous delete denied, row hidden, deletedBy = editor');

    await request('GET', '/trash', member, 403);
    await request('POST', '/note/restore', member, 403);
    assert.deepEqual(await request('GET', '/trash', admin, 200), [
      { id: 'note', deletedBy: 'editor', deletedAt: row.deletedAt.toISOString() },
    ]);
    await request('POST', '/note/restore', admin, 201);
    assert.deepEqual(await request('GET', '/trash', admin, 200), []);
    assert.deepEqual(await request('GET', '', member, 200), [{ id: 'note' }]);
    assert.equal((await base.article.findUniqueOrThrow({ where: { id: 'note' } })).deletedBy, null);
    console.log('PASS  Member denied trash and restore (403), admin restored the row');

    const cutoff = new Date(Date.now() - 30 * 86_400_000);
    await base.article.createMany({
      data: [
        { id: 'expired', deletedAt: new Date(cutoff.getTime() - 1) },
        { id: 'boundary', deletedAt: cutoff },
      ],
    });
    const result = await app.get(SoftDeleteService).purge('Article', { olderThan: cutoff });
    assert.equal(result.count, 1);
    assert.deepEqual(
      await base.article.findMany({ select: { id: true }, orderBy: { id: 'asc' } }),
      [{ id: 'boundary' }, { id: 'note' }],
    );
    console.log('PASS  Purge removed only the row older than the cutoff');
  } finally {
    await app.close();
  }
}

async function run() {
  assert.ok(process.env.DATABASE_URL, 'Set DATABASE_URL to a local test database');
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname), 'Use a loopback database');
  assert.ok(url.pathname.length > 1 && !url.search && !url.hash, 'Name a database without options');
  const connectionString = url.href;
  const sql = new Client({ connectionString });
  const schema = 'trash_' + randomUUID().replaceAll('-', '');
  await sql.connect();
  try {
    await sql.query(`CREATE SCHEMA "${schema}"`);
    try {
      await sql.query(`CREATE TABLE "${schema}"."Article" (
        id TEXT PRIMARY KEY, "deletedAt" TIMESTAMP(3), "deletedBy" TEXT
      )`);
      const base = new PrismaClient({ adapter: new PrismaPg({ connectionString }, { schema }) });
      try {
        await check(base);
      } finally {
        await base.$disconnect();
      }
    } finally {
      await sql.query(`DROP SCHEMA "${schema}" CASCADE`);
    }
  } finally {
    await sql.end();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
