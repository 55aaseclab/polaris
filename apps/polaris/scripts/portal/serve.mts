// Dedicated long-running portal service entrypoint. portalCommand returns
// after the server starts; a service container needs the process to stay
// alive, so this entrypoint pins the event loop to the listening server.
import { portalCommand } from "../cli/commands/portal.ts";

const port = process.env.PORT ? Number(process.env.PORT) : 8787;
const host = process.env.HOST?.trim() || "127.0.0.1";
await portalCommand(String(port), host);
const keepAlive = setInterval(() => {}, 60_000);
keepAlive.unref?.();
process.on("SIGTERM", () => process.exit(0));
