import type { Category, Difficulty, Question } from '../types'
import { XP_BY_DIFFICULTY } from './progression'

export interface Attempt { questionId: string; correct: boolean; elapsedSeconds: number }

export function validateAnswer(question: Question, answer: string | string[]): boolean {
  const expected = question.correctAnswer ?? question.answer
  if (Array.isArray(expected)) {
    if (!Array.isArray(answer)) return false
    return expected.length === answer.length && expected.every((value, index) => String(value).trim().toLowerCase() === String(answer[index]).trim().toLowerCase())
  }
  if (Array.isArray(answer)) return answer.map(String).join('|').toLowerCase() === String(expected).toLowerCase()
  return String(answer).trim().toLowerCase() === String(expected).trim().toLowerCase()
}

export function calculateXp(question: Question, correct: boolean, _elapsedSeconds = 0, xpByDifficulty = XP_BY_DIFFICULTY): number {
  return correct ? xpByDifficulty[question.difficulty] : 0
}

export function nextDifficulty(
  current: Difficulty,
  recentAttempts: Attempt[],
  allHistory: Attempt[] = [],
  rules = { correctStreakToAdvance: 3, incorrectAnswersToDecrease: 2, incorrectWindowSize: 3 }
): Difficulty {
  const levels: Difficulty[] = ['Explorer', 'Challenger', 'Master', 'Genius']
  const combined = [...allHistory, ...recentAttempts].slice(-Math.max(6, rules.correctStreakToAdvance, rules.incorrectWindowSize))
  const correctStreak = combined.slice(-rules.correctStreakToAdvance)
  if (correctStreak.length >= rules.correctStreakToAdvance && correctStreak.every(attempt => attempt.correct)) {
    return levels[Math.min(levels.length - 1, levels.indexOf(current) + 1)]
  }
  const incorrectWindow = combined.slice(-rules.incorrectWindowSize)
  if (incorrectWindow.length >= rules.incorrectWindowSize &&
      incorrectWindow.filter(attempt => !attempt.correct).length >= rules.incorrectAnswersToDecrease) {
    return levels[Math.max(0, levels.indexOf(current) - 1)]
  }
  return current
}

export function selectQuestions(
  questions: Question[],
  filters: { category?: Category; difficulty?: Difficulty; skill?: string },
  attempts: Attempt[],
  count = 5
): Question[] {
  const attempted = new Set(attempts.map(attempt => attempt.questionId))
  const uniqueQuestions = new Map<string, Question>()
  for (const question of questions) {
    if (!uniqueQuestions.has(question.id)) uniqueQuestions.set(question.id, question)
  }
  const pool = [...uniqueQuestions.values()].filter(question =>
    (!filters.category || question.category === filters.category) &&
    (!filters.difficulty || question.difficulty === filters.difficulty) &&
    (!filters.skill || question.skill === filters.skill) &&
    !attempted.has(question.id)
  )
  return pool.slice(0, Math.max(0, count))
}
