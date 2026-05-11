/**
 * Scribd PDF Downloader - Popup Script
 * Handles UI interactions and communicates with the background service worker.
 */

// DOM Elements
const inputSection = document.getElementById('input-section');
const progressSection = document.getElementById('progress-section');
const successSection = document.getElementById('success-section');
const errorSection = document.getElementById('error-section');

const scribdUrlInput = document.getElementById('scribd-url');
const urlError = document.getElementById('url-error');
const headlessModeCheckbox = document.getElementById('headless-mode');
const scrollDelayInput = document.getElementById('scroll-delay');
const renderTimeoutInput = document.getElementById('render-timeout');

const downloadBtn = document.getElementById('download-btn');
const cancelBtn = document.getElementById('cancel-btn');
const newDownloadBtn = document.getElementById('new-download-btn');
const retryBtn = document.getElementById('retry-btn');

const statusTitle = document.getElementById('status-title');
const statusDetail = document.getElementById('status-detail');
const progressBar = document.getElementById('progress-bar');
const progressLog = document.getElementById('progress-log');
const successFilename = document.getElementById('success-filename');
const errorMessage = document.getElementById('error-message');

// State
let currentDownloadId = null;

// Scribd URL regex patterns
const SCRIBD_URL_PATTERNS = [
  /^https?:\/\/www\.scribd\.com\/document\/\d+/,
  /^https?:\/\/www\.scribd\.com\/doc\/\d+/,
  /^https?:\/\/scribd\.com\/document\/\d+/,
  /^https?:\/\/scribd\.com\/doc\/\d+/
];

/**
 * Validate if the URL is a valid Scribd document URL
 */
function isValidScribdUrl(url) {
  if (!url || !url.trim()) return false;
  return SCRIBD_URL_PATTERNS.some(pattern => pattern.test(url.trim()));
}

/**
 * Convert Scribd URL to embed URL (ported from Python)
 */
function convertScribdLink(url) {
  const match = url.match(/https?:\/\/www\.scribd\.com\/(?:document|doc)\/(\d+)/);
  if (!match) return null;
  return `https://www.scribd.com/embeds/${match[1]}/content`;
}

/**
 * Get filename from URL (ported from Python)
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
 * Switch between sections
 */
function showSection(section) {
  inputSection.classList.add('hidden');
  progressSection.classList.add('hidden');
  successSection.classList.add('hidden');
  errorSection.classList.add('hidden');
  section.classList.remove('hidden');
}

/**
 * Add log entry to progress log
 */
function addLog(message) {
  const entry = document.createElement('div');
  entry.textContent = `> ${message}`;
  progressLog.appendChild(entry);
  progressLog.scrollTop = progressLog.scrollHeight;
}

/**
 * Update progress UI
 */
function updateProgress(percent, title, detail) {
  progressBar.style.width = `${percent}%`;
  if (title) statusTitle.textContent = title;
  if (detail) statusDetail.textContent = detail;
}

/**
 * Start the download process
 */
async function startDownload() {
  const url = scribdUrlInput.value.trim();
  
  if (!isValidScribdUrl(url)) {
    urlError.classList.remove('hidden');
    scribdUrlInput.focus();
    return;
  }
  urlError.classList.add('hidden');

  const embedUrl = convertScribdLink(url);
  if (!embedUrl) {
    urlError.textContent = 'Could not convert URL to embed format';
    urlError.classList.remove('hidden');
    return;
  }

  const filename = getFilenameFromUrl(url);
  
  const options = {
    originalUrl: url,
    embedUrl: embedUrl,
    filename: filename,
    headless: headlessModeCheckbox.checked,
    scrollDelay: parseFloat(scrollDelayInput.value) || 0.15,
    renderTimeout: parseInt(renderTimeoutInput.value) || 30
  };

  // Reset progress UI
  progressLog.innerHTML = '';
  updateProgress(0, 'Initializing...', 'Preparing document');
  showSection(progressSection);

  // Generate unique download ID
  currentDownloadId = Date.now().toString();

  // Send message to background service worker
  try {
    chrome.runtime.sendMessage({
      action: 'startDownload',
      downloadId: currentDownloadId,
      options: options
    });
  } catch (error) {
    showError('Failed to start download: ' + error.message);
  }
}

/**
 * Cancel the current download
 */
function cancelDownload() {
  if (currentDownloadId) {
    chrome.runtime.sendMessage({
      action: 'cancelDownload',
      downloadId: currentDownloadId
    });
  }
  showSection(inputSection);
  currentDownloadId = null;
}

/**
 * Show success state
 */
function showSuccess(filename) {
  successFilename.textContent = filename;
  showSection(successSection);
}

/**
 * Show error state
 */
function showError(message) {
  errorMessage.textContent = message;
  showSection(errorSection);
}

/**
 * Reset for new download
 */
function resetForm() {
  scribdUrlInput.value = '';
  progressLog.innerHTML = '';
  showSection(inputSection);
  currentDownloadId = null;
}

/**
 * Listen for status updates from background script
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.downloadId !== currentDownloadId) return;

  switch (message.type) {
    case 'progress':
      updateProgress(message.percent, message.title, message.detail);
      break;
    
    case 'log':
      addLog(message.message);
      break;
    
    case 'complete':
      showSuccess(message.filename);
      break;
    
    case 'error':
      showError(message.message);
      break;
  }
});

// Event Listeners
downloadBtn.addEventListener('click', startDownload);

cancelBtn.addEventListener('click', cancelDownload);

newDownloadBtn.addEventListener('click', resetForm);

retryBtn.addEventListener('click', () => {
  showSection(inputSection);
});

scribdUrlInput.addEventListener('input', () => {
  if (isValidScribdUrl(scribdUrlInput.value.trim())) {
    urlError.classList.add('hidden');
  }
});

scribdUrlInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    startDownload();
  }
});

// Load saved settings on popup open
document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['headlessMode', 'scrollDelay', 'renderTimeout'], (result) => {
    if (result.headlessMode !== undefined) {
      headlessModeCheckbox.checked = result.headlessMode;
    }
    if (result.scrollDelay) {
      scrollDelayInput.value = result.scrollDelay;
    }
    if (result.renderTimeout) {
      renderTimeoutInput.value = result.renderTimeout;
    }
  });
});

// Save settings when changed
headlessModeCheckbox.addEventListener('change', () => {
  chrome.storage.local.set({ headlessMode: headlessModeCheckbox.checked });
});

scrollDelayInput.addEventListener('change', () => {
  chrome.storage.local.set({ scrollDelay: parseFloat(scrollDelayInput.value) });
});

renderTimeoutInput.addEventListener('change', () => {
  chrome.storage.local.set({ renderTimeout: parseInt(renderTimeoutInput.value) });
});
