const paths: Record<string, string> = {
  boost: 'M3 5l7 7-7 7h5l7-7-7-7zM14 5l7 7-7 7',
  map: 'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16',
  lab: 'M9 3h6m-5 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',
  tech: 'M12 7V2M5 19l4-4m6 0 4 4M7 11H2m20 0h-5M8 9l4-2 4 2v5l-4 2-4-2zM4 17v4h4m8 0h4v-4',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21q0-7 8-7t8 7',
  settings:
    'M10 2h4l1 3 3 1 2-1 2 4-2 2v3l2 2-2 3-3-1-2 1-1 3h-4l-1-3-3-1-2 1-2-3 2-2v-3L2 9l2-4 2 1 3-1zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  aim: 'M12 1v6m0 10v6M1 12h6m10 0h6M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 12h.1',
  hex: 'M12 2l9 5v10l-9 5-9-5V7zM8 10l4-2 4 2v4l-4 2-4-2z',
  next: 'M4 12h16m-6-6 6 6-6 6',
  drill: 'M12 2l-1 3 6-2-2 3 6 1-3 2 4 5-4-1 2 6-4-2-1 5-2-3-6 2 2-4-6-1 3-2-4-5 4 1-1-6 4 3zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  back: 'M20 12H4m6-6-6 6 6 6',
  chev: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  chip: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  pulse: 'M1 13h5l4-10 4 18 3-8h6',
  col: 'M12 2l4 2v5l-4 2-4-2V4zM6 13l4 2v5l-4 2-4-2v-5zM18 13l4 2v5l-4 2-4-2v-5z',
  net: 'M6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M6 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M22 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 10l6 2-6 2M6 6l12 6-12 6',
  history: 'M2 4v6h6M3 10a9 9 0 1 1 2 8M12 6v6l4 2',
  layer: 'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  chart: 'M2 2v19h20M6 16l5-6 4 2 6-8',
  cross: 'M6 6l12 12M6 18 18 6',
  plus: 'M4 12h16M12 4v16',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10',
  save: 'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7',
  spark: 'M12 1Q12 12 23 12Q12 12 12 23Q12 12 1 12Q12 12 12 1Z',
  pilot: 'M12 2l9 19-9-5-9 5z',
  edit: 'M3 21l1-6L17 2l5 5L9 20zM14 5l5 5',
  flag: 'M5 22V3q4-2 8 0t8 0v10q-4 2-8 0t-8 0',
  folder: 'M2 5h8l2 3h10v12H2z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  tree: 'M8 12H3m18-7h-5q-4 0-4 4v6q0 4 4 4h5m-9-7H8M1 10h4v4H1zM19 3h4v4h-4zM19 17h4v4h-4z',
  clip: 'M3 4h18v16H3zM10 9l5 3-5 3z',
  check: 'M4 12l5 5L20 6',
  expand: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  collapse: 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  play: 'M6 4l13 8-13 8z',
  adjust: 'M2 7h6m4 0h10M2 17h10m4 0h6M8 4h4v6H8zM12 14h4v6h-4z',
  star: 'M12 2l3 7 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  bars: 'M3 6h18M3 12h18M3 18h18',
  plan: 'M3 5l2 2 3-4M3 12l2 2 3-4M3 19l2 2 3-4M12 5h9M12 12h9M12 19h6',
}

// Keys come from the interface, never from a player's label.
export function cosIcon(name: string, size = 18) {
  const d = Object.hasOwn(paths, name) ? paths[name] : ''
  if (!d) return ''
  return `<svg class="cos-icon" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${name === 'spark' || name === 'play' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`
}
