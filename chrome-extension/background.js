/**
 * Scribd PDF Downloader - Background Service Worker
 * Orchestrates the download process using Chrome DevTools Protocol (CDP).
 */

// Active downloads tracking
const activeDownloads = new Map();

// Default settings
const DEFAULT_SETTINGS = {
  headless: true,
  scrollDelay: 0.15,
  renderTimeout: 30,
  paperWidth: 7.25,
  paperHeight: 10.5
};

/**
 * Send message to popup
 */
function sendToPopup(downloadId, message) {
  message.downloadId = downloadId;
  chrome.runtime.sendMessage(message).catch(() => {
    // Popup may be closed, ignore
  });
}

/**
 * Update progress in popup
 */
function updateProgress(downloadId, percent, title, detail) {
  sendToPopup(downloadId, { type: 'progress', percent, title, detail });
}

/**
 * Add log entry in popup
 */
function addLog(downloadId, message) {
  sendToPopup(downloadId, { type: 'log', message });
}

/**
 * Report error to popup
 */
function reportError(downloadId, message) {
  sendToPopup(downloadId, { type: 'error', message });
  cleanupDownload(downloadId);
}

/**
 * Report completion to popup
 */
function reportComplete(downloadId, filename) {
  sendToPopup(downloadId, { type: 'complete', filename });
  cleanupDownload(downloadId);
}

/**
 * Clean up download resources
 */
async function cleanupDownload(downloadId) {
  const download = activeDownloads.get(downloadId);
  if (!download) return;

  // Detach debugger if attached
  if (download.debuggerAttached) {
    try {
      await chrome.debugger.detach({ tabId: download.tabId });
    } catch (e) {
      // Ignore detach errors
    }
  }

  // Close tab if we created it
  if (download.tabId && !download.keepTabOpen) {
    try {
      await chrome.tabs.remove(download.tabId);
    } catch (e) {
      // Ignore close errors
    }
  }

  activeDownloads.delete(downloadId);
}

/**
 * Convert Scribd URL to embed URL
 */
function convertScribdLink(url) {
  const match = url.match(/https?:\/\/www\.scribd\.com\/(?:document|doc)\/(\d+)/);
  if (!match) return null;
  return `https://www.scribd.com/embeds/${match[1]}/content`;
}

/**
 * Get filename from URL
 */
function getFilenameFromUrl(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/$/, '');
    const lastSegment = path.split('/').pop() || 'scribd_document';
    return decodeURIComponent(lastSegment) + '.pdf';
  } catch {
    return 'scribd_document.pdf';
  }
}

/**
 * Main download orchestrator
 */
