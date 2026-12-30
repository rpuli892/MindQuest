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

export function calculateXp(question: Question, correct: boolean, _elapsedSeconds = 0): number {
  return correct ? XP_BY_DIFFICULTY[question.difficulty] : 0
}

export function nextDifficulty(current: Difficulty, recentAttempts: Attempt[], allHistory: Attempt[] = []): Difficulty {
  const levels: Difficulty[] = ['Explorer', 'Challenger', 'Master', 'Genius']
  const combined = [...allHistory, ...recentAttempts].slice(-6)
  if (combined.length >= 3 && combined.slice(-3).every(attempt => attempt.correct)) {
    return levels[Math.min(levels.length - 1, levels.indexOf(current) + 1)]
  }
  if (combined.length >= 3 && combined.slice(-3).filter(attempt => !attempt.correct).length >= 2) {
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
  let pool = questions.filter(question =>
    (!filters.category || question.category === filters.category) &&
    (!filters.difficulty || question.difficulty === filters.difficulty) &&
    (!filters.skill || question.skill === filters.skill)
  )
  pool = [...pool.filter(question => !attempted.has(question.id)), ...pool.filter(question => attempted.has(question.id))]
  return pool.slice(0, count)
}
