// API de Conversões da Meta: manda InitiateCheckout e Purchase pelo servidor.
// Usa o mesmo event_id do pixel do navegador (ic-CODIGO, pc-CODIGO) para a Meta deduplicar.
// Variáveis: META_PIXEL_ID (texto), META_CAPI_TOKEN (segredo), META_TEST_CODE (opcional, só durante testes).

const API = 'https://graph.facebook.com/v26.0';

async function sha(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return undefined;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z]/g, '');

// Contexto do navegador capturado na criação da reserva (IP, navegador, cookies do pixel, página).
export function contextoDoPedido(req) {
  const cookie = req.headers.get('cookie') || '';
  const pega = (n) => (cookie.match(new RegExp('(?:^|;\\s*)' + n + '=([^;]+)')) || [])[1];
  return {
    ip: req.headers.get('cf-connecting-ip') || undefined,
    ua: req.headers.get('user-agent') || undefined,
    fbp: pega('_fbp'),
    fbc: pega('_fbc'),
    url: req.headers.get('referer') || 'https://adote.ansehi.com.br/',
  };
}

async function registrar(env, nome, codigo, status, resposta) {
  try {
    await env.DB.prepare('INSERT INTO meta_log (em, evento, codigo, status, resposta) VALUES (?,?,?,?,?)')
      .bind(Date.now(), nome, codigo || null, status, String(resposta || '').slice(0, 500)).run();
  } catch (e) { console.error('meta_log', e); }
}

export async function enviarEvento(env, nome, r, ctx) {
  if (!r) return;
  if (!env.META_CAPI_TOKEN || !env.META_PIXEL_ID) return registrar(env, nome, r.codigo, 0, 'sem META_CAPI_TOKEN ou META_PIXEL_ID');
  const partes = String(r.nome || '').trim().split(/\s+/);
  const fone = String(r.whatsapp || '').replace(/\D/g, '');
  const user_data = {
    em: [await sha(r.email)],
    ph: [await sha(fone.startsWith('55') ? fone : '55' + fone)],
    fn: [await sha(semAcento(partes[0]))],
    ln: [await sha(semAcento(partes.length > 1 ? partes[partes.length - 1] : ''))],
    country: [await sha('br')],
    external_id: [await sha(r.email)],
    client_ip_address: ctx?.ip,
    client_user_agent: ctx?.ua,
    fbp: ctx?.fbp,
    fbc: ctx?.fbc,
  };
  for (const k of Object.keys(user_data)) {
    const v = user_data[k];
    if (v === undefined || (Array.isArray(v) && v[0] === undefined)) delete user_data[k];
  }
  const evento = {
    event_name: nome,
    event_time: Math.floor(Date.now() / 1000),
    event_id: (nome === 'Purchase' ? 'pc-' : 'ic-') + r.codigo,
    action_source: 'website',
    event_source_url: ctx?.url || 'https://adote.ansehi.com.br/',
    user_data,
    custom_data: {
      currency: 'BRL',
      value: r.valor_centavos / 100,
      num_items: r.pessoas,
      content_name: r.conteudo || 'Adote uma Videira',
      content_type: 'product',
      content_ids: [r.conteudo_id || 'adote-uma-videira'],
      order_id: r.codigo,
    },
  };
  const corpo = { data: [evento] };
  if (env.META_TEST_CODE) corpo.test_event_code = env.META_TEST_CODE;
  try {
    const resp = await fetch(`${API}/${env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo),
    });
    const txt = await resp.text();
    if (!resp.ok) console.error('Meta CAPI', nome, resp.status, txt);
    if (!resp.ok) await registrar(env, nome, r.codigo, resp.status, txt);
  } catch (e) { console.error('Meta CAPI', nome, e); await registrar(env, nome, r.codigo, -1, String(e)); }
}

export async function salvarContexto(env, codigo, ctx) {
  try {
    await env.DB.prepare('INSERT OR REPLACE INTO meta_ctx (codigo, dados, criado_em) VALUES (?,?,?)').bind(codigo, JSON.stringify(ctx), Date.now()).run();
  } catch (e) { console.error('meta_ctx', e); }
}

export async function lerContexto(env, codigo) {
  try {
    const l = await env.DB.prepare('SELECT dados FROM meta_ctx WHERE codigo = ?').bind(codigo).first();
    return l ? JSON.parse(l.dados) : null;
  } catch { return null; }
}
