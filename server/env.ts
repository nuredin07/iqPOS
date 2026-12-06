// Loads .env when it exists (this PC). In the cloud there is no .env: the host provides the variables.
// Imported first by index.ts, so the variables are set before the database pool is created.
import fs from "node:fs";
import path from "node:path";

const file = path.resolve(import.meta.dirname, "../.env");
if (fs.existsSync(file)) process.loadEnvFile(file);
