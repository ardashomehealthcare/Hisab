/* Load the same classic scripts, in the same order as index.html. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP_SCRIPTS = ['storage', 'core', 'sheets', 'employees', 'money', 'salary', 'billing', 'records', 'init'];
export function loadAppCode() {
  return APP_SCRIPTS.map(name => fs.readFileSync(path.join(root, 'js', name + '.js'), 'utf8')).join('\n');
}
