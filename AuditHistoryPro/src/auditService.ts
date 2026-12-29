import {
    AttributeMeta,
    AuditEntry,
    AuditFieldDiff,
    ControlConfig,
    EntityMetaCache,
    RelationshipMeta
} from "./types";

const OPERATION_LABELS: Record<number, string> = {
    1: "Create",
    2: "Update",
    3: "Delete",
    4: "Access"
};

const ACTION_LABELS: Record<number, string> = {
    1: "Create",
    2: "Update",
    3: "Delete",
    4: "Activate",
    5: "Deactivate",
    13: "Assign",
    14: "Share",
    15: "Retrieve Principal Access",
    16: "Modify Share",
    17: "Revoke Access",
    33: "Associate Entities",
    34: "Disassociate Entities",
    41: "Set State",
    46: "Clone",
    48: "Unshare",
    62: "Upsert",
    102: "Archive",
    103: "Retain",
    115: "Restore"
};

const SYSTEM_NOISE_FIELDS = new Set<string>([
    "versionnumber",
    "modifiedon",
    "modifiedby",
    "modifiedonbehalfby",
    "createdon",
    "createdby",
    "createdonbehalfby",
    "utcconversiontimezonecode",
    "timezoneruleversionnumber",
    "importsequencenumber",
    "overriddencreatedon"
]);

export class AuditService {
    private metaCache = new Map<string, EntityMetaCache>();
    private entitySetLookup = new Map<string, string>();
    private apiBaseUrl: string;
    private isRtl: boolean;

    constructor(orgUrl: string, apiVersion: string, isRtl: boolean) {
        const cleanUrl = orgUrl.replace(/\/+$/, "");
        const ver = (apiVersion || "v9.2").replace(/^\/+/, "");
        this.apiBaseUrl = `${cleanUrl}/api/data/${ver}`;
        this.isRtl = isRtl;
    }

    private getHeaders(extra?: Record<string, string>): Record<string, string> {
        return {
            "Accept": "application/json",
            "OData-MaxVersion": "4.0",
            "OData-Version": "4.0",
            "Prefer": 'odata.include-annotations="*"',
            ...(extra || {})
        };
    }

    private async fetchWithRetry(url: string, init?: RequestInit, retries = 3): Promise<Response> {
        let attempt = 0;
        while (true) {
            const response = await fetch(url, {
                credentials: "same-origin",
                ...init,
                headers: this.getHeaders(init?.headers as Record<string, string> | undefined)
            });

            if (response.status === 429 && attempt < retries) {
                const retryAfter = parseInt(response.headers.get("Retry-After") || "3", 10);
                const delayMs = retryAfter * 1000 + Math.floor(Math.random() * 800);
                await new Promise<void>((resolve) => { setTimeout(() => resolve(), delayMs); });
                attempt++;
                continue;
            }
            return response;
        }
    }

