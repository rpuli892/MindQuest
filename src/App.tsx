import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, BarChart3, Brain, ChevronRight, Flame, Gift, Lightbulb, LockKeyhole, Sparkles, Star, Trophy, Zap } from 'lucide-react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { categoryMeta, questions } from './data/questions'
import type { Category, PlayerProgress, Question } from './types'
import { nextDifficulty, selectQuestions, validateAnswer, type Attempt } from './data/questionEngine'
import { deleteBank, getProgress, listBanks, saveBank, saveProgress } from './data/indexedDb'
import { serializeQuestionBank, validateQuestionBank } from './data/questionBankValidation'
import type { QuestionBank } from './types'
import { ACHIEVEMENTS, appreciationFor, getLevel, LEVELS, masteryByCategory, masteryBySubcategory, PROGRESSION_CONFIG, unlockAchievements, xpForCorrectAnswer } from './data/progression'
import type { LearningAttempt } from './data/progression'
import { QUEST_WORLDS, type QuestNodeDefinition, type QuestWorldDefinition } from './data/worlds'
import { claimReward, exportLocalBackup, getHistory, listQuestProgress, listSessionResults, saveAttemptWithReward, saveQuestProgress, saveSessionResult } from './data/indexedDb'
import { getParentSession, signInParent, signOutParent, supabase, supabaseConfigured, syncPendingData } from './data/cloud'
import { restoreLocalBackup } from './data/indexedDb'

const defaultProgress: PlayerProgress = {
  xp: 0, lifetimeXp: 0, seasonalXp: 0, level: 'Explorer', stars: 0, streak: 0, dailyCompleted: 0, weeklyCompleted: 0,
  attempted: 0, correct: 0,
  categoryCorrect: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
  categoryAttempted: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
  masteredSkills: [], unlockedAchievements: [],
  recentAnswers: []
}

interface ProgressContextValue {
  progress: PlayerProgress
  setProgress: React.Dispatch<React.SetStateAction<PlayerProgress>>
  storageError: string
}

const ProgressContext = createContext<ProgressContextValue | null>(null)

function ProgressProvider({ children }: { children: React.ReactNode }) {
  const [progress, setProgress] = useState<PlayerProgress>(() => {
    try {
      const saved = localStorage.getItem('brain-quest-progress')
      if (!saved) return defaultProgress
      const parsed = JSON.parse(saved) as PlayerProgress
      if (parsed.xp === 240 && parsed.attempted === 24 && parsed.correct === 19 && !parsed.lifetimeXp) return defaultProgress
      return { ...defaultProgress, ...parsed }
    } catch {
      return defaultProgress
    }
  })
  const [storageError, setStorageError] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (localStorage.getItem('brain-quest-progress')) {
      setReady(true)
      return
    }
    getProgress().then(saved => {
      if (saved) setProgress({ ...defaultProgress, ...saved })
      setReady(true)
    }).catch(error => {
      setStorageError(error instanceof Error ? error.message : 'Could not restore progress from local storage.')
      setReady(true)
    })
  }, [])
  useEffect(() => {
    if (!ready) return
    localStorage.setItem('brain-quest-progress', JSON.stringify(progress))
    saveProgress(progress).then(() => setStorageError('')).catch(error => {
      setStorageError(error instanceof Error ? error.message : 'Local progress could not be saved.')
    })
  }, [progress, ready])
  useEffect(() => {
    const hydrate = () => {
      try {
        const saved = localStorage.getItem('brain-quest-progress')
        if (saved) setProgress({ ...defaultProgress, ...JSON.parse(saved) })
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : 'Synced progress could not be loaded.')
      }
    }
    window.addEventListener('brain-quest-progress-hydrated', hydrate)
    return () => window.removeEventListener('brain-quest-progress-hydrated', hydrate)
  }, [])
  return <ProgressContext.Provider value={{ progress, setProgress, storageError }}>{children}</ProgressContext.Provider>
}

function useProgress() {
  const context = useContext(ProgressContext)
  if (!context) throw new Error('useProgress must be used inside ProgressProvider')
  return [context.progress, context.setProgress] as const
}

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="Brain Quest home">
      <span className="brand-mark"><Brain size={22} /></span>
      <span>Brain<span>Quest</span></span>
    </Link>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  const [progress] = useProgress()
  const [syncState, setSyncState] = useState({ status: 'unconfigured', message: 'Local-only mode' })
  const context = useContext(ProgressContext)
  useEffect(() => {
    let active = true
    const sync = () => syncPendingData().then(state => { if (active) setSyncState(state) })
    sync()
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    window.addEventListener('brain-quest-data', sync)
    const subscription = supabase?.auth.onAuthStateChange(() => { sync() }).data.subscription
    return () => {
      active = false
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
      window.removeEventListener('brain-quest-data', sync)
      subscription?.unsubscribe()
    }
  }, [])
  return (
    <div className="app-shell">
      <header className="topbar">
        <Brand />
        <nav className="top-nav" aria-label="Main navigation">
          <Link to="/" className="nav-link active">Home</Link>
          <Link to="/progress" className="nav-link">My Progress</Link>
        </nav>
        <div className="profile-cluster">
          <span className={`sync-indicator sync-${syncState.status}`} title={syncState.message}>{syncState.status === 'synced' ? 'Synced' : syncState.status === 'error' ? 'Sync issue' : syncState.status === 'offline' ? 'Offline' : syncState.status === 'signed-out' ? 'Sign in to sync' : 'On this device'}</span>
          <div className="compact-stat"><Flame size={17} /> <b>{progress.streak}</b></div>
          <div className="compact-stat"><Star size={17} fill="#f4b83f" /> <b>{progress.stars}</b></div>
          <Link to="/parent" className="avatar" aria-label="Open parent dashboard">A</Link>
        </div>
      </header>
      <main>{children}</main>
      {context?.storageError && <div className="storage-alert" role="status">Local save issue: {context.storageError}</div>}
    </div>
  )
}

