/**
 * Scribd PDF Downloader - Content Script
 * Handles direct page interactions on Scribd embed pages.
 * Most functionality is injected dynamically by background.js via executeScript.
 */

// Listen for messages from background script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  switch (request.action) {
    case 'ping':
      // Health check
      sendResponse({ success: true });
      break;
      
    case 'getPageInfo':
      // Get current page information
      sendResponse(getPageInfo());
      break;
      
    case 'scrollToPage':
      // Scroll to specific page index
      scrollToPage(request.index);
      sendResponse({ success: true });
      break;
      
    case 'getAllPages':
      // Get all page elements
      sendResponse({ 
        count: document.querySelectorAll("[class*='page']").length 
      });
      break;
  }
  return true;
});

/**
 * Get current page information
 */
function getPageInfo() {
  const pages = document.querySelectorAll("[class*='page']");
  const firstPage = pages[0];
  
  return {
    pageCount: pages.length,
    documentHeight: document.documentElement.scrollHeight,
    viewportHeight: window.innerHeight,
    firstPageRect: firstPage ? firstPage.getBoundingClientRect() : null
  };
}

/**
 * Scroll to specific page by index
 */
function scrollToPage(index) {
  const pages = document.querySelectorAll("[class*='page']");
  if (pages[index]) {
    pages[index].scrollIntoView({ 
      behavior: 'instant', 
      block: 'center' 
    });
  }
}

// Log that content script is loaded
console.log('[Scribd Downloader] Content script loaded on:', window.location.href);
