/**
 * Configuration management for Tail MCP extension
 */

import { ServerMessageRequest } from "@tail-browser-mcp/common/server-messages";
import { normalizeBrowserId } from "@tail-browser-mcp/common/handshake-messages";
import { DEFAULT_WS_URL } from "@tail-browser-mcp/common/ws-endpoints";
const AUDIT_LOG_SIZE_LIMIT = 100; // Maximum number of audit log entries to keep

// Define all available tools with their IDs and descriptions
export interface ToolInfo {
  id: string;
  name: string;
  description: string;
}

export const AVAILABLE_TOOLS: ToolInfo[] = [
  {
    id: "open-browser-tab",
    name: "Open Browser Tab",
    description: "Allows the MCP server to open new browser tabs"
  },
  {
    id: "close-browser-tabs",
    name: "Close Browser Tabs",
    description: "Allows the MCP server to close browser tabs"
  },
  {
    id: "get-list-of-open-tabs",
    name: "Get List of Open Tabs",
    description: "Allows the MCP server to get a list of all open tabs"
  },
  {
    id: "get-recent-browser-history",
    name: "Get Recent Browser History",
    description: "Allows the MCP server to access your recent browsing history"
  },
  {
    id: "get-tab-web-content",
    name: "Get Tab Web Content",
    description: "Allows the MCP server to read the content of web pages"
  },
  {
    id: "reorder-browser-tabs",
    name: "Reorder/Group Browser Tabs",
    description: "Allows the MCP server to reorder/group your browser tabs"
  },
  {
    id: "find-highlight-in-browser-tab",
    name: "Find and Highlight in Browser Tab",
    description: "Allows the MCP server to search for and highlight text in web pages"
  },
  {
    id: "evaluate-script-in-tab",
    name: "Evaluate Script in Tab",
    description: "Allows the MCP server to run JavaScript functions in web pages"
  },
  {
    id: "query-dom-in-tab",
    name: "Query DOM in Tab",
    description: "Allows the MCP server to query DOM elements (text, HTML, element lists)"
  },
  {
    id: "get-console-messages-in-tab",
    name: "Get Console Messages in Tab",
    description: "Allows the MCP server to read console.log/info/warn/error/debug output from web pages"
  },
  {
    id: "scroll-to-element-in-tab",
    name: "Scroll to Element in Tab",
    description: "Allows the MCP server to scroll a web page to bring a CSS selector's element into view"
  },
  {
    id: "capture-screenshot-in-tab",
    name: "Capture Screenshot in Tab",
    description: "Allows the MCP server to take screenshots of web pages, optionally cropped to an element (requires granting the 'access data for all websites' permission when first used)"
  },
  {
    id: "set-viewport-size-in-tab",
    name: "Set Viewport Size in Tab",
    description: "Allows the MCP server to resize a tab's browser window to approximate a given viewport size, for testing responsive layouts"
  }
];

// Map command names to tool IDs
export const COMMAND_TO_TOOL_ID: Record<ServerMessageRequest["cmd"], string> = {
  "open-tab": "open-browser-tab",
  "close-tabs": "close-browser-tabs",
  "get-tab-list": "get-list-of-open-tabs",
  "get-browser-recent-history": "get-recent-browser-history",
  "get-tab-content": "get-tab-web-content",
  "reorder-tabs": "reorder-browser-tabs",
  "find-highlight": "find-highlight-in-browser-tab",
  "group-tabs": "reorder-browser-tabs",
  "evaluate-script": "evaluate-script-in-tab",
  "evaluate-script-cdp": "evaluate-script-in-tab-cdp",
  "query-dom": "query-dom-in-tab",
  "get-console-messages": "get-console-messages-in-tab",
  "scroll-to-element": "scroll-to-element-in-tab",
  "capture-screenshot": "capture-screenshot-in-tab",
  "set-viewport-size": "set-viewport-size-in-tab",
};


// Storage schema for tool settings
export interface ToolSettings {
  [toolId: string]: boolean;
}

// Audit log entry interface
export interface AuditLogEntry {
  toolId: string;
  command: string;
  timestamp: number;
  url?: string;
}

// Extended config interface
export interface ExtensionConfig {
  browserId?: string;
  label?: string;
  toolSettings?: ToolSettings;
  domainDenyList?: string[];
  wsUrls?: string[];
  auditLog?: AuditLogEntry[];
}

