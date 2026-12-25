// English micro-concepts + passage support (0086): the migration's re-created bodies and the file-side rules.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REDERIVED_0086 } from './lib/english-micro-rederive.ts';
import { MIGRATIONS, objectText, rederive } from './lib/passage-rederive.ts';
import { rollbackSql } from './lib/english-micro-rollback.ts';

const M0086 = '0086_english_micro_concepts.sql';

describe('0086 re-created bodies', () => {
  it('each is its previous migration text with only the planned substitutions', () => {
    for (const [file, name, subs] of REDERIVED_0086) {
      const want = rederive(file, name, subs).replace(/^create view/i, 'create or replace view');
      expect(objectText(M0086, name), name).toBe(want);
    }
  });
  it('no migration between the source and 0086 re-created them (the source text is the live body)', () => {
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
    for (const [file, name] of REDERIVED_0086) {
      const between = files.filter((f) => f > file && f < M0086);
      for (const f of between) {
        const t = readFileSync(join(MIGRATIONS, f), 'utf8');
        expect(new RegExp(`create (or replace )?(function|view) cms\\.${name}\\b`, 'i').test(t), `${name} re-created in ${f}`).toBe(false);
      }
    }
  });
  it('touches only English option checks: the Math, Science and generic writers keep lower(btrim(...))', () => {
    const t = readFileSync(join(MIGRATIONS, M0086), 'utf8');
    for (const name of ['cms_gen_write_item', 'cms_gen_write_item_math']) expect(t.includes(`function cms.${name}(`), name).toBe(false);
    expect(t.match(/count\(distinct lower\(btrim/g) ?? []).toHaveLength(0);
  });
});

describe('rollback-0086.sql', () => {
  it('is the generated file: the earlier bodies of every re-created object, views dropped and granted again', () => {
    const t = readFileSync(join(MIGRATIONS, '..', '..', 'scripts', 'sql', 'rollback-0086.sql'), 'utf8');
    expect(t).toBe(rollbackSql());
    for (const [file, name] of REDERIVED_0086) expect(t.includes(objectText(file, name).replace(/^create function/i, 'create or replace function')), name).toBe(true);
    for (const v of ['cms_passage_list', 'cms_passage_question_list', 'cms_passage_ready_questions']) {
      expect(t.includes(`drop view cms.${v};`)).toBe(true);
      expect(t.includes(`grant select on cms.${v} to authenticated;`)).toBe(true);
    }
  });
});
