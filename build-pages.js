'use strict';
// Builds docs/ (the Worker's static assets): the page with the checks bundled in, so it runs the rules in the browser
// and calls /api/agent for the agent. Also writes the demo files from lib/sample.js so they never drift.
const fs = require('fs'), path = require('path');
const rd = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const wrap = (name, src, req) => 'const ' + name + '=(function(){const module={exports:{}};const exports=module.exports;' + (req || '') + src + '\n;return module.exports})();\n';
const bundle = wrap('SAMPLE', rd('lib/sample.js')) + wrap('DOMAIN', rd('lib/domain.js'), 'const require=function(){return SAMPLE};');
let html = rd('public/index.html'); if (!html.includes('/*BUNDLE*/')) throw new Error('marker missing');
html = html.replace('/*BUNDLE*/', () => bundle);
fs.mkdirSync(path.join(__dirname, 'docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'docs/index.html'), html);
fs.writeFileSync(path.join(__dirname, 'docs/.nojekyll'), '');
const cf = path.join(__dirname, 'docs/config.js');
if (!fs.existsSync(cf)) fs.writeFileSync(cf, '// Set apiBase to a deployed backend if this page is hosted elsewhere. Leave it empty when the Worker serves this page.\nwindow.APP_CONFIG = { apiBase: "" };\n');
const S = require('./lib/sample'); fs.mkdirSync(path.join(__dirname, 'demo'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'demo/systems.csv'), S.SYSTEMS); fs.writeFileSync(path.join(__dirname, 'demo/crm-sample.csv'), S.SAMPLE_ROWS);
fs.writeFileSync(path.join(__dirname, 'demo/crm-counts.csv'), S.COUNTS); fs.writeFileSync(path.join(__dirname, 'demo/kickoff-notes.txt'), S.NOTES);
console.log('built docs/index.html (' + Math.round(html.length / 1024) + ' KB) and demo/');
