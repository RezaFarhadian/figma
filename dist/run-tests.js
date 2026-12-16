"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const index_1 = require("./index");
function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}
function deepEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}
const tests = [
    {
        name: "merges presence events deterministically",
        fn: () => {
            const snapshot = (0, index_1.mergePresenceEvents)([
                { userId: "u2", kind: "join", ts: 1, cursor: { x: 4, y: 9 } },
                { userId: "u1", kind: "join", ts: 2, name: "Ada" },
                { userId: "u1", kind: "leave", ts: 2 },
                { userId: "u2", kind: "update", ts: 3, cursor: { x: 10, y: 11 } },
            ]);
            assert(snapshot.activeCount === 1, "expected one active user");
            assert(deepEqual(snapshot.activeUserIds, ["u2"]), "expected u2 active");
            assert(snapshot.users.u1.kind === "leave", "expected latest u1 state");
            assert(snapshot.lastEventTs === 3, "expected latest timestamp");
        },
    },
    {
        name: "reduces document ops in timestamp order",
        fn: () => {
            const state = (0, index_1.reduceDocumentOps)(["A", "B"], [
                { id: "op3", ts: 3, type: "replace", index: 1, value: "Z", length: 1 },
                { id: "op1", ts: 1, type: "insert", index: 1, value: "X" },
                { id: "op2", ts: 2, type: "delete", index: 0, length: 1 },
                { id: "op2", ts: 2, type: "delete", index: 0, length: 1 },
            ]);
            assert(deepEqual(state.blocks, ["X", "Z"]), `unexpected blocks: ${JSON.stringify(state.blocks)}`);
            assert(state.version === 3, "expected three unique operations");
            assert(deepEqual(state.appliedOpIds, ["op1", "op2", "op3"]), "expected sorted application order");
        },
    },
    {
        name: "plans render work inside a budget",
        fn: () => {
            const plan = (0, index_1.planRenderWork)([
                { id: "frame", x: 0, y: 0, width: 200, height: 200, costMs: 7, critical: true },
                { id: "sidebar", x: 250, y: 0, width: 100, height: 600, costMs: 2 },
                { id: "canvas", x: 50, y: 50, width: 300, height: 300, costMs: 5 },
            ], { x: 0, y: 0, width: 240, height: 240 }, 10);
            assert(plan.estimatedCostMs <= 10, "budget exceeded");
            assert(plan.ids.includes("frame"), "expected critical visible node");
            assert(!plan.ids.includes("sidebar"), "expected offscreen node to be skipped");
        },
    },
    {
        name: "ranks extensions by intent overlap",
        fn: () => {
            const ranked = (0, index_1.rankExtensions)("export design tokens to csv", [
                { id: "tokens", capabilities: ["export tokens", "sync design tokens"] },
                { id: "billing", capabilities: ["manage invoices", "export csv"], requiresAuth: true },
            ], true);
            assert(ranked[0].id === "tokens", "expected tokens extension first");
            assert(ranked[0].score >= ranked[1].score, "expected descending score");
        },
    },
    {
        name: "evaluates rollout deterministically",
        fn: () => {
            const rule = { key: "new-ui", percentage: 50, salt: "figma" };
            const a = (0, index_1.evaluateRollout)(rule, "user-1");
            const b = (0, index_1.evaluateRollout)(rule, "user-1");
            const c = (0, index_1.evaluateRollout)({ ...rule, percentage: 100 }, "user-1");
            assert(deepEqual(a, b), "expected deterministic output");
            assert(c.enabled, "expected 100% rollout to enable");
            assert(typeof a.bucket === "number" && a.bucket >= 0 && a.bucket < 100, "expected valid bucket");
        },
    },
];
let failures = 0;
for (const test of tests) {
    try {
        test.fn();
        console.log(`✓ ${test.name}`);
    }
    catch (err) {
        failures += 1;
        console.error(`✗ ${test.name}`);
        console.error(err instanceof Error ? err.message : String(err));
    }
}
console.log(`\n${tests.length - failures}/${tests.length} tests passed.`);
if (failures > 0) {
    throw new Error("Test suite failed");
}
