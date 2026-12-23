import type { Snapshot } from '../protocol/snapshot'
export function trackCourses(rows: Snapshot['courseResults']): void
export function trackLesson(progress: Snapshot['lessonProgress']): void
