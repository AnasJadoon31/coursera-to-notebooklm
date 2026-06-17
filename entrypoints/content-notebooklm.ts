// NotebookLM Content Script — DOM automation for injecting text sources

export default defineContentScript({
  matches: ["*://*.notebooklm.google.com/*"],
  main() {
    console.log("[Coursera-to-NotebookLM] NotebookLM content script loaded");

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message.type === "PING") {
        sendResponse({ pong: true });
        return true;
      }
      if (message.type === "INJECT_TEXT_SOURCE") {
        injectTextSource(message.title, message.text)
          .then((result) => sendResponse(result))
          .catch((err) => sendResponse({ success: false, error: err.message }));
        return true; // Keep channel open for async
      }

      if (message.type === "GET_NOTEBOOKS") {
        getNotebookList()
          .then((notebooks) => sendResponse({ notebooks }))
          .catch((err) => sendResponse({ notebooks: [], error: err.message }));
        return true;
      }

      if (message.type === "CREATE_NOTEBOOK") {
        createNotebook(message.name)
          .then((notebookId) => sendResponse({ notebookId }))
          .catch((err) =>
            sendResponse({ notebookId: null, error: err.message }),
          );
        return true;
      }

      if (message.type === "GET_CURRENT_NOTEBOOK_ID") {
        const id = getCurrentNotebookId();
        sendResponse({ notebookId: id });
        return true;
      }
    });
  },
});

// ─── DOM Automation Functions ───────────────────────────

