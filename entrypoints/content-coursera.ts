// Coursera Content Script — VTT transcript extraction and video navigation
import {
  findCaptionTrack,
  fetchAndParseTranscript,
  cleanTranscriptText,
  formatIntoParagraphs,
} from "@/lib/vtt-parser";
import type { VideoTranscript } from "@/lib/types";

export default defineContentScript({
  matches: ["*://*.coursera.org/*"],
  async main() {
    console.log("[Coursera CS] Content script loaded on", window.location.href);

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      console.log("[Coursera CS] Received message:", message.type);
      if (message.type === "PING") {
        sendResponse({ pong: true });
        return true;
      }
      if (message.type === "EXTRACT_WEEK") {
        console.log(
          "[Coursera CS] Received EXTRACT_WEEK on page:",
          window.location.href,
        );
        handleExtractWeek(
          message.weekLabel,
          message.courseSlug,
          message.courseName,
        )
          .then((result) => {
            console.log("[Coursera CS] Extraction done:", result);
            sendResponse(result);
          })
          .catch((err) => {
            console.error("[Coursera CS] Extraction error:", err);
            sendResponse({ error: err.message });
          });
        return true;
      }
      if (message.type === "DETECT_COURSE_STRUCTURE") {
        const s = detectCourseStructure();
        console.log("[Coursera CS] Course structure:", s);
        sendResponse(s);
        return true;
      }
    });

    function getCurrentVideoTitle(): string {
      // Try the main video heading first
      const h1 = document.querySelector<HTMLElement>(
        "h1.video-name, h1, .video-name",
      );
      if (h1?.textContent?.trim()) return h1.textContent.trim();
      // Fallback: try to find it in the sidebar's current item
      const currentItem = document.querySelector<HTMLElement>(
        '[data-current-item="true"] .css-1bdse57, [data-current-item="true"] .css-u7fh1q, [data-current-item="true"] [class*="item-name"]',
      );
      if (currentItem?.textContent?.trim())
        return currentItem.textContent.trim();
      return "Untitled Video";
    }

    function findNextButton(): HTMLElement | null {
      // Coursera's "Go to next item" button
      const nextBtn = document.querySelector<HTMLElement>(
        'button[aria-label*="Go to next"], button[aria-label*="Next item"], a[aria-label*="next item"]',
      );
      if (
        nextBtn &&
        !nextBtn.hasAttribute("disabled") &&
        nextBtn.getAttribute("aria-disabled") !== "true"
      ) {
        return nextBtn;
      }
      // Generic fallback
      const buttons = document.querySelectorAll<HTMLElement>(
        "button, a[role='button']",
      );
      for (const btn of buttons) {
        const aria = (btn.getAttribute("aria-label") || "").toLowerCase();
        if (
          (aria.includes("next item") || aria.includes("go to next")) &&
          !btn.hasAttribute("disabled") &&
          btn.getAttribute("aria-disabled") !== "true"
        ) {
          return btn;
        }
      }
      return null;
    }

    function isQuizOrReading(): boolean {
      // No DOM transcript phrases and no video = probably quiz/reading
      if (extractTranscriptFromDOM()) return false;
      if (document.querySelector("video")) return false;
      return true;
    }

    /**
     * Extract transcript text directly from Coursera's DOM.
     * Tries multiple strategies:
     * 1. .rc-Phrase span[aria-hidden] — the main transcript phrases
     * 2. .phrases div[aria-label] — aria-label on phrase containers
     * 3. .phrases span, [class*='phrase'] span — broader fallbacks
     */
    function extractTranscriptFromDOM(): string {
      // Strategy 1: .rc-Phrase span[aria-hidden]
      const phraseSpans = document.querySelectorAll<HTMLElement>(
        ".rc-Phrase span[aria-hidden]",
      );
      if (phraseSpans.length > 0) {
        const parts: string[] = [];
        phraseSpans.forEach((el) => {
          const text = cleanText(el.textContent || "");
          if (text && text.length > 1) parts.push(text);
        });
        if (parts.length > 0) return parts.join(" ");
      }

      // Strategy 2: .phrases div[aria-label] — user-reported pattern
      const phraseDivs = document.querySelectorAll<HTMLElement>(
        ".phrases div[aria-label], .phrases [aria-label]",
      );
      if (phraseDivs.length > 0) {
        const parts: string[] = [];
        phraseDivs.forEach((el) => {
          const label = el.getAttribute("aria-label") || "";
          const text = cleanText(label);
          if (text && text.length > 1) parts.push(text);
        });
        if (parts.length > 0) return parts.join(" ");
      }

      // Strategy 3: .rc-Phrase (any child with text)
      const rcPhrases = document.querySelectorAll<HTMLElement>(".rc-Phrase");
      if (rcPhrases.length > 0) {
        const parts: string[] = [];
        rcPhrases.forEach((el) => {
          const text = cleanText(el.textContent || "");
          if (text && text.length > 1) parts.push(text);
        });
        if (parts.length > 0) return parts.join(" ");
      }

      // Strategy 4: Broad fallback
      const altPhrases = document.querySelectorAll<HTMLElement>(
        ".phrases span, [class*='phrase'] span, [class*='transcript'] span",
      );
      const parts: string[] = [];
      altPhrases.forEach((el) => {
        const text = cleanText(el.textContent || "");
        if (text && text.length > 1) parts.push(text);
      });
      return parts.join(" ");
    }

    function cleanText(raw: string): string {
      return raw
        .replace(/\u200B/g, "") // zero-width space
        .replace(/\u00A0/g, " ") // non-breaking space
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    }

    function clickNextButton(): boolean {
      const btn = findNextButton();
      if (!btn) return false;
      btn.click();
      return true;
    }

    async function waitForVideoChange(timeoutMs = 15000): Promise<void> {
      const start = Date.now();
      const initialText = extractTranscriptFromDOM();
      return new Promise((resolve) => {
        const check = () => {
          const currentText = extractTranscriptFromDOM();
          // New transcript loaded (different text) or new phrases appeared
          if (currentText && currentText !== initialText) {
            setTimeout(resolve, 500);
            return;
          }
          if (Date.now() - start > timeoutMs) {
            resolve();
            return;
          }
          setTimeout(check, 300);
        };
        setTimeout(check, 800); // Give DOM time to update after click
      });
    }

    function extractCourseSlug(): string {
      const path = window.location.pathname;
      const m =
        path.match(/\/learn\/([^/]+)/) ||
        path.match(/\/specializations\/([^/]+)/);
      return m
        ? m[1]
        : path.replace(/\//g, "_").replace(/^_|_$/g, "") || "unknown";
    }

    function extractCourseName(): string {
      // Coursera sidebar has the course name in a specific link
      const sidebarTitle = document.querySelector<HTMLElement>(
        'a[href*="/home/welcome"]',
      );
      if (sidebarTitle?.textContent?.trim()) {
        return sidebarTitle.textContent.trim();
      }
      // Fallbacks
      const selectors = [
        '[data-testid="course-title"]',
        ".rc-CourseName",
        '[class*="course-title"]',
        "h1",
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el?.textContent?.trim()) return el.textContent.trim();
      }
      return document.title.split("|")[0]?.trim() || "Untitled Course";
    }

    function detectCourseStructure() {
      const cs = extractCourseSlug();
      const cn = extractCourseName();

      // Coursera renders module headings like:
      // <div data-testid="module-number-heading">Module 1</div>
      // <span class="css-6ecy9b">Introduction</span>
      const moduleHeadings = document.querySelectorAll<HTMLElement>(
        '[data-testid="module-number-heading"]',
      );
      const moduleNames = document.querySelectorAll<HTMLElement>(".css-6ecy9b");

      const weeks: { label: string; videoCount: number }[] = [];

      // Group video links by their parent module container
      const allModuleContainers = document.querySelectorAll<HTMLElement>(
        ".css-ijv9ue, [class*='module'], [class*='week'], .cds-AccordionRoot-container",
      );

      // Simpler approach: pair module headings with their names
      const count = Math.min(moduleHeadings.length, moduleNames.length);
      for (let i = 0; i < count; i++) {
        const numText =
          moduleHeadings[i].textContent?.trim() || `Module ${i + 1}`;
        const nameText = moduleNames[i]?.textContent?.trim() || "";
        const label = nameText ? `${numText}: ${nameText}` : numText;

        // Count video links within this module's parent container
        const container = moduleHeadings[i].closest(
          ".css-ijv9ue, [class*='module'], .cds-AccordionRoot-container",
        );
        let videoCount = 0;
        if (container) {
          videoCount = container.querySelectorAll(
            'a[href*="/lecture/"]',
          ).length;
        }

        weeks.push({ label, videoCount });
      }

      // Fallback: if no module headings found, try to detect from accordion headers
      if (weeks.length === 0) {
        const accordionButtons = document.querySelectorAll<HTMLElement>(
          ".cds-AccordionHeader-button, [class*='accordion'] button",
        );
        accordionButtons.forEach((btn, i) => {
          const text = btn.textContent?.trim() || "";
          if (text) {
            const container = btn.closest(
              ".css-ijv9ue, [class*='module'], .cds-AccordionRoot-container",
            );
            let videoCount = 0;
            if (container) {
              videoCount = container.querySelectorAll(
                'a[href*="/lecture/"]',
              ).length;
            }
            weeks.push({
              label: text.replace(/\s+/g, " ").trim(),
              videoCount,
            });
          }
        });
      }

      return {
        courseSlug: cs,
        courseName: cn,
        weeks: weeks.length > 0 ? weeks : [{ label: "Week 1", videoCount: 0 }],
        isSpecialization:
          window.location.pathname.includes("/specializations/"),
      };
    }

    async function handleExtractWeek(
      weekLabel: string,
      courseSlug: string,
      courseName: string,
    ): Promise<{
      success: boolean;
      videos?: VideoTranscript[];
      error?: string;
    }> {
      const videos: VideoTranscript[] = [];
      console.log(
        "[Coursera CS] === Starting extraction: week=",
        weekLabel,
        "slug=",
        courseSlug,
        "===",
      );
      try {
        // Find all lecture links belonging to this specific module
        let moduleLinks = getVideosForModule(weekLabel);

        // Fallback: if module-specific search fails, try grabbing ALL sidebar lecture links
        if (moduleLinks.length === 0) {
          console.log(
            "[Coursera CS] Module-specific search failed, trying fallback: all sidebar links",
          );
          moduleLinks = Array.from(
            document.querySelectorAll<HTMLAnchorElement>(
              'ul a[href*="/lecture/"], nav a[href*="/lecture/"], [class*="outline"] a[href*="/lecture/"], [class*="nav"] a[href*="/lecture/"]',
            ),
          );
          console.log(
            `[Coursera CS] Fallback found ${moduleLinks.length} total sidebar links`,
          );
        }

        if (moduleLinks.length === 0) {
          return {
            success: false,
            error: `No lecture links found for "${weekLabel}". The page structure may have changed. Try refreshing the Coursera page.`,
          };
        }

        console.log(
          `[Coursera CS] Found ${moduleLinks.length} videos for "${weekLabel}"`,
        );

        for (let i = 0; i < moduleLinks.length; i++) {
          const anchor = moduleLinks[i];
          console.log(
            `[Coursera CS]   [${i + 1}/${moduleLinks.length}] Clicking video...`,
          );

          // If the parent module is collapsed, expand it first
          ensureModuleExpanded(anchor);

          // Get the video title before clicking
          const titleEl = anchor.querySelector<HTMLElement>(
            ".css-1bdse57, .css-u7fh1q, [class*='item-name']",
          );
          const title =
            titleEl?.textContent?.trim() ||
            anchor.textContent?.trim() ||
            `Video ${i + 1}`;

          // Navigate by clicking the link
          anchor.click();

          // Wait for the transcript to load
          const transcript = await waitForTranscript(15000);

          if (transcript && transcript.length > 20) {
            console.log(
              `[Coursera CS]   -> "${title}": ${transcript.length} chars`,
            );
            videos.push({ title, text: transcript, index: i });
            chrome.runtime.sendMessage({
              type: "EXTRACT_PROGRESS",
              weekLabel,
              current: i + 1,
              total: moduleLinks.length,
            });
          } else {
            console.log(
              `[Coursera CS]   -> No transcript found for "${title}", skipping`,
            );
          }

          // Delay between navigations
          await sleep(500);
        }

        console.log(
          `[Coursera CS] === Done: ${videos.length}/${moduleLinks.length} videos extracted ===`,
        );
        return { success: true, videos };
      } catch (err) {
        console.error("[Coursera CS] Extraction error:", err);
        return { success: false, error: (err as Error).message };
      }
    }

    /**
     * Find all lecture links belonging to a specific module.
     * Uses the SAME approach as detectCourseStructure:
     * find the module heading, walk up to find the container with links.
     */
    function getVideosForModule(weekLabel: string): HTMLAnchorElement[] {
      const match = weekLabel.match(/(?:Module|Week)\s*(\d+)/i);
      if (!match) {
        console.log(
          "[Coursera CS] getVideosForModule: no match for",
          weekLabel,
        );
        return [];
      }
      const targetNum = match[1];

      const headings = document.querySelectorAll<HTMLElement>(
        '[data-testid="module-number-heading"]',
      );
      console.log(
        `[Coursera CS] getVideosForModule: looking for Module ${targetNum}, found ${headings.length} headings on ${window.location.href}`,
      );
      for (const heading of headings) {
        const headingNum = (heading.textContent?.trim() || "").match(
          /Module\s*(\d+)/i,
        )?.[1];
        if (headingNum !== targetNum) continue;

        console.log(`[Coursera CS] Found heading for Module ${targetNum}`);

        // Strategy 1: use closest() — same approach as detectCourseStructure (proven to work)
        const container = heading.closest<HTMLElement>(
          ".css-ijv9ue, [class*='module'], .cds-AccordionRoot-container",
        );
        if (container) {
          const links = container.querySelectorAll<HTMLAnchorElement>(
            'a[href*="/lecture/"]',
          );
          if (links.length > 0) {
            console.log(
              `[Coursera CS] Module ${targetNum}: found ${links.length} links via closest()`,
            );
            return Array.from(links);
          }
        }

        // Strategy 2: walk up manually from the heading's parent
        let parent: Element | null = heading.parentElement;
        for (let depth = 0; depth < 15 && parent; depth++) {
          const links = parent.querySelectorAll<HTMLAnchorElement>(
            'a[href*="/lecture/"]',
          );
          if (links.length > 0) {
            console.log(
              `[Coursera CS] Module ${targetNum}: found ${links.length} links at depth ${depth} (walk)`,
            );
            return Array.from(links);
          }
          parent = parent.parentElement;
        }

        console.log(
          `[Coursera CS] Module ${targetNum}: no links found in container or ancestors`,
        );
      }
      console.log(`[Coursera CS] Module ${targetNum} heading not found`);
      return [];
    }

    /**
     * If the given element is inside a collapsed accordion module,
     * expand it by clicking the accordion header button.
     */
    function ensureModuleExpanded(el: Element): void {
      // Find the closest accordion container
      const accordionRoot = el.closest(
        ".cds-AccordionRoot-container, .css-ijv9ue, [class*='accordion'], [class*='module']",
      );
      if (!accordionRoot) return;

      // Find the header button within this accordion
      const headerBtn = accordionRoot.querySelector<HTMLElement>(
        ".cds-AccordionHeader-button, button[aria-expanded]",
      );
      if (!headerBtn) return;

      const expanded = headerBtn.getAttribute("aria-expanded");
      if (expanded === "false") {
        console.log("[Coursera CS] Expanding collapsed module...");
        headerBtn.click();
        // After clicking, the accordion animates open. The links inside
        // already exist in the DOM so the subsequent anchor.click() will work.
      }
    }

    /** Find all video lesson items in Coursera's sidebar navigation.
     *  Videos are always `<a>` elements with `/lecture/` in their href.
     *  We return the `<a>` element itself for clicking. */
    function findVideoNavItems(): {
      element: HTMLAnchorElement;
      title: string;
    }[] {
      const items: { element: HTMLAnchorElement; title: string }[] = [];

      // Only target actual lecture links — these are always video items
      const lectureLinks = document.querySelectorAll<HTMLAnchorElement>(
        'a[href*="/lecture/"]',
      );

      for (const anchor of lectureLinks) {
        // Skip links that are not in the sidebar navigation area
        if (
          !anchor.closest(
            "ul, nav, [class*='outline'], [class*='nav'], [data-testid='left-nav']",
          )
        ) {
          continue;
        }

        // Extract the video title from the child div that holds the name.
        // Completed items use .css-1bdse57, uncompleted use .css-u7fh1q.
        const titleEl = anchor.querySelector<HTMLElement>(
          ".css-1bdse57, .css-u7fh1q, [class*='item-name']",
        );
        const title =
          titleEl?.textContent?.trim() ||
          anchor.textContent?.trim() ||
          "Untitled";

        // Deduplicate by href
        const href = anchor.getAttribute("href");
        if (
          !href ||
          items.some((it) => it.element.getAttribute("href") === href)
        ) {
          continue;
        }

        items.push({ element: anchor, title });
      }

      console.log(`[Coursera CS] Found ${items.length} video lecture links`);
      return items;
    }

    /** Wait for transcript DOM to appear after clicking a nav item.
     *  Polls until we find substantial transcript text (≥50 chars).
     *  No longer requires text to differ from old — just that it exists. */
    async function waitForTranscript(timeoutMs = 20000): Promise<string> {
      const start = Date.now();
      // Give the SPA a moment to start updating before we poll
      await sleep(1000);
      while (Date.now() - start < timeoutMs) {
        const text = extractTranscriptFromDOM();
        // Just need substantial text — don't compare against old
        if (text && text.length > 50) {
          console.log(
            `[Coursera CS] Transcript found: ${text.length} chars after ${Date.now() - start}ms`,
          );
          return text;
        }
        await sleep(500);
      }
      // One last attempt
      const final = extractTranscriptFromDOM();
      if (final && final.length > 20) {
        console.log("[Coursera CS] Transcript found on final attempt");
        return final;
      }
      console.log("[Coursera CS] Transcript timed out");
      return "";
    }

    /** Fallback: try the old "click next" approach */
    async function extractViaNextButton(weekLabel: string): Promise<{
      success: boolean;
      videos?: VideoTranscript[];
      error?: string;
    }> {
      const videos: VideoTranscript[] = [];
      let i = 0;
      while (i < 50) {
        const domText = extractTranscriptFromDOM();
        const title = getCurrentVideoTitle();
        if (domText && domText.length > 20) {
          videos.push({ title, text: domText, index: i });
          i++;
        }
        if (!clickNextButton()) break;
        await waitForVideoChange();
      }
      return { success: true, videos };
    }

    function sleep(ms: number): Promise<void> {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
  },
});
