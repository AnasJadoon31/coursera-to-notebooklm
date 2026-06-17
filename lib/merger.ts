// Transcript merging logic: combines individual video transcripts into week-level text

import type { VideoTranscript, WeekTranscript } from "./types";

/**
 * Merge an array of video transcripts into a single week transcript.
 * Formats with clear video separators and a header.
 */
export function mergeWeekTranscripts(
  videos: VideoTranscript[],
  weekLabel: string,
  courseSlug: string,
  courseName: string,
): WeekTranscript {
  const sorted = [...videos].sort((a, b) => a.index - b.index);

  const mergedParts: string[] = [`# ${courseName} — ${weekLabel}`, ""];

  for (const video of sorted) {
    mergedParts.push(`## ${video.title}`);
    mergedParts.push("");
    mergedParts.push(video.text);
    mergedParts.push("");
    mergedParts.push("---");
    mergedParts.push("");
  }

  const mergedText = mergedParts.join("\n");

  return {
    weekLabel,
    courseSlug,
    courseName,
    videos: sorted,
    mergedText,
    extractedAt: Date.now(),
  };
}

/**
 * Split a merged transcript if it exceeds NotebookLM's ~500,000 word limit.
 * Returns an array of transcripts, each under the limit.
 * For most single-week Coursera courses, this won't be needed.
 */
export function splitIfNeeded(
  weekTranscript: WeekTranscript,
  maxWords: number = 450_000,
): WeekTranscript[] {
  const wordCount = weekTranscript.mergedText.split(/\s+/).length;
  if (wordCount <= maxWords) return [weekTranscript];

  // Split by videos into roughly equal halves
  const mid = Math.ceil(weekTranscript.videos.length / 2);
  const part1 = mergeWeekTranscripts(
    weekTranscript.videos.slice(0, mid),
    `${weekTranscript.weekLabel} (Part 1)`,
    weekTranscript.courseSlug,
    weekTranscript.courseName,
  );
  const part2 = mergeWeekTranscripts(
    weekTranscript.videos.slice(mid),
    `${weekTranscript.weekLabel} (Part 2)`,
    weekTranscript.courseSlug,
    weekTranscript.courseName,
  );

  return [part1, part2];
}

/**
 * Estimate word count for a string.
 */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}
