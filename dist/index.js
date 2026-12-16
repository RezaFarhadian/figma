"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mergePresenceEvents = mergePresenceEvents;
exports.reduceDocumentOps = reduceDocumentOps;
exports.planRenderWork = planRenderWork;
exports.rankExtensions = rankExtensions;
exports.evaluateRollout = evaluateRollout;
const presenceRank = {
    join: 0,
    update: 1,
    leave: 2,
};
function mergePresenceEvents(events) {
    const latest = new Map();
    for (const event of events) {
        const prev = latest.get(event.userId);
        if (!prev ||
            event.ts > prev.ts ||
            (event.ts === prev.ts && presenceRank[event.kind] > presenceRank[prev.kind])) {
            latest.set(event.userId, event);
        }
    }
    const users = {};
    const activeUserIds = [];
    let lastEventTs = 0;
    for (const [userId, event] of [...latest.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        users[userId] = {
            kind: event.kind,
            ts: event.ts,
            cursor: event.cursor ? { ...event.cursor } : undefined,
            name: event.name,
        };
        lastEventTs = Math.max(lastEventTs, event.ts);
        if (event.kind !== "leave") {
            activeUserIds.push(userId);
        }
    }
    return {
        activeUserIds,
        users,
        activeCount: activeUserIds.length,
        lastEventTs,
    };
}
function clampIndex(index, size) {
    if (index < 0)
        return 0;
    if (index > size)
        return size;
    return Math.floor(index);
}
function applyInsert(blocks, index, value) {
    const next = blocks.slice();
    next.splice(clampIndex(index, next.length), 0, value);
    return next;
}
function applyDelete(blocks, index, length) {
    const next = blocks.slice();
    const start = clampIndex(index, next.length);
    const count = Math.max(0, Math.floor(length));
    next.splice(start, count);
    return next;
}
function reduceDocumentOps(initialBlocks, ops) {
    const ordered = [...ops]
        .sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
    const seen = new Set();
    let blocks = initialBlocks.slice();
    const appliedOpIds = [];
    let version = 0;
    for (const op of ordered) {
        if (seen.has(op.id))
            continue;
        seen.add(op.id);
        if (op.type === "insert") {
            blocks = applyInsert(blocks, op.index, op.value ?? "");
        }
        else if (op.type === "delete") {
            blocks = applyDelete(blocks, op.index, op.length ?? 1);
        }
        else {
            blocks = applyDelete(blocks, op.index, op.length ?? 1);
            blocks = applyInsert(blocks, op.index, op.value ?? "");
        }
        appliedOpIds.push(op.id);
        version += 1;
    }
    return { blocks, appliedOpIds, version };
}
function intersects(node, viewport) {
    return !(node.x + node.width <= viewport.x ||
        node.y + node.height <= viewport.y ||
        node.x >= viewport.x + viewport.width ||
        node.y >= viewport.y + viewport.height);
}
function visibleArea(node, viewport) {
    const x1 = Math.max(node.x, viewport.x);
    const y1 = Math.max(node.y, viewport.y);
    const x2 = Math.min(node.x + node.width, viewport.x + viewport.width);
    const y2 = Math.min(node.y + node.height, viewport.y + viewport.height);
    const w = Math.max(0, x2 - x1);
    const h = Math.max(0, y2 - y1);
    return w * h;
}
function planRenderWork(nodes, viewport, budgetMs) {
    const scored = nodes
        .map((node) => {
        const visible = intersects(node, viewport);
        const vis = visible ? visibleArea(node, viewport) : 0;
        const area = Math.max(1, node.width * node.height);
        const visibilityScore = vis / area;
        const criticalBonus = node.critical ? 1.25 : 0;
        const score = visibilityScore * 4 + criticalBonus + Math.min(1, area / 50000);
        return { node, visible, score, ratio: score / Math.max(1, node.costMs) };
    })
        .sort((a, b) => Number(b.visible) - Number(a.visible) ||
        b.ratio - a.ratio ||
        a.node.id.localeCompare(b.node.id));
    const ids = [];
    let estimatedCostMs = 0;
    for (const item of scored) {
        if (!item.visible)
            continue;
        if (estimatedCostMs + item.node.costMs <= budgetMs) {
            ids.push(item.node.id);
            estimatedCostMs += item.node.costMs;
        }
    }
    return { ids, estimatedCostMs };
}
function tokenize(text) {
    return text
        .toLowerCase()
        .split(/[^a-z0-9]+/g)
        .filter(Boolean);
}
function rankExtensions(intent, manifests, userHasAuth) {
    const intentTokens = new Set(tokenize(intent));
    return manifests
        .map((manifest) => {
        const matched = manifest.capabilities.filter((cap) => tokenize(cap).some((token) => intentTokens.has(token)));
        const missing = manifest.capabilities.filter((cap) => !matched.includes(cap));
        const authPenalty = manifest.requiresAuth && !userHasAuth ? 2 : 0;
        const score = matched.length * 3 - missing.length - authPenalty;
        return { id: manifest.id, score, matched, missing };
    })
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
function fnv1a(input) {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}
function bucketFor(userId, salt) {
    return fnv1a(`${salt}:${userId}`) % 100;
}
function evaluateRollout(rule, userId) {
    if (rule.denyUsers?.includes(userId)) {
        return { enabled: false, bucket: bucketFor(userId, rule.salt), reason: "deny-list" };
    }
    if (rule.allowUsers?.includes(userId)) {
        return { enabled: true, bucket: bucketFor(userId, rule.salt), reason: "allow-list" };
    }
    const bucket = bucketFor(userId, rule.salt);
    const enabled = bucket < Math.max(0, Math.min(100, rule.percentage));
    return {
        enabled,
        bucket,
        reason: enabled ? "rollout" : "holdout",
    };
}
