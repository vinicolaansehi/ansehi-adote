// Servidor do Adote uma Videira ANSEHI (Cloudflare Worker + D1).
// Rotas públicas: /api/videiras, /api/pedidos, /api/pagamentos, /api/webhooks/mercadopago
// Painel da equipe: /painel (senha em PAINEL_SENHA)

import {
  PLANOS, VISITA, PARCELAS_MAX, RESERVA_MINUTOS, PIX_MINUTOS, LINK_HORAS, UVA_NOME,
  TETO_CUPOM_ADOTE, DESCONTOS_ADOTE, normalizarCupom, comDesconto,
  lerChave, idPlaca, videirasDoPlano, cpfValido, emailValido, whatsappValido, gerarCodigo, reais,
} from './regras.js';
import { paginaPainel } from './painel.js';
import { contextoDoPedido, enviarEvento, salvarContexto, lerContexto } from './meta.js';

const json = (dados, status = 200, extra = {}) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const VISITA_URL = 'https://visita.ansehi.com.br';
const modoTeste = (env) => env.MODO_TESTE === '1' || !env.MP_ACCESS_TOKEN;
const limpar = (s, max = 120) => String(s ?? '').trim().slice(0, max);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === '/api/videiras' && req.method === 'GET') return await indisponiveis(env);
      if (p.startsWith('/api/desconto/') && req.method === 'GET') return await verDesconto(p.split('/')[3], env);
      if (p === '/api/pedidos' && req.method === 'POST') return await criarPedido(req, env, ctx);
      if (/^\/api\/pedidos\/[^/]+\/link$/.test(p) && req.method === 'GET') return await detalheLink(p.split('/')[3], env);
      if (p.startsWith('/api/pedidos/') && req.method === 'GET') return await statusPedido(p.split('/')[3], env);
      if (p === '/api/pagamentos' && req.method === 'POST') return await pagar(req, env, ctx);
      if (p === '/api/teste/aprovar' && req.method === 'POST') return await aprovarTeste(req, env, ctx);
      if (p === '/api/webhooks/mercadopago' && req.method === 'POST') return await webhookMP(req, env, ctx);
      if (p === '/painel' || p.startsWith('/painel/') || p.startsWith('/api/painel')) return await painel(req, env, ctx, url);
      if (p.startsWith('/api/')) return erro('Rota não encontrada', 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.error(e);
      return erro('Erro interno. Tente de novo em instantes.', 500);
    }
  },
};

// ---------- Mapa ----------

// Lista as videiras que não podem ser escolhidas, sem dizer se estão apadrinhadas, reservadas ou em pagamento.
async function indisponiveis(env) {
  const { results } = await env.DB.prepare(
    `SELECT chave FROM videiras WHERE situacao != 'pendente' OR expira_em > ?`).bind(Date.now()).all();
  return json({ indisponiveis: results.map((r) => r.chave), modoTeste: modoTeste(env), mpPublicKey: env.MP_PUBLIC_KEY || null },
    200, { 'cache-control': 'no-store' });
}

// ---------- Pedido ----------

