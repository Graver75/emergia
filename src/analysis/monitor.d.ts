export const showFunctions: boolean
export function bindMonitor(
  w: Window,
  load: (watch: { kind: string; id: number; species: number }) => Promise<any>,
): void
export function inspectNetwork(input: unknown, options?: { mode?: string }): Promise<void>
