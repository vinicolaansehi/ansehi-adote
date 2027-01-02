// Controle ANSEHI (controle.ansehi.com.br): estoque com baixa automática, lista de compras, vendas da loja,
// comissões e conciliação com o Mercado Pago. Usa o banco, o login e os avisos do painel.

import { EVENTOS_VISITA, CASHBACK_PCT, cashbackDe, hojeISO, limitesMes, cpfValido } from './regras.js';
import {
  FORMAS, DESCONTO_PADRINHO, PARCELADO_ACIMA, SAQUE_DIAS, CREDITO_VISITA, CREDITO_MINIMO, somarDias, gatilhoDe, fimDaTurma, gastoDaTurma, gastoDaAdocao,
  sugerirCompra, textoPedido, textoQtd, linkWhats, casar, comissaoDe, lerPagamentoMP, saldoComValidade, semAcento,
} from './controle-regras.js';

export const URL_CONTROLE = 'https://controle.ansehi.com.br';
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const txt = (s, max = 120) => String(s ?? '').trim().slice(0, max);
const dig = (s) => String(s ?? '').replace(/\D/g, '');
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return v === '' || v == null || !Number.isFinite(n) ? null : n; };
const cent = (v) => { const n = num(v); return n == null ? null : Math.round(n * 100); };
const brl = (c) => `R$ ${((c || 0) / 100).toFixed(2).replace('.', ',')}`;
const fone55 = (w) => { const n = dig(w); return n.length < 10 ? null : n.length <= 11 ? '55' + n : n; };

// Vendas: vende, vê as próprias vendas e a própria carteira. Operação: também estoque, compras e clientes. Sócio: tudo.
const PODE = { estoque: ['socio', 'operacao'], clientes: ['socio', 'operacao'], financeiro: ['socio'] };
const pode = (u, a) => PODE[a].includes(u.perfil);

async function cfg(env, chave, padrao = null) {
  return (await env.DB.prepare('SELECT valor FROM config WHERE chave = ?').bind(chave).first())?.valor ?? padrao;
}
const todos = async (st) => (await st.all()).results;
async function lote(env, sts) { for (let i = 0; i < sts.length; i += 50) await env.DB.batch(sts.slice(i, i + 50)); }
const codigoLoja = () => 'LOJ-' + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');

export async function rotasControle(req, env, u, url, registrar, avisar) {
  const p = url.pathname.replace('/api/controle', ''), post = req.method === 'POST';
  const b = post ? (await req.json().catch(() => null)) || {} : {};
  const log = (acao, alvo, det) => registrar(env, u, acao, alvo, det);
  let x;

  if (p === '/eu') return json({ nome: u.nome, perfil: u.perfil, pode: { estoque: pode(u, 'estoque'), clientes: pode(u, 'clientes'), financeiro: pode(u, 'financeiro') }, hoje: hojeISO() });

  // Vender e carteira: todos os perfis.
  if (p === '/produtos') return json({ credito: { valor: CREDITO_VISITA, minimo: CREDITO_MINIMO, restam: await creditosHoje(env) }, produtos: await todos(env.DB.prepare(`SELECT i.id, i.nome, i.categoria, i.preco_centavos, i.contado_em IS NOT NULL AS contado, COALESCE((SELECT SUM(qtd) FROM est_mov WHERE item_id = i.id),0) AS saldo FROM est_itens i WHERE i.ativo = 1 AND i.preco_centavos > 0 ORDER BY i.id`)) });
  if (p === '/padrinho') return await verPadrinho(env, url.searchParams.get('cpf'));
  if (p === '/buscar') return await buscarCliente(env, url.searchParams.get('q'));
  if (p === '/vendas' && !post) return await listarVendas(env, u);
  if (p === '/vendas' && post) return await vender(env, u, b, log);
  if ((x = p.match(/^\/vendas\/(LOJ-[A-Z0-9]+)\/cancelar$/)) && post) return await cancelarVenda(env, u, x[1], log);
  if (p === '/carteira' && !post) return json(await carteira(env, u.id));
  if (p === '/carteira/pix' && post) return await salvarPix(env, u, b);
  if (p === '/carteira/sacar' && post) return await sacar(env, u, log, avisar);

  // Estoque e compras.
  if (/^\/(estoque|itens|consumo|compras|fornecedores)/.test(p)) {
    if (!pode(u, 'estoque')) return erro('Seu perfil não mexe no estoque.', 403);
    if (p === '/estoque') return json(await verEstoque(env));
    if (p === '/estoque/contagem' && post) return await contar(env, u, b, log);
    if (p === '/estoque/perda' && post) return await perda(env, u, b, log);
    if (p === '/itens' && post) return await salvarItem(env, b, log);
    if ((x = p.match(/^\/itens\/(\d+)\/movimentos$/))) return json({ movimentos: await todos(env.DB.prepare('SELECT tipo, ref, qtd, usuario, em FROM est_mov WHERE item_id = ? ORDER BY em DESC, id DESC LIMIT 60').bind(Number(x[1]))) });
    if (p === '/consumo' && !post) return json({ consumo: await todos(env.DB.prepare('SELECT c.*, i.nome, i.unidade FROM est_consumo c JOIN est_itens i ON i.id = c.item_id WHERE i.ativo = 1 ORDER BY c.gatilho, i.id')) });
    if (p === '/consumo' && post) return await salvarConsumo(env, b, log);
    if (p === '/fornecedores' && post) return await salvarFornecedor(env, b, log);
    if (p === '/compras' && !post) return json(await verCompras(env));
    if (p === '/compras/email' && post) {
      const e = txt(b.email, 120).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return erro('E-mail inválido.');
      await env.DB.prepare(`INSERT OR REPLACE INTO config (chave, valor) VALUES ('compras_email', ?)`).bind(e).run();
      await log('mudou o e-mail das compras', e);
      return json({ ok: true });
    }
    if (p === '/compras' && post) return await pedir(env, u, b, log);
    if ((x = p.match(/^\/compras\/(\d+)\/(chegou|cancelar)$/)) && post) return x[2] === 'chegou' ? await chegou(env, u, Number(x[1]), b, log) : await cancelarCompra(env, Number(x[1]), log);
  }

  if (p.startsWith('/clientes')) {
    if (!pode(u, 'clientes')) return erro('Seu perfil não vê os clientes.', 403);
    if (p === '/clientes/regras' && post) return pode(u, 'financeiro') ? await salvarRegras(env, b, log) : erro('Só sócios mudam o cashback.', 403);
    if (post) {
      const f = fone55(b.fone), motivo = txt(b.motivo, 30);
      if (!f || !motivo) return erro('Contato inválido.');
      await env.DB.prepare('INSERT OR REPLACE INTO cli_contatos (fone, motivo, usuario, em) VALUES (?,?,?,?)').bind(f, motivo, u.nome, Date.now()).run();
      return json({ ok: true });
    }
    return json(await clientes(env));
  }

  if (p.startsWith('/financeiro')) {
    if (!pode(u, 'financeiro')) return erro('Só sócios.', 403);
    if (p === '/financeiro') return json(await financeiro(env, url.searchParams.get('mes')));
    if (p === '/financeiro/conferir' && post) return await conferir(env, u, b, log);
    if (p === '/financeiro/ignorar' && post) { await env.DB.prepare('UPDATE mp_pagamentos SET ignorado = 1 WHERE id = ? AND codigo IS NULL').bind(txt(b.id, 40)).run(); return json({ ok: true }); }
    if (p === '/financeiro/saque' && post) return await pagarSaque(env, u, b, log);
    if (p === '/financeiro/conta' && post) return await salvarConta(env, u, b, log);
    if (p === '/financeiro/conta/pagar' && post) { await env.DB.prepare('UPDATE fin_contas SET pago_em = ?, pago_por = ? WHERE id = ? AND pago_em IS NULL').bind(Date.now(), u.nome, Number(b.id)).run(); await log('pagou conta', String(b.id)); return json({ ok: true }); }
    if (p === '/financeiro/comissao' && post) return await salvarComissao(env, b, log);
  }
  return erro('Rota não encontrada', 404);
}

// ---------- Vendas da loja ----------

