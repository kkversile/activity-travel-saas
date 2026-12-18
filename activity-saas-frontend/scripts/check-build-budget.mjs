import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
const root = path.resolve(import.meta.dirname, '..');
const requestedDist = process.argv[2];
const dist = requestedDist ? path.resolve(requestedDist) : path.join(root, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(dist, '.vite/manifest.json'), 'utf8'));
const entry = Object.keys(manifest).find((key) => manifest[key].isEntry);
assert(entry, 'No built entry');
const initial = new Set();
function collect(key) { if (initial.has(key)) return;initial.add(key);for (const dependency of manifest[key].imports || []) collect(dependency); }
collect(entry);
const files = [...initial].filter((key) => manifest[key].file.endsWith('.js')).map((key) => manifest[key].file);
const raw = files.reduce((sum,file)=>sum+fs.statSync(path.join(dist,file)).size,0);
const gzip = files.reduce((sum,file)=>sum+zlib.gzipSync(fs.readFileSync(path.join(dist,file))).length,0);
assert(raw < 320_000, `Initial JavaScript exceeds 320 kB: ${raw}`);
assert(gzip < 100_000, `Initial gzip JavaScript exceeds 100 kB: ${gzip}`);
assert(files.every((file)=>!/spreadsheet|ProductImportModal|ProductBuilder|Onboarding/.test(file)), 'Heavy routes were loaded in the initial entry');
// Workers can be emitted outside the Vite manifest and share the same limit.
const scripts = fs.readdirSync(dist, { recursive: true }).filter(file => /\.(?:mjs|js)$/.test(file));
const largest = scripts.reduce((max, file) => {
  const size = fs.statSync(path.join(dist, file)).size;
  assert(size < 500_000, `JavaScript chunk exceeds 500 kB: ${file} (${size} bytes)`);
  return Math.max(max, size);
}, 0);
const result = { checkedAt:new Date(),initialJavaScriptBytes:raw,initialJavaScriptGzipBytes:gzip,initialFiles:files,chunkCount:scripts.length,largestJavaScriptBytes:largest,heavyScreensDeferred:true,budget:'PASS' };
if (!requestedDist) {
  const dest = path.resolve(root, '../outputs/release-readiness-20261119');
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'frontend-budget.json'), JSON.stringify(result, null, 2));
}
console.log(JSON.stringify(result));
