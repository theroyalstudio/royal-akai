// Renders the web app's synthesised kits (js/kits.js) into WAV files for the plugin,
// so the plugin plays exactly the same sounds. Run from the repo root:
//   node plugin/tools/render-kits.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || ".");
const outDir = path.join(root, "plugin/Resources/kits");
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split("?")[0]));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  const type = p.endsWith(".js") || p.endsWith(".mjs") ? "text/javascript" : "text/html";
  res.writeHead(200, { "content-type": type }); fs.createReadStream(p).pipe(res);
}).listen(0);
const port = server.address().port;
fs.writeFileSync(path.join(root, "plugin/tools/_blank.html"), "<!doctype html><title>r</title>");

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://localhost:${port}/plugin/tools/_blank.html`);
const kits = await page.evaluate(async () => {
  const { KITS, renderKit } = await import("/js/kits.js");
  const wav = (b) => {
    // 24-bit PCM
    const n = b.length, ch = b.numberOfChannels, sr = b.sampleRate, B = 3;
    const buf = new ArrayBuffer(44 + n * ch * B), v = new DataView(buf);
    const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    s(0, "RIFF"); v.setUint32(4, 36 + n * ch * B, true); s(8, "WAVE"); s(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true);
    v.setUint32(28, sr * ch * B, true); v.setUint16(32, ch * B, true); v.setUint16(34, 24, true); s(36, "data"); v.setUint32(40, n * ch * B, true);
    const d = [...Array(ch)].map((_, c) => b.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, d[c][i]));
      let q = Math.round(x < 0 ? x * 0x800000 : x * 0x7fffff);
      if (q < 0) q += 0x1000000;
      v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); o += 3;
    }
    let str = ""; const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 0x8000) str += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(str);
  };
  const out = [];
  for (const k of KITS) {
    const bufs = await renderKit(k);
    out.push({ id: k.id, name: k.name, group: k.group || "", pads: k.pads.map((p, i) => ({ name: p.name, choke: p.choke ?? 0, wav: wav(bufs[i]) })) });
  }
  return out;
});
await browser.close(); server.close();
fs.unlinkSync(path.join(root, "plugin/tools/_blank.html"));

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const index = [];
kits.forEach((k, ki) => {
  const pads = k.pads.map((p, pi) => {
    const file = `k${String(ki).padStart(2, "0")}_p${pi}.wav`;
    fs.writeFileSync(path.join(outDir, file), Buffer.from(p.wav, "base64"));
    return { name: p.name, choke: p.choke, file };
  });
  index.push({ id: k.id, name: k.name, group: k.group, pads });
});
fs.writeFileSync(path.join(outDir, "kits.json"), JSON.stringify(index, null, 1));
console.log(`${kits.length} kits written to ${outDir}`);
