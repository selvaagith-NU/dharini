// Compare two full-suite runs (before / after a new build) test by test.
//
//   node scripts/compare-runs.mjs <before-dir> <after-dir> [out.md]
//   e.g. node scripts/compare-runs.mjs suite-results/before suite-results/after
//
// Reads every *.log in each folder (wdio "✓ / ✖" lines and node:test
// "✔ / ✖" lines) and reports, in plain language:
//   REGRESSIONS   passed before, fails now          (something broke)
//   FIXED         a KNOWN BUG test now passes        (a bug was fixed)
//   NEW PASSES    other tests that failed before and pass now
//   STILL RED     known bugs still open (count only)
//   NEW / GONE    tests that exist on one side only
import fs from 'node:fs';
import path from 'node:path';

const [a, b, out] = process.argv.slice(2);
if (!a || !b) { console.error('usage: node scripts/compare-runs.mjs <before-dir> <after-dir> [out.md]'); process.exit(1); }

function results(dir) {
  const map = new Map();
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.log'))) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      const m = line.match(/(✓|✔|✖)\s+(.+?)(?:\s+\(\d+(?:\.\d+)?m?s\))?\s*$/);
      if (!m || /^(failing tests|passing|failing)/i.test(m[2]) || m[2].length < 8) continue;
      const title = m[2].replace(/\s+\(\d+(?:\.\d+)?m?s\)$/, '').trim();
      const pass = m[1] !== '✖';
      // a test listed as failing anywhere counts as failing (node repeats failures in its summary)
      map.set(title, map.has(title) ? map.get(title) && pass : pass);
    }
  }
  return map;
}
const A = results(a);
const B = results(b);
const isKnown = (t) => /KNOWN BUG/.test(t);
const regress = []; const fixed = []; const newPass = []; const still = []; const added = []; const gone = [];
for (const [t, ok] of B) {
  if (!A.has(t)) { added.push([t, ok]); continue; }
  const was = A.get(t);
  if (was && !ok) regress.push(t);
  else if (!was && ok) (isKnown(t) ? fixed : newPass).push(t);
  else if (!was && !ok && isKnown(t)) still.push(t);
}
for (const t of A.keys()) if (!B.has(t)) gone.push(t);
const list = (arr) => (arr.length ? arr.map((t) => `- ${Array.isArray(t) ? `${t[1] ? '✅' : '❌'} ${t[0]}` : t}`).join('\n') : '_none_');
const pct = (m) => `${[...m.values()].filter(Boolean).length} pass / ${[...m.values()].filter((x) => !x).length} fail (${m.size} tests)`;
const md = `# Before / after comparison

Before: \`${a}\` – ${pct(A)}
After:  \`${b}\` – ${pct(B)}

## ❌ Regressions – passed before, fail now (${regress.length})
${list(regress)}

## ✅ Fixed – a KNOWN BUG test now passes (${fixed.length})
${list(fixed)}

## Other tests that failed before and pass now (${newPass.length})
${list(newPass)}

## Known bugs still open: ${still.length}

## Only in the new run (${added.length})
${list(added)}

## Only in the old run (${gone.length})
${list(gone)}
`;
console.log(md);
if (out) fs.writeFileSync(out, md);