async function injectTextSource(
  title: string,
  text: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    console.log(
      "[NotebookLM CS] Starting injection:",
      title,
      `(${text.length} chars)`,
    );

    // Step 1: Click "+ Add Source"
    console.log("[NotebookLM CS] Looking for 'Add Source'...");
    const addBtn = await waitForElement(
      [
        'button[aria-label*="Add source" i]',
        'button:has-text("Add source")',
        'button:has-text("+ Add")',
        '[aria-label*="Add source" i]',
      ],
      5000,
    );
    if (!addBtn) {
      return { success: false, error: 'Could not find "+ Add Source" button.' };
    }
    (addBtn as HTMLElement).click();
    console.log("[NotebookLM CS] Clicked 'Add Source'");

    // Step 2: Click "Copied text" in the dropdown menu
    await sleep(250);
    console.log("[NotebookLM CS] Looking for 'Copied text'...");
    let copiedTextOption = await waitForElement(
      [
        '[role="menuitem"]:has-text("Copied text")',
        '[role="option"]:has-text("Copied text")',
        'mat-option:has-text("Copied text")',
        '.mat-mdc-menu-item:has-text("Copied text")',
      ],
      2500,
    );

    // Fallback: search for any clickable element whose trimmed text is EXACTLY "Copied text"
    if (!copiedTextOption) {
      console.log(
        "[NotebookLM CS] Menu selectors failed, searching for exact 'Copied text' match...",
      );
      const allEls = document.querySelectorAll(
        'li, div, span, button, a, mat-option, [role="menuitem"], [role="option"]',
      );
      for (const el of allEls) {
        if (el.textContent?.trim() === "Copied text") {
          console.log(
            "[NotebookLM CS] Found exact match:",
            el.tagName,
            el.className,
          );
          copiedTextOption = el;
          break;
        }
      }
    }

    if (!copiedTextOption) {
      return {
        success: false,
        error:
          'Could not find "Copied text" option in the dropdown. Try clicking it manually first.',
      };
    }
    (copiedTextOption as HTMLElement).click();
    console.log(
      "[NotebookLM CS] Clicked 'Copied text'",
      copiedTextOption.tagName,
    );

    // Step 3: Find the paste textarea that appeared
    await sleep(300);
    console.log("[NotebookLM CS] Looking for paste textarea...");
    let pasteArea = await waitForElement(
      [
        'textarea[placeholder*="Paste" i]',
        'textarea[placeholder*="paste" i]',
        'textarea[placeholder*="text" i]',
        '[contenteditable="true"]',
      ],
      3000,
    );

    // If not found yet, try a broader search
    if (!pasteArea) {
      // Log all textareas on the page for debugging
      const allAreas = document.querySelectorAll(
        'textarea, [contenteditable="true"]',
      );
      console.log(
        "[NotebookLM CS] All textareas/editable on page:",
        allAreas.length,
      );
      for (const a of allAreas) {
        const el = a as HTMLElement;
        console.log(
          "[NotebookLM CS]   tag:",
          a.tagName,
          "placeholder:",
          (a as HTMLTextAreaElement).placeholder ||
            el.getAttribute("data-placeholder") ||
            "(none)",
          "class:",
          el.className?.toString().substring(0, 40),
        );
      }
      // Pick any textarea that's NOT the chat input
      for (const a of allAreas) {
        const el = a as HTMLElement;
        const ph =
          (a as HTMLTextAreaElement).placeholder ||
          el.getAttribute("data-placeholder") ||
          "";
        const cls = el.className?.toString() || "";
        // Skip chat/search inputs
        if (
          ph.toLowerCase().includes("search") ||
          cls.toLowerCase().includes("search")
        )
          continue;
        if (
          ph.toLowerCase().includes("chat") ||
          cls.toLowerCase().includes("chat")
        )
          continue;
        pasteArea = a;
        console.log(
          "[NotebookLM CS] Using fallback textarea:",
          pasteArea.tagName,
        );
        break;
      }
    }

    if (!pasteArea) {
      return {
        success: false,
        error:
          "Could not find the paste text input. Try clicking 'Copied text' manually first.",
      };
    }
    console.log(
      "[NotebookLM CS] Paste area found:",
      pasteArea.tagName,
      "placeholder:",
      (pasteArea as HTMLTextAreaElement).placeholder || "(none)",
    );

    // Step 4: Paste text — use ClipboardEvent to trigger Angular reactive form detection
    try {
      if (pasteArea instanceof HTMLTextAreaElement) {
        pasteArea.focus();
        pasteArea.select();

        // Use native value setter to bypass any React/Angular getter/setter wrappers
        const nativeSetter = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value",
        )?.set;
        if (nativeSetter) {
          nativeSetter.call(pasteArea, text);
        } else {
          pasteArea.value = text;
        }

        // Simulate a real paste event — Angular Material inputs listen for this
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        pasteArea.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          }),
        );

        // Also fire input/change for broader compatibility
        pasteArea.dispatchEvent(new Event("input", { bubbles: true }));
        pasteArea.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        (pasteArea as HTMLElement).focus();
        (pasteArea as HTMLElement).textContent = "";
        document.execCommand("insertText", false, text);
        pasteArea.dispatchEvent(new Event("input", { bubbles: true }));
      }
      console.log("[NotebookLM CS] Pasted text:", text.length, "chars");
    } catch (pasteErr) {
      return {
        success: false,
        error: `Failed to paste text: ${(pasteErr as Error).message}`,
      };
    }

    // Step 5: Click Insert
    await sleep(150);
    console.log("[NotebookLM CS] Looking for Insert button...");

    const dialog =
      (pasteArea.closest('[role="dialog"]') as HTMLElement | null) ||
      (pasteArea.closest("mat-dialog-container") as HTMLElement | null) ||
      pasteArea.parentElement;

    let insertBtn = await waitForElement(
      [
        'button:has-text("Insert")',
        'button[color="primary"]:has-text("Insert")',
      ],
      2000,
      dialog || undefined,
    );

    // If Insert still disabled, poll until enabled
    if (insertBtn && (insertBtn as HTMLButtonElement).disabled) {
      console.log("[NotebookLM CS] Insert disabled, waiting for enable...");
      for (let i = 0; i < 10; i++) {
        await sleep(150);
        if (!(insertBtn as HTMLButtonElement).disabled) break;
      }
      if ((insertBtn as HTMLButtonElement).disabled) {
        console.log("[NotebookLM CS] Insert still disabled, forcing click");
      }
    }

    if (insertBtn) {
      (insertBtn as HTMLElement).click();
      console.log("[NotebookLM CS] Clicked Insert");
    } else {
      // Try page-level search using waitForElement (handles :has-text() properly)
      const anyInsert = await waitForElement(
        ['button:has-text("Insert")', 'button[color="primary"]'],
        3000,
      );
      if (anyInsert) {
        (anyInsert as HTMLElement).click();
        console.log("[NotebookLM CS] Clicked Insert (page-level)");
      } else {
        return { success: false, error: "Could not find Insert button." };
      }
    }

    // Wait for dialog to close
    await sleep(600);

    return { success: true };
  } catch (err) {
    console.error("[NotebookLM CS] Injection error:", err);
    return { success: false, error: (err as Error).message };
  }
}

