// Images phase 1 (Sambit 18 Dec 2026; design ~/WitoScope/CMS-updates/2026-12-18-image-feature-design/design.md §4, §7, §11):
// the CMS side of the shared module witoscope_images (~/WitoScope/ContentResearch/_shared/images). Builds the module's job
// file (image-jobs/1) from discovery groups, runs the module, and records its results through the audited script functions
// of migration 0078 (cms_image_record / cms_image_job_fail). Route B: pictures belong to the discovery group (group_pk).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import type { Sql } from './db.ts';

type Tx = Sql | postgres.TransactionSql;

export const IMAGES_DIR = process.env.WITOSCOPE_IMAGES_DIR ?? join(homedir(), 'WitoScope', 'ContentResearch', '_shared', 'images');
export const IMAGES_PY = join(IMAGES_DIR, '.venv', 'bin', 'python');
export const STYLE_FILE = resolve(import.meta.dirname, '..', '..', 'shared', 'image-style.v2.json');   // v2 is the default since 18 Dec 2026 (Sambit 20:37); v1 stays for pictures drawn with it
export const LOCAL_R2 = resolve(import.meta.dirname, '..', '..', '.r2-local', 'cms-sources');

export type Style = { version: string; sha: string; block: Record<string, unknown> };
/** The versioned style block; its sha is the sha256 of the file's bytes (stored on every picture). */
export function loadStyle(file = STYLE_FILE): Style {
  const raw = readFileSync(file);
  const d = JSON.parse(raw.toString('utf8')) as { file_schema?: string; version?: string; block?: Record<string, unknown> };
  if (d.file_schema !== 'image-style/1' || !d.version || !d.block) throw new Error(`${file} is not an image-style/1 file`);
  return { version: d.version, sha: createHash('sha256').update(raw).digest('hex'), block: d.block };
}

export type GroupQuestion = {
  stem: string; options: Record<string, string>; correct: string;
  needs_picture?: boolean; picture_description?: string | null;
  /** PROPOSED record field (not produced by record-prompt v2 yet): one description per option picture */
  option_pictures?: Record<string, string> | null;
};

/** A group question's picture descriptions as the record carries them: the question picture, plus the option pictures when
 *  the record gives them (option_pictures; the record prompt does not yet, see the 18 Dec 2026 report). */
export function recordDescriptions(q: GroupQuestion): Descriptions {
  const options: Record<string, string> = {};
  for (const [k, v] of Object.entries(q.option_pictures ?? {})) {
    if (/^[A-F]$/.test(k) && typeof v === 'string' && v.trim() && k in (q.options ?? {})) options[k] = v.trim();
  }
  return { question: q.picture_description?.trim() || null, options };
}
export type Descriptions = { question: string | null; options: Record<string, string> };
export type Existing = { slot: 'question' | 'option'; option_key: string | null; image_path: string };
export type ImageJob = {
  target: { kind: 'group'; group_pk: number; label: string };
  job_id: number | null; stem: string; options: { key: string; text: string }[]; key: string;
  scope: 'all' | 'question' | 'options'; option_keys: string[] | null; descriptions: Descriptions;
  existing: Existing[]; style: Style; image_model: string | null;
  /** 0080 (Sambit 18 Dec 2026): auto = classify, then code (geometric) or Gemini (representative); code; gemini */
  method: Method; attempts?: number;
};
export type Method = 'auto' | 'code' | 'gemini';
export const METHODS: Method[] = ['auto', 'code', 'gemini'];

export function groupJob(g: { group_pk: number; question: GroupQuestion }, o: {
  scope?: ImageJob['scope']; option_keys?: string[] | null; descriptions: Descriptions; existing?: Existing[];
  job_id?: number | null; image_model?: string | null; style: Style; method?: Method | null; attempts?: number;
}): ImageJob {
  const q = g.question;
  return {
    target: { kind: 'group', group_pk: Number(g.group_pk), label: `g${g.group_pk}` },
    job_id: o.job_id ?? null,
    stem: q.stem,
    options: Object.keys(q.options ?? {}).sort().map((k) => ({ key: k, text: q.options[k]! })),
    key: q.correct,
    scope: o.scope ?? 'all',
    option_keys: o.option_keys ?? null,
    descriptions: o.descriptions,
    existing: o.existing ?? [],
    style: o.style,
    image_model: o.image_model ?? null,
    method: o.method ?? 'auto',
    ...(o.attempts ? { attempts: o.attempts } : {}),
  };
}

export const jobsFile = (runId: string, jobs: ImageJob[]) => ({ file_schema: 'image-jobs/1', run_id: runId, created_at: new Date().toISOString(), jobs });

/** The question as the Discovery screen shows it: Sambit's saved edit (review_edits.question) over the stored original.
 *  Pictures are drawn and checked against this text (Sambit 18 Dec 2026), never against a superseded original. */
