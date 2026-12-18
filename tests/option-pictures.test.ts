// 18 Dec 2026 (Sambit): option_pictures {A..D} from the record prompts reaches the CMS and survives a question edit.
import { describe, expect, it } from 'vitest';
import { cleanOptionPictures, withOptionPictures } from '../shared/option-pictures.ts';
import { storedObjects, type RecordRow, type RecordsFile } from '../scripts/lib/discovery-records.ts';
import { recordDescriptions } from '../scripts/lib/images.ts';
import { normQ, type GroupQuestion } from '../web/src/discoveryLogic.ts';

const OPTS = { A: '1/4', B: '2/4', C: '3/4', D: '4/4' };
const OP = { A: ' 1 of 4 parts shaded ', B: '2 of 4 parts shaded', C: '3 of 4 parts shaded', D: '4 of 4 parts shaded' };

describe('option_pictures', () => {
  it('is cleaned: A..D only, options that exist, non-empty text', () => {
    expect(cleanOptionPictures({ ...OP, E: 'x', F: 3 }, OPTS)).toEqual({ A: '1 of 4 parts shaded', B: '2 of 4 parts shaded', C: '3 of 4 parts shaded', D: '4 of 4 parts shaded' });
    expect(cleanOptionPictures({ A: '', B: 'b' }, { A: '1' })).toEqual({});
    expect(cleanOptionPictures(null, OPTS)).toEqual({});
    expect(withOptionPictures({}, OPTS)).toEqual({});
  });
  it('the records loader keeps it in the stored question; a question without it keeps its old shape', () => {
    const q = { stem: 'Which shows 3/4?', options: OPTS, correct: 'C', wrong_tags: { A: 'a', B: 'b', D: 'd' }, needs_picture: true, picture_description: '', option_pictures: OP };
    const r: RecordRow = { group_pk: 7, group_id: 'G1', concept_id: 'X', kind: 'micro_concept', final: { name: 'n', statement: 's', example: 'e' }, question: q };
    const d = { run_id: 'R', status: 'ok', prompts: { record: { version: 'v2.1', sha256: 'a'.repeat(64) }, trap: undefined }, model: 'm', records: [r] } as RecordsFile;
    expect(storedObjects(r, d).question.option_pictures).toEqual(cleanOptionPictures(OP, OPTS));
    const { option_pictures: _drop, ...plain } = q;
    expect(storedObjects({ ...r, question: plain }, d).question).not.toHaveProperty('option_pictures');
    // and images:plan / images:seed read them as the option slots' descriptions
    expect(recordDescriptions(storedObjects(r, d).question as never).options).toEqual(cleanOptionPictures(OP, OPTS));
  });
  it('a question edit on the Discovery screen keeps them (normQ)', () => {
    const q: GroupQuestion = { stem: 'Which shows 3/4?', options: OPTS, correct: 'C', wrong_tags: { A: 'a', B: 'b', D: 'd' }, needs_picture: true, picture_description: '', option_pictures: OP };
    expect(normQ(q).option_pictures).toEqual(cleanOptionPictures(OP, OPTS));
    expect(normQ({ ...q, option_pictures: undefined })).not.toHaveProperty('option_pictures');
  });
});