function Dashboard() {
  const [progress] = useProgress()
  const navigate = useNavigate()
  const level = getLevel(progress.lifetimeXp ?? progress.xp)
  const currentLevel = LEVELS.find(item => item.name === level)!
  const nextLevel = LEVELS[LEVELS.indexOf(currentLevel) + 1]
  const levelProgress = nextLevel
    ? ((progress.lifetimeXp ?? progress.xp) - currentLevel.minimumXp) / (nextLevel.minimumXp - currentLevel.minimumXp) * 100
    : 100
  const [history, setHistory] = useState<LearningAttempt[]>([])
  const [savedNodes, setSavedNodes] = useState<{ nodeId: string; status: string; completedAt?: string }[]>([])
  const [selectedWorldId, setSelectedWorldId] = useState(QUEST_WORLDS[0].id)
  const [selectedNode, setSelectedNode] = useState<(QuestNodeDefinition & { status: string }) | null>(null)
  const [appreciation, setAppreciation] = useState(() => localStorage.getItem('brain-quest-appreciation') ?? '')

  const refreshMap = () => Promise.all([getHistory(), listQuestProgress()]).then(([attempts, nodes]) => {
    setHistory(attempts as LearningAttempt[])
    setSavedNodes(nodes)
  })
  useEffect(() => {
    refreshMap().catch(error => setAppreciation(`Progress could not be loaded: ${error instanceof Error ? error.message : 'storage error'}`))
    window.addEventListener('brain-quest-progress-hydrated', refreshMap)
    return () => window.removeEventListener('brain-quest-progress-hydrated', refreshMap)
  }, [])
  const mastery = masteryByCategory(history)
  const unlockedWorlds = QUEST_WORLDS.map((world, index) => ({
    ...world,
    unlocked: index === 0 || mastery[QUEST_WORLDS[index - 1].category].mastered,
    mastered: mastery[world.category].mastered
  }))
  const selectedWorld = unlockedWorlds.find(world => world.id === selectedWorldId) ?? unlockedWorlds[0]
  const nodeStates = selectedWorld.nodes.map((node, index) => {
    const saved = savedNodes.find(item => item.nodeId === node.id)
    const previousCompleted = index === 0 || savedNodes.some(item => item.nodeId === selectedWorld.nodes[index - 1].id && ['completed', 'mastered'].includes(item.status))
    const status = !selectedWorld.unlocked ? 'locked' :
      saved?.status === 'mastered' || saved?.status === 'completed' && selectedWorld.mastered ? 'mastered' :
        saved?.status === 'completed' ? 'completed' :
          saved?.status === 'in_progress' ? 'in-progress' :
            previousCompleted ? 'available' : 'locked'
    return { ...node, status }
  })
  useEffect(() => {
    const masteryUpdates = unlockedWorlds.flatMap(world => world.mastered
      ? world.nodes.filter(node => savedNodes.some(item => item.nodeId === node.id && item.status === 'completed')).map(node => node.id)
      : [])
    if (masteryUpdates.length) {
      Promise.all(masteryUpdates.map(nodeId => saveQuestProgress(nodeId, 'mastered')))
        .then(refreshMap)
        .catch(error => setAppreciation(`Mastery progress could not be saved: ${error instanceof Error ? error.message : 'storage error'}`))
    }
  }, [history, savedNodes])
  const continueNode = nodeStates.find(node => node.status === 'available' || node.status === 'in-progress')
  const unlockedBadges = (progress.unlockedAchievements ?? []).map(item => ACHIEVEMENTS.find(achievement => achievement.id === item.id)).filter(Boolean)

  return (
    <div className="dashboard">
      <section className="hero-card">
        <div className="hero-copy">
          <div className="eyebrow"><Sparkles size={15} /> Today's adventure</div>
          <h1>Welcome back, Adhwith!</h1>
          <p>Ready to stretch your brain? Your next quest is waiting.</p>
          <div className="hero-actions">
            <button className="primary-btn" onClick={() => startQuest(navigate, 'daily')}>
              <Zap size={18} fill="currentColor" /> Start Daily Quest
            </button>
            <div className="xp-pill"><Trophy size={17} /> {progress.lifetimeXp ?? progress.xp} XP</div>
          </div>
        </div>
        <div className="mascot" aria-label="Brain explorer mascot">
          <div className="planet planet-a" /><div className="planet planet-b" />
          <div className="rocket">🧠</div>
          <div className="rocket-trail" />
        </div>
      </section>

      <section className="progress-strip">
        <div className="level-ring">
          <div className="level-avatar">A</div>
          <div><span>Current level</span><strong>{level}</strong></div>
        </div>
        <div className="strip-divider" />
        <ChallengeProgress label="Progress to next level" value={Math.round(levelProgress)} total={100} />
        <ChallengeProgress label="Daily Quest" value={progress.dailyCompleted} total={5} />
        <ChallengeProgress label="Weekly GT Challenge" value={progress.weeklyCompleted} total={20} />
        <div className="streak-card"><Flame size={22} fill="#ff9b50" /><div><strong>{progress.streak} days</strong><span>Learning streak</span></div></div>
      </section>

      <section>
        <div className="section-heading">
          <div><span className="kicker">Your learning adventure</span><h2>Adventure Map</h2></div>
          <button className="text-btn" onClick={() => navigate('/progress')}>View progress <ChevronRight size={17} /></button>
        </div>
        <AdventureMap worlds={unlockedWorlds} selectedWorld={selectedWorld} selectedWorldId={selectedWorldId}
          selectWorld={setSelectedWorldId} nodes={nodeStates} selectedNode={selectedNode} selectNode={setSelectedNode}
          continueNode={continueNode} mastery={mastery[selectedWorld.category]}           onContinue={(target) => {
            const node = target ?? continueNode
            if (node) {
              startQuest(navigate, selectedWorld.category.toLowerCase(), node.id)
              if (!['completed', 'mastered'].includes(node.status)) saveQuestProgress(node.id, 'in_progress').then(refreshMap)
            }
          }} />
      </section>

      <section className="challenge-row">
        <div className="challenge-card weekly">
          <div className="challenge-art">🏆</div>
          <div><span className="kicker">Weekly challenge</span><h3>GT Challenge</h3><p>{progress.weeklyCompleted}/20 puzzles • {progress.weeklyCompleted >= 20 ? 'Complete!' : 'Progress saved as you go'}</p></div>
          <button onClick={() => startQuest(navigate, 'weekly')}><ChevronRight /></button>
        </div>
        <div className="challenge-card reward">
          <div className="challenge-art">🏅</div>
          <div className="recent-achievements"><span className="kicker">Recent achievements</span><h3>{unlockedBadges[0]?.title ?? 'Your first badge awaits'}</h3><p>{unlockedBadges[0]?.description ?? 'Keep exploring to unlock a reward.'}</p></div>
          {unlockedBadges[0] && <span className="achievement-emoji">{unlockedBadges[0].icon}</span>}
        </div>
      </section>
      {appreciation && <div className="appreciation-banner"><Sparkles size={18} />{appreciation}<button aria-label="Dismiss message" onClick={() => { setAppreciation(''); localStorage.removeItem('brain-quest-appreciation') }}>×</button></div>}
    </div>
  )
}

function startQuest(navigate: ReturnType<typeof useNavigate>, mode: string, nodeId?: string) {
  const sessionId = crypto.randomUUID()
  sessionStorage.setItem('activeQuestSession', sessionId)
  sessionStorage.setItem('activeQuestStartedAt', new Date().toISOString())
  if (nodeId) sessionStorage.setItem('activeQuestNode', nodeId)
  else sessionStorage.removeItem('activeQuestNode')
  navigate(`/quest/${mode}`)
}

