import {readFileSync, lstatSync, constants, openSync, fstatSync, closeSync} from 'node:fs';
import {homedir} from 'node:os';
import {createHash, createDecipheriv} from 'node:crypto';
import {parseEnv} from 'node:util';

export const host = 'https://open-api.guesty.com';
const hour = 3600000;
export const idPattern = /^[a-f\d]{24}$/i;
export const requireId = value => {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error('invalid_id');
  return value;
};
const hash = data => createHash('sha256').update(data).digest();
const bound = homedir() + '/Library/Application Support/HomeStaysSorted/Guesty';
const root = homedir() + '/Developer/home-stays-sorted';
const support = homedir() + '/Library/Application Support/HomeStaysSorted/Guesty';
import {scope} from './scope.mjs';

function privateFile(file, strict = true) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid() || st.size > 1048576 ||
        (strict ? st.mode & 0o077 : st.mode & 0o022)) throw new Error('unsafe_cache');
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}
export function readCachedToken({now, directory, file, authFile, expectedAccount, broker = false}) {
  try {
    const dir = lstatSync(directory);
    if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077) throw new Error('unsafe_cache');
    const bundle = JSON.parse(privateFile(file));
    if(broker && Date.parse(bundle.accessTokenExpiresAt)<=now+60000)throw new Error('cache_expired');
    const env = parseEnv(privateFile(authFile, false));
    const client = env.GUESTY_CLIENT_ID?.trim(), secret = env.GUESTY_CLIENT_SECRET?.trim(), key = env.GUESTY_ENCRYPTION_KEY?.trim();
    if (!client || !secret || !key) throw new Error('unsafe_cache');
    const identity = hash([client,secret,expectedAccount].join(String.fromCharCode(0))).toString('hex');
    let iv,tag,ciphertext;
    if(broker) {
      if(bundle.accountId!==expectedAccount || bundle.clientFingerprint!==hash(client).toString('hex') ||
        bundle.credentialFingerprint!==hash([client,secret].join(String.fromCharCode(0))).toString('hex'))
        throw new Error('cache_identity_mismatch');
      const box=String(bundle.encryptedAccessToken??'').split(':');
      if(box.length!==4||box[0]!=='v1')throw new Error('unsafe_cache');
      [,iv,tag,ciphertext]=box;
    } else {
      if(bundle.v!==1)throw new Error('unsafe_cache');
      ({iv,tag,ciphertext}=bundle);
    }
    const nonce=Buffer.from(iv,'base64url'), authTag=Buffer.from(tag,'base64url');
    if(nonce.length!==12||authTag.length!==16)throw new Error('unsafe_cache');
    const decipher = createDecipheriv('aes-256-gcm',hash(key),nonce);
    decipher.setAuthTag(authTag);
    const decrypted=Buffer.concat([decipher.update(Buffer.from(ciphertext,'base64url')),decipher.final()]).toString('utf8');
    const value=broker?{token:decrypted,identity,expiresAt:Date.parse(bundle.accessTokenExpiresAt)}:JSON.parse(decrypted);
    const parts=String(value.token??'').split('.');
    if(parts.length!==3)throw new Error('cache_identity_mismatch');
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
    if (value.identity !== identity || claims.accountId !== expectedAccount || claims.aud !== host ||
        ![claims.cid,claims.client_id,claims.sub,claims.azp].includes(client)) throw new Error('cache_identity_mismatch');
    const expiry = Math.min(Number(value.expiresAt), Number(claims.exp) * 1000);
    if (!Number.isFinite(expiry) || expiry <= now + 60000 || expiry > now + 24 * hour) throw new Error('cache_expired');
    return {token:value.token, accountId:expectedAccount, expiresAt:expiry};
  } catch (e) {
    if (e.message === 'cache_expired') throw e;
    if (e.code === 'ENOENT') throw new Error('cache_unavailable');
    throw new Error('cache_unverified');
  }
}

export function tokenFromCache(now = Date.now()) {
  if (!scope.accountId || !idPattern.test(scope.accountId)) throw new Error('cache_unavailable');
  const options={now,directory:bound,authFile:root+'/.vercel/.env.production.current',expectedAccount:scope.accountId};
  try {
    return readCachedToken({...options,file:bound+'/codex-readonly-token.enc'});
  } catch(e) {
    if(e.message!=='cache_unavailable')throw e;
    return readCachedToken({...options,file:support+'/broker-import.json',broker:true});
  }
}

export const routes = Object.freeze({
  listings: () => '/v1/listings',
  calendar: id => '/v1/availability-pricing/api/calendar/listings/' + requireId(id),
  reservations: () => '/v1/reservations-v3/search',
  report: () => '/v1/reservations-reports/reservations/search',
  conversations: () => '/v1/communication/conversations',
  posts: id => '/v1/communication/conversations/' + requireId(id) + '/posts',
});
export async function boundedJSON(response, limit = 2_000_000) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('response_too_large_or_missing');
  }
  const rdr = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal:true});
  let total = 0, raw = '';
  try {
    while (true) {
      const item = await rdr.read();
      if (item.done) break;
      total += item.value.length;
      if (total > limit) { await rdr.cancel(); throw new Error('response_too_large_or_missing'); }
      raw += decoder.decode(item.value, {stream:true});
    }
    return JSON.parse(raw + decoder.decode());
  } finally { rdr.releaseLock(); }
}

export function makeProvider({auth = tokenFromCache, fetcher = fetch, clock = Date.now, pause = ms=>new Promise(r=>setTimeout(r,ms))} = {}) {
  let next = 0, attempts = [], blocked = 0;
  return {
    account: () => auth().accountId,
    status: () => { try { return {status:'cached', expiresAt:new Date(auth().expiresAt).toISOString()}; } catch(e) { return {status:e.message}; } },
    async read(which, id, query) {
      if (!Object.hasOwn(routes, which)) throw new Error('read_not_supported');
      const path = routes[which](id);
      if (blocked>clock()) throw new Error('read_budget_wait');
      if (next>clock()) await pause(next-clock());
      const now = clock();
      attempts = attempts.filter(t => t > now-hour);
      if (now < Math.max(next, blocked) || attempts.length >= 120 || attempts.filter(t=>t>now-60000).length>=16) throw new Error('read_budget_wait');
      const cached = auth();
      if (cached.expiresAt <= now + 60000) throw new Error('cache_expired');
      const url = new URL(path, host);
      url.search = new URLSearchParams(query).toString();
      next = now + 875;
      attempts.push(now);
      let response;
      try {
        response = await fetcher(url, {method:'GET', redirect:'error', signal:AbortSignal.timeout(12000),
          headers:{Accept:'application/json', Authorization:'Bearer '+cached.token}});
      } catch { throw new Error('provider_unavailable'); }
      if (response.status === 429) {
        const retry = response.headers.get('retry-after') || '';
        const sec = /^\d+$/.test(retry) ? Number(retry) : (Date.parse(retry)-now)/1000;
        blocked = now + (Number.isFinite(sec) ? Math.max(1,sec) : 60) * 1000;
      }
      if (!response.ok) { await response.body?.cancel(); throw new Error('provider_http_'+response.status); }
      try { return await boundedJSON(response); } catch(e) {
        if (e.message === 'response_too_large_or_missing') throw e;
        throw new Error('provider_shape_unsupported');
      }
    },
  };
}