// Valida os dados e segura as videiras. origem 'site' (o cliente no site, 20 minutos) ou 'ket' (link de venda do painel, 24 horas).
async function gravarPedido(env, b, origem) {
  const plano = limpar(b.plano, 3), cf = limpar(b.cf, 30), alv = b.alv ? limpar(b.alv, 30) : null;
  const falha = videirasDoPlano(plano, cf, alv);
  if (falha) return { erro: falha };
  const forma = b.forma === 'pix' ? 'pix' : 'cartao';
  const placa_nome = limpar(b.placa_nome, 36), placa_frase = limpar(b.placa_frase, 80);
  const placa2_nome = alv ? limpar(b.placa2_nome, 36) : null, placa2_frase = alv ? limpar(b.placa2_frase, 80) : null;
  const placa_data = /^\d{4}-\d{2}-\d{2}$/.test(b.placa_data || '') ? b.placa_data : null;
  const presente = b.presente ? 1 : 0, mensagem = presente ? limpar(b.mensagem, 240) : null;
  const nome = limpar(b.nome), email = limpar(b.email).toLowerCase();
  const whatsapp = limpar(b.whatsapp, 20).replace(/\D/g, ''), cpf = limpar(b.cpf, 14).replace(/\D/g, '');
  if (placa_nome.length < 2) return { erro: 'Informe o nome que vai na placa.' };
  if (alv && placa2_nome.length < 2) return { erro: 'Informe o nome que vai na placa da Alvarinho.' };
  if (nome.length < 3) return { erro: 'Informe o nome completo.' };
  if (!emailValido(email)) return { erro: 'Informe um e-mail válido.' };
  if (!whatsappValido(whatsapp)) return { erro: 'Informe um WhatsApp válido, com DDD.' };
  if (!cpfValido(cpf)) return { erro: 'CPF inválido. Confira os números.' };
  if (origem === 'site' && b.conferi !== true) return { erro: 'Confirme a grafia da placa.' };
  if (origem === 'site' && b.imagem !== true) return { erro: 'Para concluir, é preciso aceitar o uso de imagem.' };

  // CPF_TESTE (opcional, na Cloudflare): compra de conferência de R$ 1,00 para esse CPF. Apagar depois do teste.
  const teste = env.CPF_TESTE && cpf === String(env.CPF_TESTE).replace(/\D/g, '');
  // Cupom de embaixador (só no site). Os cupons ficam no banco do site de visitas.
  let emb = null;
  if (origem === 'site' && b.desconto) { emb = await lerDesconto(env, b.desconto); if (!emb) return { erro: 'Cupom não encontrado. Confira o código ou continue sem cupom.' }; }
  const valor = teste ? 100 : emb ? comDesconto(PLANOS[plano].centavos, emb.desc_adote) : PLANOS[plano].centavos;
  const codigo = gerarCodigo();
  const agora = Date.now(), expira = agora + (origem === 'ket' ? LINK_HORAS * 3600e3 : RESERVA_MINUTOS * 60e3);
  const chaves = [cf, alv].filter(Boolean);
  // Segura as videiras e grava o pedido numa única transação: se alguém pegou a videira, nada é gravado.
  const db = env.DB;
  const passos = [];
  for (const k of chaves) passos.push(db.prepare(`DELETE FROM videiras WHERE chave = ? AND situacao = 'pendente' AND expira_em <= ?`).bind(k, agora));
  for (const k of chaves) passos.push(db.prepare(`INSERT INTO videiras (chave, situacao, codigo, expira_em, atualizado_em) VALUES (?, 'pendente', ?, ?, ?)`).bind(k, codigo, expira, agora));
  passos.push(db.prepare(
    `INSERT INTO pedidos (codigo, plano, cf, alv, presente, placa_nome, placa_frase, placa2_nome, placa2_frase, placa_data, mensagem, nome, cpf, email, whatsapp,
       valor_centavos, forma, status, imagem_ok, origem, expira_em, criado_em, atualizado_em, cupom_emb, embaixador_id, desconto_pct, comissao_pct)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pendente',?,?,?,?,?,?,?,?,?)`)
    .bind(codigo, plano, cf, alv, presente, placa_nome, placa_frase, placa2_nome, placa2_frase, placa_data, mensagem, nome, cpf, email, whatsapp, valor, forma,
      origem === 'site' ? 1 : 0, origem, expira, agora, agora,
      emb ? emb.codigo : null, emb ? emb.embaixador_id : null, emb ? emb.desc_adote : null, emb ? TETO_CUPOM_ADOTE - emb.desc_adote : null));
  try {
    await db.batch(passos);
  } catch (e) {
    if (String(e).includes('UNIQUE')) return { erro: 'Essa videira acabou de ser escolhida por outra pessoa. Escolha outra no mapa.', status: 409 };
    throw e;
  }
  return { codigo, plano, nome, email, whatsapp, alv, valor, expira };
}

async function lerDesconto(env, codigo) {
  const c = normalizarCupom(codigo);
  if (!c || !env.VISITA_DB) return null;
  const r = await env.VISITA_DB.prepare(
    `SELECT e.embaixador_id, e.nome, e.desc_adote FROM cupons_emb c
     JOIN embaixadores_cupom e ON e.embaixador_id = c.embaixador_id WHERE c.codigo = ? AND e.ativo = 1`).bind(c).first();
  if (!r) return null;
  return { ...r, codigo: c, desc_adote: DESCONTOS_ADOTE.includes(r.desc_adote) ? r.desc_adote : DESCONTOS_ADOTE[0] };
}