async function startDownload(downloadId, options) {
  const settings = { ...DEFAULT_SETTINGS, ...options };
  
  activeDownloads.set(downloadId, {
    id: downloadId,
    settings,
    tabId: null,
    debuggerAttached: false,
    cancelled: false
  });

  try {
    updateProgress(downloadId, 5, 'Opening document...', 'Creating new tab');
    addLog(downloadId, `Converting URL: ${settings.originalUrl}`);
    addLog(downloadId, `Embed URL: ${settings.embedUrl}`);
    addLog(downloadId, `Output: ${settings.filename}`);

    // Step 1: Create tab with Scribd embed
    const tab = await chrome.tabs.create({
      url: settings.embedUrl,
      active: !settings.headless
    });

    const download = activeDownloads.get(downloadId);
    download.tabId = tab.id;

    // Wait for page load
    updateProgress(downloadId, 10, 'Loading page...', 'Waiting for Scribd embed to load');
    await waitForTabLoad(tab.id);
    
    if (download.cancelled) throw new Error('Download cancelled');

    addLog(downloadId, 'Page loaded, waiting for initial render...');
    await delay(1000);

    // Step 2: Hide cookie dialogs
    updateProgress(downloadId, 15, 'Preparing document...', 'Hiding cookie dialogs');
    await executeScript(tab.id, hideCookieDialogsScript);
    addLog(downloadId, 'Cookie dialogs hidden');

    // Step 3: Scroll through pages
    updateProgress(downloadId, 20, 'Loading pages...', 'Scrolling to trigger lazy loading');
    addLog(downloadId, 'Starting page scrolling...');
    
    const pageCount = await scrollThroughPages(downloadId, tab.id, settings.scrollDelay);
    
    if (download.cancelled) throw new Error('Download cancelled');
    if (pageCount === 0) throw new Error('No printable pages detected');
    
    addLog(downloadId, `Loaded ${pageCount} pages`);

    // Step 4: Prepare document for print
    updateProgress(downloadId, 60, 'Preparing for print...', 'Removing UI overlays');
    const prepResult = await executeScript(tab.id, prepareDocumentScript);
    addLog(downloadId, `Removed toolbars, adjusted ${prepResult.containers} containers`);

    // Step 5: Inject print styles
    updateProgress(downloadId, 70, 'Applying print styles...', 'Injecting CSS');
    await executeScript(tab.id, injectPrintStylesScript);
    addLog(downloadId, 'Print CSS injected');

    // Step 6: Wait for render stability
    updateProgress(downloadId, 75, 'Waiting for render stability...', 
      `Monitoring fonts and images (${settings.renderTimeout}s max)`);
    
    const settled = await waitForRenderStability(downloadId, tab.id, settings.renderTimeout);
    addLog(downloadId, settled ? 'Render settled' : 'Render timeout reached, continuing...');

    if (download.cancelled) throw new Error('Download cancelled');

    // Step 7: Detect paper size
    updateProgress(downloadId, 80, 'Configuring page size...', 'Detecting document dimensions');
    const paperSize = await executeScript(tab.id, detectPaperSizeScript);
    settings.paperWidth = paperSize.widthInches;
    settings.paperHeight = paperSize.heightInches;
    addLog(downloadId, `Page size: ${paperSize.widthInches.toFixed(2)}" x ${paperSize.heightInches.toFixed(2)}" (${paperSize.selector})`);

    // Step 8: Scroll to top
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.scrollTo(0, 0)
    });

    // Step 9: Use CDP to print PDF
    updateProgress(downloadId, 85, 'Generating PDF...', 'Using Chrome DevTools Protocol');
    addLog(downloadId, 'Attaching debugger for CDP...');
    
    await attachDebugger(tab.id);
    download.debuggerAttached = true;
    
    addLog(downloadId, 'Debugger attached, printing to PDF...');
    
    const pdfData = await printToPDF(downloadId, tab.id, settings);
    
    if (download.cancelled) throw new Error('Download cancelled');

    // Step 10: Save PDF
    updateProgress(downloadId, 95, 'Saving PDF...', 'Downloading file');
    
    const blob = new Blob([pdfData], { type: 'application/pdf' });
    const reader = new FileReader();
    
    const dataUrl = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });

    const downloadItem = await chrome.downloads.download({
      url: dataUrl,
      filename: settings.filename,
      saveAs: false
    });

    addLog(downloadId, 'PDF saved successfully!');
    updateProgress(downloadId, 100, 'Complete!', 'Download finished');
    
    reportComplete(downloadId, settings.filename);

  } catch (error) {
    console.error('Download error:', error);
    addLog(downloadId, `Error: ${error.message}`);
    reportError(downloadId, error.message);
  }
}

/**
 * Wait for tab to finish loading
 */
function waitForTabLoad(tabId) {
  return new Promise((resolve) => {
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

/**
 * Execute script in tab and return result
 */
async function executeScript(tabId, func, args = []) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args
  });
  return results[0]?.result;
}

/**
 * Attach Chrome debugger
 */
function attachDebugger(tabId) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach({ tabId }, '1.3', () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve();
      }
    });
  });
}

/**
 * Send CDP command
 */