function ChallengeProgress({ label, value, total }: { label: string; value: number; total: number }) {
  return (
    <div className="challenge-progress">
      <div className="challenge-label"><span>{label}</span><strong>{value}/{total}</strong></div>
      <div className="progress-track"><motion.span initial={{ width: 0 }} animate={{ width: `${(value / total) * 100}%` }} /></div>
    </div>
  )
}

function getWeekKey(date: Date): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((utc.getTime() - yearStart.getTime()) / 86400000) + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function publishAppreciation(message: string) {
  localStorage.setItem('brain-quest-appreciation', message)
  window.dispatchEvent(new Event('brain-quest-appreciation'))
}

function AdventureMap({
  worlds, selectedWorld, selectedWorldId, selectWorld, nodes, selectedNode, selectNode, continueNode, mastery, onContinue
}: {
  worlds: (QuestWorldDefinition & { unlocked: boolean; mastered: boolean })[]
  selectedWorld: QuestWorldDefinition & { unlocked: boolean; mastered: boolean }
  selectedWorldId: string
  selectWorld: (id: string) => void
  nodes: (QuestNodeDefinition & { status: string })[]
  selectedNode: (QuestNodeDefinition & { status: string }) | null
  selectNode: (node: (QuestNodeDefinition & { status: string }) | null) => void
  continueNode?: QuestNodeDefinition & { status: string }
  mastery: ReturnType<typeof masteryByCategory>[Category]
  onContinue: (node?: QuestNodeDefinition & { status: string }) => void
}) {
  const coordinates = [[7, 71], [23, 52], [39, 69], [57, 39], [75, 55], [91, 28]]
  return (
    <div className="adventure-shell">
      <div className="world-tabs" role="tablist" aria-label="Adventure worlds">
        {worlds.map(world => (
          <button key={world.id} role="tab" aria-selected={selectedWorldId === world.id}
            className={`world-tab ${selectedWorldId === world.id ? 'selected' : ''} ${!world.unlocked ? 'locked' : ''}`}
            onClick={() => { if (world.unlocked) { selectWorld(world.id); selectNode(null) } }}
            disabled={!world.unlocked}>
            <span>{world.icon}</span><b>{world.title}</b>{!world.unlocked && <LockKeyhole size={13} />}
          </button>
        ))}
      </div>
      <div className={`adventure-map ${selectedWorld.color}`}>
        <div className="map-world-title"><span>{selectedWorld.icon}</span><div><strong>{selectedWorld.title}</strong><small>{selectedWorld.description}</small></div></div>
        <div className="map-landmark landmark-one">{selectedWorld.icon}</div>
        <div className="map-landmark landmark-two">✨</div>
        <svg className="map-path" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
          <path d="M55 215 C120 215 130 150 230 155 S320 230 390 205 S500 110 570 115 S700 190 750 160 S860 85 940 80" />
          <path className="map-path-dashes" d="M55 215 C120 215 130 150 230 155 S320 230 390 205 S500 110 570 115 S700 190 750 160 S860 85 940 80" />
        </svg>
        {nodes.map((node, index) => (
          <button key={node.id} className={`map-node node-${node.status} ${selectedNode?.id === node.id ? 'node-selected' : ''}`}
            style={{ left: `${coordinates[index][0]}%`, top: `${coordinates[index][1]}%` }}
            onClick={() => node.status !== 'locked' && selectNode(node)}
            disabled={node.status === 'locked'} aria-label={`${node.title}: ${node.status}`}>
            <span>{node.status === 'locked' ? <LockKeyhole size={15} /> : node.status === 'completed' || node.status === 'mastered' ? '★' : node.boss ? '👑' : index + 1}</span>
            <small>{node.title}</small>
          </button>
        ))}
        <div className="map-player-marker" style={{ left: `${coordinates[nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') >= 0 ? nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') : 0][0]}%`, top: `${coordinates[nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') >= 0 ? nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') : 0][1] - 15}%` }}>🧑‍🚀</div>
      </div>
      <div className="map-footer">
        <div className="mastery-summary">
          <div className="mastery-copy"><b>{selectedWorld.mastered ? 'World skills mastered!' : 'World skill mastery'}</b><span>{mastery.attempts} attempts · {mastery.sessions} sessions · {Math.round(mastery.accuracy * 100)}% accuracy</span></div>
          <div className="mastery-track"><span style={{ width: `${Math.min(100, Math.round(mastery.accuracy * 100))}%` }} /></div>
          <small>{mastery.mastered ? 'Mastery proven across multiple sessions.' : 'Mastery needs 5 attempts, 2 sessions, 80% accuracy, and a challenging question.'}</small>
        </div>
        <button className="primary-btn continue-quest" onClick={() => onContinue()} disabled={!continueNode}>
          <Zap size={17} /> {continueNode ? 'Continue Quest' : selectedWorld.mastered ? 'World mastered' : 'Complete the next quest'}
        </button>
      </div>
      {selectedNode && (
        <div className="checkpoint-detail">
          <div className="checkpoint-badge">{selectedNode.boss ? '👑' : '⭐'}</div>
          <div><span className="kicker">{selectedNode.difficulty} checkpoint · +{selectedNode.xpReward} XP</span><h3>{selectedNode.title}</h3><p>{selectedNode.description}</p></div>
          {selectedNode.status === 'locked'
            ? <button className="outline-btn" disabled>Locked</button>
            : <button className="primary-btn" onClick={() => onContinue(selectedNode)}>{selectedNode.status === 'completed' || selectedNode.status === 'mastered' ? 'Practice again' : 'Start checkpoint'} <ChevronRight size={17} /></button>}
          <button className="close-detail" onClick={() => selectNode(null)} aria-label="Close checkpoint details">×</button>
        </div>
      )}
    </div>
  )
}

