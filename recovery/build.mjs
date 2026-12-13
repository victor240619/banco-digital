import { mkdirSync, copyFileSync, cpSync } from 'node:fs';
mkdirSync('dist/server', {recursive:true});
mkdirSync('dist/.openai', {recursive:true});
copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
copyFileSync('accounts.mjs', 'dist/server/index.js');
cpSync('drizzle', 'dist/drizzle', {recursive:true});
