// Reads the smoke test's output folder and fails on UI errors.
// Network problems (tarkov.dev down) are reported but don't fail the build: the test is about our code.
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
let summary, ev;
try {
  summary = read('summary.json');
  ev = read('eval.json');
} catch (e) {
  console.error('smoke test produced no results:', e.message);
  process.exit(1);
}
const errors = [...(summary.errors || []), ...(ev?.errors || [])].filter((e) => !/Failed to fetch|NetworkError|tarkov\.dev|timed out|offline/i.test(e));
console.log(`pages: ${(ev?.pages || []).join(', ')}`);
console.log(`quests: ${ev?.tasks ?? summary.tasks}, items loaded: ${ev?.items}`);
if (!summary.ready) (console.error('the app never got ready'), process.exit(1));
if (ev?.__error) (console.error('smoke script failed:', ev.__error), process.exit(1));
if (errors.length) {
  console.error('UI errors:\n  ' + [...new Set(errors)].join('\n  '));
  process.exit(1);
}
console.log('smoke test ok');
