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
  id?: string
  questionId: string
  bankId?: string
  category: Category
  subcategory: string
  difficulty: Difficulty
  correct: boolean
  sessionId: string
  at: string
  answer?: unknown
  questionText?: string
  explanation?: string
  elapsedSeconds?: number
  xpEarned?: number
  reviewedAt?: string
}

export interface MasteryResult {
  mastered: boolean
  accuracy: number
  attempts: number
  sessions: number
}

export interface CategoryAttemptSummary {
  attempted: number
  correct: number
  accuracy: number
}

export interface LearningAttemptSummary extends CategoryAttemptSummary {
  categories: Record<Category, CategoryAttemptSummary>
}

const CATEGORIES: Category[] = ['Math', 'Logic', 'Visual', 'Puzzle', 'Memory']

export function isCategory(value: unknown): value is Category {
  return CATEGORIES.some(category => category === value)
}

export function summarizeLearningAttempts(attempts: readonly LearningAttempt[]): LearningAttemptSummary {
  const categories = Object.fromEntries(CATEGORIES.map(category => [
    category,
    { attempted: 0, correct: 0, accuracy: 0 }
  ])) as Record<Category, CategoryAttemptSummary>
  const validAttempts = attempts.filter(attempt => attempt && typeof attempt.correct === 'boolean')
  const correct = validAttempts.filter(attempt => attempt.correct).length
  for (const attempt of validAttempts) {
    if (!isCategory(attempt.category)) continue
    const summary = categories[attempt.category]
    summary.attempted += 1
    if (attempt.correct) summary.correct += 1
  }
  for (const summary of Object.values(categories)) {
    summary.accuracy = summary.attempted ? summary.correct / summary.attempted : 0
  }
  return {
    attempted: validAttempts.length,
    correct,
    accuracy: validAttempts.length ? correct / validAttempts.length : 0,
    categories
  }
}

export function accuracyPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, Math.round(value * 100)))
}

export function localDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function localDayNumber(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) throw new Error(`Invalid local activity date: ${dateKey}`)
  const [, year, month, day] = match
  const value = Date.UTC(Number(year), Number(month) - 1, Number(day))
  if (new Date(value).toISOString().slice(0, 10) !== dateKey) throw new Error(`Invalid local activity date: ${dateKey}`)
  return value / 86400000
}

export function recordCompletedLearningDay(
  streak: number,
  lastActivityDate: string | undefined,
  activityDate: string
): { streak: number; lastActivityDate: string } {
  const activityDay = localDayNumber(activityDate)
  if (!lastActivityDate) return { streak: 1, lastActivityDate: activityDate }
  const previousDay = localDayNumber(lastActivityDate)
  if (activityDay <= previousDay) {
    return { streak: Math.max(0, streak), lastActivityDate }
  }
  return {
    streak: activityDay - previousDay === 1 ? Math.max(0, streak) + 1 : 1,
    lastActivityDate: activityDate
  }
}

export function getLevel(xp: number, levels = PROGRESSION_CONFIG.levels): Difficulty {
  return [...levels].reverse().find(level => xp >= level.minimumXp)?.name ?? 'Explorer'
}

export function xpForCorrectAnswer(question: Question): number {
  return PROGRESSION_CONFIG.xpByDifficulty[question.difficulty]
}

export interface MasteryRules {
  minimumAttempts: number
  minimumSessions: number
  minimumAccuracy: number
  requiresChallengingQuestion: boolean
}

const DEFAULT_MASTERY_RULES: MasteryRules = {
  minimumAttempts: 5, minimumSessions: 2, minimumAccuracy: 0.8, requiresChallengingQuestion: true
}

export function masteryForSkill(attempts: LearningAttempt[], rules = DEFAULT_MASTERY_RULES): MasteryResult {
  const sessions = new Set(attempts.map(attempt => attempt.sessionId))
  const correct = attempts.filter(attempt => attempt.correct).length
  const accuracy = attempts.length ? correct / attempts.length : 0
  const challenged = attempts.some(attempt => attempt.difficulty === 'Challenger' || attempt.difficulty === 'Master' || attempt.difficulty === 'Genius')
  return {
    mastered: attempts.length >= rules.minimumAttempts && sessions.size >= rules.minimumSessions &&
      accuracy >= rules.minimumAccuracy && (!rules.requiresChallengingQuestion || challenged),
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
  const activeDays = new Set(attempts.filter(attempt => Boolean(attempt.at)).map(attempt => localDateKey(new Date(attempt.at)))).size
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

export function masteryByCategory(attempts: LearningAttempt[], rules = DEFAULT_MASTERY_RULES): Record<Category, MasteryResult> {
  return Object.fromEntries(CATEGORIES.map(category => [
    category,
    masteryForSkill(attempts.filter(attempt => attempt.category === category), rules)
  ])) as Record<Category, MasteryResult>
}

export function masteryBySubcategory(attempts: LearningAttempt[], rules = DEFAULT_MASTERY_RULES): Record<string, MasteryResult> {
  const groups = new Map<string, LearningAttempt[]>()
  for (const attempt of attempts) {
    const category = isCategory(attempt.category) ? attempt.category : 'Other'
    const subcategory = typeof attempt.subcategory === 'string' && attempt.subcategory.trim()
      ? attempt.subcategory.trim()
      : 'General practice'
    const safeSubcategory = ['undefined', 'null'].includes(subcategory.toLowerCase())
      ? 'General practice'
      : subcategory
    const key = `${category} · ${safeSubcategory}`
    groups.set(key, [...(groups.get(key) ?? []), attempt])
  }
  return Object.fromEntries([...groups].map(([skill, evidence]) => [skill, masteryForSkill(evidence, rules)]))
}
