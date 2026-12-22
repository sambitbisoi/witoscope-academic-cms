// Build phase 1 (22 Dec 2026): where a generated draft is saved. Generate similar saves a clone through cms_save_clone (the same
// save as cms_apply_save, plus lineage: parent, how made = AI clone, the parent's origin / book class / page, its twin group) and
// keeps the parent's book references. MATH ONLY (Sambit, 22 Dec 2026): a Science or English clone, and Fill a typical set, save
// through cms_apply_save exactly as before 0082, with no book reference and no lineage.
import type { Question } from '../../shared/types';

export interface SaveCtx { mode: 'similar' | 'fill'; subject: string; sourceId: string | null; source: Pick<Question, 'source_refs'> | null }
export function saveRoute(ctx: SaveCtx): { fn: 'cms_save_clone' | 'cms_apply_save'; args: Record<string, unknown>; sourceRefs: { ref_id: string; relation: string }[] } {
  if (ctx.mode === 'similar' && ctx.sourceId && ctx.subject === 'math') {
    return { fn: 'cms_save_clone', args: { p_parent: ctx.sourceId }, sourceRefs: (ctx.source?.source_refs ?? []).map((r) => ({ ref_id: r.ref_id, relation: r.relation })) };
  }
  return { fn: 'cms_apply_save', args: {}, sourceRefs: [] };
}
