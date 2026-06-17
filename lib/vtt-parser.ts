// VTT (Web Video Text Tracks) parser
// Adapted from jaspervanderee/ditto (MIT license)
// Parses raw VTT caption files into clean, timestamp-free text

/**
 * Parse raw VTT content into clean text.
 * Strips WEBVTT headers, timestamps, cue identifiers, HTML tags, and HTML entities.
 */
export function parseVTT(vttContent: string): string {
  const lines = vttContent.split("\n");
  const textLines: string[] = [];

  // VTT timestamp pattern: 00:00:10.000 --> 00:00:15.000
  const vttTimestampRegex =
    /^\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}/;
  // Cue identifier pattern (numeric or short alphanumeric)
  const cueIdRegex = /^[\d\w-]+$/;

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip empty lines
    if (!trimmed) continue;

    // Skip WEBVTT header and metadata
    if (
      trimmed.startsWith("WEBVTT") ||
      trimmed.startsWith("NOTE") ||
      trimmed.startsWith("STYLE") ||
      trimmed.startsWith("REGION")
    ) {
      continue;
    }

    // Skip timestamp lines
    if (vttTimestampRegex.test(trimmed)) {
      continue;
    }

    // Skip cue identifiers (usually numbers before timestamps)
    if (cueIdRegex.test(trimmed) && trimmed.length < 20) {
      continue;
    }

    // Strip VTT formatting tags like <c>, </c>, <v Speaker>, etc.
    const cleanLine = trimmed
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();

    if (cleanLine) {
      textLines.push(cleanLine);
    }
  }

  return textLines.join(" ");
}

/**
 * Find the best caption track element.
 * Prefers English (en-US, en), then default/labeled tracks, then first available.
 */
export function findCaptionTrack(): HTMLTrackElement | null {
  const tracks = document.querySelectorAll<HTMLTrackElement>(
    'track[kind="captions"], track[kind="subtitles"]',
  );

  if (tracks.length === 0) return null;

  // Prefer en-US or en
  for (const track of tracks) {
    const srclang = (track.getAttribute("srclang") || "").toLowerCase();
    if (srclang === "en-us" || srclang === "en") {
      return track;
    }
  }

  // Check for default or labeled track
  for (const track of tracks) {
    if (track.hasAttribute("default") || track.getAttribute("label")) {
      return track;
    }
  }

  // Fallback to first available
  return tracks[0];
}

/**
 * Fetch and parse a VTT transcript from a track element.
 * Returns clean text or null if extraction fails.
 */
export async function fetchAndParseTranscript(
  track: HTMLTrackElement,
): Promise<string | null> {
  const src = track.getAttribute("src");
  if (!src) return null;

  try {
    const vttUrl = new URL(src, window.location.origin).href;
    const response = await fetch(vttUrl);
    if (!response.ok) return null;

    const vttContent = await response.text();
    const rawText = parseVTT(vttContent);

    return rawText && rawText.length > 50 ? rawText : null;
  } catch {
    return null;
  }
}

/**
 * Clean and format transcript text:
 * - Remove timestamps (HH:MM:SS format)
 * - Collapse whitespace
 * - Format into readable paragraphs
 */
export function cleanTranscriptText(text: string): string {
  const timestampRegex = /\b\d{0,2}:?\d{1,2}:\d{2}\b/g;

  return text
    .replace(timestampRegex, "")
    .replace(/\s+/g, " ")
    .replace(/\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Format cleaned text into paragraphs (group sentences).
 */
export function formatIntoParagraphs(
  text: string,
  sentencesPerParagraph: number = 5,
): string {
  const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
  if (sentences.length === 0) return text;

  const paragraphs: string[] = [];
  let current: string[] = [];

  for (const sentence of sentences) {
    current.push(sentence);
    if (current.length >= sentencesPerParagraph) {
      paragraphs.push(current.join(" "));
      current = [];
    }
  }

  if (current.length > 0) {
    paragraphs.push(current.join(" "));
  }

  return paragraphs.join("\n\n");
}