    public async getEntityMetadata(entityLogicalName: string): Promise<EntityMetaCache> {
        const existing = this.metaCache.get(entityLogicalName);
        if (existing) return existing;

        const metaUrl = `${this.apiBaseUrl}/EntityDefinitions(LogicalName='${encodeURIComponent(entityLogicalName)}')?$select=EntitySetName,PrimaryIdAttribute&$expand=Attributes($select=LogicalName,SchemaName,DisplayName,AttributeType,IsValidForUpdate,IsSecured),ManyToOneRelationships($select=ReferencingAttribute,ReferencingEntityNavigationPropertyName,ReferencedEntity)`;
        const res = await this.fetchWithRetry(metaUrl);
        if (!res.ok) {
            throw new Error(`Metadata fetch failed (${res.status}): ${await res.text()}`);
        }
        const json = await res.json();

        const attributes = new Map<string, AttributeMeta>();
        for (const a of json.Attributes || []) {
            const label =
                a.DisplayName?.UserLocalizedLabel?.Label ||
                a.DisplayName?.LocalizedLabels?.[0]?.Label ||
                a.LogicalName;
            attributes.set(a.LogicalName, {
                logicalName: a.LogicalName,
                displayName: label,
                attributeType: a.AttributeType || "String",
                isValidForUpdate: Boolean(a.IsValidForUpdate?.Value ?? a.IsValidForUpdate),
                isSecured: Boolean(a.IsSecured),
                schemaName: a.SchemaName || a.LogicalName
            });
        }

        const relationships = new Map<string, RelationshipMeta>();
        for (const r of json.ManyToOneRelationships || []) {
            if (r.ReferencingAttribute && r.ReferencingEntityNavigationPropertyName) {
                relationships.set(r.ReferencingAttribute, {
                    referencingAttribute: r.ReferencingAttribute,
                    referencingEntityNavigationPropertyName: r.ReferencingEntityNavigationPropertyName,
                    referencedEntity: r.ReferencedEntity
                });
            }
        }

        const cache: EntityMetaCache = {
            entitySetName: json.EntitySetName,
            primaryIdAttribute: json.PrimaryIdAttribute,
            attributes,
            relationships,
            entitySetsByLogical: this.entitySetLookup
        };
        this.entitySetLookup.set(entityLogicalName, json.EntitySetName);
        this.metaCache.set(entityLogicalName, cache);
        return cache;
    }

    private async getEntitySetName(logicalName: string): Promise<string> {
        const cached = this.entitySetLookup.get(logicalName);
        if (cached) return cached;
        const url = `${this.apiBaseUrl}/EntityDefinitions(LogicalName='${encodeURIComponent(logicalName)}')?$select=EntitySetName`;
        const res = await this.fetchWithRetry(url);
        if (!res.ok) {
            throw new Error(`EntitySet lookup failed for ${logicalName}`);
        }
        const data = await res.json();
        this.entitySetLookup.set(logicalName, data.EntitySetName);
        return data.EntitySetName;
    }

    public async fetchAuditEntries(
        entityLogicalName: string,
        recordId: string,
        config: ControlConfig,
        nextLink?: string
    ): Promise<{ entries: AuditEntry[]; nextLink?: string }> {
        const cleanId = recordId.replace(/[{}]/g, "").toLowerCase();
        const meta = await this.getEntityMetadata(entityLogicalName);

        const url =
            nextLink ||
            `${this.apiBaseUrl}/audits?$select=auditid,createdon,action,operation,_userid_value,_callinguserid_value&$filter=_objectid_value eq ${cleanId}&$orderby=createdon desc`;

        // Page with maxpagesize, not $top: $top caps the result and returns no @odata.nextLink.
        const pageSize = Math.min(Math.max(config.maxRecords, 10), 500);
        const res = await this.fetchWithRetry(url, {
            headers: { "Prefer": `odata.include-annotations="*",odata.maxpagesize=${pageSize}` }
        });
        if (res.status === 403 || res.status === 401) {
            throw new Error("PRIVILEGE_ERROR");
        }
        if (!res.ok) {
            throw new Error(`Audit query failed (${res.status}): ${await res.text()}`);
        }

        const payload = await res.json();
        const rows: Record<string, unknown>[] = payload.value || [];
        const newNextLink: string | undefined = payload["@odata.nextLink"];

        // Batch RetrieveAuditDetails calls (chunk size 5 to respect throttling)
        const entries: AuditEntry[] = [];
        const chunkSize = 5;
        for (let i = 0; i < rows.length; i += chunkSize) {
            const chunk = rows.slice(i, i + chunkSize);
            const resolved = await Promise.all(
                chunk.map((row) => this.enrichAuditRow(row, meta, config))
            );
            entries.push(...resolved);
        }

        return { entries, nextLink: newNextLink };
    }