async function padrinhoDe(env, cpf) {
  const ps = await todos(env.DB.prepare('SELECT nome, plano, whatsapp FROM padrinhos WHERE cpf = ? AND ativo = 1').bind(cpf));
  if (!ps.length) return null;
  const melhor = ps.sort((a, b) => DESCONTO_PADRINHO[b.plano] - DESCONTO_PADRINHO[a.plano])[0];
  return { nome: melhor.nome, whatsapp: melhor.whatsapp, desconto: DESCONTO_PADRINHO[melhor.plano] || 0, cashback: Math.max(...ps.map((p) => CASHBACK_PCT[p.plano] || 0)) };
}
async function verPadrinho(env, cpf) {
  const c = dig(cpf);
  return json({ padrinho: cpfValido(c) ? await padrinhoDe(env, c) : null });
}

async function vender(env, u, b, log) {
  const chave = txt(b.chave, 60);
  if (chave.length < 8) return erro('Venda sem identificação. Feche e abra de novo.');
  const ja = await env.DB.prepare('SELECT codigo, valor_centavos FROM loja_vendas WHERE chave = ?').bind(chave).first();
  if (ja) return json({ codigo: ja.codigo, valor_centavos: ja.valor_centavos });
  const linhas = new Map();
  for (const l of Array.isArray(b.itens) ? b.itens.slice(0, 60) : []) {
    const q = Number(l.qtd);
    if (!Number.isInteger(q) || q < 1 || q > 500) return erro('Quantidade inválida.');
    linhas.set(Number(l.id), (linhas.get(Number(l.id)) || 0) + q);
  }
  if (!linhas.size) return erro('Escolha pelo menos um produto.');
  if (!FORMAS[b.forma]) return erro('Escolha a forma de pagamento.');
  // Cliente achado pelo nome: os dados vêm do banco e nem passam pelo celular do vendedor.
  const pessoa = b.ref ? (await pessoas(env)).find((c) => c.ref === String(b.ref)) : null;
  if (b.ref && !pessoa) return erro('Cliente não encontrado. Busque de novo.');
  const cpf = pessoa ? pessoa.cpf || '' : dig(b.cpf), whatsapp = pessoa ? pessoa.fone : dig(b.whatsapp);
  if (cpf && !cpfValido(cpf)) return erro('CPF inválido. Confira os números ou deixe em branco.');
  if (whatsapp && whatsapp.length < 10) return erro('WhatsApp incompleto. Informe com DDD ou deixe em branco.');
  const ids = [...linhas.keys()];
  const prods = await todos(env.DB.prepare(`SELECT id, nome, preco_centavos FROM est_itens WHERE ativo = 1 AND preco_centavos > 0 AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids));
  if (prods.length !== ids.length) return erro('Um dos produtos saiu do cardápio. Atualize a tela.');
  const pad = (cpf ? await padrinhoDe(env, cpf) : null) || (pessoa?.plano ? { nome: pessoa.nome, desconto: DESCONTO_PADRINHO[pessoa.plano] || 0, cashback: 0 } : null), desconto = pad?.desconto || 0;
  const itens = prods.map((p) => ({ id: p.id, nome: p.nome, qtd: linhas.get(p.id), preco: p.preco_centavos }));
  const bruto = itens.reduce((s, i) => s + i.qtd * i.preco, 0), cheio = Math.round(bruto * (1 - desconto / 100));
  // Primeiro o crédito do dia da visita, depois o cashback. O vendedor escolhe quantos adultos usam nesta compra, mesmo que a
  // reserva esteja em outro nome (Gustavo, 02/01/2027). O teto é o total de adultos com visita hoje.
  const quantos = Number(b.credito) || 0, daVisita = quantos * CREDITO_VISITA;
  if (!Number.isInteger(quantos) || quantos < 0) return erro('Crédito da visita inválido.');
  if (quantos && cheio <= CREDITO_MINIMO) return erro('O crédito da visita vale em compra acima de R$ 120.');
  if (daVisita > cheio) return erro('O crédito da visita passou do valor da compra.');
  if (quantos && quantos > await creditosHoje(env)) return erro('Não há tantos créditos da visita disponíveis hoje.');
  const usado = b.usar_cashback && pessoa ? Math.min(cheio - daVisita, Math.max(0, pessoa.cashback)) : 0, valor = cheio - daVisita - usado;
  const parcelas = b.forma === 'cartao' ? Number(b.parcelas) || 1 : 1;
  if (![1, 2, 3].includes(parcelas)) return erro('Parcelamento em até 3 vezes.');
  if (parcelas > 1 && valor <= PARCELADO_ACIMA) return erro('O parcelamento sem juros vale acima de R$ 500.');
  const codigo = codigoLoja(), agora = Date.now(), cliente = pessoa?.nome || txt(b.cliente, 80) || pad?.nome || null, fone = fone55(whatsapp);
  const regra = await regrasCashback(env), ganha = !pad && fone && !pessoa?.adotou && regra?.loja && !(await env.DB.prepare(`SELECT 1 AS x FROM padrinhos WHERE ativo = 1 AND whatsapp IN (?, ?)`).bind(fone, fone.slice(2)).first()) ? cashbackDe(valor, regra.loja) : 0;
  const pct = (await env.DB.prepare('SELECT loja_pct FROM fin_vendedores WHERE usuario_id = ?').bind(u.id).first())?.loja_pct ?? null;
  const st = [
    env.DB.prepare('INSERT INTO loja_vendas (codigo, chave, itens, cliente, whatsapp, cpf, aceita, cashback_usado, visita_usado, desconto_pct, valor_centavos, forma, parcelas, usuario_id, usuario, em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(codigo, chave, JSON.stringify(itens), cliente, whatsapp || null, cpf || null, b.aceita && whatsapp ? 1 : 0, usado, daVisita, desconto, valor, b.forma, parcelas, u.id, u.nome, agora),
    ...(valor > 0 ? [env.DB.prepare(`INSERT INTO fin_recebimentos (codigo, produto, cliente, usuario_id, vendedor, valor_centavos, forma, parcelas, em, comissao_pct) VALUES (?, 'loja', ?,?,?,?,?,?,?,?)`)
      .bind(codigo, cliente, u.id, u.nome, valor, b.forma, parcelas, agora, pct)] : []),
    ...itens.map((i) => env.DB.prepare(`INSERT INTO est_mov (item_id, qtd, tipo, ref, usuario, em) VALUES (?, ?, 'venda', ?, ?, ?)`).bind(i.id, -i.qtd, codigo, u.nome, agora)),
  ];
  if (pad?.cashback) st.push(env.DB.prepare(`INSERT OR IGNORE INTO cashback (cpf, tipo, valor_centavos, base_centavos, pct, fonte, ref, obs, usuario, em) VALUES (?, 'credito', ?, ?, ?, 'loja', ?, 'Compra na loja', ?, ?)`)
    .bind(cpf, cashbackDe(valor, pad.cashback), valor, pad.cashback, codigo, u.nome, agora));
  if (usado) st.push(pessoa.adotou
    ? env.DB.prepare(`INSERT INTO cashback (cpf, tipo, valor_centavos, fonte, ref, obs, usuario, em) VALUES (?, 'uso', ?, 'uso-loja', ?, 'Usado na loja', ?, ?)`).bind(cpf, usado, codigo, u.nome, agora)
    : env.DB.prepare(`INSERT INTO cli_cashback (fone, tipo, valor_centavos, fonte, ref, em) VALUES (?, 'uso', ?, 'loja', ?, ?)`).bind(fone, usado, codigo, agora));
  if (ganha) st.push(env.DB.prepare(`INSERT INTO cli_cashback (fone, tipo, valor_centavos, fonte, ref, expira, em) VALUES (?, 'credito', ?, 'loja', ?, ?, ?)`).bind(fone, ganha, codigo, somarDias(hojeISO(), regra.validade), agora));
  await env.DB.batch(st);
  await log('vendeu na loja', codigo, { valor, forma: b.forma, itens: itens.map((i) => `${i.qtd}x ${i.nome}`) });
  return json({ codigo, valor_centavos: valor, ganhou: ganha });
}

// Créditos de R$ 25 que ainda dá para usar hoje: um por adulto das visitas do dia (evento não), menos os já usados.
async function creditosHoje(env) {
  const hoje = hojeISO(), ev = EVENTOS_VISITA[hoje]?.turma;
  const adultos = (await turmas(env, hoje, hoje)).filter((t) => t.turma !== ev).reduce((s, t) => s + t.adultos, 0);
  const r = await env.DB.prepare(`SELECT COALESCE(SUM(visita_usado),0) AS v FROM loja_vendas WHERE situacao = 'feita' AND em >= ?`).bind(Date.parse(hoje + 'T00:00:00-03:00')).first();
  return Math.max(0, adultos - Math.round(r.v / CREDITO_VISITA));
}

async function listarVendas(env, u) {
  const meu = u.perfil === 'vendas';
  const v = await todos(env.DB.prepare(`SELECT v.codigo, v.itens, v.cliente, v.desconto_pct, v.valor_centavos, v.forma, v.parcelas, v.usuario_id, v.usuario, v.situacao, v.em, r.situacao AS pagamento
    FROM loja_vendas v LEFT JOIN fin_recebimentos r ON r.codigo = v.codigo WHERE (? = 0 OR v.usuario_id = ?) ORDER BY v.em DESC LIMIT 60`).bind(meu ? 1 : 0, u.id));
  // Total de hoje para o topo da tela. Quem é de vendas vê só o próprio.
  const hoje = await todos(env.DB.prepare(`SELECT forma, usuario, COUNT(*) AS n, SUM(valor_centavos) AS valor, SUM(visita_usado) AS credito FROM loja_vendas
    WHERE situacao = 'feita' AND em >= ? AND (? = 0 OR usuario_id = ?) GROUP BY forma, usuario`).bind(Date.parse(hojeISO() + 'T00:00:00-03:00'), meu ? 1 : 0, u.id));
  const por = (k) => Object.entries(hoje.reduce((o, r) => ({ ...o, [r[k]]: (o[r[k]] || 0) + r.valor }), {})).sort((a, c) => c[1] - a[1]), soma = (k) => hoje.reduce((s, r) => s + r[k], 0);
  return json({ hoje: { valor: soma('valor'), n: soma('n'), credito: soma('credito'), formas: por('forma'), pessoas: meu ? [] : por('usuario') }, vendas: v.map((r) => ({ ...r, itens: JSON.parse(r.itens), pode_cancelar: podeCancelar(u, r) })) });
}
// O vendedor desfaz a própria venda no mesmo dia, enquanto o pagamento não foi conferido. Depois, só sócio.
const podeCancelar = (u, v) => v.situacao === 'feita' && (u.perfil === 'socio' || (v.usuario_id === u.id && v.pagamento === 'aguardando' && hojeISO(v.em) === hojeISO()));

async function cancelarVenda(env, u, codigo, log) {
  const v = await env.DB.prepare('SELECT v.*, r.situacao AS pagamento FROM loja_vendas v LEFT JOIN fin_recebimentos r ON r.codigo = v.codigo WHERE v.codigo = ?').bind(codigo).first();
  if (!v) return erro('Venda não encontrada.', 404);
  if (!podeCancelar(u, v)) return erro('Esta venda só um sócio pode cancelar.', 403);
  const agora = Date.now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE loja_vendas SET situacao = 'cancelada' WHERE codigo = ?`).bind(codigo),
    env.DB.prepare(`UPDATE fin_recebimentos SET situacao = 'cancelado', comissao_centavos = 0 WHERE codigo = ?`).bind(codigo),
    ...JSON.parse(v.itens).map((i) => env.DB.prepare(`INSERT OR IGNORE INTO est_mov (item_id, qtd, tipo, ref, usuario, em) VALUES (?, ?, 'estorno', ?, ?, ?)`).bind(i.id, i.qtd, codigo, u.nome, agora)),
    env.DB.prepare(`INSERT OR IGNORE INTO cashback (cpf, tipo, valor_centavos, fonte, ref, obs, usuario, em) SELECT cpf, 'uso', valor_centavos, 'estorno-loja', ref, 'Compra cancelada', ?, ? FROM cashback WHERE fonte = 'loja' AND ref = ?`).bind(u.nome, agora, codigo),
    env.DB.prepare(`INSERT OR IGNORE INTO cashback (cpf, tipo, valor_centavos, fonte, ref, obs, usuario, em) SELECT cpf, 'credito', valor_centavos, 'estorno-uso', ref, 'Compra cancelada', ?, ? FROM cashback WHERE fonte = 'uso-loja' AND ref = ?`).bind(u.nome, agora, codigo),
    env.DB.prepare(`DELETE FROM cli_cashback WHERE fonte = 'loja' AND ref = ?`).bind(codigo),
  ]);
  await log('cancelou venda da loja', codigo, { valor: v.valor_centavos });
  return json({ ok: true });
}

