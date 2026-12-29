export type ViewMode = "timeline" | "compare" | "lifecycle";

export interface ControlConfig {
    enableRestore: boolean;
    defaultView: ViewMode;
    maskedColumns: Set<string>;
    maxRecords: number;
    apiVersion: string;
    isRtl: boolean;
}

export interface AttributeMeta {
    logicalName: string;
    displayName: string;
    attributeType: string;
    isValidForUpdate: boolean;
    isSecured: boolean;
    schemaName: string;
}

export interface RelationshipMeta {
    referencingAttribute: string;
    referencingEntityNavigationPropertyName: string;
    referencedEntity: string;
}

export interface EntityMetaCache {
    entitySetName: string;
    primaryIdAttribute: string;
    attributes: Map<string, AttributeMeta>;
    relationships: Map<string, RelationshipMeta>;
    entitySetsByLogical: Map<string, string>;
}

export interface AuditFieldDiff {
    attributeName: string;
    displayName: string;
    oldDisplay: string;
    newDisplay: string;
    oldRaw: unknown;
    newRaw: unknown;
    isLookup: boolean;
    oldLookupEntity?: string;
    newLookupEntity?: string;
    isTruncated: boolean;
    isMasked: boolean;
    isSystemNoise: boolean;
    changeType: "added" | "updated" | "cleared";
    canRestore: boolean;
    restoreBlockReason?: string;
}

export interface AuditEntry {
    auditId: string;
    createdOnIso: string;
    createdOnFormatted: string;
    operation: number;
    operationLabel: string;
    action: number;
    actionLabel: string;
    userId: string;
    userName: string;
    callingUserId?: string;
    callingUserName?: string;
    detailType: string;
    diffs: AuditFieldDiff[];
    summaryText?: string;
    rawDetail?: unknown;
}

export interface I18nStrings {
    title: string;
    refresh: string;
    exportCsv: string;
    printReport: string;
    copyJson: string;
    copySummary: string;
    expandAll: string;
    collapseAll: string;
    timeline: string;
    compare: string;
    lifecycle: string;
    searchPlaceholder: string;
    allUsers: string;
    allOps: string;
    fromDate: string;
    toDate: string;
    hideNoise: string;
    sortNewest: string;
    sortOldest: string;
    kpiEvents: string;
    kpiFields: string;
    kpiUsers: string;
    kpiTruncated: string;
    kpiLatest: string;
    field: string;
    oldValue: string;
    newValue: string;
    actions: string;
    restore: string;
    reveal: string;
    hide: string;
    via: string;
    loading: string;
    noRecord: string;
    emptyState: string;
    truncatedBadge: string;
    confirmRestoreTitle: string;
    confirmRestoreBody: string;
    confirmBtn: string;
    cancelBtn: string;
    restoreSuccess: string;
    restoreError: string;
    dirtyFormWarning: string;
    copied: string;
    snapshotA: string;
    snapshotB: string;
    noSnapshotDiff: string;
    selectFieldPrompt: string;
    noPrivileges: string;
    loadMore: string;
    clearFilters: string;
}

