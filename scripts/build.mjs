import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const banner = `/*! @halcyon1902/devtools-guard v${pkg.version} | MIT License | https://github.com/halcyon1902/devtools-guard */`;

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const shared = {
    bundle: true,
    target: ['es2018'],
    charset: 'utf8',
    banner: { js: banner },
    logLevel: 'info'
};

await Promise.all([
    // Browser IIFE (readable)
    build({
        ...shared,
        entryPoints: [path.join(rootDir, 'src/browser.js')],
        outfile: path.join(distDir, 'devtools-guard.js'),
        format: 'iife',
        platform: 'browser',
        minify: false
    }),
    // Browser IIFE (minified)
    build({
        ...shared,
        entryPoints: [path.join(rootDir, 'src/browser.js')],
        outfile: path.join(distDir, 'devtools-guard.min.js'),
        format: 'iife',
        platform: 'browser',
        minify: true
    }),
    // ESM module
    build({
        ...shared,
        entryPoints: [path.join(rootDir, 'src/index.js')],
        outfile: path.join(distDir, 'devtools-guard.esm.js'),
        format: 'esm',
        platform: 'neutral',
        minify: false
    }),
    // CommonJS module
    build({
        ...shared,
        entryPoints: [path.join(rootDir, 'src/index.js')],
        outfile: path.join(distDir, 'devtools-guard.cjs'),
        format: 'cjs',
        platform: 'neutral',
        minify: false
    })
]);

console.log('Build complete: dist/devtools-guard.{js,min.js,esm.js,cjs}');
