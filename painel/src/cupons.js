// Cupons dos Embaixadores ANSEHI e repasse das comissões.
// Os cupons ficam no banco ansehi-reservas (VISITA), lido pelos dois sites; o controle de repasse fica no DB do painel.
// Equipe: /api/cupons (GET resumo do mês, POST ativar), /api/cupons/<id> (POST editar), /api/repasses (POST marcar pago).
// Embaixador (sem login, pela chave secreta da carteira): /carteira/<chave> (página) e /api/carteira/<chave> (GET/POST).

import { PODE, limitesMes, hojeISO, lerChave, idPlaca, chaveDe, BANCADAS, qtd, cpfValido } from './regras.js';

const soDig = (x) => String(x || '').replace(/\D/g, '');

export const TETO = { visita: 25, adote: 15 };
export const OPCOES = { visita: [10, 15, 20], adote: [5, 10] }; // desconto do seguidor; comissão = teto - desconto
const SITES = { visita: 'https://visita.ansehi.com.br/?c=', adote: 'https://adote.ansehi.com.br/?c=' };

const json = (dados, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
export const normalizarCupom = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
const mesAtual = () => hojeISO().slice(0, 7);
const mesValido = (m) => (/^\d{4}-\d{2}$/.test(m || '') ? m : mesAtual());

function chaveNova() {
  const a = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(24))].map((b) => a[b % a.length]).join('');
}

// Código já usado por outro embaixador ou por uma cortesia do site de visitas?
async function codigoLivre(env, codigo, embId) {
  const c = await env.VISITA.prepare('SELECT embaixador_id FROM cupons_emb WHERE codigo = ?').bind(codigo).first();
  if (c && c.embaixador_id !== embId) return false;
  const k = await env.VISITA.prepare('SELECT codigo FROM cupons WHERE upper(codigo) = ?').bind(codigo).first().catch(() => null);
  return !k;
}

async function sugerirCodigo(env, nome, embId) {
  const partes = String(nome || '').split(/\s+/).map(normalizarCupom).filter((p) => p.length >= 2);
  const tentativas = [partes[0], partes.slice(0, 2).join(''), partes.join('')].filter((c) => c && c.length >= 4);
  for (const c of tentativas) if (await codigoLivre(env, c.slice(0, 20), embId)) return c.slice(0, 20);
  const base = (partes[0] || 'ANSEHI').slice(0, 16);
  for (let i = 2; i < 100; i++) if (await codigoLivre(env, base + i, embId)) return base + i;
  return 'EMB' + embId;
}

// Valida e grava mudanças de código e divisão (usado pela equipe e pela carteira do embaixador).
async function salvarCupom(env, cupom, b) {
  const novo = { ...cupom };
  if ('desc_visita' in b) {
    const d = Number(b.desc_visita);
    if (!OPCOES.visita.includes(d)) return { erro: 'Divisão da Visita inválida.' };
    novo.desc_visita = d;
  }
  if ('desc_adote' in b) {
    const d = Number(b.desc_adote);
    if (!OPCOES.adote.includes(d)) return { erro: 'Divisão do Adote inválida.' };
    novo.desc_adote = d;
  }
  if ('codigo' in b) {
    const c = normalizarCupom(b.codigo);
    if (c.length < 4) return { erro: 'O cupom precisa de 4 a 20 letras ou números.' };
    if (c !== cupom.codigo) {
      if (!(await codigoLivre(env, c, cupom.embaixador_id))) return { erro: `O cupom ${c} já está em uso. Escolha outro.` };
      // O código antigo continua valendo: quem já tem o link não perde o desconto.
      await env.VISITA.prepare('INSERT OR IGNORE INTO cupons_emb (codigo, embaixador_id, criado_em) VALUES (?,?,?)').bind(c, cupom.embaixador_id, Date.now()).run();
      novo.codigo = c;
    }
  }
  if ('ativo' in b) novo.ativo = b.ativo ? 1 : 0;
  await env.VISITA.prepare('UPDATE embaixadores_cupom SET codigo=?, desc_visita=?, desc_adote=?, ativo=?, atualizado_em=? WHERE embaixador_id=?')
    .bind(novo.codigo, novo.desc_visita, novo.desc_adote, novo.ativo, Date.now(), cupom.embaixador_id).run();
  return { cupom: novo };
}

