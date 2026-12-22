import type { LessonDemo, LessonModel, LessonRun } from './lesson'
import { experiment } from './labExperiment'
import { demonstrate } from './labShow'
import { compare } from './labResult'
import './lab.css'

export type LabState = {
  step: 'radius' | 'cargo' | 'show' | 'result'
  model: LessonModel
  attempt: number
  canShort?: boolean
  result?: {
    passed: boolean
    delivered: number
    single: number
    updates: number
    manualDelivered: number
    manualCargo: number
    run?: LessonRun
  }
  mode: 'touch' | 'stick'
}
export type LabAction =
  | { op: 'radius' | 'cargo' | 'retry' | 'reset' | 'save' }
  | { op: 'train'; demo: LessonDemo; mode: 'touch' | 'stick' | 'keyboard' }

export type LabView = {
  root: HTMLElement
  state: LabState
  signal: AbortSignal
  find: <T extends HTMLElement = HTMLElement>(selector: string) => T
  submit: (action: LabAction, saved?: () => void) => void
}

export function mountLab(
  root: HTMLElement,
  state: LabState,
  send: (action: LabAction) => Promise<void>,
): () => void {
  const life = new AbortController()
  const shell = document.createElement('div')
  shell.className = 'clab'
  shell.dataset.step = state.step
  const body = document.createElement('div')
  body.className = 'clab-body'
  const wait = document.createElement('div')
  wait.className = 'clab-wait'
  wait.setAttribute('role', 'status')
  wait.hidden = true
  shell.append(body, wait)
  const alert = document.createElement('div')
  alert.className = 'clab-error'
  alert.setAttribute('role', 'alert')
  alert.hidden = true
  shell.append(alert)
  root.replaceChildren(shell)

  async function submit(action: LabAction, saved?: () => void) {
    if (life.signal.aborted || body.inert) return
    body.inert = true
    alert.hidden = true
    wait.hidden = action.op === 'radius'
    wait.textContent =
      action.op === 'train' ? 'Курьер повторяет показ и проходит проверку…' : 'Сохраняем…'
    try {
      await send(action)
      if (!life.signal.aborted && action.op === 'radius') {
        shell.dataset.step = 'cargo'
        saved?.()
      }
    } catch (e) {
      if (life.signal.aborted) return
      const again = document.createElement('button')
      again.textContent = 'Повторить отправку'
      again.onclick = () => {
        body.inert = false
        submit(action, saved)
      }
      const close = document.createElement('button')
      close.textContent = 'Закрыть'
      close.onclick = () => {
        alert.hidden = true
        body.inert = false
      }
      alert.replaceChildren(e instanceof Error ? e.message : 'Нет связи.', again, close)
      alert.hidden = false
    } finally {
      body.inert = !alert.hidden
      wait.hidden = true
    }
  }
  const view: LabView = {
    root: body,
    state,
    signal: life.signal,
    find: <T extends HTMLElement>(selector: string) => body.querySelector<T>(selector)!,
    submit,
  }
  if (state.step === 'result') compare(view)
  else if (state.step === 'show') demonstrate(view)
  else experiment(view)
  body.querySelector('h2')?.focus({ preventScroll: true })
  return () => {
    life.abort()
    shell.remove()
  }
}
