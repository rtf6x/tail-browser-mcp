import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const options = { bundle: true, write: false, platform: "node", format: "esm", logLevel: "silent" };
async function load(entry) {
  const entryPoints = [fileURLToPath(new URL(`../${entry}`, import.meta.url))];
  const { outputFiles: [bundle] } = await build({ ...options, entryPoints });
  const source = `${bundle.text}\n//# sourceURL=${entry}`;
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
}

const calls = { create: [], group: [], update: [], getContexts: [], offscreen: [] };
const config = { browserId: "chrome-test", wsUrls: ["ws://127.0.0.1:18789"], toolSettings: {}, domainDenyList: ["blocked.example"] };
const runtime = { ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" } };
globalThis.chrome = {
  runtime,
  offscreen: {
    Reason: { WORKERS: "WORKERS" },
    async createDocument(options) { calls.offscreen.push(options); },
  },
  storage: { local: { async get() { return { config }; }, async set() {} } },
  tabs: {
    onRemoved: { addListener() {} },
    async create(options) { calls.create.push(options); return { id: 42 }; },
    async group(options) { calls.group.push(options); return 9; },
  },
  tabGroups: {
    async update(id, options) {
      const group = { id, ...options };
      calls.update.push(group);
      return group;
    },
  },
};
const [{ MessageHandler }, { ensureOffscreenDocument }] = await Promise.all([
  load("message-handler.ts"), load("ensure-offscreen.ts"),
]);
const replies = [];
const handler = new MessageHandler({ async sendResourceToServer(reply) { replies.push(reply); } });

test("background opens share the domain and tool gates without activating the tab", async () => {
  const url = "https://allowed.example/";
  const request = { cmd: "open-background-tab", correlationId: "test", url };
  await assert.rejects(handler.handleDecodedMessage({ ...request, url: "https://sub.blocked.example/" }), /deny list/);
  config.toolSettings["open-browser-tab"] = false;
  await assert.rejects(handler.handleDecodedMessage(request), /disabled/);
  assert.deepEqual(calls.create, []);
  assert.deepEqual(replies, []);

  config.toolSettings["open-browser-tab"] = true;
  await handler.handleDecodedMessage(request);
  await handler.handleDecodedMessage({ cmd: "open-tab", correlationId: "legacy", url });
  assert.deepEqual(calls.create, [{ url, active: false }, { url }]);
  assert.deepEqual(replies, [
    { resource: "opened-tab-id", correlationId: "test", tabId: 42 },
    { resource: "opened-tab-id", correlationId: "legacy", tabId: 42 },
  ]);
});

test("an invalid group color does not move any tabs into a group", async () => {
  const request = { cmd: "group-tabs", correlationId: "group", tabIds: [1, 2], isCollapsed: true, groupTitle: "Example" };
  await assert.rejects(handler.handleDecodedMessage({ ...request, groupColor: "invalid" }), /Invalid tab group color/);
  assert.deepEqual(calls.group, []);
  await handler.handleDecodedMessage({ ...request, groupColor: "cyan" });
  assert.deepEqual(calls.group, [{ tabIds: [1, 2] }]);
  assert.deepEqual(calls.update, [{ id: 9, collapsed: true, color: "cyan", title: "Example" }]);
  assert.deepEqual(replies.at(-1), { resource: "new-tab-group", correlationId: "group", groupId: 9 });
});

test("offscreen setup creates the document once and reuses it when Chrome reports it", async () => {
  await ensureOffscreenDocument();
  runtime.getContexts = async (filter) => {
    calls.getContexts.push(filter);
    return [{}, { documentUrl: "chrome-extension://chrome-test/offscreen.html" }];
  };
  await ensureOffscreenDocument();
  assert.deepEqual(calls.getContexts, [{ contextTypes: ["OFFSCREEN_DOCUMENT"] }]);
  assert.equal(calls.offscreen.length, 1);
  assert.equal(calls.offscreen[0].url, "offscreen.html");
  assert.deepEqual(calls.offscreen[0].reasons, ["WORKERS"]);
});