// ---------- Carteira do vendedor ----------

export async function carteira(env, id) {
  const [v, r, s, lista, saques] = await Promise.all([
    env.DB.prepare('SELECT * FROM fin_vendedores WHERE usuario_id = ?').bind(id).first(),
    env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN situacao = 'conferido' THEN comissao_centavos END),0) AS liberada, COALESCE(SUM(CASE WHEN situacao = 'aguardando' THEN valor_centavos * COALESCE(comissao_pct,0) / 100 END),0) AS conferindo FROM fin_recebimentos WHERE usuario_id = ?`).bind(id).first(),
    env.DB.prepare('SELECT COALESCE(SUM(valor_centavos),0) AS v FROM fin_saques WHERE usuario_id = ?').bind(id).first(),
    todos(env.DB.prepare('SELECT codigo, produto, cliente, valor_centavos, liquido_centavos, situacao, comissao_pct, comissao_centavos, em FROM fin_recebimentos WHERE usuario_id = ? ORDER BY em DESC LIMIT 60').bind(id)),
    todos(env.DB.prepare('SELECT id, valor_centavos, situacao, prazo, em, pago_em FROM fin_saques WHERE usuario_id = ? ORDER BY id DESC LIMIT 20').bind(id)),
  ]);
  return { disponivel: r.liberada - s.v, conferindo: Math.round(r.conferindo), pix: v?.pix || '', pct: { loja: v?.loja_pct ?? null, visita: v?.visita_pct ?? null, adote: v?.adote_pct ?? null }, vendas: lista, saques, prazo_dias: SAQUE_DIAS };
}
async function salvarPix(env, u, b) {
  const pix = txt(b.pix, 100);
  if (pix.length < 5) return erro('Informe a sua chave Pix.');
  await env.DB.prepare('INSERT INTO fin_vendedores (usuario_id, pix) VALUES (?, ?) ON CONFLICT(usuario_id) DO UPDATE SET pix = excluded.pix').bind(u.id, pix).run();
  return json({ ok: true });
}
async function sacar(env, u, log, avisar) {
  const c = await carteira(env, u.id);
  if (!c.pix) return erro('Cadastre a sua chave Pix antes de pedir.');
  if (c.disponivel <= 0) return erro('Ainda não há comissão liberada para pedir.');
  const prazo = somarDias(hojeISO(), SAQUE_DIAS);
  // O índice único (um pedido aberto por pessoa) segura dois toques ao mesmo tempo.
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO fin_saques (usuario_id, usuario, valor_centavos, pix, situacao, prazo, em) VALUES (?,?,?,?,'pedido',?,?)`).bind(u.id, u.nome, c.disponivel, c.pix, prazo, Date.now()).run();
  if (!r.meta.changes) return erro('Você já tem um pedido em andamento.', 409);
  await log('pediu a comissão', u.nome, { valor: c.disponivel });
  await avisar?.(env, ['socio'], { titulo: 'Pedido de comissão', corpo: `${u.nome} pediu ${brl(c.disponivel)}. Pagar até ${prazo.split('-').reverse().slice(0, 2).join('/')}.`, tag: 'saque-' + u.id, url: URL_CONTROLE + '/#financeiro' });
  return json({ ok: true, prazo });
}

// ---------- Estoque ----------

const consumoDe = (env) => todos(env.DB.prepare('SELECT * FROM est_consumo WHERE confirmado = 1'));
// Quem foi marcado no painel como "não compareceu" não gasta taça nem crédito, e não recebe o agradecimento da visita.
const faltas = async (env) => (await todos(env.DB.prepare('SELECT codigo FROM checkins WHERE faltou = 1'))).map((r) => r.codigo);
async function turmas(env, de, ate) {
  return (await env.VISITA.prepare(`SELECT data, turma, SUM(adultos) AS adultos, SUM(pessoas) AS pessoas FROM reservas WHERE status = 'paga' AND data BETWEEN ? AND ? AND codigo NOT IN (SELECT value FROM json_each(?)) GROUP BY data, turma`).bind(de, ate, JSON.stringify(await faltas(env))).all()).results
    .map((t) => { const e = EVENTOS_VISITA[t.data]; return { ...t, gatilho: gatilhoDe(e?.turma === t.turma ? e : null) }; });
}

