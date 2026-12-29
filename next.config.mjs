import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

/** Копирует WASM Piper и ORT в public, чтобы статический сайт отдавал их сам. */
function copyVoiceRuntime() {
  const copies = [
    [
      "node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.js",
      "public/piper/piper_phonemize.js",
    ],
    [
      "node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.wasm",
      "public/piper/piper_phonemize.wasm",
    ],
    [
      "node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.data",
      "public/piper/piper_phonemize.data",
    ],
    [
      "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
      "public/ort/ort-wasm-simd-threaded.mjs",
    ],
    [
      "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
      "public/ort/ort-wasm-simd-threaded.wasm",
    ],
  ];

  for (const [from, to] of copies) {
    const src = path.join(root, from);
    const dest = path.join(root, to);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const srcStat = fs.statSync(src);
    if (fs.existsSync(dest) && fs.statSync(dest).size === srcStat.size) continue;
    fs.copyFileSync(src, dest);
  }
}

copyVoiceRuntime();

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  webpack: (config) => {
    // onnxruntime-web's ESM bundle points at itself with new URL(..., import.meta.url).
    // Next rewrites that into static/media/*.mjs and then minifies the copy as a script.
    config.module.rules.push({
      test: /[\\/]onnxruntime-web[\\/]dist[\\/].+\.mjs$/,
      parser: {
        url: false,
      },
    });
    return config;
  },
};

export default nextConfig;
