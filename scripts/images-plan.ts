// npm run images:plan — read-only. Writes the job file (image-jobs/1) for the shared image module, for the groups of one
// discovery run whose question has needs_picture and a picture_description and no picture yet (images phase 1, Route B:
// pictures are drawn right after the groups are loaded; Sambit 18 Dec 2026). The question picture only: option pictures
// are added on the Discovery screen (Regenerate).
//   npx tsx [--env-file=.env.real.reader] scripts/images-plan.ts --run <run id> --out <jobs.json> [--limit-usd 10] [--groups 12,15]
//        [--method auto|code|gemini]   (0080, Sambit 18 Dec 2026: auto = geometric by code, representative by Gemini; default auto)
//        [--image-attempts 1|2]        (1 = no automatic redraw; the batch runner passes 1)
// The option pictures are planned too when the record gives their descriptions (option_pictures; proposed, not produced yet).
// Exit 2 when the estimate is above --limit-usd (nothing written).
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { connect } from './lib/db.ts';
import { groupJob, jobsFile, loadStyle, type Method, METHODS, plannable, recordDescriptions } from './lib/images.ts';
import { estimateImages, IMAGE_MODELS, usd } from '../shared/image-cost.ts';

const args = process.argv.slice(2);
const opt = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] ?? null : null);
const runId = opt('--run'), out = opt('--out');
const limit = Number(opt('--limit-usd') ?? 10);
const only = opt('--groups')?.split(',').map((x) => Number(x.replace(/^g/, ''))) ?? null;
const method = (opt('--method') ?? 'auto') as Method;
const attempts = opt('--image-attempts') ? Number(opt('--image-attempts')) : undefined;
if (!METHODS.includes(method)) { console.error(`--method must be one of ${METHODS.join(', ')}`); process.exit(1); }
if (attempts !== undefined && attempts !== 1 && attempts !== 2) { console.error('--image-attempts must be 1 or 2'); process.exit(1); }
if (!runId || !out) { console.error('usage: npm run images:plan -- --run <run id> --out <jobs.json> [--limit-usd 10] [--groups 12,15]'); process.exit(1); }

const sql = connect();
let code = 0;
try {
  const style = loadStyle();
  const rows = (await plannable(sql, runId)).filter((r) => !only || only.includes(Number(r.group_pk)));
  const todo = rows.filter((r) => !r.why_not);
  const jobs = todo.map((r) => {
    const d = recordDescriptions(r.question);
    return groupJob({ group_pk: Number(r.group_pk), question: r.question }, {
      scope: Object.keys(d.options).length ? 'all' : 'question', style, descriptions: d, method, attempts,
    });
  });
  const pictures = jobs.reduce((n, j) => n + (j.descriptions.question ? 1 : 0) + Object.keys(j.descriptions.options).length, 0);
  const est = estimateImages(pictures, IMAGE_MODELS.cheap, method, attempts ?? 2);
  console.log(`images:plan ${runId}: ${rows.length} group(s) ask for a picture; ${jobs.length} to draw (${pictures} picture(s), method ${method}); style ${style.version} (${style.sha.slice(0, 12)})`);
  for (const r of rows.filter((x) => x.why_not)) console.log(`  skip g${r.group_pk} ${r.group_id}: ${r.why_not}`);
  console.log(`  estimate (listed Vertex prices, 18 Dec 2026): ${usd(est.usd)}, at most ${usd(est.worst_usd)} with every redraw; limit ${usd(limit)}`);
  if (est.worst_usd > limit) { console.log(`STOP: the worst case is above the limit; nothing written.`); code = 2; }
  else {
    writeFileSync(resolve(out), JSON.stringify({ ...jobsFile(runId, jobs), estimate: est }, null, 1));
    console.log(`  wrote ${resolve(out)}`);
  }
} catch (e) { console.error(`images:plan failed: ${(e as Error).message}`); code = 1; }
finally { await sql.end(); }
process.exit(code);