    private async enrichAuditRow(
        row: Record<string, unknown>,
        meta: EntityMetaCache,
        config: ControlConfig
    ): Promise<AuditEntry> {
        const auditId = String(row["auditid"] || "");
        const createdOnIso = String(row["createdon"] || "");
        const createdOnFormatted =
            String(row["createdon@OData.Community.Display.V1.FormattedValue"] || "") ||
            this.formatDate(createdOnIso);
        const operation = Number(row["operation"] ?? 0);
        const action = Number(row["action"] ?? 0);
        const userId = String(row["_userid_value"] || "");
        const userName = String(
            row["_userid_value@OData.Community.Display.V1.FormattedValue"] || userId || "System"
        );
        const callingUserId = row["_callinguserid_value"]
            ? String(row["_callinguserid_value"])
            : undefined;
        const callingUserName = callingUserId
            ? String(row["_callinguserid_value@OData.Community.Display.V1.FormattedValue"] || callingUserId)
            : undefined;

        const baseEntry: AuditEntry = {
            auditId,
            createdOnIso,
            createdOnFormatted,
            operation,
            operationLabel:
                String(row["operation@OData.Community.Display.V1.FormattedValue"] || "") ||
                OPERATION_LABELS[operation] ||
                `Op ${operation}`,
            action,
            actionLabel:
                String(row["action@OData.Community.Display.V1.FormattedValue"] || "") ||
                ACTION_LABELS[action] ||
                `Action ${action}`,
            userId,
            userName,
            callingUserId,
            callingUserName: callingUserName && callingUserId !== userId ? callingUserName : undefined,
            detailType: "AuditDetail",
            diffs: []
        };

        try {
            const detailUrl = `${this.apiBaseUrl}/audits(${auditId})/Microsoft.Dynamics.CRM.RetrieveAuditDetails`;
            const detailRes = await this.fetchWithRetry(detailUrl, {
                headers: { "If-None-Match": "null" }
            });
            if (!detailRes.ok) {
                baseEntry.summaryText = `Details unavailable (HTTP ${detailRes.status})`;
                return baseEntry;
            }
            const detailJson = await detailRes.json();
            const detail = detailJson.AuditDetail || detailJson;
            baseEntry.rawDetail = detail;
            const odataType = String(detail["@odata.type"] || "");
            baseEntry.detailType = odataType.split(".").pop() || "AuditDetail";

            if (baseEntry.detailType === "AttributeAuditDetail" || detail.OldValue || detail.NewValue) {
                baseEntry.diffs = this.parseAttributeDiffs(detail.OldValue, detail.NewValue, meta, config, operation);
            } else if (baseEntry.detailType === "ShareAuditDetail") {
                const principal = detail.Principal?.["@odata.id"] || JSON.stringify(detail.Principal || "");
                baseEntry.summaryText = `Share updated — Principal: ${principal} | Old: ${detail.OldPrivileges || "None"} → New: ${detail.NewPrivileges || "None"}`;
            } else if (baseEntry.detailType === "RelationshipAuditDetail") {
                const rel = detail.RelationshipName || "Relationship";
                const count = Array.isArray(detail.TargetRecords) ? detail.TargetRecords.length : 0;
                baseEntry.summaryText = `${rel} (${count} related record${count === 1 ? "" : "s"})`;
            } else {
                baseEntry.summaryText = `${baseEntry.actionLabel} event`;
            }
        } catch (err) {
            baseEntry.summaryText = `Could not parse details: ${(err as Error).message}`;
        }

        return baseEntry;
    }