function sendCDPCommand(tabId, method, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand({ tabId }, method, params, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result);
      }
    });
  });
}

/**
 * Print to PDF using CDP
 */
async function printToPDF(downloadId, tabId, settings) {
  // Set print media
  await sendCDPCommand(tabId, 'Emulation.setEmulatedMedia', { media: 'print' });
  
  // Print to PDF with streaming
  const result = await sendCDPCommand(tabId, 'Page.printToPDF', {
    landscape: false,
    displayHeaderFooter: false,
    printBackground: true,
    scale: 1,
    paperWidth: settings.paperWidth,
    paperHeight: settings.paperHeight,
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0,
    preferCSSPageSize: false,
    transferMode: 'ReturnAsStream'
  });

  if (!result.stream) {
    // Fallback to base64 data
    return base64ToArrayBuffer(result.data);
  }

  // Read stream
  return await readPDFStream(tabId, result.stream);
}

/**
 * Read PDF stream from CDP
 */
async function readPDFStream(tabId, streamHandle) {
  const chunks = [];
  const CHUNK_SIZE = 1024 * 1024; // 1MB chunks

  while (true) {
    const result = await sendCDPCommand(tabId, 'IO.read', {
      handle: streamHandle,
      size: CHUNK_SIZE
    });

    if (result.data) {
      const data = result.base64Encoded 
        ? base64ToArrayBuffer(result.data)
        : new TextEncoder().encode(result.data);
      chunks.push(data);
    }

    if (result.eof) break;
  }

  // Close stream
  await sendCDPCommand(tabId, 'IO.close', { handle: streamHandle });

  // Combine chunks
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  
  for (const chunk of chunks) {
    combined.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }

  return combined.buffer;
}

/**
 * Convert base64 to ArrayBuffer
 */
function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Utility delay function
 */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Scroll through all pages
 */
async function scrollThroughPages(downloadId, tabId, scrollDelay) {
  let scrolledCount = 0;
  let stableRounds = 0;
  let lastTotalPages = -1;

  while (stableRounds < 2) {
    const pageElements = await executeScript(tabId, getPageElementsScript);
    const totalPages = pageElements.length;

    if (totalPages === 0) return 0;

    if (totalPages === lastTotalPages) {
      stableRounds++;
    } else {
      stableRounds = 0;
      lastTotalPages = totalPages;
      if (totalPages > scrolledCount) {
        addLog(downloadId, `Detected ${totalPages} pages after lazy loading...`);
      }
    }

    // Scroll to each new page
    for (let i = scrolledCount; i < totalPages; i++) {
      await executeScript(tabId, scrollToElementScript, [i]);
      await delay(scrollDelay * 1000);
      
      if ((i + 1) % 10 === 0) {
        addLog(downloadId, `Scrolled ${i + 1}/${totalPages} pages...`);
        updateProgress(downloadId, 20 + Math.floor((i / totalPages) * 40), 
          'Loading pages...', `Scrolled ${i + 1}/${totalPages} pages`);
      }

      const download = activeDownloads.get(downloadId);
      if (download?.cancelled) return 0;
    }

    scrolledCount = totalPages;
    await delay(500);

    const download = activeDownloads.get(downloadId);
    if (download?.cancelled) return 0;
  }

  return scrolledCount;
}

/**
 * Wait for render stability
 */
async function waitForRenderStability(downloadId, tabId, timeoutSeconds) {
  const startTime = Date.now();
  const timeoutMs = timeoutSeconds * 1000;
  let lastSample = '';
  let stableTicks = 0;

  return new Promise((resolve) => {
    const check = async () => {
      const sample = await executeScript(tabId, getRenderSampleScript);
      const isBusy = sample.pendingImages > 0 || sample.busyNodes > 0;
      const currentSample = JSON.stringify(sample);

      if (!isBusy && currentSample === lastSample) {
        stableTicks++;
      } else {
        stableTicks = 0;
      }

      lastSample = currentSample;

      if (stableTicks >= 2) {
        resolve(true);
        return;
      }

      if (Date.now() - startTime >= timeoutMs) {
        resolve(false);
        return;
      }

      const download = activeDownloads.get(downloadId);
      if (download?.cancelled) {
        resolve(false);
        return;
      }

      setTimeout(check, 200);
    };

    // Wait for fonts first, then start checking
    executeScript(tabId, waitForFontsScript).then(() => check());
  });
}

