// Shared TypeScript types for the Coursera-to-NotebookLM extension

/** A single extracted transcript from one video */
export interface VideoTranscript {
  /** Video title from the page */
  title: string;
  /** Clean transcript text (no timestamps, no HTML) */
  text: string;
  /** Index within the week's content sequence (0-based) */
  index: number;
}

/** A single extracted reading from a module */
export interface ReadingItem {
  /** Reading title from the page */
  title: string;
  /** Clean text content (no HTML) */
  text: string;
  /** Index within the week's content sequence (0-based, interleaved with videos) */
  index: number;
}

/** A merged transcript for an entire week/module */
export interface WeekTranscript {
  /** Week identifier from the course (e.g., "Week 1", "Module 2") */
  weekLabel: string;
  /** Course slug from URL (e.g., "machine-learning") */
  courseSlug: string;
  /** Course display name */
  courseName: string;
  /** Individual video transcripts in order */
  videos: VideoTranscript[];
  /** Reading items in sequence order */
  readings: ReadingItem[];
  /** Merged text ready for NotebookLM */
  mergedText: string;
  /** Extraction timestamp */
  extractedAt: number;
}

/** Extraction progress for a single week */
export interface ExtractionProgress {
  weekLabel: string;
  totalVideos: number;
  extractedVideos: number;
  totalReadings: number;
  extractedReadings: number;
  status: "idle" | "extracting" | "reading" | "merging" | "done" | "error";
  error?: string;
}

/** NotebookLM injection status */
export interface InjectionStatus {
  weekLabel: string;
  status: "pending" | "injecting" | "processing" | "done" | "error";
  error?: string;
  sourceTitle?: string;
}

/** Course structure detected from the page */
export interface CourseStructure {
  courseSlug: string;
  courseName: string;
  weeks: WeekInfo[];
  isSpecialization: boolean;
  specializationName?: string;
  siblingCourses?: { slug: string; name: string }[];
}

export interface WeekInfo {
  label: string;
  videoCount: number;
  readingCount: number;
}

/** Messages between content scripts and background worker */
export type ExtensionMessage =
  | {
      type: "EXTRACT_WEEK";
      weekLabel: string;
      courseSlug: string;
      courseName: string;
      tabId?: number;
    }
  | {
      type: "EXTRACT_PROGRESS";
      weekLabel: string;
      current: number;
      total: number;
    }
  | { type: "VIDEO_EXTRACTED"; weekLabel: string; transcript: VideoTranscript }
  | { type: "READING_EXTRACTED"; weekLabel: string; reading: ReadingItem }
  | {
      type: "EXTRACT_WEEK_RESULT";
      success: boolean;
      weekLabel: string;
      videos?: VideoTranscript[];
      readings?: ReadingItem[];
      error?: string;
    }
  | { type: "WEEK_COMPLETE"; weekLabel: string; weekTranscript: WeekTranscript }
  | { type: "EXTRACTION_ERROR"; weekLabel: string; error: string }
  | { type: "INJECT_WEEK"; weekLabel: string; notebookId?: string }
  | { type: "INJECTION_COMPLETE"; weekLabel: string; sourceTitle: string }
  | { type: "INJECTION_ERROR"; weekLabel: string; error: string }
  | { type: "GET_COURSE_STRUCTURE" }
  | { type: "DETECT_COURSE_STRUCTURE"; tabId?: number }
  | { type: "COURSE_STRUCTURE"; structure: CourseStructure }
  | { type: "GET_STATUS" }
  | {
      type: "STATUS_UPDATE";
      weeks: ExtractionProgress[];
      injections: InjectionStatus[];
    };
