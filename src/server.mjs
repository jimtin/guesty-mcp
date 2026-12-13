import {makeProvider} from './provider.mjs';
import {createTools} from './tools.mjs';
import {serve} from './protocol.mjs';

await serve({call:createTools(makeProvider())});
