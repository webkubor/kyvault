import { copyFileSync, mkdirSync, rmSync } from "node:fs";
const root = new URL("./public/", import.meta.url);
rmSync(root, { recursive: true, force: true });
for (const path of [
  "index.html",
  "en/index.html",
  "styles.css",
  "tour.js",
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "assets/ky-logo.png",
  ...["vault", "github", "history", "private", "agents", "palette"].map(
    (name) => "assets/tour/" + name + ".png",
  ),
]) {
  const output = new URL(path, root);
  mkdirSync(new URL(".", output), { recursive: true });
  copyFileSync(new URL("../docs/" + path, import.meta.url), output);
}
