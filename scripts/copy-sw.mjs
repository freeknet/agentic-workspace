// Copies the shared service worker into the app's public/ folder (run from the
// app's directory before dev and build). The copy is git-ignored: edit
// packages/shell/sw.js instead.
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

copyFileSync(fileURLToPath(new URL("../packages/shell/sw.js", import.meta.url)), "public/sw.js");
