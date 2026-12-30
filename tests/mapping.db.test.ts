// Question → micro-concept mapping (0081): loader function, one-primary rule, staged links and their resolution, proposals in
// Discovery, the active-run switch, grants. Local DB (LOCAL_CMS_DB may name a private copy); every test is ONE rolled-back
// transaction. Made-up discovery groups (our own text) on an existing Math concept; existing Math questions are only referenced.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildPlan, dryRun, loadWorld, payload, type PlanLink, type PlanQuestion, readInput, textHash } from '../scripts/lib/mapping.ts';
import { assertLocal, LOCAL_SUPERUSER_URL } from '../scripts/local-bootstrap.ts';

assertLocal(LOCAL_SUPERUSER_URL);
const su = postgres(LOCAL_SUPERUSER_URL, { max: 1, onnotice: () => {} });
let adminId = '';
let concept = '';
let qs: { question_id: string; v: number }[] = [];
beforeAll(async () => {
  adminId = (await su`select value #>> '{}' as id from cms.cms_config where key = 'admin_user_id'`)[0]!.id;
  concept = (await su`select concept_id from cms.cms_concepts c where c.concept_id like 'G_-%' order by concept_id limit 1`)[0]!.concept_id;
  qs = (await su`select question_id, current_version as v from cms.cms_questions where subject = 'math' and retired_at is null and current_version is not null
                   and not exists (select 1 from cms.cms_question_mappings m where m.question_id = cms_questions.question_id) order by question_id limit 4`) as never;
});
afterAll(async () => { await su.end(); });

