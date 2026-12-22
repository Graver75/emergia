import { bounds, type Kit } from '../engine/design'

/** The constructor and its guided preview edit the same kit parameters. */
export function equipmentRange(
  kit: Kit,
  key: keyof typeof bounds,
  label: string,
  onChange: () => void,
  [min, max]: readonly number[] = bounds[key],
) {
  const line = document.createElement('label')
  const input = document.createElement('input')
  const reading = document.createElement('output')
  input.type = 'range'
  input.min = String(min)
  input.max = String(max)
  input.step = key === 'core' ? '100' : '1'
  input.dataset.parameter = key
  input.setAttribute('aria-label', label)
  input.value = String(kit[key])
  reading.textContent = String(+kit[key]!.toFixed(2))
  input.oninput = () => {
    kit[key] = input.valueAsNumber
    reading.textContent = input.value
    delete kit.classic
    onChange()
  }
  line.append(label, input, reading)
  return { line, input }
}
