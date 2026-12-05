import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createTravelMcpServer } from "./server.js";

await createTravelMcpServer().connect(new StdioServerTransport());