async function verDesconto(codigo, env) {
  const e = await lerDesconto(env, decodeURIComponent(codigo || ''));
  if (!e) return erro('Cupom não encontrado.', 404);
  return json({ codigo: e.codigo, desconto: e.desc_adote, embaixador: e.nome }, 200, { 'cache-control': 'no-store' });
}

async function criarPedido(req, env, ctx) {
  const b = await req.json().catch(() => null);
  if (!b) return erro('Dados inválidos.');
  const g = await gravarPedido(env, b, 'site');
  if (g.erro) return erro(g.erro, g.status || 400);
  const mctx = contextoDoPedido(req);
  ctx.waitUntil(salvarContexto(env, g.codigo, mctx).then(() => !modoTeste(env) &&
    enviarEvento(env, 'InitiateCheckout', evento({ ...g, valor_centavos: g.valor }), mctx)));
  return json({ codigo: g.codigo, total: g.valor, expiraEm: g.expira, modoTeste: modoTeste(env), mpPublicKey: env.MP_PUBLIC_KEY || null });
}

// Página de pagamento do link de venda: o que o cliente precisa ver para pagar (sem CPF nem contato).
async function detalheLink(codigo, env) {
  const r = await buscar(env, limpar(codigo, 20));
  if (!r) return erro('Link não encontrado.', 404);
  const expirado = r.status === 'pendente' && r.expira_em <= Date.now();
  return json({ codigo: r.codigo, status: expirado ? 'expirado' : r.status, plano: r.plano, cf: r.cf, alv: r.alv, cf_id: idPlaca(r.cf), alv_id: r.alv ? idPlaca(r.alv) : '',
    placa_nome: r.placa_nome, placa_frase: r.placa_frase, placa2_nome: r.placa2_nome, placa2_frase: r.placa2_frase, placa_data: r.placa_data, presente: !!r.presente, primeiro_nome: String(r.nome || '').split(' ')[0],
    total: r.valor_centavos, expiraEm: r.expira_em, imagem_ok: !!r.imagem_ok, modoTeste: modoTeste(env), mpPublicKey: env.MP_PUBLIC_KEY || null },
    200, { 'cache-control': 'no-store' });
}

// Dados que a API de Conversões usa (mesmo formato do site de visitas).
function evento(r) {
  return { ...r, pessoas: r.alv ? 2 : 1, conteudo: `Adote uma Videira ${PLANOS[r.plano]?.nome || ''}`.trim(), conteudo_id: `adote-${r.plano}` };
}

const buscar = (env, codigo) => env.DB.prepare('SELECT * FROM pedidos WHERE codigo = ?').bind(codigo).first();

async function statusPedido(codigo, env) {
  const r = await buscar(env, limpar(codigo, 20));
  if (!r) return erro('Pedido não encontrado.', 404);
  const expirado = r.status === 'pendente' && r.expira_em <= Date.now();
  return json({ codigo: r.codigo, status: expirado ? 'expirado' : r.status, plano: r.plano, total: r.valor_centavos,
    visita: r.status === 'paga' && r.cupom_visita ? { link: `${VISITA_URL}/?cupom=${r.cupom_visita}`, ...VISITA[r.plano] } : null },
    200, { 'cache-control': 'no-store' });
}

// Pagamento confirmado: a videira passa a ser do padrinho. Se o pagamento caiu depois do prazo e a videira
// já foi para outra pessoa, o pedido fica pago com aviso para a equipe trocar a videira.
async function marcarPago(env, ctx, codigo, pagamentoId) {
  const agora = Date.now();
  const r = await env.DB.prepare(
    `UPDATE pedidos SET status = 'paga', pagamento_id = COALESCE(?, pagamento_id), atualizado_em = ? WHERE codigo = ? AND status = 'pendente'`)
    .bind(pagamentoId || null, agora, codigo).run();
  if (!r.meta.changes) return false;
  const ped = await buscar(env, codigo);
  const conflitos = [];
  for (const k of [ped.cf, ped.alv].filter(Boolean)) {
    const u = await env.DB.prepare(
      `INSERT INTO videiras (chave, situacao, codigo, expira_em, atualizado_em) VALUES (?, 'apadrinhada', ?, NULL, ?)
       ON CONFLICT(chave) DO UPDATE SET situacao = 'apadrinhada', codigo = excluded.codigo, expira_em = NULL, atualizado_em = excluded.atualizado_em
       WHERE videiras.codigo = excluded.codigo OR (videiras.situacao = 'pendente' AND videiras.expira_em <= excluded.atualizado_em)`)
      .bind(k, codigo, agora).run();
    if (!u.meta.changes) conflitos.push(idPlaca(k));
  }
  if (conflitos.length) {
    await env.DB.prepare('UPDATE pedidos SET obs = ? WHERE codigo = ?')
      .bind(`ATENÇÃO: pago depois do prazo e a videira ${conflitos.join(' e ')} já tinha outro dono. Combinar outra com o cliente.`, codigo).run();
  }
  await criarCortesia(env, ped);
  const final = await buscar(env, codigo);
  ctx.waitUntil(aoConfirmar(env, final));
  if (pagamentoId !== 'teste') ctx.waitUntil(lerContexto(env, codigo).then((m) => enviarEvento(env, 'Purchase', evento(final), m)));
  return true;
}

