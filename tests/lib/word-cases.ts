// Passage model PR 1: word-count cases shared by the unit test and the SQL = TypeScript DB test.
export const WORD_CASES: [string, number][] = [
  ['', 0],
  ['Ravi planted a mango tree.', 5],
  ["Don't stop; it's a well-known half-term trick.", 7],
  ['Line one\nline two\n\nNew stanza here', 7],
  ['We went ___ the market and (1) bought rice.', 7],
  ['# The Lost Kite\nIt flew **very** high.', 7],
  ['— “Hello!” — she said … 3 times', 5],
  ['Price: ₹20, 15.5 kg, 9:30 am', 6],
  ['café naïve résumé', 3],
  ['  spaces\t\tand\ttabs  ', 3],
  ['(12) a ( b ) c', 3],
  ['____ ___ __', 0],
];