// Taxas do Mercado Pago (em %), cadastradas pela equipe: { pix: 0.99, cartao: { "1": 4.98, "2": ..., "12": ... } }.
// A comissão do embaixador é calculada sobre o valor líquido (decisão do Gustavo, 18/12/2026).
export async function lerTaxas(env) {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'taxas_mp'").first();
  try { return r ? JSON.parse(r.valor) : { pix: null, cartao: {} }; } catch { return { pix: null, cartao: {} }; }
}
export function taxaDe(taxas, forma, parcelas) {
  if (forma === 'pix') return taxas.pix;
  const c = taxas.cartao || {};
  const n = Math.max(1, Number(parcelas) || 1);
  return c[n] ?? null;
}

// Vendas pagas com cupom de embaixador (Visita + Adote) num intervalo.
async function vendas(env, ini, fim, embId) {
  const filtro = embId ? ' AND embaixador_id = ?' : '';
  const args = embId ? [ini, fim, embId] : [ini, fim];
  const [v, a] = await Promise.all([
    env.VISITA.prepare(`SELECT 'visita' AS produto, codigo, nome, data AS detalhe, valor_centavos, forma, parcelas, cupom_emb, embaixador_id, desconto_pct, comissao_pct, criado_em, cpf
      FROM reservas WHERE status = 'paga' AND embaixador_id IS NOT NULL AND criado_em >= ? AND criado_em < ?${filtro}`).bind(...args).all(),
    env.ADOTE.prepare(`SELECT 'adote' AS produto, codigo, nome, plano AS detalhe, valor_centavos, forma, parcelas, cupom_emb, embaixador_id, desconto_pct, comissao_pct, criado_em, cpf
      FROM pedidos WHERE status = 'paga' AND embaixador_id IS NOT NULL AND criado_em >= ? AND criado_em < ?${filtro}`).bind(...args).all(),
  ]);
  const taxas = await lerTaxas(env);
  // Compra feita com o CPF do próprio embaixador não gera comissão (o desconto do cupom continua valendo).
  const cpfEmb = Object.fromEntries((await env.DB.prepare('SELECT id, cpf FROM embaixadores WHERE cpf IS NOT NULL').all()).results.map((e) => [e.id, e.cpf]));
  return [...v.results, ...a.results]
    .map(({ cpf, ...x }) => {
      const taxa = taxaDe(taxas, x.forma, x.parcelas);
      const liquido = Math.round(x.valor_centavos * (1 - (taxa || 0) / 100));
      const autocompra = !!(cpfEmb[x.embaixador_id] && soDig(cpf) === cpfEmb[x.embaixador_id]);
      return { ...x, taxa_pct: taxa, taxa_ok: taxa != null, liquido_centavos: liquido, autocompra, comissao_centavos: autocompra ? 0 : Math.round((liquido * (x.comissao_pct || 0)) / 100) };
    })
    .sort((x, y) => y.criado_em - x.criado_em);
}

function links(codigo) {
  return { visita: SITES.visita + codigo, adote: SITES.adote + codigo };
}

