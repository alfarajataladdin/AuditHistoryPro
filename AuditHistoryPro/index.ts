import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { AuditService } from "./src/auditService";
import { AuditEntry, AuditFieldDiff, ControlConfig, I18nStrings, STRINGS, ViewMode } from "./src/types";

interface PageContextLike {
    entityId?: string;
    entityTypeName?: string;
    getClientUrl?: () => string;
}

interface XrmLike {
    Utility?: {
        getGlobalContext?: () => { getClientUrl?: () => string };
    };
    Page?: {
        data?: {
            entity?: {
                getId?: () => string;
                getEntityName?: () => string;
                getIsDirty?: () => boolean;
            };
            refresh?: (save: boolean) => Promise<void>;
        };
    };
}

export class AuditHistoryPro implements ComponentFramework.StandardControl<IInputs, IOutputs> {
    private container!: HTMLDivElement;
    private notifyOutputChanged!: () => void;
    private context!: ComponentFramework.Context<IInputs>;
    private service!: AuditService;
    private config!: ControlConfig;
    private t: I18nStrings = STRINGS.en;

    private entityLogicalName = "";
    private recordId = "";
    private entries: AuditEntry[] = [];
    private nextLink?: string;
    private isLoading = false;
    private errorMsg = "";

    // UI State
    private viewMode: ViewMode = "timeline";
    private searchText = "";
    private filterUser = "";
    private filterOp = "";
    private dateFrom = "";
    private dateTo = "";
    private hideNoise = true;
    private sortNewest = true;
    private expandedIds = new Set<string>();
    private revealedKeys = new Set<string>();
    private snapshotAId = "";
    private snapshotBId = "";
    private lifecycleField = "";
    private pendingRestore?: { entry: AuditEntry; diff: AuditFieldDiff };
    private toastMsg = "";
    private toastType: "ok" | "err" = "ok";
    private toastTimer?: number;

    public init(
        context: ComponentFramework.Context<IInputs>,
        notifyOutputChanged: () => void,
        _state: ComponentFramework.Dictionary,
        container: HTMLDivElement
    ): void {
        this.context = context;
        this.notifyOutputChanged = notifyOutputChanged;
        this.container = container;
        this.container.classList.add("alfa-ahp-root");
        this.parseConfig(context);
        this.viewMode = this.config.defaultView;
        this.resolveRecordContext(context);
        this.service = new AuditService(this.getClientUrl(context), this.config.apiVersion, this.config.isRtl);

        this.bindEvents();
        this.loadData(false);
    }

    public updateView(context: ComponentFramework.Context<IInputs>): void {
        this.context = context;
        const prevId = this.recordId;
        const prevApi = this.config.apiVersion;
        this.parseConfig(context);
        this.resolveRecordContext(context);

        if (prevApi !== this.config.apiVersion) {
            this.service = new AuditService(this.getClientUrl(context), this.config.apiVersion, this.config.isRtl);
        }
        if (this.recordId && this.recordId !== prevId) {
            this.entries = [];
            this.expandedIds.clear();
            this.loadData(false);
        } else {
            this.render();
        }
    }

    public getOutputs(): IOutputs {
        return {};
    }

    public destroy(): void {
        if (this.toastTimer) window.clearTimeout(this.toastTimer);
    }

