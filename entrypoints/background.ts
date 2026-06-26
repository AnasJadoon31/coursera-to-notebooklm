// Background Service Worker — orchestrates Coursera extraction & NotebookLM injection
import { mergeWeekTranscripts, splitIfNeeded } from "@/lib/merger";
import * as storage from "@/lib/storage";
import type {
  VideoTranscript,
  ReadingItem,
  WeekTranscript,
  ExtractionProgress,
  InjectionStatus,
  ExtensionMessage,
} from "@/lib/types";

export default defineBackground(() => {
  console.log("[Coursera-to-NotebookLM] Background worker started", {
    id: chrome.runtime.id,
  });

  chrome.runtime.onMessage.addListener(
    (message: ExtensionMessage, _sender, sendResponse) => {
      (async () => {
        switch (message.type) {
          case "EXTRACT_WEEK": {
            // Await extraction so any errors are caught and reported
            await handleExtractWeek(message).catch((err) => {
              console.error("[Background] EXTRACT_WEEK failed:", err);
              emit("EXTRACTION_ERROR", {
                weekLabel: message.weekLabel,
                error: (err as Error).message || "Extraction failed",
              });
            });
            sendResponse({ ack: true });
            break;
          }
          case "VIDEO_EXTRACTED": {
            await handleVideoExtracted(message);
            break;
          }
          case "READING_EXTRACTED": {
            await handleReadingExtracted(message);
            break;
          }
          case "WEEK_COMPLETE": {
            await handleWeekComplete(message);
            break;
          }
          case "EXTRACTION_ERROR": {
            await handleExtractionError(message);
            break;
          }
          case "INJECT_WEEK": {
            await handleInjectWeek(message);
            break;
          }
          case "DETECT_COURSE_STRUCTURE": {
            const result = await handleDetectStructure(message.tabId);
            sendResponse(result);
            break;
          }
          case "GET_STATUS": {
            // Use the slug from the message if provided, otherwise auto-detect
            const slug =
              ((message as Record<string, unknown>).courseSlug as string) ||
              (await getCurrentCourseSlug());
            console.log("[Background] GET_STATUS slug:", slug);
            if (slug) {
              const [p, i] = await Promise.all([
                storage.getExtractionProgress(slug),
                storage.getInjectionStatus(slug),
              ]);
              console.log(
                "[Background] GET_STATUS returning:",
                p.length,
                "weeks,",
                i.length,
                "injections",
              );
              sendResponse({ weeks: p, injections: i });
            } else {
              console.log("[Background] GET_STATUS: no slug found");
              sendResponse({ weeks: [], injections: [] });
            }
            break;
          }
          case "EXTRACT_PROGRESS": {
            // Forward progress from content script to popup
            emit("EXTRACT_PROGRESS", {
              weekLabel: message.weekLabel,
              current: message.current,
              total: message.total,
            });
            break;
          }
        }
      })();
      return true;
    },
  );

  async function handleDetectStructure(tabId?: number): Promise<{
    courseSlug: string;
    courseName: string;
    weeks: { label: string; videoCount: number; readingCount: number }[];
  }> {
    if (!tabId) {
      const allTabs = await chrome.tabs.query({});
      const courseraTab = allTabs.find(
        (t) => t.url?.includes("coursera.org/learn/") || t.url?.includes("coursera.org/specializations/"),
      );
      tabId = courseraTab?.id;
    }
    if (!tabId) {
      return { courseSlug: "", courseName: "", weeks: [] };
    }
    try {
      await ensureContentScript(tabId);
      const result = await chrome.tabs.sendMessage(tabId, {
        type: "DETECT_COURSE_STRUCTURE",
      });
      return result || { courseSlug: "", courseName: "", weeks: [] };
    } catch (err) {
      console.error("[Background] detectStructure error:", err);
      return { courseSlug: "", courseName: "", weeks: [] };
    }
  }

  async function handleExtractWeek(msg: {
    weekLabel: string;
    courseSlug: string;
    courseName: string;
    tabId?: number;
  }) {
    let tabId = msg.tabId;
    if (!tabId) {
      const allTabs = await chrome.tabs.query({});
      const courseraTab = allTabs.find(
        (t) => t.url?.includes("coursera.org/learn/") || t.url?.includes("coursera.org/specializations/"),
      );
      tabId = courseraTab?.id;
    }
    console.log(
      "[Background] handleExtractWeek tabId=",
      tabId,
      "week=",
      msg.weekLabel,
    );
    if (!tabId) {
      console.error("[Background] No Coursera tab found!");
      emit("EXTRACTION_ERROR", {
        weekLabel: msg.weekLabel,
        error: "No Coursera tab found. Open a Coursera course page.",
      });
      return;
    }
    await setProgress(msg.courseSlug, msg.weekLabel, "extracting", 0, 0, 0, 0);
    try {
      // First, ensure the content script is injected
      await ensureContentScript(tabId);

      console.log(
        "[Background] Sending EXTRACT_WEEK to content script on tab",
        tabId,
      );
      const result = await chrome.tabs.sendMessage(tabId, msg);
      console.log("[Background] Content script response:", result);
      if (result?.success && result.videos) {
        const videos: VideoTranscript[] = result.videos || [];
        const readings: ReadingItem[] = result.readings || [];
        const wt = mergeWeekTranscripts(
          videos,
          readings,
          msg.weekLabel,
          msg.courseSlug,
          msg.courseName,
        );
        await storage.saveWeekTranscript(wt);
        await setProgress(
          msg.courseSlug,
          msg.weekLabel,
          "done",
          videos.length,
          videos.length,
          readings.length,
          readings.length,
        );
        emit("WEEK_COMPLETE", { weekLabel: msg.weekLabel, weekTranscript: wt });
      } else {
        throw new Error(result?.error || "Extraction failed");
      }
    } catch (err) {
      const e = (err as Error).message;
      await setProgress(msg.courseSlug, msg.weekLabel, "error", 0, 0, 0, 0, e);
      emit("EXTRACTION_ERROR", { weekLabel: msg.weekLabel, error: e });
    }
  }

  async function handleVideoExtracted(msg: {
    weekLabel: string;
    transcript: VideoTranscript;
  }) {
    const slug = await getCurrentCourseSlug();
    if (!slug) return;
    const list = await storage.getExtractionProgress(slug);
    const p = list.find((x) => x.weekLabel === msg.weekLabel);
    if (p) {
      p.extractedVideos++;
      await storage.saveExtractionProgress(slug, list);
    }
  }

  async function handleReadingExtracted(msg: {
    weekLabel: string;
    reading: ReadingItem;
  }) {
    const slug = await getCurrentCourseSlug();
    if (!slug) return;
    const list = await storage.getExtractionProgress(slug);
    const p = list.find((x) => x.weekLabel === msg.weekLabel);
    if (p) {
      p.extractedReadings++;
      await storage.saveExtractionProgress(slug, list);
    }
  }

  async function handleWeekComplete(msg: {
    weekLabel: string;
    weekTranscript: WeekTranscript;
  }) {
    await storage.saveWeekTranscript(msg.weekTranscript);
    emit("WEEK_COMPLETE", msg);
  }

  async function handleExtractionError(msg: {
    weekLabel: string;
    error: string;
  }) {
    const slug = await getCurrentCourseSlug();
    if (!slug) return;
    const list = await storage.getExtractionProgress(slug);
    const p = list.find((x) => x.weekLabel === msg.weekLabel);
    if (p) {
      p.status = "error";
      p.error = msg.error;
      await storage.saveExtractionProgress(slug, list);
    }
    emit("EXTRACTION_ERROR", msg);
  }

  async function handleInjectWeek(msg: {
    weekLabel: string;
    notebookId?: string;
  }) {
    const slug = await getCurrentCourseSlug();
    if (!slug) {
      emit("INJECTION_ERROR", {
        weekLabel: msg.weekLabel,
        error: "No Coursera tab found — open a course page first",
      });
      return;
    }
    const tr = await storage.getWeekTranscript(slug, msg.weekLabel);
    if (!tr) {
      emit("INJECTION_ERROR", {
        weekLabel: msg.weekLabel,
        error: `Transcript not found for "${msg.weekLabel}". Extract first.`,
      });
      return;
    }
    const parts = splitIfNeeded(tr);
    console.log(
      `[Background] Injecting "${msg.weekLabel}": ${parts.length} part(s)`,
    );
    await setInjection(slug, msg.weekLabel, "injecting");

    // Find or open a NotebookLM tab
    let nbTab = await findNbTab();
    if (!nbTab) {
      const url = msg.notebookId
        ? `https://notebooklm.google.com/notebook/${msg.notebookId}`
        : "https://notebooklm.google.com/";
      console.log("[Background] Opening NotebookLM tab:", url);
      nbTab = await chrome.tabs.create({ url, active: true });
      await waitForTabLoad(nbTab.id!);
      console.log("[Background] NotebookLM tab loaded");

      // If no notebook ID specified, create a new notebook first
      if (!msg.notebookId) {
        console.log("[Background] No notebook ID — creating new notebook...");
        await ensureContentScript(nbTab.id!, "content-notebooklm.js");
        const createResult = await chrome.tabs.sendMessage(nbTab.id!, {
          type: "CREATE_NOTEBOOK",
          name: `${tr.courseName} - ${tr.weekLabel}`,
        });
        console.log("[Background] Create notebook result:", createResult);
        if (createResult?.notebookId) {
          // Notebook created — wait for it to fully load
          await sleep(3000);
          await waitForTabLoad(nbTab.id!);
          console.log(
            "[Background] New notebook ready:",
            createResult.notebookId,
          );
        } else {
          console.log(
            "[Background] Notebook creation may have failed, proceeding anyway",
          );
        }
      }
    } else {
      // Existing tab — make it active so content script works
      console.log("[Background] Using existing NotebookLM tab:", nbTab.id);
      await chrome.tabs.update(nbTab.id!, { active: true });
      await sleep(1000);
    }

    if (!nbTab?.id) {
      await setInjection(
        slug,
        msg.weekLabel,
        "error",
        "Cannot open NotebookLM tab",
      );
      emit("INJECTION_ERROR", {
        weekLabel: msg.weekLabel,
        error: "Cannot open or find NotebookLM tab",
      });
      return;
    }

    try {
      // Ensure the content script is loaded
      console.log(
        "[Background] Ensuring NotebookLM content script on tab",
        nbTab.id,
      );
      await ensureContentScript(nbTab.id, "content-notebooklm.js");
      console.log("[Background] NotebookLM content script ready");

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const title =
          parts.length > 1
            ? `${part.courseName} - ${part.weekLabel} (Part ${i + 1}/${parts.length})`
            : `${part.courseName} - ${part.weekLabel}`;

        console.log(
          `[Background] Sending INJECT_TEXT_SOURCE part ${i + 1}/${parts.length} to tab ${nbTab.id}: "${title}" (${part.mergedText.length} chars)`,
        );
        const r = await chrome.tabs.sendMessage(nbTab.id, {
          type: "INJECT_TEXT_SOURCE",
          title,
          text: part.mergedText,
        });
        console.log("[Background] Injection response:", JSON.stringify(r));

        if (!r?.success) {
          throw new Error(
            r?.error || "Injection failed — NotebookLM DOM may have changed",
          );
        }
        if (i < parts.length - 1) await sleep(2000);
      }

      await setInjection(slug, msg.weekLabel, "done");
      console.log("[Background] Injection complete for", msg.weekLabel);
      emit("INJECTION_COMPLETE", {
        weekLabel: msg.weekLabel,
        sourceTitle: `${tr.courseName} - ${tr.weekLabel}`,
      });
    } catch (err) {
      const e = (err as Error).message;
      console.error("[Background] Injection error:", e);
      await setInjection(slug, msg.weekLabel, "error", e);
      emit("INJECTION_ERROR", { weekLabel: msg.weekLabel, error: e });
    }
  }

  function emit(type: string, data: Record<string, unknown>) {
    chrome.runtime.sendMessage({ type, ...data }).catch(() => {});
  }

  async function getCurrentCourseSlug(): Promise<string | null> {
    const allTabs = await chrome.tabs.query({});
    const tab = allTabs.find(
      (t) => t.url?.includes("coursera.org/learn/") || t.url?.includes("coursera.org/specializations/"),
    );
    const url = tab?.url;
    if (!url) return null;
    const m =
      url.match(/\/learn\/([^/]+)/) || url.match(/\/specializations\/([^/]+)/);
    return m ? m[1] : null;
  }

  async function findNbTab(): Promise<chrome.tabs.Tab | undefined> {
    const tabs = await chrome.tabs.query({});
    return tabs.find((t) => t.url?.includes("notebooklm.google.com"));
  }

  /** Wait for a tab to finish loading, with a timeout. */
  async function waitForTabLoad(
    tabId: number,
    timeoutMs = 15000,
  ): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === "complete") {
          // Give SPA a moment to render after load
          await sleep(2000);
          return;
        }
      } catch {
        // Tab might not exist yet
      }
      await sleep(500);
    }
    // If we time out, just wait a bit more and proceed
    console.log("[Background] Tab load timed out, proceeding anyway");
    await sleep(2000);
  }

  async function ensureContentScript(tabId: number, file?: string) {
    const scriptFile = file || "content-coursera.js";
    // Try a ping first - if content script is already loaded, we're done
    try {
      await chrome.tabs.sendMessage(tabId, { type: "PING" });
      console.log("[Background] Content script already loaded on tab", tabId);
      return;
    } catch {
      // Content script not loaded, inject it
    }
    console.log("[Background] Injecting", scriptFile, "into tab", tabId);
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: [scriptFile],
      });
      console.log("[Background] Content script injected, waiting for init...");
      // Poll until the content script responds to PING (up to 5 seconds)
      for (let i = 0; i < 20; i++) {
        await sleep(250);
        try {
          await chrome.tabs.sendMessage(tabId, { type: "PING" });
          console.log(
            "[Background] Content script ready after",
            (i + 1) * 250,
            "ms",
          );
          return;
        } catch {
          // Still not ready, continue polling
        }
      }
      console.log(
        "[Background] Content script did not respond after injection — proceeding anyway",
      );
    } catch (err) {
      console.error("[Background] Failed to inject content script:", err);
      throw new Error(
        `Cannot inject content script. Refresh the page and try again. (${(err as Error).message})`,
      );
    }
  }

  async function setProgress(
    slug: string,
    wl: string,
    status: ExtractionProgress["status"],
    ev: number,
    tv: number,
    er: number = 0,
    tr: number = 0,
    err?: string,
  ) {
    const list = await storage.getExtractionProgress(slug);
    const ex = list.find((p) => p.weekLabel === wl);
    if (ex) {
      ex.status = status;
      ex.extractedVideos = ev;
      if (tv > 0) ex.totalVideos = tv;
      ex.extractedReadings = er;
      if (tr > 0) ex.totalReadings = tr;
      if (err) ex.error = err;
    } else {
      list.push({
        weekLabel: wl,
        totalVideos: tv,
        extractedVideos: ev,
        totalReadings: tr,
        extractedReadings: er,
        status,
        error: err,
      });
    }
    await storage.saveExtractionProgress(slug, list);
  }

  async function setInjection(
    slug: string,
    wl: string,
    status: InjectionStatus["status"],
    err?: string,
  ) {
    const list = await storage.getInjectionStatus(slug);
    const ex = list.find((s) => s.weekLabel === wl);
    if (ex) {
      ex.status = status;
      if (err) ex.error = err;
    } else {
      list.push({
        weekLabel: wl,
        status,
        error: err,
        sourceTitle: `${slug} - ${wl}`,
      });
    }
    await storage.saveInjectionStatus(slug, list);
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
});