export async function savedQuestion(sql: Tx, groupPk: number): Promise<GroupQuestion | null> {
  const [r] = await sql<{ q: GroupQuestion | null }[]>`select coalesce(review_edits -> 'question', question) as q from cms.cms_discovery_groups where group_pk = ${groupPk}`;
  return r?.q ?? null;
}

/** Groups of a discovery run whose (saved) question asks for a picture and has none yet (batch step after the load). */
export async function plannable(sql: Tx, runId: string) {
  return sql<{ group_pk: string; group_id: string; concept_id: string; status: string; question: GroupQuestion; why_not: string | null }[]>`
    select g.group_pk, g.group_id, g.concept_id, g.status, coalesce(g.review_edits -> 'question', g.question) as question,
           case when g.status = 'rejected' then 'group rejected'
                when exists (select 1 from cms.cms_image_jobs j where j.group_pk = g.group_pk and j.status in ('queued', 'running')) then 'a job is open'
                when exists (select 1 from cms.cms_version_images i where i.group_pk = g.group_pk and i.state = 'current') then 'has pictures'
                when exists (select 1 from cms.cms_image_jobs j where j.group_pk = g.group_pk and j.origin = 'batch') then 'batch tried before'
           end as why_not
      from cms.cms_discovery_groups g
     where g.run_id = ${runId} and coalesce(g.review_edits -> 'question', g.question) is not null
       and (coalesce(g.review_edits -> 'question', g.question) ->> 'needs_picture')::boolean is true
       and (nullif(btrim(coalesce(g.review_edits -> 'question', g.question) ->> 'picture_description'), '') is not null
            or coalesce(g.review_edits -> 'question', g.question) -> 'option_pictures' <> '{}'::jsonb)
     order by g.group_pk`;
}

/** Run the shared module (python -I -m witoscope_images run …). Resolves with its exit code; output is passed through. */
export function runModule(a: { jobs: string; out: string; r2: string; runId: string; fake?: boolean; workers?: number; runCap?: number;
  retryErrors?: boolean; pro?: string[]; log?: (s: string) => void; confirmRealR2?: boolean }): Promise<number> {
  if (!existsSync(IMAGES_PY)) throw new Error(`the images module's Python is missing: ${IMAGES_PY} (see ${IMAGES_DIR}/README.md)`);
  const args = ['-I', '-m', 'witoscope_images', 'run', '--jobs', a.jobs, '--out', a.out, '--r2', a.r2, '--run-id', a.runId];
  if (a.fake) args.push('--fake');
  if (a.workers) args.push('--workers', String(a.workers));
  if (a.runCap != null) args.push('--run-cap', String(a.runCap));
  if (a.retryErrors) args.push('--retry-errors');
  if (a.pro?.length) args.push('--pro', a.pro.join(','));
  if (a.confirmRealR2) args.push('--confirm-real-r2');
  const log = a.log ?? ((s: string) => process.stdout.write(s));
  return new Promise((ok, bad) => {
    const p = spawn(IMAGES_PY, args, { cwd: IMAGES_DIR, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (b: Buffer) => log(b.toString()));
    p.stderr.on('data', (b: Buffer) => log(b.toString()));
    p.on('error', bad);
    p.on('exit', (code) => ok(code ?? 1));
  });
}

export type ModuleImage = { attempt_no: number; local_path?: string; slot: 'question' | 'option'; option_key: string | null; image_path: string; width: number; height: number;
  sha256: string; model: string; prompt_sha: string; description: string; style_version: string | null; style_sha: string | null; cost_usd: number;
  final?: boolean; check_state: string | null;
  // 0080: how it was drawn
  method?: 'code' | 'gemini'; source?: 'svg_render' | 'generated'; classification?: 'geometric' | 'representative' | null;
  classification_reason?: string | null; spec?: Record<string, unknown> | null; spec_sha?: string | null; spec_model?: string | null; route_note?: string | null };
export type ModuleResult = {
  target: { kind: string; group_pk: number; label: string }; job_id: number | null; run_id: string; image_model: string; scope: string;
  descriptions: Descriptions; result: 'auto_checked' | 'failed' | 'error'; reason: string | null; attempts: number; cost_usd: number; method?: Method;
  images: ModuleImage[]; checks: Record<string, unknown>[]; stop_run?: boolean;
};

export function readResults(outDir: string): ModuleResult[] {
  const dir = join(outDir, 'results');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^g\d+\.json$/.test(f)).sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as ModuleResult);
}

/** The cms tables one unit's transaction wrote outside `allowed` (pg_stat_xact_user_tables of that transaction), and any
 *  update or delete of the grow-only cms_reviews. Empty = fine. */
export function unitChanges(rows: { relname: string; ins: number; upd: number; del: number }[], allowed: string[]): string[] {
  const out: string[] = [];
  for (const r of rows) {
    if (r.ins + r.upd + r.del === 0) continue;
    if (!allowed.includes(r.relname)) out.push(`${r.relname}: ${r.ins} inserted, ${r.upd} updated, ${r.del} deleted`);
    else if (r.relname === 'cms_reviews' && r.upd + r.del > 0) out.push(`cms_reviews: ${r.upd} updated, ${r.del} deleted`);
  }
  return out;
}

