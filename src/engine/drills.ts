export const SERIES_LENGTH = 5
export const ATTEMPT_SECONDS = 18
export function seriesFinished(drill?: { series?: boolean[] } | null) {
  return drill?.series?.length === SERIES_LENGTH
}
