export type Category = 'Math' | 'Logic' | 'Visual' | 'Puzzle' | 'Memory'
export type Difficulty = 'Explorer' | 'Challenger' | 'Master' | 'Genius'
export type QuestionType = 'multiple-choice' | 'numeric' | 'text' | 'true-false' | 'sequence' | 'matching' | 'visual-choice' | 'maze' | 'drag-drop'

export interface Question {
  id: string
  bankId?: string
  category: Category
  subcategory: string
  difficulty: Difficulty
  estimatedSeconds: number
  estimatedTimeSeconds?: number
  skill: string
  text: string
  question?: string
  type: QuestionType
  options?: string[]
  answer: string
  correctAnswer?: string | number | string[]
  explanation: string
  hint: string
  xp?: number
  pairs?: { left: string; right: string }[]
  sequence?: string[]
  items?: string[]
  maze?: {
    grid: string[]
    start: { row: number; column: number }
    goal: { row: number; column: number }
  }
  asset?: string
  visual?: 'pattern' | 'shapes'
}

export interface QuestionBank {
  schemaVersion: '1.0'
  bankId: string
  title: string
  description: string
  category: Category
  difficulty: Difficulty
  questions: Question[]
  importedAt?: string
  sourceFileName?: string
  sourceJson?: string
  cloudSynced?: boolean
  cloudVersion?: number
  isShared?: boolean
  localOwnerId?: string
}

export interface PlayerProfile {
  id: string
  name: string
  kind: 'primary' | 'child' | 'test'
}

export interface PlayerProgress {
  xp: number
  lifetimeXp?: number
  seasonalXp?: number
  level?: Difficulty
  stars: number
  streak: number
  lastActivityDate?: string
  dailyCompleted: number
  dailyProgressDate?: string
  weeklyCompleted: number
  weeklyProgressKey?: string
  weeklyInterestCategory?: Category
  attempted: number
  correct: number
  categoryCorrect: Record<Category, number>
  categoryAttempted?: Record<Category, number>
  masteredSkills?: string[]
  unlockedAchievements?: { id: string; unlockedAt: string }[]
  recentAnswers: { questionId: string; correct: boolean; at: string }[]
}
