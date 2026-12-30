import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

// Include root pages and every section except individual tag archives. Keep /tags/.
const sections = readdirSync("_site", { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== "tag")
  .map(entry => {
    if (/[\\*?{},[\]<>]/.test(entry.name)) throw new Error(`Glob characters in search path: ${entry.name}`);
    return entry.name;
  });
const glob = `{*.html,{${sections.join(",")}}/**/*.html}`;
execFileSync("pagefind", ["--site", "_site", "--glob", glob, "--force-language", "en"], { stdio: "inherit" });