// Itens com saldo, o que já foi pedido, o gasto previsto nas visitas vendidas dos próximos 8 dias e quanto comprar.
export async function verEstoque(env) {
  const hoje = hojeISO(), agora = Date.now();
  const [itens, fornecedores, consumo, prox] = await Promise.all([
    todos(env.DB.prepare(`SELECT i.*, COALESCE((SELECT SUM(qtd) FROM est_mov WHERE item_id = i.id),0) AS saldo,
      COALESCE((SELECT SUM(ci.qtd) FROM est_compra_itens ci JOIN est_compras c ON c.id = ci.compra_id WHERE ci.item_id = i.id AND c.situacao = 'pedida'),0) AS a_caminho FROM est_itens i WHERE i.ativo = 1 ORDER BY i.id`)),
    todos(env.DB.prepare('SELECT * FROM est_fornecedores WHERE ativo = 1 ORDER BY nome')),
    consumoDe(env), turmas(env, hoje, somarDias(hoje, 8)),
  ]);
  const esperado = new Map();
  let visitantes = 0;
  for (const t of prox) {
    if (fimDaTurma(t.data, t.turma, t.gatilho) <= agora) continue;
    visitantes += t.pessoas;
    for (const [id, q] of gastoDaTurma(consumo, t.gatilho, t)) esperado.set(id, (esperado.get(id) || 0) + q);
  }
  const lista = itens.map((i) => { const y = { ...i, saldo: Math.round(i.saldo * 1000) / 1000, esperado: Math.round((esperado.get(i.id) || 0) * 1000) / 1000 }; return { ...y, comprar: sugerirCompra(y) }; });
  return { itens: lista, fornecedores, visitantes, faltam_contar: lista.filter((i) => !i.contado_em).length };
}

