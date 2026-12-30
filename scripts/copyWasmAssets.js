'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Stamp package version into built VP6Wasm.js
const vp6Js = path.join(root, 'dist', 'lib', 'media', 'codecs', 'vp6', 'VP6Wasm.js');
if (fs.existsSync(vp6Js)) {
	const src = fs.readFileSync(vp6Js, 'utf8').replace(/__PLAYERGLOBAL_VERSION__/g, pkg.version);
	fs.writeFileSync(vp6Js, src, 'utf8');
}

// Copy vp6.wasm into dist/ and bundle/
const wasmSrc = path.join(root, 'lib', 'media', 'codecs', 'vp6', 'vp6.wasm');
const targets = [
	path.join(root, 'dist', 'lib', 'media', 'codecs', 'vp6', 'vp6.wasm'),
	path.join(root, 'bundle', 'vp6.wasm'),
];
for (let i = 0; i < targets.length; i++) {
	fs.mkdirSync(path.dirname(targets[i]), { recursive: true });
	fs.copyFileSync(wasmSrc, targets[i]);
}