export const STRINGS: { en: I18nStrings; ar: I18nStrings } = {
    en: {
        title: "Audit History Pro",
        refresh: "Refresh",
        exportCsv: "Export CSV",
        printReport: "Print PDF",
        copyJson: "Copy JSON",
        copySummary: "Copy",
        expandAll: "Expand All",
        collapseAll: "Collapse All",
        timeline: "Timeline",
        compare: "Snapshot Compare",
        lifecycle: "Field Lifecycle",
        searchPlaceholder: "Search field, schema, or value...",
        allUsers: "All Users",
        allOps: "All Operations",
        fromDate: "From",
        toDate: "To",
        hideNoise: "Hide empty/system",
        sortNewest: "Newest first",
        sortOldest: "Oldest first",
        kpiEvents: "Events",
        kpiFields: "Field Changes",
        kpiUsers: "Editors",
        kpiTruncated: "Truncated (>5KB)",
        kpiLatest: "Latest Event",
        field: "Field",
        oldValue: "Previous Value",
        newValue: "New Value",
        actions: "Actions",
        restore: "Restore",
        reveal: "Reveal",
        hide: "Mask",
        via: "via",
        loading: "Loading Dataverse audit trail...",
        noRecord: "Save this record first to view its audit history.",
        emptyState: "No matching audit records found. Confirm auditing is enabled on this table and its columns.",
        truncatedBadge: "Truncated",
        confirmRestoreTitle: "Confirm Value Rollback",
        confirmRestoreBody: "Restore this column to its previous audited value? This saves directly to Dataverse using optimistic concurrency.",
        confirmBtn: "Restore Value",
        cancelBtn: "Cancel",
        restoreSuccess: "Value restored successfully.",
        restoreError: "Restore failed: ",
        dirtyFormWarning: "Save or discard unsaved form changes before restoring a field.",
        copied: "Copied to clipboard.",
        snapshotA: "Baseline Event (A)",
        snapshotB: "Target Event (B)",
        noSnapshotDiff: "No net field differences between these two snapshots.",
        selectFieldPrompt: "Select a field to trace its full lifecycle:",
        noPrivileges: "Missing required privileges (prvReadAuditSummary / prvReadRecordAuditHistory) or auditing is disabled.",
        loadMore: "Load More",
        clearFilters: "Reset Filters"
    },
    ar: {
        title: "سجل التدقيق الاحترافي",
        refresh: "تحديث",
        exportCsv: "تصدير CSV",
        printReport: "طباعة PDF",
        copyJson: "نسخ JSON",
        copySummary: "نسخ",
        expandAll: "توسيع الكل",
        collapseAll: "طي الكل",
        timeline: "الخط الزمني",
        compare: "مقارنة لقطتين",
        lifecycle: "دورة حياة الحقل",
        searchPlaceholder: "ابحث باسم الحقل أو القيمة...",
        allUsers: "جميع المستخدمين",
        allOps: "جميع العمليات",
        fromDate: "من",
        toDate: "إلى",
        hideNoise: "إخفاء الفارغ/النظام",
        sortNewest: "الأحدث أولاً",
        sortOldest: "الأقدم أولاً",
        kpiEvents: "الأحداث",
        kpiFields: "تغييرات الحقول",
        kpiUsers: "المعدّلون",
        kpiTruncated: "مقتطع (+5KB)",
        kpiLatest: "آخر حدث",
        field: "الحقل",
        oldValue: "القيمة السابقة",
        newValue: "القيمة الجديدة",
        actions: "الإجراءات",
        restore: "استعادة",
        reveal: "إظهار",
        hide: "إخفاء",
        via: "عبر",
        loading: "جارٍ تحميل سجل التدقيق...",
        noRecord: "احفظ السجل أولاً لعرض سجل التدقيق الخاص به.",
        emptyState: "لا توجد سجلات مطابقة. تأكد من تفعيل التدقيق على الجدول والأعمدة.",
        truncatedBadge: "مقتطع",
        confirmRestoreTitle: "تأكيد استعادة القيمة",
        confirmRestoreBody: "هل تريد استعادة القيمة السابقة لهذا الحقل؟ سيتم التحديث مباشرة في Dataverse.",
        confirmBtn: "استعادة القيمة",
        cancelBtn: "إلغاء",
        restoreSuccess: "تمت استعادة القيمة بنجاح.",
        restoreError: "فشلت الاستعادة: ",
        dirtyFormWarning: "احفظ أو ألغِ التغييرات غير المحفوظة على النموذج قبل الاستعادة.",
        copied: "تم النسخ إلى الحافظة.",
        snapshotA: "الحدث الأساسي (A)",
        snapshotB: "الحدث المقارَن (B)",
        noSnapshotDiff: "لا توجد فروقات صافية بين اللقطتين.",
        selectFieldPrompt: "اختر حقلاً لتتبع تاريخ تغيراته الكامل:",
        noPrivileges: "الصلاحيات المطلوبة غير متوفرة (prvReadAuditSummary / prvReadRecordAuditHistory) أو أن التدقيق غير مفعّل.",
        loadMore: "تحميل المزيد",
        clearFilters: "إعادة ضبط"
    }
};