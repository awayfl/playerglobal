'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const codecs = path.join(root, 'lib', 'media', 'codecs');
const distCodecs = path.join(root, 'dist', 'lib', 'media', 'codecs');

// Stamp package version into a built JS file
function stamp(p) {
	if (!fs.existsSync(p)) return;
	const src = fs.readFileSync(p, 'utf8');
	if (src.indexOf('__PLAYERGLOBAL_VERSION__') >= 0)
		fs.writeFileSync(p, src.replace(/__PLAYERGLOBAL_VERSION__/g, pkg.version), 'utf8');
}

if (fs.existsSync(distCodecs))
	stamp(path.join(distCodecs, 'WasmCodec.js'));

if (fs.existsSync(codecs)) {
	for (const dir of fs.readdirSync(codecs)) {
		const from = path.join(codecs, dir);
		if (!fs.statSync(from).isDirectory()) continue;

		const distDir = path.join(distCodecs, dir);
		if (fs.existsSync(distDir)) {
			for (const file of fs.readdirSync(distDir))
				if (file.endsWith('.js')) stamp(path.join(distDir, file));
		}

		// Copy codecs/*/*.wasm into dist/ and bundle/
		for (const file of fs.readdirSync(from)) {
			if (!file.endsWith('.wasm')) continue;
			const targets = [path.join(distDir, file), path.join(root, 'bundle', file)];
			for (let i = 0; i < targets.length; i++) {
				fs.mkdirSync(path.dirname(targets[i]), { recursive: true });
				fs.copyFileSync(path.join(from, file), targets[i]);
			}
			console.log('copied', file);
		}
	}
}
