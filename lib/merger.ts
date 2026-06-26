// Transcript merging logic: combines individual video transcripts into week-level text

import type { VideoTranscript, ReadingItem, WeekTranscript } from "./types";

/**
 * Merge an array of video transcripts and readings into a single week transcript.
 * Items are sorted by index to preserve the original module sequence order.
 * Videos are prefixed with 📺, readings with 📖.
 */
export function mergeWeekTranscripts(
  videos: VideoTranscript[],
  readings: ReadingItem[],
  weekLabel: string,
  courseSlug: string,
  courseName: string,
): WeekTranscript {
  const sortedVideos = [...videos].sort((a, b) => a.index - b.index);
  const sortedReadings = [...readings].sort((a, b) => a.index - b.index);

  // Merge all items into a single sequence sorted by index
  const allItems: {
    type: "video" | "reading";
    index: number;
    title: string;
    text: string;
  }[] = [
    ...sortedVideos.map((v) => ({
      type: "video" as const,
      index: v.index,
      title: v.title,
      text: v.text,
    })),
    ...sortedReadings.map((r) => ({
      type: "reading" as const,
      index: r.index,
      title: r.title,
      text: r.text,
    })),
  ].sort((a, b) => a.index - b.index);

  const mergedParts: string[] = [`# ${courseName} — ${weekLabel}`, ""];

  for (const item of allItems) {
    const emoji = item.type === "video" ? "📺" : "📖";
    mergedParts.push(`## ${emoji} ${item.title}`);
    mergedParts.push("");
    mergedParts.push(item.text);
    mergedParts.push("");
    mergedParts.push("---");
    mergedParts.push("");
  }

  const mergedText = mergedParts.join("\n");

  return {
    weekLabel,
    courseSlug,
    courseName,
    videos: sortedVideos,
    readings: sortedReadings,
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

  // Split all items into roughly equal halves
  const allItems: {
    type: "video" | "reading";
    index: number;
    title: string;
    text: string;
  }[] = [
    ...weekTranscript.videos.map((v) => ({
      type: "video" as const,
      index: v.index,
      title: v.title,
      text: v.text,
    })),
    ...weekTranscript.readings.map((r) => ({
      type: "reading" as const,
      index: r.index,
      title: r.title,
      text: r.text,
    })),
  ].sort((a, b) => a.index - b.index);

  const mid = Math.ceil(allItems.length / 2);
  const part1Items = allItems.slice(0, mid);
  const part2Items = allItems.slice(mid);

  const part1Videos = part1Items
    .filter((i) => i.type === "video")
    .map((i, idx) => ({ title: i.title, text: i.text, index: idx }));
  const part1Readings = part1Items
    .filter((i) => i.type === "reading")
    .map((i, idx) => ({ title: i.title, text: i.text, index: idx }));
  const part2Videos = part2Items
    .filter((i) => i.type === "video")
    .map((i, idx) => ({ title: i.title, text: i.text, index: idx }));
  const part2Readings = part2Items
    .filter((i) => i.type === "reading")
    .map((i, idx) => ({ title: i.title, text: i.text, index: idx }));

  const part1 = mergeWeekTranscripts(
    part1Videos,
    part1Readings,
    `${weekTranscript.weekLabel} (Part 1)`,
    weekTranscript.courseSlug,
    weekTranscript.courseName,
  );
  const part2 = mergeWeekTranscripts(
    part2Videos,
    part2Readings,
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