// ---------- Equipe (logada) ----------
export async function rotasCupons(req, env, u, url, registrar) {
  if (!PODE.embaixadores.includes(u.perfil)) return erro('Sem acesso.', 403);
  const p = url.pathname, m = req.method;

  if (p === '/api/cupons' && m === 'GET') {
    const mes = mesValido(url.searchParams.get('mes'));
    const [ini, fim] = limitesMes(mes);
    const [cupons, lista, pagos] = await Promise.all([
      env.VISITA.prepare('SELECT * FROM embaixadores_cupom ORDER BY codigo').all(),
      vendas(env, ini, fim),
      env.DB.prepare('SELECT * FROM repasses WHERE mes = ?').bind(mes).all(),
    ]);
    const nomes = Object.fromEntries((await env.DB.prepare('SELECT id, nome, instagram, whatsapp, videira, placa_frase, placa_nome, placa_conf_em, placa_feita_em, genero, desde, cpf, (foto IS NOT NULL) AS tem_foto FROM embaixadores').all()).results.map((e) => [e.id, e]));
    const pagoDe = Object.fromEntries(pagos.results.map((r) => [r.embaixador_id, r]));
    const itens = cupons.results.map((c) => {
      const vs = lista.filter((x) => x.embaixador_id === c.embaixador_id);
      return {
        ...c, emb: nomes[c.embaixador_id] || null, links: links(c.codigo),
        vendas: vs.length, vendido_centavos: vs.reduce((s, x) => s + x.valor_centavos, 0),
        comissao_centavos: vs.reduce((s, x) => s + x.comissao_centavos, 0), repasse: pagoDe[c.embaixador_id] || null,
      };
    });
    return json({ mes, itens, vendas: lista.map((x) => ({ ...x, emb: nomes[x.embaixador_id]?.nome || null })), teto: TETO, opcoes: OPCOES, taxas: await lerTaxas(env), videos: await lerVideos(env) });
  }

  if (p === '/api/cupons' && m === 'POST') {
    const b = (await req.json().catch(() => null)) || {};
    const emb = await env.DB.prepare('SELECT id, nome FROM embaixadores WHERE id = ?').bind(Number(b.embaixador_id)).first();
    if (!emb) return erro('Perfil não encontrado.', 404);
    const ja = await env.VISITA.prepare('SELECT * FROM embaixadores_cupom WHERE embaixador_id = ?').bind(emb.id).first();
    if (ja) return json({ ok: true, cupom: ja });
    const codigo = await sugerirCodigo(env, emb.nome, emb.id), agora = Date.now();
    await env.VISITA.batch([
      env.VISITA.prepare('INSERT INTO embaixadores_cupom (embaixador_id, nome, codigo, desc_visita, desc_adote, token, ativo, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,1,?,?)')
        .bind(emb.id, emb.nome, codigo, 10, 5, chaveNova(), agora, agora),
      env.VISITA.prepare('INSERT OR IGNORE INTO cupons_emb (codigo, embaixador_id, criado_em) VALUES (?,?,?)').bind(codigo, emb.id, agora),
    ]);
    await registrar(env, u, 'ativou cupom de embaixador', emb.nome, { codigo });
    return json({ ok: true, cupom: await env.VISITA.prepare('SELECT * FROM embaixadores_cupom WHERE embaixador_id = ?').bind(emb.id).first() });
  }

  if (p === '/api/cupons/taxas' && m === 'POST') {
    if (u.perfil !== 'socio') return erro('Só sócio muda as taxas.', 403);
    const b = (await req.json().catch(() => null)) || {};
    const num = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(',', '.')); return n >= 0 && n < 50 ? Math.round(n * 100) / 100 : NaN; };
    const t = { pix: num(b.pix), cartao: {} };
    for (let i = 1; i <= 12; i++) t.cartao[i] = num(b.cartao?.[i]);
    if (Number.isNaN(t.pix) || Object.values(t.cartao).some(Number.isNaN)) return erro('Taxa inválida. Use números como 4,98.');
    await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('taxas_mp', ?)").bind(JSON.stringify(t)).run();
    await registrar(env, u, 'mudou as taxas do Mercado Pago', 'comissão de embaixador', t);
    return json({ ok: true, taxas: t });
  }
  if (p === '/api/cupons/videos' && m === 'POST') {
    if (u.perfil !== 'socio') return erro('Só sócio muda os vídeos.', 403);
    const b = (await req.json().catch(() => null)) || {};
    const lista = String(b.texto || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((l) => l[0] && l[1])
      .map(([titulo, url]) => ({ titulo: titulo.slice(0, 80), url })).filter((v) => /^(https:\/\/|\/app-vid\/)/.test(v.url)).slice(0, 20);
    await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('emb_videos', ?)").bind(JSON.stringify(lista)).run();
    await registrar(env, u, 'mudou os vídeos do app do embaixador', 'embaixadores', lista);
    return json({ ok: true, videos: lista });
  }
  const px = p.match(/^\/api\/cupons\/(\d+)\/placa$/);
  if (px && m === 'POST') return await salvarPlacaEquipe(env, u, Number(px[1]), (await req.json().catch(() => null)) || {}, registrar);
  const vx = p.match(/^\/api\/cupons\/(\d+)\/videira$/);
  if (vx && m === 'POST') return await salvarVideiraEmb(env, u, Number(vx[1]), (await req.json().catch(() => null)) || {}, registrar);
  const x = p.match(/^\/api\/cupons\/(\d+)$/);
  if (x && m === 'POST') {
    const cupom = await env.VISITA.prepare('SELECT * FROM embaixadores_cupom WHERE embaixador_id = ?').bind(Number(x[1])).first();
    if (!cupom) return erro('Cupom não encontrado.', 404);
    const b = (await req.json().catch(() => null)) || {};
    if (b.nova_chave) {
      const token = chaveNova();
      await env.VISITA.prepare('UPDATE embaixadores_cupom SET token=?, atualizado_em=? WHERE embaixador_id=?').bind(token, Date.now(), cupom.embaixador_id).run();
      await registrar(env, u, 'trocou link da carteira', cupom.nome, null);
      return json({ ok: true, cupom: { ...cupom, token } });
    }
    const r = await salvarCupom(env, cupom, b);
    if (r.erro) return erro(r.erro);
    await registrar(env, u, 'editou cupom de embaixador', cupom.nome, b);
    return json({ ok: true, cupom: r.cupom });
  }

  if (p === '/api/repasses' && m === 'POST') {
    const b = (await req.json().catch(() => null)) || {};
    const id = Number(b.embaixador_id), mes = mesValido(b.mes);
    const cupom = await env.VISITA.prepare('SELECT nome FROM embaixadores_cupom WHERE embaixador_id = ?').bind(id).first();
    if (!cupom) return erro('Cupom não encontrado.', 404);
    if (b.pago) {
      const [ini, fim] = limitesMes(mes);
      const valor = (await vendas(env, ini, fim, id)).reduce((s, v) => s + v.comissao_centavos, 0);
      await env.DB.prepare('INSERT OR REPLACE INTO repasses (embaixador_id, mes, valor_centavos, pago_em, por) VALUES (?,?,?,?,?)')
        .bind(id, mes, valor, Date.now(), u.nome).run();
      await registrar(env, u, 'marcou repasse pago', cupom.nome, { mes, valor_centavos: valor });
    } else {
      await env.DB.prepare('DELETE FROM repasses WHERE embaixador_id = ? AND mes = ?').bind(id, mes).run();
      await registrar(env, u, 'desmarcou repasse', cupom.nome, { mes });
    }
    return json({ ok: true });
  }
  return erro('Rota não encontrada', 404);
}