// ============ Content Scripts (Functions to inject) ============

function hideCookieDialogsScript() {
  // Cookie dialog selectors
  const closeButtonSelectors = [
    '[class*="cookie"] [class*="close"]',
    '[class*="cookie"] [class*="dismiss"]',
    '[class*="cookie"] button[aria-label*="close"]',
    '[class*="cookie"] button[aria-label*="Close"]',
    '[class*="consent"] [class*="close"]',
    '[class*="consent"] [class*="dismiss"]',
    '[class*="banner"] [class*="close"]',
    '[class*="banner"] [class*="dismiss"]',
    '[class*="notice"] [class*="close"]',
    '[class*="notice"] [class*="dismiss"]',
    'button[class*="close"]',
    'button[aria-label="Close"]',
    'button[aria-label="close"]',
    'button[aria-label="Dismiss"]',
    '[data-dismiss]',
    '[role="button"][class*="close"]'
  ];

  closeButtonSelectors.forEach((selector) => {
    try {
      document.querySelectorAll(selector).forEach((button) => button.click());
    } catch (error) {}
  });

  const cookieSelectors = [
    '[class*="cookie"]',
    '[class*="Cookie"]',
    '[class*="consent"]',
    '[class*="Consent"]',
    '[class*="gdpr"]',
    '[class*="GDPR"]',
    '[id*="cookie"]',
    '[id*="Cookie"]',
    '[id*="consent"]',
    '[id*="gdpr"]',
    '[class*="privacy-notice"]',
    '[class*="Privacy"]',
    '[class*="cookie-banner"]',
    '[class*="cookie-notice"]',
    '[class*="cookie-popup"]',
    '[class*="cookie-modal"]',
    '[class*="CookieConsent"]',
    '[class*="notice-banner"]',
    '.cc-window',
    '.cc-banner',
    '#onetrust-consent-sdk',
    '#onetrust-banner-sdk',
    '.evidon-banner',
    '.truste_box_overlay',
    '[class*="osano-cm"]',
    '[id*="osano"]'
  ];

  cookieSelectors.forEach((selector) => {
    try {
      document.querySelectorAll(selector).forEach((element) => element.remove());
    } catch (error) {}
  });

  document.querySelectorAll('*').forEach((element) => {
    try {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const text = (element.innerText || '').toLowerCase();
      const fixedAtTop =
        (style.position === 'fixed' || style.position === 'sticky') &&
        rect.top < 100;

      if (
        fixedAtTop &&
        (
          text.includes('cookie') ||
          text.includes('privacy') ||
          text.includes('consent') ||
          text.includes('analytics') ||
          text.includes('advertising') ||
          text.includes('personalization')
        )
      ) {
        element.remove();
      }
    } catch (error) {}
  });
}

function getPageElementsScript() {
  return Array.from(document.querySelectorAll("[class*='page']"));
}

function scrollToElementScript(index) {
  const elements = document.querySelectorAll("[class*='page']");
  if (elements[index]) {
    elements[index].scrollIntoView({ behavior: 'instant', block: 'center' });
  }
}

