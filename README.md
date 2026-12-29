![Audit History Pro](./assets/banner.svg)

![License: MIT](https://img.shields.io/badge/license-MIT-0f6cbd)
![Version 2.1.0](https://img.shields.io/badge/version-2.1.0-0f6cbd)
![Power Apps PCF](https://img.shields.io/badge/Power%20Apps-PCF%20control-0f6cbd)
![Languages: English and Arabic](https://img.shields.io/badge/UI-English%20%7C%20%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-0f6cbd)

**Audit History Pro** is a Power Apps Component Framework (PCF) control for model-driven apps. It puts a record's Dataverse audit trail on the record's own form, where you can search it, compare two points in time, and restore an old value.

[Demo](#demo) · [Features](#features) · [Installation](#installation) · [Configuration](#configuration) · [Known limitations](#known-limitations)

## Demo

![Animated demo of Audit History Pro](./assets/demo.gif)

[Watch the full-quality video (43 seconds, no sound)](./assets/demo.mp4)

> The demo runs the real control on fictional data.

### Before and after

| | Raw audit data from the Web API | Audit History Pro |
|---|---|---|
| **Find a change** | One `RetrieveAuditDetails` call per event | One searchable timeline |
| **Read a value** | Logical names and JSON | Column labels, with old and new values side by side |
| **See the net change** | Work through every event in between | Pick two events and compare |
| **Undo a mistake** | Find the old value and retype it | **Restore**, then confirm |

## Inside Dynamics 365

**English**

![Audit History Pro on a contact form in English](./assets/crm-en.png)

**Arabic, right to left**

![Audit History Pro on a contact form in Arabic](./assets/crm-ar.png)

## Features

### Timeline

Every audited event, with the user, the time, and each column's old and new value. Search by column, schema name or value. Filter by user, operation and date.

![Timeline view](./assets/timeline.png)

### Restore

Puts one column back to its previous value after you confirm. The control sends the record's ETag with the update, so the restore fails instead of overwriting a change someone else saves at the same moment. Lookups are supported.

![Restore confirmation](./assets/restore.png)

Restore is blocked, with the reason in a tooltip, when:

- Dataverse cut the old value off at about 5 KB
- the column is system-managed or not valid for update
- the event is a delete

It also stops if the form has unsaved changes.

### Snapshot Compare

Choose two events to see the net difference between them, and how many times each column was edited along the way.

![Snapshot Compare view](./assets/compare.png)

### Field Lifecycle

Follow one column through all of its changes.

![Field Lifecycle view](./assets/lifecycle.png)

### Arabic and English

The control follows the user's Dynamics 365 language. Arabic (1025) switches the text and the whole layout to right to left. Every other language uses English.

![Arabic interface](./assets/arabic.png)

### Export

- **CSV:** encoded so Arabic opens correctly in Excel, and protected against formula injection
- **Print:** a report you can save as PDF from the browser's print dialog
- **JSON:** copied to the clipboard

Masked columns stay masked in every export.

## How it works

```mermaid
flowchart LR
    A[Record form] --> B[Audit History Pro]
    B -->|audits| C[(Dataverse Web API)]
    B -->|RetrieveAuditDetails| C
    B -->|EntityDefinitions| C
    C --> D[Timeline / Compare / Lifecycle]
    D -->|Restore: PATCH + If-Match| C
```

The control calls the Dataverse Web API as the signed-in user, so Dataverse security still applies. It sends nothing to external services, and it retries when Dataverse throttles requests.

## Installation

### Prerequisites

- [Node.js](https://nodejs.org/) LTS
- [Power Platform CLI](https://learn.microsoft.com/power-platform/developer/cli/introduction) (`pac`)
- The .NET SDK or Visual Studio Build Tools, which `pac pcf push` uses to build the solution
- Auditing turned on for the environment, the table and the columns you want to track

### Build and deploy

```powershell
# 1. Get the source and install the build tools
git clone https://github.com/alfarajataladdin/AuditHistoryPro.git
cd AuditHistoryPro
npm install

# 2. Build
npm run build

# 3. Deploy to your environment
pac auth create --environment "https://yourorg.crm.dynamics.com"
pac pcf push --publisher-prefix alfa
```

To build solution files you can import by hand instead, run `./build-solution.ps1`. It needs the .NET SDK. The files are created under `Solutions/ALFA_AuditHistoryPro_Solution/bin`.

### Add it to a form

1. Open the table's main form in the form designer.
2. Add a single-line text column to the tab where you want the audit trail. The control only uses it as a host and doesn't change its value.
3. Select the column, then **Components** > **+ Component**, and choose **ALFA Audit History Pro**.
4. Set the properties below, then save and publish.

### Permissions

Users need these privileges to see audit data:

- `prvReadAuditSummary`
- `prvReadRecordAuditHistory`

To restore a value, they also need write access to the record and the column.

## Configuration

| Property | Default | What it does |
|---|---|---|
| `hostField` | required | Text column that hosts the control |
| `enableRestore` | `true` | Shows or hides the Restore button |
| `defaultView` | `timeline` | First view: `timeline`, `compare` or `lifecycle` |
| `maskedColumns` | empty | Logical names to mask, separated by commas, such as `emailaddress1,telephone1` |
| `maxRecords` | `100` | Events to load per page, from 10 to 500 |
| `apiVersion` | `v9.2` | Use `v9.1` for Dynamics 365 on-premises 9.1 |

## Known limitations

- **Masking is a display aid, not a security control.** Anyone who can open the control can select **Reveal**, and the values still reach the browser. To protect a column, use Dataverse column-level security.
- Search, filters, comparisons and exports cover only the events loaded so far. Select **Load More** to bring in older ones.
- Dataverse caps large audited values at about 5 KB, so those can't be restored.
- A few labels, such as the operation filter, are still in English in the Arabic interface.

## Project structure

```text
AuditHistoryPro/
├── AuditHistoryPro/
│   ├── ControlManifest.Input.xml   Control definition and properties
│   ├── index.ts                    UI, filters, exports and events
│   ├── src/
│   │   ├── auditService.ts         Web API calls, diffs and restore
│   │   └── types.ts                Types and English/Arabic text
│   └── css/AuditHistoryPro.css     Styles
├── assets/                         Images and video for this README
├── Solutions/                      Dataverse solution project
├── build-solution.ps1              Builds the managed and unmanaged solution files
├── ALFA_AuditHistoryPro.pcfproj    Project file used by pac
├── package.json                    Build scripts and dependencies
└── LICENSE
```

## Contributing

Issues and pull requests are welcome. For a bug, include the table, the control version and any error from the browser console.

## Author

**Aladdin Farajat** · [@alfarajataladdin](https://github.com/alfarajataladdin)

## License

Released under the [MIT License](./LICENSE).
