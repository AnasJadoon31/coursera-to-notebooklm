import { useState, useEffect, useCallback } from "react";
import type { ExtractionProgress, InjectionStatus } from "@/lib/types";

function App() {
  const [weeks, setWeeks] = useState<ExtractionProgress[]>([]);
  const [injections, setInjections] = useState<InjectionStatus[]>([]);
  const [courseSlug, setCourseSlug] = useState<string>("");
  const [courseName, setCourseName] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [notebookId, setNotebookId] = useState<string>("");
  const [tabId, setTabId] = useState<number>(0);

  useEffect(() => {
    detectCourse();
    const handler = (message: Record<string, unknown>) => {
      if (message.type === "WEEK_COMPLETE") {
        setStatusMsg("");
        loadStatus();
      } else if (message.type === "EXTRACTION_ERROR") {
        setStatusMsg(`Error: ${message.error || "Unknown error"}`);
        loadStatus();
      } else if (message.type === "EXTRACT_PROGRESS") {
        // Real-time progress from the content script
        setWeeks((prev) =>
          prev.map((w) =>
            w.weekLabel === message.weekLabel
              ? {
                  ...w,
                  status: "extracting" as const,
                  extractedVideos: message.current as number,
                }
              : w,
          ),
        );
        setStatusMsg(
          `Extracting ${message.weekLabel}: ${message.current}/${message.total} videos...`,
        );
      } else if (
        message.type === "INJECTION_COMPLETE" ||
        message.type === "INJECTION_ERROR"
      ) {
        setStatusMsg("");
        loadStatus();
      }
    };
    chrome.runtime.onMessage.addListener(handler);
    return () => chrome.runtime.onMessage.removeListener(handler);
  }, []);

  async function detectCourse() {
    try {
      // Query ALL tabs and filter manually — more reliable than URL patterns
      const allTabs = await chrome.tabs.query({});
      const tab = allTabs.find(
        (t) => t.url?.includes("coursera.org/learn/") || t.url?.includes("coursera.org/specializations/"),
      );
      if (!tab?.id) {
        setStatusMsg("Please open a Coursera course page.");
        return;
      }
      setTabId(tab.id);
      const url = tab.url || "";
      const learnMatch = url.match(/\/learn\/([^/]+)/);
      const specMatch = url.match(/\/specializations\/([^/]+)/);
      const slug = learnMatch?.[1] || specMatch?.[1] || "";
      setCourseSlug(slug);

      if (!slug) {
        setStatusMsg(
          "Could not detect course. Make sure you're on a course page.",
        );
        return;
      }

      // Load stored progress first, passing the slug we already know
      const stored = await chrome.runtime.sendMessage({
        type: "GET_STATUS",
        courseSlug: slug,
      });
      const storedWeeks: ExtractionProgress[] = stored?.weeks || [];
      setInjections(stored?.injections || []);

      try {
        const structure = await chrome.runtime.sendMessage({
          type: "DETECT_COURSE_STRUCTURE",
          tabId: tab.id,
        });
        if (structure?.courseName) setCourseName(structure.courseName);
        if (structure?.weeks && structure.weeks.length > 0) {
          // Merge detected structure with stored progress
          const merged = structure.weeks.map(
            (w: {
              label: string;
              videoCount: number;
              readingCount: number;
            }) => {
              const existing = storedWeeks.find(
                (sw) => sw.weekLabel === w.label,
              );
              if (existing) {
                // Preserve existing status (especially "done") and counts,
                // only update the totals from structure detection
                return {
                  ...existing,
                  totalVideos: w.videoCount || existing.totalVideos,
                  totalReadings: w.readingCount || existing.totalReadings,
                };
              }
              return {
                weekLabel: w.label,
                totalVideos: w.videoCount,
                extractedVideos: 0,
                totalReadings: w.readingCount,
                extractedReadings: 0,
                status: "idle" as const,
              };
            },
          );
          setWeeks(merged);
        } else if (storedWeeks.length > 0) {
          // No modules detected but we have stored progress — use that
          setWeeks(storedWeeks);
          if (!courseName) setCourseName(slug);
        } else {
          // Nothing detected, nothing stored — show empty
          if (!courseName) setCourseName(slug);
        }
      } catch {
        // Content script not ready — use stored progress if available
        if (storedWeeks.length > 0) {
          setWeeks(storedWeeks);
        }
        if (!courseName) setCourseName(slug);
      }
    } catch (err) {
      console.error("[Popup] detectCourse error:", err);
      setStatusMsg(
        "Error loading course. Refresh the Coursera page and try again.",
      );
    }
  }

  async function loadStatus() {
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "GET_STATUS",
        courseSlug,
      });
      // Only update if we actually got data — empty arrays mean something is wrong
      if (resp?.weeks && resp.weeks.length > 0) {
        setWeeks(resp.weeks);
      }
      if (resp?.injections && resp.injections.length > 0) {
        setInjections(resp.injections);
      }
    } catch {
      /* bg not ready */
    }
  }

  const handleExtractWeek = useCallback(
    async (weekLabel: string) => {
      if (!courseSlug) return;
      // Immediately show extracting state in the week card
      setWeeks((prev) =>
        prev.map((w) =>
          w.weekLabel === weekLabel
            ? {
                ...w,
                status: "extracting" as const,
                extractedVideos: 0,
                extractedReadings: 0,
              }
            : w,
        ),
      );
      setStatusMsg(`Extracting ${weekLabel}...`);
      try {
        const resp = await chrome.runtime.sendMessage({
          type: "EXTRACT_WEEK",
          weekLabel,
          courseSlug,
          courseName,
          tabId,
        });
        console.log("[Popup] Background acknowledged:", resp);
        // Status will be updated by EXTRACT_PROGRESS / WEEK_COMPLETE events
      } catch (err) {
        setStatusMsg(`Error: ${(err as Error).message}`);
        setWeeks((prev) =>
          prev.map((w) =>
            w.weekLabel === weekLabel ? { ...w, status: "error" as const } : w,
          ),
        );
      }
    },
    [courseSlug, courseName, tabId],
  );

  const handleInjectWeek = useCallback(
    async (weekLabel: string) => {
      setStatusMsg(`Sending ${weekLabel} to NotebookLM...`);
      try {
        await chrome.runtime.sendMessage({
          type: "INJECT_WEEK",
          weekLabel,
          notebookId: notebookId || undefined,
        });
        // Don't clear status — wait for INJECTION_COMPLETE or INJECTION_ERROR event
      } catch (err) {
        setStatusMsg(`Error: ${(err as Error).message}`);
      }
    },
    [notebookId],
  );

  const handleInjectAll = useCallback(async () => {
    const doneWeeks = weeks.filter((w) => w.status === "done");
    for (const week of doneWeeks) {
      setStatusMsg(`Sending ${week.weekLabel}...`);
      await chrome.runtime.sendMessage({
        type: "INJECT_WEEK",
        weekLabel: week.weekLabel,
        notebookId: notebookId || undefined,
      });
      await new Promise((r) => setTimeout(r, 3000));
    }
    setStatusMsg("All weeks sent!");
  }, [weeks, notebookId]);

  function getInjectionStatus(wl: string) {
    return injections.find((i) => i.weekLabel === wl);
  }

  const doneCount = weeks.filter((w) => w.status === "done").length;
  const injectedCount = injections.filter((i) => i.status === "done").length;

  return (
    <div className="popup">
      <header className="header">
        <h1>Coursera → NotebookLM</h1>
        {courseName && <p className="course-name">{courseName}</p>}
      </header>
      {!courseSlug ? (
        <div className="empty-state">
          <p>Open a Coursera course page to get started.</p>
        </div>
      ) : (
        <>
          <div className="stats">
            <span>
              {doneCount}/{weeks.length} weeks extracted
            </span>
            <span>
              {injectedCount}/{weeks.length} sent to NL
            </span>
          </div>
          <div className="week-list">
            {weeks.length === 0 && (
              <div className="week-card">
                <span className="week-label">No modules detected</span>
                <span className="week-progress">
                  Refresh the Coursera page and reopen
                </span>
              </div>
            )}
            <>
              {weeks.map((week) => {
                const inj = getInjectionStatus(week.weekLabel);
                return (
                  <div
                    key={week.weekLabel}
                    className={`week-card status-${week.status}`}
                  >
                    <div className="week-info">
                      <span className="week-label">{week.weekLabel}</span>
                      <span className="week-progress">
                        {week.status === "extracting" &&
                          `${week.extractedVideos + week.extractedReadings} items...`}
                        {week.status === "done" &&
                          `${week.totalVideos}📺 ${week.totalReadings}📖 ✓`}
                        {week.status === "error" && "⚠ Error"}
                        {week.status === "idle" &&
                          `${week.totalVideos || "?"}📺 ${week.totalReadings || "?"}📖`}
                      </span>
                    </div>
                    <div className="week-actions">
                      {week.status === "idle" && (
                        <button
                          className="btn btn-extract"
                          onClick={() => handleExtractWeek(week.weekLabel)}
                        >
                          Extract
                        </button>
                      )}
                      {week.status === "done" && !inj && (
                        <button
                          className="btn btn-inject"
                          onClick={() => handleInjectWeek(week.weekLabel)}
                        >
                          Send
                        </button>
                      )}
                      {week.status === "done" && inj?.status === "done" && (
                        <>
                          <button
                            className="btn btn-inject"
                            onClick={() => handleInjectWeek(week.weekLabel)}
                          >
                            Send
                          </button>
                          <span className="badge badge-done">✓ In NL</span>
                        </>
                      )}
                      {week.status === "done" && inj?.status === "error" && (
                        <button
                          className="btn btn-inject"
                          onClick={() => handleInjectWeek(week.weekLabel)}
                        >
                          Retry Send
                        </button>
                      )}
                      {inj?.status === "injecting" && (
                        <span className="badge badge-sending">Sending...</span>
                      )}
                      {week.status === "error" && (
                        <button
                          className="btn btn-extract"
                          onClick={() => handleExtractWeek(week.weekLabel)}
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </>
          </div>
          {doneCount > 0 && (
            <div className="actions-bar">
              <input
                type="text"
                className="notebook-input"
                placeholder="Notebook ID (optional)"
                value={notebookId}
                onChange={(e) => setNotebookId(e.target.value)}
              />
              <button className="btn btn-inject-all" onClick={handleInjectAll}>
                Send All
              </button>
            </div>
          )}
          {statusMsg && <div className="status-msg">{statusMsg}</div>}
        </>
      )}
    </div>
  );
}

export default App;
