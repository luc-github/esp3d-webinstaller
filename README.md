# ESP3D Web Installer ![Development](https://img.shields.io/badge/dynamic/json?label=Development&query=$.devt&color=green&url=https://raw.githubusercontent.com/luc-github/ESP3D-webinstaller/refs/heads/main/info.json)

[![License: LGPL v3](https://img.shields.io/badge/License-LGPL%20v3-blue.svg)](https://www.gnu.org/licenses/lgpl-3.0)

A modern, browser-based firmware installer for ESP32 devices using the Web Serial API. Flash your device directly from your browser without installing any software.

![ESP3D Web Installer Screenshot](images/screenshot.png)

> [!WARNING]
>### Disclaimer
> The software is provided 'as is,' without any warranty of any kind, expressed or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, and non-infringement. In no event shall the authors or copyright holders be liable for any claim, damages, or other liability, whether in an action of contract, tort, or otherwise, arising from, out of, or in connection with the software or the use or other dealings in the software.
>It is essential that you carefully read and understand this disclaimer before using this software and its components. If you do not agree with any part of this disclaimer, please refrain from using the software.  

## ✨ Features

- **No installation required** - Works directly in Chrome, Edge, or Opera
- **Multi-project support** - Configure multiple firmware projects with a 3D carousel selector
- **Multi-language support** - English and French included, easily extensible
- **Progress tracking** - Real-time progress bar and detailed console logs
- **Adjustable flash speed** - Select baudrate in UI (921600/460800/230400/115200)
- **Error categorization** - Detailed error logging with configurable filtering
- **Flash statistics** - Track successful flashes per project
- **Release notes link** - Clickable version with 📋 icon linking to release notes
- **Fully customizable** - Branding, colors, footer links via configuration files
- **Write verification** - After each file is written, esptool-js reads back the MD5 of the flash region and the flash fails on a mismatch
- **Local flashing** - All firmware flashing happens locally in your browser; the firmware files are not sent anywhere
- **No CDN for flashing** - ESPTool.js is bundled (`js/esptool-bundle.js`), so flashing needs no external script
- **Ads** - In production, `js/ads.js` loads Google AdSense (skipped on localhost and private networks); see `privacy.html` for the consent and data description

## 🚀 Quick Start

### Prerequisites

- A web server (Apache, Nginx, or local development server; PHP 8+ required only if `analytics: true` is enabled)
- A compatible browser: Chrome 89+, Edge 89+, or Opera 75+
- ESP32 device with USB connection
- **Node.js / npm:** Not required (vanilla HTML/CSS/JS, no build step, no `package.json`, no `node_modules`). Only optional for local JS syntax checking (`node --check js/script.js`).
- **ESPTool.js:** `0.5.7` (already bundled in `js/esptool-bundle.js`; no `npm install` or build step required).

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/luc-github/esp3d-webinstaller.git
   cd esp3d-webinstaller
   ```

2. **ESPTool.js bundle:** `js/esptool-bundle.js` is in the repository (esptool-js 0.5.7). Nothing to download; see [Updating ESPTool.js](#updating-esptooljs) to change the version.

3. **Add your firmware files:**
   ```
   firmware/
   └── your-project/
       ├── bootloader.bin
       ├── partitions.bin
       └── firmware.bin
   ```

4. **Configure your project** (see [Configuration](#-configuration) section)

5. **Deploy to your web server** or test locally:
   ```bash
   # PHP built-in server (recommended, enables analytics/logging endpoints)
   php -S localhost:8000

   # Or Python simple HTTP server (static mode)
   python -m http.server 8000
   ```

6. **Open in browser:** `http://localhost:8000`

> [!TIP]
> Use the PHP server when you want flash statistics/error logging (`log-flash.php`, `get-flash-counts.php`, `get-flash-errors.php`).
> Use the Python server for quick static testing.

## 📁 Project Structure

```
esp3d-webinstaller/
├── index.html              # Main application page
├── privacy.html            # Privacy policy page
├── terms.html              # Terms of service page
├── style.css               # Application styles
│
├── js/
│   ├── script.js           # Main application logic
│   ├── version.js          # Installer version and build date
│   ├── ads.js              # Google AdSense loader (production only)
│   └── esptool-bundle.js   # ESPTool.js library (esptool-js 0.5.7, bundled)
│
├── config.json             # Project/firmware configuration
├── page-config.json        # Page branding and settings
│
├── lang/
│   ├── en.json             # English translations
│   └── fr.json             # French translations
│
├── log-flash.php           # Flash event logging endpoint
├── get-flash-counts.php    # Retrieve flash statistics
├── get-flash-errors.php    # Retrieve detailed error logs
├── flash-counts.json       # Flash statistics data
├── flash-errors.json       # Detailed error logs
│
├── images/
│   ├── powered-logo.png    # Header logo
│   ├── favicon.ico         # Browser favicon
│   └── espressif.png       # Credits logo
│
└── firmware/
    └── your-project/
        ├── bootloader.bin
        ├── partitions.bin
        └── firmware.bin
```

## ⚙️ Configuration

### `config.json` - Firmware Projects

This file defines the firmware projects available in the installer.

```json
{
  "projects": [
    {
      "id": "my-project",
      "name": "My ESP32 Project",
      "enabled": true,
      "description": {
        "en": "English description of your project",
        "fr": "Description française de votre projet"
      },
      "version": "1.0.0",
      "releaseNotes": "https://github.com/your-repo/releases/tag/v1.0.0",
      "versions": [
        {
          "id": "2.0.0",
          "version": "2.0.0",
          "active": true,
          "releaseNotes": "https://github.com/your-repo/releases/tag/v2.0.0",
          "firmware": {
            "meta": {
              "chip": "esp32",
              "flash_mode": "dio",
              "flash_freq": "80m",
              "before": "default_reset",
              "after": "hard_reset"
            },
            "root": "my-project/v2.0.0",
            "files": [
              { "file": "bootloader.bin", "offset": "0x1000" },
              { "file": "partitions.bin", "offset": "0x8000" },
              { "file": "firmware.bin", "offset": "0x10000" }
            ]
          }
        }
      ],
      "image": "images/my-project.png",
      "badgeImage": "images/my-badge.png",
      "icon_left": "images/my-project-icon.svg",
      "icon_right": "images/my-radio-icon.svg",
      "url": "https://your-project-website.com",
      "documentation": "https://your-project-docs.com",
      "badge": {
        "en": "Stable",
        "fr": "Stable"
      }
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique identifier for the project |
| `name` | string | Display name shown in the carousel |
| `enabled` | boolean | Set to `false` to show as "coming soon" |
| `description` | object | Localized descriptions (en, fr, etc.) |
| `version` | string | Firmware version displayed on the card |
| `releaseNotes` | string | URL to release notes (optional). If set, version becomes clickable with 📋 icon |
| `versions` | array | Version list for rollback support (`active: true` used as default) |
| `firmware` | object/array/string | Legacy firmware definition (still supported) |
| `image` | string | Project card image (optional) |
| `badgeImage` | string | Small image overlay at bottom-right of card image, 25% height (optional) |
| `icon_left` | string | Left icon below description, same row as icon_right (optional) |
| `icon_right` | string | Right icon, same size as icon_left, to its right (optional) |
| `url` | string | Link to project website (optional) |
| `documentation` | string | Link to documentation (optional) |
| `badge` | object | Localized badge text (e.g., "Beta", "Stable") |

#### Versioned firmware format (recommended)

Use this object format to avoid repeating the same path prefix and to define flash behavior per project:

```json
"versions": [
  {
    "id": "2.0.0",
    "version": "2.0.0",
    "active": true,
    "downloadFirmware": "firmware/my-project/v2.0.0/esp3dfw.bin",
    "firmware": {
      "meta": {
        "chip": "esp32",
        "flash_mode": "dio",
        "flash_freq": "80m",
        "before": "default_reset",
        "after": "hard_reset"
      },
      "root": "my-project/v2.0.0",
      "files": [
        { "file": "bootloader.bin", "offset": "0x1000" },
        { "file": "partitions.bin", "offset": "0x8000" },
        { "file": "firmware.bin", "offset": "0x10000" }
      ]
    }
  }
]
```

- Put each version in its own folder (example: `firmware/my-project/v2.0.0/...`)
- `active: true` marks the default version selected in UI
- users can pick another entry in the firmware version dropdown to rollback
- `root`: common directory under `firmware/` used for all entries in `files`
- `meta.flash_mode` / `meta.flash_freq`: passed to esptool-js during write
- `meta.before` / `meta.after`: connection/reset strategy for `main()` and `after()`
- `downloadFirmware` (optional but recommended): the file behind the card's download link for this version, for offline or SD-card updates. It can be a single binary (`esp3dfw.bin`, as for the Pibot a12/a13 entries) or a zip (`<BUILD>_<version>.zip`, as for a14: `esp3dfw.bin`, the `.elf` and `ui_resources_kit/`). The link is shown only when the card has a `downloadFirmware`; if the selected version has none, the UI falls back to `firmware/<root>/esp3dfw.bin` (`getProjectDownloadFirmware` in `js/script.js`)
- `eraseAllNote` (optional): a key of `lang/*.json` (for example `"eraseAllNoteA14"`). When this version is selected, its text is shown under "Erase all flash memory" in the flash options. It only suggests erase-all: the checkbox is never ticked or locked
- `enabled: false` on a version removes it from the version dropdown and from the card; on a card, the card is still shown but greyed and cannot be selected
- `hidden: true` on a card removes the card when `config.json` is loaded: it is not shown anywhere and its versions do not appear in the version dropdown. The entry and its files are kept (`log-flash.php` still accepts its ID for old statistics)
- `downloadSymbols` (optional): the debug symbols package of this version (`<BUILD>_<version>_symbols.zip`, holding the `.elf`). When it is set, the card shows "🧝 Symbols (.elf)" next to the firmware download; the `.elf` is only needed to decode a crash report
- `releaseNotes` (optional): link opened by the version badge. Use a path relative to the site (`firmware/<root>/releasenotes.html`) so that a local test opens the local file, not the live site
- Legacy format (`firmware` as object/array/string) is still supported for backward compatibility

#### Version tags and icons (optional)

On each entry in the `versions` array inside `config.json`, you can add optional UI hints for the **firmware version dropdown** (header):

| Field | Aliases | Description |
|-------|---------|-------------|
| `versionTag` | `tag` | Preset key (see `page-config.json` → `firmware_versions.tag_presets`). Examples: `preview`, `stable`, `beta`, `latest`, `legacy`, `rc`. Unknown values still show a small generic badge. |
| `versionTagIcon` | `tagIcon` | Overrides the preset icon (emoji or short text). |
| `versionTagLabel` | `tagLabel` | Short label shown next to the icon in the pill. |

Preset icons and labels are defined in **`page-config.json`** under `firmware_versions.tag_presets` (merged with built-in defaults in `js/script.js` if the key is missing). Each preset is an object `{ "icon": "…", "short": "…" }` or a shorthand string (treated as the icon only).

#### Flash baudrate (UI + `page-config.json`)

The flash speed is chosen from a **dropdown** in Flash Options (not a native `<select>`). Configure the list and default in **`page-config.json`**:

```json
"flash_baudrate": {
  "options": [921600, 460800, 230400, 115200],
  "default": 921600
}
```

- **`options`**: array of positive integers; order in the UI follows this array.
- **`default`**: used when nothing valid is stored in `localStorage` under `flashBaudrate`, or when the saved value is no longer in `options`.

If `flash_baudrate` is omitted, the installer falls back to the same list and default as in code (`js/script.js`).

#### Serial monitor baudrate (UI + `page-config.json`)

The serial monitor uses its own **dropdown** (same custom UI as flash baudrate). Configure it in **`page-config.json`**:

```json
"serial_monitor": {
  "options": [2000000, 1500000, 1000000, 921600, 460800, 230400, 115200, 74880, 57600, 38400, 19200, 9600],
  "default": 115200
}
```

- **`options`**: array of positive integers; display order follows the array order exactly.
- **`default`**: used when no valid value exists in `localStorage` under `monitorBaudrate`.

### `page-config.json` - Page Settings

This file configures branding, links, and visual settings.

```json
{
  "appearance": {
    "default_theme": "auto"
  },
  "branding": {
    "logo": "images/powered-logo.png",
    "favicon": "images/favicon.ico"
  },
  "languages": [
    {
      "code": "en",
      "name": "English",
      "default": true
    },
    {
      "code": "fr",
      "name": "Français"
    }
  ],
  "links": {
    "github": {
      "enabled": true,
      "url": "https://github.com/your-repo/issues/new"
    }
  },
  "footer": {
    "enabled": true,
    "links": [
      { "key": "privacyPolicy", "url": "privacy.html" },
      { "key": "termsOfService", "url": "terms.html" }
    ]
  },
  "browser_compatibility": {
    "show_warning": true,
    "supported_browsers": ["Chrome", "Edge", "Opera"]
  },
  "flash_baudrate": {
    "options": [921600, 460800, 230400, 115200],
    "default": 921600
  },
  "serial_monitor": {
    "options": [2000000, 1500000, 1000000, 921600, 460800, 230400, 115200, 74880, 57600, 38400, 19200, 9600],
    "default": 115200
  },
  "firmware_versions": {
    "enabled": true,
    "tag_presets": {
      "preview": { "icon": "🔭", "short": "Preview" }
    }
  },
  "theme": {
    "primary_color": "#667eea",
    "secondary_color": "#764ba2",
    "success_color": "#00ff00",
    "error_color": "#ff5555",
    "warning_color": "#ffaa00"
  },
  "audio_feedback": {
    "enabled": true,
    "verbosity": "normal",
    "volume": 0.7,
    "events": {
      "start": "sounds/[lang]/start.mp3",
      "boot_prompt": "sounds/[lang]/press-boot.mp3",
      "connected": "sounds/[lang]/connected.mp3",
      "erasing": "sounds/[lang]/erasing.mp3",
      "flashing_start": "sounds/[lang]/flashing-start.mp3",
      "success": "sounds/[lang]/success.mp3",
      "error": "sounds/error.mp3"
    }
  }
}
```

| Option | Description |
|--------|-------------|
| `analytics` | `false` for static hosting (GitHub Pages), `true` for PHP server with logging |
| `appearance` | `default_theme`: `"auto"`, `"light"` or `"dark"` for first visit (`localStorage` key `installerTheme` then overrides) |
| `branding` | Logo and favicon paths |
| `languages` | Available languages configuration |
| `links.github` | "Report Issue" button configuration |
| `footer` | Footer visibility and legal page links |
| `browser_compatibility` | Warning for unsupported browsers |
| `flash_baudrate` | `options` (baud list) and `default` for the flash-speed dropdown |
| `serial_monitor` | `options` (baud list) and `default` for the serial-monitor dropdown |
| `firmware_versions` | `enabled`: catalog version dropdown; `tag_presets`: icons/labels for `versionTag` in `config.json` |
| `theme` | Color scheme (CSS variables) |
| `error_logging` | Configure which error categories are logged (optional) |
| `audio_feedback` | Audio notification system (optional) |

#### Installer UI (steps + theme)

- **Flash checkpoints (6 steps)**: **Selection → Port → Connect → Download → Erase → Flash**.
  - Green = done, blue = current (with pulse), red = error.
  - Connectors are stateful too: green when complete, animated blue while progressing to current step, red when leading to an error step.
  - Progress is kept on error and resets only on a new **Connect & Flash** run (or full page refresh).
- **Monitor checkpoints (3 steps)**: clicking **Serial Monitor** switches the same bar to **Selection → Port → Connect** with the same color/error logic.
  - On successful monitor connection, console logs auto-expand.
- **Theme switch (3-state)**: header control `☀️ / 🖥️ / 🌙` = **Light / Auto / Dark**.
  - `Auto` follows `prefers-color-scheme` and updates live when OS theme changes.
  - Choice is persisted in `localStorage` (`installerTheme`); `appearance.default_theme` is first-visit fallback only.

#### Error Logging Configuration

The `error_logging` section allows you to filter which error categories are sent to the server. This is useful to ignore common user actions like cancelling the port selection dialog.

```json
"error_logging": {
  "enabled": true,
  "categories": {
    "user_cancel": false,
    "port_busy": true,
    "connection_timeout": true,
    "download_failed": true,
    "hardware_error": true,
    "wrong_browser": false,
    "flash_error": true,
    "unknown": true
  }
}
```

| Category | Default | Description |
|----------|---------|-------------|
| `user_cancel` | `false` | User cancelled port selection or operation |
| `port_busy` | `true` | Serial port in use by another application |
| `connection_timeout` | `true` | Timeout connecting to ESP32 (BOOT button not pressed) |
| `download_failed` | `true` | Failed to download firmware files |
| `hardware_error` | `true` | Chip or flash memory error |
| `wrong_browser` | `false` | Browser doesn't support Web Serial API |
| `flash_error` | `true` | Generic flash error |
| `unknown` | `true` | Uncategorized errors |

Set a category to `false` to stop logging that error type. If `error_logging` section is omitted, all errors are logged by default.

#### Languages Configuration

The `languages` section configures which languages are available. The language selector automatically hides when only one language is configured.

| Option | Type | Required | Description |
|--------|------|----------|-------------|
| `code` | string | Yes | Language code (must match filename in `lang/` folder) |
| `name` | string | Yes | Display name in language selector |
| `default` | boolean | No | Set to `true` for default language (only one) |

**Examples:**

```json
// Multiple languages (selector visible)
"languages": [
  { "code": "en", "name": "English", "default": true },
  { "code": "fr", "name": "Français" },
  { "code": "es", "name": "Español" }
]

// Single language (selector hidden)
"languages": [
  { "code": "en", "name": "English", "default": true }
]

// If omitted, defaults to English only
```

**Adding a new language:**

1. Create translation file: `lang/es.json` (copy from `lang/en.json`)
2. Translate all values in the file
3. Add to `page-config.json`:
   ```json
   { "code": "es", "name": "Español" }
   ```

No code changes needed - the language selector updates automatically!

#### Audio Notification System

The audio notification system provides real-time audio feedback throughout the entire flashing process. All sounds are **completely optional** and **fully configurable** with three verbosity levels.

**Verbosity Levels:**

- **Minimal** 🔇 - Essential sounds only (start, success, error)
- **Normal** 🔊 - Key milestones (recommended for most users)
- **Verbose** 📢 - Every step with detailed feedback

##### Configuration

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | boolean | `false` | Enable/disable audio feedback |
| `verbosity` | string | `"normal"` | Audio level: `"minimal"`, `"normal"`, or `"verbose"` |
| `volume` | number | `0.7` | Global volume (0.0 to 1.0) |
| `events` | object | `{}` | Map of events to sound files |

##### Audio Events by Verbosity Level

**Minimal (3 events):**
- `start` - Flash process begins
- `success` - Flash completed successfully
- `error` - Flash failed (categorized by error type)

**Normal (7 events):**
All minimal events plus:
- `boot_prompt` - "Press and hold BOOT button"
- `connected` - Connected to ESP32
- `erasing` - Erasing flash memory
- `flashing_start` - Writing firmware begins

**Verbose (14 events):**
All normal events plus:
- `dialog_open` - Port selection dialog opens
- `port_selected` - User selected a port
- `connecting` - Attempting connection
- `erase_complete` - Erase finished
- `flashing_progress` - Progress milestones (25%, 50%, 75%)
- `writing_complete` - All data written
- `rebooting` - Device rebooting

##### Error Categories

Error sounds are automatically categorized:

| Category | Triggered when | Example sound |
|----------|----------------|---------------|
| `user_cancel` | User cancelled port selection | Soft/gentle tone |
| `connection_timeout` | Timeout connecting to ESP32 | Clock/timeout beep |
| `port_busy` | Port in use by another app | Busy signal |
| `hardware_error` | ESP32 chip/flash error | Critical error beep |
| `download_failed` | Firmware download failed | Download error |
| `wrong_browser` | Unsupported browser | Browser error |
| `flash_error` | Generic flash error | Standard error beep |

##### Configuration

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | boolean | `false` | Enable/disable audio feedback |
| `verbosity` | string | `"normal"` | Audio level: `"minimal"`, `"normal"`, or `"verbose"` |
| `volume` | number | `0.7` | Global volume (0.0 to 1.0) |
| `events` | object | `{}` | Map of events to sound files |

##### Multilingual Audio Support

Audio files can be organized by language using the `[lang]` placeholder in paths. The system automatically replaces `[lang]` with the current language code.

**Example configuration:**
```json
"audio_feedback": {
  "enabled": true,
  "events": {
    "start": "sounds/[lang]/start.mp3",
    "boot_prompt": "sounds/[lang]/press-boot.mp3",
    "connected": "sounds/[lang]/connected.mp3",
    "success": "sounds/[lang]/success.mp3",
    "error": "sounds/error.mp3"
  }
}
```

**File structure:**
```
sounds/
├── en/
│   ├── start.mp3              "Ok let's go!"
│   ├── press-boot.mp3         "Press and hold BOOT button"
│   ├── connected.mp3          "Connected"
│   └── success.mp3            "Success!"
├── fr/
│   ├── start.mp3              "C'est parti !"
│   ├── press-boot.mp3         "Appuyez sur BOOT"
│   ├── connected.mp3          "Connecté"
│   └── success.mp3            "Succès !"
└── error.mp3                  ← Universal sound (no translation)
```

**How it works:**
- User selects English → `sounds/[lang]/start.mp3` becomes `sounds/en/start.mp3`
- User selects French → `sounds/[lang]/start.mp3` becomes `sounds/fr/start.mp3`

**Mix and match:**
You can combine multilingual and universal sounds. Use `[lang]` for verbal messages that need translation, and direct paths for universal sound effects (beeps, tones).

##### Configuration Examples

**Minimal (essentials only):**
```json
{
  "audio_feedback": {
    "enabled": true,
    "verbosity": "minimal",
    "volume": 0.7,
    "events": {
      "start": "sounds/start.mp3",
      "success": "sounds/success.mp3",
      "error": "sounds/error.mp3"
    }
  }
}
```

**Normal (recommended):**
```json
{
  "audio_feedback": {
    "enabled": true,
    "verbosity": "normal",
    "volume": 0.7,
    "events": {
      "start": "sounds/start.mp3",
      "boot_prompt": "sounds/press-boot.mp3",
      "connected": "sounds/connected.mp3",
      "erasing": "sounds/erasing.mp3",
      "flashing_start": "sounds/flashing-start.mp3",
      "success": "sounds/success.mp3",
      "error": "sounds/error.mp3",
      "error_user_cancel": "sounds/cancel.mp3",
      "error_connection_timeout": "sounds/timeout.mp3",
      "error_port_busy": "sounds/busy.mp3",
      "error_hardware_error": "sounds/hardware-error.mp3"
    }
  }
}
```

**Verbose (full experience):**
```json
{
  "audio_feedback": {
    "enabled": true,
    "verbosity": "verbose",
    "volume": 0.7,
    "events": {
      "start": "sounds/start.mp3",
      "dialog_open": "sounds/select-port.mp3",
      "port_selected": "sounds/port-selected.mp3",
      "boot_prompt": "sounds/press-boot.mp3",
      "connecting": "sounds/connecting.mp3",
      "connected": "sounds/connected.mp3",
      "erasing": "sounds/erasing.mp3",
      "erase_complete": "sounds/erase-complete.mp3",
      "flashing_start": "sounds/flashing-start.mp3",
      "flashing_progress": "sounds/progress.mp3",
      "writing_complete": "sounds/writing-complete.mp3",
      "rebooting": "sounds/rebooting.mp3",
      "success": "sounds/success.mp3",
      "error": "sounds/error.mp3",
      "error_user_cancel": "sounds/cancel.mp3",
      "error_connection_timeout": "sounds/timeout.mp3",
      "error_port_busy": "sounds/busy.mp3",
      "error_hardware_error": "sounds/hardware-error.mp3",
      "error_download_failed": "sounds/download-error.mp3",
      "error_wrong_browser": "sounds/browser-error.mp3",
      "error_flash_error": "sounds/flash-error.mp3"
    }
  }
}
```

**File structure:**
```
esp3d-webinstaller/
├── sounds/
│   ├── start.mp3              # Flash begins
│   ├── select-port.mp3        # Dialog opens (verbose)
│   ├── port-selected.mp3      # Port selected (verbose)
│   ├── press-boot.mp3         # BOOT button prompt
│   ├── connecting.mp3         # Connecting (verbose)
│   ├── connected.mp3          # Connected successfully
│   ├── erasing.mp3            # Erasing flash
│   ├── erase-complete.mp3     # Erase done (verbose)
│   ├── flashing-start.mp3     # Writing begins
│   ├── progress.mp3           # Progress milestone (verbose)
│   ├── writing-complete.mp3   # Writing done (verbose)
│   ├── rebooting.mp3          # Rebooting device (verbose)
│   ├── success.mp3            # Success!
│   ├── error.mp3              # Generic error
│   ├── cancel.mp3             # User cancelled
│   ├── timeout.mp3            # Connection timeout
│   ├── busy.mp3               # Port busy
│   ├── hardware-error.mp3     # Hardware error
│   ├── download-error.mp3     # Download failed
│   ├── browser-error.mp3      # Wrong browser
│   └── flash-error.mp3        # Flash error
└── ...
```

**Getting sound files:**
- Text-to-speech: [ttsmaker.com](https://ttsmaker.com/)
- Sound effects: [freesound.org](https://freesound.org/), [mixkit.co](https://mixkit.co/)
- Keep files under 500KB each

> [!NOTE]
>
> All current sounds were created using [Elevenlabs](https://elevenlabs.io/) text-to-speech technology and the "Akito" voice preset.
>
> Certain sounds can be too long to play instantly. Because they are queued, playback may be delayed and fall out of sync with real-time actions. In these cases, omit sounds for steps that are too close in timing to preserve a natural audio flow.

## 📊 Logging and Analytics

The installer includes a logging system to track flash statistics and errors, helping you understand usage patterns and debug issues.

### `flash-counts.json` - Statistics

Automatically updated with each flash attempt:

```json
{
  "My ESP32 Project": {
    "total": 150,
    "success": 142,
    "failed": 8
  }
}
```

### `flash-errors.json` - Detailed Error Logs

Captures detailed information about failures:

```json
{
  "lastUpdated": "2024-12-14T10:30:00Z",
  "totalErrors": 8,
  "categoryCounts": {
    "connection_timeout": 3,
    "user_cancel": 2,
    "port_busy": 2,
    "wrong_browser": 1
  },
  "entries": [
    {
      "id": "err_abc123",
      "timestamp": "2024-12-14T10:30:00Z",
      "project": "My ESP32 Project",
      "error": "Timeout waiting for sync",
      "category": "connection_timeout",
      "context": {
        "browser": { "name": "Chrome", "version": "120", "os": "Windows" },
        "stage": "connecting"
      }
    }
  ]
}
```

### Error Categories

| Category | Description | Typical Cause |
|----------|-------------|---------------|
| `user_cancel` | User cancelled the operation | User didn't select a port |
| `port_busy` | Serial port unavailable | Another app using the port |
| `connection_timeout` | Timeout connecting to ESP32 | BOOT button not pressed |
| `download_failed` | Failed to download firmware | Network or server issue |
| `hardware_error` | Chip or flash memory error | Hardware problem |
| `wrong_browser` | Unsupported browser | Firefox, Safari, etc. |
| `flash_error` | Generic flash error | Various causes |

### API Endpoints

**Get flash counts:**
```
GET /get-flash-counts.php
```

**Get error summary:**
```
GET /get-flash-errors.php?summary=true
```

**Get filtered errors:**
```
GET /get-flash-errors.php?category=connection_timeout&limit=50
GET /get-flash-errors.php?project=My%20Project&limit=100
```

## 🔒 File Permissions

Ensure the PHP files can write to the JSON data files:

```bash
chmod 644 flash-counts.json flash-errors.json
chmod 755 log-flash.php get-flash-counts.php get-flash-errors.php
```

On some servers, you may need to set ownership:
```bash
chown www-data:www-data flash-counts.json flash-errors.json
```

## 🌐 Browser Support

| Browser | Minimum Version | Status |
|---------|----------------|--------|
| Chrome | 89+ | ✅ Fully supported |
| Edge | 89+ | ✅ Fully supported |
| Opera | 75+ | ✅ Fully supported |
| Firefox | - | ❌ No Web Serial API |
| Safari | - | ❌ No Web Serial API |

### BOOT connection (10 second window)

When the board needs a manual boot button, the installer shows a **10 second countdown** while trying to connect. **Hold BOOT during that window**—if you react in time, connection should succeed on the first try.

If connection fails, a **Retry** dialog appears: you can try again with the **same COM port** (no need to re-select it in the browser). A second attempt after holding BOOT is common and expected.

The UI timer is fixed at 10 seconds; exact reset/sync timing may vary slightly by OS, browser, or USB-serial chip. Use a recent **Chrome, Edge, or Opera** on a direct USB cable and close other apps using the same serial port.

## 🚀 Deployment

### GitHub Pages (Static)

1. Set `"analytics": false` in `page-config.json`

2. Remove PHP files (not needed):
   ```bash
   rm log-flash.php get-flash-counts.php get-flash-errors.php
   rm -f flash-counts.json flash-errors.json   # only if present (not tracked)
   ```

3. Push to GitHub and enable GitHub Pages in repository settings.

4. Your installer will be available at `https://username.github.io/repository/`

### PHP Server (With Analytics)

1. Set `"analytics": true` in `page-config.json`

2. Create the secret files directory (see Security section below for placement options)

3. Generate a secret key:
   ```bash
   openssl rand -base64 32 > /path/to/secret_files/mykey.txt
   ```

4. Update the path in `log-flash.php` to match your setup:
   ```php
   'secret_key_file' => __DIR__ . '/../secret_files/mykey.txt',
   ```

5. Set permissions:
   ```bash
   chmod 700 /path/to/secret_files/
   chmod 600 /path/to/secret_files/mykey.txt
   chmod 644 flash-counts.json flash-errors.json
   chmod 755 log-flash.php get-flash-counts.php get-flash-errors.php
   ```

6. Configure allowed origins in `log-flash.php`:
   ```php
   'allowed_origins' => [
       'localhost',
       'yourdomain.com',
       'www.yourdomain.com',
   ],
   ```

7. Deploy to your PHP-enabled web server. `log-flash.php` reads `config.json` from its own folder to know the valid project IDs, so both must be uploaded together. Do **not** upload the files listed in [Files that are never uploaded](#files-that-are-never-uploaded).

### Files that are never uploaded

These files are server-side state or local work files. They are ignored by git (`.gitignore`) and must **not** be copied to the server, because they would overwrite live data or switch the site to maintenance mode:

| File | Why |
|------|-----|
| `flash-counts.json`, `flash-errors.json` | Live statistics, written by `log-flash.php` on the server (created there on the first flash if missing). An upload would overwrite them. |
| `.maintenance.on` | Switches maintenance mode on (see below). Upload it only when you want maintenance. |
| `repomix-output.xml` | Local code dump for AI tools; would be served publicly. |
| `maintenance-allow/` | Real addresses for maintenance mode; goes **above** the document root, never inside it (see below). |

`secret_files/` (key and `rate_limits.json`) also stays outside the document root.

### Maintenance mode

Maintenance mode is handled by `.htaccess` (Apache, `mod_rewrite`). While it is on, every visitor is redirected to `maintenance.html`, except the addresses in the allow-list. Static files (`.css`, `.js`, images, `.mp4`, `.php`) are not redirected.

- **Switch on:** upload an empty file named `.maintenance.on` to the document root.
- **Switch off:** delete `.maintenance.on` from the server.

**Allow-list (addresses that still see the site).** The addresses are not in `.htaccess` or anywhere in the repository (it is public). On the server:

```
/home/<user>/
├── maintenance-allow/       <- ONE level above the document root, chmod 711
│   └── 192.0.2.10           <- one EMPTY file per allowed address, named after it
├── secret_files/
└── <document root>/
    ├── .htaccess
    └── .maintenance.on      <- only while maintenance is on
```

- Format: one empty file per address. The file name is the address exactly as Apache sees it (`REMOTE_ADDR`): IPv4 dotted form (`192.0.2.10`), or IPv6 in compressed lowercase form (`2001:db8::1`). No other content is read.
- `.htaccess` tests `%{DOCUMENT_ROOT}/../maintenance-allow/%{REMOTE_ADDR}` with `-f`, the same file test it uses for `.maintenance.on`, so it needs no `Include`, `SetEnv` or PHP.
- The folder needs the execute bit for the web server user (`chmod 711`); it does not need to be readable or listable.
- `myip.php` shows the address the server sees for you (`.php` is not redirected during maintenance).
- Template: `maintenance-allow.example/` in the repository (documentation address `192.0.2.10`). A local `maintenance-allow/` folder at the repository root is ignored by git; upload its files to the server folder above.
- IPv6 file names contain `:`, which Windows cannot store, so create IPv6 entries directly on the server (`touch '../maintenance-allow/2001:db8::1'`).
- A `maintenance-allow/` folder uploaded inside the document root by mistake is answered with 404 by `.htaccess`, but it does not work there: move it one level up.

## 🔒 Security (PHP Server)

When running with `analytics: true`, the following security measures are implemented:

| Security Layer | Description |
|----------------|-------------|
| **Secret Key File** | Verifies script runs on legitimate server (file outside web access) |
| **Rate Limiting** | Max 10 requests/minute, 50 requests/hour per IP |
| **Input Validation** | Sanitizes all input, limits string lengths |
| **File Size Limits** | Counts: 1MB max, Errors: 5MB max |
| **Origin Check** | Requires a Referer or Origin header from an allowed host; a request with neither is rejected |
| **Known Projects** | Only `projectId` values that exist in `config.json` (plus `browser_check` and `unknown`, sent by the installer itself) are counted |
| **File Locking** | `flash-counts.json`, `flash-errors.json` and `rate_limits.json` are read, changed and written under one exclusive `flock`, so simultaneous flashes do not lose counts |
| **Honeypot** | Detects bot submissions |
| **Payload Limit** | Max 10KB per request |

### Secret Files Placement

#### Option A: Outside web root (Recommended)

Place `secret_files/` at the same level as your web root, not inside it:

```
/var/www/
├── webinstaller/            <- Web root (HTTP accessible)
│   ├── index.html
│   ├── log-flash.php
│   ├── flash-counts.json
│   └── ...
└── secret_files/            <- Outside web root (NOT HTTP accessible)
    ├── mykey.txt
    └── rate_limits.json     <- Auto-generated
```

In `log-flash.php`, use:
```php
'secret_key_file' => __DIR__ . '/../secret_files/mykey.txt',
'rate_limit_file' => __DIR__ . '/../secret_files/rate_limits.json',
```

**✅ No additional web server configuration needed** - the directory is simply not served.

#### Option B: Inside web root with access denied

If you cannot place files outside the web root, put `secret_files/` inside and block access:

```
/var/www/webinstaller/       <- Web root
├── index.html
├── log-flash.php
└── secret_files/            <- Inside web root, access blocked
    ├── .htaccess            <- Required for Apache
    ├── mykey.txt
    └── rate_limits.json
```

In `log-flash.php`, use:
```php
'secret_key_file' => __DIR__ . '/secret_files/mykey.txt',
'rate_limit_file' => __DIR__ . '/secret_files/rate_limits.json',
```

**Apache** - Create `secret_files/.htaccess`:
```apache
Require all denied
```

**Nginx** - Add to your server block:
```nginx
location /secret_files/ {
    deny all;
    return 403;
}
```

### Verify Security

Test that `secret_files/` is NOT accessible:
```bash
curl -I https://yourdomain.com/secret_files/mykey.txt
# Should return 403 Forbidden or 404 Not Found
```

## 🛠️ Development

### Tooling & Versions

- **Node.js / npm:** Not required to run, build, or deploy the web installer (there is no `package.json`, no `node_modules`, and no build step). Node.js is only optional if you want to run local syntax checks (`node --check js/script.js`); npm is not used.
- **ESPTool.js:** `0.5.7` (pre-bundled in `js/esptool-bundle.js`, downloaded directly from unpkg; see [Updating ESPTool.js](#updating-esptooljs)).
- **Python:** `3.9+` (standard library only) for `tools/import_release.py`.

### Local Development Server

```bash
# PHP built-in server
php -S localhost:8000

# Or with Python
python -m http.server 8000
```

Note: PHP server is required for logging functionality.

### Importing a firmware release (`tools/import_release.py`)

Imports the builds of an ESP3D-X `installer/` folder into `firmware/<BUILD>/<version>/` and updates `config.json`. Python 3.9+, standard library only. **The default is a dry run**: it prints what would change and writes nothing. Add `--write` to apply.

```bash
# 1. Dry run: what would change
python tools/import_release.py \
  --installer ../Luc-Pibot-cnc-pendant-firmware/installer \
  --version 2.0.0a14 \
  --release-notes path/to/releasenotes.html \
  --date 2026/12/20

# 2. Same command with --write to apply it
# 3. Link check only (every local file referenced in config.json exists)
python tools/import_release.py --check-only
# 4. After the upload: the same check against https://webinstaller.esp3d.io/ (HTTP HEAD only)
python tools/import_release.py --check-only --live
```

Which builds: every build that already has a version entry whose `firmware.root` is `<BUILD>/<version>` in `config.json`, plus any `--build <BUILD>` (repeatable). Other folders of `installer/` are listed as skipped. A new card is still added to `config.json` by hand.

For each build the script:

1. **Checks** `installer/<BUILD>/`: every file of `<BUILD>.json` exists; each file fits the partition that starts at its offset, read from the build's `partitions_*.bin` (bootloader: space before the partition table; partition table: 3 KB); files do not overlap; `esp3dfw.bin` equals the app binary. A file that is too big is an error, and the script exits with code 1.
2. **Copies** the files of `<BUILD>.json` and `<BUILD>.json` itself (7 files for the Pibot pendant). Identical files are not copied again.
3. **Makes** two archives:
   - `<BUILD>_<version>.zip` (the card's "Firmware" download), with `esp3dfw.bin`, the ready `ui_resources_<…>.bin` and `ui_resources_kit/` (`ZIP_CONTENT`);
   - `<BUILD>_<version>_symbols.zip` (the card's "🧝 Symbols (.elf)" download), with the `.elf` only (`SYMBOLS_ZIP_CONTENT`).

   Change those lists at the top of the script to change the content.
4. **Copies** `--release-notes` as `releasenotes.html` (optional; without it the existing file is kept).
5. **Updates `config.json`**: the `files` list and offsets of the version entry, taken from `<BUILD>.json`, its `downloadSymbols` path (added after `downloadFirmware` if missing), and, with `--date YYYY/MM/DD`, the date at the end of the card's `badge.en`/`badge.fr`. Nothing else is changed (`active`, `versionTag`, release notes URLs, other cards and versions). The file is edited as text, so its layout is kept, and the result is parsed again and compared with the intended change before it is written. Differences in `meta` (chip, flash mode…) are only reported.
   - **New release (`--new-version`, needed from a15):** a card that has the build but no entry for `--version` first gets one, copied from its newest entry with the version string replaced. Per-release keys (`active`, `versionTag`, `eraseAllNote`, `enabled`, `downloadSymbols`) are not copied; `--erase-all-note <lang key>` sets `eraseAllNote` on the new entries. The new entry becomes the only `active` one, tagged `"new"`; older entries get `active: false`, no tag and `enabled: false` (no rollback, U30); the card's `downloadFirmware` points to the new zip. Builds without a visible card (grbl, other boards) are skipped: add a card by hand first.
6. **Link check**: every file referenced in `config.json` (firmware files, `downloadFirmware`, `downloadSymbols`, release notes given as relative paths or under `https://webinstaller.esp3d.io/`, images) exists under the root. With `--live`, the same paths are checked on the live site with HTTP HEAD requests. Nothing is uploaded.

`--root <folder>` runs everything on another copy of the site (default: this repository), for example to test `--write` on a copy first. `*.bin` files are ignored by git (`.gitignore`), so they must still be uploaded by hand.

### Updating ESPTool.js

Currently bundled: **`esptool-js` `0.5.7`** (`js/esptool-bundle.js`). No Node.js or npm build step is needed.

To update to a newer version:
```bash
curl -L "https://unpkg.com/esptool-js@VERSION/bundle.js" -o js/esptool-bundle.js
```

Check [esptool-js releases](https://github.com/espressif/esptool-js/releases) for available versions.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

For questions and discussions, please use [GitHub Discussions](https://github.com/luc-github/esp3d-webinstaller/discussions).

## 📄 License

This project is licensed under the **GNU Lesser General Public License v3.0** - see the [LICENSE](LICENSE) file for details.

## 🙏 Credits

### ESPTool.js

This project uses the excellent [esptool-js](https://github.com/espressif/esptool-js) library for ESP32 communication.

<a href="https://github.com/espressif/esptool-js">
  <img src="images/espressif.png" alt="Espressif Systems" width="50">
</a>

**esptool-js** is developed by [Espressif Systems](https://www.espressif.com/) and is licensed under the Apache License 2.0.

### Web Serial API

Communications with ESP32 are done using [Web Serial API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API).

<a href="https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API">
  <img src="images/mozilla.png" alt="Mozilla" width="100">

The browser serial communication API from Mozilla.

<br/>
<br/>
Made with ❤️ for the ESP32 community
