// Copies codec .wasm files from lib/ into dist/ and next to the UMD bundle
const fs = require('fs');
const path = require('path');

const codecs = path.join('lib', 'media', 'codecs');
if (!fs.existsSync(codecs)) process.exit(0);
for (const dir of fs.readdirSync(codecs)) {
	const from = path.join(codecs, dir);
	if (!fs.statSync(from).isDirectory()) continue;
	for (const file of fs.readdirSync(from)) {
		if (!file.endsWith('.wasm')) continue;
		const distDir = path.join('dist', codecs, dir);
		fs.mkdirSync(distDir, { recursive: true });
		fs.copyFileSync(path.join(from, file), path.join(distDir, file));
		if (fs.existsSync('bundle'))
			fs.copyFileSync(path.join(from, file), path.join('bundle', file));
		console.log('copied', file);
	}
}