// Contagem: a pessoa informa quanto tem; o sistema grava a diferença. Também serve para mínimo, ideal e fornecedor em lote.
async function contar(env, u, b, log) {
  const linhas = (Array.isArray(b.itens) ? b.itens : []).filter((l) => num(l.qtd) != null).slice(0, 300);
  if (!linhas.length) return erro('Preencha pelo menos uma quantidade.');
  if (linhas.some((l) => num(l.qtd) < 0)) return erro('A quantidade não pode ser negativa.');
  const agora = Date.now(), ref = 'c' + agora;
  await lote(env, linhas.flatMap((l) => [
    env.DB.prepare(`INSERT OR IGNORE INTO est_mov (item_id, qtd, tipo, ref, usuario, em) SELECT id, ? - COALESCE((SELECT SUM(qtd) FROM est_mov WHERE item_id = est_itens.id),0), 'contagem', ?, ?, ? FROM est_itens WHERE id = ?`).bind(num(l.qtd), ref, u.nome, agora, Number(l.id)),
    env.DB.prepare('UPDATE est_itens SET contado_em = ? WHERE id = ?').bind(agora, Number(l.id)),
  ]));
  await log('contou o estoque', `${linhas.length} item(ns)`);
  return json({ ok: true, contados: linhas.length });
}
async function perda(env, u, b, log) {
  const q = num(b.qtd), id = Number(b.id);
  if (!(q > 0)) return erro('Informe a quantidade.');
  const i = await env.DB.prepare('SELECT nome FROM est_itens WHERE id = ?').bind(id).first();
  if (!i) return erro('Item não encontrado.', 404);
  await env.DB.prepare(`INSERT INTO est_mov (item_id, qtd, tipo, ref, usuario, em) VALUES (?, ?, 'perda', ?, ?, ?)`).bind(id, -q, crypto.randomUUID(), u.nome, Date.now()).run();
  await log('deu baixa manual', i.nome, { qtd: q });
  return json({ ok: true });
}
async function salvarItem(env, b, log) {
  const nome = txt(b.nome, 80), categoria = txt(b.categoria, 40), unidade = txt(b.unidade, 12) || 'un';
  if (nome.length < 2 || !categoria) return erro('Informe o nome e a categoria.');
  const minimo = num(b.minimo), ideal = num(b.ideal), emb = num(b.embalagem) || 1, preco = cent(b.preco);
  if ([minimo, ideal, preco].some((n) => n != null && n < 0) || emb <= 0) return erro('Confira os números.');
  if (minimo != null && ideal != null && ideal < minimo) return erro('O ideal precisa ser maior que o mínimo.');
  const link = txt(b.link, 500) || null;
  if (link && !/^https:\/\/\S+$/.test(link)) return erro('O link de compra precisa começar com https://');
  const v = [nome, categoria, unidade, preco || null, minimo, ideal, emb, Number(b.fornecedor_id) || null, link, b.ativo === false ? 0 : 1];
  if (b.id) await env.DB.prepare('UPDATE est_itens SET nome=?, categoria=?, unidade=?, preco_centavos=?, minimo=?, ideal=?, embalagem=?, fornecedor_id=?, link=?, ativo=? WHERE id=?').bind(...v, Number(b.id)).run();
  else await env.DB.prepare('INSERT INTO est_itens (nome, categoria, unidade, preco_centavos, minimo, ideal, embalagem, fornecedor_id, link, ativo) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(...v).run();
  await log(b.id ? 'editou item do estoque' : 'criou item do estoque', nome, { preco, minimo, ideal });
  return json({ ok: true });
}
async function salvarConsumo(env, b, log) {
  const g = txt(b.gatilho, 20), por = txt(b.por, 10), id = Number(b.item_id), q = num(b.qtd);
  const vale = { visita: ['adulto', 'pessoa', 'turma'], entardecer: ['adulto', 'pessoa', 'turma'], adocao: ['placa', 'ess', 'sel', 'res', 'duo'], placa_emb: ['placa'] };
  if (!vale[g]?.includes(por) || !id) return erro('Escolha o item e como ele é gasto.');
  if (!q) await env.DB.prepare('DELETE FROM est_consumo WHERE gatilho = ? AND item_id = ? AND por = ?').bind(g, id, por).run();
  else if (q < 0) return erro('Quantidade inválida.');
  else await env.DB.prepare('INSERT INTO est_consumo (gatilho, item_id, por, qtd, confirmado) VALUES (?,?,?,?,1) ON CONFLICT(gatilho, item_id, por) DO UPDATE SET qtd = excluded.qtd, confirmado = 1').bind(g, id, por, q).run();
  await log('mudou o consumo', g, { item: id, por, qtd: q });
  return json({ ok: true });
}
async function salvarFornecedor(env, b, log) {
  const nome = txt(b.nome, 80), email = txt(b.email, 120).toLowerCase() || null, wa = dig(b.whatsapp) || null, auto = b.auto && email ? 1 : 0;
  if (nome.length < 2) return erro('Informe o nome do fornecedor.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return erro('E-mail inválido.');
  const v = [nome, txt(b.contato, 60) || null, wa, email, auto, b.ativo === false ? 0 : 1];
  if (b.id) await env.DB.prepare('UPDATE est_fornecedores SET nome=?, contato=?, whatsapp=?, email=?, auto=?, ativo=? WHERE id=?').bind(...v, Number(b.id)).run();
  else await env.DB.prepare('INSERT INTO est_fornecedores (nome, contato, whatsapp, email, auto, ativo) VALUES (?,?,?,?,?,?)').bind(...v).run();
  await log('salvou fornecedor', nome);
  return json({ ok: true });
}

// ---------- Compras ----------

async function verCompras(env) {
  const { itens, fornecedores, visitantes } = await verEstoque(env);
  const grupos = new Map();
  for (const i of itens.filter((y) => y.comprar > 0)) {
    const f = fornecedores.find((y) => y.id === i.fornecedor_id) || null, k = f?.id || 0;
    if (!grupos.has(k)) grupos.set(k, { fornecedor: f, itens: [] });
    grupos.get(k).itens.push({ id: i.id, nome: i.nome, unidade: i.unidade, embalagem: i.embalagem, qtd: i.comprar, saldo: i.saldo, esperado: i.esperado, link: i.link });
  }
  const lista = [...grupos.values()].map((g) => ({ ...g, texto: textoPedido(g.fornecedor?.contato, g.itens), whats: linkWhats(g.fornecedor?.whatsapp, textoPedido(g.fornecedor?.contato, g.itens)) }));
  const abertas = await todos(env.DB.prepare(`SELECT * FROM est_compras WHERE situacao = 'pedida' ORDER BY em DESC`));
  const det = abertas.length ? await todos(env.DB.prepare(`SELECT ci.*, i.nome, i.unidade, i.embalagem FROM est_compra_itens ci JOIN est_compras c ON c.id = ci.compra_id JOIN est_itens i ON i.id = ci.item_id WHERE c.situacao = 'pedida'`)) : [];
  return { lista, visitantes, email_ligado: !!env.RESEND_API_KEY, compras_email: await cfg(env, 'compras_email', ''), abertas: abertas.map((c) => ({ ...c, itens: det.filter((d) => d.compra_id === c.id) })) };
}

async function criarCompra(env, fornecedor, itens, canal, usuario) {
  const r = await env.DB.prepare(`INSERT INTO est_compras (fornecedor_id, fornecedor, situacao, canal, usuario, em) VALUES (?,?,'pedida',?,?,?)`).bind(fornecedor?.id || null, fornecedor?.nome || null, canal, usuario, Date.now()).run();
  const id = r.meta.last_row_id;
  await lote(env, itens.map((i) => env.DB.prepare('INSERT INTO est_compra_itens (compra_id, item_id, qtd) VALUES (?,?,?)').bind(id, Number(i.id), i.qtd)));
  return id;
}
async function pedir(env, u, b, log) {
  const itens = (Array.isArray(b.itens) ? b.itens : []).map((i) => ({ id: Number(i.id), qtd: num(i.qtd) })).filter((i) => i.id && i.qtd > 0);
  if (!itens.length) return erro('Nada para pedir.');
  const f = b.fornecedor_id ? await env.DB.prepare('SELECT * FROM est_fornecedores WHERE id = ?').bind(Number(b.fornecedor_id)).first() : null;
  const id = await criarCompra(env, f, itens, 'manual', u.nome);
  await log('fez pedido de compra', f?.nome || 'sem fornecedor', { compra: id, itens: itens.length });
  return json({ ok: true, id });
}
// Chegou: entra no estoque pela quantidade recebida e, se tiver valor, vira conta a pagar.
async function chegou(env, u, id, b, log) {
  const c = await env.DB.prepare(`SELECT * FROM est_compras WHERE id = ? AND situacao = 'pedida'`).bind(id).first();
  if (!c) return erro('Pedido não encontrado ou já recebido.', 404);
  const itens = await todos(env.DB.prepare('SELECT * FROM est_compra_itens WHERE compra_id = ?').bind(id));
  const veio = new Map((Array.isArray(b.itens) ? b.itens : []).map((i) => [Number(i.id), num(i.qtd)]));
  const qtd = (i) => veio.get(i.item_id) ?? i.qtd;
  if (itens.some((i) => qtd(i) < 0)) return erro('A quantidade não pode ser negativa.');
  const valor = cent(b.valor), agora = Date.now(), venc = /^\d{4}-\d{2}-\d{2}$/.test(b.vencimento || '') ? b.vencimento : hojeISO();
  await env.DB.batch([
    ...itens.map((i) => env.DB.prepare(`INSERT OR IGNORE INTO est_mov (item_id, qtd, tipo, ref, usuario, em) VALUES (?, ?, 'compra', ?, ?, ?)`).bind(i.item_id, qtd(i), String(id), u.nome, agora)),
    env.DB.prepare(`UPDATE est_compras SET situacao = 'recebida', recebida_em = ? WHERE id = ?`).bind(agora, id),
    ...(valor > 0 ? [env.DB.prepare('INSERT OR IGNORE INTO fin_contas (descricao, valor_centavos, vencimento, compra_id, pago_em, pago_por, usuario, em) VALUES (?,?,?,?,?,?,?,?)').bind(`Compra: ${c.fornecedor || 'fornecedor'}`, valor, venc, id, b.pago ? agora : null, b.pago ? u.nome : null, u.nome, agora)] : []),
  ]);
  await log('recebeu compra', c.fornecedor || String(id), { compra: id, valor });
  return json({ ok: true });
}
async function cancelarCompra(env, id, log) {
  await env.DB.prepare(`UPDATE est_compras SET situacao = 'cancelada' WHERE id = ? AND situacao = 'pedida'`).bind(id).run();
  await log('cancelou pedido de compra', String(id));
  return json({ ok: true });
}

// ---------- Clientes ----------
// Junta reservas pagas, adoções pagas e vendas da loja pelo WhatsApp. Cada pessoa aparece com um próximo assunto.

async function regrasCashback(env) {
  try { const r = JSON.parse(await cfg(env, 'cashback_cliente', 'null')); return r?.validade ? r : null; } catch { return null; }
}
async function salvarRegras(env, b, log) {
  const loja = num(b.loja) || 0, validade = num(b.validade), aviso = num(b.aviso);
  if (!loja) { await env.DB.prepare(`DELETE FROM config WHERE chave = 'cashback_cliente'`).run(); await log('desligou o cashback de clientes'); return json({ ok: true }); }
  if (loja < 0 || loja > 50) return erro('O cashback vai de 0 a 50%.');
  if (!Number.isInteger(validade) || validade < 1 || validade > 730) return erro('Informe a validade em dias.');
  if (!Number.isInteger(aviso) || aviso < 1 || aviso > validade) return erro('O lembrete precisa sair antes de o cashback vencer.');
  const r = { loja, validade, aviso, email: !!b.email };
  await env.DB.prepare(`INSERT OR REPLACE INTO config (chave, valor) VALUES ('cashback_cliente', ?)`).bind(JSON.stringify(r)).run();
  await log('mudou o cashback de clientes', null, r);
  return json({ ok: true });
}

// Uma linha por WhatsApp, juntando visita, adoção e loja. Nada é copiado: é sempre a leitura do que já existe.
async function pessoas(env) {
  const hoje = hojeISO();
  const [vis, ado, loj, pads, cash, cli] = await Promise.all([
    env.VISITA.prepare(`SELECT codigo, nome, whatsapp, cpf, email, data, turma, adultos, valor_centavos, criado_em AS em FROM reservas WHERE status = 'paga' AND whatsapp IS NOT NULL ORDER BY criado_em DESC LIMIT 3000`).all(),
    env.ADOTE.prepare(`SELECT codigo, nome, whatsapp, cpf, email, valor_centavos, criado_em AS em FROM pedidos WHERE status = 'paga' AND whatsapp IS NOT NULL ORDER BY criado_em DESC LIMIT 3000`).all(),
    env.DB.prepare(`SELECT codigo, cliente AS nome, whatsapp, cpf, valor_centavos, em, aceita, visita_usado FROM loja_vendas WHERE situacao = 'feita' AND whatsapp IS NOT NULL ORDER BY em DESC LIMIT 3000`).all(),
    todos(env.DB.prepare('SELECT id, nome, whatsapp, cpf, email, plano FROM padrinhos WHERE ativo = 1')),
    todos(env.DB.prepare(`SELECT cpf, SUM(CASE tipo WHEN 'credito' THEN valor_centavos ELSE -valor_centavos END) AS saldo FROM cashback GROUP BY cpf`)),
    todos(env.DB.prepare('SELECT * FROM cli_cashback')),
  ]);
  const m = new Map();
  const por = (r, ref) => {
    const f = fone55(r.whatsapp);
    if (!f) return null;
    if (!m.has(f)) m.set(f, { ref, fone: f, nome: r.nome, cpf: null, email: null, total: 0, compras: 0, ultima: 0, visitou: null, vai: null, plano: null, adotou: false, loja: false, aceita: false, credito: 0 });
    const c = m.get(f);
    c.nome = c.nome || r.nome; c.cpf = c.cpf || r.cpf || null; c.email = c.email || r.email || null;
    return c;
  };
  const somar = (r, extra) => { const c = por(r, r.codigo); if (!c) return; if (r.valor_centavos) { c.total += r.valor_centavos; c.compras++; } c.ultima = Math.max(c.ultima, r.em); extra(c); };
  const fora = new Set(await faltas(env));
  vis.results.forEach((r) => somar(r, (c) => { if (fora.has(r.codigo)) return; if (r.data <= hoje) c.visitou = c.visitou > r.data ? c.visitou : r.data; else c.vai = c.vai && c.vai < r.data ? c.vai : r.data; }));
  // Crédito do dia: R$ 25 por adulto das reservas de hoje (cortesia também, evento não), menos o que já foi usado hoje.
  vis.results.filter((r) => r.data === hoje && !fora.has(r.codigo) && EVENTOS_VISITA[hoje]?.turma !== r.turma).forEach((r) => { const c = por(r, r.codigo); if (c) c.credito += r.adultos * CREDITO_VISITA; });
  ado.results.forEach((r) => somar(r, () => {}));
  loj.results.forEach((r) => somar(r, (c) => { c.loja = true; if (r.aceita) c.aceita = true; if (hojeISO(r.em) === hoje) c.credito = Math.max(0, c.credito - r.visita_usado); }));
  pads.forEach((r) => { const c = por(r, 'P' + r.id); if (!c) return; c.adotou = true; if (!c.plano || DESCONTO_PADRINHO[r.plano] > DESCONTO_PADRINHO[c.plano]) c.plano = r.plano; });
  const saldo = new Map(cash.map((r) => [r.cpf, r.saldo])), mov = Map.groupBy(cli, (r) => r.fone);
  for (const c of m.values()) {
    const s = c.adotou ? { saldo: saldo.get(c.cpf) || 0, vence: null, vence_valor: 0 } : saldoComValidade(mov.get(c.fone) || [], hoje);
    c.cashback = s.saldo; c.vence = s.vence; c.vence_valor = s.vence_valor;
  }
  return [...m.values()];
}

// Busca para a venda: devolve só o necessário para reconhecer a pessoa. Quem está na visita de hoje aparece primeiro.
async function buscarCliente(env, q) {
  const termos = semAcento(q).split(/\s+/).filter(Boolean), hoje = hojeISO();
  if (termos.join('').length < 2) return json({ clientes: [] });
  const l = (await pessoas(env)).filter((c) => { const n = semAcento(c.nome).split(/\s+/); return termos.every((t) => n.some((p) => p.startsWith(t))); })
    .sort((a, b) => (b.visitou === hoje) - (a.visitou === hoje) || b.ultima - a.ultima).slice(0, 8);
  return json({ clientes: l.map((c) => ({ ref: c.ref, nome: c.nome, final: c.fone.slice(-4), hoje: c.visitou === hoje, visitou: c.visitou, desconto: DESCONTO_PADRINHO[c.plano] || 0, creditos: Math.floor(c.credito / CREDITO_VISITA), cashback: Math.max(0, c.cashback), vence: c.vence })) });
}

const dBR = (iso) => iso.split('-').reverse().slice(0, 2).join('/');
export async function clientes(env) {
  const hoje = hojeISO(), [gente, falados, regra] = await Promise.all([pessoas(env), todos(env.DB.prepare('SELECT * FROM cli_contatos')), regrasCashback(env)]);
  const feito = new Map();
  falados.forEach((f) => feito.set(f.fone, { ...(feito.get(f.fone) || {}), [f.motivo]: f.em }));
  const lista = gente.map((c) => {
    const ja = feito.get(c.fone) || {}, nome = String(c.nome || '').trim().split(/\s+/)[0] || '';
    const oi = `Olá${nome ? ', ' + nome : ''}! Aqui é da Vinícola ANSEHI. `;
    const opcoes = [
      c.vence && regra && c.vence <= somarDias(hoje, regra.aviso) && ['cb:' + c.vence, `Cashback vence em ${dBR(c.vence)}`, oi + `O seu cashback de ${brl(c.vence_valor)} vence em ${dBR(c.vence)}. Que tal aproveitar antes disso? É só responder por aqui.`],
      c.visitou && c.visitou < hoje && c.visitou >= somarDias(hoje, -30) && ['pos_visita', 'Agradecer a visita', oi + 'Foi muito bom receber você na Visita Fundadora! Se puder, conta para a gente o que achou.' + (c.adotou ? '' : ' E se quiser acompanhar o vinhedo de perto, dá para apadrinhar uma videira: https://adote.ansehi.com.br')],
      c.adotou && c.cashback > 0 && ['cashback', `Lembrar do cashback (${brl(c.cashback)})`, oi + `Você tem ${brl(c.cashback)} de cashback do Adote uma Videira para usar na próxima compra. Quer aproveitar?`],
      c.loja && c.aceita && !c.visitou && !c.vai && ['convite_visita', 'Convidar para a visita', oi + 'Obrigado por levar um pouco da ANSEHI para casa! Que tal conhecer o vinhedo de perto na Visita Fundadora? As datas estão em https://visita.ansehi.com.br'],
    ].filter(Boolean);
    const prox = ja.parar ? null : opcoes.find(([k]) => !(ja[k] > Date.now() - 60 * 864e5));
    return { fone: c.fone, nome: c.nome, email: c.email, total: c.total, compras: c.compras, ultima: c.ultima, visitou: c.visitou, vai: c.vai, adotou: c.adotou, loja: c.loja, cashback: Math.max(0, c.cashback), vence: c.vence, vence_valor: c.vence_valor, parar: !!ja.parar, email_enviado: !!ja['em:' + c.vence],
      assunto: prox ? { motivo: prox[0], rotulo: prox[1], whats: linkWhats(c.fone, prox[2]) } : null };
  }).sort((a, b) => !!b.assunto - !!a.assunto || b.ultima - a.ultima);
  return { clientes: lista.slice(0, 500), total: lista.length, para_falar: lista.filter((c) => c.assunto).length, regra };
}

// Lembrete por e-mail, uma vez por vencimento, se o sócio ligou essa opção nas regras.
export async function lembrarCashback(env) {
  const { clientes: l, regra } = await clientes(env);
  if (!regra?.email || !env.RESEND_API_KEY) return 0;
  const ate = somarDias(hojeISO(), regra.aviso);
  let n = 0;
  for (const c of l.filter((y) => y.email && y.vence && y.vence <= ate && !y.parar && !y.email_enviado).slice(0, 40)) {
    const texto = `Olá, ${String(c.nome || '').trim().split(/\s+/)[0]}!\n\nO seu cashback de ${brl(c.vence_valor)} na Vinícola ANSEHI vence em ${dBR(c.vence)}.\n\nPara usar, responda a este e-mail ou fale com a gente no WhatsApp (31) 99832-2656.\n\nVinícola ANSEHI\n\nSe não quiser mais receber lembretes, responda PARAR.`;
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': `cb-${c.fone}-${c.vence}` },
      body: JSON.stringify({ from: 'Vinícola ANSEHI <visita@ansehi.com.br>', to: [c.email], reply_to: 'vinicolaansehi@gmail.com', subject: `Seu cashback vence em ${dBR(c.vence)}`, text: texto }) }).catch(() => null);
    if (!r?.ok) { console.error('lembrete cashback', r?.status); continue; }
    await env.DB.prepare('INSERT OR REPLACE INTO cli_contatos (fone, motivo, usuario, em) VALUES (?,?,?,?)').bind(c.fone, 'em:' + c.vence, 'Automático', Date.now()).run();
    n++;
  }
  return n;
}

