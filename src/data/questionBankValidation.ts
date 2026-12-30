import Ajv2020 from 'ajv/dist/2020'
import schema from './question-bank.schema.json'
import type { Question, QuestionBank } from '../types'

export interface ValidationResult {
  valid: boolean
  errors: string[]
  bank?: QuestionBank
}

const ajv = new Ajv2020({ allErrors: true, strict: false })
const validateSchema = ajv.compile(schema)

export function normalizeBank(raw: unknown): QuestionBank {
  const bank = raw as Record<string, unknown>
  const questions = (bank.questions as Record<string, unknown>[]).map(q => ({
    id: q.id as string,
    bankId: bank.bankId as string,
    category: q.category as Question['category'],
    subcategory: q.subcategory as string,
    difficulty: q.difficulty as Question['difficulty'],
    estimatedSeconds: q.estimatedTimeSeconds as number,
    estimatedTimeSeconds: q.estimatedTimeSeconds as number,
    skill: q.skill as string,
    text: q.question as string,
    question: q.question as string,
    type: q.type as Question['type'],
    options: q.options as string[] | undefined,
    answer: Array.isArray(q.correctAnswer) ? (q.correctAnswer as string[]).join('|') : String(q.correctAnswer),
    correctAnswer: q.correctAnswer as string | number | string[],
    explanation: q.explanation as string,
    hint: q.hint as string,
    xp: q.xp as number,
    asset: q.asset as string | undefined,
    sequence: q.sequence as string[] | undefined,
    pairs: q.pairs as { left: string; right: string }[] | undefined,
    items: q.items as string[] | undefined,
    maze: q.maze as Question['maze']
  }))
  return {
    schemaVersion: '1.0',
    bankId: bank.bankId as string,
    title: bank.title as string,
    description: bank.description as string,
    category: bank.category as QuestionBank['category'],
    difficulty: bank.difficulty as QuestionBank['difficulty'],
    questions
  }
}