    private parseAttributeDiffs(
        oldObj: Record<string, unknown> | null | undefined,
        newObj: Record<string, unknown> | null | undefined,
        meta: EntityMetaCache,
        config: ControlConfig,
        operation: number
    ): AuditFieldDiff[] {
        const oldMap = this.extractCanonicalAttributes(oldObj || {});
        const newMap = this.extractCanonicalAttributes(newObj || {});
        const allKeys = new Set<string>([...oldMap.keys(), ...newMap.keys()]);
        const diffs: AuditFieldDiff[] = [];

        for (const attr of allKeys) {
            const oldRec = oldMap.get(attr);
            const newRec = newMap.get(attr);
            const oldRaw = oldRec?.raw;
            const newRaw = newRec?.raw;

            if (this.valuesEqual(oldRaw, newRaw)) continue;

            const attrMeta = meta.attributes.get(attr);
            const displayName = attrMeta?.displayName || attr;
            const oldDisplay = oldRec?.formatted ?? this.stringifyRaw(oldRaw);
            const newDisplay = newRec?.formatted ?? this.stringifyRaw(newRaw);
            const isLookup = Boolean(oldRec?.isLookup || newRec?.isLookup || attrMeta?.attributeType === "Lookup" || attrMeta?.attributeType === "Owner" || attrMeta?.attributeType === "Customer");
            const isTruncated = this.isValueTruncated(oldRaw) || this.isValueTruncated(newRaw);
            const isMasked = config.maskedColumns.has(attr.toLowerCase());
            const isSystemNoise = SYSTEM_NOISE_FIELDS.has(attr.toLowerCase());

            let changeType: AuditFieldDiff["changeType"] = "updated";
            if (oldRaw === undefined || oldRaw === null || oldRaw === "") changeType = "added";
            else if (newRaw === undefined || newRaw === null || newRaw === "") changeType = "cleared";

            let canRestore = config.enableRestore && operation !== 3;
            let restoreBlockReason: string | undefined;

            if (!config.enableRestore) {
                canRestore = false;
                restoreBlockReason = "Restore disabled by configuration";
            } else if (operation === 3) {
                canRestore = false;
                restoreBlockReason = "Cannot restore from Delete event";
            } else if (this.isValueTruncated(oldRaw)) {
                canRestore = false;
                restoreBlockReason = "Previous value was truncated (>5 KB) by Dataverse";
            } else if (isSystemNoise || attr === meta.primaryIdAttribute) {
                canRestore = false;
                restoreBlockReason = "System-managed read-only field";
            } else if (attrMeta && !attrMeta.isValidForUpdate) {
                canRestore = false;
                restoreBlockReason = "Column is not valid for update";
            } else if (isLookup && !meta.relationships.has(attr)) {
                canRestore = false;
                restoreBlockReason = "Navigation property metadata unavailable for lookup";
            }

            diffs.push({
                attributeName: attr,
                displayName,
                oldDisplay: oldDisplay === "" ? "—" : oldDisplay,
                newDisplay: newDisplay === "" ? "—" : newDisplay,
                oldRaw,
                newRaw,
                isLookup,
                oldLookupEntity: oldRec?.lookupLogicalName,
                newLookupEntity: newRec?.lookupLogicalName,
                isTruncated,
                isMasked,
                isSystemNoise,
                changeType,
                canRestore,
                restoreBlockReason
            });
        }

        diffs.sort((a, b) => a.displayName.localeCompare(b.displayName));
        return diffs;
    }

    private extractCanonicalAttributes(
        obj: Record<string, unknown>
    ): Map<string, { raw: unknown; formatted?: string; isLookup: boolean; lookupLogicalName?: string }> {
        const result = new Map<
            string,
            { raw: unknown; formatted?: string; isLookup: boolean; lookupLogicalName?: string }
        >();

        for (const key of Object.keys(obj)) {
            if (key.startsWith("@odata") || key.includes("@")) continue;
            const rawVal = obj[key];
            const fmtKey = `${key}@OData.Community.Display.V1.FormattedValue`;
            const formatted = obj[fmtKey] !== undefined ? String(obj[fmtKey]) : undefined;

            // Canonicalize _lookup_value -> lookup
            const lookupMatch = key.match(/^_(.+)_value$/);
            if (lookupMatch) {
                const attrName = lookupMatch[1];
                const logicalKey = `${key}@Microsoft.Dynamics.CRM.lookuplogicalname`;
                result.set(attrName, {
                    raw: rawVal,
                    formatted: formatted ?? (rawVal ? String(rawVal) : ""),
                    isLookup: true,
                    lookupLogicalName: obj[logicalKey] ? String(obj[logicalKey]) : undefined
                });
            } else {
                result.set(key, {
                    raw: rawVal,
                    formatted,
                    isLookup: false
                });
            }
        }
        return result;
    }

