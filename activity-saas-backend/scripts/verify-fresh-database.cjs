// Only run after db:migrate:fresh in the disposable PostgreSQL rehearsal.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { targetFromEnvironment } = require('./bootstrap-fresh-database.cjs');
const manifest = require('../prisma/baseline/20261119/manifest.json');

const root = path.resolve(__dirname, '..');
const expect = '--expect-database=voya_readiness_replay';
targetFromEnvironment(process.env, [expect]);
const db = new PrismaClient();
const options = { cwd: root, encoding: 'utf8' };
const history = () => db.$queryRawUnsafe('SELECT * FROM "_prisma_migrations" ORDER BY migration_name');
const defaults = () => db.$queryRawUnsafe('SELECT * FROM "FinanceConfiguration" WHERE id = \'default\'');

async function verify() {
  const migrations = path.join(root, 'prisma/migrations');
  const names = fs.readdirSync(migrations, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const applied = await history();
  assert.deepEqual(applied.map(row => row.migration_name).sort(), names);
  for (const row of applied) {
    const sql = fs.readFileSync(path.join(migrations, row.migration_name, 'migration.sql'));
    assert.equal(row.checksum, createHash('sha256').update(sql).digest('hex'), row.migration_name);
    assert(row.finished_at && !row.rolled_back_at && row.applied_steps_count === 1, row.migration_name);
  }
  const objects = await db.$queryRawUnsafe(`
    SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    UNION SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
  `);
  const present = new Set(objects.map(row => row.name));
  for (const { name } of manifest.databaseOnlyObjects) assert(present.has(name), name);
  assert(present.has('DemandOpportunityVendorTarget_removedById_fkey'));
  await db.$queryRawUnsafe(`SELECT 'REMOVED'::"DemandTargetStatus"::text`);
  await db.$queryRawUnsafe(`SELECT "removalReason", "removedAt", "removedById", "version"
    FROM "DemandOpportunityVendorTarget" LIMIT 0`);

  const before = await defaults();
  assert.equal(before.length, 1);
  const repeated = spawnSync(process.execPath, ['scripts/bootstrap-fresh-database.cjs', '--replay', expect, '--apply'], options);
  assert.notEqual(repeated.status, 0);
  assert.match(repeated.stderr, /Refusing non-empty database/);
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], options);
  assert.deepEqual(await history(), applied);
  assert.deepEqual(await defaults(), before);
  console.log(`Verified ${names.length} migrations, Phase 11 integrity, database constraints and repeat deployment.`);
}

verify().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