// ---------- Carteira do embaixador (sem login, pela chave) ----------
export async function rotasCarteira(req, env, token, sub) {
  const cupom = await env.VISITA.prepare('SELECT * FROM embaixadores_cupom WHERE token = ? AND ativo = 1').bind(token).first();
  if (!cupom) return erro('Carteira não encontrada. Fale com a equipe ANSEHI.', 404);
  if (sub === '/videiras') return json(await videirasLivresEmb(env));
  if (req.method === 'POST') {
    const b = (await req.json().catch(() => null)) || {};
    if (b.placa) return await confirmarPlaca(env, cupom, b.placa);
    if ('cpf' in b) return await salvarCpfEmb(env, cupom, b.cpf);
    const r = await salvarCupom(env, cupom, { ...('codigo' in b ? { codigo: b.codigo } : {}), ...('desc_visita' in b ? { desc_visita: b.desc_visita } : {}), ...('desc_adote' in b ? { desc_adote: b.desc_adote } : {}) });
    if (r.erro) return erro(r.erro);
    await env.DB.prepare('INSERT INTO historico (em, usuario, acao, alvo, detalhe) VALUES (?,?,?,?,?)')
      .bind(Date.now(), cupom.nome, 'embaixador mudou o cupom na carteira', cupom.nome, JSON.stringify(b).slice(0, 2000)).run();
    return json({ ok: true });
  }
  // Últimos 6 meses
  const meses = [];
  let [y, mm] = mesAtual().split('-').map(Number);
  for (let i = 0; i < 6; i++) { meses.push(`${y}-${String(mm).padStart(2, '0')}`); if (--mm === 0) { mm = 12; y--; } }
  const ini = limitesMes(meses[meses.length - 1])[0], fim = limitesMes(meses[0])[1];
  const lista = await vendas(env, ini, fim, cupom.embaixador_id);
  const pagos = Object.fromEntries((await env.DB.prepare('SELECT mes, pago_em FROM repasses WHERE embaixador_id = ?').bind(cupom.embaixador_id).all()).results.map((r) => [r.mes, r.pago_em]));
  const mesDe = (t) => hojeISO(t).slice(0, 7);
  const resumo = meses.map((m) => {
    const vs = lista.filter((v) => mesDe(v.criado_em) === m);
    return { mes: m, vendas: vs.length, comissao_centavos: vs.reduce((s, v) => s + v.comissao_centavos, 0), pago_em: pagos[m] || null };
  });
  const emb = await env.DB.prepare('SELECT nome, videira, placa_nome, placa_frase, placa_conf_em, desde, cpf FROM embaixadores WHERE id = ?').bind(cupom.embaixador_id).first();
  return json({
    placa: emb ? { nome: emb.placa_nome || limparNome(emb.nome), frase: emb.placa_frase || '', videira: idPlaca(emb.videira || ''), desde: emb.desde, confirmada_em: emb.placa_conf_em || null } : null,
    videos: await lerVideos(env),
    cpf_ok: !!(emb && emb.cpf), // o CPF em si nunca volta para o app
    nome: cupom.nome, codigo: cupom.codigo, desc_visita: cupom.desc_visita, desc_adote: cupom.desc_adote,
    teto: TETO, opcoes: OPCOES, links: links(cupom.codigo), resumo,
    // Sem nome ou contato do cliente: só o que o embaixador precisa para conferir.
    vendas: lista.slice(0, 30).map((v) => ({ produto: v.produto, em: v.criado_em, valor_centavos: v.valor_centavos, liquido_centavos: v.liquido_centavos, desconto_pct: v.desconto_pct, comissao_pct: v.comissao_pct, comissao_centavos: v.comissao_centavos, autocompra: v.autocompra })),
  });
}

