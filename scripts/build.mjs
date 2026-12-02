import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  outfile: 'main.js',
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'eof',
  external: ['obsidian', '@codemirror/view', '@codemirror/state'],
  define: { 'process.env.NODE_ENV': '"production"' },
});
