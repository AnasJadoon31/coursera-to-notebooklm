// Coursera Content Script — VTT transcript extraction and video navigation
import {
  findCaptionTrack,
  fetchAndParseTranscript,
  cleanTranscriptText,
  formatIntoParagraphs,
} from "@/lib/vtt-parser";
import type { VideoTranscript, ReadingItem } from "@/lib/types";

export default defineContentScript({
  matches: ["*://coursera.org/*", "*://*.coursera.org/*"],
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

      const weeks: {
        label: string;
        videoCount: number;
        readingCount: number;
      }[] = [];

      // Simpler approach: pair module headings with their names
      const count = Math.min(moduleHeadings.length, moduleNames.length);
      for (let i = 0; i < count; i++) {
        const numText =
          moduleHeadings[i].textContent?.trim() || `Module ${i + 1}`;
        const nameText = moduleNames[i]?.textContent?.trim() || "";
        const label = nameText ? `${numText}: ${nameText}` : numText;

        // Count video AND reading links within this module's parent container
        const container = moduleHeadings[i].closest(
          ".css-ijv9ue, [class*='module'], .cds-AccordionRoot-container",
        );
        let videoCount = 0;
        let readingCount = 0;
        if (container) {
          videoCount = container.querySelectorAll(
            'a[href*="/lecture/"]',
          ).length;
          readingCount = container.querySelectorAll(
            'a[href*="/reading/"], a[href*="/supplement/"]',
          ).length;
        }

        weeks.push({ label, videoCount, readingCount });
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
            let readingCount = 0;
            if (container) {
              videoCount = container.querySelectorAll(
                'a[href*="/lecture/"]',
              ).length;
              readingCount = container.querySelectorAll(
                'a[href*="/reading/"], a[href*="/supplement/"]',
              ).length;
            }
            weeks.push({
              label: text.replace(/\s+/g, " ").trim(),
              videoCount,
              readingCount,
            });
          }
        });
      }

      return {
        courseSlug: cs,
        courseName: cn,
        weeks:
          weeks.length > 0
            ? weeks
            : [{ label: "Week 1", videoCount: 0, readingCount: 0 }],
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
      readings?: ReadingItem[];
      error?: string;
    }> {
      const videos: VideoTranscript[] = [];
      const readings: ReadingItem[] = [];
      console.log(
        "[Coursera CS] === Starting extraction: week=",
        weekLabel,
        "slug=",
        courseSlug,
        "===",
      );
      try {
        // Find all content items (videos + readings) in DOM order
        const contentItems = getContentForModule(weekLabel);

        if (contentItems.length === 0) {
          return {
            success: false,
            error: `No content links found for "${weekLabel}". Make sure you're on the course page and the sidebar is visible. Try refreshing the Coursera page.`,
          };
        }

        const totalVideos = contentItems.filter(
          (c) => c.type === "video",
        ).length;
        const totalReadings = contentItems.filter(
          (c) => c.type === "reading",
        ).length;
        console.log(
          `[Coursera CS] Found ${contentItems.length} items for "${weekLabel}" (${totalVideos} videos, ${totalReadings} readings)`,
        );

        let videoIdx = 0;
        let readingIdx = 0;

        for (let i = 0; i < contentItems.length; i++) {
          const item = contentItems[i];
          const anchor = item.anchor;

          // Ensure module is expanded
          ensureModuleExpanded(anchor);

          // Get the title before clicking
          const titleEl = anchor.querySelector<HTMLElement>(
            ".css-1bdse57, .css-u7fh1q, [class*='item-name']",
          );
          const title =
            titleEl?.textContent?.trim() ||
            anchor.textContent?.trim() ||
            (item.type === "video"
              ? `Video ${videoIdx + 1}`
              : `Reading ${readingIdx + 1}`);

          console.log(
            `[Coursera CS]   [${i + 1}/${contentItems.length}] ${item.type.toUpperCase()}: "${title}"`,
          );

          // Click the link to navigate
          anchor.click();

          if (item.type === "video") {
            // Wait for transcript to load
            const transcript = await waitForTranscript(15000);
            if (transcript && transcript.length > 20) {
              console.log(
                `[Coursera CS]   -> Video "${title}": ${transcript.length} chars`,
              );
              videos.push({ title, text: transcript, index: i });
              chrome.runtime.sendMessage({
                type: "EXTRACT_PROGRESS",
                weekLabel,
                current: i + 1,
                total: contentItems.length,
              });
              chrome.runtime.sendMessage({
                type: "VIDEO_EXTRACTED",
                weekLabel,
                transcript: { title, text: transcript, index: i },
              });
            } else {
              console.log(
                `[Coursera CS]   -> No transcript found for video "${title}", skipping`,
              );
            }
          } else {
            // Wait for reading content to load
            const readingText = await waitForReadingContent(15000);
            if (readingText && readingText.length > 20) {
              console.log(
                `[Coursera CS]   -> Reading "${title}": ${readingText.length} chars`,
              );
              readings.push({ title, text: readingText, index: i });
              chrome.runtime.sendMessage({
                type: "EXTRACT_PROGRESS",
                weekLabel,
                current: i + 1,
                total: contentItems.length,
              });
              chrome.runtime.sendMessage({
                type: "READING_EXTRACTED",
                weekLabel,
                reading: { title, text: readingText, index: i },
              });
            } else {
              console.log(
                `[Coursera CS]   -> No content found for reading "${title}", skipping`,
              );
            }
          }

          // Delay between navigations
          await sleep(500);
        }

        console.log(
          `[Coursera CS] === Done: ${videos.length} videos + ${readings.length} readings extracted ===`,
        );
        return { success: true, videos, readings };
      } catch (err) {
        console.error("[Coursera CS] Extraction error:", err);
        return { success: false, error: (err as Error).message };
      }
    }

    /**
     * Find all content items (videos AND readings) in a specific module,
     * returning them in the order they appear in the DOM.
     */
    function getContentForModule(weekLabel: string): {
      type: "video" | "reading";
      anchor: HTMLAnchorElement;
      domIndex: number;
    }[] {
      // Extract current course slug from URL to filter out external links
      const courseSlug = extractCourseSlug();
      if (!courseSlug) {
        console.warn(
          "[Coursera CS] No course slug found — cannot filter items",
        );
        return [];
      }

      const items: {
        type: "video" | "reading";
        anchor: HTMLAnchorElement;
        domIndex: number;
      }[] = [];
      let domIndex = 0;
      const seen = new Set<string>();

      // Find the DOM container for this specific module/week.
      // We look for the module heading with matching label, then find
      // all links within that module's parent container.
      const moduleContainer = findModuleContainer(weekLabel);

      // Collect links from the module container (or fall back to whole page)
      const containers = moduleContainer
        ? [moduleContainer]
        : Array.from(
            document.querySelectorAll<HTMLElement>(
              'nav, [role="navigation"], [class*="nav"], [class*="sidebar"], [class*="outline"], ul',
            ),
          );

      for (const container of containers) {
        const links = container.querySelectorAll<HTMLAnchorElement>("a[href]");
        for (const anchor of links) {
          const href = anchor.getAttribute("href") || "";
          const text = (anchor.textContent || "").trim();

          // Skip empty or very short text
          if (!text || text.length < 3) continue;

          // Skip links that navigate away from the current course
          // Must contain the course slug OR be a relative path within the same course
          if (
            href.startsWith("http") &&
            !href.includes(`/learn/${courseSlug}`)
          ) {
            continue; // External link
          }
          if (href.startsWith("/") && !href.includes(courseSlug)) {
            continue; // Navigates to a different learn path
          }

          // Skip utility/admin/navigation links
          if (
            /^(home|discussions?|forums?|notes?|resources?|info|announcements?|grades|peer|review|logout|sign|programs?|cohort)/i.test(
              text,
            )
          )
            continue;

          // Skip links containing program/cohort URLs
          if (href.includes("/programs/") || href.includes("/cohort/"))
            continue;

          // Deduplicate
          if (seen.has(href)) continue;
          seen.add(href);

          // Determine type
          const isReading =
            href.includes("/reading/") ||
            href.includes("/supplement/") ||
            /reading|article|document/i.test(text);

          items.push({
            type: isReading ? "reading" : "video",
            anchor,
            domIndex: domIndex++,
          });
        }

        // If we found items in the module-specific container, stop
        if (items.length > 0 && moduleContainer) break;
      }

      // Fallback: If nothing found with the slug+module filter, look for specific Coursera content patterns
      if (items.length === 0) {
        const allLinks = document.querySelectorAll<HTMLAnchorElement>(
          `a[href*="/learn/${courseSlug}/lecture/"], a[href*="/learn/${courseSlug}/reading/"], a[href*="/learn/${courseSlug}/supplement/"], a[href*="/learn/${courseSlug}/lesson/"], a[data-track-component="nav_item"], a[data-testid="nav-item"], .rc-NavigationItem a`,
        );
        for (const anchor of allLinks) {
          const href = anchor.getAttribute("href") || "";
          if (
            seen.has(href) ||
            href.includes("/programs/") ||
            href.includes("/cohort/")
          )
            continue;
          seen.add(href);
          const isReading =
            href.includes("/reading/") || href.includes("/supplement/");
          const text = (anchor.textContent || "").trim();
          if (text && text.length >= 3) {
            items.push({
              type: isReading ? "reading" : "video",
              anchor,
              domIndex: domIndex++,
            });
          }
        }
      }

      console.log(
        `[Coursera CS] getContentForModule("${weekLabel}"): found ${items.length} items (${items.filter((i) => i.type === "video").length}v, ${items.filter((i) => i.type === "reading").length}r), slug=${courseSlug}, moduleContainer=${!!moduleContainer}`,
      );
      return items;
    }

    /**
     * Find the DOM element that contains all links for a specific module.
     * Uses the module heading (e.g., "Module 1") to locate the parent container.
     */
    function findModuleContainer(weekLabel: string): HTMLElement | null {
      // Extract module number from label like "Module 1" or "Week 3"
      const match = weekLabel.match(/(?:Module|Week)\s*(\d+)/i);
      if (!match) return null;
      const targetNum = match[1];

      // Find all module headings
      const headings = document.querySelectorAll<HTMLElement>(
        '[data-testid="module-number-heading"], [class*="module-number"], [class*="AccordionHeader"]',
      );
      for (const heading of headings) {
        const headingText = heading.textContent?.trim() || "";
        const headingNum =
          headingText.match(/Module\s*(\d+)/i)?.[1] ||
          headingText.match(/Week\s*(\d+)/i)?.[1];
        if (headingNum !== targetNum) continue;

        // Found the matching heading — walk up to find the parent accordion/module container
        let parent: Element | null = heading.parentElement;
        for (let depth = 0; depth < 10 && parent; depth++) {
          // Check if this parent has lecture/reading links
          const links = parent.querySelectorAll<HTMLAnchorElement>(
            'a[href*="/lecture/"], a[href*="/reading/"], a[href*="/supplement/"], a[href*="/lesson/"]',
          );
          if (links.length > 0) {
            return parent as HTMLElement;
          }
          parent = parent.parentElement;
        }
      }
      return null;
    }

    /**
     * Extract text from a reading/supplement page.
     * Readings are HTML articles — extract visible text from the main content area.
     */
    function extractReadingTextFromDOM(): string {
      // Try the main reading content container first
      const contentSelectors = [
        ".rc-ReadingContent",
        ".reading-content",
        ".rc-CML",
        '[data-testid="reading-content"]',
        ".rc-ItemPage",
        "main",
        '[role="main"]',
        ".content-container",
      ];

      for (const sel of contentSelectors) {
        const el = document.querySelector(sel);
        if (el && el.textContent && el.textContent.trim().length > 30) {
          return cleanReadingText(el as HTMLElement);
        }
      }

      // Fallback: grab all <p>, <li>, <h1>-<h6> from body
      const textParts: string[] = [];
      const paragraphs = document.querySelectorAll(
        "p, li, h1, h2, h3, h4, h5, h6",
      );
      paragraphs.forEach((p) => {
        // Skip hidden elements and navigation items
        if ((p as HTMLElement).offsetParent === null && p.tagName !== "LI")
          return;
        const text = cleanText(p.textContent || "");
        if (text && text.length > 5) {
          // Avoid duplicate consecutive text (nested elements)
          const last = textParts[textParts.length - 1];
          if (!last || !text.includes(last)) {
            textParts.push(text);
          }
        }
      });

      return textParts.join("\n\n");
    }

    function cleanReadingText(el: HTMLElement): string {
      // Remove script, style, and hidden elements
      const clone = el.cloneNode(true) as HTMLElement;
      clone
        .querySelectorAll(
          "script, style, [aria-hidden='true'], .hidden, [hidden]",
        )
        .forEach((n) => n.remove());

      // Get all text-bearing elements in order
      const blocks: string[] = [];
      const walker = document.createTreeWalker(
        clone,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      );

      let node: Node | null = walker.nextNode();
      let currentTag = "";
      let currentText = "";

      while (node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const tag = (node as Element).tagName.toLowerCase();
          // Flush accumulated text before heading/paragraph boundaries
          if (
            [
              "h1",
              "h2",
              "h3",
              "h4",
              "h5",
              "h6",
              "p",
              "li",
              "br",
              "hr",
            ].includes(tag)
          ) {
            if (currentText.trim()) {
              blocks.push(currentText.trim());
              currentText = "";
            }
          }
          currentTag = tag;
        } else if (node.nodeType === Node.TEXT_NODE) {
          const text = cleanText(node.textContent || "");
          if (text) {
            if (
              ["h1", "h2", "h3", "h4", "h5", "h6", "p"].includes(currentTag)
            ) {
              blocks.push(text);
            } else if (currentTag === "li") {
              blocks.push("• " + text);
            } else {
              currentText += (currentText ? " " : "") + text;
            }
          }
        }
        node = walker.nextNode();
      }

      if (currentText.trim()) {
        blocks.push(currentText.trim());
      }

      return blocks.join("\n\n");
    }

    /** Wait for reading content to appear after clicking a reading link. */
    async function waitForReadingContent(timeoutMs = 15000): Promise<string> {
      const start = Date.now();
      await sleep(800); // Give the SPA a moment to start rendering
      while (Date.now() - start < timeoutMs) {
        const text = extractReadingTextFromDOM();
        if (text && text.length > 30) {
          console.log(
            `[Coursera CS] Reading content found: ${text.length} chars after ${Date.now() - start}ms`,
          );
          return text;
        }
        await sleep(400);
      }
      // One last attempt
      const final = extractReadingTextFromDOM();
      if (final && final.length > 10) {
        console.log("[Coursera CS] Reading content found on final attempt");
        return final;
      }
      console.log("[Coursera CS] Reading content timed out");
      return "";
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
