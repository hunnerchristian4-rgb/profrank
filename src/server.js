/**
 * Minimal Model Context Protocol (MCP) server over stdio.
 *
 * Implemented directly against the MCP specification's JSON-RPC 2.0,
 * newline-delimited stdio transport so the package has zero dependencies:
 * no SDK install is needed and it works fully offline apart from the
 * RateMyProfessors endpoint itself.
 *
 * Supported methods: initialize, ping, tools/list, tools/call.
 * Notifications (e.g. notifications/initialized) are accepted silently.
 */

import { createInterface } from "node:readline";
import { TOOL_DEFINITIONS, TOOL_NAMES, callTool } from "./tools.js";

export const PROTOCOL_VERSION = "2024-11-05";
export const SERVER_INFO = { name: "profrank-mcp", version: "0.1.0" };

function result(id, value) {
  return { jsonrpc: "2.0", id, result: value };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

/**
 * Handle one parsed JSON-RPC message.
 *
 * @param {object} message
 * @param {{fetchImpl?: typeof fetch, env?: Record<string,string|undefined>}} [deps]
 * @returns {Promise<object|null>} response message, or null for notifications
 */
export async function handleMessage(message, deps = {}) {
  if (!message || typeof message !== "object" || typeof message.method !== "string") {
    return rpcError(message?.id, -32600, "Invalid Request: expected a JSON-RPC method.");
  }

  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  switch (method) {
    case "initialize":
      return result(id, {
        // Echo the client's protocol version when offered; our surface
        // (tools only) is compatible across published MCP revisions.
        protocolVersion:
          typeof params?.protocolVersion === "string"
            ? params.protocolVersion
            : PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });

    case "ping":
      return result(id, {});

    case "tools/list":
      return result(id, { tools: TOOL_DEFINITIONS });

    case "tools/call": {
      const name = params?.name;
      if (typeof name !== "string" || !TOOL_NAMES.includes(name)) {
        return rpcError(
          id,
          -32602,
          `Invalid params: unknown tool "${name}". Available tools: ${TOOL_NAMES.join(", ")}.`,
        );
      }
      try {
        const output = await callTool(name, params?.arguments ?? {}, deps);
        return result(id, {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
          isError: false,
        });
      } catch (error) {
        // Per the MCP spec, tool execution failures are reported inside the
        // result with isError: true so the model can read and react to them,
        // rather than as protocol-level JSON-RPC errors.
        return result(id, {
          content: [
            { type: "text", text: error?.message || "Tool call failed." },
          ],
          isError: true,
        });
      }
    }

    default:
      if (isNotification) return null; // e.g. notifications/initialized
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/**
 * Run the server on stdio (or injected streams, for tests).
 * Reads newline-delimited JSON-RPC messages and writes one JSON response
 * per line. Diagnostics, if any, must go to stderr — stdout is the protocol.
 */
export function startServer({ input = process.stdin, output = process.stdout, ...deps } = {}) {
  // If the client disconnects mid-response, exit quietly instead of
  // crashing with an unhandled EPIPE.
  output.on?.("error", (error) => {
    if (error?.code !== "EPIPE") throw error;
  });
  const lines = createInterface({ input, crlfDelay: Infinity });
  // Serialize handling so responses go out in request order even when a
  // tool call awaits the network.
  let queue = Promise.resolve();
  lines.on("line", (line) => {
    queue = queue.then(async () => {
      const trimmed = line.trim();
      if (trimmed === "") return;
      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        output.write(`${JSON.stringify(rpcError(null, -32700, "Parse error: invalid JSON."))}\n`);
        return;
      }
      const response = await handleMessage(message, deps);
      if (response) output.write(`${JSON.stringify(response)}\n`);
    });
  });
  return lines;
}
