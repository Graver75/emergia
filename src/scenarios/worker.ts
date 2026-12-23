import { compare, type Job } from './trials'
self.onmessage = ({ data }: { data: Job }) => {
  try {
    let last = -1
    const value = compare(data, (n) => {
      const percent = Math.round(n * 100)
      if (percent !== last) self.postMessage({ percent })
      last = percent
    })
    self.postMessage(data.lessons.length ? value : { report: value.report })
  } catch (e) {
    self.postMessage({ error: (e as Error).message })
  }
}
