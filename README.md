# Scribd to PDF

A minimal Chrome Extension that converts Scribd documents to PDFs directly in your browser.

## Features

- Clean, minimal interface
- Native Chrome PDF generation via DevTools Protocol
- Automatic lazy loading handling
- Smart UI overlay removal
- Render stability detection
- Streaming PDF transfer for large documents

## Installation

1. Open Chrome → chrome://extensions/
2. Enable Developer mode (top-right toggle)
3. Click Load unpacked
4. Select the chrome-extension folder

## Usage

1. Click the extension icon in your toolbar
2. Paste a Scribd document URL
3. Click Download as PDF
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
| debugger | Chrome DevTools Protocol for PDF generation |
| downloads | Save PDF files |
| scripting | Page manipulation |
| storage | Settings persistence |

## License

MIT
