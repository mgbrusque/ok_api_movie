// Vercel's Flask integration serves public/** on the CDN. Keep the Flask local paths unchanged.
import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
await mkdir(fileURLToPath(new URL('../public/static', import.meta.url)), { recursive: true });
await cp(fileURLToPath(new URL('../static', import.meta.url)), fileURLToPath(new URL('../public/static', import.meta.url)), { recursive: true });
