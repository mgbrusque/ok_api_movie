import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (!(args.length === 0 || (args.length === 1 && args[0].startsWith('--url=')) || (args.length === 2 && args[0] === '--url'))) throw new Error('Use npm run package -- --url=https://seu-site/tv');
const provided = args[0]?.startsWith('--url=') ? args[0].slice(6) : args[1];
if (args.length && !provided) throw new Error('A opção --url precisa de um endereço.');
// A custom target is useful on the same LAN. localhost would refer to the television itself.
const target = new URL(provided || 'https://miseriaflix.vercel.app/tv');
const local = /^192\.168\./.test(target.hostname) || /^10\./.test(target.hostname) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(target.hostname);
if (target.username || target.password || target.search || target.hash || target.pathname.replace(/\/$/, '') !== '/tv'
    || (target.protocol !== 'https:' && !(target.protocol === 'http:' && local))
    || ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
  throw new Error('Informe uma URL HTTPS terminada em /tv, ou o IP privado do notebook com http://IP:5000/tv.');
}
const stage = path.join(root, 'build', local ? 'local' : 'production');
const output = path.join(root, 'dist', local ? 'local' : 'production');
await mkdir(stage, { recursive: true }); await mkdir(output, { recursive: true });
for (const name of ['index.html', 'launch.js', 'appinfo.json']) await copyFile(path.join(root, 'app', name), path.join(stage, name));
await writeFile(path.join(stage, 'config.js'), `window.MISERIAFLIX_TV_URL = ${JSON.stringify(target.href)};\n`);
const svg = await readFile(path.join(root, '..', 'static', 'tv-icon.svg'));
await sharp(svg).resize(80, 80).png().toFile(path.join(stage, 'icon.png'));
await sharp(svg).resize(130, 130).png().toFile(path.join(stage, 'largeIcon.png'));
const require = createRequire(import.meta.url);
const cliPath = require.resolve('@webos-tools/cli/package.json');
const cli = JSON.parse(await readFile(cliPath, 'utf8'));
const result = spawnSync(process.execPath, [path.resolve(path.dirname(cliPath), cli.bin['ares-package']), stage, path.join(root, 'service'), '-o', output, '--no-minify'], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
await writeFile(path.join(output, 'target.txt'), `MisériaFlix TV\nDestino: ${target.href}\nO endereço precisa estar publicado antes de usar o pacote na TV.\n`);
console.log(`Destino do aplicativo: ${target.href}`);
