import { runPair, type Plan } from './paired'
import { clipPair } from './pairClip'
let plan: Plan
self.onmessage = ({ data }) => {
  plan = data.plan ?? plan
  const { index } = data
  try {
    const pair = plan.source
      ? clipPair(plan.frame, plan.goal, plan.probe, plan.source)
      : runPair(plan, index)
    self.postMessage({ index, pair })
  } catch (e) {
    self.postMessage({ index, error: (e as Error).message })
  }
}
