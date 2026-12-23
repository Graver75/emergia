import { randomUUID } from 'node:crypto'

// The connection owns the controls. Never accept a driver ID from a client.
export function operatorSocket(c, run) {
  const driver = randomUUID()
  let hidden = false, piloting = false, heartbeat
  const neutral = { op: 'operator', action: 'move', x: 0, y: 0 }
  // Browsers throttle JS in background tabs, but still answer WebSocket pings.
  function syncHeartbeat() {
    if (!hidden || !piloting || c.readyState !== 1) {
      clearInterval(heartbeat)
      heartbeat = undefined
    } else if (!heartbeat) {
      heartbeat = setInterval(() => {
        if (c.readyState === 1) c.ping('pilot')
      }, 2000)
      void dispatch(neutral)
    }
  }
  c.on('pong', (data) => {
    if (heartbeat && data.toString() === 'pilot') void dispatch(neutral)
  })
  let start = 0,
    count = 0
  function send(operatorAck) {
    if (c.readyState === 1 && operatorAck) c.send(JSON.stringify({ operatorAck }))
  }
  async function dispatch(msg) {
    try {
      const ack = await run({ driver, msg })
      if (ack?.pilot) {
        piloting = ack.pilot.phase !== 'exit'
        syncHeartbeat()
      }
      send(ack)
    } catch (e) {
      if (msg === neutral) {
        piloting = false
        syncHeartbeat()
        return
      }
      send({ error: e.message })
    }
  }
  c.on('close', () => {
    clearInterval(heartbeat)
    heartbeat = undefined
    void dispatch(null)
  })
  return (m) => {
    if (m.op === 'visibility') {
      hidden = !!m.hidden
      syncHeartbeat()
      return
    }
    if (hidden) return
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