// ---------- Financeiro ----------

async function financeiro(env, mesPedido) {
  const mes = /^\d{4}-\d{2}$/.test(mesPedido || '') ? mesPedido : hojeISO().slice(0, 7), [ini, fim] = limitesMes(mes);
  const [rec, abertos, soltos, contas, saques, equipe] = await Promise.all([
    todos(env.DB.prepare(`SELECT produto, situacao, COUNT(*) AS n, SUM(valor_centavos) AS valor, SUM(COALESCE(liquido_centavos,0)) AS liquido, SUM(COALESCE(comissao_centavos,0)) AS comissao FROM fin_recebimentos WHERE em >= ? AND em < ? AND situacao != 'cancelado' GROUP BY produto, situacao`).bind(ini, fim)),
    todos(env.DB.prepare(`SELECT codigo, produto, cliente, vendedor, valor_centavos, forma, em FROM fin_recebimentos WHERE situacao = 'aguardando' ORDER BY em DESC LIMIT 100`)),
    todos(env.DB.prepare(`SELECT id, em, valor_centavos, forma, descricao, ref FROM mp_pagamentos WHERE codigo IS NULL AND ignorado = 0 AND situacao = 'aprovado' ORDER BY em DESC LIMIT 100`)),
    todos(env.DB.prepare('SELECT * FROM fin_contas WHERE pago_em IS NULL OR pago_em >= ? ORDER BY pago_em IS NOT NULL, vencimento LIMIT 200').bind(ini)),
    todos(env.DB.prepare(`SELECT * FROM fin_saques WHERE situacao = 'pedido' ORDER BY prazo`)),
    todos(env.DB.prepare('SELECT u.id, u.nome, u.perfil, v.loja_pct, v.visita_pct, v.adote_pct, v.pix FROM usuarios u LEFT JOIN fin_vendedores v ON v.usuario_id = u.id WHERE u.ativo = 1 ORDER BY u.nome')),
  ]);
  const soma = (f, k) => rec.filter(f).reduce((s, r) => s + r[k], 0);
  return {
    mes, vendido: soma(() => true, 'valor'), conferido: soma((r) => r.situacao === 'conferido', 'valor'), liquido: soma((r) => r.situacao === 'conferido', 'liquido'), comissoes: soma((r) => r.situacao === 'conferido', 'comissao'),
    produtos: ['visita', 'adote', 'loja'].map((p) => ({ produto: p, n: soma((r) => r.produto === p, 'n'), valor: soma((r) => r.produto === p, 'valor') })),
    abertos, soltos, contas, saques, equipe, mp_ligado: !!env.MP_ACCESS_TOKEN, mp_ultima: Number(await cfg(env, 'mp_ultima', 0)),
  };
}

