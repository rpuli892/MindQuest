import type { Category, Difficulty } from '../types'

export interface QuestNodeDefinition {
  id: string
  title: string
  description: string
  difficulty: Difficulty
  xpReward: number
  boss?: boolean
}

export interface QuestWorldDefinition {
  id: string
  title: string
  category: Category
  description: string
  icon: string
  color: string
  nodes: QuestNodeDefinition[]
}

function nodes(worldId: string, names: string[], descriptions: string[]): QuestNodeDefinition[] {
  return names.map((title, index) => ({
    id: `${worldId}-${String(index + 1).padStart(2, '0')}`,
    title,
    description: descriptions[index] ?? 'Use your skills to solve this world challenge.',
    difficulty: index < 2 ? 'Explorer' : index < 4 ? 'Challenger' : 'Master',
    xpReward: index === 5 ? 75 : 20,
    boss: index === 5
  }))
}

export const QUEST_WORLDS: QuestWorldDefinition[] = [
  {
    id: 'forest-of-numbers', title: 'Forest of Numbers', category: 'Math', icon: '🌲', color: 'world-math',
    description: 'Follow number trails and discover clever patterns.',
    nodes: nodes('forest-of-numbers', ['Number Nook', 'Pattern Path', 'Multiply Meadow', 'Fraction Falls', 'Logic Grove', 'Forest Guardian'], ['Find friendly number patterns.', 'Spot the rule hiding in sequences.', 'Use multiplication in a new way.', 'Reason about parts and wholes.', 'Combine steps to solve a puzzle.', 'A final challenge through the forest.'])
  },
  {
    id: 'castle-of-logic', title: 'Castle of Logic', category: 'Logic', icon: '🏰', color: 'world-logic',
    description: 'Unlock gates with careful reasoning.',
    nodes: nodes('castle-of-logic', ['Riddle Bridge', 'Clue Courtyard', 'Deduction Hall', 'Secret Passage', 'Royal Riddle', 'Logic Guardian'], ['Start with a simple clue.', 'Sort clues to find the answer.', 'Follow a chain of reasoning.', 'Eliminate possibilities.', 'Solve a multi-clue mystery.', 'The castle guardian has one last puzzle.'])
  },
  {
    id: 'islands-of-imagination', title: 'Islands of Imagination', category: 'Visual', icon: '🏝️', color: 'world-visual',
    description: 'Explore shapes, space, and visual ideas.',
    nodes: nodes('islands-of-imagination', ['Shape Shore', 'Mirror Bay', 'Pattern Palm', 'Rotation Reef', 'Hidden Harbor', 'Island Guardian'], ['Notice shapes and their features.', 'Think about reflections.', 'Complete a visual pattern.', 'Imagine a shape turning.', 'Look closely for what is hidden.', 'Connect visual clues across the islands.'])
  },
  {
    id: 'mystery-mountain', title: 'Mystery Mountain', category: 'Puzzle', icon: '⛰️', color: 'world-puzzle',
    description: 'Climb through riddles and curious mysteries.',
    nodes: nodes('mystery-mountain', ['Riddle Ridge', 'Cipher Cave', 'Lateral Lookout', 'Maze Pass', 'Puzzle Peak', 'Mountain Guardian'], ['Warm up with a brain teaser.', 'Decode a secret message.', 'Try a surprising point of view.', 'Choose a path through a maze.', 'Bring several clues together.', 'Solve the mountain’s final mystery.'])
  },
  {
    id: 'memory-galaxy', title: 'Memory Galaxy', category: 'Memory', icon: '🌌', color: 'world-memory',
    description: 'Navigate constellations of sequences and details.',
    nodes: nodes('memory-galaxy', ['Comet Sequence', 'Moonlight Match', 'Star Recall', 'Orbit Order', 'Nebula Notice', 'Galaxy Guardian'], ['Remember a short sequence.', 'Match details that belong together.', 'Recall what you observed.', 'Put events in the right order.', 'Notice small changes.', 'Use your memory skills in a final quest.'])
  },
  {
    id: 'orbit-of-numbers', title: 'Orbit of Numbers', category: 'Math', icon: '🪐', color: 'world-math',
    description: 'Travel between number systems, fractions, and patterns.',
    nodes: nodes('orbit-of-numbers', ['Launch Pad', 'Fraction Moon', 'Comet Count', 'Planet Patterns', 'Gravity Gate', 'Orbit Guardian'], ['Prepare for a new number journey.', 'Explore equal parts on the moon.', 'Count a trail of moving comets.', 'Find the rule in a planetary pattern.', 'Use several clues to unlock the gate.', 'Solve the final challenge in orbit.'])
  },
  {
    id: 'clockwork-lab', title: 'Clockwork Lab', category: 'Logic', icon: '⚙️', color: 'world-logic',
    description: 'Build a path through clues, sequences, and clever machines.',
    nodes: nodes('clockwork-lab', ['Workshop Door', 'Gear Sequence', 'Hidden Switch', 'Timekeeper Test', 'Inventor’s Clues', 'Clockwork Guardian'], ['Begin with a careful observation.', 'Put the gears in the right order.', 'Use clues to find the hidden switch.', 'Reason about what happens next.', 'Connect clues to solve a mystery.', 'Complete the final logic challenge.'])
  }
]

export function worldPathCompleted(
  world: QuestWorldDefinition,
  progress: { nodeId: string; status: string }[]
): boolean {
  return world.nodes.every(node =>
    progress.some(item => item.nodeId === node.id && ['completed', 'mastered'].includes(item.status))
  )
}