/** Problems that stop a result from being recorded (checked on the Mac before any write). */
export function resultProblems(r: ModuleResult, style: Style): string[] {
  const out: string[] = [];
  const at = r.target?.label ?? '?';
  if (r.result !== 'auto_checked' && r.result !== 'failed') out.push(`${at}: result ${r.result} is not auto_checked or failed`);
  if (!r.images?.length) out.push(`${at}: no pictures`);
  for (const im of r.images ?? []) {
    if (!/^figures\/gen\/g\d+\/[0-9a-f]{16}-(q|opt-[A-F])\.png$/.test(im.image_path) || !im.image_path.startsWith(`figures/gen/${at}/`)) out.push(`${at}: bad key ${im.image_path}`);
    if (im.style_sha !== style.sha) out.push(`${at}: picture ${im.image_path} has style ${im.style_sha?.slice(0, 8)}, the repo's is ${style.sha.slice(0, 8)}`);
    const want = im.slot === 'question' ? [1024, 576] : [512, 512];
    if (im.width !== want[0] || im.height !== want[1]) out.push(`${at}: ${im.image_path} is ${im.width}×${im.height}, expected ${want.join('×')}`);
    if (!/^[0-9a-f]{64}$/.test(im.sha256 ?? '')) out.push(`${at}: ${im.image_path} has no sha256`);
    if (im.method === 'code') {
      if (im.source !== 'svg_render') out.push(`${at}: ${im.image_path} is drawn by code but its source is ${im.source}`);
      if (!im.spec || typeof im.spec.template !== 'string') out.push(`${at}: ${im.image_path} is drawn by code without a spec`);
      if (!/^[0-9a-f]{64}$/.test(im.spec_sha ?? '')) out.push(`${at}: ${im.image_path} has no spec sha256`);
    } else if (im.method !== undefined && im.method !== 'gemini') out.push(`${at}: ${im.image_path} has method ${im.method}`);
    else if (im.spec) out.push(`${at}: ${im.image_path} is a Gemini picture with a spec`);
  }
  return out;
}

/** The files a result names must exist in the bucket folder (local rehearsal) with the stored sha256. */
export function filesProblems(r: ModuleResult, bucketDir: string): string[] {
  const out: string[] = [];
  for (const im of r.images ?? []) {
    const p = join(bucketDir, im.image_path);
    if (!existsSync(p)) { out.push(`${im.image_path} is not in ${bucketDir}`); continue; }
    if (createHash('sha256').update(readFileSync(p)).digest('hex') !== im.sha256) out.push(`${im.image_path}: sha256 differs from the result`);
  }
  return out;
}

/** cms_image_record's input from a module result. */
/** One row per picture: a redraw that came back byte-identical (same key; the fixed seed before 18 Dec 2026, step 3) is not a
 *  second picture. The earlier row is kept and takes the later one's check state and final flag; the checks still name its key. */
export function onePerPicture(images: ModuleResult['images']): ModuleResult['images'] {
  const out: ModuleResult['images'] = [];
  for (const im of images) {
    const i = out.findIndex((x) => x.image_path === im.image_path);
    if (i < 0) out.push({ ...im });
    else out[i] = { ...out[i]!, check_state: im.check_state ?? out[i]!.check_state, final: im.final ?? out[i]!.final };
  }
  return out;
}

export function recordInput(r: ModuleResult, o: { by_label: string; import_id?: number | null; origin: 'batch' | 'button' }) {
  return {
    ...(o.origin === 'button' ? { job_id: r.job_id } : { origin: 'batch', run_id: r.run_id, group_pk: r.target.group_pk, method: r.method ?? 'auto' }),
    scope: r.scope, descriptions: r.descriptions, image_model: r.image_model,
    result: r.result, reason: r.reason, attempts: r.attempts, cost_usd: r.cost_usd, by_label: o.by_label, import_id: o.import_id ?? null,
    images: onePerPicture(r.images).map(({ final: _f, local_path: _l, ...im }) => ({ ...im, check_state: im.check_state ?? (r.result === 'auto_checked' ? 'auto_checked' : 'failed') })),
    checks: r.checks,
  };
}

export async function record(tx: Tx, input: ReturnType<typeof recordInput>) {
  const [row] = await tx`select cms.cms_image_record(${tx.json(input as never)}) as r`;
  return row!.r as { changed: boolean; job_id?: number; images?: number; kept?: number; checks?: number; image_status?: string; reason?: string };
}

export async function alreadyRecorded(tx: Tx, r: ModuleResult) {
  const first = r.images?.[0]?.image_path;
  if (!first) return false;
  const [x] = await tx`select exists (select 1 from cms.cms_version_images where image_path = ${first}) as e`;
  return Boolean(x!.e);
}
