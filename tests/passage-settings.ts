// The passage settings the passage tests were written against: the defaults of 0064 (Sambit, 10 Dec 2026). Real has its
// own values since (e.g. Class 1 prose 40–100 words, 1–10 questions), so each test sets these inside its rolled-back
// transaction, as cms_owner / superuser, before it switches to the admin.
import type postgres from 'postgres';

export const PASSAGE_WORD_LIMITS = { IN: {
  default: { 1: [40, 60], 2: [60, 100], 3: [100, 150], 4: [150, 200], 5: [200, 250], 6: [200, 300] },
  poem: { 1: [20, 60], 2: [30, 100], 3: [40, 150], 4: [60, 200], 5: [60, 250], 6: [80, 350] } } };
export const PASSAGE_QUESTION_COUNTS = { IN: { 1: [2, 3], 2: [2, 3], 3: [3, 5], 4: [3, 5], 5: [3, 5], 6: [3, 5] } };

export async function passageTestSettings(tx: postgres.TransactionSql) {
  await tx`update cms.cms_config set value = ${tx.json(PASSAGE_WORD_LIMITS as never)} where key = 'passage_word_limits'`;
  await tx`update cms.cms_config set value = ${tx.json(PASSAGE_QUESTION_COUNTS as never)} where key = 'passage_question_counts'`;
}
