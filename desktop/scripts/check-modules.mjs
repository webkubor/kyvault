// Parse every UI module as a real ES module.
// `node --check file.js` treats the file as CommonJS and silently accepts
// module-only syntax, so it cannot catch a stray brace in a .js module.
import { readdir, readFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ui = fileURLToPath(new URL("../ui/", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "ky-modules-"));
const files = (await readdir(ui)).filter((f) => f.endsWith(".js"));
let failed = 0;

for (const file of files) {
  const target = join(dir, file.replace(/\.js$/, ".mjs"));
  await writeFile(target, await readFile(join(ui, file), "utf8"));
  try {
    await run(process.execPath, ["--check", target]);
    console.log(`ok   ${file}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${file}\n${err.stderr}`);
  }
}
if (failed) {
  console.error(`${failed} module(s) failed to parse`);
  process.exit(1);
}
console.log(`${files.length} module(s) parsed`);

// The shipped notes are local and visible before any network request completes.
const shell = await readFile(join(ui, 'index.html'), 'utf8');
const notesVersion = shell.match(/<strong id="about-version">v([^<]+)<\/strong>/)?.[1];
const pkg = JSON.parse(await readFile(join(ui, '../package.json'), 'utf8'));
const config = JSON.parse(await readFile(join(ui, '../src-tauri/tauri.conf.json'), 'utf8'));
const manifest = await readFile(join(ui, '../src-tauri/Cargo.toml'), 'utf8');
const crateVersion = manifest.split('[package]')[1]?.split('\n[')[0]?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
if (![pkg.version, config.version, crateVersion].every(version => version && version === notesVersion)) {
  throw new Error('Update the bundled release notes to match the desktop package, Tauri and Rust versions.');
}
console.log('Bundled release notes match desktop v' + notesVersion);

// A token that no stylesheet defines keeps its dark fallback, so the light theme
// lost every command palette label. Component sheets must only use defined tokens.
const sheets = (await readdir(ui)).filter((f) => f.endsWith(".css"));
const sheetText = await Promise.all(sheets.map((f) => readFile(join(ui, f), "utf8")));
const defined = new Set(sheetText.flatMap((text) => [...text.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])));
const missing = sheets.flatMap((file, i) => (file === "styles.css" ? [] :
  [...new Set([...sheetText[i].matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))]
    .filter((token) => !defined.has(token)).map((token) => `${file}: ${token}`)));
if (missing.length) {
  throw new Error(`No stylesheet defines these design tokens: ${missing.join(", ")}`);
}
console.log(`${sheets.length} stylesheets only use defined design tokens`);

// Mocked UI tests bypass Tauri's window permissions.
const source = (path) => readFile(join(ui, "..", path), "utf8");
const [agents, build, handler, mainWindow, lookupWindow] = await Promise.all([
  "ui/agents.js", "src-tauri/build.rs", "src-tauri/src/main.rs",
  "src-tauri/capabilities/default.json", "src-tauri/capabilities/lookup.json"
].map(source));
const main = JSON.parse(mainWindow);
const lookup = JSON.parse(lookupWindow);
const commands = [...agents.matchAll(/invoke\(\s*['"](agent_access_\w+)['"]/g)].map(m => m[1]);
if (!commands.includes("agent_access_overview")) throw new Error("Agent overview not found");
for (const name of new Set(commands)) {
  const permission = "allow-" + name.replaceAll("_", "-");
  if (!build.includes('"' + name + '"') || !handler.includes("agent_access::" + name)
      || main.windows.join() !== "main" || !main.permissions.includes(permission)
      || lookup.permissions.includes(permission)) {
    throw new Error("Check main-window permission for " + name);
  }
}
