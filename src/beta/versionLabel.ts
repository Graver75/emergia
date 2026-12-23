export type VersionNumbers = { versionNumbers?: Record<number, number> }

// Keep publication ids for requests, and show the same number as «Мои виды».
export function versionLabel(profile: VersionNumbers, publication: number) {
  if (publication === 0) return 'Заводская'
  return 'v' + (profile.versionNumbers?.[publication] ?? publication)
}