// ---------- Videira do embaixador e app ----------
// O embaixador ganha uma videira (placa + app), sem plano, vinhos, cashback ou demais benefícios de padrinho.
// A videira fica marcada como apadrinhada no banco do Adote com o código EMB-<id>, para não ser vendida.
async function salvarVideiraEmb(env, u, id, b, registrar) {
  const emb = await env.DB.prepare('SELECT * FROM embaixadores WHERE id = ?').bind(id).first();
  if (!emb) return erro('Perfil não encontrado.', 404);
  const chave = chaveDe(b.videira, 'cf');
  if (!lerChave(chave)) return erro('Videira inválida. Use o formato da placa, por exemplo Raiz F3 #27.');
  const agora = Date.now();
  if (chave !== emb.videira && !(await reservarVideiraEmb(env, emb, chave, u.perfil === 'socio', agora)))
    return erro(`A videira ${idPlaca(chave)} não está livre${u.perfil === 'socio' ? '' : ' (reservadas pela ANSEHI só um sócio usa)'}. Escolha outra.`, 409);
  const frase = String(b.placa_frase ?? emb.placa_frase ?? '').trim().slice(0, 80) || null;
  const genero = b.genero === 'f' ? 'f' : 'm';
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(b.desde || '') ? b.desde : (emb.desde || hojeISO());
  await env.DB.prepare('UPDATE embaixadores SET videira = ?, placa_frase = ?, genero = ?, desde = ?, atualizado_em = ? WHERE id = ?')
    .bind(chave, frase, genero, desde, agora, id).run();
  await registrar(env, u, 'definiu videira do embaixador', emb.nome, { videira: idPlaca(chave), frase });
  return json({ ok: true, videira: chave, placa: idPlaca(chave) });
}