function prepareDocumentScript() {
  const removed = { toolbarTop: false, toolbarBottom: false, containers: 0 };

  const toolbarTop = document.querySelector('.toolbar_top');
  if (toolbarTop) {
    toolbarTop.remove();
    removed.toolbarTop = true;
  }

  const toolbarBottom = document.querySelector('.toolbar_bottom');
  if (toolbarBottom) {
    toolbarBottom.remove();
    removed.toolbarBottom = true;
  }

  document.querySelectorAll('.document_scroller').forEach((element) => {
    element.setAttribute('data-scribd-print-root', 'true');
    element.style.position = 'static';
    element.style.top = 'auto';
    element.style.bottom = 'auto';
    element.style.left = 'auto';
    element.style.right = 'auto';
    element.style.overflow = 'visible';
    element.style.maxHeight = 'none';
    element.style.height = 'auto';
    element.style.margin = '0';
    element.style.padding = '0';
    removed.containers++;
  });

  return removed;
}

function injectPrintStylesScript() {
  const existing = document.getElementById('scribd-print-styles');
  if (existing) {
    existing.remove();
  }

  const style = document.createElement('style');
  style.id = 'scribd-print-styles';
  style.textContent = `
    [class*="cookie"],
    [class*="Cookie"],
    [class*="consent"],
    [class*="Consent"],
    [class*="gdpr"],
    [class*="privacy-notice"],
    [class*="notice-banner"],
    [id*="cookie"],
    [id*="consent"],
    [class*="osano-cm"],
    [id*="osano"] {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      height: 0 !important;
      overflow: hidden !important;
    }

    [data-scribd-print-root="true"],
    .document_scroller {
      position: static !important;
      top: auto !important;
      right: auto !important;
      bottom: auto !important;
      left: auto !important;
      overflow: visible !important;
      height: auto !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    @media print {
      @page {
        size: 7.25in 10.5in;
        margin: 0;
      }

      html, body {
        margin: 0 !important;
        padding: 0 !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }

      .toolbar_top, .toolbar_bottom {
        display: none !important;
      }

      [data-scribd-print-root="true"], .document_scroller {
        position: static !important;
        overflow: visible !important;
        height: auto !important;
      }

      .outer_page {
        margin: 0 !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
        break-after: page !important;
        page-break-after: always !important;
      }

      .outer_page:last-of-type {
        break-after: auto !important;
        page-break-after: auto !important;
      }

      mjx-container, .MathJax, .katex, math, svg {
        visibility: visible !important;
        overflow: visible !important;
      }
    }
  `;

  document.head.appendChild(style);
}

function waitForFontsScript() {
  if (document.fonts && document.fonts.ready) {
    return document.fonts.ready.catch(() => undefined);
  }
  return Promise.resolve();
}

function getRenderSampleScript() {
  const pages = Array.from(document.querySelectorAll("[class*='page']"));
  const heights = pages.slice(0, 12).map((element) =>
    Math.round(element.getBoundingClientRect().height)
  );
  const pendingImages = Array.from(document.images || []).filter(
    (image) => !image.complete
  ).length;
  const busyNodes = document.querySelectorAll(
    "[aria-busy='true'], [class*='loading'], [class*='spinner']"
  ).length;

  return {
    pageCount: pages.length,
    heights,
    pendingImages,
    busyNodes
  };
}

function detectPaperSizeScript() {
  const candidates = [
    '.outer_page',
    '.newpage',
    '.outer_page_container',
    "[class*='page']"
  ];

  for (const selector of candidates) {
    const element = document.querySelector(selector);
    if (!element) continue;

    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return {
        widthInches: Math.max(1.0, Math.round((rect.width / 96) * 1000) / 1000),
        heightInches: Math.max(1.0, Math.round((rect.height / 96) * 1000) / 1000),
        selector
      };
    }
  }

  return {
    widthInches: 7.25,
    heightInches: 10.5,
    selector: 'default'
  };
}

// ============ Message Handler ============

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'startDownload') {
    startDownload(message.downloadId, message.options);
    sendResponse({ success: true });
  } else if (message.action === 'cancelDownload') {
    const download = activeDownloads.get(message.downloadId);
    if (download) {
      download.cancelled = true;
    }
    sendResponse({ success: true });
  }
  return true;
});
