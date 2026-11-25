import { readIndexFile } from "./read-index.ts";

const path = process.argv[2] ?? "index.json";
try {
  const index = await readIndexFile(path);
  const releases = [...index.plugins.values()].reduce((n, p) => n + p.releases.length, 0);
  console.log(`${path} is valid: ${index.plugins.size} plugins, ${releases} releases`);
} catch (error) {
  console.error(`::error::${(error as Error).message}`);
  process.exitCode = 1;
}
