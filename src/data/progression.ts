import type { Category, Difficulty, PlayerProgress, Question } from '../types'

export const LEVELS: { name: Difficulty; minimumXp: number; maximumXp: number }[] = [
  { name: 'Explorer', minimumXp: 0, maximumXp: 99 },
  { name: 'Challenger', minimumXp: 100, maximumXp: 299 },
  { name: 'Master', minimumXp: 300, maximumXp: 699 },
  { name: 'Genius', minimumXp: 700, maximumXp: Infinity }
]

export const XP_BY_DIFFICULTY: Record<Difficulty, number> = {
  Explorer: 10, Challenger: 15, Master: 20, Genius: 30
}

export const PROGRESSION_CONFIG = {
  levels: LEVELS,
  xpByDifficulty: XP_BY_DIFFICULTY,
  dailyCompletionXp: 25,
  weeklyCompletionXp: 75,
  firstCategoryCompletionXp: 30
} as const

export const ACHIEVEMENTS = [
  { id: 'first-star', title: 'First Star', description: 'Answer your first question correctly.', icon: '⭐', xpBonus: 0 },
  { id: 'brain-power', title: 'Brain Power', description: 'Answer 25 questions correctly.', icon: '🧠', xpBonus: 25 },
  { id: 'speed-thinker', title: 'Speed Thinker', description: 'Solve 10 questions accurately. Careful thinking comes first.', icon: '✨', xpBonus: 20 },
  { id: 'puzzle-master', title: 'Puzzle Master', description: 'Answer 10 puzzle questions correctly.', icon: '🧩', xpBonus: 30 },
  { id: 'never-give-up', title: 'Never Give Up', description: 'Keep trying after three incorrect answers.', icon: '💛', xpBonus: 20 },
  { id: 'quest-champion', title: 'Quest Champion', description: 'Complete 10 quest sessions.', icon: '🏆', xpBonus: 50 },
  { id: 'math-explorer', title: 'Math Explorer', description: 'Answer 10 math questions correctly.', icon: '➗', xpBonus: 25 },
  { id: 'logic-legend', title: 'Logic Legend', description: 'Answer 10 logic questions correctly.', icon: '🔎', xpBonus: 25 },
  { id: 'visual-genius', title: 'Visual Genius', description: 'Answer 10 visual questions correctly.', icon: '👁️', xpBonus: 25 },
  { id: 'consistent-learner', title: 'Consistent Learner', description: 'Learn on five different days.', icon: '🌱', xpBonus: 30 }
] as const

export interface LearningAttempt {
  questionId: string
  category: Category
  subcategory: string
  difficulty: Difficulty
  correct: boolean
  sessionId: string
  at: string
}

export interface MasteryResult {
  mastered: boolean
  accuracy: number
  attempts: number
  sessions: number
}

export function getLevel(xp: number, levels = PROGRESSION_CONFIG.levels): Difficulty {
  return [...levels].reverse().find(level => xp >= level.minimumXp)?.name ?? 'Explorer'
}

export function xpForCorrectAnswer(question: Question): number {
  return PROGRESSION_CONFIG.xpByDifficulty[question.difficulty]
}

export function masteryForSkill(attempts: LearningAttempt[]): MasteryResult {
  const sessions = new Set(attempts.map(attempt => attempt.sessionId))
  const correct = attempts.filter(attempt => attempt.correct).length
  const accuracy = attempts.length ? correct / attempts.length : 0
  const challenged = attempts.some(attempt => attempt.difficulty === 'Challenger' || attempt.difficulty === 'Master' || attempt.difficulty === 'Genius')
  return {
    mastered: attempts.length >= 5 && sessions.size >= 2 && accuracy >= 0.8 && challenged,
    accuracy,
    attempts: attempts.length,
    sessions: sessions.size
  }
}

export function unlockAchievements(
  progress: PlayerProgress,
  attempts: LearningAttempt[],
  completedSessions: number,
  persistenceCount: number
): typeof ACHIEVEMENTS[number][] {
  const unlocked = new Set(progress.unlockedAchievements?.map(item => item.id) ?? [])
  const correct = attempts.filter(attempt => attempt.correct)
  const activeDays = new Set(attempts.map(attempt => attempt.at.slice(0, 10))).size
  const categoryCorrect = (category: Category) => correct.filter(attempt => attempt.category === category).length
  const rules: Record<string, boolean> = {
    'first-star': correct.length >= 1,
    'brain-power': correct.length >= 25,
    'speed-thinker': correct.length >= 10,
    'puzzle-master': categoryCorrect('Puzzle') >= 10,
    'never-give-up': persistenceCount >= 1,
    'quest-champion': completedSessions >= 10,
    'math-explorer': categoryCorrect('Math') >= 10,
    'logic-legend': categoryCorrect('Logic') >= 10,
    'visual-genius': categoryCorrect('Visual') >= 10,
    'consistent-learner': activeDays >= 5
  }
  return ACHIEVEMENTS.filter(achievement => !unlocked.has(achievement.id) && rules[achievement.id])
}

export function appreciationFor(event: 'level' | 'achievement' | 'first-correct' | 'first-completion' | 'improvement' | 'hard-quest' | 'weekly', detail?: string): string {
  switch (event) {
    case 'level': return `You reached ${detail}! Your practice is opening new adventures.`
    case 'achievement': return `${detail} is yours — that's proof of thoughtful effort!`
    case 'first-correct': return 'Your first correct answer is a great start. Keep following your curiosity!'
    case 'first-completion': return `${detail} is complete! You kept learning all the way to the finish.`
    case 'improvement': return 'Your accuracy is growing. The practice is paying off!'
    case 'hard-quest': return 'You solved a challenging quest by thinking it through. Fantastic persistence!'
    case 'weekly': return 'Weekly challenge complete! You explored a whole range of ideas.'
  }
}

export function masteryByCategory(attempts: LearningAttempt[]): Record<Category, MasteryResult> {
  const categories: Category[] = ['Math', 'Logic', 'Visual', 'Puzzle', 'Memory']
  return Object.fromEntries(categories.map(category => [
    category,
    masteryForSkill(attempts.filter(attempt => attempt.category === category))
  ])) as Record<Category, MasteryResult>
}

export function masteryBySubcategory(attempts: LearningAttempt[]): Record<string, MasteryResult> {
  const groups = new Map<string, LearningAttempt[]>()
  for (const attempt of attempts) {
    const key = `${attempt.category} · ${attempt.subcategory}`
    groups.set(key, [...(groups.get(key) ?? []), attempt])
  }
  return Object.fromEntries([...groups].map(([skill, evidence]) => [skill, masteryForSkill(evidence)]))
}
