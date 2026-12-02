// Tidies the ISOLATED automation database before a test run.
//
//   node e2e-backend/tidy-visits.mjs
//
// Every test makes its own site named "Auto ...". Sites with a repeating plan
// keep producing visits, and once their dates pass those show as "Overdue" -
// after a few runs the Visits tab has hundreds of old test visits and tests
// cannot find their own card. This marks every still-open (upcoming / past
// due) visit of an "Auto ..." site as "skipped", so each run starts with clean
// lists. Completed visits, samples and the sites themselves are kept.
//
// Safety: only runs against the local docker compose project "dharini-e2e"
// (the isolated test database) and only touches sites named "Auto %".
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const SQL = `UPDATE visits v SET "visitStatus" = 'skipped'
  FROM sites s
  WHERE s.id = v."siteId" AND s.name LIKE 'Auto %' AND v."visitStatus" = 'upcoming';`;

export function tidyVisits() {
  // The SQL goes in on stdin (no shell quoting to get wrong).
  const out = execFileSync(
    'docker',
    ['compose', '-p', 'dharini-e2e', 'exec', '-T', 'postgres', 'sh', '-c', 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
    { cwd: dir, encoding: 'utf8', input: SQL }
  );
  const n = (out.match(/UPDATE (\d+)/) || [])[1] ?? '?';
  console.log(`[tidy] old test visits marked skipped: ${n}`);
  return Number(n);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) tidyVisits();
