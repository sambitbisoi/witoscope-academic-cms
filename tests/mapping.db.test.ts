// Question → micro-concept mapping (0081): loader function, one-primary rule, staged links and their resolution, proposals in
// Discovery, the active-run switch, grants. Local DB (LOCAL_CMS_DB may name a private copy); every test is ONE rolled-back
// transaction. Made-up discovery groups (our own text) on an existing Math concept; existing Math questions are only referenced.
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dryRun, loadWorld, type PlanQuestion, textHash } from '../scripts/lib/mapping.ts';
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
      const [p] = await tx`select group_pk from cms.cms_mapping_proposals where proposal_id = 'G1-P01'`;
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
      'cms_mapping_decide - auth - owner', 'cms_mapping_edit - auth - owner',
      'cms_mapping_group_decided - - - owner', 'cms_mapping_link_state - - - owner', 'cms_mapping_load_batch - - - owner',
      'cms_mapping_micro_retired - - - owner', 'cms_mapping_primary_check - - - owner', 'cms_mapping_set_active - auth - owner']);
    const t = await su`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'cms' and c.relkind = 'r' and (c.relname like 'cms\\_%mapping%' or c.relname = 'cms_misconception_micro_matches') order by 1`;
    expect(t.map((x) => `${x.relname} ${x.relrowsecurity}`)).toEqual(['cms_mapping_proposals true', 'cms_mapping_runs true', 'cms_misconception_micro_matches true',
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
