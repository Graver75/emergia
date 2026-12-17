import * as tf from '@tensorflow/tfjs'
import '@tensorflow/tfjs-backend-wasm'
import { create, forward } from '../../src/brain/net'
import data from '../fixtures/ppo.json'
const b = create(data.model.spec, { seed: 1 }, data.model.weights)
const samples = data.rows.slice(0, 32).map((r) => r.obs)
function bench(fn: () => number) {
  for (let i = 0; i < 20; i++) fn()
  const start = performance.now()
  let sum = 0
  for (let i = 0; i < 500; i++) sum += fn()
  return { msPerBatch: (performance.now() - start) / 500, sum }
}
const ts = bench(() =>
  samples.reduce((a, x) => {
    const f = forward(b, x)
    return a + f.mean[0] + f.logits[0] + f.value
  }, 0),
)
console.log('Float32Array', ts)
async function run() {
  for (const backend of ['cpu', 'wasm']) {
    if (!(await tf.setBackend(backend))) throw Error(backend)
    await tf.ready()
    const input = tf.tensor2d(samples)
    const p: Record<string, tf.Tensor2D> = {}
    for (const [k, v] of Object.entries(b.p)) {
      if (k === 'log_std') continue
      const n = k.endsWith('weight') ? b.p[k.replace('weight', 'bias')].length : 1
      p[k] = tf.tensor2d(v, [n, v.length / n])
    }
    function linear(x: tf.Tensor2D, k: string) {
      return tf.add(tf.matMul(x, p[k + '.weight'], false, true), p[k + '.bias']) as tf.Tensor2D
    }
    const result = bench(() =>
      tf.tidy(() => {
        const h = tf.tanh(linear(input, 'hidden.0'))
        const a = linear(h, 'policy_mean').dataSync(),
          b = linear(h, 'policy_binary').dataSync(),
          v = linear(h, 'value_head').dataSync()
        let sum = 0
        for (let i = 0; i < samples.length; i++) sum += a[i * 2] + b[i] + v[i]
        return sum
      }),
    )
    console.log(backend, result)
    if (Math.abs(result.sum - ts.sum) > 500 * 32 * 1e-5) throw Error('Forward mismatch')
    tf.dispose([input, ...Object.values(p)])
  }
}
void run()