function generateBrowserId(): string {
  return `browser-${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Gets the default tool settings (all enabled)
 */
export function getDefaultToolSettings(): ToolSettings {
  const settings: ToolSettings = {};
  AVAILABLE_TOOLS.forEach(tool => {
    settings[tool.id] = true;
  });
  return settings;
}

function stripLegacyFields(config: Record<string, unknown>): boolean {
  let dirty = false;
  for (const key of ["secret", "ports"] as const) {
    if (key in config) {
      delete config[key];
      dirty = true;
    }
  }
  return dirty;
}

/**
 * Gets the extension configuration from storage
 * @returns A Promise that resolves with the extension configuration
 */
export async function getConfig(): Promise<ExtensionConfig> {
  const configObj = await browser.storage.local.get("config");
  const stored = (configObj.config ?? {}) as Record<string, unknown>;
  const config = stored as ExtensionConfig;

  let dirty = stripLegacyFields(stored);

  config.toolSettings = {
    ...getDefaultToolSettings(),
    ...config.toolSettings,
  };

  if (!config.wsUrls?.length) {
    config.wsUrls = [DEFAULT_WS_URL];
    dirty = true;
  }

  if (!config.browserId) {
    config.browserId = generateBrowserId();
    dirty = true;
  }

  if (dirty) {
    await saveConfig(config);
  }

  return config;
}

/**
 * Saves the extension configuration to storage
 * @param config The configuration to save
 * @returns A Promise that resolves when the configuration is saved
 */
export async function saveConfig(config: ExtensionConfig): Promise<void> {
  await browser.storage.local.set({ config });
}

export async function getBrowserId(): Promise<string> {
  const config = await getConfig();
  return config.browserId!;
}

export async function getBrowserLabel(): Promise<string | undefined> {
  const config = await getConfig();
  return config.label;
}

export async function setBrowserIdentity(
  browserId: string,
  label?: string
): Promise<void> {
  const normalizedId = normalizeBrowserId(browserId);
  const config = await getConfig();
  config.browserId = normalizedId;
  config.label = label?.trim() || undefined;
  await saveConfig(config);
}

/**
 * Checks if a tool is enabled
 * @param toolId The ID of the tool to check
 * @returns A Promise that resolves with true if the tool is enabled, false otherwise
 */
export async function isToolEnabled(toolId: string): Promise<boolean> {
  const config = await getConfig();
  // Default to true if not explicitly set to false
  return config.toolSettings?.[toolId] !== false;
}

/**
 * Checks if a command is allowed based on the tool permissions
 * @param command The command to check
 * @returns A Promise that resolves with true if the command is allowed, false otherwise
 */
export async function isCommandAllowed(command: ServerMessageRequest["cmd"]): Promise<boolean> {
  const toolId = COMMAND_TO_TOOL_ID[command];
  if (!toolId) {
    console.error(`Unknown command: ${command}`);
    return false;
  }
  return isToolEnabled(toolId);
}

/**
 * Sets the enabled status of a tool
 * @param toolId The ID of the tool to update
 * @param enabled Whether the tool should be enabled
 * @returns A Promise that resolves when the setting is saved
 */
export async function setToolEnabled(toolId: string, enabled: boolean): Promise<void> {
  const config = await getConfig();
  
  // Update the setting
  if (!config.toolSettings) {
    config.toolSettings = getDefaultToolSettings();
  }
  config.toolSettings[toolId] = enabled;
  
  // Save back to storage
  await saveConfig(config);
}

/**
 * Gets all tool settings
 * @returns A Promise that resolves with the current tool settings
 */
export async function getAllToolSettings(): Promise<ToolSettings> {
  const config = await getConfig();
  return config.toolSettings || getDefaultToolSettings();
}

/**
 * Gets the domain deny list
 * @returns A Promise that resolves with the domain deny list
 */
export async function getDomainDenyList(): Promise<string[]> {
  const config = await getConfig();
  return config.domainDenyList || [];
}

/**
 * Sets the domain deny list
 * @param domains Array of domains to deny
 * @returns A Promise that resolves when the setting is saved
 */
export async function setDomainDenyList(domains: string[]): Promise<void> {
  const config = await getConfig();
  config.domainDenyList = domains;
  await saveConfig(config);
}

/**
 * Checks if a domain is in the deny list
 * @param url The URL to check
 * @returns A Promise that resolves with true if the domain is in the deny list, false otherwise
 */
export async function isDomainInDenyList(url: string): Promise<boolean> {
  try {
    // Extract the domain from the URL
    const urlObj = new URL(url);
    const domain = urlObj.hostname;
    
    // Get the deny list
    const denyList = await getDomainDenyList();
    
    // Check if the domain is in the deny list
    return denyList.some(deniedDomain => 
      domain.toLowerCase() === deniedDomain.toLowerCase() || 
      domain.toLowerCase().endsWith(`.${deniedDomain.toLowerCase()}`)
    );
  } catch (error) {
    console.error(`Error checking domain in deny list: ${error}`);
    // If there's an error parsing the URL, return false
    return false;
  }
}

/**
 * Gets the MCP server WebSocket URL list
 */
export async function getWsUrls(): Promise<string[]> {
  const config = await getConfig();
  return config.wsUrls ?? [DEFAULT_WS_URL];
}

/**
 * Sets the MCP server WebSocket URL list
 */
export async function setWsUrls(wsUrls: string[]): Promise<void> {
  const config = await getConfig();
  config.wsUrls = wsUrls;
  await saveConfig(config);
}

/**
 * Adds an entry to the audit log
 * @param entry The audit log entry to add
 * @returns A Promise that resolves when the entry is saved
 */
export async function addAuditLogEntry(entry: AuditLogEntry): Promise<void> {
  const config = await getConfig();
  
  if (!config.auditLog) {
    config.auditLog = [];
  }
  
  // Add the new entry at the beginning
  config.auditLog.unshift(entry);
  
  // Keep only the last AUDIT_LOG_SIZE_LIMIT entries
  if (config.auditLog.length > AUDIT_LOG_SIZE_LIMIT) {
    config.auditLog = config.auditLog.slice(0, AUDIT_LOG_SIZE_LIMIT);
  }
  
  await saveConfig(config);
}

/**
 * Gets the audit log entries
 * @returns A Promise that resolves with the audit log entries
 */
export async function getAuditLog(): Promise<AuditLogEntry[]> {
  const config = await getConfig();
  return config.auditLog || [];
}

/**
 * Clears the audit log
 * @returns A Promise that resolves when the audit log is cleared
 */
export async function clearAuditLog(): Promise<void> {
  const config = await getConfig();
  config.auditLog = [];
  await saveConfig(config);
}

/**
 * Gets the tool name by tool ID
 * @param toolId The tool ID to look up
 * @returns The tool name or the tool ID if not found
 */
export function getToolNameById(toolId: string): string {
  const tool = AVAILABLE_TOOLS.find(t => t.id === toolId);
  return tool ? tool.name : toolId;
}
