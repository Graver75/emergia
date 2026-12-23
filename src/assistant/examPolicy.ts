export type Strictness = 'quick' | 'balanced' | 'strict'
export type Verdict = 'passed' | 'failed' | 'unclear'
export type ExamSettings = { min: number; max: number; threshold: number }

export function examSettings(strictness: Strictness = 'balanced'): ExamSettings {
  switch (strictness) {
    case 'quick':
      return { min: 2, max: 5, threshold: 0.6 }
    case 'balanced':
      return { min: 3, max: 8, threshold: 0.75 }
    case 'strict':
      return { min: 5, max: 12, threshold: 0.9 }
    default:
      throw Error('Проверь строгость экзамена')
  }
}

// All maps are selected independently of the result. Unanimity is sufficient
// at the minimum. Mixed results must secure enough wins for the whole bank.
// One win short at the limit is inconclusive, never a pass.
export function examVerdict(policy: ExamSettings, wins: number, count: number): Verdict | undefined {
  const { min, max, threshold } = policy
  if (count < min) return
  if (wins === count) return 'passed'
  if (!wins) return 'failed'
  const needed = Math.ceil(threshold * max)
  if (wins >= needed) return 'passed'
  if (wins + max - count < needed - 1) return 'failed'
  if (count === max) return 'unclear'
}

export function overallVerdict(
  skills: { status?: Verdict; passed: boolean; required?: boolean }[],
): Verdict {
  const required = skills.filter((s) => s.required !== false)
  if (required.some((s) => !s.passed && s.status !== 'unclear')) return 'failed'
  if (!required.length || required.some((s) => s.status === 'unclear')) return 'unclear'
  return 'passed'
}