// Cortesia da Visita Fundadora: cupom de 100% gravado no banco do site de visitas (VISITA_DB), válido por 1 ano.
async function criarCortesia(env, ped) {
  const v = VISITA[ped.plano];
  if (!v || !env.VISITA_DB || ped.cupom_visita) return;
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const cod = 'PAD-' + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => alfabeto[b % alfabeto.length]).join('');
  const ate = new Date(Date.now() + 366 * 864e5).toISOString().slice(0, 10);
  try {
    await env.VISITA_DB.prepare(`INSERT INTO cupons (codigo, origem, referencia, titulo, pessoas, usos_max, valido_ate, criado_em) VALUES (?, 'adote', ?, ?, ?, ?, ?, ?)`)
      .bind(cod, ped.codigo, `Padrinho ${PLANOS[ped.plano].nome}`, v.pessoas, v.usos, ate, Date.now()).run();
    await env.DB.prepare('UPDATE pedidos SET cupom_visita = ? WHERE codigo = ?').bind(cod, ped.codigo).run();
  } catch (e) { console.error('cortesia', e); }
}

async function aprovarTeste(req, env, ctx) {
  if (!modoTeste(env)) return erro('Indisponível.', 404);
  const { codigo, imagem } = await req.json().catch(() => ({}));
  const r = await buscar(env, limpar(codigo, 20));
  if (!r) return erro('Pedido não encontrado.', 404);
  if (!r.imagem_ok && imagem !== true) return erro('Para concluir, é preciso aceitar o uso de imagem.');
  if (!r.imagem_ok) await env.DB.prepare('UPDATE pedidos SET imagem_ok = 1 WHERE codigo = ?').bind(r.codigo).run();
  if (r.status === 'pendente' && r.expira_em <= Date.now()) return erro('O tempo para pagar acabou. Escolha a videira de novo.', 409);
  await marcarPago(env, ctx, r.codigo, 'teste');
  return statusPedido(r.codigo, env);
}

// ---------- Mercado Pago (Orders API, igual ao site de visitas) ----------

const MP_API = 'https://api.mercadopago.com';
const valorMP = (c) => (c / 100).toFixed(2);