async function getNotebookList(): Promise<{ id: string; name: string }[]> {
  const notebooks: { id: string; name: string }[] = [];

  // Try to extract notebooks from the sidebar or notebook list page
  const items = document.querySelectorAll(
    '[data-testid="notebook-list-item"], [class*="notebook-item"], [data-notebook-id]',
  );

  for (const item of items) {
    const id = item.getAttribute("data-notebook-id") || "";
    const name = item.textContent?.trim() || "";

    // Try getting name from specific child elements
    const nameEl = item.querySelector(
      '[class*="title"], [class*="name"], h3, strong',
    );
    const displayName = nameEl?.textContent?.trim() || name;

    if (id || displayName) {
      notebooks.push({
        id: id || displayName,
        name: displayName,
      });
    }
  }

  // If we're on a notebook page, extract ID from URL
  if (notebooks.length === 0) {
    const id = getCurrentNotebookId();
    if (id) {
      notebooks.push({
        id,
        name:
          document.querySelector('h1, [class*="title"]')?.textContent?.trim() ||
          id,
      });
    }
  }

  return notebooks;
}

async function createNotebook(name: string): Promise<string | null> {
  console.log("[NotebookLM CS] Creating notebook:", name);

  // Try to find and click "New notebook" button
  const createBtn = await waitForElement(
    [
      'button:has-text("New notebook")',
      'button:has-text("Create notebook")',
      'button:has-text("+ New")',
      'button[aria-label*="new notebook" i]',
    ],
    5000,
  );
  if (!createBtn) {
    // Fallback: try to click the first existing notebook in the list
    console.log(
      "[NotebookLM CS] No 'New notebook' button, trying first existing notebook...",
    );
    const firstNb = document.querySelector<HTMLElement>(
      '[data-testid="notebook-list-item"], [class*="notebook-item"], [data-notebook-id], a[href*="/notebook/"]',
    );
    if (firstNb) {
      firstNb.click();
      await sleep(2000);
      return getCurrentNotebookId();
    }
    console.log("[NotebookLM CS] No notebooks found at all");
    return null;
  }

  (createBtn as HTMLElement).click();
  console.log("[NotebookLM CS] Clicked 'New notebook'");

  // Wait for name input and set it
  await sleep(500);
  const nameInput = await waitForElement(
    [
      'input[aria-label="Notebook name"]',
      'input[placeholder*="name" i]',
      'input[placeholder*="title" i]',
      'input:not([type="hidden"])',
    ],
    4000,
  );
  if (nameInput instanceof HTMLInputElement) {
    nameInput.focus();
    nameInput.value = "";
    nameInput.value = name;
    nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    nameInput.dispatchEvent(new Event("change", { bubbles: true }));
    console.log("[NotebookLM CS] Set notebook name:", name);
  } else {
    console.log("[NotebookLM CS] Name input not found, using default name");
  }

  // Confirm creation
  await sleep(300);
  const confirmBtn = await waitForElement(
    [
      'button:has-text("Create")',
      'button:has-text("Save")',
      'button:has-text("OK")',
      'button[type="submit"]',
    ],
    4000,
  );
  if (confirmBtn) {
    (confirmBtn as HTMLElement).click();
    console.log("[NotebookLM CS] Clicked confirm");
  }

  // Wait for redirect and extract notebook ID from URL
  await sleep(2000);
  const id = getCurrentNotebookId();
  console.log("[NotebookLM CS] New notebook ID:", id);
  return id;
}

function getCurrentNotebookId(): string | null {
  const path = window.location.pathname;
  // notebooklm.google.com/notebook/{id} or notebooklm.google.com/u/0/notebook/{id}
  const match = path.match(/\/notebook\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

// ─── DOM Utility Functions ──────────────────────────────

async function waitForElement(
  selector: string | string[],
  timeoutMs: number = 5000,
  root: Element | Document = document,
): Promise<Element | null> {
  const selectors = Array.isArray(selector) ? selector : [selector];
  const startTime = Date.now();

  while (Date.now() - startTime < timeoutMs) {
    // Try each selector
    for (const sel of selectors) {
      try {
        // Handle :has-text() pseudo-selector manually
        if (sel.includes(":has-text(")) {
          const hasTextMatch = sel.match(/:has-text\("([^"]+)"\)/);
          if (hasTextMatch) {
            const baseSel =
              sel.replace(/:has-text\("[^"]+"\)/, "").trim() || "*";
            const searchText = hasTextMatch[1].toLowerCase();
            const elements = root.querySelectorAll(baseSel);
            for (const elem of elements) {
              if (elem.textContent?.toLowerCase().includes(searchText)) {
                return elem;
              }
            }
            continue; // don't try as plain selector for has-text variants
          }
        }
        // Standard selector
        const el = root.querySelector(sel);
        if (el) return el;
      } catch {
        // Invalid selector, skip
      }
    }
    await sleep(80);
  }

  console.log(
    "[NotebookLM CS] waitForElement timed out for:",
    selectors.join(", "),
  );
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