function QuestionRenderer({
  question,
  value,
  onChange,
  disabled
}: {
  question: Question
  value: string | string[]
  onChange: (answer: string | string[]) => void
  disabled: boolean
}) {
  const [mazePosition, setMazePosition] = useState(question.maze?.start ?? { row: 0, column: 0 })
  const [matchingAnswers, setMatchingAnswers] = useState<string[]>([])
  const selectedOrder = Array.isArray(value) ? value : []

  const reorder = (from: number, to: number) => {
    const items = [...selectedOrder]
    if (to < 0 || to >= items.length) return
    const [item] = items.splice(from, 1)
    items.splice(to, 0, item!)
    onChange(items)
  }

  if (question.type === 'multiple-choice' || question.type === 'true-false' || question.type === 'visual-choice') {
    const expected = question.correctAnswer ?? question.answer
    return (
      <>
        {question.type === 'visual-choice' && question.asset && <img className="question-asset" src={question.asset} alt={question.text} />}
        <div className="options-grid">
          {question.options?.map(option => (
            <button
              key={option}
              className={`option-btn ${value === option ? 'selected' : ''} ${disabled && option === expected ? 'correct' : ''} ${disabled && value === option && option !== expected ? 'wrong' : ''}`}
              onClick={() => !disabled && onChange(option)}
              disabled={disabled}
            >{option}</button>
          ))}
        </div>
      </>
    )
  }

  if (question.type === 'sequence' || question.type === 'drag-drop') {
    const items = question.type === 'sequence' ? question.sequence ?? [] : question.items ?? []
    return (
      <div className="ordered-question">
        <div className="options-grid">
          {items.filter(item => !selectedOrder.includes(item)).map(item => (
            <button key={item} className="option-btn" disabled={disabled} onClick={() => onChange([...selectedOrder, item])}>{item}</button>
          ))}
        </div>
        <ol className="ordered-answer">
          {selectedOrder.map((item, index) => (
            <li key={`${item}-${index}`} draggable={!disabled && question.type === 'drag-drop'}
              onDragStart={event => event.dataTransfer.setData('text/plain', String(index))}
              onDragOver={event => event.preventDefault()}
              onDrop={event => { event.preventDefault(); reorder(Number(event.dataTransfer.getData('text/plain')), index) }}>
              <span>{item}</span>
              <button type="button" aria-label={`Move ${item} up`} disabled={disabled || index === 0} onClick={() => reorder(index, index - 1)}>Up</button>
              <button type="button" aria-label={`Move ${item} down`} disabled={disabled || index === selectedOrder.length - 1} onClick={() => reorder(index, index + 1)}>Down</button>
              <button type="button" aria-label={`Remove ${item}`} disabled={disabled} onClick={() => onChange(selectedOrder.filter((_, selectedIndex) => selectedIndex !== index))}>Remove</button>
            </li>
          ))}
        </ol>
      </div>
    )
  }

  if (question.type === 'matching') {
    const pairs = question.pairs ?? []
    const rightValues = pairs.map(pair => pair.right)
    return (
      <div className="matching-question">
        {pairs.map((pair, index) => (
          <label key={`${pair.left}-${index}`}>
            <span>{pair.left}</span>
            <select value={matchingAnswers[index] ?? ''} disabled={disabled} onChange={event => {
              const next = pairs.map((_, pairIndex) => matchingAnswers[pairIndex] ?? '')
              next[index] = event.target.value
              setMatchingAnswers(next)
              onChange(next.every(Boolean) ? next : '')
            }}>
              <option value="">Choose a match</option>
              {rightValues.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        ))}
      </div>
    )
  }

  if (question.type === 'maze' && question.maze) {
    const { grid, start, goal } = question.maze
    const move = (rowDelta: number, columnDelta: number) => {
      const next = { row: mazePosition.row + rowDelta, column: mazePosition.column + columnDelta }
      if (next.row < 0 || next.row >= grid.length || next.column < 0 || next.column >= grid[next.row]!.length || grid[next.row]![next.column] === '#') return
      setMazePosition(next)
      onChange(next.row === goal.row && next.column === goal.column ? `${next.row},${next.column}` : '')
    }
    return (
      <div className="maze-question">
        <div className="maze-grid" role="grid" style={{ gridTemplateColumns: `repeat(${grid[0]?.length ?? 1}, 2rem)` }}>
          {grid.flatMap((row, rowIndex) => [...row].map((cell, columnIndex) => {
            const isPlayer = mazePosition.row === rowIndex && mazePosition.column === columnIndex
            const isGoal = goal.row === rowIndex && goal.column === columnIndex
            return <span role="gridcell" className={`maze-cell ${cell === '#' ? 'wall' : ''}`} key={`${rowIndex}-${columnIndex}`}>{isPlayer ? 'P' : isGoal ? 'G' : ''}</span>
          }))}
        </div>
        <div className="maze-controls" aria-label="Move through the maze">
          <button type="button" disabled={disabled} onClick={() => move(-1, 0)}>Up</button>
          <button type="button" disabled={disabled} onClick={() => move(0, -1)}>Left</button>
          <button type="button" disabled={disabled} onClick={() => move(1, 0)}>Down</button>
          <button type="button" disabled={disabled} onClick={() => move(0, 1)}>Right</button>
        </div>
        <span className="visually-hidden">Start at {start.row + 1}, {start.column + 1}</span>
      </div>
    )
  }

  return (
    <input
      className="answer-input"
      type={question.type === 'numeric' ? 'number' : 'text'}
      value={typeof value === 'string' ? value : ''}
      onChange={event => onChange(event.target.value)}
      placeholder={question.type === 'numeric' ? 'Enter a number' : 'Type your answer…'}
      disabled={disabled}
    />
  )
}

function QuestPage() {
  const { mode = 'daily' } = useParams()
  const [progress, setProgress] = useProgress()
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<string | string[]>('')
  const [submitted, setSubmitted] = useState(false)
  const [hintVisible, setHintVisible] = useState(false)
  const [feedbackError, setFeedbackError] = useState('')
  const [importedBanks, setImportedBanks] = useState<QuestionBank[]>([])
  const [priorAttempts, setPriorAttempts] = useState<Attempt[]>([])
  const [sessionId] = useState(() => sessionStorage.getItem('activeQuestSession') ?? crypto.randomUUID())
  const [startedAt] = useState(() => sessionStorage.getItem('activeQuestStartedAt') ?? new Date().toISOString())
  const questionStartedAt = useRef(Date.now())
  const navigate = useNavigate()
  useEffect(() => {
    Promise.all([listBanks(), getHistory()]).then(([banks, history]) => {
      setImportedBanks(banks)
      setPriorAttempts(history as Attempt[])
    }).catch(error => setFeedbackError(error instanceof Error ? error.message : 'Local question history could not be loaded.'))
  }, [])
  useEffect(() => { sessionStorage.setItem('activeQuestSession', sessionId) }, [sessionId])

  const category = ['math', 'logic', 'visual', 'puzzle', 'memory'].includes(mode)
    ? `${mode[0].toUpperCase()}${mode.slice(1)}` as Category
    : undefined
  const importedQuestions = importedBanks.flatMap(bank => bank.questions)
  const combinedQuestions = [...questions, ...importedQuestions]
  const pool = category ? combinedQuestions.filter(q => q.category === category) : combinedQuestions
  const targetDifficulty = nextDifficulty('Challenger', [], priorAttempts)
  const adaptiveQuestions = selectQuestions(pool, { category, difficulty: targetDifficulty }, priorAttempts, pool.length)
  const questQuestions = mode === 'daily'
    ? selectQuestions(pool, {}, priorAttempts, 5)
    : mode === 'weekly'
      ? selectQuestions(pool, {}, priorAttempts, 20)
      : adaptiveQuestions.length ? adaptiveQuestions : selectQuestions(pool, { category }, priorAttempts, pool.length)
  const question = questQuestions[index]
  useEffect(() => { setAnswer(''); setSubmitted(false); setHintVisible(false); setFeedbackError(''); questionStartedAt.current = Date.now() }, [index, question?.id])

  if (!question) return <Navigate to="/" replace />

  const submit = () => {
    if ((!answer || Array.isArray(answer) && answer.length === 0) || submitted) return
    setSubmitted(true)
    void next()
  }

  const next = async () => {
    const correct = validateAnswer(question, answer)
    const at = new Date().toISOString()
    const attemptId = crypto.randomUUID()
    try {
      const attempt = await saveAttemptWithReward({
        id: attemptId,
        cloudEventId: attemptId,
        sessionId,
        bankId: question.bankId ?? 'brain-quest-core',
        questionId: question.id,
        answer,
        category: question.category,
        subcategory: question.subcategory,
        difficulty: question.difficulty,
        correct,
        elapsedSeconds: Math.max(0, Math.round((Date.now() - questionStartedAt.current) / 1000)),
        at
      }, correct ? `answer:${question.bankId ?? 'brain-quest-core'}:${question.id}` : undefined, correct ? xpForCorrectAnswer(question) : 0)
      const xp = attempt.xpEarned
      if (!attempt.inserted) {
        setFeedbackError('This answer is already saved for this quest session.')
      } else {
        const allHistory = await getHistory() as LearningAttempt[]
        const sessionHistory = allHistory.filter(attempt => attempt.sessionId === sessionId)
        const finishing = index === questQuestions.length - 1
        let bonusXp = 0
        const bonusSources: string[] = []
        if (finishing && mode === 'daily' && questQuestions.length === 5 && await claimReward(`daily:${at.slice(0, 10)}`, PROGRESSION_CONFIG.dailyCompletionXp)) {
          bonusXp += PROGRESSION_CONFIG.dailyCompletionXp
          bonusSources.push('daily-completion')
        }
        if (finishing && mode === 'weekly' && questQuestions.length >= 5) {
          const week = getWeekKey(new Date(at))
          if (await claimReward(`weekly:${week}`, PROGRESSION_CONFIG.weeklyCompletionXp)) {
            bonusXp += PROGRESSION_CONFIG.weeklyCompletionXp
            bonusSources.push('weekly-completion')
          }
        }
        const activeNodeId = sessionStorage.getItem('activeQuestNode')
        if (finishing && activeNodeId) {
          const node = QUEST_WORLDS.flatMap(world => world.nodes).find(item => item.id === activeNodeId)
          if (node && await claimReward(`node-complete:${activeNodeId}`, node.xpReward)) bonusXp += node.xpReward
          await saveQuestProgress(activeNodeId, 'completed')
        }
        if (finishing && category && mode === category.toLowerCase()) {
          if (await claimReward(`category-first:${category}`, PROGRESSION_CONFIG.firstCategoryCompletionXp)) {
            bonusXp += PROGRESSION_CONFIG.firstCategoryCompletionXp
            bonusSources.push('category-first')
          }
        }
        const priorProgress = progress
        const priorLevel = getLevel(priorProgress.lifetimeXp ?? priorProgress.xp)
        const completedSessions = await listSessionResults()
        const allWithCompletion = finishing ? completedSessions.length + 1 : completedSessions.length
        const lastFour = allHistory.slice(-4)
        const persistedAfterMistakes = lastFour.length === 4 && lastFour.slice(0, 3).every(attempt => !attempt.correct) && lastFour[3].correct ? 1 : 0
        const newAchievements = unlockAchievements(
          { ...priorProgress, recentAnswers: allHistory.map(item => ({ questionId: item.questionId, correct: item.correct, at: item.at })) },
          allHistory,
          allWithCompletion,
          persistedAfterMistakes
        )
        for (const achievement of newAchievements) {
          if (achievement.xpBonus > 0 && await claimReward(`achievement:${achievement.id}`, achievement.xpBonus)) bonusXp += achievement.xpBonus
        }
        const totalXp = xp + bonusXp
        const today = at.slice(0, 10)
        const previousDate = priorProgress.lastActivityDate
        const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
        const categoryAttempted = {
          Math: priorProgress.categoryAttempted?.Math ?? 0,
          Logic: priorProgress.categoryAttempted?.Logic ?? 0,
          Visual: priorProgress.categoryAttempted?.Visual ?? 0,
          Puzzle: priorProgress.categoryAttempted?.Puzzle ?? 0,
          Memory: priorProgress.categoryAttempted?.Memory ?? 0
        }
        categoryAttempted[question.category] += 1
        const nextProgress: PlayerProgress = {
          ...priorProgress,
          xp: priorProgress.xp + totalXp,
          lifetimeXp: (priorProgress.lifetimeXp ?? priorProgress.xp) + totalXp,
          seasonalXp: (priorProgress.seasonalXp ?? 0) + totalXp,
          level: getLevel((priorProgress.lifetimeXp ?? priorProgress.xp) + totalXp),
          attempted: priorProgress.attempted + 1,
          correct: priorProgress.correct + (correct ? 1 : 0),
          stars: priorProgress.stars + (correct ? 1 : 0),
          streak: previousDate === today ? priorProgress.streak : previousDate === yesterday ? priorProgress.streak + 1 : 1,
          lastActivityDate: today,
          dailyCompleted: mode === 'daily'
            ? Math.min((priorProgress.dailyProgressDate === today ? priorProgress.dailyCompleted : 0) + 1, 5)
            : priorProgress.dailyProgressDate === today ? priorProgress.dailyCompleted : 0,
          dailyProgressDate: today,
          weeklyCompleted: mode === 'weekly'
            ? Math.min((priorProgress.weeklyProgressKey === getWeekKey(new Date(at)) ? priorProgress.weeklyCompleted : 0) + 1, 20)
            : priorProgress.weeklyProgressKey === getWeekKey(new Date(at)) ? priorProgress.weeklyCompleted : 0,
          weeklyProgressKey: getWeekKey(new Date(at)),
          categoryCorrect: { ...priorProgress.categoryCorrect, [question.category]: priorProgress.categoryCorrect[question.category] + (correct ? 1 : 0) },
          categoryAttempted,
          unlockedAchievements: [...(priorProgress.unlockedAchievements ?? []), ...newAchievements.map(item => ({ id: item.id, unlockedAt: at }))],
          recentAnswers: [{ questionId: question.id, correct, at }, ...priorProgress.recentAnswers].slice(0, 100)
        }
        setProgress(nextProgress)
        if (finishing) {
          await saveSessionResult({
            id: sessionId, questType: mode, category, startedAt, completedAt: at,
            attempted: sessionHistory.length, correct: sessionHistory.filter(item => item.correct).length,
            xpEarned: sessionHistory.reduce((sum, item) => sum + (Number((item as LearningAttempt & { xpEarned?: number }).xpEarned) || 0), 0) + bonusXp
          })
          sessionStorage.removeItem('activeQuestNode')
        }
        const previousAttempts = allHistory.slice(0, -1)
        const previousCorrect = previousAttempts.filter(item => item.correct).length
        const previousAccuracy = previousAttempts.length ? previousCorrect / previousAttempts.length : 0
        const currentAccuracy = allHistory.length ? allHistory.filter(item => item.correct).length / allHistory.length : 0
        const earnedLevel = getLevel((priorProgress.lifetimeXp ?? priorProgress.xp) + totalXp)
        const message = newAchievements[0]
          ? appreciationFor('achievement', newAchievements[0].title)
          : earnedLevel !== priorLevel
            ? appreciationFor('level', earnedLevel)
            : bonusSources.includes('weekly-completion')
              ? appreciationFor('weekly')
              : bonusSources.includes('category-first')
                ? appreciationFor('first-completion', `${category} Quest`)
                : finishing && mode === 'daily' && bonusSources.includes('daily-completion')
                  ? appreciationFor('first-completion', 'Daily Brain Quest')
                  : correct && ['Master', 'Genius'].includes(question.difficulty)
                    ? appreciationFor('hard-quest')
                    : previousAttempts.length > 0 && currentAccuracy > previousAccuracy
                      ? appreciationFor('improvement')
                      : correct && allHistory.filter(item => item.correct).length === 1
                        ? appreciationFor('first-correct')
                        : ''
        if (message) publishAppreciation(message)
        window.dispatchEvent(new Event('brain-quest-data'))
      }
    } catch (error) {
      setFeedbackError(error instanceof Error ? error.message : 'The answer could not be saved. Please try again.')
    }
  }

  const correct = submitted && validateAnswer(question, answer)

  return (
    <div className="quest-page">
      <div className="quest-toolbar">
        <button className="back-btn" onClick={() => navigate(-1)}><ArrowLeft size={18} /> Quest map</button>
        <div className="quest-progress"><span style={{ width: `${((index + (submitted ? 1 : 0)) / questQuestions.length) * 100}%` }} /></div>
        <div className="question-count"><b>{index + 1}</b> / {questQuestions.length}</div>
      </div>

      <AnimatePresence mode="wait">
        <motion.article className="question-card" key={question.id} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }}>
          <div className="question-meta">
            <span className={`category-tag ${categoryMeta[question.category].color}`}>{question.category}</span>
            <span>{question.difficulty}</span>
            <span>{question.skill}</span>
          </div>
          <h1>{question.text}</h1>

          <QuestionRenderer key={`${question.bankId ?? 'brain-quest-core'}:${question.id}`} question={question} value={answer} onChange={setAnswer} disabled={submitted} />

          {hintVisible && <div className="hint-box"><Lightbulb size={18} /><span>{question.hint}</span></div>}

          {submitted && (
            <motion.div className={`feedback ${correct ? 'success' : 'retry'}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <strong>{correct ? 'Fantastic thinking!' : 'Almost there — great try!'}</strong>
              <p>{question.explanation}</p>
            </motion.div>
          )}
          {feedbackError && <p className="inline-error" role="alert">{feedbackError}</p>}

          <div className="question-actions">
            {!submitted ? (
              <>
                <button className="hint-btn" onClick={() => setHintVisible(v => !v)}><Lightbulb size={17} /> Hint</button>
                <button className="primary-btn" onClick={submit} disabled={!answer || Array.isArray(answer) && answer.length === 0}>Submit answer</button>
              </>
            ) : (
              feedbackError && !feedbackError.startsWith('This answer is already saved')
                ? <button className="primary-btn" onClick={() => { setFeedbackError(''); void next() }}>Retry saving</button>
                : <button className="primary-btn" onClick={() => index === questQuestions.length - 1 ? navigate('/complete') : setIndex(i => i + 1)}>
                  {index === questQuestions.length - 1 ? 'Finish quest' : 'Next challenge'} <ChevronRight size={18} />
                </button>
            )}
          </div>
        </motion.article>
      </AnimatePresence>
    </div>
  )
}

function ProgressPage() {
  const [progress] = useProgress()
  const [history, setHistory] = useState<LearningAttempt[]>([])
  useEffect(() => { getHistory().then(items => setHistory(items as LearningAttempt[])).catch(() => setHistory([])) }, [])
  const accuracy = progress.attempted ? Math.round((progress.correct / progress.attempted) * 100) : 0
  const skillMastery = masteryBySubcategory(history)
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - (6 - index))
    const key = date.toISOString().slice(0, 10)
    return { label: date.toLocaleDateString(undefined, { weekday: 'short' }), count: history.filter(item => item.at?.slice(0, 10) === key).length }
  })
  const maxActivity = Math.max(1, ...days.map(day => day.count))
  return (
    <div className="inner-page">
      <div className="page-heading"><div><span className="kicker">Brain report</span><h1>My Progress</h1></div></div>
      <div className="stat-grid">
        <div className="stat-card"><span className="stat-icon mint"><Zap /></span><div><strong>{progress.lifetimeXp ?? progress.xp}</strong><p>Lifetime XP</p></div></div>
        <div className="stat-card"><span className="stat-icon purple"><Trophy /></span><div><strong>{accuracy}%</strong><p>Accuracy</p></div></div>
        <div className="stat-card"><span className="stat-icon orange"><Flame /></span><div><strong>{progress.streak}</strong><p>Day streak</p></div></div>
        <div className="stat-card"><span className="stat-icon pink"><Star /></span><div><strong>{progress.stars}</strong><p>Stars earned</p></div></div>
      </div>
      <div className="report-grid">
        <section className="report-card">
          <h2>Quest strengths</h2>
          {(Object.keys(progress.categoryCorrect) as Category[]).map(category => (
            <div className="strength-row" key={category}>
              <span>{category}</span>
              <div className="progress-track"><motion.span initial={{ width: 0 }} animate={{ width: `${Math.round(masteryByCategory(history)[category].accuracy * 100)}%` }} /></div>
              <strong>{progress.categoryCorrect[category]} correct</strong>
            </div>
          ))}
        </section>
        <section className="report-card activity-card">
          <h2>Recent activity</h2>
          <div className="activity-bars">
            {days.map(day => (
              <div key={day.label}><motion.span initial={{ height: 0 }} animate={{ height: `${Math.max(6, day.count / maxActivity * 100)}%` }} /><small>{day.label}</small></div>
            ))}
          </div>
        </section>
      </div>
      <section className="report-card skill-mastery-card">
        <h2>Skill mastery</h2>
        {Object.keys(skillMastery).length === 0 ? <div className="empty-state">Answer questions across multiple sessions to build mastery evidence.</div> :
          Object.entries(skillMastery).map(([skill, result]) => (
            <div className="strength-row" key={skill}>
              <span>{skill}</span><div className="progress-track"><motion.span initial={{ width: 0 }} animate={{ width: `${Math.round(result.accuracy * 100)}%` }} /></div>
              <strong>{result.mastered ? 'Mastered' : `${result.attempts} attempts`}</strong>
            </div>
          ))}
      </section>
    </div>
  )
}

function CompletePage() {
  const [progress] = useProgress()
  const message = localStorage.getItem('brain-quest-appreciation')
  return (
    <div className="complete-page">
      <motion.div className="celebration" initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
        <div className="trophy-burst"><Trophy size={52} /></div>
        <span className="kicker">Quest complete</span>
        <h1>Brilliant work, Adhwith!</h1>
        <p>{message ?? 'You kept exploring and stretched your thinking.'}</p>
        <div className="earned-row">
          <div><Star fill="#f4b83f" /><strong>{progress.stars}</strong><span>Total stars</span></div>
          <div><Zap fill="#6c63ff" /><strong>{progress.lifetimeXp ?? progress.xp}</strong><span>Lifetime XP</span></div>
          <div><Flame fill="#ff9b50" /><strong>{progress.streak}</strong><span>Streak</span></div>
        </div>
        <Link className="primary-btn" to="/">Return to dashboard</Link>
      </motion.div>
    </div>
  )
}

function ParentPage() {
  const [progress] = useProgress()
  const [gate, setGate] = useState(false)
  const [pin, setPin] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const accuracy = progress.attempted ? Math.round(progress.correct / progress.attempted * 100) : 0
  const categoriesByAccuracy = (Object.keys(progress.categoryCorrect) as Category[]).map(category => ({
    category,
    accuracy: (progress.categoryAttempted?.[category] ?? 0) ? progress.categoryCorrect[category] / (progress.categoryAttempted?.[category] ?? 1) : 0
  })).sort((a, b) => b.accuracy - a.accuracy)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) setAuthError(error.message)
      else setGate(Boolean(data.session))
    })
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setGate(Boolean(session)))
    return () => data.subscription.unsubscribe()
  }, [])

  const openParent = async () => {
    setAuthError('')
    if (supabaseConfigured) {
      setAuthLoading(true)
      try {
        await signInParent(email, password)
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : 'Parent sign-in failed.')
      } finally {
        setAuthLoading(false)
      }
      return
    }
    if (pin.length === 4 && pin === (import.meta.env.VITE_LOCAL_PARENT_PIN || '1234')) {
      sessionStorage.setItem('brain-quest-parent-auth', 'true')
      setGate(true)
    } else {
      setAuthError('That parent PIN did not match.')
    }
  }

  if (!gate) {
    return (
      <div className="gate-page">
        <div className="gate-card">
          <span className="gate-icon"><LockKeyhole /></span>
          <h1>Parent access</h1>
          {supabaseConfigured ? <>
            <p>Sign in with the parent account to manage private family data.</p>
            <input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="Parent email" />
            <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" />
            <button className="primary-btn" onClick={() => { void openParent() }} disabled={authLoading}>{authLoading ? 'Signing in…' : 'Sign in'}</button>
            <small>Create/invite the parent account in Supabase Auth first.</small>
          </> : <>
            <p>Enter the four-digit parent PIN for this local-only browser.</p>
            <input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value)} placeholder="••••" />
            <button className="primary-btn" onClick={openParent}>Open dashboard</button>
            <small>Local-only starter PIN: 1234. Configure Supabase for account security.</small>
          </>}
          {authError && <p className="inline-error" role="alert">{authError}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="inner-page">
      <div className="page-heading"><div><span className="kicker">Parent dashboard</span><h1>Learning overview</h1></div><div className="page-actions"><Link className="outline-btn" to="/question-banks">Question banks</Link><button className="outline-btn" onClick={() => window.print()}>Print report</button>{supabaseConfigured && <button className="outline-btn" onClick={() => { void signOutParent() }}>Sign out</button>}</div></div>
      <div className="stat-grid">
        <div className="stat-card"><span className="stat-icon mint"><BarChart3 /></span><div><strong>{progress.attempted}</strong><p>Questions attempted</p></div></div>
        <div className="stat-card"><span className="stat-icon purple"><Trophy /></span><div><strong>{progress.correct}</strong><p>Correct answers</p></div></div>
        <div className="stat-card"><span className="stat-icon orange"><Zap /></span><div><strong>{accuracy}%</strong><p>Accuracy</p></div></div>
        <div className="stat-card"><span className="stat-icon pink"><Gift /></span><div><strong>{progress.unlockedAchievements?.length ?? 0}</strong><p>Badges earned</p></div></div>
      </div>
      <div className="report-grid">
        <section className="report-card"><h2>Category performance</h2>{categoriesByAccuracy.map(({ category, accuracy: categoryAccuracy }) => <div className="strength-row" key={category}><span>{category}</span><div className="progress-track"><span style={{ width: `${Math.round(categoryAccuracy * 100)}%` }} /></div><strong>{Math.round(categoryAccuracy * 100)}% · {progress.categoryAttempted?.[category] ?? 0}</strong></div>)}</section>
        <section className="report-card"><h2>Learning insights</h2><p className="recommendation"><b>Strength:</b> {categoriesByAccuracy[0]?.accuracy ? `${categoriesByAccuracy[0].category} (${Math.round(categoriesByAccuracy[0].accuracy * 100)}% accuracy)` : 'Keep exploring to collect learning evidence.'}</p><p className="recommendation"><b>Practice:</b> {categoriesByAccuracy.filter(item => (progress.categoryAttempted?.[item.category] ?? 0) > 0).at(-1)?.category ?? 'Try a new category when you are ready.'}</p></section>
      </div>
    </div>
  )
}

function QuestionBankManager() {
  const [, setPlayerProgress] = useProgress()
  const [banks, setBanks] = useState<QuestionBank[]>([])
  const [preview, setPreview] = useState<QuestionBank | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [fileName, setFileName] = useState('')
  const [authorized, setAuthorized] = useState(false)
  const [checkingAccess, setCheckingAccess] = useState(true)
  const [notice, setNotice] = useState('')

  const refresh = () => listBanks().then(setBanks).catch(error => {
    setErrors([error instanceof Error ? error.message : 'Could not load local banks.'])
  })
  useEffect(() => { refresh() }, [])
  useEffect(() => {
    if (!supabaseConfigured) {
      setAuthorized(sessionStorage.getItem('brain-quest-parent-auth') === 'true')
      setCheckingAccess(false)
      return
    }
    getParentSession().then(session => setAuthorized(Boolean(session))).catch(error => {
      setErrors([error instanceof Error ? error.message : 'Could not verify parent access.'])
    }).finally(() => setCheckingAccess(false))
  }, [])

  const upload = async (file?: File) => {
    if (!file) return
    setFileName(file.name)
    setErrors([])
    setPreview(null)
    try {
      const text = await file.text()
      const result = validateQuestionBank(JSON.parse(text))
      if (!result.valid) setErrors(result.errors)
      else setPreview({ ...result.bank!, sourceFileName: file.name, sourceJson: text })
    } catch {
      setErrors(['The file is not valid JSON.'])
    }
  }

  const importBank = async () => {
    if (!preview) return
    if (banks.some(bank => bank.bankId === preview.bankId) && !window.confirm(`Replace the existing "${preview.title}" bank?`)) return
    try {
      await saveBank(preview)
      setPreview(null)
      setFileName('')
      await refresh()
      const sync = await syncPendingData()
      if (sync.status === 'error') setNotice(`Saved on this device. Cloud sync will retry: ${sync.message}`)
      else setNotice(sync.message)
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'The bank could not be saved locally.'])
    }
  }

  const exportBank = (bank: QuestionBank) => {
    const blob = new Blob([JSON.stringify(serializeQuestionBank(bank), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${bank.bankId}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportBackup = async () => {
    try {
      const backup = await exportLocalBackup()
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'brain-quest-backup.json'
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Backup export failed.'])
    }
  }

  const restoreBackup = async (file?: File) => {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>
      if (parsed.schemaVersion !== '1.0' || !Array.isArray(parsed.banks) || !Array.isArray(parsed.history) ||
          !Array.isArray(parsed.sessions) || !Array.isArray(parsed.questProgress) || !Array.isArray(parsed.rewards) || !Array.isArray(parsed.bankDeletions)) {
        throw new Error('Backup version or required data collections are missing.')
      }
      const restoredBanks: QuestionBank[] = []
      for (const rawBank of parsed.banks) {
        const bank = rawBank as QuestionBank
        const raw = bank.sourceJson ? JSON.parse(bank.sourceJson) : serializeQuestionBank(bank)
        const result = validateQuestionBank(raw)
        if (!result.valid) throw new Error(`Invalid bank "${bank.title}": ${result.errors.join('; ')}`)
        restoredBanks.push({ ...result.bank!, importedAt: bank.importedAt, sourceFileName: bank.sourceFileName, sourceJson: bank.sourceJson, cloudSynced: false })
      }
      if (!window.confirm('Restore this backup? Existing local banks and progress will be replaced.')) return
      await restoreLocalBackup({
        banks: restoredBanks,
        history: parsed.history as Record<string, unknown>[],
        sessions: parsed.sessions as Record<string, unknown>[],
        questProgress: parsed.questProgress as Record<string, unknown>[],
        progress: parsed.progress as PlayerProgress | undefined,
        rewards: parsed.rewards as Record<string, unknown>[],
        bankDeletions: parsed.bankDeletions as string[]
      })
      setPlayerProgress(parsed.progress ? { ...defaultProgress, ...(parsed.progress as PlayerProgress) } : defaultProgress)
      await refresh()
      setNotice('Backup restored on this device. Cloud sync will reconcile it after sign-in.')
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Backup restore failed.'])
    }
  }

  const categories = preview ? [...new Set(preview.questions.map(q => q.category))] : []
  const difficultyCounts = preview ? preview.questions.reduce<Record<string, number>>((counts, q) => {
    counts[q.difficulty] = (counts[q.difficulty] ?? 0) + 1
    return counts
  }, {}) : {}

  if (checkingAccess) return <div className="inner-page"><div className="empty-state">Checking parent access…</div></div>
  if (!authorized) return <Navigate to="/parent" replace />

  return (
    <div className="inner-page">
      <div className="page-heading"><div><span className="kicker">Parent tools</span><h1>Question Bank Manager</h1></div><div className="page-actions"><button className="outline-btn" onClick={() => { void exportBackup() }}>Export backup</button><label className="outline-btn restore-label">Restore backup<input type="file" accept=".json,application/json" onChange={event => restoreBackup(event.target.files?.[0])} /></label></div></div>
      {notice && <div className="appreciation-banner" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
      <section className="import-panel">
        <label className="upload-zone">
          <Gift size={28} />
          <b>Upload a JSON question bank</b>
          <span>{fileName || 'Choose a .json file'}</span>
          <input type="file" accept=".json,application/json" onChange={e => upload(e.target.files?.[0])} />
        </label>
        {errors.length > 0 && (
          <div className="validation-errors"><strong>Import rejected</strong>{errors.map((error, i) => <p key={i}>{error}</p>)}</div>
        )}
        {preview && (
          <div className="bank-preview">
            <div><span className="kicker">Preview</span><h2>{preview.title}</h2><p>{preview.description}</p></div>
            <div className="preview-stats">
              <div><strong>{preview.questions.length}</strong><span>Questions</span></div>
              <div><strong>{categories.join(', ')}</strong><span>Categories</span></div>
            </div>
            <div className="difficulty-preview">{Object.entries(difficultyCounts).map(([level, count]) => <span key={level}>{level}: <b>{count}</b></span>)}</div>
            {banks.some(bank => bank.bankId === preview.bankId) && <p className="replace-warning">An existing bank has this ID. Importing will replace it.</p>}
            <button className="primary-btn" onClick={() => { void importBank() }}>Confirm import</button>
          </div>
        )}
      </section>
      <section className="bank-list">
        <h2>Imported banks</h2>
        {banks.length === 0 ? <div className="empty-state">No imported banks yet.</div> : banks.map(bank => (
          <div className="bank-row" key={bank.bankId}>
            <div><strong>{bank.title}</strong><span>{bank.questions.length} questions • {bank.category} • Imported {bank.importedAt ? new Date(bank.importedAt).toLocaleDateString() : 'recently'}</span></div>
            <button onClick={() => exportBank(bank)}>Export</button>
            <button className="danger-btn" onClick={() => {
              if (window.confirm(`Delete "${bank.title}" from this device?`)) {
                deleteBank(bank.bankId).then(async () => {
                  await refresh()
                  const sync = await syncPendingData()
                  if (sync.status === 'error') setNotice(`Deleted locally. Cloud deletion will retry: ${sync.message}`)
                  else setNotice(sync.message)
                  window.dispatchEvent(new Event('brain-quest-data'))
                }).catch(error => setErrors([error instanceof Error ? error.message : 'Could not delete the bank.']))
              }
            }}>Delete</button>
          </div>
        ))}
      </section>
    </div>
  )
}

export default function App() {
  return (
    <ProgressProvider>
      <Shell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/quest/:mode" element={<QuestPage />} />
          <Route path="/progress" element={<ProgressPage />} />
          <Route path="/parent" element={<ParentPage />} />
          <Route path="/question-banks" element={<QuestionBankManager />} />
          <Route path="/complete" element={<CompletePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Shell>
    </ProgressProvider>
  )
}