// ---------- Placa e boas-vindas do embaixador ----------
const limparNome = (n) => String(n || '').replace(/\s*\(.*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
export const LIM_PLACA = { nome: 40, frase: 90 };
// Foto: JPEG em data URL, já reduzida no celular (360 px). Até ~200 KB.
const fotoValida = (f) => typeof f === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f) && f.length < 280000;

// Vídeos da aba Embaixador do app. A equipe troca em Influência › Cupons e repasses (só sócio).
const VIDEOS_PADRAO = [
  { titulo: 'Convite para a Visita Fundadora', url: '/app-vid/convite.mp4' },
  { titulo: 'Quem já visitou conta', url: '/app-vid/ja-visitou.mp4' },
];
async function lerVideos(env) {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'emb_videos'").first().catch(() => null);
  try { return r ? JSON.parse(r.valor) : VIDEOS_PADRAO; } catch { return VIDEOS_PADRAO; }
}

// Videiras que o embaixador pode escolher: todas as Cabernet Franc sem padrinho, inclusive as reservadas pela ANSEHI
// (a reserva existe para escassez e para os embaixadores). Pendentes de pagamento ainda válidas ficam de fora.
async function videirasLivresEmb(env) {
  const ocup = new Set((await env.ADOTE.prepare(
    "SELECT chave FROM videiras WHERE situacao = 'apadrinhada' OR (situacao = 'pendente' AND expira_em > ?)").bind(Date.now()).all()).results.map((r) => r.chave));
  return {
    bancadas: BANCADAS.map((nome) => ({
      nome,
      fileiras: [1, 2, 3].map((f) => {
        const livres = [];
        for (let n = 1; n <= qtd(nome, f, 'cf'); n++) if (!ocup.has(`${nome}|${f}|cf|${n}`)) livres.push(n);
        return { f, livres };
      }),
    })),
  };
}

// Marca a videira como do embaixador (EMB-<id>) no banco do Adote, se ainda estiver livre. reservadaOk: aceita as reservadas pela ANSEHI.
async function reservarVideiraEmb(env, emb, chave, reservadaOk, agora) {
  const codigo = 'EMB-' + emb.id;
  const r = await env.ADOTE.prepare(
    `INSERT INTO videiras (chave, situacao, codigo, nota, atualizado_em) VALUES (?, 'apadrinhada', ?, ?, ?)
     ON CONFLICT(chave) DO UPDATE SET situacao = 'apadrinhada', codigo = excluded.codigo, nota = excluded.nota, expira_em = NULL, atualizado_em = excluded.atualizado_em
     WHERE (videiras.situacao = 'reservada' AND ? = 1) OR (videiras.situacao = 'pendente' AND videiras.expira_em <= excluded.atualizado_em) OR videiras.codigo = excluded.codigo`)
    .bind(chave, codigo, 'Embaixador: ' + emb.nome, agora, reservadaOk ? 1 : 0).run();
  if (!r.meta.changes) return false;
  if (emb.videira && emb.videira !== chave) await env.ADOTE.prepare('DELETE FROM videiras WHERE chave = ? AND codigo = ?').bind(emb.videira, codigo).run();
  return true;
}

// O embaixador confirma nome e frase da placa uma vez (tela de boas-vindas do app). Depois, só a equipe muda.
// Se a equipe não definiu a videira, ele escolhe na mesma tela e a videira vai junto.
async function confirmarPlaca(env, cupom, b) {
  const emb = await env.DB.prepare('SELECT * FROM embaixadores WHERE id = ?').bind(cupom.embaixador_id).first();
  if (!emb) return erro('Perfil não encontrado.', 404);
  if (emb.placa_conf_em && emb.videira) return erro('A sua placa já foi confirmada. Para mudar, fale com a equipe ANSEHI.', 409);
  const nome = limparNome(b.nome).slice(0, LIM_PLACA.nome), frase = String(b.frase || '').replace(/\s+/g, ' ').trim().replace(/^["“”]+|["“”]+$/g, '').slice(0, LIM_PLACA.frase);
  if (nome.length < 2) return erro('Escreva o nome que vai na placa.');
  if (frase.length < 3) return erro('Escreva a frase da placa.');
  const cpf = emb.cpf || soDig(b.cpf);
  if (!cpfValido(cpf)) return erro('Confira o seu CPF. Ele é usado para o repasse das comissões.');
  if (b.aceite !== true) return erro('Confirme que conferiu o nome e a frase.');
  if (b.foto && !fotoValida(b.foto)) return erro('Não deu para usar essa foto. Tente outra.');
  const agora = Date.now();
  let videira = emb.videira, desde = emb.desde;
  if (!videira) {
    const v = lerChave(b.videira);
    if (!v || v.uva !== 'cf') return erro('Escolha a sua videira.');
    if (!(await reservarVideiraEmb(env, emb, b.videira, true, agora))) return erro('Essa videira acabou de ser escolhida por outra pessoa. Escolha outra.', 409);
    videira = b.videira; desde = hojeISO();
  }
  await env.DB.prepare(`UPDATE embaixadores SET placa_nome = ?, placa_frase = ?, placa_conf_em = ?, foto = COALESCE(?, foto), videira = ?, desde = ?, cpf = ?, atualizado_em = ? WHERE id = ?`)
    .bind(nome, frase, agora, b.foto || null, videira, desde, cpf, agora, emb.id).run();
  await env.DB.prepare('INSERT INTO historico (em, usuario, acao, alvo, detalhe) VALUES (?,?,?,?,?)')
    .bind(agora, emb.nome, 'embaixador confirmou a placa', emb.nome, JSON.stringify({ nome, frase, foto: !!b.foto })).run();
  return json({ ok: true, placa: { nome, frase, confirmada_em: agora, videira: idPlaca(videira) } });
}

// Embaixador que confirmou a placa antes do CPF existir informa só o CPF (uma vez; depois só a equipe muda).
async function salvarCpfEmb(env, cupom, valor) {
  const emb = await env.DB.prepare('SELECT id, nome, cpf FROM embaixadores WHERE id = ?').bind(cupom.embaixador_id).first();
  if (!emb) return erro('Perfil não encontrado.', 404);
  if (emb.cpf) return json({ ok: true });
  const cpf = soDig(valor);
  if (!cpfValido(cpf)) return erro('CPF inválido. Confira os números.');
  await env.DB.prepare('UPDATE embaixadores SET cpf = ?, atualizado_em = ? WHERE id = ?').bind(cpf, Date.now(), emb.id).run();
  await env.DB.prepare('INSERT INTO historico (em, usuario, acao, alvo, detalhe) VALUES (?,?,?,?,?)').bind(Date.now(), emb.nome, 'embaixador informou o CPF', emb.nome, '{}').run();
  return json({ ok: true });
}

// Equipe: corrigir a placa, trocar a foto, marcar a placa como feita (arte pronta / enviada à gráfica) ou liberar nova confirmação.
async function salvarPlacaEquipe(env, u, id, b, registrar) {
  const emb = await env.DB.prepare('SELECT * FROM embaixadores WHERE id = ?').bind(id).first();
  if (!emb) return erro('Perfil não encontrado.', 404);
  const sets = [], vals = [];
  if ('placa_nome' in b) { sets.push('placa_nome = ?'); vals.push(limparNome(b.placa_nome).slice(0, LIM_PLACA.nome) || null); }
  if ('placa_frase' in b) { sets.push('placa_frase = ?'); vals.push(String(b.placa_frase || '').trim().slice(0, LIM_PLACA.frase) || null); }
  if ('foto' in b) { if (b.foto && !fotoValida(b.foto)) return erro('Foto inválida.'); sets.push('foto = ?'); vals.push(b.foto || null); }
  if ('cpf' in b) { const c = soDig(b.cpf); if (c && !cpfValido(c)) return erro('CPF inválido.'); sets.push('cpf = ?'); vals.push(c || null); }
  if ('feita' in b) { sets.push('placa_feita_em = ?'); vals.push(b.feita ? Date.now() : null); }
  if (b.reabrir) { sets.push('placa_conf_em = NULL', 'placa_feita_em = NULL'); }
  if (!sets.length) return erro('Nada para salvar.');
  await env.DB.prepare(`UPDATE embaixadores SET ${sets.join(', ')}, atualizado_em = ? WHERE id = ?`).bind(...vals, Date.now(), id).run();
  await registrar(env, u, 'editou a placa do embaixador', emb.nome, { ...b, cpf: 'cpf' in b ? (b.cpf ? 'alterado' : 'removido') : undefined, foto: 'foto' in b ? (b.foto ? 'nova' : 'removida') : undefined });
  return json({ ok: true });
}

// Foto do embaixador para o app (/app-foto/<id>.jpg). Fotos de perfil públicas de criadores, sem dado sensível.
export async function servirFotoEmb(env, id) {
  const r = await env.DB.prepare('SELECT foto FROM embaixadores WHERE id = ?').bind(id).first();
  if (!r || !r.foto) return new Response('', { status: 404 });
  const bin = Uint8Array.from(atob(r.foto.split(',')[1]), (c) => c.charCodeAt(0));
  return new Response(bin, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=300' } });
}

const htmlResp = (h, status = 200) => new Response(h, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
const paginaSimples = (tit, txt) => htmlResp(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>ANSEHI</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#431400;color:#F6EEDC;font:17px/1.5 system-ui,sans-serif;text-align:center;padding:24px;box-sizing:border-box}img{width:150px}h1{font:400 26px/1.2 Georgia,serif;margin:20px 0 8px}p{max-width:34ch;margin:0 auto;opacity:.85}a{color:#DBDF71}</style></head><body><div><img src="/app-img/logo.png" alt="ANSEHI Vinícola"><h1>${tit}</h1><p>${txt}</p></div></body></html>`);

export async function servirAppEmbaixador(req, env, url, token, sufixo) {
  if (!sufixo) return Response.redirect(`${url.origin}/app/${token}/`, 302);
  const cupom = await env.VISITA.prepare('SELECT * FROM embaixadores_cupom WHERE token = ? AND ativo = 1').bind(token).first();
  if (!cupom) return paginaSimples('Link não encontrado', 'Este link não está ativo. Fale com a equipe ANSEHI pelo <a href="https://wa.me/5531998322656">WhatsApp</a>.');
  if (sufixo === '/manifest.webmanifest') {
    return new Response(JSON.stringify({ name: 'Meu trimestre ANSEHI', short_name: 'ANSEHI', id: `/app/${token}/`, start_url: `/app/${token}/`, scope: `/app/${token}/`, display: 'standalone', background_color: '#140802', theme_color: '#140802',
      icons: [{ src: '/app-img/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/app-img/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] }),
    { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' } });
  }
  const emb = await env.DB.prepare('SELECT * FROM embaixadores WHERE id = ?').bind(cupom.embaixador_id).first();
  if (!emb) return paginaSimples('Link não encontrado', 'Este link não está ativo. Fale com a equipe ANSEHI pelo <a href="https://wa.me/5531998322656">WhatsApp</a>.');
  // Sem videira: o app abre e o embaixador escolhe a dele na abertura.
  const v = lerChave(emb.videira) || { bancada: '', fileira: 0, numero: 0 };
  const [y, mm, d] = (emb.videira && emb.desde ? emb.desde : hojeISO()).split('-');
  const nome = limparNome(emb.nome), fu = (e) => (e.tem_foto || e.foto ? `/app-foto/${e.id}.jpg?v=${e.atualizado_em || 0}` : null);
  const row = { t: emb.genero === 'f' ? 'Madrinha' : 'Padrinho', id: 'emb-' + emb.id, nome: emb.placa_nome || nome, ola: nome.split(/\s+/)[0], b: v.bancada, f: v.fileira, p: v.numero, d: `${d}/${mm}/${y}`,
    q: emb.placa_frase || 'Uma videira para contar a história da ANSEHI desde o começo.', foto: null, fu: fu(emb), plano: null, em: [], cb: null, emb: 1, ct: token,
    onb: emb.placa_conf_em && emb.videira ? 0 : 1, vsel: emb.videira ? 0 : 1, pn: emb.placa_nome || nome, qf: emb.placa_frase || '', cpfok: emb.cpf ? 1 : 0, ig: emb.instagram || '' };
  // Lista "Embaixadores ANSEHI": quem já tem cupom ativo e videira.
  const ativos = new Set((await env.VISITA.prepare('SELECT embaixador_id FROM embaixadores_cupom WHERE ativo = 1').all()).results.map((r) => r.embaixador_id));
  const lista = (await env.DB.prepare("SELECT id, nome, instagram, placa_frase, placa_nome, atualizado_em, (foto IS NOT NULL) AS tem_foto FROM embaixadores WHERE videira IS NOT NULL AND coalesce(tipo, '') <> 'teste' ORDER BY nome").all()).results
    .filter((e) => ativos.has(e.id)).map((e) => ({ nome: limparNome(e.nome), ig: e.instagram || '', foto: fu(e), q: e.placa_frase || '', r: '' }));
  const tpl = await (await env.ASSETS.fetch(new Request(new URL('/app-emb', url)))).text();
  const js = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
  const page = tpl.replace('/*__M__*/', js(row)).replace('/*__EMB__*/', lista.map(js).join(',\n '))
    .replace('<head>', `<head>\n<script>try{localStorage.setItem('ansehi_app_emb','${token}')}catch(e){}</script>`);
  return htmlResp(page);
}