const marcarConferido = (env, codigo, liquido, mpId, quem) => env.DB.prepare(
  `UPDATE fin_recebimentos SET situacao = 'conferido', liquido_centavos = ?1, mp_id = ?2, conferido_por = ?3, conferido_em = ?4, comissao_centavos = CAST(ROUND(?1 * COALESCE(comissao_pct,0) / 100.0) AS INTEGER) WHERE codigo = ?5 AND situacao = 'aguardando'`)
  .bind(liquido, mpId, quem, Date.now(), codigo);

// Na mão: "este dinheiro entrou" (dinheiro vivo, por exemplo) ou "este pagamento é desta venda".
async function conferir(env, u, b, log) {
  const codigo = txt(b.codigo, 40), r = await env.DB.prepare(`SELECT * FROM fin_recebimentos WHERE codigo = ? AND situacao = 'aguardando'`).bind(codigo).first();
  if (!r) return erro('Venda não encontrada ou já conferida.', 404);
  if (b.mp_id) {
    const p = await env.DB.prepare(`SELECT * FROM mp_pagamentos WHERE id = ? AND codigo IS NULL AND situacao = 'aprovado'`).bind(txt(b.mp_id, 40)).first();
    if (!p) return erro('Pagamento não encontrado ou já usado.', 404);
    await env.DB.batch([marcarConferido(env, codigo, p.liquido_centavos ?? p.valor_centavos, p.id, u.nome), env.DB.prepare('UPDATE mp_pagamentos SET codigo = ? WHERE id = ?').bind(codigo, p.id)]);
  } else await marcarConferido(env, codigo, r.valor_centavos, null, u.nome).run();
  await log('conferiu pagamento', codigo, { valor: r.valor_centavos, mp: b.mp_id || null });
  return json({ ok: true });
}
async function pagarSaque(env, u, b, log) {
  const r = await env.DB.prepare(`UPDATE fin_saques SET situacao = 'pago', pago_em = ?, pago_por = ? WHERE id = ? AND situacao = 'pedido'`).bind(Date.now(), u.nome, Number(b.id)).run();
  if (!r.meta.changes) return erro('Pedido não encontrado ou já pago.', 404);
  await log('pagou comissão', String(b.id));
  return json({ ok: true });
}
async function salvarConta(env, u, b, log) {
  const d = txt(b.descricao, 120), v = cent(b.valor);
  if (d.length < 2 || !(v > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(b.vencimento || '')) return erro('Informe a descrição, o valor e o vencimento.');
  await env.DB.prepare('INSERT INTO fin_contas (descricao, valor_centavos, vencimento, usuario, em) VALUES (?,?,?,?,?)').bind(d, v, b.vencimento, u.nome, Date.now()).run();
  await log('lançou conta a pagar', d, { valor: v });
  return json({ ok: true });
}
async function salvarComissao(env, b, log) {
  const v = ['loja_pct', 'visita_pct', 'adote_pct'].map((k) => num(b[k]));
  if (v.some((n) => n != null && (n < 0 || n > 50))) return erro('A comissão vai de 0 a 50%.');
  await env.DB.prepare('INSERT INTO fin_vendedores (usuario_id, loja_pct, visita_pct, adote_pct) VALUES (?,?,?,?) ON CONFLICT(usuario_id) DO UPDATE SET loja_pct = excluded.loja_pct, visita_pct = excluded.visita_pct, adote_pct = excluded.adote_pct').bind(Number(b.usuario_id), ...v).run();
  await log('mudou comissão', String(b.usuario_id), { loja: v[0], visita: v[1], adote: v[2] });
  return json({ ok: true });
}

// ---------- Automação (cron de um minuto do painel) ----------

// Baixa das visitas que já terminaram. Refaz a conta dos últimos 7 dias, então reserva lançada ou cancelada depois também
// acerta o estoque. Item contado depois da visita fica como está, porque a contagem já viu o gasto.
export async function baixarVisitas(env) {
  const hoje = hojeISO(), agora = Date.now(), consumo = await consumoDe(env);
  if (!consumo.length) return;
  const contado = new Map((await todos(env.DB.prepare('SELECT id, contado_em FROM est_itens WHERE contado_em IS NOT NULL AND ativo = 1'))).map((i) => [i.id, i.contado_em]));
  const st = [];
  for (const t of await turmas(env, somarDias(hoje, -7), hoje)) {
    const fim = fimDaTurma(t.data, t.turma, t.gatilho);
    if (fim > agora) continue;
    for (const [id, q] of gastoDaTurma(consumo, t.gatilho, t)) if (contado.has(id) && contado.get(id) < fim)
      st.push(env.DB.prepare(`INSERT INTO est_mov (item_id, qtd, tipo, ref, usuario, em) VALUES (?, ?, ?, ?, 'Automático', ?) ON CONFLICT(tipo, ref, item_id) DO UPDATE SET qtd = excluded.qtd WHERE est_mov.qtd != excluded.qtd`).bind(id, -q, t.gatilho, `${t.data}:${t.turma}`, fim));
  }
  await lote(env, st);
}
export async function baixarAdocoes(env) {
  const consumo = await consumoDe(env), desde = Date.now() - 7 * 864e5;
  const [peds, embs, itens] = await Promise.all([
    env.ADOTE.prepare(`SELECT codigo, plano, criado_em AS em FROM pedidos WHERE status = 'paga' AND criado_em > ?`).bind(desde).all(),
    todos(env.DB.prepare('SELECT id, placa_feita_em AS em FROM embaixadores WHERE placa_feita_em > ?').bind(desde)),
    todos(env.DB.prepare('SELECT id, contado_em FROM est_itens WHERE contado_em IS NOT NULL AND ativo = 1')),
  ]);
  const contado = new Map(itens.map((i) => [i.id, i.contado_em])), st = [];
  const por = (g, plano, ref, em) => { for (const [id, q] of gastoDaAdocao(consumo, g, plano)) if (contado.get(id) < em) st.push(env.DB.prepare(`INSERT OR IGNORE INTO est_mov (item_id, qtd, tipo, ref, usuario, em) VALUES (?, ?, ?, ?, 'Automático', ?)`).bind(id, -q, g, ref, em)); };
  peds.results.forEach((r) => por('adocao', r.plano, r.codigo, r.em));
  embs.forEach((r) => por('placa_emb', '', String(r.id), r.em));
  await lote(env, st);
}

// Vendas da visita e do Adote entram sozinhas na conferência. Quem lançou no painel leva a comissão dele; venda do site não tem vendedor.
export async function juntarRecebimentos(env) {
  const ini = Number(await cfg(env, 'controle_inicio', 0));
  if (!ini) return;
  const desde = Math.max(ini, Date.now() - 40 * 864e5);
  const [v, a, lan, pct] = await Promise.all([
    env.VISITA.prepare(`SELECT 'visita' AS produto, codigo, nome, valor_centavos, forma, parcelas, status, criado_em AS em FROM reservas WHERE valor_centavos > 0 AND status IN ('paga','cancelada') AND criado_em >= ?`).bind(desde).all(),
    env.ADOTE.prepare(`SELECT 'adote' AS produto, codigo, nome, valor_centavos, forma, parcelas, status, criado_em AS em FROM pedidos WHERE valor_centavos > 0 AND status IN ('paga','cancelada') AND criado_em >= ?`).bind(desde).all(),
    todos(env.DB.prepare('SELECT codigo, usuario_id, usuario FROM lancamentos WHERE em >= ?').bind(desde)),
    todos(env.DB.prepare('SELECT * FROM fin_vendedores')),
  ]);
  const existentes = new Map((await todos(env.DB.prepare('SELECT codigo, situacao FROM fin_recebimentos WHERE em >= ?').bind(desde))).map((r) => [r.codigo, r.situacao]));
  const quem = new Map(lan.map((l) => [l.codigo, l])), taxa = new Map(pct.map((p) => [p.usuario_id, p])), st = [];
  for (const r of [...v.results, ...a.results]) {
    const sit = existentes.get(r.codigo);
    if (r.status === 'cancelada') { if (sit && sit !== 'cancelado') st.push(env.DB.prepare(`UPDATE fin_recebimentos SET situacao = 'cancelado', comissao_centavos = 0 WHERE codigo = ?`).bind(r.codigo)); continue; }
    if (sit) continue;
    const l = quem.get(r.codigo);
    st.push(env.DB.prepare('INSERT OR IGNORE INTO fin_recebimentos (codigo, produto, cliente, usuario_id, vendedor, valor_centavos, forma, parcelas, em, comissao_pct) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(r.codigo, r.produto, r.nome, l?.usuario_id ?? null, l?.usuario ?? 'Site', r.valor_centavos, r.forma, r.parcelas ?? 1, r.em, (l && taxa.get(l.usuario_id)?.[r.produto + '_pct']) ?? null));
  }
  await lote(env, st);
}

// Conciliação: lê os pagamentos no Mercado Pago (só leitura) e casa com as vendas.
export async function conciliar(env) {
  if (env.MP_ACCESS_TOKEN) {
    const ultima = Number(await cfg(env, 'mp_ultima', 0)), agora = Date.now();
    if (agora - ultima < 5 * 6e4) return;
    const ini = Number(await cfg(env, 'controle_inicio', agora));
    // Volta 1 hora a cada leitura para não perder pagamento que o Mercado Pago demora a mostrar.
    const de = new Date(ultima ? ultima - 36e5 : ini).toISOString(), ate = new Date(agora).toISOString();
    const conta = (env.MP_ACCESS_TOKEN.match(/-(\d+)$/) || [])[1] || null;
    for (let pos = 0; pos < 1000; pos += 50) {
      const r = await fetch(`https://api.mercadopago.com/v1/payments/search?sort=date_last_updated&criteria=asc&range=date_last_updated&begin_date=${de}&end_date=${ate}&limit=50&offset=${pos}`, { headers: { authorization: `Bearer ${env.MP_ACCESS_TOKEN}` } });
      if (!r.ok) { console.error('MP busca', r.status); return; } // não avança o relógio: tenta de novo no próximo minuto
      const d = await r.json(), ps = (d.results || []).map((p) => lerPagamentoMP(p, conta)).filter((p) => p && p.em >= ini);
      await lote(env, ps.map((p) => env.DB.prepare(`INSERT INTO mp_pagamentos (id, em, valor_centavos, liquido_centavos, liberacao, forma, ref, descricao, situacao) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET situacao = excluded.situacao, liquido_centavos = excluded.liquido_centavos, liberacao = excluded.liberacao`).bind(p.id, p.em, p.valor_centavos, p.liquido_centavos, p.liberacao, p.forma, p.ref, p.descricao, p.situacao)));
      if ((d.results || []).length < 50) break;
    }
    await env.DB.prepare(`INSERT OR REPLACE INTO config (chave, valor) VALUES ('mp_ultima', ?)`).bind(String(agora)).run();
  }
  const [vendas, pags] = await Promise.all([
    todos(env.DB.prepare(`SELECT codigo, produto, valor_centavos, forma, em FROM fin_recebimentos WHERE situacao = 'aguardando'`)),
    todos(env.DB.prepare(`SELECT * FROM mp_pagamentos WHERE codigo IS NULL AND ignorado = 0 AND situacao = 'aprovado'`)),
  ]);
  const st = [];
  for (const [codigo, id] of casar(vendas, pags)) {
    const p = pags.find((y) => y.id === id);
    st.push(marcarConferido(env, codigo, p.liquido_centavos ?? p.valor_centavos, id, 'Automático'), env.DB.prepare('UPDATE mp_pagamentos SET codigo = ? WHERE id = ?').bind(codigo, id));
  }
  // Dinheiro devolvido no Mercado Pago tira a comissão da venda.
  st.push(env.DB.prepare(`UPDATE fin_recebimentos SET situacao = 'cancelado', comissao_centavos = 0 WHERE situacao = 'conferido' AND mp_id IN (SELECT id FROM mp_pagamentos WHERE situacao = 'estornado')`));
  await lote(env, st);
}

const uma = async (env, chave) => (await env.DB.prepare('INSERT OR IGNORE INTO avisos_enviados (codigo, em) VALUES (?, ?)').bind(chave, Date.now()).run()).meta.changes > 0;

// Pedido por e-mail. A resposta do fornecedor vai para quem cuida das compras (config compras_email), que também recebe cópia.
async function emailPedido(env, f, itens, chave) {
  const para = await cfg(env, 'compras_email');
  if (!env.RESEND_API_KEY || !para) return false;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const texto = textoPedido(f.contato, itens) + '\n\nBasta responder a este e-mail. O pedido só vale depois da nossa confirmação.\n\nVinícola ANSEHI';
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': chave },
    body: JSON.stringify({ from: 'Vinícola ANSEHI <compras@ansehi.com.br>', to: [f.email], cc: [para], reply_to: para, subject: 'Pedido da Vinícola ANSEHI', text: texto, html: `<div style="font:16px/1.5 sans-serif;color:#2a0c00">${esc(texto).replace(/\n/g, '<br>')}</div>` }),
  }).catch(() => null);
  if (!r?.ok) console.error('e-mail de compra', r?.status);
  return !!r?.ok;
}

// Segunda-feira, 8h: a lista da semana. Quem tem e-mail automático já recebe o pedido; o resto vai no aviso, pronto para enviar.
// Nos outros dias, às 8h, só avisa se faltar algo para uma visita já vendida.
export async function rotina8h(env, avisar, agora = Date.now()) {
  const br = new Date(agora - 3 * 36e5), dia = br.toISOString().slice(0, 10);
  if (br.getUTCHours() < 8 || br.getUTCHours() > 20) return;
  if (await env.DB.prepare('SELECT 1 AS x FROM avisos_enviados WHERE codigo = ?').bind('controle8h:' + dia).first()) return;
  if (!(await uma(env, 'controle8h:' + dia))) return;
  await lembrarCashback(env).catch((e) => console.error('lembrete', e));
  const vencem = await env.DB.prepare('SELECT COUNT(*) AS n, SUM(valor_centavos) AS v FROM fin_contas WHERE pago_em IS NULL AND vencimento <= ?').bind(dia).first();
  if (vencem.n) await avisar(env, ['socio'], { titulo: 'Contas para pagar hoje', corpo: `${vencem.n} conta(s), total de ${brl(vencem.v)}.`, tag: 'contas', url: URL_CONTROLE + '/#financeiro' });
  if (br.getUTCDay() !== 1) {
    const falta = (await verEstoque(env)).itens.filter((i) => i.contado_em && i.esperado > 0 && i.saldo + i.a_caminho < i.esperado);
    if (falta.length) await avisar(env, ['socio', 'operacao'], { titulo: 'Vai faltar para a próxima visita', corpo: falta.slice(0, 4).map((i) => i.nome).join(', ') + (falta.length > 4 ? ` e mais ${falta.length - 4}` : ''), tag: 'falta', url: URL_CONTROLE + '/#compras' });
    return;
  }
  const { lista } = await verCompras(env);
  if (!lista.length) return;
  const enviados = [], resta = [];
  for (const g of lista) {
    if (g.fornecedor?.auto && g.fornecedor.email && await emailPedido(env, g.fornecedor, g.itens, `compra-${dia}-${g.fornecedor.id}`)) {
      await criarCompra(env, g.fornecedor, g.itens, 'email', 'Automático');
      enviados.push(g.fornecedor.nome);
    } else resta.push(...g.itens);
  }
  const corpo = [enviados.length && `Pedido enviado por e-mail: ${enviados.join(', ')}.`, resta.length && `Falta pedir: ${resta.slice(0, 4).map((i) => `${i.nome} (${textoQtd(i.qtd, i.unidade)})`).join(', ')}${resta.length > 4 ? ` e mais ${resta.length - 4}` : ''}.`].filter(Boolean).join(' ');
  await avisar(env, ['socio', 'operacao'], { titulo: 'Lista de compras da semana', corpo, tag: 'compras', url: URL_CONTROLE + '/#compras' });
}

export async function cronControle(env, avisar) {
  // Cada parte é independente: se uma falhar, as outras seguem.
  for (const f of [baixarVisitas, baixarAdocoes, juntarRecebimentos, conciliar, (e) => rotina8h(e, avisar)]) try { await f(env); } catch (e) { console.error('controle', f.name, e); }
}
