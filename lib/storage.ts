// chrome.storage.local helpers for persisting transcripts and state

import type {
  WeekTranscript,
  ExtractionProgress,
  InjectionStatus,
} from "./types";

const STORAGE_KEYS = {
  transcripts: "transcripts",
  extractionProgress: "extractionProgress",
  injectionStatus: "injectionStatus",
} as const;

// ─── Transcripts ───────────────────────────────────────

export async function saveWeekTranscript(
  transcript: WeekTranscript,
): Promise<void> {
  const key = `${STORAGE_KEYS.transcripts}_${transcript.courseSlug}_${transcript.weekLabel}`;
  await chrome.storage.local.set({ [key]: transcript });
}

export async function getWeekTranscript(
  courseSlug: string,
  weekLabel: string,
): Promise<WeekTranscript | null> {
  const key = `${STORAGE_KEYS.transcripts}_${courseSlug}_${weekLabel}`;
  const result = await chrome.storage.local.get(key);
  return (result[key] as WeekTranscript) || null;
}

export async function getAllTranscriptsForCourse(
  courseSlug: string,
): Promise<WeekTranscript[]> {
  const prefix = `${STORAGE_KEYS.transcripts}_${courseSlug}_`;
  const all = await chrome.storage.local.get(null);
  return Object.entries(all)
    .filter(([key]) => key.startsWith(prefix))
    .map(([, value]) => value as WeekTranscript)
    .sort((a, b) => a.weekLabel.localeCompare(b.weekLabel));
}

// ─── Extraction Progress ───────────────────────────────

export async function saveExtractionProgress(
  courseSlug: string,
  progress: ExtractionProgress[],
): Promise<void> {
  const key = `${STORAGE_KEYS.extractionProgress}_${courseSlug}`;
  await chrome.storage.local.set({ [key]: progress });
}

export async function getExtractionProgress(
  courseSlug: string,
): Promise<ExtractionProgress[]> {
  const key = `${STORAGE_KEYS.extractionProgress}_${courseSlug}`;
  const result = await chrome.storage.local.get(key);
  return (result[key] as ExtractionProgress[]) || [];
}

// ─── Injection Status ──────────────────────────────────

export async function saveInjectionStatus(
  courseSlug: string,
  statuses: InjectionStatus[],
): Promise<void> {
  const key = `${STORAGE_KEYS.injectionStatus}_${courseSlug}`;
  await chrome.storage.local.set({ [key]: statuses });
}

export async function getInjectionStatus(
  courseSlug: string,
): Promise<InjectionStatus[]> {
  const key = `${STORAGE_KEYS.injectionStatus}_${courseSlug}`;
  const result = await chrome.storage.local.get(key);
  return (result[key] as InjectionStatus[]) || [];
}

// ─── Clear ─────────────────────────────────────────────

export async function clearCourseData(courseSlug: string): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const keysToRemove = Object.keys(all).filter((key) =>
    key.includes(courseSlug),
  );
  if (keysToRemove.length > 0) {
    await chrome.storage.local.remove(keysToRemove);
  }
}
