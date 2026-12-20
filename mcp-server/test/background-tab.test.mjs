import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BrowserAPI } from "../dist/browser-api.js";
import { createBrowserControlServer } from "../dist/mcp-tools.js";

const url = "https://example.com/";
const browserId = "chrome-test";

async function connect(t, supportsBackgroundTabs) {
  const api = new BrowserAPI();
  const commands = [];
  api.browsers.set(browserId, {
    browserId,
    ws: {
      readyState: 1,
      send(frame, onSend) {
        const { payload: { correlationId, ...command } } = JSON.parse(frame);
        commands.push(command);
        onSend?.();
        if (command.cmd === "open-tab" || (supportsBackgroundTabs && command.cmd === "open-background-tab")) {
          api.handleDecodedExtensionMessage({ correlationId, resource: "opened-tab-id", tabId: 42 });
        } else {
          api.handleExtensionError({ correlationId, errorMessage: "Command disabled" });
        }
      },
    },
  });
  const server = createBrowserControlServer(api);
  const client = new Client({ name: "background-tab-test", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    commands,
    open: (args = {}) => client.callTool({ name: "open-browser-tab", arguments: { browserId, url, ...args } }),
  };
}

test("an explicit background open uses a separate command; ordinary opens still work as before", async (t) => {
  const { commands, open } = await connect(t, true);
  assert.match((await open({ active: false })).content[0].text, /opened in tab id 42/);
  assert.match((await open({ active: true })).content[0].text, /opened in tab id 42/);
  assert.match((await open()).content[0].text, /opened in tab id 42/);
  assert.equal((await open({ active: "false" })).isError, true);
  assert.deepEqual(commands, [{ cmd: "open-background-tab", url }, { cmd: "open-tab", url }, { cmd: "open-tab", url }]);
});

test("a legacy browser rejecting background opens is never told to open a foreground tab instead", async (t) => {
  const { commands, open } = await connect(t, false);
  const result = await open({ active: false });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Command disabled/);
  assert.deepEqual(commands, [{ cmd: "open-background-tab", url }]);
});
