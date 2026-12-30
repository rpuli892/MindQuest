import type { Category, Question } from '../types'

export const questions: Question[] = [
  {
    id: 'math-001', category: 'Math', subcategory: 'Number patterns', difficulty: 'Challenger',
    estimatedSeconds: 45, skill: 'Pattern reasoning', text: 'What number comes next: 3, 6, 12, 24, ___?',
    type: 'multiple-choice', options: ['30', '36', '48', '54'], answer: '48',
    explanation: 'Each number doubles: ×2. The last step is 24 × 2 = 48.',
    hint: 'Compare each number with the one before it.'
  },
  {
    id: 'math-002', category: 'Math', subcategory: 'Multi-step reasoning', difficulty: 'Master',
    estimatedSeconds: 75, skill: 'Mental mathematics', text: 'A mystery number is doubled, then 8 is added. The result is 30. What is the mystery number?',
    type: 'text', answer: '11',
    explanation: 'Work backwards: 30 − 8 = 22, then 22 ÷ 2 = 11.',
    hint: 'Undo the final operation first.'
  },
  {
    id: 'logic-001', category: 'Logic', subcategory: 'Deductive reasoning', difficulty: 'Challenger',
    estimatedSeconds: 60, skill: 'Elimination', text: 'Lena is taller than Maya. Maya is taller than Zoe. Which statement must be true?',
    type: 'multiple-choice', options: ['Zoe is taller than Lena', 'Lena is taller than Zoe', 'Maya is the tallest', 'They are all equal'], answer: 'Lena is taller than Zoe',
    explanation: 'The chain Lena > Maya > Zoe means Lena must be taller than Zoe.',
    hint: 'Draw three names in height order.'
  },
  {
    id: 'logic-002', category: 'Logic', subcategory: 'Odd one out', difficulty: 'Explorer',
    estimatedSeconds: 40, skill: 'Classification', text: 'Which number does not belong: 16, 25, 36, 49, 55?',
    type: 'multiple-choice', options: ['16', '25', '49', '55'], answer: '55',
    explanation: '16, 25, 36 and 49 are perfect squares (4², 5², 6², 7²). 55 is not.',
    hint: 'Check whether each number can be made by multiplying a whole number by itself.'
  },
  {
    id: 'visual-001', category: 'Visual', subcategory: 'Shape sequences', difficulty: 'Explorer',
    estimatedSeconds: 50, skill: 'Visual pattern recognition', text: 'In the sequence ●, ■, ▲, ●, ■, ▲, what shape comes next?',
    type: 'multiple-choice', options: ['●', '■', '▲', '◆'], answer: '●',
    explanation: 'The shapes repeat in groups of three: circle, square, triangle.',
    hint: 'Look for the shortest repeating group.'
  },
  {
    id: 'puzzle-001', category: 'Puzzle', subcategory: 'Lateral thinking', difficulty: 'Master',
    estimatedSeconds: 90, skill: 'Creative reasoning', text: 'A basket has 5 apples. If 5 children share them equally, but each child receives one whole apple and one apple remains in the basket, how is this possible?',
    type: 'text', answer: 'the last child takes the basket',
    explanation: 'The fifth child takes the basket with the fifth apple still inside it.',
    hint: 'The question says one apple remains in the basket.'
  },
  {
    id: 'memory-001', category: 'Memory', subcategory: 'Sequence recall', difficulty: 'Challenger',
    estimatedSeconds: 50, skill: 'Working memory', text: 'Remember this sequence: 8, 3, 6, 1. What was the third number?',
    type: 'numeric', answer: '6',
    explanation: 'The sequence was 8, 3, 6, 1, so the third number was 6.',
    hint: 'Say the sequence quietly to yourself and count along.'
  },
  {
    id: 'memory-002', category: 'Memory', subcategory: 'Observation', difficulty: 'Master',
    estimatedSeconds: 55, skill: 'Observation memory', text: 'A red kite, a blue cup, and a green book were on a table. What color was the cup?',
    type: 'text', answer: 'blue',
    explanation: 'The cup was blue.',
    hint: 'Picture the three objects in your mind.'
  }
]

export const categoryMeta: Record<Category, { icon: string; color: string; subtitle: string }> = {
  Math: { icon: '∑', color: 'mint', subtitle: 'Patterns & numbers' },
  Logic: { icon: '◇', color: 'purple', subtitle: 'Reason & deduce' },
  Visual: { icon: '◉', color: 'blue', subtitle: 'See & transform' },
  Puzzle: { icon: '✦', color: 'orange', subtitle: 'Solve mysteries' },
  Memory: { icon: '◎', color: 'pink', subtitle: 'Recall & observe' }
}