    public async restoreFieldValue(
        entityLogicalName: string,
        recordId: string,
        diff: AuditFieldDiff
    ): Promise<void> {
        if (!diff.canRestore) {
            throw new Error(diff.restoreBlockReason || "Restore not permitted for this field.");
        }
        const meta = await this.getEntityMetadata(entityLogicalName);
        const cleanId = recordId.replace(/[{}]/g, "").toLowerCase();
        const recordUrl = `${this.apiBaseUrl}/${meta.entitySetName}(${cleanId})`;

        // Fetch current ETag for optimistic concurrency
        const getRes = await this.fetchWithRetry(`${recordUrl}?$select=${meta.primaryIdAttribute}`);
        if (!getRes.ok) {
            throw new Error(`Could not fetch current record ETag (HTTP ${getRes.status}).`);
        }
        const etag = getRes.headers.get("ETag") || (await getRes.json())["@odata.etag"];
        const concurrencyHeaders: Record<string, string> = etag ? { "If-Match": etag } : {};

        if (diff.isLookup) {
            const rel = meta.relationships.get(diff.attributeName);
            if (!rel) throw new Error(`Missing lookup navigation property for ${diff.attributeName}.`);

            if (diff.oldRaw === null || diff.oldRaw === undefined || diff.oldRaw === "") {
                const delRes = await this.fetchWithRetry(
                    `${recordUrl}/${rel.referencingEntityNavigationPropertyName}/$ref`,
                    { method: "DELETE", headers: concurrencyHeaders }
                );
                if (!delRes.ok && delRes.status !== 204) {
                    throw new Error(`Lookup clear failed (HTTP ${delRes.status}): ${await delRes.text()}`);
                }
                return;
            }

            const targetLogical = diff.oldLookupEntity || rel.referencedEntity;
            const targetSet = await this.getEntitySetName(targetLogical);
            const targetId = String(diff.oldRaw).replace(/[{}]/g, "").toLowerCase();
            const patchRes = await this.fetchWithRetry(recordUrl, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", ...concurrencyHeaders },
                body: JSON.stringify({
                    [`${rel.referencingEntityNavigationPropertyName}@odata.bind`]: `/${targetSet}(${targetId})`
                })
            });
            if (!patchRes.ok && patchRes.status !== 204) {
                throw new Error(`Lookup restore failed (HTTP ${patchRes.status}): ${await patchRes.text()}`);
            }
            return;
        }

        const payloadValue = diff.oldRaw === undefined ? null : diff.oldRaw;
        const patchRes = await this.fetchWithRetry(recordUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", ...concurrencyHeaders },
            body: JSON.stringify({ [diff.attributeName]: payloadValue })
        });
        if (!patchRes.ok && patchRes.status !== 204) {
            throw new Error(`Update failed (HTTP ${patchRes.status}): ${await patchRes.text()}`);
        }
    }

    private isValueTruncated(val: unknown): boolean {
        if (typeof val !== "string") return false;
        return val.endsWith("\u2026") && val.length >= 4900;
    }

    private valuesEqual(a: unknown, b: unknown): boolean {
        if (a === b) return true;
        if ((a === null || a === undefined || a === "") && (b === null || b === undefined || b === "")) {
            return true;
        }
        return JSON.stringify(a) === JSON.stringify(b);
    }

    private stringifyRaw(val: unknown): string {
        if (val === null || val === undefined) return "";
        if (typeof val === "object") return JSON.stringify(val);
        return String(val);
    }

    private formatDate(iso: string): string {
        if (!iso) return "";
        const d = new Date(iso);
        if (isNaN(d.getTime())) return iso;
        return d.toLocaleString(this.isRtl ? "ar-JO" : "en-US", {
            year: "numeric",
            month: "short",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        });
    }
}