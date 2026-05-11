# Scribd to PDF

A minimal, elegant Chrome Extension that converts Scribd documents to PDFs directly in your browser. Uses Chrome DevTools Protocol for high-quality PDF generation. No backend required.

## Features

- Clean, minimal interface
- Native Chrome PDF generation via DevTools Protocol
- Automatic lazy loading handling
- Smart UI overlay removal
- Render stability detection
- Streaming PDF transfer for large documents

## Installation

1. Open Chrome → `chrome://extensions/`
2. Enable **Developer mode** (top-right toggle)
3. Click **"Load unpacked"**
4. Select the `chrome-extension` folder

## Usage

1. Click the extension icon in your toolbar
2. Paste a Scribd document URL
3. Click **Download as PDF**
4. The PDF saves automatically to your Downloads folder

## How It Works

1. Converts Scribd URLs to embed URLs
2. Opens the document in a controlled tab
3. Scrolls through pages to trigger lazy loading
4. Removes UI overlays and prepares for print
5. Uses Chrome DevTools Protocol to generate PDF
6. Streams and saves the PDF

## Permissions

| Permission | Purpose |
|------------|---------|
| `debugger` | Chrome DevTools Protocol for PDF generation |
| `downloads` | Save PDF files |
| `scripting` | Page manipulation |
| `storage` | Settings persistence |

## File Structure

```
chrome-extension/
├── manifest.json
├── popup.html
├── popup.css
├── popup.js
├── background.js
├── content.js
└── icons/
```

## Development

Edit files, then click the refresh icon at `chrome://extensions/` to reload.
