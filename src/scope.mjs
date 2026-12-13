import {lstatSync} from 'node:fs';

const fixtureScope = {
  accountId: null,
  properties: {
    rockingham: {label:'Rockingham fixture', q:'Rockingham', city:/rockingham/i, address:/123\s+example/i, unit:/\b7\s*[/,-]/},
    baldivis: {label:'Baldivis fixture', q:'Baldivis', city:/baldivis/i, address:/9\s+sample/i},
  },
};

const local = new URL('./scope.local.mjs', import.meta.url);
function loadScope() {
  if (process.env.NODE_ENV === 'test') return fixtureScope;
  try {
    const stat = lstatSync(local);
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.mode & 0o077) throw new Error('unsafe_scope');
  } catch (error) {
    if (error.code === 'ENOENT') return fixtureScope;
    throw error;
  }
  return import(local).then(module => module.default);
}

export const scope = await loadScope();