async function pagar(req, env, ctx) {
  if (!env.MP_ACCESS_TOKEN) return erro('Pagamento online ainda não ativado.', 503);
  const { codigo, formData, imagem } = await req.json().catch(() => ({}));
  const r = await buscar(env, limpar(codigo, 20));
  if (!r || r.status !== 'pendente' || r.expira_em <= Date.now()) return erro('O tempo para pagar acabou. Escolha a videira de novo.', 409);
  if (!r.imagem_ok && imagem !== true) return erro('Para concluir, é preciso aceitar o uso de imagem.');
  const metodo = String(formData?.payment_method_id || '');
  const pix = metodo === 'pix';
  const valor = valorMP(r.valor_centavos);
  const parcelas = Math.min(PARCELAS_MAX, Math.max(1, Number(formData?.installments) || 1));
  const pagamento = pix
    ? { amount: valor, payment_method: { id: 'pix', type: 'bank_transfer' }, expiration_time: `PT${PIX_MINUTOS}M` }
    : { amount: valor, payment_method: { id: metodo, type: formData?.payment_type_id || 'credit_card', token: formData?.token, installments: parcelas } };
  const corpo = {
    type: 'online',
    processing_mode: 'automatic',
    total_amount: valor,
    external_reference: r.codigo,
    description: `Adote uma Videira ANSEHI, plano ${PLANOS[r.plano].nome}`,
    transactions: { payments: [pagamento] },
    payer: { email: r.email, identification: { type: 'CPF', number: r.cpf } },
  };
  const resp = await fetch(`${MP_API}/v1/orders`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.MP_ACCESS_TOKEN}`, 'content-type': 'application/json', 'x-idempotency-key': `${r.codigo}-${metodo}-${Date.now()}` },
    body: JSON.stringify(corpo),
  });
  const od = await resp.json().catch(() => ({}));
  if (!resp.ok && !od?.id) { console.error('MP order', resp.status, JSON.stringify(od)); return json({ erro: 'O pagamento não foi aceito. Confira os dados ou tente outra forma.' }, 402); }
  await env.DB.prepare('UPDATE pedidos SET pagamento_id = ?, forma = ?, parcelas = ?, imagem_ok = 1, atualizado_em = ? WHERE codigo = ?')
    .bind(String(od.id), pix ? 'pix' : 'cartao', pix ? 1 : parcelas, Date.now(), r.codigo).run();
  if (od.status === 'processed' && od.status_detail === 'accredited') {
    await marcarPago(env, ctx, r.codigo, String(od.id));
    return json({ status: 'approved' });
  }
  const pm = od.transactions?.payments?.[0]?.payment_method || {};
  if (pix && pm.qr_code) {
    // O Pix vale 30 minutos: a videira fica segura pelo mesmo tempo.
    const expiraEm = Math.max(r.expira_em, Date.now() + PIX_MINUTOS * 60e3);
    await env.DB.batch([
      env.DB.prepare(`UPDATE pedidos SET expira_em = ? WHERE codigo = ? AND status = 'pendente'`).bind(expiraEm, r.codigo),
      env.DB.prepare(`UPDATE videiras SET expira_em = ? WHERE codigo = ? AND situacao = 'pendente'`).bind(expiraEm, r.codigo),
    ]);
    return json({ status: 'pending', pix: { qr: pm.qr_code, qrImagem: pm.qr_code_base64 }, expiraEm });
  }
  if (od.status === 'processing' || od.status === 'action_required') return json({ status: 'pending' });
  return json({ status: 'rejected', detalhe: od.transactions?.payments?.[0]?.status_detail || od.status_detail });
}

async function hmacHex(chave, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return [...new Uint8Array(s)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function webhookMP(req, env, ctx) {
  const url = new URL(req.url);
  const corpo = await req.json().catch(() => ({}));
  const id = String(url.searchParams.get('data.id') || corpo?.data?.id || '');
  const tipo = String(url.searchParams.get('type') || corpo?.type || '');
  if (!id || !env.MP_ACCESS_TOKEN) return json({ ok: true });
  if (env.MP_WEBHOOK_SECRET) {
    const assin = Object.fromEntries((req.headers.get('x-signature') || '').split(',').map((p) => p.trim().split('=')));
    const manifesto = `id:${id.toLowerCase()};request-id:${req.headers.get('x-request-id') || ''};ts:${assin.ts};`;
    if (!assin.v1 || (await hmacHex(env.MP_WEBHOOK_SECRET, manifesto)) !== assin.v1) return erro('Assinatura inválida.', 401);
  }
  if (tipo && tipo !== 'order') return json({ ok: true });
  // Nunca confia no corpo: consulta a order direto no Mercado Pago.
  const resp = await fetch(`${MP_API}/v1/orders/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${env.MP_ACCESS_TOKEN}` } });
  if (!resp.ok) return json({ ok: true });
  const od = await resp.json();
  const codigo = od.external_reference;
  if (!codigo) return json({ ok: true });
  if (['refunded', 'charged_back'].includes(od.status)) { await cancelarPedido(env, ctx, codigo); return json({ ok: true }); }
  if (od.status === 'processed' && od.status_detail === 'accredited') {
    const r = await buscar(env, codigo);
    if (r && r.status === 'pendente' && Math.round(Number(od.total_amount) * 100) === r.valor_centavos) await marcarPago(env, ctx, r.codigo, String(od.id));
  }
  return json({ ok: true });
}

// Cancelamento (painel ou estorno): libera as videiras do pedido.
async function cancelarPedido(env, ctx, codigo) {
  const r = await env.DB.prepare(`UPDATE pedidos SET status = 'cancelada', atualizado_em = ? WHERE codigo = ? AND status != 'cancelada'`).bind(Date.now(), codigo).run();
  if (r.meta.changes) {
    await env.DB.prepare('DELETE FROM videiras WHERE codigo = ?').bind(codigo).run();
    ctx.waitUntil(buscar(env, codigo).then((p) => sincronizarPlanilha(env, p)));
  }
}

// ---------- Avisos: planilha e e-mail ----------

function linhaPlanilha(r) {
  return {
    codigo: r.codigo, plano: PLANOS[r.plano]?.nome, cabernet: idPlaca(r.cf), alvarinho: r.alv ? idPlaca(r.alv) : '',
    placa_nome: r.placa_nome, placa_frase: r.placa_frase, placa2_nome: r.placa2_nome || '', placa2_frase: r.placa2_frase || '', placa_data: r.placa_data, presente: r.presente ? 'sim' : 'não', mensagem: r.mensagem || '',
    nome: r.nome, whatsapp: r.whatsapp, email: r.email, cpf: r.cpf,
    valor: r.valor_centavos / 100, origem: r.origem || 'site', forma: r.forma, parcelas: r.parcelas, status: r.status, obs: r.obs || '',
    criado_em: new Date(r.criado_em).toISOString(),
  };
}

async function sincronizarPlanilha(env, r) {
  if (!env.PLANILHA_URL || !r) return;
  await fetch(env.PLANILHA_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chave: env.PLANILHA_CHAVE || '', pedido: linhaPlanilha(r) }) });
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function aoConfirmar(env, r) {
  const tarefas = [sincronizarPlanilha(env, r)];
  if (env.RESEND_API_KEY && env.EMAIL_REMETENTE) {
    const plano = PLANOS[r.plano].nome;
    const vids = [`${UVA_NOME.cf} ${idPlaca(r.cf)}`, r.alv ? `${UVA_NOME.alv} ${idPlaca(r.alv)}` : ''].filter(Boolean).join('<br>');
    const enviar = (para, assunto, html) => fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_REMETENTE, to: para, subject: assunto, html }),
    });
    tarefas.push(enviar([r.email], `Bem-vindo ao Adote uma Videira ANSEHI`,
      `<p>Olá, ${esc(r.nome.split(' ')[0])}!</p><p>Sua adoção no plano <b>${plano}</b> está confirmada.</p><p>${vids}</p><p>${r.alv ? 'Placas' : 'Nome na placa'}: <b>${esc(r.placa_nome)}</b>${r.alv ? ` (Cabernet Franc) e <b>${esc(r.placa2_nome || '')}</b> (Alvarinho)` : ''}</p><p>Código do pedido: <b>${r.codigo}</b><br>Valor: ${reais(r.valor_centavos)}</p>${r.cupom_visita ? `<p><b>Sua Visita Fundadora já está liberada</b> (${VISITA[r.plano].usos > 1 ? VISITA[r.plano].usos + ' visitas' : '1 visita'}, para ${VISITA[r.plano].pessoas > 1 ? 'você e acompanhante' : '1 pessoa'}). Agende direto pelo site, sem pagar nada: <a href="${VISITA_URL}/?cupom=${r.cupom_visita}">${VISITA_URL}/?cupom=${r.cupom_visita}</a></p>` : ''}<p>A equipe vai falar com você pelo WhatsApp para combinar a instalação da placa e o calendário de benefícios. Dúvidas: (31) 99832-2656.</p><p>ANSEHI</p>`));
    if (env.EMAIL_EQUIPE) {
      tarefas.push(enviar(env.EMAIL_EQUIPE.split(',').map((s) => s.trim()), `Nova adoção ${r.codigo}: ${plano}`,
        `<p><b>${esc(r.nome)}</b> · WhatsApp ${r.whatsapp} · ${esc(r.email)}</p><p>${vids}</p><p>Placa CF: ${esc(r.placa_nome)} · ${esc(r.placa_frase || '')}</p>${r.alv ? `<p>Placa Alvarinho: ${esc(r.placa2_nome || '')} · ${esc(r.placa2_frase || '')}</p>` : ''}<p>${r.presente ? 'Presente. Mensagem: ' + esc(r.mensagem || '') : 'Para a própria pessoa'}</p><p>${reais(r.valor_centavos)} · ${r.forma} ${r.parcelas || ''}x</p>${r.obs ? `<p><b>${esc(r.obs)}</b></p>` : ''}`));
    }
  }
  await Promise.allSettled(tarefas);
}

// ---------- Painel da equipe ----------

const tokenPainel = (env) => hmacHex(env.PAINEL_SENHA || '', 'painel-adote-ansehi');

async function autenticado(req, env) {
  if (!env.PAINEL_SENHA) return false;
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)painel_adote=([a-f0-9]+)/);
  return !!m && m[1] === (await tokenPainel(env));
}

async function painel(req, env, ctx, url) {
  const p = url.pathname;
  const html = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  if (p === '/painel/entrar' && req.method === 'POST') {
    const f = await req.formData();
    if (env.PAINEL_SENHA && f.get('senha') === env.PAINEL_SENHA) {
      return new Response(null, { status: 303, headers: { location: '/painel', 'set-cookie': `painel_adote=${await tokenPainel(env)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000` } });
    }
    return html(paginaPainel(false, 'Senha incorreta.'), 401);
  }
  const ok = await autenticado(req, env);
  if (p === '/painel') return html(paginaPainel(ok, env.PAINEL_SENHA ? '' : 'Defina a variável secreta PAINEL_SENHA na Cloudflare.'));
  if (!ok) return erro('Faça login no painel.', 401);

  if (p === '/api/painel/resumo' && req.method === 'GET') {
    const agora = Date.now();
    const { results: pedidos } = await env.DB.prepare(
      `SELECT * FROM pedidos WHERE status IN ('paga','cancelada') OR (status = 'pendente' AND expira_em > ?) ORDER BY criado_em DESC LIMIT 500`).bind(agora).all();
    const { results: vids } = await env.DB.prepare(
      `SELECT chave, situacao, codigo, nota FROM videiras WHERE situacao != 'pendente' OR expira_em > ? ORDER BY situacao, chave`).bind(agora).all();
    return json({ pedidos: pedidos.map((r) => ({ ...r, cf_id: idPlaca(r.cf), alv_id: r.alv ? idPlaca(r.alv) : '' })),
      videiras: vids.map((v) => ({ ...v, id: idPlaca(v.chave), uva: lerChave(v.chave)?.uva })) }, 200, { 'cache-control': 'no-store' });
  }
  // Muda a situação de uma videira à mão: liberar uma reservada (influenciador), reservar ou lançar uma adoção feita fora do site.
  if (p === '/api/painel/videira' && req.method === 'POST') {
    const b = await req.json().catch(() => ({}));
    const v = lerChave(b.chave);
    if (!v) return erro('Videira inválida. Formato: Bancada|fileira|cf ou alv|número, ex. Raiz|3|cf|27');
    const agora = Date.now();
    if (b.acao === 'liberar') {
      const r = await env.DB.prepare(`DELETE FROM videiras WHERE chave = ? AND situacao = 'reservada'`).bind(b.chave).run();
      return r.meta.changes ? json({ ok: true }) : erro('Só dá para liberar uma videira reservada.', 409);
    }
    if (b.acao === 'reservar' || b.acao === 'apadrinhar') {
      const sit = b.acao === 'reservar' ? 'reservada' : 'apadrinhada';
      const r = await env.DB.prepare(
        `INSERT INTO videiras (chave, situacao, nota, atualizado_em) VALUES (?,?,?,?)
         ON CONFLICT(chave) DO UPDATE SET situacao = excluded.situacao, nota = excluded.nota, atualizado_em = excluded.atualizado_em
         WHERE videiras.situacao = 'reservada' OR (videiras.situacao = 'pendente' AND videiras.expira_em <= excluded.atualizado_em)`)
        .bind(b.chave, sit, limpar(b.nota, 200) || null, agora).run();
      return r.meta.changes ? json({ ok: true }) : erro('Essa videira já tem padrinho ou está em pagamento.', 409);
    }
    return erro('Ação inválida.');
  }
  const canc = p.match(/^\/api\/painel\/pedidos\/(AUV-[A-Z0-9]+)\/cancelar$/);
  if (canc && req.method === 'POST') { await cancelarPedido(env, ctx, canc[1]); return json({ ok: true }); }
  return erro('Rota não encontrada', 404);
}
