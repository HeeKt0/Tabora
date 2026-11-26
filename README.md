# Tabora — *Your browser remembers.*

Tabora is a privacy-first Chrome Manifest V3 extension that turns your browser into a structured personal memory and workspace manager.

## Features
- **Smart Dashboard**: View open tabs, active workspaces, recently saved pages, recently accessed pages inside Tabora, and archived items.
- **Tab Management**: Group open tabs by workspace or window, detect duplicate tabs, move tabs between workspaces, save or archive tabs without losing metadata, and bulk-close with explicit confirmation.
- **Smart Page Memory**: One-click save from the popup (`Alt+Shift+S` for instant quick-save) with title, URL, favicon, auto-extracted description, workspace, tags, collections, and personal notes.
- **Natural-Language & Advanced Search**: Ask naturally (e.g., *"Find the website where I learned about Blender animations last week"*) via the `Ctrl+K` / `Cmd+K` Command Search palette or the Search Results screen with workspace, collection, date, and archive filters.
- **Backup & Export**: Full JSON export/import (Merge or Replace), RFC-4180 CSV export, and complete local data deletion.
- **Privacy First**: All data is stored locally in IndexedDB. Minimal permissions (`tabs`, `activeTab`, `scripting`, `storage`). Never auto-closes tabs or transmits browsing data without explicit user consent.

## Installation (Chrome / Chromium)
1. Unzip `tabora-extension.zip` to a local folder.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped `tabora` folder (containing `manifest.json`).

## Running Tests
```bash
npm test
```