export function validateQuestionBank(raw: unknown): ValidationResult {
  const errors: string[] = []
  if (!raw || typeof raw !== 'object') return { valid: false, errors: ['The uploaded file must contain a JSON object.'] }

  if (!validateSchema(raw)) {
    for (const issue of validateSchema.errors ?? []) {
      errors.push(`${issue.instancePath || 'bank'} ${issue.message}`)
    }
  }

  const bank = raw as Record<string, unknown>
  if (Array.isArray(bank.questions)) {
    const ids = new Set<string>()
    const prompts = new Set<string>()
    bank.questions.forEach((item: unknown, index) => {
      const q = item as Record<string, unknown>
      if (typeof q.id === 'string') {
        if (ids.has(q.id)) errors.push(`Question ${index + 1}: duplicate question ID "${q.id}".`)
        ids.add(q.id)
      }
      if (typeof q.question === 'string' && !q.question.trim()) errors.push(`Question ${index + 1}: question text is empty.`)
      if (typeof q.question === 'string') {
        const prompt = q.question.trim().replace(/\s+/g, ' ').toLowerCase()
        if (prompts.has(prompt)) errors.push(`Question ${index + 1}: duplicate question text.`)
        prompts.add(prompt)
      }
      if (typeof q.explanation === 'string' && !q.explanation.trim()) errors.push(`Question ${index + 1}: explanation is required.`)
      if (typeof q.correctAnswer === 'undefined' || q.correctAnswer === null || q.correctAnswer === '') {
        errors.push(`Question ${index + 1}: correctAnswer is required.`)
      }
      if (q.type === 'multiple-choice' || q.type === 'true-false' || q.type === 'visual-choice') {
        if (!Array.isArray(q.options) || q.options.length < 2) {
          errors.push(`Question ${index + 1}: this question type requires at least two options.`)
        } else if (!q.options.includes(q.correctAnswer)) {
          errors.push(`Question ${index + 1}: correctAnswer must match one of the options.`)
        }
        if (q.type === 'true-false' && Array.isArray(q.options)) {
          const trueFalseOptions = q.options.map(value => String(value).toLowerCase())
          if (trueFalseOptions.length !== 2 || new Set(trueFalseOptions).size !== 2 ||
              !['true', 'false'].every(value => trueFalseOptions.includes(value))) {
            errors.push(`Question ${index + 1}: true/false options must contain True and False exactly once.`)
          }
        }
      }
      if (q.type === 'numeric' && !/^-?\d+(\.\d+)?$/.test(String(q.correctAnswer))) {
        errors.push(`Question ${index + 1}: numeric answers must be valid numbers.`)
      }
      if (q.type === 'sequence' && Array.isArray(q.sequence) && Array.isArray(q.correctAnswer)) {
        const sequence = q.sequence as unknown[]
        if (sequence.length !== q.correctAnswer.length || new Set(sequence).size !== sequence.length ||
            new Set(q.correctAnswer).size !== q.correctAnswer.length ||
            q.correctAnswer.some((value: unknown) => !sequence.includes(value))) {
          errors.push(`Question ${index + 1}: sequence answer must use every sequence item exactly once.`)
        }
      }
      if (q.type === 'matching' && Array.isArray(q.pairs) && Array.isArray(q.correctAnswer)) {
        const pairs = q.pairs as { left: string; right: string }[]
        const rightValues = pairs.map(pair => pair.right)
        if (q.correctAnswer.length !== q.pairs.length || new Set(q.correctAnswer).size !== q.correctAnswer.length ||
            new Set(pairs.map(pair => pair.left)).size !== pairs.length || new Set(rightValues).size !== rightValues.length ||
            q.correctAnswer.some(value => !rightValues.includes(value))) {
          errors.push(`Question ${index + 1}: matching answer must use each right-side value exactly once.`)
        }
      }
      if (q.type === 'drag-drop' && Array.isArray(q.items) && Array.isArray(q.correctAnswer)) {
        const items = q.items as string[]
        if (items.length !== q.correctAnswer.length || new Set(items).size !== items.length ||
            q.correctAnswer.some(value => !items.includes(value))) {
          errors.push(`Question ${index + 1}: drag-and-drop answer must use every item exactly once.`)
        }
      }
      if (q.type === 'maze' && q.maze && typeof q.maze === 'object') {
        const maze = q.maze as Question['maze']
        const grid = maze?.grid
        if (!maze || !grid?.length || grid.some(row => row.length !== grid[0]?.length)) {
          errors.push(`Question ${index + 1}: maze rows must form a rectangular grid.`)
        } else {
          const validCell = (point?: { row: number; column: number }) =>
            !!point && Number.isInteger(point.row) && Number.isInteger(point.column) &&
            point.row >= 0 && point.row < grid.length && point.column >= 0 &&
            point.column < grid[point.row]!.length && grid[point.row]![point.column] !== '#'
          if (!validCell(maze.start) || !validCell(maze.goal)) {
            errors.push(`Question ${index + 1}: maze start and goal must be open grid cells.`)
          } else if (maze.start.row === maze.goal.row && maze.start.column === maze.goal.column) {
            errors.push(`Question ${index + 1}: maze start and goal must be different cells.`)
          } else if (q.correctAnswer !== `${maze.goal.row},${maze.goal.column}`) {
            errors.push(`Question ${index + 1}: maze answer must identify its goal coordinates as "row,column".`)
          } else {
            const pending = [maze.start]
            const visited = new Set([`${maze.start.row},${maze.start.column}`])
            for (let cursor = 0; cursor < pending.length; cursor += 1) {
              const current = pending[cursor]!
              for (const [rowOffset, columnOffset] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                const row = current.row + rowOffset!
                const column = current.column + columnOffset!
                const key = `${row},${column}`
                if (row >= 0 && row < grid.length && column >= 0 && column < grid[row]!.length &&
                    grid[row]![column] !== '#' && !visited.has(key)) {
                  visited.add(key)
                  pending.push({ row, column })
                }
              }
            }
            if (!visited.has(`${maze.goal.row},${maze.goal.column}`)) errors.push(`Question ${index + 1}: maze has no open path from start to goal.`)
          }
        }
      }
      if (typeof q.asset === 'string' && q.asset.trim() && !/^(\/|assets\/|https?:\/\/)/i.test(q.asset)) {
        errors.push(`Question ${index + 1}: asset must be a root, assets/, or web URL reference.`)
      }
    })
  }
  return errors.length ? { valid: false, errors } : { valid: true, errors: [], bank: normalizeBank(raw) }
}

export function serializeQuestionBank(bank: QuestionBank): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    bankId: bank.bankId,
    title: bank.title,
    description: bank.description,
    category: bank.category,
    difficulty: bank.difficulty,
    questions: bank.questions.map(question => ({
      id: question.id,
      type: question.type,
      category: question.category,
      subcategory: question.subcategory,
      difficulty: question.difficulty,
      skill: question.skill,
      estimatedTimeSeconds: question.estimatedTimeSeconds ?? question.estimatedSeconds,
      question: question.question ?? question.text,
      options: question.options,
      correctAnswer: question.correctAnswer ?? question.answer,
      hint: question.hint,
      explanation: question.explanation,
      xp: question.xp ?? 15,
      asset: question.asset,
      sequence: question.sequence,
      pairs: question.pairs,
      items: question.items,
      maze: question.maze
    }))
  }
}
