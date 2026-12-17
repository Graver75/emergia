import { randomUUID } from 'node:crypto'

// The connection owns the controls. Never accept a driver ID from a client.
export function operatorSocket(c, run) {
  const driver = randomUUID()
  let start = 0,
    count = 0
  function send(operatorAck) {
    if (c.readyState === 1 && operatorAck) c.send(JSON.stringify({ operatorAck }))
  }
  async function dispatch(msg) {
    try {
      send(await run({ driver, msg }))
    } catch (e) {
      send({ error: e.message })
    }
  }
  c.on('close', () => void dispatch(null))
  return (m) => {
    if (m.op !== 'operator' && m.op !== 'marker') return
    const now = Date.now()
    if (now - start >= 1000) {
      count = 0
      start = now
    }
    if (++count > 30) return
    void dispatch(m)
  }
}