class Done extends Error {}
type Tx = postgres.TransactionSql;
type H = { as: (uid?: string) => Promise<void>; owner: () => Promise<void> };
async function rolledBack(fn: (tx: Tx, h: H) => Promise<void>) {
  await su.begin(async (tx) => {
    const as = async (uid = adminId) => { await tx.unsafe('set local role authenticated'); await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: uid, role: 'authenticated' })}, true)`; };
    const owner = async () => { await tx.unsafe('reset role'); };
    await fn(tx, { as, owner });
    throw new Done();
  }).catch((e) => { if (!(e instanceof Done)) throw e; });
}
const fails = (tx: Tx, fn: (sp: Tx) => Promise<unknown>, re: RegExp) => expect(tx.savepoint((sp) => fn(sp as unknown as Tx))).rejects.toThrow(re);

const TEXT = { G1: ['Made-up skill one', 'Statement one.'], G2: ['Made-up slip two', 'Statement two.'], G3: ['Made-up rule three', 'Statement three.'], G4: ['Made-up pattern four', 'Statement four.'] } as const;
/** a made-up discovery run with four pending groups; returns their group_pk by id */
async function groups(tx: Tx) {
  await tx`insert into cms.cms_discovery_runs (run_id, subject, scope, models, prompt_versions) values ('FIXTURE-MAP-DR', 'math', '{}', '{}', '{}')`;
  const pk: Record<string, number> = {};
  for (const [gid, [name, statement]] of Object.entries(TEXT)) {
    const [r] = await tx`insert into cms.cms_discovery_groups (run_id, concept_id, kind, group_id, source, chosen, items, item_ids)
      values ('FIXTURE-MAP-DR', ${concept}, 'micro_concept', ${gid}, 'both', ${tx.json({ name, statement, type: gid === 'G1' ? 'misconception' : 'slip' } as never)}, '[]', '{}') returning group_pk`;
    pk[gid] = Number(r!.group_pk);
  }
  return pk;
}
const key = (gid: string) => `${concept}/${gid}`;
const hashOf = (gid: keyof typeof TEXT) => textHash(TEXT[gid][0], TEXT[gid][1]);
const RUN = { label: 'MAP-2099-01-01-claude', model: 'claude', model_name: 'claude-sonnet-5-5', prompt_version: 'v2',
  library_snapshot: { file: 'lib.json', sha256: 'a'.repeat(64) }, question_snapshot: { file: 'q.json', sha256: 'b'.repeat(64) }, active: true };
const PROP = { proposal_id: 'G1-P01', title: 'Made-up proposal', statement: 'A made-up statement.', type: 'hidden_rule', questions: [] as string[], closest_existing: { key: 'x', score: 0.1 } };
/** four questions: q0 primary G1 + secondaries G2 (medium) and G3 (low); q1 primary G2; q2 the proposal; q3 low confidence */
function plan(pk: Record<string, number>): PlanQuestion[] {
  const dl = (gid: keyof typeof TEXT, role: 'primary' | 'secondary', association: 'high' | 'medium' | 'low', position: number) =>
    ({ role, association, position, target_kind: 'discovery_group' as const, micro_id: null, key: key(gid), key_hash: hashOf(gid), group_pk: pk[gid]!, proposal_id: null, target_batch_group: 1 });
  const base = (i: number) => ({ question_id: qs[i]!.question_id, question_version: qs[i]!.v, batch_group: 1, original_concept_id: concept, decision: 'own_concept' as const,
    move_kind: null, via_dedupe: false, new_concept_id: concept, confidence: 'high' as const, reason: 'made-up', tentative: null, flags: [] as string[] });
  return [
    { ...base(0), links: [dl('G1', 'primary', 'high', 0), dl('G2', 'secondary', 'medium', 1), dl('G3', 'secondary', 'low', 2)] },
    { ...base(1), confidence: 'medium', links: [dl('G2', 'primary', 'high', 0)] },
    { ...base(2), decision: 'new_skill', links: [{ role: 'primary', association: 'high', position: 0, target_kind: 'proposal', micro_id: null, key: null,
      key_hash: textHash(PROP.title, PROP.statement), group_pk: null, proposal_id: PROP.proposal_id, target_batch_group: null }] },
    { ...base(3), decision: 'low_confidence', confidence: 'low', tentative: { primary: key('G1'), secondary: [] }, links: [] },
  ];
}
async function load(tx: Tx, pk: Record<string, number>, o: { run?: Partial<typeof RUN>; questions?: PlanQuestion[]; max?: number } = {}) {
  const prop = { ...PROP, home_concept_id: concept, questions: [qs[2]!.question_id] };
  const p = { run: { ...RUN, ...o.run }, import_id: null, by: 'test', max_secondary: o.max ?? 4, proposals: [prop], questions: o.questions ?? plan(pk) };
  return (await tx`select cms.cms_mapping_load_batch(${tx.json(p as never)}) as r`)[0]!.r as Record<string, number> & { review_reasons: Record<string, number>; run_active: boolean };
}
const links = async (tx: Tx, qid: string, label = RUN.label) => tx`select l.role, l.association, l.position, l.target_kind, l.state, l.state_reason, l.resolved_micro_id, l.resolved_via, l.discovery_key
  from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) join cms.cms_mapping_runs r using (run_id)
  where m.question_id = ${qid} and r.run_label = ${label} order by l.position`;

describe('mapping loader (cms_mapping_load_batch)', () => {
  it('the view hashes name + newline + statement as the snapshot (review edit, else record, else merge)', async () => {
    await rolledBack(async (tx) => {
      const pk = await groups(tx);
      const [v] = await tx`select key, text_hash from cms.cms_mapping_targets where group_pk = ${pk.G1!}`;
      expect(v).toEqual({ key: key('G1'), text_hash: hashOf('G1') });
      await tx`update cms.cms_discovery_groups set final = ${tx.json({ name: 'Record title', statement: 'Record statement.' } as never)} where group_pk = ${pk.G1!}`;
      expect((await tx`select text_hash from cms.cms_mapping_targets where group_pk = ${pk.G1!}`)[0]!.text_hash).toBe(textHash('Record title', 'Record statement.'));
      await tx`update cms.cms_discovery_groups set review_edits = ${tx.json({ name: 'Edited' } as never)} where group_pk = ${pk.G1!}`;
      expect((await tx`select text_hash from cms.cms_mapping_targets where group_pk = ${pk.G1!}`)[0]!.text_hash).toBe(textHash('Edited', 'Record statement.'));
    });
  });

  it('loads run, proposal (into a mapping discovery run), mappings and staged links; the dry run predicts it; a re-run writes nothing', async () => {
    expect(qs).toHaveLength(4);
    await rolledBack(async (tx) => {
      const pk = await groups(tx);
      const inp = { runLabel: RUN.label, model: 'claude', prompt: 'v2', librarySnapshot: RUN.library_snapshot, questionSnapshot: RUN.question_snapshot, snapshotVersion: {} };
      const pl = plan(pk);
      const { w, maxSecondary } = await loadWorld(tx, inp, pl.map((x) => x.question_id), true);
      const expected = dryRun({ questions: pl, proposals: [{ ...PROP, run_id: RUN.label, home_concept_id: concept }] }, w, maxSecondary);
      const r = await load(tx, pk);
      expect(r).toMatchObject({ run_created: true, mappings_new: 4, links_new: 5, staged: 5, resolved: 0, review: 0, low_confidence: 1, activated: 4, proposals_new: 1, discovery_groups_new: 1 });
      for (const k of ['mappings_new', 'links_new', 'staged', 'resolved', 'review', 'low_confidence', 'activated', 'proposals_new', 'discovery_groups_new'] as const) expect(r[k]).toBe(expected[k]);
      expect(await links(tx, qs[0]!.question_id)).toEqual([
        { role: 'primary', association: 'high', position: 0, target_kind: 'discovery_group', state: 'staged', state_reason: null, resolved_micro_id: null, resolved_via: null, discovery_key: key('G1') },
        { role: 'secondary', association: 'medium', position: 1, target_kind: 'discovery_group', state: 'staged', state_reason: null, resolved_micro_id: null, resolved_via: null, discovery_key: key('G2') },
        { role: 'secondary', association: 'low', position: 2, target_kind: 'discovery_group', state: 'staged', state_reason: null, resolved_micro_id: null, resolved_via: null, discovery_key: key('G3') }]);
      const [low] = await tx`select decision, tentative, review_status, is_active from cms.cms_question_mappings where question_id = ${qs[3]!.question_id}`;
      expect(low).toMatchObject({ decision: 'low_confidence', review_status: 'to_review', is_active: true, tentative: { primary: key('G1') } });
      expect(await links(tx, qs[3]!.question_id)).toEqual([]);
      const [g] = await tx`select g.run_id, g.status, g.chosen ->> 'origin' as origin, r.origin as run_origin from cms.cms_mapping_proposals p
        join cms.cms_discovery_groups g on g.group_pk = p.group_pk join cms.cms_discovery_runs r on r.run_id = g.run_id where p.proposal_id = 'G1-P01'`;
      expect(g).toEqual({ run_id: `${RUN.label}-proposals`, status: 'pending', origin: 'created during mapping to school questions', run_origin: 'mapping' });
      expect(Number((await tx`select count(*) n from cms.cms_reviews where action = 'mapping_load' and target_id like ${RUN.label + '%'}`)[0]!.n)).toBe(4);
      const again = await load(tx, pk);
      expect(again).toMatchObject({ run_created: false, mappings_new: 0, mappings_existing: 4, links_new: 0, proposals_new: 0, proposals_existing: 1, discovery_groups_new: 0 });
      expect(Number((await tx`select count(*) n from cms.cms_reviews where action = 'mapping_load' and target_id like ${RUN.label + '%'}`)[0]!.n)).toBe(4);
      await fails(tx, (sp) => load(sp, pk, { run: { library_snapshot: { file: 'lib.json', sha256: 'c'.repeat(64) } } }), /exists with another model, prompt or snapshot/);
    });
  });

  it('flags at load: stale version and changed text go to review; more secondaries than the setting are flagged, never refused', async () => {
    await rolledBack(async (tx) => {
      const pk = await groups(tx);
      await tx`update cms.cms_questions set current_version = current_version + 1 where question_id = ${qs[1]!.question_id}`;
      await tx`update cms.cms_discovery_groups set review_edits = ${tx.json({ statement: 'Changed.' } as never)} where group_pk = ${pk.G3!}`;
      const r = await load(tx, pk, { max: 1 });
      expect(r).toMatchObject({ mappings_new: 4, review: 2, staged: 3, flag_version: 1, flag_text: 1, flag_over_secondary: 1 });
      const f = await tx`select question_id, flags from cms.cms_question_mappings where flags <> '[]' order by question_id`;
      expect(f.map((x) => x.flags)).toEqual(expect.arrayContaining([['stale_version'], expect.arrayContaining(['text_changed', 'over_secondary: 2 secondaries (setting 1)'])]));
      expect((await links(tx, qs[1]!.question_id))[0]!.state_reason).toMatch(/^question version changed \(mapped v\d+, now v\d+\)$/);
    });
  });

  it('exactly one live primary: a second primary or none (for a non-low-confidence mapping) is refused', async () => {
    await rolledBack(async (tx) => {
      const pk = await groups(tx);
      await load(tx, pk);
      const [m] = await tx`select mapping_id from cms.cms_question_mappings where question_id = ${qs[1]!.question_id}`;
      await fails(tx, (sp) => sp`insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, discovery_key, key_hash, group_pk, state)
        values (${m!.mapping_id}, 'primary', 'high', 0, 'discovery_group', ${key('G4')}, ${hashOf('G4')}, ${pk.G4!}, 'staged')`, /duplicate key|one_primary|position/);
      await fails(tx, async (sp) => { await sp`delete from cms.cms_question_mapping_links where mapping_id = ${m!.mapping_id}`; await sp.unsafe('set constraints all immediate'); },
        /must have exactly one primary/);
      await fails(tx, (sp) => sp`insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, discovery_key, key_hash, group_pk, state)
        values (${m!.mapping_id}, 'secondary', 'high', 1, 'discovery_group', ${key('G4')}, ${hashOf('G4')}, ${pk.G4!}, 'staged')`.then(() => sp`
        insert into cms.cms_question_mapping_links (mapping_id, role, association, position, target_kind, discovery_key, key_hash, group_pk, state)
        values (${m!.mapping_id}, 'secondary', 'low', 2, 'discovery_group', ${key('G4')}, ${hashOf('G4')}, ${pk.G4!}, 'staged')`), /duplicate key/);
      await fails(tx, (sp) => sp`update cms.cms_question_mapping_links set association = null where mapping_id = ${m!.mapping_id}`, /null value/);
    });
  });
});

describe('resolution when a discovery group is decided (never silent)', () => {
  it('accepted unedited → resolved; accepted with an edit → review; rejected → review; accepted as existing → resolved "via existing" (Sambit 20 Dec); retired MCR → review; one audit row each', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      await h.as();
      const a1 = (await tx`select cms.cms_accept_discovery_group(${pk.G1!}, null) as r`)[0]!.r;
      const a2 = (await tx`select cms.cms_accept_discovery_group(${pk.G2!}, ${tx.json({ statement: 'Edited at accept.' } as never)}) as r`)[0]!.r;
      await tx`select cms.cms_reject_discovery_group(${pk.G3!}, 'test')`;
      await h.owner();
      expect(await links(tx, qs[0]!.question_id)).toMatchObject([
        { state: 'resolved', resolved_micro_id: a1.micro_id, state_reason: null, resolved_via: 'direct' },
        { state: 'review', resolved_micro_id: null, state_reason: `group accepted as ${a2.micro_id} with a changed text` },
        { state: 'review', state_reason: 'discovery group rejected' }]);
      expect((await links(tx, qs[1]!.question_id))[0]).toMatchObject({ state: 'review' });
      const audit = await tx`select target_id, field_diff from cms.cms_reviews where action = 'mapping_resolve' and target_id like 'group %' and target_id = any (${[pk.G1, pk.G2, pk.G3].map((x) => `group ${x}`)}) order by review_id`;
      expect(audit.map((x) => [x.target_id, (x.field_diff.resolved as unknown[]).length, (x.field_diff.review as unknown[]).length]))
        .toEqual([[`group ${pk.G1}`, 1, 0], [`group ${pk.G2}`, 0, 2], [`group ${pk.G3}`, 0, 1]]);
      // accepted as existing (even with another text) → resolved to the MCR chosen, flagged "via existing" for the lighter review list
      const q = plan(pk)[1]!;
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-second', active: false }, questions: [{ ...q, links: [{ ...q.links[0]!, key: key('G4'), key_hash: hashOf('G4'), group_pk: pk.G4! }] }] });
      await h.as();
      await tx`select cms.cms_accept_discovery_group_existing(${pk.G4!}, ${a1.micro_id}, 'test')`;
      await h.owner();
      expect((await links(tx, qs[1]!.question_id, 'MAP-2099-01-01-second'))[0]).toMatchObject({ state: 'resolved', resolved_micro_id: a1.micro_id, resolved_via: 'existing', state_reason: null });
      // a resolved link whose MCR is retired → review
      await h.as();
      await tx`select cms.cms_set_micro_concept_status(${a1.micro_id}, 'retired', 'test')`;
      await h.owner();
      expect((await links(tx, qs[0]!.question_id))[0]).toMatchObject({ state: 'review', state_reason: `${a1.micro_id} was retired`, resolved_micro_id: null });
    });
  });

  it('an accepted proposal resolves its links and its MCR carries the mapping origin; an inactive run puts no proposal into Discovery', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      const [p] = await tx`select p.group_pk from cms.cms_mapping_proposals p join cms.cms_mapping_runs r using (run_id) where p.proposal_id = 'G1-P01' and r.run_label = ${RUN.label}`;   // this run's (real has its own G1-P01)
      await h.as();
      const a = (await tx`select cms.cms_accept_discovery_group(${p!.group_pk}, null) as r`)[0]!.r;
      await h.owner();
      expect((await links(tx, qs[2]!.question_id))[0]).toMatchObject({ target_kind: 'proposal', state: 'resolved', resolved_micro_id: a.micro_id });
      expect((await tx`select origin from cms.cms_micro_concepts where micro_id = ${a.micro_id}`)[0]!.origin).toBe('created during mapping to school questions (claude)');
      const r = await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false } });
      expect(r).toMatchObject({ proposals_new: 1, discovery_groups_new: 0, activated: 0, left_inactive: 4 });
      expect((await links(tx, qs[2]!.question_id, 'MAP-2099-01-01-gemini'))[0]).toMatchObject({ target_kind: 'proposal', state: 'staged' });
    });
  });
});

describe('active run (cms_mapping_set_active)', () => {
  it('admin only; per question and whole run; switching back is the undo; audited', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false } });
      const active = async () => (await tx`select r.run_label, count(*)::int n from cms.cms_question_mappings m join cms.cms_mapping_runs r using (run_id)
        where m.is_active and r.run_label like 'MAP-2099%' group by 1 order by 1`).map((x) => `${x.run_label} ${x.n}`);
      expect(await active()).toEqual([`${RUN.label} 4`]);
      await h.as('00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => sp`select cms.cms_mapping_set_active('MAP-2099-01-01-gemini', null, 'x')`, /Only the CMS admin/);
      await h.as();
      const one = (await tx`select cms.cms_mapping_set_active('MAP-2099-01-01-gemini', ${[qs[0]!.question_id]}, 'accept Gemini') as r`)[0]!.r;
      expect(one).toMatchObject({ switched: 1, run_active: false, previous_active: { [qs[0]!.question_id]: RUN.label } });
      await h.owner();
      expect(await active()).toEqual([`${RUN.label} 3`, 'MAP-2099-01-01-gemini 1']);
      await h.as();
      await tx`select cms.cms_mapping_set_active(${RUN.label}, ${[qs[0]!.question_id]}, 'undo')`;
      await tx`select cms.cms_mapping_set_active('MAP-2099-01-01-gemini', null, 'whole run')`;
      await h.owner();
      expect(await active()).toEqual(['MAP-2099-01-01-gemini 4']);
      expect((await tx`select run_label from cms.cms_mapping_runs where is_active`).map((x) => x.run_label)).toEqual(['MAP-2099-01-01-gemini']);
      await h.as();
      await tx`select cms.cms_mapping_set_active(${RUN.label}, null, 'undo whole run')`;
      await h.owner();
      expect(await active()).toEqual([`${RUN.label} 4`]);
      expect(Number((await tx`select count(*) n from cms.cms_reviews where action = 'mapping_active' and target_id like 'MAP-2099%'`)[0]!.n)).toBe(4);
    });
  });
});

describe('grants (0081)', () => {
  it('loader and internals: cms_owner only; the screen actions (set_active, decide, edit): authenticated; nothing for anon, PUBLIC or cms_reader', async () => {
    const rows = await su`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth,
        has_function_privilege('cms_reader', p.oid, 'execute') as reader, has_function_privilege('cms_owner', p.oid, 'execute') as owner
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'cms' and p.proname like 'cms\\_mapping\\_%' order by 1`;
    expect(rows.map((r) => `${r.proname} ${r.anon ? 'anon' : '-'} ${r.auth ? 'auth' : '-'} ${r.reader ? 'reader' : '-'} ${r.owner ? 'owner' : '-'}`)).toEqual([
      'cms_mapping_decide - auth - owner', 'cms_mapping_edit - auth - owner', 'cms_mapping_flag_keep - auth - owner', 'cms_mapping_flags_resolve - - - owner',
      'cms_mapping_group_decided - - - owner', 'cms_mapping_link_state - - - owner', 'cms_mapping_load_batch - - - owner',
      'cms_mapping_merge_duplicates - - - owner', 'cms_mapping_micro_retired - - - owner', 'cms_mapping_primary_check - - - owner', 'cms_mapping_set_active - auth - owner']);
    const t = await su`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'cms' and c.relkind = 'r' and (c.relname like 'cms\\_%mapping%' or c.relname = 'cms_misconception_micro_matches') order by 1`;
    expect(t.map((x) => `${x.relname} ${x.relrowsecurity}`)).toEqual(['cms_mapping_proposals true', 'cms_mapping_review_flags true', 'cms_mapping_runs true', 'cms_misconception_micro_matches true',
      'cms_question_mapping_links true', 'cms_question_mappings true']);
  });
});

// ---------------------------------------------------------------- Part B: the Mapping tab's reads and screen actions
describe('Mapping tab reads (0081 Part B)', () => {
  it('overview: Claude vs Gemini per question (primary chip, secondaries in common of all, the active one); link rows name their targets', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      const p = plan(pk);
      // Gemini: q0 same primary, one of Claude's two secondaries; q1 another group of the same concept as primary
      const g0 = { ...p[0]!, links: [p[0]!.links[0]!, p[0]!.links[1]!] };
      const g1 = { ...p[1]!, links: [{ ...p[1]!.links[0]!, key: key('G3'), key_hash: hashOf('G3'), group_pk: pk.G3! }] };
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false }, questions: [g0, g1] });
      await h.as();
      const ov = await tx`select question_id, match_primary, sec_common, sec_total, active_model, review_status, c_decision, g_decision, c_primary_name, n_staged_links, concept_id
        from cms.cms_mapping_overview where question_id = any (${qs.map((q) => q.question_id)}) order by question_id`;
      const by = Object.fromEntries(ov.map((r) => [r.question_id, r]));
      expect(by[qs[0]!.question_id]).toMatchObject({ match_primary: 'same_micro', sec_common: 1, sec_total: 2, active_model: 'claude', review_status: 'to_review', c_primary_name: TEXT.G1[0], n_staged_links: 3 });
      expect(by[qs[1]!.question_id]).toMatchObject({ match_primary: 'same_concept', sec_common: 0, sec_total: 0 });
      expect(by[qs[3]!.question_id]).toMatchObject({ match_primary: 'none', c_decision: 'low_confidence', g_decision: null });
      // recorded-equal counts as the same: once G1 is accepted, a link straight to its MCR has the same identity as the group link
      const a1 = (await tx`select cms.cms_accept_discovery_group(${pk.G1!}, null) as r`)[0]!.r;
      const lr = await tx`select ident, target_name, target_type, target_concept_id, state, resolved_via from cms.cms_mapping_link_rows where question_id = ${qs[0]!.question_id} and run_label = ${RUN.label} order by position`;
      expect(lr[0]).toMatchObject({ ident: a1.micro_id, target_type: 'misconception', target_concept_id: concept, state: 'resolved', resolved_via: 'direct' });
      expect(lr[1]).toMatchObject({ ident: `g${pk.G2}`, target_name: TEXT.G2[0], state: 'staged' });
    });
  });

  it('question links = hand links + the ACTIVE run\'s resolved links (source column); per-MCR counts for the Tree', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false } });
      await h.as();
      const a1 = (await tx`select cms.cms_accept_discovery_group(${pk.G1!}, null) as r`)[0]!.r;
      const a2 = (await tx`select cms.cms_accept_discovery_group(${pk.G2!}, null) as r`)[0]!.r;
      const ql = await tx`select question_id, micro_id, role, source, run_label from cms.cms_question_micro_links where micro_id = any (${[a1.micro_id, a2.micro_id]}) order by question_id, role`;
      // only the active (Claude) run counts: q0 primary a1 + secondary a2, q1 primary a2
      expect(ql.map((x) => `${x.question_id === qs[0]!.question_id ? 'q0' : 'q1'} ${x.micro_id === a1.micro_id ? 'a1' : 'a2'} ${x.role} ${x.source} ${x.run_label}`))
        .toEqual([`q0 a1 primary mapping ${RUN.label}`, `q0 a2 secondary mapping ${RUN.label}`, `q1 a2 primary mapping ${RUN.label}`]);
      const c = await tx`select micro_id, n_primary, n_secondary, n_primary_mapping, n_secondary_mapping, n_primary_hand from cms.cms_micro_concept_link_counts where micro_id = any (${[a1.micro_id, a2.micro_id]}) order by micro_id`;
      expect(c.map((x) => [x.micro_id === a1.micro_id ? 'a1' : 'a2', x.n_primary, x.n_secondary, x.n_primary_mapping, x.n_secondary_mapping, x.n_primary_hand]).sort())
        .toEqual([['a1', 1, 0, 1, 0, 0], ['a2', 1, 1, 1, 1, 0]]);
      const hand = Number((await tx`select count(*) n from cms.cms_question_micro_links where source = 'hand'`)[0]!.n);
      expect(hand).toBe(Number((await tx`select count(*) n from cms.cms_question_micro_concepts`)[0]!.n));
    });
  });
});

describe('Mapping tab actions (cms_mapping_decide, cms_mapping_edit)', () => {
  it('decide: admin only; accept Gemini makes it active + accepted; low confidence cannot be accepted; needs another look; repeats are unchanged; one audit row per change', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false } });
      const [q0, q1, , q3] = qs.map((q) => q.question_id);
      await h.as('00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => sp`select cms.cms_mapping_decide(${sp.json([{ question_id: q0, action: 'accept', run: 'MAP-2099-01-01-gemini' }] as never)}, null)`, /Only the CMS admin/);
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_mapping_decide(${sp.json([{ question_id: q3, action: 'accept', run: RUN.label }] as never)}, null)`, /no primary micro-concept/);
      await fails(tx, (sp) => sp`select cms.cms_mapping_decide(${sp.json([{ question_id: q0, action: 'drop' }] as never)}, null)`, /Unknown mapping decision/);
      const r = (await tx`select cms.cms_mapping_decide(${tx.json([{ question_id: q0, action: 'accept', run: 'MAP-2099-01-01-gemini' }, { question_id: q1, action: 'look' }] as never)}, 'bulk') as r`)[0]!.r;
      expect(r).toEqual({ accepted: 1, needs_another_look: 1, unchanged: 0 });
      const again = (await tx`select cms.cms_mapping_decide(${tx.json([{ question_id: q0, action: 'accept', run: 'MAP-2099-01-01-gemini' }, { question_id: q1, action: 'look' }] as never)}, null) as r`)[0]!.r;
      expect(again).toEqual({ accepted: 0, needs_another_look: 0, unchanged: 2 });
      const ov = await tx`select question_id, active_model, review_status from cms.cms_mapping_overview where question_id = any (${[q0!, q1!]}) order by question_id`;
      expect(Object.fromEntries(ov.map((x) => [x.question_id, `${x.active_model} ${x.review_status}`]))).toEqual({ [q0!]: 'gemini accepted', [q1!]: 'claude needs_another_look' });
      await h.owner();
      const audit = await tx`select target_id, field_diff from cms.cms_reviews where action = 'mapping_review' and target_id like 'MAP-2099%' order by review_id`;
      expect(audit).toHaveLength(2);
      expect(audit[0]!.field_diff).toMatchObject({ decision: 'accept', active: { before: RUN.label, after: 'MAP-2099-01-01-gemini' }, review_status: { before: 'to_review', after: 'accepted' } });
    });
  });

  it('edit: exactly one primary, no duplicates; keeps / re-rates / removes (never deletes) / adds reviewer links; active + "changed"; audited before → after; the question is untouched', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      const q0 = qs[0]!.question_id;
      const qBefore = await tx`select md5(row(v.*)::text) h from cms.cms_question_versions v where question_id = ${q0} order by version_no`;
      const [mcr] = await tx`select micro_id from cms.cms_micro_concepts where status <> 'retired' order by micro_id limit 1`;
      const G = (g: number) => ({ kind: 'discovery_group', group_pk: g });
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_mapping_edit(${q0}, null, ${sp.json([{ role: 'secondary', association: 'high', target: G(pk.G1!) }] as never)}, null)`, /exactly one primary/);
      await fails(tx, (sp) => sp`select cms.cms_mapping_edit(${q0}, null, ${sp.json([{ role: 'primary', association: 'high', target: G(pk.G1!) }, { role: 'secondary', association: 'low', target: G(pk.G1!) }] as never)}, null)`, /only once/);
      await fails(tx, (sp) => sp`select cms.cms_mapping_edit(${q0}, null, ${sp.json([{ role: 'primary', association: 'top', target: G(pk.G1!) }] as never)}, null)`, /rating/);
      // new primary: an existing MCR; G1 becomes a high secondary; G2 re-rated high; G3 removed
      await tx`select cms.cms_mapping_edit(${q0}, null, ${tx.json([{ role: 'primary', association: 'high', target: { kind: 'micro', micro_id: mcr!.micro_id } },
        { role: 'secondary', association: 'high', target: G(pk.G2!) }, { role: 'secondary', association: 'high', target: G(pk.G1!) }] as never)}, 'looked at it')`;
      await h.owner();
      const all = await tx`select l.role, l.association, l.position, l.target_kind, l.micro_id, l.group_pk, l.state, l.source, l.removed_at is not null as removed
        from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) where m.question_id = ${q0} order by l.removed_at nulls first, l.position`;
      const live = all.filter((x) => !x.removed);
      expect(live.map((x) => `${x.position} ${x.role} ${x.association} ${x.micro_id ?? `g${Number(x.group_pk) === pk.G1 ? 1 : Number(x.group_pk) === pk.G2 ? 2 : 3}`} ${x.source} ${x.state}`)).toEqual([
        `0 primary high ${mcr!.micro_id} reviewer resolved`, '1 secondary high g2 model staged', '2 secondary high g1 reviewer staged']);
      // G1 changed role (old primary link removed, a reviewer link added); G3 removed; nothing deleted
      expect(all.filter((x) => x.removed).map((x) => `${x.role} g${Number(x.group_pk) === pk.G1 ? 1 : 3}`).sort()).toEqual(['primary g1', 'secondary g3']);
      const [m] = await tx`select review_status, is_active, review_note from cms.cms_question_mappings where question_id = ${q0}`;
      expect(m).toMatchObject({ review_status: 'changed', is_active: true, review_note: 'looked at it' });
      const [a] = await tx`select field_diff from cms.cms_reviews where action = 'mapping_edit' and target_id like ${'%' + q0} order by review_id desc limit 1`;
      expect((a!.field_diff.links.before as unknown[]).length).toBe(3);
      expect((a!.field_diff.links.after as { role: string }[]).map((x) => x.role)).toEqual(['primary', 'secondary', 'secondary']);
      expect(await tx`select md5(row(v.*)::text) h from cms.cms_question_versions v where question_id = ${q0} order by version_no`).toEqual(qBefore);
      // the deferred one-primary check holds at commit time
      await tx.unsafe('set constraints all immediate');
    });
  });
});

// ---------------------------------------------------------------- checkpoint 3 (Sambit 20 Dec 2026)
/** an existing live MCR and its current text hash (a micro target) */
async function anMcr(tx: Tx, not: string[] = []) {
  const [m] = await tx`select key as micro_id, text_hash from cms.cms_mapping_targets where target_kind = 'micro' and status <> 'retired' and not (key = any (${not})) order by key limit 1`;
  return m as { micro_id: string; text_hash: string };
}
/** an MCR in the fixture concept (accept-as-existing needs the same concept): G3 accepted, before any mapping links to G3 */
async function conceptMcr(tx: Tx, h: H, pk: Record<string, number>) {
  await h.as();
  const a = (await tx`select cms.cms_accept_discovery_group(${pk.G3!}, null) as r`)[0]!.r;
  await h.owner();
  const [m] = await tx`select key as micro_id, text_hash from cms.cms_mapping_targets where target_kind = 'micro' and key = ${a.micro_id}`;
  return m as { micro_id: string; text_hash: string };
}
const ml = (m: { micro_id: string; text_hash: string }, role: 'primary' | 'secondary', association: 'high' | 'medium' | 'low', position: number): PlanLink =>
  ({ role, association, position, target_kind: 'micro', micro_id: m.micro_id, key: m.micro_id, key_hash: m.text_hash, group_pk: null, proposal_id: null, target_batch_group: 1 });
const gl = (pk: Record<string, number>, gid: keyof typeof TEXT, role: 'primary' | 'secondary', association: 'high' | 'medium' | 'low', position: number): PlanLink =>
  ({ role, association, position, target_kind: 'discovery_group', micro_id: null, key: key(gid), key_hash: hashOf(gid), group_pk: pk[gid]!, proposal_id: null, target_batch_group: 1 });
const live = async (tx: Tx, qid: string, label = RUN.label) => (await tx`select l.role, l.association, coalesce(l.micro_id, l.discovery_key) as target, l.resolved_micro_id
  from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) join cms.cms_mapping_runs r using (run_id)
  where m.question_id = ${qid} and r.run_label = ${label} and l.removed_at is null order by l.position`).map((x) => `${x.role} ${x.association} ${x.target}`);

describe('the same MCR twice in one mapping is merged (Sambit 20 Dec 2026)', () => {
  it('a group accepted as an existing MCR the mapping already names: the primary is kept, of two secondaries the higher association (a tie: the earlier); the dropped link is removed, never deleted, one audit row each with its rating', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      const x = await conceptMcr(tx, h, pk);
      const p = plan(pk);
      await load(tx, pk, { questions: [
        { ...p[0]!, links: [ml(x, 'primary', 'high', 0), gl(pk, 'G4', 'secondary', 'medium', 1)] },                                    // primary X + G4
        { ...p[1]!, links: [gl(pk, 'G1', 'primary', 'high', 0), ml(x, 'secondary', 'low', 1), gl(pk, 'G4', 'secondary', 'high', 2)] },  // X low, G4 high
        { ...p[2]!, decision: 'own_concept', links: [gl(pk, 'G2', 'primary', 'high', 0), ml(x, 'secondary', 'medium', 1), gl(pk, 'G4', 'secondary', 'medium', 2)] }] }); // a tie
      const [q0, q1, q2] = qs.map((q) => q.question_id);
      await h.as();
      await tx`select cms.cms_accept_discovery_group_existing(${pk.G4!}, ${x.micro_id}, 'same skill')`;
      await h.owner();
      expect(await live(tx, q0!)).toEqual([`primary high ${x.micro_id}`]);
      expect(await live(tx, q1!)).toEqual([`primary high ${key('G1')}`, `secondary high ${key('G4')}`]);
      expect(await live(tx, q2!)).toEqual([`primary high ${key('G2')}`, `secondary medium ${x.micro_id}`]);
      const removed = await tx`select count(*)::int n from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) where m.question_id = any (${[q0!, q1!, q2!]}) and l.removed_at is not null and l.removed_by is not null`;
      expect(removed[0]!.n).toBe(3);
      const audit = await tx`select target_id, field_diff from cms.cms_reviews where action = 'mapping_merge' and target_id like 'MAP-2099%' order by review_id`;
      expect(audit.map((a) => [a.target_id.split(' · ')[1], a.field_diff.micro_id, a.field_diff.dropped.role, a.field_diff.dropped.association, a.field_diff.dropped.target, a.field_diff.kept.role, a.field_diff.kept.association]))
        .toEqual([[q0, x.micro_id, 'secondary', 'medium', key('G4'), 'primary', 'high'], [q1, x.micro_id, 'secondary', 'low', x.micro_id, 'secondary', 'high'],
          [q2, x.micro_id, 'secondary', 'medium', key('G4'), 'secondary', 'medium']]);
      const [res] = await tx`select field_diff from cms.cms_reviews where action = 'mapping_resolve' and target_id = ${'group ' + pk.G4} order by review_id desc limit 1`;
      expect(res!.field_diff.merged).toBe(3);
      await tx.unsafe('set constraints all immediate');
    });
  });

  it('at load: a link to a group already accepted as an MCR the mapping also names is merged (counter, flag, audit row)', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      const x = await conceptMcr(tx, h, pk);
      await h.as();
      await tx`select cms.cms_accept_discovery_group_existing(${pk.G4!}, ${x.micro_id}, 'same skill')`;
      await h.owner();
      const p = plan(pk);
      const r = await load(tx, pk, { questions: [{ ...p[0]!, links: [ml(x, 'primary', 'high', 0), gl(pk, 'G4', 'secondary', 'high', 1), gl(pk, 'G1', 'secondary', 'low', 2)] }] });
      expect(r).toMatchObject({ mappings_new: 1, links_new: 3, resolved: 2, staged: 1, merged: 1 });
      expect(await live(tx, qs[0]!.question_id)).toEqual([`primary high ${x.micro_id}`, `secondary low ${key('G1')}`]);
      const [m] = await tx`select flags from cms.cms_question_mappings where question_id = ${qs[0]!.question_id}`;
      expect(m!.flags).toContain('duplicate_mcr_merged');
      const [a] = await tx`select by_label, field_diff from cms.cms_reviews where action = 'mapping_merge' and target_id = ${RUN.label + ' · ' + qs[0]!.question_id}`;
      expect(a).toMatchObject({ by_label: 'test', field_diff: { dropped: { role: 'secondary', association: 'high', target: key('G4'), via: 'existing' } } });
    });
  });

  it('MQ005781 / MCR-0312 (the scratch case): G5 accepted, then G3 accepted as existing that MCR → each run keeps its primary and drops the duplicate secondary', async () => {
    const dir = join(homedir(), 'WitoScope/CMS-updates/2026-12-20-mapping-full');
    const [mapped] = await su`select count(*)::int n from cms.cms_question_mappings where question_id = 'MQ005781'`;
    const [grp] = await su`select count(*)::int n, count(*) filter (where status <> 'pending')::int as decided from cms.cms_discovery_groups where group_pk in (1340, 1342) and concept_id = 'G5-DEC-C10404'`;
    if (mapped!.n > 0 && grp!.decided === 2) {
      // a copy that already holds the case (cms_mapping_scratch after rebuild-scratch.sh): the merge happened and is audited
      const rows = await su`select r.model, l.role, l.group_pk::int as g from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) join cms.cms_mapping_runs r using (run_id)
        where m.question_id = 'MQ005781' and l.removed_at is null and l.resolved_micro_id is not null order by 1, l.position`;
      expect(rows.map((x) => `${x.model} ${x.role} ${x.g}`)).toEqual(['claude primary 1342', 'gemini primary 1340']);
      const a = await su`select field_diff -> 'dropped' ->> 'target' t from cms.cms_reviews where action = 'mapping_merge' and target_id like '% · MQ005781' order by review_id`;
      expect(a.map((x) => x.t)).toEqual(['G5-DEC-C10404/G3', 'G5-DEC-C10404/G5']);
      return;
    }
    // real since 21 Dec: MQ005781 is mapped and both groups are still pending, so the case is played on its own links;
    // otherwise its mappings are loaded from the mapping files on the Mac first
    if (grp!.n !== 2 || (mapped!.n === 0 && !existsSync(join(dir, 'loader/links-claude.json')))) return;   // the groups or the files are not here
    await rolledBack(async (tx, h) => {
      for (const model of mapped!.n > 0 ? [] : ['claude', 'gemini']) {
        const inp = readInput(dir, model, { modelName: model === 'claude' ? 'claude-sonnet-5-5' : 'gemini-3.8-flash' });
        const full = buildPlan(inp);
        const one = { questions: full.questions.filter((q) => q.question_id === 'MQ005781'), proposals: [] };
        await tx`select cms.cms_mapping_load_batch(${tx.json(payload(inp, one, { active: model === 'claude', importId: null, by: 'test', maxSecondary: 4 }) as never)})`;
      }
      await h.as();
      const a = (await tx`select cms.cms_accept_discovery_group(1342, null) as r`)[0]!.r;
      await tx`select cms.cms_accept_discovery_group_existing(1340, ${a.micro_id}, 'same skill as G5')`;
      await h.owner();
      const rows = await tx`select r.model, l.role, l.group_pk::int as g, l.resolved_micro_id, l.removed_at is not null as removed
        from cms.cms_question_mapping_links l join cms.cms_question_mappings m using (mapping_id) join cms.cms_mapping_runs r using (run_id)
        where m.question_id = 'MQ005781' and l.group_pk in (1340, 1342) order by 1, l.position`;
      expect(rows.map((x) => `${x.model} ${x.role} ${x.g} ${x.resolved_micro_id === a.micro_id ? 'MCR' : x.resolved_micro_id} ${x.removed ? 'removed' : 'live'}`)).toEqual([
        'claude primary 1342 MCR live', 'claude secondary 1340 MCR removed', 'gemini primary 1340 MCR live', 'gemini secondary 1342 MCR removed']);
      expect(Number((await tx`select count(*) n from cms.cms_reviews where action = 'mapping_merge' and target_id like '% · MQ005781'`)[0]!.n)).toBe(2);
      await tx.unsafe('set constraints all immediate');
    });
  });

  it('Edit refuses a micro-concept already linked to the question (an MCR, or a group accepted as it), with a clear message', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      const x = await conceptMcr(tx, h, pk);
      const p = plan(pk);
      await load(tx, pk, { questions: [{ ...p[0]!, links: [gl(pk, 'G4', 'primary', 'high', 0), gl(pk, 'G1', 'secondary', 'medium', 1)] }] });
      const q0 = qs[0]!.question_id;
      await h.as();
      await tx`select cms.cms_accept_discovery_group_existing(${pk.G4!}, ${x.micro_id}, 'same skill')`;
      const a1 = (await tx`select cms.cms_accept_discovery_group(${pk.G1!}, null) as r`)[0]!.r;
      const G = (g: number) => ({ kind: 'discovery_group', group_pk: g });
      const M = (m: string) => ({ kind: 'micro', micro_id: m });
      await fails(tx, (sp) => sp`select cms.cms_mapping_edit(${q0}, null, ${sp.json([{ role: 'primary', association: 'high', target: G(pk.G4!) },
        { role: 'secondary', association: 'medium', target: G(pk.G1!) }, { role: 'secondary', association: 'low', target: M(x.micro_id) }] as never)}, null)`,
        new RegExp(`${x.micro_id} is already linked to this question as the primary\\. A micro-concept can be linked only once`));
      await fails(tx, (sp) => sp`select cms.cms_mapping_edit(${q0}, null, ${sp.json([{ role: 'primary', association: 'high', target: M(a1.micro_id) },
        { role: 'secondary', association: 'medium', target: G(pk.G1!) }] as never)}, null)`, new RegExp(`${a1.micro_id} is already linked to this question as the primary`));
      await fails(tx, (sp) => sp`select cms.cms_mapping_edit(${q0}, null, ${sp.json([{ role: 'primary', association: 'high', target: G(pk.G4!) },
        { role: 'secondary', association: 'medium', target: G(pk.G1!) }, { role: 'secondary', association: 'low', target: M(a1.micro_id) }] as never)}, null)`,
        new RegExp(`${a1.micro_id} is already linked to this question as the secondary`));
      // nothing was written by the refused edits; a clean edit still saves
      await tx`select cms.cms_mapping_edit(${q0}, null, ${tx.json([{ role: 'primary', association: 'high', target: G(pk.G4!) }, { role: 'secondary', association: 'high', target: G(pk.G1!) }] as never)}, 'ok')`;
      await h.owner();
      expect(await live(tx, q0)).toEqual([`primary high ${key('G4')}`, `secondary high ${key('G1')}`]);
      expect(Number((await tx`select count(*) n from cms.cms_reviews where action = 'mapping_edit' and target_id = ${RUN.label + ' · ' + q0}`)[0]!.n)).toBe(1);
    });
  });
});

describe('Accept Gemini when Claude is low confidence (Sambit 20 Dec 2026)', () => {
  it('Claude\'s mapping cannot be accepted as it is (no primary); Gemini\'s can, whenever it has a primary', async () => {
    await rolledBack(async (tx, h) => {
      const pk = await groups(tx);
      await load(tx, pk);
      const p = plan(pk);
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false },
        questions: [{ ...p[3]!, decision: 'own_concept', confidence: 'medium', tentative: null, links: [gl(pk, 'G1', 'primary', 'high', 0), gl(pk, 'G3', 'secondary', 'low', 1)] }] });
      const q3 = qs[3]!.question_id;
      await h.as();
      await fails(tx, (sp) => sp`select cms.cms_mapping_decide(${sp.json([{ question_id: q3, action: 'accept', run: RUN.label }] as never)}, null)`, /no primary micro-concept .* edit it/);
      const r = (await tx`select cms.cms_mapping_decide(${tx.json([{ question_id: q3, action: 'accept', run: 'MAP-2099-01-01-gemini' }] as never)}, 'Gemini has a primary') as r`)[0]!.r;
      expect(r).toEqual({ accepted: 1, needs_another_look: 0, unchanged: 0 });
      const [ov] = await tx`select active_model, review_status, c_decision, g_decision from cms.cms_mapping_overview where question_id = ${q3}`;
      expect(ov).toMatchObject({ active_model: 'gemini', review_status: 'accepted', c_decision: 'low_confidence', g_decision: 'own_concept' });
    });
  });
});

describe('model id set by hand (--model-name, Sambit 20 Dec 2026)', () => {
  it('stored with its source; a run without one gets it once (audited); a different one is refused', async () => {
    await rolledBack(async (tx) => {
      const pk = await groups(tx);
      await load(tx, pk, { run: { model_name: 'claude-sonnet-5-5', model_name_source: 'by_hand' } as never });
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false, model_name: null } as never });
      const runs = async () => (await tx`select run_label, model_name, model_name_source from cms.cms_mapping_runs where run_label like 'MAP-2099%' order by 1`)
        .map((x) => `${x.run_label} ${x.model_name} ${x.model_name_source}`);
      expect(await runs()).toEqual([`${RUN.label} claude-sonnet-5-5 by_hand`, 'MAP-2099-01-01-gemini null null']);
      const r = await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false, model_name: 'gemini-3.8-flash', model_name_source: 'by_hand' } as never });
      expect(r).toMatchObject({ mappings_new: 0, mappings_existing: 4 });
      expect(await runs()).toEqual([`${RUN.label} claude-sonnet-5-5 by_hand`, 'MAP-2099-01-01-gemini gemini-3.8-flash by_hand']);
      const [a] = await tx`select reason, field_diff from cms.cms_reviews where action = 'mapping_load' and target_id = 'MAP-2099-01-01-gemini'`;
      expect(a).toMatchObject({ reason: 'model id set (by hand)', field_diff: { model_name: { before: null, after: 'gemini-3.8-flash' }, model_name_source: 'by_hand' } });
      await fails(tx, (sp) => load(sp, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false, model_name: 'gemini-other', model_name_source: 'by_hand' } as never }),
        /has model id gemini-3\.8-flash \(by_hand\); the load gives gemini-other/);
      // the dry run's world reports the stored id
      const w = await loadWorld(tx, { runLabel: 'MAP-2099-01-01-gemini', model: 'gemini', prompt: 'v2', librarySnapshot: { file: 'lib.json', sha256: 'a'.repeat(64) },
        questionSnapshot: { file: 'q.json', sha256: 'b'.repeat(64) }, snapshotVersion: {} }, [], false);
      expect(w).toMatchObject({ runExists: true, runModelName: 'gemini-3.8-flash' });
    });
  });
});

describe('Tree counts: hand + the active mapping run; staged links shown as waiting (Sambit 20 Dec 2026)', () => {
  it('with no mapping the combined views equal the 0071 hand counts; resolved mapping links add to them; staged links on a pending group equal to an MCR (or of the concept) count as waiting', async () => {
    await rolledBack(async (tx, h) => {
      const [diff] = await tx`select count(*)::int n from cms.cms_micro_concept_tree_stats t join cms.cms_micro_concept_stats s using (micro_id)
        where ((t.n_primary, t.n_secondary, t.n_simple, t.n_medium, t.n_complex, t.n_achiever, t.n_band_total) is distinct from (s.n_primary, s.n_secondary, s.n_simple, s.n_medium, s.n_complex, s.n_achiever, s.n_band_total)
           or t.n_primary_hand <> s.n_primary or t.n_secondary_hand <> s.n_secondary)
          and t.n_primary_mapping + t.n_secondary_mapping = 0`;   // every MCR without mapping links (all of them on a copy with no mapping)
      expect(diff!.n).toBe(0);
      const [cdiff] = await tx`select count(*)::int n from cms.cms_micro_concept_tree_concepts t join cms.cms_micro_concept_concepts c using (concept_id)
        where (t.n_questions, t.n_primary_questions, t.n_questions_hand) is distinct from (c.n_questions, c.n_primary_questions, c.n_questions) and t.n_questions_mapping = 0`;
      expect(cdiff!.n).toBe(0);
      const pk = await groups(tx);
      const x = await anMcr(tx);
      const before = (await tx`select * from cms.cms_micro_concept_tree_stats where micro_id = ${x.micro_id}`)[0]!;
      const cBefore = (await tx`select n_questions, n_questions_mapping, n_waiting, n_waiting_primary from cms.cms_micro_concept_tree_concepts where concept_id = ${concept}`)[0];
      await load(tx, pk);                                                                                    // q0 G1 + G2 + G3, q1 G2, q2 proposal, q3 low
      await load(tx, pk, { run: { label: 'MAP-2099-01-01-gemini', model: 'gemini', active: false } });     // inactive: never counted
      await tx`update cms.cms_discovery_groups set existing_match_micro_id = ${x.micro_id} where group_pk = ${pk.G2!}`;   // G2 recorded as equal to X
      await h.as();
      const a1 = (await tx`select cms.cms_accept_discovery_group(${pk.G1!}, null) as r`)[0]!.r;
      await h.owner();
      const t = (await tx`select * from cms.cms_micro_concept_tree_stats where micro_id = ${a1.micro_id}`)[0]!;
      const [band] = await tx`select case when v.tier in ('Achiever', 'Super Achiever') then 'Achiever' else v.math_difficulty end as b
        from cms.cms_questions q join cms.cms_question_versions v on v.question_id = q.question_id and v.version_no = q.current_version where q.question_id = ${qs[0]!.question_id}`;
      expect(t).toMatchObject({ n_primary: 1, n_secondary: 0, n_primary_hand: 0, n_primary_mapping: 1, n_secondary_mapping: 0, n_band_total: band!.b ? 1 : 0 });
      const w = (await tx`select * from cms.cms_micro_concept_tree_stats where micro_id = ${x.micro_id}`)[0]!;
      expect([w.n_primary, w.n_secondary, w.n_primary_waiting, w.n_secondary_waiting]).toEqual([before.n_primary, before.n_secondary, 1, 1]);   // q1 primary G2, q0 secondary G2
      const c = (await tx`select n_questions, n_questions_mapping, n_waiting, n_waiting_primary from cms.cms_micro_concept_tree_concepts where concept_id = ${concept}`)[0]!;
      // concept: q0 now linked through a1; waiting: q0 (G2, G3), q1 (G2), q2 (its proposal's pending group) — 2 of them as primary (q1, q2)
      expect(c).toMatchObject({ n_questions: (cBefore?.n_questions ?? 0) + 1, n_questions_mapping: 1, n_waiting: 3, n_waiting_primary: 2 });
    });
  });
});

describe('review flags: cross-group re-map, primary changed (Sambit 21 Dec 2026)', () => {
  const GEM = 'MAP-2099-01-01-gemini';
  const flag = (qid: string, by: string, lookFirst: string[] = []) => ({ question_id: qid, reason: 'xgroup_primary_changed', reason_text: 'cross-group re-map: primary changed',
    changed_by: by, look_first: lookFirst.length > 0, look_first_models: lookFirst,
    detail: { own_concept: concept, listed_other_group: ['X'], claude: { r1_primary: 'OLD-1', r2_primary: key('G1'), r1_display: 'OLD-1', r2_display: key('G1'), changed: true } } });
  async function loadFlags(tx: Tx, pk: Record<string, number>, flags: unknown[], label = RUN.label, model = 'claude', active = true) {
    const prop = { ...PROP, home_concept_id: concept, questions: [qs[2]!.question_id] };
    const p = { run: { ...RUN, label, model, active }, import_id: null, by: 'test', max_secondary: 4, proposals: [prop], questions: plan(pk),
      review_flags: flags, review_flags_source: { file: 'flags.json', sha256: 'c'.repeat(64) } };
    return (await tx`select cms.cms_mapping_load_batch(${tx.json(p as never)}) as r`)[0]!.r as Record<string, number>;
  }

  it('the loader stores flags keyed by question (add-only, audited); they show on the overview for the question, whichever run; nothing else changes', async () => {
    await rolledBack(async (tx) => {
      // the database's own flags, mappings and audit rows (real has them since 21 Dec) are left out: only this test's are read
      const ids = qs.map((q) => q.question_id), m0 = Number((await tx`select coalesce(max(review_id), 0)::bigint as m from cms.cms_reviews`)[0]!.m);
      const pk = await groups(tx);
      const [q0, q1] = qs.map((q) => q.question_id);
      const r = await loadFlags(tx, pk, [flag(q0!, 'both', ['claude']), flag(q1!, 'gemini')]);
      expect(r).toMatchObject({ flags_new: 2, flags_existing: 0, mappings_new: 4 });
      const r2 = await loadFlags(tx, pk, [flag(q0!, 'both', ['claude']), flag(q1!, 'gemini')], GEM, 'gemini', false);
      expect(r2).toMatchObject({ flags_new: 0, flags_existing: 2, mappings_new: 4 });
      const f = await tx`select question_id, status, changed_by, look_first, look_first_models, source ->> 'file' as file from cms.cms_mapping_review_flags where question_id = any (${ids}) order by question_id`;
      expect(f.map((x) => `${x.question_id} ${x.status} ${x.changed_by} ${x.look_first} ${x.look_first_models.join('+')} ${x.file}`))
        .toEqual([`${q0} open both true claude flags.json`, `${q1} open gemini false  flags.json`]);
      const ov = await tx`select question_id, flag_status, flag_reason_text, flag_look_first, flag_changed_by, flag_detail -> 'claude' ->> 'r1_primary' as r1, review_status, c_run, g_run
        from cms.cms_mapping_overview where question_id = any (${[q0!, q1!]}) order by question_id`;
      expect(ov[0]).toMatchObject({ flag_status: 'open', flag_reason_text: 'cross-group re-map: primary changed', flag_look_first: true, flag_changed_by: 'both', r1: 'OLD-1',
        review_status: 'to_review', c_run: RUN.label, g_run: GEM });
      expect(ov[1]).toMatchObject({ flag_status: 'open', flag_look_first: false });
      expect((await tx`select count(*)::int as n from cms.cms_reviews where review_id > ${m0} and action = 'mapping_flag' and target_table = 'cms_mapping_review_flags'`)[0]!.n).toBe(2);
      // a flag never changes a mapping: the loaded mappings are the plain to_review rows
      expect((await tx`select count(*)::int as n from cms.cms_question_mappings where question_id = any (${ids}) and review_status <> 'to_review'`)[0]!.n).toBe(0);
      await fails(tx, (sp) => sp`insert into cms.cms_mapping_review_flags (question_id, reason, reason_text, changed_by, detail) values (${q0!}, 'other', 'x', 'claude', '{}')`, /check/);
    });
  });

  it('resolved (audited) when Sambit decides: accept Claude / Gemini, edit, or "Looks fine, keep" (mappings unchanged); "needs another look" leaves it open; admin only', async () => {
    await rolledBack(async (tx, h) => {
      const ids = qs.map((q) => q.question_id), m0 = Number((await tx`select coalesce(max(review_id), 0)::bigint as m from cms.cms_reviews`)[0]!.m);   // this test's rows only
      const pk = await groups(tx);
      const [q0, q1, q2, q3] = qs.map((q) => q.question_id);
      await loadFlags(tx, pk, [flag(q0!, 'claude'), flag(q1!, 'both'), flag(q2!, 'gemini'), flag(q3!, 'claude', ['claude'])]);
      await loadFlags(tx, pk, [], GEM, 'gemini', false);
      await h.as('00000000-0000-0000-0000-000000000001');
      await fails(tx, (sp) => sp`select cms.cms_mapping_flag_keep(${[q0!]}, null)`, /Only the CMS admin/);
      await h.as();
      // needs another look: not a decision, the flag stays open
      await tx`select cms.cms_mapping_decide(${tx.json([{ question_id: q0, action: 'look' }] as never)}, null)`;
      expect((await tx`select status from cms.cms_mapping_review_flags where question_id = ${q0!}`)[0]!.status).toBe('open');
      // accept Gemini (q0), edit (q1), keep (q2); q3 low confidence: accepting Claude is refused and leaves the flag open
      await tx`select cms.cms_mapping_decide(${tx.json([{ question_id: q0, action: 'accept', run: GEM }] as never)}, 'gemini fits')`;
      await tx`select cms.cms_mapping_edit(${q1!}, ${RUN.label}, ${tx.json([{ role: 'primary', association: 'high', target: { kind: 'discovery_group', group_pk: pk.G3 } }] as never)}, null)`;
      const before = await tx`select mapping_id, is_active, review_status from cms.cms_question_mappings where question_id = ${q2!} order by mapping_id`;
      const k = (await tx`select cms.cms_mapping_flag_keep(${[q2!, 'MQ-NOT-FLAGGED']}, null) as r`)[0]!.r;
      expect(k).toEqual({ resolved: 1, no_open_flag: 1 });
      expect(await tx`select mapping_id, is_active, review_status from cms.cms_question_mappings where question_id = ${q2!} order by mapping_id`).toEqual(before);
      await fails(tx, (sp) => sp`select cms.cms_mapping_decide(${sp.json([{ question_id: q3, action: 'accept', run: RUN.label }] as never)}, null)`, /no primary micro-concept/);
      await h.owner();
      const f = await tx`select question_id, status, resolved_how, resolved_run, resolved_note, resolved_by::text as by from cms.cms_mapping_review_flags where question_id = any (${ids}) order by question_id`;
      expect(f.map((x) => `${x.question_id} ${x.status} ${x.resolved_how ?? '-'} ${x.resolved_run ?? '-'}`)).toEqual([
        `${q0} resolved accept_gemini ${GEM}`, `${q1} resolved edit ${RUN.label}`, `${q2} resolved keep ${RUN.label}`, `${q3} open - -`]);
      expect(f[0]!.resolved_note).toBe('gemini fits');
      expect(f[0]!.by).toBe(adminId);
      const audit = await tx`select target_id, field_diff from cms.cms_reviews where review_id > ${m0} and action = 'mapping_flag' and field_diff ? 'how' order by review_id`;
      expect(audit.map((a) => `${a.target_id} ${a.field_diff.how} ${a.field_diff.status.before}→${a.field_diff.status.after}`)).toEqual([
        `${q0} accept_gemini open→resolved`, `${q1} edit open→resolved`, `${q2} keep open→resolved`]);
      // deciding again resolves nothing more (no second audit row)
      await h.as();
      await tx`select cms.cms_mapping_decide(${tx.json([{ question_id: q0, action: 'accept', run: GEM }] as never)}, null)`;
      await h.owner();
      expect((await tx`select count(*)::int as n from cms.cms_reviews where review_id > ${m0} and action = 'mapping_flag' and field_diff ? 'how'`)[0]!.n).toBe(3);
      const ov = await tx`select question_id, flag_status, flag_resolved_how from cms.cms_mapping_overview where question_id = any (${[q0!, q3!]}) order by question_id`;
      expect(ov.map((x) => `${x.flag_status} ${x.flag_resolved_how ?? '-'}`)).toEqual(['resolved accept_gemini', 'open -']);
    });
  });
});
