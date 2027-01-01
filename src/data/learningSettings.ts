import type { Category, Difficulty } from '../types'

export interface LearningSettings {
  schemaVersion: 1
  levelThresholds: { Challenger: number; Master: number; Genius: number }
  weeklyQuestionCount: number
  difficultyProgression: { correctStreakToAdvance: number; incorrectAnswersToDecrease: number; incorrectWindowSize: number }
  rewards: { facts: boolean; jokes: boolean; riddles: boolean; content: Record<'facts' | 'jokes' | 'riddles', string[]> }
}

export const DEFAULT_LEARNING_SETTINGS: LearningSettings = {
  schemaVersion: 1,
  levelThresholds: { Challenger: 100, Master: 300, Genius: 700 },
  weeklyQuestionCount: 20,
  difficultyProgression: { correctStreakToAdvance: 3, incorrectAnswersToDecrease: 2, incorrectWindowSize: 3 },
  rewards: {
    facts: true,
    jokes: true,
    riddles: true,
    content: {
      facts: ['Octopuses have three hearts.', 'A group of flamingos is called a flamboyance.'],
      jokes: ['Why did the math book look sad? It had too many problems!'],
      riddles: ['What has keys but cannot open locks? A piano.']
    }
  }
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`A learning setting must be an integer between ${minimum} and ${maximum}.`)
  }
  return value
}

export function validateLearningSettings(value: unknown): LearningSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Learning settings must be a JSON object.')
  }
  const input = value as Record<string, unknown>
  if (input.schemaVersion !== undefined && input.schemaVersion !== 1) throw new Error('Unsupported learning settings version.')
  const levels = input.levelThresholds as Record<string, unknown> | undefined
  const difficultyProgression = input.difficultyProgression as Record<string, unknown> | undefined
  const rewards = input.rewards as Record<string, unknown> | undefined
  const rewardContent = rewards?.content as Record<string, unknown> | undefined
  const thresholds = {
    Challenger: boundedInteger(levels?.Challenger, DEFAULT_LEARNING_SETTINGS.levelThresholds.Challenger, 1, 100000),
    Master: boundedInteger(levels?.Master, DEFAULT_LEARNING_SETTINGS.levelThresholds.Master, 1, 100000),
    Genius: boundedInteger(levels?.Genius, DEFAULT_LEARNING_SETTINGS.levelThresholds.Genius, 1, 100000)
  }
  if (!(thresholds.Challenger < thresholds.Master && thresholds.Master < thresholds.Genius)) {
    throw new Error('Level XP thresholds must increase from Challenger to Master to Genius.')
  }
  const content = (key: 'facts' | 'jokes' | 'riddles') => {
    const items = rewardContent?.[key]
    if (!Array.isArray(items) || !items.every(item => typeof item === 'string' && item.trim().length > 0 && item.length <= 280)) {
      throw new Error(`Reward ${key} must contain non-empty messages of at most 280 characters.`)
    }
    return items.map(item => item.trim()).slice(0, 20)
  }
  const bool = (record: Record<string, unknown> | undefined, key: string, fallback: boolean) =>
    typeof record?.[key] === 'boolean' ? record[key] as boolean : fallback
  return {
    schemaVersion: 1,
    levelThresholds: thresholds,
    weeklyQuestionCount: boundedInteger(input.weeklyQuestionCount, DEFAULT_LEARNING_SETTINGS.weeklyQuestionCount, 5, 50),
    difficultyProgression: {
      correctStreakToAdvance: boundedInteger(difficultyProgression?.correctStreakToAdvance, DEFAULT_LEARNING_SETTINGS.difficultyProgression.correctStreakToAdvance, 1, 10),
      incorrectAnswersToDecrease: boundedInteger(difficultyProgression?.incorrectAnswersToDecrease, DEFAULT_LEARNING_SETTINGS.difficultyProgression.incorrectAnswersToDecrease, 1, 10),
      incorrectWindowSize: boundedInteger(difficultyProgression?.incorrectWindowSize, DEFAULT_LEARNING_SETTINGS.difficultyProgression.incorrectWindowSize, 1, 10)
    },
    rewards: {
      facts: bool(rewards, 'facts', true),
      jokes: bool(rewards, 'jokes', true),
      riddles: bool(rewards, 'riddles', true),
      content: { facts: content('facts'), jokes: content('jokes'), riddles: content('riddles') }
    }
  }
}

export function loadLearningSettings(familyId: string): LearningSettings {
  const stored = localStorage.getItem(`brain-quest-learning-settings:${familyId}`)
  return stored ? validateLearningSettings(JSON.parse(stored)) : DEFAULT_LEARNING_SETTINGS
}

export function saveLearningSettings(familyId: string, settings: LearningSettings): void {
  const key = `brain-quest-learning-settings:${familyId}`
  localStorage.setItem(key, JSON.stringify(validateLearningSettings(settings)))
  localStorage.setItem(`${key}:pending`, 'true')
}

export function hasPendingLearningSettings(familyId: string): boolean {
  return localStorage.getItem(`brain-quest-learning-settings:${familyId}:pending`) === 'true'
}

export function cacheLearningSettings(familyId: string, settings: LearningSettings): void {
  const key = `brain-quest-learning-settings:${familyId}`
  localStorage.setItem(key, JSON.stringify(validateLearningSettings(settings)))
  localStorage.removeItem(`${key}:pending`)
}

export function markLearningSettingsSynced(familyId: string): void {
  localStorage.removeItem(`brain-quest-learning-settings:${familyId}:pending`)
}

export function levelsForSettings(settings: LearningSettings): { name: Difficulty; minimumXp: number; maximumXp: number }[] {
  const { Challenger, Master, Genius } = settings.levelThresholds
  return [
    { name: 'Explorer', minimumXp: 0, maximumXp: Challenger - 1 },
    { name: 'Challenger', minimumXp: Challenger, maximumXp: Master - 1 },
    { name: 'Master', minimumXp: Master, maximumXp: Genius - 1 },
    { name: 'Genius', minimumXp: Genius, maximumXp: Infinity }
  ]
}

export function chooseWeeklyInterest(playerId: string, category: Category): void {
  localStorage.setItem(`brain-quest-weekly-interest:${playerId}`, category)
  window.dispatchEvent(new Event('brain-quest-weekly-interest'))
}

export function readWeeklyInterest(playerId: string): Category {
  const value = localStorage.getItem(`brain-quest-weekly-interest:${playerId}`)
  return value === 'Math' || value === 'Logic' || value === 'Visual' || value === 'Puzzle' || value === 'Memory'
    ? value
    : 'Puzzle'
}

export function selectRewardMessage(settings: LearningSettings, randomValue = Math.random()): string | undefined {
  const available = (['facts', 'jokes', 'riddles'] as const)
    .filter(kind => settings.rewards[kind] && settings.rewards.content[kind].length > 0)
  if (!available.length) return undefined
  const kind = available[Math.min(available.length - 1, Math.floor(Math.max(0, randomValue) * available.length))]
  const messages = settings.rewards.content[kind]
  return messages[Math.min(messages.length - 1, Math.floor(Math.max(0, randomValue * 7 % 1) * messages.length))]
}
