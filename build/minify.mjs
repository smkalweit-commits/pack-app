import { minify } from '/tmp/mini/node_modules/html-minifier-terser/src/htmlminifier.js';
import fs from 'fs';
const [,, src, dst] = process.argv;
const out = await minify(fs.readFileSync(src, 'utf8'), { collapseWhitespace: true, conservativeCollapse: true, removeComments: true, minifyCSS: true,
  minifyJS: { compress: { passes: 2 }, mangle: { toplevel: false }, format: { comments: false } } });
fs.writeFileSync(dst, out); console.log('minified', out.length);
