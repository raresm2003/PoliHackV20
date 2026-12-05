import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type ErrorRequestHandler } from "express";
import { createTravelMcpServer } from "./server.js";

const app = express();
const port = Number(process.env.MCP_PORT ?? 4001);

app.get("/health", (_req, res) => {
  res.json({ status: "ok", tools: 6 });
});

app.post("/mcp", express.json(), async (req, res) => {
  const server = createTravelMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.once("close", () => {
    void server.close().catch(() => console.error("[MCP] HTTP request cleanup failed."));
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch {
    console.error("[MCP] HTTP request failed.");
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal server error." } });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

app.all("/mcp", (_req, res) => {
  res.set("Allow", "POST").status(405).json({
    jsonrpc: "2.0", id: null, error: { code: -32000, message: "Method not allowed." },
  });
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
    res.status(error.status).json({ jsonrpc: "2.0", id: null, error: rpcError });
    return;
  }

  console.error("[MCP] HTTP request failed.");
  res.status(500).json({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal server error." } });
};
app.use("/mcp", handleBodyError);

const listener = app.listen(port, "0.0.0.0", () => {
  const address = listener.address();
  console.error(`[MCP] HTTP server listening on port ${address && typeof address === "object" ? address.port : port}.`);
});
