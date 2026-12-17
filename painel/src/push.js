// Avisos no celular (Web Push, padrão aberto: RFC 8030, 8291 e 8292). Sem serviço pago.
// As chaves VAPID são criadas na primeira vez e ficam no banco do painel (tabela config).

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const juntar = (...partes) => {
  const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) { out.set(p, i); i += p.length; }
  return out;
};

export async function chavesVapid(env) {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'vapid'").first();
  if (r) return JSON.parse(r.valor);
  const par = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const v = { privada: await crypto.subtle.exportKey('jwk', par.privateKey), publica: b64u(await crypto.subtle.exportKey('raw', par.publicKey)) };
  await env.DB.prepare("INSERT OR IGNORE INTO config (chave, valor) VALUES ('vapid', ?)").bind(JSON.stringify(v)).run();
  return JSON.parse((await env.DB.prepare("SELECT valor FROM config WHERE chave = 'vapid'").first()).valor);
}

async function jwtVapid(v, endpoint) {
  const cab = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const corpo = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://painel.ansehi.com.br' })));
  const k = await crypto.subtle.importKey('jwk', v.privada, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(`${cab}.${corpo}`));
  return `${cab}.${corpo}.${b64u(sig)}`;
}

async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}

// Criptografia aes128gcm (RFC 8291).
export async function cifrar(p256dh, auth, texto) {
  const uaPub = deB64u(p256dh), segredo = deB64u(auth);
  const efemera = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', efemera.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const compartilhado = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, efemera.privateKey, 256));
  const ikm = await hkdf(segredo, compartilhado, juntar(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const chave = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, chave, juntar(enc.encode(texto), new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);
  return juntar(salt, rs, new Uint8Array([65]), asPub, cifrado);
}

async function enviarUm(env, v, insc, dados) {
  const corpo = await cifrar(insc.p256dh, insc.auth, JSON.stringify(dados));
  const r = await fetch(insc.endpoint, {
    method: 'POST',
    headers: { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high', authorization: `vapid t=${await jwtVapid(v, insc.endpoint)}, k=${v.publica}` },
    body: corpo,
  });
  if (r.status === 404 || r.status === 410) await env.DB.prepare('DELETE FROM push_inscricoes WHERE endpoint = ?').bind(insc.endpoint).run();
  else if (!r.ok) console.error('push', r.status, await r.text().catch(() => ''));
}

// Manda para todos os aparelhos inscritos de quem tem um dos perfis.
// Com usuarioId, manda só para os aparelhos dessa pessoa (aviso de teste).
// dados pode ser uma função (nome de quem recebe) => dados, para personalizar por pessoa.
export async function avisar(env, perfis, dados, usuarioId = null) {
  const q = perfis.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT p.*, u.nome AS usuario_nome FROM push_inscricoes p JOIN usuarios u ON u.id = p.usuario_id WHERE u.ativo = 1 AND u.perfil IN (${q}) AND (? IS NULL OR u.id = ?)`).bind(...perfis, usuarioId, usuarioId).all();
  if (!results.length) return;
  const v = await chavesVapid(env);
  await Promise.allSettled(results.map((i) => enviarUm(env, v, i, typeof dados === 'function' ? dados(i.usuario_nome) : dados)));
}