    private parseConfig(context: ComponentFramework.Context<IInputs>): void {
        const isRtl = context.userSettings?.languageId === 1025;
        this.t = isRtl ? STRINGS.ar : STRINGS.en;
        const maskedRaw = context.parameters.maskedColumns?.raw || "";
        const maskedColumns = new Set(
            maskedRaw
                .split(",")
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean)
        );
        const dv = (context.parameters.defaultView?.raw || "timeline") as ViewMode;
        this.config = {
            enableRestore: (context.parameters.enableRestore?.raw || "true") === "true",
            defaultView: dv === "compare" || dv === "lifecycle" ? dv : "timeline",
            maskedColumns,
            maxRecords: context.parameters.maxRecords?.raw || 100,
            apiVersion: context.parameters.apiVersion?.raw || "v9.2",
            isRtl
        };
        this.container.setAttribute("dir", isRtl ? "rtl" : "ltr");
    }

    private getXrm(): XrmLike | undefined {
        return (window as unknown as { Xrm?: XrmLike }).Xrm;
    }

    private getClientUrl(context: ComponentFramework.Context<IInputs>): string {
        const page = (context as unknown as { page?: PageContextLike }).page;
        return (
            page?.getClientUrl?.() ||
            this.getXrm()?.Utility?.getGlobalContext?.()?.getClientUrl?.() ||
            window.location.origin
        );
    }

    private resolveRecordContext(context: ComponentFramework.Context<IInputs>): void {
        const page = (context as unknown as { page?: PageContextLike }).page;
        const xrmEntity = this.getXrm()?.Page?.data?.entity;
        this.entityLogicalName = page?.entityTypeName || xrmEntity?.getEntityName?.() || "";
        const rawId = page?.entityId || xrmEntity?.getId?.() || "";
        this.recordId = rawId.replace(/[{}]/g, "").toLowerCase();
    }

    private async loadData(append: boolean): Promise<void> {
        if (!this.recordId || !this.entityLogicalName) {
            this.render();
            return;
        }
        this.isLoading = true;
        this.errorMsg = "";
        this.render();

        try {
            const res = await this.service.fetchAuditEntries(
                this.entityLogicalName,
                this.recordId,
                this.config,
                append ? this.nextLink : undefined
            );
            this.entries = append ? [...this.entries, ...res.entries] : res.entries;
            this.nextLink = res.nextLink;
            if (!append && this.entries.length > 0) {
                this.expandedIds.add(this.entries[0].auditId);
                this.snapshotBId = this.entries[0].auditId;
                this.snapshotAId = this.entries[this.entries.length - 1].auditId;
            }
            if (!this.lifecycleField) {
                const firstDiff = this.entries.find((e) => e.diffs.length > 0)?.diffs[0];
                if (firstDiff) this.lifecycleField = firstDiff.attributeName;
            }
        } catch (err) {
            const msg = (err as Error).message;
            this.errorMsg = msg === "PRIVILEGE_ERROR" ? this.t.noPrivileges : msg;
        } finally {
            this.isLoading = false;
            this.render();
        }
    }

    private getFilteredEntries(): AuditEntry[] {
        const q = this.searchText.trim().toLowerCase();
        const fromTs = this.dateFrom ? new Date(`${this.dateFrom}T00:00:00`).getTime() : null;
        const toTs = this.dateTo ? new Date(`${this.dateTo}T23:59:59.999`).getTime() : null;

        const filtered = this.entries
            .map((entry) => {
                const diffs = entry.diffs.filter((d) => {
                    if (this.hideNoise && d.isSystemNoise) return false;
                    if (!q) return true;
                    return (
                        d.displayName.toLowerCase().includes(q) ||
                        d.attributeName.toLowerCase().includes(q) ||
                        (!d.isMasked && d.oldDisplay.toLowerCase().includes(q)) ||
                        (!d.isMasked && d.newDisplay.toLowerCase().includes(q))
                    );
                });
                return { ...entry, diffs };
            })
            .filter((entry) => {
                if (this.filterUser && entry.userId !== this.filterUser) return false;
                if (this.filterOp && String(entry.operation) !== this.filterOp) return false;
                const ts = new Date(entry.createdOnIso).getTime();
                if (fromTs !== null && ts < fromTs) return false;
                if (toTs !== null && ts > toTs) return false;
                if (q) {
                    const hitHeader =
                        entry.userName.toLowerCase().includes(q) ||
                        entry.actionLabel.toLowerCase().includes(q) ||
                        (entry.summaryText || "").toLowerCase().includes(q);
                    return hitHeader || entry.diffs.length > 0;
                }
                if (this.hideNoise && entry.diffs.length === 0 && !entry.summaryText) return false;
                return true;
            });

        filtered.sort((a, b) => {
            const diff = new Date(a.createdOnIso).getTime() - new Date(b.createdOnIso).getTime();
            return this.sortNewest ? -diff : diff;
        });
        return filtered;
    }

    private computeSnapshotDiff(): {
        attr: string;
        displayName: string;
        valA: string;
        valB: string;
        steps: number;
        isMasked: boolean;
    }[] {
        const idxA = this.entries.findIndex((e) => e.auditId === this.snapshotAId);
        const idxB = this.entries.findIndex((e) => e.auditId === this.snapshotBId);
        if (idxA === -1 || idxB === -1) return [];

        const chrono = [...this.entries].sort(
            (x, y) => new Date(x.createdOnIso).getTime() - new Date(y.createdOnIso).getTime()
        );
        const posA = chrono.findIndex((e) => e.auditId === this.snapshotAId);
        const posB = chrono.findIndex((e) => e.auditId === this.snapshotBId);
        const [start, end] = posA <= posB ? [posA, posB] : [posB, posA];

        const track = new Map<string, { displayName: string; valA: string; valB: string; steps: number; isMasked: boolean }>();
        for (let i = start + 1; i <= end; i++) {
            for (const d of chrono[i].diffs) {
                if (this.hideNoise && d.isSystemNoise) continue;
                const prev = track.get(d.attributeName);
                if (!prev) {
                    track.set(d.attributeName, {
                        displayName: d.displayName,
                        valA: d.oldDisplay,
                        valB: d.newDisplay,
                        steps: 1,
                        isMasked: d.isMasked
                    });
                } else {
                    prev.valB = d.newDisplay;
                    prev.steps += 1;
                }
            }
        }
        return Array.from(track.entries())
            .filter(([, v]) => v.valA !== v.valB)
            .map(([attr, v]) => ({ attr, ...v }))
            .sort((a, b) => a.displayName.localeCompare(b.displayName));
    }

    private getAllAuditedFields(): { logical: string; display: string }[] {
        const map = new Map<string, string>();
        for (const e of this.entries) {
            for (const d of e.diffs) {
                if (!map.has(d.attributeName)) map.set(d.attributeName, d.displayName);
            }
        }
        return Array.from(map.entries())
            .map(([logical, display]) => ({ logical, display }))
            .sort((a, b) => a.display.localeCompare(b.display));
    }

    private showToast(msg: string, type: "ok" | "err" = "ok"): void {
        this.toastMsg = msg;
        this.toastType = type;
        this.render();
        if (this.toastTimer) window.clearTimeout(this.toastTimer);
        this.toastTimer = window.setTimeout(() => {
            this.toastMsg = "";
            this.render();
        }, 3500);
    }

    private escapeHtml(str: string): string {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    /** Copy of an entry with masked columns redacted, including inside the raw Dataverse payload. */
    private maskEntry(entry: AuditEntry): AuditEntry {
        const hidden = "***MASKED***";
        const redact = (obj: unknown): unknown => {
            if (!obj || typeof obj !== "object") return obj;
            return Object.fromEntries(
                Object.entries(obj).map(([key, value]) => {
                    const attr = key.split("@")[0].replace(/^_(.+)_value$/, "$1").toLowerCase();
                    return [key, this.config.maskedColumns.has(attr) ? hidden : value];
                })
            );
        };
        const raw = entry.rawDetail as Record<string, unknown> | undefined;
        return {
            ...entry,
            diffs: entry.diffs.map((d) => d.isMasked
                ? { ...d, oldDisplay: hidden, newDisplay: hidden, oldRaw: hidden, newRaw: hidden }
                : d),
            rawDetail: raw && { ...raw, OldValue: redact(raw.OldValue), NewValue: redact(raw.NewValue) }
        };
    }

    private csvCell(v: string): string {
        const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
        return `"${safe.replace(/"/g, '""')}"`;
    }

    private exportCsv(): void {
        const filtered = this.getFilteredEntries();
        const header = ["Timestamp", "Operation", "Action", "User", "Calling User", "Field Label", "Schema Name", "Old Value", "New Value", "Truncated"];
        const lines: string[] = [header.map((h) => this.csvCell(h)).join(",")];
        for (const e of filtered) {
            if (e.diffs.length === 0) {
                lines.push([
                    e.createdOnIso, e.operationLabel, e.actionLabel, e.userName,
                    e.callingUserName || "", "", "", "", e.summaryText || "", "No"
                ].map((c) => this.csvCell(c)).join(","));
            } else {
                for (const d of e.diffs) {
                    const oldVal = d.isMasked ? "***MASKED***" : d.oldDisplay;
                    const newVal = d.isMasked ? "***MASKED***" : d.newDisplay;
                    lines.push([
                        e.createdOnIso, e.operationLabel, e.actionLabel, e.userName,
                        e.callingUserName || "", d.displayName, d.attributeName,
                        oldVal, newVal, d.isTruncated ? "Yes" : "No"
                    ].map((c) => this.csvCell(c)).join(","));
                }
            }
        }
        // UTF-8 BOM guarantees clean Arabic rendering in Excel
        const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `audit_${this.entityLogicalName}_${this.recordId.slice(0, 8)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    }

    private printComplianceReport(): void {
        const filtered = this.getFilteredEntries();
        const w = window.open("", "_blank", "width=960,height=720");
        if (!w) return;
        const rowsHtml = filtered
            .map((e) => {
                const body = e.diffs.length
                    ? e.diffs.map((d) => `<tr>
                        <td>${this.escapeHtml(d.displayName)} <small>(${this.escapeHtml(d.attributeName)})</small></td>
                        <td>${this.escapeHtml(d.isMasked ? "••••••" : d.oldDisplay)}</td>
                        <td>${this.escapeHtml(d.isMasked ? "••••••" : d.newDisplay)}</td>
                    </tr>`).join("")
                    : `<tr><td colspan="3">${this.escapeHtml(e.summaryText || e.actionLabel)}</td></tr>`;
                return `<section style="margin-bottom:16px;border:1px solid #d1d5db;border-radius:6px;padding:10px;">
                    <div style="font-weight:600;margin-bottom:6px;">${this.escapeHtml(e.actionLabel)} — ${this.escapeHtml(e.createdOnFormatted)} — ${this.escapeHtml(e.userName)}</div>
                    <table style="width:100%;border-collapse:collapse;font-size:12px;">${body}</table>
                </section>`;
            }).join("");
        w.document.write(`<!doctype html><html><head><title>Audit Compliance Report</title>
            <style>body{font-family:Segoe UI,sans-serif;padding:24px;color:#111827}td{border-top:1px solid #e5e7eb;padding:4px 6px}</style>
            </head><body><h2>${this.escapeHtml(this.t.title)}</h2>
            <p>Table: <b>${this.escapeHtml(this.entityLogicalName)}</b> | Record ID: <code>${this.escapeHtml(this.recordId)}</code> | Generated: ${this.escapeHtml(new Date().toISOString())}</p>
            ${rowsHtml}</body></html>`);
        w.document.close();
        w.print();
    }

    private async executeRestore(): Promise<void> {
        if (!this.pendingRestore) return;
        const xrmEntity = this.getXrm()?.Page?.data?.entity;
        if (xrmEntity?.getIsDirty?.()) {
            this.pendingRestore = undefined;
            this.showToast(this.t.dirtyFormWarning, "err");
            return;
        }
        const { diff } = this.pendingRestore;
        this.pendingRestore = undefined;
        try {
            await this.service.restoreFieldValue(this.entityLogicalName, this.recordId, diff);
            this.showToast(`${this.t.restoreSuccess} (${diff.displayName})`, "ok");
            await this.getXrm()?.Page?.data?.refresh?.(false);
            await this.loadData(false);
        } catch (err) {
            this.showToast(`${this.t.restoreError}${(err as Error).message}`, "err");
        }
    }

    private bindEvents(): void {
        this.container.addEventListener("click", (ev) => {
            const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-action]");
            if (!btn) return;
            const action = btn.dataset.action;

            if (action === "refresh") this.loadData(false);
            else if (action === "load-more") this.loadData(true);
            else if (action === "export-csv") this.exportCsv();
            else if (action === "print-pdf") this.printComplianceReport();
            else if (action === "copy-json") {
                navigator.clipboard?.writeText(JSON.stringify(this.getFilteredEntries().map((e) => this.maskEntry(e)), null, 2));
                this.showToast(this.t.copied, "ok");
            } else if (action === "copy-entry") {
                const entry = this.entries.find((e) => e.auditId === btn.dataset.id);
                if (entry) {
                    const txt = `${entry.createdOnFormatted} | ${entry.actionLabel} by ${entry.userName}\n` +
                        entry.diffs.map((d) => `- ${d.displayName}: ${d.isMasked ? "***MASKED***" : d.oldDisplay} -> ${d.isMasked ? "***MASKED***" : d.newDisplay}`).join("\n");
                    navigator.clipboard?.writeText(txt);
                    this.showToast(this.t.copied, "ok");
                }
            } else if (action === "view") {
                this.viewMode = btn.dataset.mode as ViewMode;
                this.render();
            } else if (action === "toggle-card") {
                const id = btn.dataset.id || "";
                if (this.expandedIds.has(id)) this.expandedIds.delete(id);
                else this.expandedIds.add(id);
                this.render();
            } else if (action === "expand-all") {
                this.getFilteredEntries().forEach((e) => this.expandedIds.add(e.auditId));
                this.render();
            } else if (action === "collapse-all") {
                this.expandedIds.clear();
                this.render();
            } else if (action === "toggle-sort") {
                this.sortNewest = !this.sortNewest;
                this.render();
            } else if (action === "reset-filters") {
                this.searchText = "";
                this.filterUser = "";
                this.filterOp = "";
                this.dateFrom = "";
                this.dateTo = "";
                this.hideNoise = true;
                this.render();
            } else if (action === "toggle-mask") {
                const key = btn.dataset.key || "";
                if (this.revealedKeys.has(key)) this.revealedKeys.delete(key);
                else this.revealedKeys.add(key);
                this.render();
            } else if (action === "restore") {
                const entry = this.entries.find((e) => e.auditId === btn.dataset.id);
                const diff = entry?.diffs.find((d) => d.attributeName === btn.dataset.attr);
                if (entry && diff) {
                    this.pendingRestore = { entry, diff };
                    this.render();
                }
            } else if (action === "confirm-restore") this.executeRestore();
            else if (action === "cancel-restore") {
                this.pendingRestore = undefined;
                this.render();
            }
        });

        this.container.addEventListener("input", (ev) => {
            const el = ev.target as HTMLInputElement;
            if (el.dataset.bind === "search") {
                this.searchText = el.value;
                this.render();
                const ref = this.container.querySelector<HTMLInputElement>('[data-bind="search"]');
                if (ref) {
                    ref.focus();
                    ref.setSelectionRange(ref.value.length, ref.value.length);
                }
            }
        });

        this.container.addEventListener("change", (ev) => {
            const el = ev.target as HTMLInputElement | HTMLSelectElement;
            const bind = el.dataset.bind;
            if (bind === "user") this.filterUser = el.value;
            else if (bind === "op") this.filterOp = el.value;
            else if (bind === "from") this.dateFrom = el.value;
            else if (bind === "to") this.dateTo = el.value;
            else if (bind === "noise") this.hideNoise = (el as HTMLInputElement).checked;
            else if (bind === "snapA") this.snapshotAId = el.value;
            else if (bind === "snapB") this.snapshotBId = el.value;
            else if (bind === "lifecycle") this.lifecycleField = el.value;
            else return;
            this.render();
        });
    }

    private initials(name: string): string {
        return name
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0] || "")
            .join("")
            .toUpperCase() || "?";
    }

    private opBadgeClass(op: number): string {
        if (op === 1) return "badge-create";
        if (op === 2) return "badge-update";
        if (op === 3) return "badge-delete";
        return "badge-other";
    }

    private render(): void {
        if (!this.recordId) {
            this.container.innerHTML = `<div class="ahp-shell"><div class="ahp-empty">${this.escapeHtml(this.t.noRecord)}</div></div>`;
            return;
        }

        const filtered = this.getFilteredEntries();
        const uniqueUsers = new Map<string, string>();
        let totalFieldChanges = 0;
        let truncatedCount = 0;
        for (const e of filtered) {
            uniqueUsers.set(e.userId, e.userName);
            totalFieldChanges += e.diffs.length;
            truncatedCount += e.diffs.filter((d) => d.isTruncated).length;
        }
        const latestStr = filtered[0]?.createdOnFormatted || "—";

        const userOpts = Array.from(uniqueUsers.entries())
            .sort((a, b) => a[1].localeCompare(b[1]))
            .map(([id, name]) => `<option value="${this.escapeHtml(id)}" ${this.filterUser === id ? "selected" : ""}>${this.escapeHtml(name)}</option>`)
            .join("");

        this.container.innerHTML = `
        <div class="ahp-shell">
            <header class="ahp-header">
                <div class="ahp-title-wrap">
                    <span class="ahp-logo-dot"></span>
                    <h2>${this.escapeHtml(this.t.title)}</h2>
                    <span class="ahp-entity-pill">${this.escapeHtml(this.entityLogicalName)}</span>
                </div>
                <div class="ahp-actions">
                    <button class="ahp-btn" data-action="refresh">↻ ${this.escapeHtml(this.t.refresh)}</button>
                    <button class="ahp-btn" data-action="export-csv">⬇ ${this.escapeHtml(this.t.exportCsv)}</button>
                    <button class="ahp-btn" data-action="print-pdf">🖨 ${this.escapeHtml(this.t.printReport)}</button>
                    <button class="ahp-btn" data-action="copy-json">{} ${this.escapeHtml(this.t.copyJson)}</button>
                </div>
            </header>

            <section class="ahp-kpis">
                <div class="ahp-kpi"><span class="ahp-kpi-val">${filtered.length}</span><span class="ahp-kpi-lbl">${this.escapeHtml(this.t.kpiEvents)}</span></div>
                <div class="ahp-kpi"><span class="ahp-kpi-val">${totalFieldChanges}</span><span class="ahp-kpi-lbl">${this.escapeHtml(this.t.kpiFields)}</span></div>
                <div class="ahp-kpi"><span class="ahp-kpi-val">${uniqueUsers.size}</span><span class="ahp-kpi-lbl">${this.escapeHtml(this.t.kpiUsers)}</span></div>
                <div class="ahp-kpi ${truncatedCount ? "ahp-kpi-warn" : ""}"><span class="ahp-kpi-val">${truncatedCount}</span><span class="ahp-kpi-lbl">${this.escapeHtml(this.t.kpiTruncated)}</span></div>
                <div class="ahp-kpi ahp-kpi-wide"><span class="ahp-kpi-val-sm">${this.escapeHtml(latestStr)}</span><span class="ahp-kpi-lbl">${this.escapeHtml(this.t.kpiLatest)}</span></div>
            </section>

            <nav class="ahp-tabs">
                <button class="ahp-tab ${this.viewMode === "timeline" ? "active" : ""}" data-action="view" data-mode="timeline">${this.escapeHtml(this.t.timeline)}</button>
                <button class="ahp-tab ${this.viewMode === "compare" ? "active" : ""}" data-action="view" data-mode="compare">${this.escapeHtml(this.t.compare)}</button>
                <button class="ahp-tab ${this.viewMode === "lifecycle" ? "active" : ""}" data-action="view" data-mode="lifecycle">${this.escapeHtml(this.t.lifecycle)}</button>
            </nav>

            ${this.errorMsg ? `<div class="ahp-error">${this.escapeHtml(this.errorMsg)}</div>` : ""}
            ${this.isLoading ? `<div class="ahp-loading">${this.escapeHtml(this.t.loading)}</div>` : ""}

            ${this.viewMode === "timeline" ? this.renderTimeline(filtered, userOpts) : ""}
            ${this.viewMode === "compare" ? this.renderCompare() : ""}
            ${this.viewMode === "lifecycle" ? this.renderLifecycle() : ""}

            ${this.nextLink && !this.isLoading ? `<div class="ahp-footer"><button class="ahp-btn" data-action="load-more">${this.escapeHtml(this.t.loadMore)}</button></div>` : ""}

            ${this.pendingRestore ? this.renderConfirmModal() : ""}
            ${this.toastMsg ? `<div class="ahp-toast ${this.toastType === "err" ? "err" : "ok"}">${this.escapeHtml(this.toastMsg)}</div>` : ""}
        </div>`;
    }

    private renderTimeline(filtered: AuditEntry[], userOpts: string): string {
        const cards = filtered
            .map((e) => {
                const isOpen = this.expandedIds.has(e.auditId);
                const rows = e.diffs
                    .map((d) => {
                        const maskKey = `${e.auditId}_${d.attributeName}`;
                        const maskedNow = d.isMasked && !this.revealedKeys.has(maskKey);
                        const oldTxt = maskedNow ? "••••••••" : d.oldDisplay;
                        const newTxt = maskedNow ? "••••••••" : d.newDisplay;
                        return `<tr>
                            <td class="ahp-col-field">
                                <div class="ahp-fname">${this.escapeHtml(d.displayName)}</div>
                                <div class="ahp-fschema">${this.escapeHtml(d.attributeName)}</div>
                                ${d.isTruncated ? `<span class="ahp-trunc">${this.escapeHtml(this.t.truncatedBadge)}</span>` : ""}
                            </td>
                            <td class="ahp-col-old">${this.escapeHtml(oldTxt)}</td>
                            <td class="ahp-col-new">${this.escapeHtml(newTxt)}</td>
                            <td class="ahp-col-act">
                                ${d.isMasked ? `<button class="ahp-mini-btn" data-action="toggle-mask" data-key="${this.escapeHtml(maskKey)}">${this.escapeHtml(maskedNow ? this.t.reveal : this.t.hide)}</button>` : ""}
                                ${this.config.enableRestore
                                    ? d.canRestore
                                        ? `<button class="ahp-mini-btn restore" data-action="restore" data-id="${this.escapeHtml(e.auditId)}" data-attr="${this.escapeHtml(d.attributeName)}">↩ ${this.escapeHtml(this.t.restore)}</button>`
                                        : `<span class="ahp-lock" title="${this.escapeHtml(d.restoreBlockReason || "")}">🔒</span>`
                                    : ""}
                            </td>
                        </tr>`;
                    })
                    .join("");

                return `<article class="ahp-card">
                    <div class="ahp-card-head" data-action="toggle-card" data-id="${this.escapeHtml(e.auditId)}">
                        <div class="ahp-card-left">
                            <span class="ahp-chevron">${isOpen ? "▾" : "▸"}</span>
                            <span class="ahp-badge ${this.opBadgeClass(e.operation)}">${this.escapeHtml(e.actionLabel)}</span>
                            <span class="ahp-avatar">${this.escapeHtml(this.initials(e.userName))}</span>
                            <span class="ahp-user">${this.escapeHtml(e.userName)}</span>
                            ${e.callingUserName ? `<span class="ahp-via">(${this.escapeHtml(this.t.via)} ${this.escapeHtml(e.callingUserName)})</span>` : ""}
                            <span class="ahp-count">${e.diffs.length} ${e.diffs.length === 1 ? "field" : "fields"}</span>
                        </div>
                        <div class="ahp-card-right">
                            <span class="ahp-date">${this.escapeHtml(e.createdOnFormatted)}</span>
                            <button class="ahp-mini-btn" data-action="copy-entry" data-id="${this.escapeHtml(e.auditId)}">${this.escapeHtml(this.t.copySummary)}</button>
                        </div>
                    </div>
                    ${isOpen
                        ? `<div class="ahp-card-body">
                            ${e.diffs.length
                                ? `<table class="ahp-table"><thead><tr>
                                    <th>${this.escapeHtml(this.t.field)}</th>
                                    <th>${this.escapeHtml(this.t.oldValue)}</th>
                                    <th>${this.escapeHtml(this.t.newValue)}</th>
                                    <th>${this.escapeHtml(this.t.actions)}</th>
                                </tr></thead><tbody>${rows}</tbody></table>`
                                : `<div class="ahp-summary">${this.escapeHtml(e.summaryText || e.actionLabel)}</div>`}
                        </div>`
                        : ""}
                </article>`;
            })
            .join("");

        return `
            <div class="ahp-toolbar">
                <input class="ahp-input ahp-search" type="search" data-bind="search" value="${this.escapeHtml(this.searchText)}" placeholder="${this.escapeHtml(this.t.searchPlaceholder)}" />
                <select class="ahp-select" data-bind="user"><option value="">${this.escapeHtml(this.t.allUsers)}</option>${userOpts}</select>
                <select class="ahp-select" data-bind="op">
                    <option value="">${this.escapeHtml(this.t.allOps)}</option>
                    <option value="1" ${this.filterOp === "1" ? "selected" : ""}>Create</option>
                    <option value="2" ${this.filterOp === "2" ? "selected" : ""}>Update</option>
                    <option value="3" ${this.filterOp === "3" ? "selected" : ""}>Delete</option>
                    <option value="4" ${this.filterOp === "4" ? "selected" : ""}>Access</option>
                </select>
                <input class="ahp-input" type="date" data-bind="from" value="${this.escapeHtml(this.dateFrom)}" title="${this.escapeHtml(this.t.fromDate)}" />
                <input class="ahp-input" type="date" data-bind="to" value="${this.escapeHtml(this.dateTo)}" title="${this.escapeHtml(this.t.toDate)}" />
                <label class="ahp-check"><input type="checkbox" data-bind="noise" ${this.hideNoise ? "checked" : ""} /> ${this.escapeHtml(this.t.hideNoise)}</label>
                <button class="ahp-btn-ghost" data-action="toggle-sort">${this.sortNewest ? "↓ " + this.escapeHtml(this.t.sortNewest) : "↑ " + this.escapeHtml(this.t.sortOldest)}</button>
                <button class="ahp-btn-ghost" data-action="expand-all">${this.escapeHtml(this.t.expandAll)}</button>
                <button class="ahp-btn-ghost" data-action="collapse-all">${this.escapeHtml(this.t.collapseAll)}</button>
                <button class="ahp-btn-ghost" data-action="reset-filters">${this.escapeHtml(this.t.clearFilters)}</button>
            </div>
            <div class="ahp-list">
                ${filtered.length || this.isLoading ? cards : `<div class="ahp-empty">${this.escapeHtml(this.t.emptyState)}</div>`}
            </div>`;
    }

    private renderCompare(): string {
        const opts = (sel: string) =>
            this.entries
                .map((e) => `<option value="${this.escapeHtml(e.auditId)}" ${e.auditId === sel ? "selected" : ""}>${this.escapeHtml(e.createdOnFormatted)} — ${this.escapeHtml(e.userName)} (${this.escapeHtml(e.actionLabel)})</option>`)
                .join("");
        const diffs = this.computeSnapshotDiff();
        return `
            <div class="ahp-toolbar">
                <label>${this.escapeHtml(this.t.snapshotA)} <select class="ahp-select" data-bind="snapA">${opts(this.snapshotAId)}</select></label>
                <label>${this.escapeHtml(this.t.snapshotB)} <select class="ahp-select" data-bind="snapB">${opts(this.snapshotBId)}</select></label>
            </div>
            ${diffs.length
                ? `<table class="ahp-table ahp-card"><thead><tr>
                    <th>${this.escapeHtml(this.t.field)}</th>
                    <th>${this.escapeHtml(this.t.snapshotA)}</th>
                    <th>${this.escapeHtml(this.t.snapshotB)}</th>
                    <th>Edits</th>
                </tr></thead><tbody>
                ${diffs.map((d) => `<tr>
                    <td><div class="ahp-fname">${this.escapeHtml(d.displayName)}</div><div class="ahp-fschema">${this.escapeHtml(d.attr)}</div></td>
                    <td class="ahp-col-old">${this.escapeHtml(d.isMasked ? "••••••••" : d.valA)}</td>
                    <td class="ahp-col-new">${this.escapeHtml(d.isMasked ? "••••••••" : d.valB)}</td>
                    <td><span class="ahp-count">${d.steps}</span></td>
                </tr>`).join("")}
                </tbody></table>`
                : `<div class="ahp-empty">${this.escapeHtml(this.t.noSnapshotDiff)}</div>`}`;
    }

    private renderLifecycle(): string {
        const fields = this.getAllAuditedFields();
        const opts = fields
            .map((f) => `<option value="${this.escapeHtml(f.logical)}" ${f.logical === this.lifecycleField ? "selected" : ""}>${this.escapeHtml(f.display)} (${this.escapeHtml(f.logical)})</option>`)
            .join("");
        const history = this.entries
            .map((e) => ({ entry: e, diff: e.diffs.find((d) => d.attributeName === this.lifecycleField) }))
            .filter((x): x is { entry: AuditEntry; diff: AuditFieldDiff } => Boolean(x.diff));

        return `
            <div class="ahp-toolbar">
                <label>${this.escapeHtml(this.t.selectFieldPrompt)} <select class="ahp-select" data-bind="lifecycle">${opts}</select></label>
            </div>
            <div class="ahp-lifecycle">
                ${history.map((h) => `
                    <div class="ahp-lc-item">
                        <div class="ahp-lc-dot"></div>
                        <div class="ahp-lc-content">
                            <div class="ahp-lc-meta">
                                <strong>${this.escapeHtml(h.entry.userName)}</strong>
                                <span>${this.escapeHtml(h.entry.createdOnFormatted)}</span>
                            </div>
                            <div class="ahp-lc-vals">
                                <span class="ahp-pill-old">${this.escapeHtml(h.diff.isMasked ? "••••••" : h.diff.oldDisplay)}</span>
                                <span>→</span>
                                <span class="ahp-pill-new">${this.escapeHtml(h.diff.isMasked ? "••••••" : h.diff.newDisplay)}</span>
                            </div>
                        </div>
                    </div>`).join("") || `<div class="ahp-empty">${this.escapeHtml(this.t.emptyState)}</div>`}
            </div>`;
    }

    private renderConfirmModal(): string {
        const { entry, diff: d } = this.pendingRestore!;
        const maskedNow = d.isMasked && !this.revealedKeys.has(`${entry.auditId}_${d.attributeName}`);
        return `
            <div class="ahp-modal-backdrop">
                <div class="ahp-modal">
                    <h3>${this.escapeHtml(this.t.confirmRestoreTitle)}</h3>
                    <p>${this.escapeHtml(this.t.confirmRestoreBody)}</p>
                    <div class="ahp-modal-diff">
                        <div><strong>${this.escapeHtml(d.displayName)}</strong> (${this.escapeHtml(d.attributeName)})</div>
                        <div class="ahp-pill-old">→ ${this.escapeHtml(maskedNow ? "••••••••" : d.oldDisplay)}</div>
                    </div>
                    <div class="ahp-modal-btns">
                        <button class="ahp-btn-ghost" data-action="cancel-restore">${this.escapeHtml(this.t.cancelBtn)}</button>
                        <button class="ahp-btn-primary" data-action="confirm-restore">${this.escapeHtml(this.t.confirmBtn)}</button>
                    </div>
                </div>
            </div>`;
    }
}