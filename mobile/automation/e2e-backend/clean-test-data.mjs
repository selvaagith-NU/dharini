// TD-1: removes OLD test data from the ISOLATED automation database.
//
//   node e2e-backend/clean-test-data.mjs              dry run - only counts
//   node e2e-backend/clean-test-data.mjs --apply      backup, then delete
//   KEEP_HOURS=24 node e2e-backend/clean-test-data.mjs --apply
//
// Every test makes its own site named "Auto ..."; load tests add ~70 per run.
// After a few days the phone's lists hold thousands of rows, the emulator
// slows down and tests time out looking for their card. This deletes "Auto %"
// sites created more than KEEP_HOURS ago (default 6) together with their
// visits, samples, sample audits, lab tests and animal records - the same
// statements as the manual clean-up of 1 Dec, which worked.
//
// Safety:
//  - only the local docker compose project "dharini-e2e" (container
//    dharini-e2e-postgres, database dharini_e2e) - never demo / live
//  - only sites whose name starts with "Auto " (seed sites are kept)
//  - only older than KEEP_HOURS, so data of a run in progress is never touched
//  - --apply first writes a backup (e2e-backend/backups/latest-before-clean.dump,
//    overwritten each time; git-ignored) and runs everything in ONE transaction
//  - restore: docker exec -i dharini-e2e-postgres pg_restore -U postgres
//      -d dharini_e2e --clean < e2e-backend/backups/latest-before-clean.dump
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const CONTAINER = 'dharini-e2e-postgres';
const DB = 'dharini_e2e';
const KEEP_HOURS = Number(process.env.KEEP_HOURS ?? 6);

function psql(sql) {
  return execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', DB, '-v', 'ON_ERROR_STOP=1', '-At', '-F', '|'], {
    encoding: 'utf8',
    input: sql,
    maxBuffer: 64 * 1024 * 1024,
  });
}

const SELECT_OLD = `
CREATE TEMP TABLE old_sites AS SELECT id FROM sites WHERE name LIKE 'Auto %' AND "createdAt" < now() - interval '${KEEP_HOURS} hours';
CREATE TEMP TABLE old_visits AS SELECT id FROM visits WHERE "siteId" IN (SELECT id FROM old_sites);
CREATE TEMP TABLE old_samples AS SELECT id FROM samples WHERE "siteId" IN (SELECT id FROM old_sites) OR "visitId" IN (SELECT id FROM old_visits);
SELECT 'counts', (SELECT count(*) FROM old_sites), (SELECT count(*) FROM old_visits), (SELECT count(*) FROM old_samples), (SELECT count(*) FROM sites WHERE name LIKE 'Auto %');
`;
const DELETE_OLD = `
DELETE FROM sample_audits WHERE "sampleId" IN (SELECT id FROM old_samples);
DELETE FROM lab_tests WHERE "sampleId" IN (SELECT id FROM old_samples) OR "visitId" IN (SELECT id FROM old_visits) OR "siteId" IN (SELECT id FROM old_sites);
UPDATE samples SET "originalSampleId" = NULL WHERE "originalSampleId" IN (SELECT id FROM old_samples);
DELETE FROM samples WHERE id IN (SELECT id FROM old_samples);
DELETE FROM animal_metadata WHERE site_id IN (SELECT id FROM old_sites) OR visit_id IN (SELECT id FROM old_visits);
DELETE FROM visits WHERE id IN (SELECT id FROM old_visits);
DELETE FROM sites WHERE id IN (SELECT id FROM old_sites);
`;
const LEFT = `SELECT 'left', (SELECT count(*) FROM sites), (SELECT count(*) FROM visits), (SELECT count(*) FROM samples);`;

export function cleanTestData({ apply = false } = {}) {
  // safety: the container must be the e2e one and hold the e2e database
  const names = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n');
  if (!names.includes(CONTAINER)) throw new Error(`[clean] ${CONTAINER} is not running - start the e2e backend first`);

  const counts = (out) => out.split('\n').find((l) => l.startsWith('counts|'))?.split('|').slice(1).map(Number) ?? [];
  if (!apply) {
    const [sites, visits, samples, allAuto] = counts(psql(`BEGIN;${SELECT_OLD}ROLLBACK;`));
    console.log(`[clean] DRY RUN (older than ${KEEP_HOURS} h): would delete ${sites} of ${allAuto} test sites, ${visits} visits, ${samples} samples. Nothing changed. Use --apply to delete.`);
    return { sites, visits, samples, applied: false };
  }
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  const backup = path.join(dir, 'backups', 'latest-before-clean.dump');
  const dump = execFileSync('docker', ['exec', CONTAINER, 'pg_dump', '-U', 'postgres', '-Fc', DB], { maxBuffer: 2 * 1024 * 1024 * 1024 });
  fs.writeFileSync(backup, dump);
  console.log(`[clean] backup written: ${backup} (${(dump.length / 1e6).toFixed(0)} MB)`);
  const out = psql(`BEGIN;${SELECT_OLD}${DELETE_OLD}COMMIT;${LEFT}`);
  const [sites, visits, samples] = counts(out);
  const left = out.split('\n').find((l) => l.startsWith('left|'))?.split('|').slice(1) ?? [];
  console.log(`[clean] deleted ${sites} test sites, ${visits} visits, ${samples} samples (older than ${KEEP_HOURS} h). Left: ${left[0]} sites, ${left[1]} visits, ${left[2]} samples.`);
  return { sites, visits, samples, applied: true };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) cleanTestData({ apply: process.argv.includes('--apply') });
