import { pipeline } from "node:stream/promises";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import express, { type ErrorRequestHandler, type Response } from "express";
import { createTravelMcpServer } from "./server.js";

const app = express();
const port = Number(process.env.MCP_PORT ?? 4001);

function sendRpcError(res: Response, status: number, code: number, message: string): void {
  res.status(status).type("json");
  res.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code, message } }));
  res.end();
}

app.get("/health", (_req, res) => {
  res.json({ status: "ok", tools: 6 });
});

app.post("/mcp", express.json(), async (req, res) => {
  const server = createTravelMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once("close", () => {
    void server.close().catch(() => console.error("[MCP] HTTP request cleanup failed."));
  });

  try {
    await server.connect(transport);

    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const url = new URL(req.originalUrl, `${req.protocol}://${req.get("host") ?? "localhost"}`);
    const request = new Request(url, { method: req.method, headers });
    const response = await transport.handleRequest(request, { parsedBody: req.body });

    res.status(response.status);
    response.headers.forEach((value, name) => res.setHeader(name, value));
    if (response.body) {
      // Let Node frame the response stream before writing the first body chunk.
      res.flushHeaders();
      await pipeline(response.body, res);
    } else {
      res.end();
    }
  } catch {
    console.error("[MCP] HTTP request failed.");
    if (!res.headersSent) {
      sendRpcError(res, 500, -32603, "Internal server error.");
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

app.all("/mcp", (_req, res) => {
  res.set("Allow", "POST");
  sendRpcError(res, 405, -32000, "Method not allowed.");
});

const handleBodyError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (typeof error === "object" && error !== null && "status" in error
    && typeof error.status === "number" && error.status >= 400 && error.status < 500) {
    const rpcError = error.status === 400
      ? { code: -32700, message: "Invalid JSON request body." }
      : { code: -32600, message: "Invalid request body." };
    sendRpcError(res, error.status, rpcError.code, rpcError.message);
    return;
  }

  console.error("[MCP] HTTP request failed.");
  sendRpcError(res, 500, -32603, "Internal server error.");
};
app.use("/mcp", handleBodyError);

const listener = app.listen(port, "0.0.0.0", () => {
  const address = listener.address();
  console.error(`[MCP] HTTP server listening on port ${address && typeof address === "object" ? address.port : port}.`);
});
