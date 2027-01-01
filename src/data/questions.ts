import type { Category } from '../types'

export const categoryMeta: Record<Category, { icon: string; color: string; subtitle: string }> = {
  Math: { icon: '∑', color: 'mint', subtitle: 'Patterns & numbers' },
  Logic: { icon: '◇', color: 'purple', subtitle: 'Reason & deduce' },
  Visual: { icon: '◉', color: 'blue', subtitle: 'See & transform' },
  Puzzle: { icon: '✦', color: 'orange', subtitle: 'Solve mysteries' },
  Memory: { icon: '◎', color: 'pink', subtitle: 'Recall & observe' }
}
