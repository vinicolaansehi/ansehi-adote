// Painel ANSEHI (painel.ansehi.com.br): Visita Fundadora + Adote uma Videira num lugar só.
// Bancos: DB = ansehi-painel (equipe, histórico, padrinhos, cashback), VISITA = ansehi-reservas, ADOTE = ansehi-adote.
// A cada minuto (cron) o painel traz os padrinhos novos do site do Adote e lança o cashback das compras pagas.

import {
  PLANOS, VISITA as VISITA_PLANO, BANCADAS, qtd, lerChave, idPlaca, videirasDoPlano, cpfValido,
  TURMAS, CAPACIDADE, EVENTOS_VISITA, capacidadeTurma, CASHBACK_PCT, PERFIS, PODE, CANAIS, EMBLEMAS_CAMPO,
  hojeISO, limitesMes, gerarCodigoVisita, gerarCodigoAdote, chaveDe, cashbackDe, canalDoSite,
} from './regras.js';
import { chavesVapid, avisar } from './push.js';
import { vigiarSites, checarTodos } from './monitor.js';
import { rotasProspeccao, servirMaterial, avisarRetornos } from './prospeccao.js';
import { semearMateriais } from './materiais-iniciais.js';
import { rotasEmbaixadores } from './embaixadores.js';
import { rotasCupons, rotasCarteira, servirAppEmbaixador, servirFotoEmb } from './cupons.js';
import { cadastrarClube, rotasClube } from './clube.js';
import { rotasControle, cronControle } from './controle.js';

const SESSAO_DIAS = 180;
const CONVITE_DIAS = 7;
const COOKIE = 'painel_sessao';

const json = (dados, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const limpar = (s, max = 120) => String(s ?? '').trim().slice(0, max);
const soDigitos = (s, max = 20) => limpar(s, max).replace(/\D/g, '');
const centavos = (v) => Math.max(0, Math.round(Number(String(v ?? '0').replace(',', '.')) * 100) || 0);
const pode = (u, acao) => PODE[acao].includes(u.perfil);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      // cafeevinho.ansehi.com.br (e o antigo forms.ansehi.com.br): só o formulário do Clube do Café, sem nada do painel.
      if (url.hostname === 'cafeevinho.ansehi.com.br' || url.hostname === 'forms.ansehi.com.br') {
        if (p === '/api/clube-cafe' && req.method === 'POST') return mesmaOrigem(req, url) ? await cadastrarClube(req, env) : erro('Origem inválida.', 403);
        if (p === '/' || p === '/clube' || p === '/cafe') return env.ASSETS.fetch(new Request(new URL('/clube/', url), req));
        if (p.startsWith('/clube/')) return env.ASSETS.fetch(req);
        return new Response('Não encontrado', { status: 404 });
      }
      // controle.ansehi.com.br: estoque, vendas da loja e financeiro. Mesmo login do painel, tela própria.
      if (url.hostname === 'controle.ansehi.com.br' && p === '/') return env.ASSETS.fetch(new Request(new URL('/controle/', url), req));
      if (p.startsWith('/exportar/')) return await exportar(env, url);
      const mat = p.match(/^\/m\/([A-Za-z0-9_-]{10,})$/);
      if (mat) return await servirMaterial(env, mat[1]);
      // Carteira do embaixador: página e dados abertos pela chave secreta, sem login.
      // A API também atende o app dos padrinhos (relatorio.ansehi.com.br), por isso vem antes da checagem de origem.
      if (/^\/carteira\/[A-Za-z0-9]{16,}$/.test(p)) return env.ASSETS.fetch(new Request(new URL('/carteira', url), req));
      const cart = p.match(/^\/api\/carteira\/([A-Za-z0-9]{16,})(\/videiras)?$/);
      if (cart) return comCors(req, req.method === 'OPTIONS' ? new Response(null, { status: 204 }) : await rotasCarteira(req, env, cart[1], cart[2]));
      // App do embaixador (o mesmo app dos padrinhos, com a aba Carteira), montado na hora com os dados do painel.
      const app = p.match(/^\/app\/([A-Za-z0-9]{16,})(\/|\/manifest\.webmanifest)?$/);
      if (app) return await servirAppEmbaixador(req, env, url, app[1], app[2]);
      const fo = p.match(/^\/app-foto\/(\d+)\.jpg$/);
      if (fo) return await servirFotoEmb(env, Number(fo[1]));
      if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);
      if (req.method === 'POST' && !mesmaOrigem(req, url)) return erro('Origem inválida.', 403);

      if (p === '/api/entrar' && req.method === 'POST') return await entrar(req, env);
      if (p === '/api/sair' && req.method === 'POST') return await sair(req, env);
      const conv = p.match(/^\/api\/convite\/([A-Za-z0-9_-]{20,})$/);
      if (conv) return req.method === 'GET' ? await verConvite(conv[1], env) : await aceitarConvite(conv[1], req, env);

      const u = await usuarioDe(req, env);
      if (!u) return erro('Entre de novo.', 401);
      return await api(req, env, ctx, url, u);
    } catch (e) {
      console.error(e);
      return erro('Erro interno. Tente de novo em instantes.', 500);
    }
  },
  async scheduled(_ev, env, ctx) {
    ctx.waitUntil(Promise.allSettled([sincronizar(env, true), avisarVendas(env), avisarRetornos(env), semearMateriais(env), avisarAbandonos(env), avisarCupomEmAlta(env), vigiarSites(env), confirmarLancadas(env), cronControle(env, avisar)]));
  },
};

const ORIGENS_APP = ['https://relatorio.ansehi.com.br', 'https://painel.ansehi.com.br'];
function comCors(req, resp) {
  const o = req.headers.get('origin');
  if (!o || !ORIGENS_APP.includes(o)) return resp;
  const r = new Response(resp.body, resp);
  r.headers.set('access-control-allow-origin', o);
  r.headers.set('access-control-allow-methods', 'GET, POST, OPTIONS');
  r.headers.set('access-control-allow-headers', 'content-type');
  r.headers.set('vary', 'origin');
  return r;
}

function mesmaOrigem(req, url) {
  const o = req.headers.get('origin');
  return !o || o === url.origin;
}

async function api(req, env, ctx, url, u) {
  const p = url.pathname, m = req.method;
  const corpo = async () => (await req.json().catch(() => null)) || {};

  if (p === '/api/eu') return json({ usuario: publico(u), perfis: PERFIS, canais: CANAIS, emblemas: EMBLEMAS_CAMPO, planos: planosPublicos(), bancadas: BANCADAS, turmas: TURMAS, pode: Object.fromEntries(Object.keys(PODE).map((k) => [k, pode(u, k)])) });
  if (p.startsWith('/api/prospeccao') || p.startsWith('/api/materiais')) return await rotasProspeccao(req, env, u, url, registrar);
  if (p.startsWith('/api/embaixadores')) return await rotasEmbaixadores(req, env, u, url, registrar);
  if (p.startsWith('/api/cupons') || p === '/api/repasses') return await rotasCupons(req, env, u, url, registrar);
  if (p === '/api/vigia') return pode(u, 'equipe') ? json({ sites: await checarTodos() }) : erro('Só sócios.', 403);
  if (p.startsWith('/api/clube-cafe')) return await rotasClube(req, env, u, url, pode(u, 'clube'));
  if (p.startsWith('/api/controle/')) return await rotasControle(req, env, u, url, registrar, avisar);
  if (p === '/api/inicio') return await inicio(env, url);

  if (p === '/api/visita' && m === 'GET') return await listarVisitas(env, url);
  if (p === '/api/visita' && m === 'POST') return await lancarVisita(env, u, await corpo());
  let x = p.match(/^\/api\/visita\/([A-Z0-9-]+)\/(cancelar|checkin)$/);
  const rm = p.match(/^\/api\/visita\/([A-Z0-9-]+)\/remarcar$/);
  if (rm && m === 'POST') return await remarcarVisita(env, u, rm[1], await corpo());
  if (x && m === 'POST') return x[2] === 'cancelar' ? await cancelarVisita(env, u, x[1]) : await checkin(env, u, x[1], await corpo());
  if (p === '/api/visita/datas' && m === 'GET') return await listarDatas(env);
  if (p === '/api/visita/datas' && m === 'POST') return await salvarData(env, u, await corpo());

  if (p === '/api/adote' && m === 'GET') return await listarAdocoes(env);
  if (p === '/api/adote' && m === 'POST') return await lancarAdocao(env, u, await corpo());
  if (p === '/api/adote/ocupadas' && m === 'GET') return await ocupadas(env, url);
  if (p === '/api/adote/videira' && m === 'POST') return await mudarVideira(env, u, await corpo());
  x = p.match(/^\/api\/adote\/(AUV-[A-Z0-9]+)\/cancelar$/);
  if (x && m === 'POST') return await cancelarAdocao(env, u, x[1]);

  if (p === '/api/padrinhos' && m === 'GET') { await sincronizar(env); return await listarPadrinhos(env); }
  if (p === '/api/padrinhos' && m === 'POST') return await salvarPadrinho(env, u, null, await corpo());
  x = p.match(/^\/api\/padrinhos\/(\d+)$/);
  if (x && m === 'GET') return await fichaPadrinho(env, Number(x[1]));
  if (x && m === 'POST') return await salvarPadrinho(env, u, Number(x[1]), await corpo());
  if (p === '/api/cashback' && m === 'POST') return await lancarCashback(env, u, await corpo());

  if (p === '/api/equipe' && m === 'GET') return await listarEquipe(env, u);
  if (p === '/api/equipe' && m === 'POST') return await convidar(env, u, await corpo(), url);
  x = p.match(/^\/api\/equipe\/(\d+)(\/convite)?$/);
  if (x && m === 'POST') return x[2] ? await novoConvite(env, u, Number(x[1]), url) : await mudarPessoa(env, u, Number(x[1]), await corpo());
  if (p === '/api/avisos/chave' && m === 'GET') return json({ chave: (await chavesVapid(env)).publica });
  if (p === '/api/avisos' && m === 'POST') return await inscrever(env, u, await corpo());
  if (p === '/api/avisos/sair' && m === 'POST') return await desinscrever(env, u, await corpo());
  if (p === '/api/avisos/teste' && m === 'POST') return await avisoTeste(env, u);
  if (p === '/api/historico' && m === 'GET') return await listarHistorico(env, u);
  if (p === '/api/exportar' && m === 'GET') return await linksExportar(env, u, url);
  return erro('Rota não encontrada', 404);
}

const publico = (u) => ({ id: u.id, nome: u.nome, email: u.email, perfil: u.perfil });
const planosPublicos = () => Object.fromEntries(Object.entries(PLANOS).map(([k, v]) => [k, { nome: v.nome, centavos: v.centavos, uvas: v.uvas, cashback: CASHBACK_PCT[k] }]));

async function registrar(env, u, acao, alvo, detalhe) {
  await env.DB.prepare('INSERT INTO historico (em, usuario, acao, alvo, detalhe) VALUES (?,?,?,?,?)')
    .bind(Date.now(), u.nome || u, acao, alvo || null, detalhe ? JSON.stringify(detalhe).slice(0, 2000) : null).run();
}

async function config(env, chave, padrao) {
  const r = await env.DB.prepare('SELECT valor FROM config WHERE chave = ?').bind(chave).first();
  return r ? r.valor : padrao;
}

// ---------- Login ----------

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const aleatorio = (n = 24) => b64url(crypto.getRandomValues(new Uint8Array(n)));
async function sha256(txt) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function hashSenha(senha, sal) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(sal), iterations: 100000 }, k, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function abrirSessao(env, usuarioId) {
  const token = aleatorio(32), agora = Date.now();
  await env.DB.prepare('INSERT INTO sessoes (token_hash, usuario_id, expira_em, criado_em) VALUES (?,?,?,?)')
    .bind(await sha256(token), usuarioId, agora + SESSAO_DIAS * 864e5, agora).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSAO_DIAS * 86400}`;
}

async function usuarioDe(req, env) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`));
  if (!m) return null;
  return env.DB.prepare(`SELECT u.* FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ? AND s.expira_em > ? AND u.ativo = 1`)
    .bind(await sha256(m[1]), Date.now()).first();
}

async function entrar(req, env) {
  const b = (await req.json().catch(() => null)) || {};
  const email = limpar(b.email, 120).toLowerCase(), senha = String(b.senha || '');
  const u = await env.DB.prepare('SELECT * FROM usuarios WHERE email = ? AND ativo = 1').bind(email).first();
  if (!u || !u.senha_hash || !iguais(await hashSenha(senha, u.senha_sal), u.senha_hash)) return erro('E-mail ou senha não conferem.', 401);
  const cookie = await abrirSessao(env, u.id);
  await env.DB.prepare('DELETE FROM sessoes WHERE expira_em < ?').bind(Date.now()).run();
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': cookie } });
}

async function sair(req, env) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`));
  if (m) await env.DB.prepare('DELETE FROM sessoes WHERE token_hash = ?').bind(await sha256(m[1])).run();
  return new Response('{"ok":true}', { headers: { 'content-type': 'application/json', 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` } });
}

async function lerConvite(token, env) {
  return env.DB.prepare('SELECT * FROM usuarios WHERE convite_hash = ? AND convite_expira > ? AND ativo = 1').bind(await sha256(token), Date.now()).first();
}
async function verConvite(token, env) {
  const u = await lerConvite(token, env);
  if (!u) return erro('Este convite expirou ou já foi usado. Peça um novo a um sócio.', 404);
  return json({ nome: u.nome, perfil: PERFIS[u.perfil], email: u.email || '' });
}
async function aceitarConvite(token, req, env) {
  const u = await lerConvite(token, env);
  if (!u) return erro('Este convite expirou ou já foi usado. Peça um novo a um sócio.', 404);
  const b = (await req.json().catch(() => null)) || {};
  const email = limpar(b.email, 120).toLowerCase(), senha = String(b.senha || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return erro('Informe um e-mail válido.');
  if (senha.length < 8) return erro('A senha precisa ter pelo menos 8 caracteres.');
  const outro = await env.DB.prepare('SELECT id FROM usuarios WHERE email = ? AND id != ?').bind(email, u.id).first();
  if (outro) return erro('Este e-mail já está em uso por outra pessoa da equipe.');
  const sal = aleatorio(16);
  await env.DB.prepare('UPDATE usuarios SET email = ?, senha_hash = ?, senha_sal = ?, convite_hash = NULL, convite_expira = NULL WHERE id = ?')
    .bind(email, await hashSenha(senha, sal), sal, u.id).run();
  await env.DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(u.id).run();
  await registrar(env, u, 'criou o acesso', email);
  const cookie = await abrirSessao(env, u.id);
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': cookie } });
}

// ---------- Equipe ----------

async function listarEquipe(env, u) {
  if (!pode(u, 'equipe')) return erro('Só sócios.', 403);
  const { results } = await env.DB.prepare('SELECT id, nome, email, perfil, ativo, senha_hash IS NOT NULL AS acesso, convite_expira, criado_em FROM usuarios ORDER BY ativo DESC, nome').all();
  return json({ equipe: results });
}
async function criarConvite(env, id, url) {
  const token = aleatorio(24);
  await env.DB.prepare('UPDATE usuarios SET convite_hash = ?, convite_expira = ? WHERE id = ?').bind(await sha256(token), Date.now() + CONVITE_DIAS * 864e5, id).run();
  return `${url.origin}/#convite=${token}`;
}
async function convidar(env, u, b, url) {
  if (!pode(u, 'equipe')) return erro('Só sócios.', 403);
  const nome = limpar(b.nome, 60), perfil = b.perfil;
  if (nome.length < 2) return erro('Informe o nome.');
  if (!PERFIS[perfil]) return erro('Escolha o perfil.');
  const r = await env.DB.prepare('INSERT INTO usuarios (nome, perfil, criado_em) VALUES (?,?,?)').bind(nome, perfil, Date.now()).run();
  const link = await criarConvite(env, r.meta.last_row_id, url);
  await registrar(env, u, 'convidou', nome, { perfil });
  return json({ link, nome });
}
async function novoConvite(env, u, id, url) {
  if (!pode(u, 'equipe')) return erro('Só sócios.', 403);
  const p = await env.DB.prepare('SELECT nome FROM usuarios WHERE id = ?').bind(id).first();
  if (!p) return erro('Pessoa não encontrada.', 404);
  const link = await criarConvite(env, id, url);
  await registrar(env, u, 'gerou novo link de acesso', p.nome);
  return json({ link, nome: p.nome });
}
async function mudarPessoa(env, u, id, b) {
  if (!pode(u, 'equipe')) return erro('Só sócios.', 403);
  if (id === u.id && (b.ativo === false || (b.perfil && b.perfil !== 'socio'))) return erro('Você não pode tirar o próprio acesso de sócio.');
  const p = await env.DB.prepare('SELECT * FROM usuarios WHERE id = ?').bind(id).first();
  if (!p) return erro('Pessoa não encontrada.', 404);
  const perfil = PERFIS[b.perfil] ? b.perfil : p.perfil, ativo = b.ativo === undefined ? p.ativo : b.ativo ? 1 : 0;
  await env.DB.prepare('UPDATE usuarios SET perfil = ?, ativo = ? WHERE id = ?').bind(perfil, ativo, id).run();
  if (!ativo) await env.DB.prepare('DELETE FROM sessoes WHERE usuario_id = ?').bind(id).run();
  await registrar(env, u, ativo ? 'mudou perfil' : 'tirou o acesso', p.nome, { perfil });
  return json({ ok: true });
}
async function listarHistorico(env, u) {
  if (!pode(u, 'historico')) return erro('Só sócios e operação.', 403);
  const { results } = await env.DB.prepare('SELECT * FROM historico ORDER BY id DESC LIMIT 200').all();
  return json({ historico: results });
}

// ---------- Início ----------

const rotuloOrigem = (o) => (!o || o === 'site' ? 'Site' : o === 'adote' ? 'Cortesia de padrinho' : o === 'ket' ? 'Ket' : o);

// Canal de chegada das vendas do site (bio, anúncio...), lido de meta_ctx em cada banco.
async function canaisSite(db, cods) {
  const m = new Map();
  for (let i = 0; i < cods.length; i += 90) {
    const parte = cods.slice(i, i + 90);
    try {
      const { results } = await db.prepare(`SELECT codigo, dados FROM meta_ctx WHERE codigo IN (${parte.map(() => '?').join(',')})`).bind(...parte).all();
      results.forEach((r) => { try { m.set(r.codigo, JSON.parse(r.dados)); } catch {} });
    } catch { /* banco sem meta_ctx */ }
  }
  return (c) => canalDoSite(m.get(c));
}
const ehSite = (o) => !o || o === 'site';
const rotuloCom = (o, canal) => (ehSite(o) ? `Site · ${canal}` : rotuloOrigem(o));

async function inicio(env, url) {
  const mes = /^\d{4}-\d{2}$/.test(url.searchParams.get('mes') || '') ? url.searchParams.get('mes') : hojeISO().slice(0, 7);
  const [ini, fim] = limitesMes(mes);
  const hoje = hojeISO(), ate = new Date(Date.parse(hoje) + 7 * 864e5).toISOString().slice(0, 10);
  const [vis, ado, prox, saldo] = await Promise.all([
    env.VISITA.prepare(`SELECT codigo, data, turma, nome, pessoas, valor_centavos, forma, origem, criado_em FROM reservas WHERE status = 'paga' AND criado_em >= ? AND criado_em < ?`).bind(ini, fim).all(),
    env.ADOTE.prepare(`SELECT codigo, plano, nome, valor_centavos, forma, origem, criado_em FROM pedidos WHERE status = 'paga' AND criado_em >= ? AND criado_em < ?`).bind(ini, fim).all(),
    env.VISITA.prepare(`SELECT data, turma, SUM(pessoas) AS pessoas, COUNT(*) AS reservas FROM reservas WHERE status = 'paga' AND data BETWEEN ? AND ? GROUP BY data, turma ORDER BY data, turma`).bind(hoje, ate).all(),
    env.DB.prepare(`SELECT COALESCE(SUM(CASE tipo WHEN 'credito' THEN valor_centavos ELSE -valor_centavos END),0) AS v FROM cashback`).first(),
  ]);
  const [cv, ca] = await Promise.all([
    canaisSite(env.VISITA, vis.results.filter((r) => ehSite(r.origem)).map((r) => r.codigo)),
    canaisSite(env.ADOTE, ado.results.filter((r) => ehSite(r.origem)).map((r) => r.codigo)),
  ]);
  vis.results.forEach((r) => { r.origem = rotuloCom(r.origem, cv(r.codigo)); });
  ado.results.forEach((r) => { r.origem = rotuloCom(r.origem, ca(r.codigo)); });
  const origens = {};
  const somar = (o, v) => { const k = rotuloOrigem(o); origens[k] = origens[k] || { vendas: 0, valor: 0 }; origens[k].vendas++; origens[k].valor += v; };
  vis.results.forEach((r) => somar(r.origem, r.valor_centavos));
  ado.results.forEach((r) => somar(r.origem, r.valor_centavos));
  const planos = {};
  ado.results.forEach((r) => { planos[r.plano] = (planos[r.plano] || 0) + 1; });
  const ultimas = [
    ...vis.results.map((r) => ({ produto: 'visita', codigo: r.codigo, nome: r.nome, valor: r.valor_centavos, origem: rotuloOrigem(r.origem), em: r.criado_em, detalhe: `${r.data.split('-').reverse().join('/')} ${TURMAS[r.turma]} · ${r.pessoas} pessoa(s)` })),
    ...ado.results.map((r) => ({ produto: 'adote', codigo: r.codigo, nome: r.nome, valor: r.valor_centavos, origem: rotuloOrigem(r.origem), em: r.criado_em, detalhe: PLANOS[r.plano]?.nome })),
  ].sort((a, b) => b.em - a.em).slice(0, 20);
  return json({
    mes,
    visita: { vendas: vis.results.filter((r) => r.valor_centavos > 0).length, cortesias: vis.results.filter((r) => !r.valor_centavos).length, pessoas: vis.results.reduce((s, r) => s + r.pessoas, 0), valor: vis.results.reduce((s, r) => s + r.valor_centavos, 0) },
    adote: { vendas: ado.results.length, valor: ado.results.reduce((s, r) => s + r.valor_centavos, 0), planos },
    origens, proximas: prox.results.map((r) => ({ ...r, turma: TURMAS[r.turma] })), cashbackAberto: saldo.v, ultimas,
  });
}

// ---------- Visita Fundadora ----------

async function capacidadeDe(env, data, turma) {
  const r = await env.VISITA.prepare('SELECT aberta, capacidade FROM datas WHERE data = ?').bind(data).first();
  return capacidadeTurma(data, turma, r?.capacidade);
}

async function listarVisitas(env, url) {
  const de = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('de') || '') ? url.searchParams.get('de') : hojeISO();
  const agora = Date.now();
  const { results } = await env.VISITA.prepare(
    `SELECT codigo, data, turma, nome, whatsapp, email, cpf, adultos, jovens, criancas, pessoas, valor_centavos, forma, status, origem, obs, criado_em
     FROM reservas WHERE data >= ? AND (status IN ('paga','cancelada') OR (status = 'pendente' AND expira_em > ?)) ORDER BY data, turma, criado_em LIMIT 1000`).bind(de, agora).all();
  const cods = results.map((r) => r.codigo);
  const extras = await mapaExtras(env, cods);
  const canal = await canaisSite(env.VISITA, results.filter((r) => ehSite(r.origem)).map((r) => r.codigo));
  return json({ de, reservas: results.map((r) => ({ ...r, turma_rotulo: TURMAS[r.turma], origem_rotulo: rotuloCom(r.origem, canal(r.codigo)), ...extras(r.codigo) })) });
}

// Canal, quem lançou e check-in de uma lista de códigos.
async function mapaExtras(env, cods) {
  if (!cods.length) return () => ({});
  const lan = new Map(), chk = new Map();
  for (let i = 0; i < cods.length; i += 90) {
    const parte = cods.slice(i, i + 90), q = parte.map(() => '?').join(',');
    const [a, b] = await Promise.all([
      env.DB.prepare(`SELECT codigo, usuario, canal FROM lancamentos WHERE codigo IN (${q})`).bind(...parte).all(),
      env.DB.prepare(`SELECT codigo, usuario, em, faltou FROM checkins WHERE codigo IN (${q})`).bind(...parte).all(),
    ]);
    a.results.forEach((r) => lan.set(r.codigo, r));
    b.results.forEach((r) => chk.set(r.codigo, r));
  }
  return (c) => ({ canal: CANAIS[lan.get(c)?.canal] || null, lancado_por: lan.get(c)?.usuario || null, checkin: chk.get(c)?.faltou === 0 ? chk.get(c) : null, faltou: !!chk.get(c)?.faltou });
}

async function lancarVisita(env, u, b) {
  const data = limpar(b.data, 10), turma = Number(b.turma);
  const adultos = Number(b.adultos) | 0, jovens = Number(b.jovens) | 0, criancas = Number(b.criancas) | 0;
  const pessoas = adultos + jovens + criancas;
  const nome = limpar(b.nome), whatsapp = soDigitos(b.whatsapp), cpf = soDigitos(b.cpf, 14), email = limpar(b.email).toLowerCase();
  const canal = CANAIS[b.canal] ? b.canal : 'outro';
  const forma = ['pix', 'cartao', 'dinheiro', 'cortesia'].includes(b.forma) ? b.forma : 'pix';
  const valor = forma === 'cortesia' ? 0 : centavos(b.valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !(turma >= 0 && turma < TURMAS.length)) return erro('Escolha a data e o horário.');
  if (data < hojeISO()) return erro('Essa data já passou.');
  if (adultos < 1 || jovens < 0 || criancas < 0) return erro('É preciso pelo menos um adulto.');
  if (jovens + criancas > 0 && EVENTOS_VISITA[data]?.soAdultos && EVENTOS_VISITA[data].turma === turma) return erro('Este evento é só para maiores de 18 anos.');
  if (nome.length < 3) return erro('Informe o nome do cliente.');
  if (whatsapp.length < 10) return erro('Informe o WhatsApp com DDD.');
  if (cpf && !cpfValido(cpf)) return erro('CPF inválido. Confira os números (ou deixe em branco).');
  if (forma !== 'cortesia' && !valor) return erro('Informe o valor pago.');
  const forcar = b.forcar === true && pode(u, 'cancelar');
  const cap = await capacidadeDe(env, data, turma);
  const codigo = gerarCodigoVisita(data), agora = Date.now();
  const obs = limpar(b.obs, 300) || null;
  const r = await env.VISITA.prepare(
    `INSERT INTO reservas (codigo, data, turma, adultos, jovens, criancas, pessoas, nome, email, whatsapp, cpf, valor_centavos, forma, status, origem, obs, criado_em, atualizado_em)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,'paga',?,?,?,?
     WHERE ? = 1 OR (SELECT COALESCE(SUM(pessoas),0) FROM reservas WHERE data = ? AND turma = ? AND (status = 'paga' OR (status = 'pendente' AND expira_em > ?))) + ? <= ?`)
    .bind(codigo, data, turma, adultos, jovens, criancas, pessoas, nome, email || null, whatsapp, cpf || null, valor, forma, u.nome, obs, agora, agora,
      forcar ? 1 : 0, data, turma, agora, pessoas, cap).run();
  if (!r.meta.changes) return erro(pode(u, 'cancelar') ? 'Não há vagas suficientes nessa turma. Marque "lançar mesmo sem vaga" para forçar.' : 'Não há vagas suficientes nessa turma. Fale com um sócio.', 409);
  await env.DB.prepare('INSERT INTO lancamentos (codigo, produto, usuario_id, usuario, canal, em) VALUES (?,?,?,?,?,?)').bind(codigo, 'visita', u.id, u.nome, canal, agora).run();
  await registrar(env, u, 'lançou visita', codigo, { data, turma: TURMAS[turma], pessoas, valor, forma, canal });
  if (cpf) await sincronizar(env, true);
  let enviado = false;
  if (email) {
    enviado = await enviarConfirmacao(codigo, email);
    if (enviado) await env.DB.prepare('INSERT OR IGNORE INTO avisos_enviados (codigo, em) VALUES (?, ?)').bind('email:' + codigo, Date.now()).run();
  }
  return json({ codigo, email: enviado, tem_email: !!email });
}

// E-mail de confirmação da Visita Fundadora: quem manda é o site (visita.ansehi.com.br), com o mesmo modelo das compras.
async function enviarConfirmacao(codigo, email) {
  const resp = await fetch(`https://visita.ansehi.com.br/api/reservas/${codigo}/reenviar`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, tipo: 'confirmacao' }),
  }).catch(() => null);
  return !!resp?.ok;
}

// Rede de segurança (cron): toda visita lançada pela equipe (venda ou cortesia) com e-mail e data futura
// recebe a confirmação uma vez. Cobre envios que falharam na hora e lançamentos feitos antes desta regra.
async function confirmarLancadas(env) {
  const { results } = await env.DB.prepare(`SELECT l.codigo FROM lancamentos l LEFT JOIN avisos_enviados a ON a.codigo = 'email:' || l.codigo
    WHERE l.produto = 'visita' AND a.codigo IS NULL AND l.em > ? ORDER BY l.em LIMIT 10`).bind(Date.now() - 14 * 864e5).all();
  for (const { codigo } of results) {
    const r = await env.VISITA.prepare('SELECT email, data, status FROM reservas WHERE codigo = ?').bind(codigo).first();
    const marcar = () => env.DB.prepare('INSERT OR IGNORE INTO avisos_enviados (codigo, em) VALUES (?, ?)').bind('email:' + codigo, Date.now()).run();
    if (!r || r.status !== 'paga' || !r.email || r.data < hojeISO()) { await marcar(); continue; }
    if (await enviarConfirmacao(codigo, r.email)) await marcar();
  }
}

async function cancelarVisita(env, u, codigo) {
  if (!pode(u, 'cancelar')) return erro('Só sócios podem cancelar.', 403);
  const r = await env.VISITA.prepare(`UPDATE reservas SET status = 'cancelada', atualizado_em = ? WHERE codigo = ? AND status != 'cancelada'`).bind(Date.now(), codigo).run();
  if (!r.meta.changes) return erro('Reserva não encontrada ou já cancelada.', 404);
  await registrar(env, u, 'cancelou visita', codigo);
  return json({ ok: true });
}

// Remarcar: muda data e horário de uma reserva paga, conferindo vagas na turma nova (sem contar a própria reserva).
// Não mexe em atualizado_em (senão o aviso de venda dispara de novo). Zera o lembrete e manda ao cliente a confirmação com a data nova.
async function remarcarVisita(env, u, codigo, b) {
  const data = limpar(b.data, 10), turma = Number(b.turma);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !(turma >= 0 && turma < TURMAS.length)) return erro('Escolha a nova data e o horário.');
  if (data < hojeISO()) return erro('Essa data já passou.');
  const atual = await env.VISITA.prepare('SELECT codigo, data, turma, pessoas, adultos, email, status FROM reservas WHERE codigo = ?').bind(codigo).first();
  if (!atual || atual.status !== 'paga') return erro('Só dá para remarcar reserva paga.', 404);
  if (atual.data === data && atual.turma === turma) return erro('A reserva já está nessa data e horário.');
  if (atual.pessoas > atual.adultos && EVENTOS_VISITA[data]?.soAdultos && EVENTOS_VISITA[data].turma === turma) return erro('Este evento é só para maiores de 18 anos.');
  const forcar = b.forcar === true && pode(u, 'cancelar');
  const cap = await capacidadeDe(env, data, turma), agora = Date.now();
  const r = await env.VISITA.prepare(
    `UPDATE reservas SET data = ?, turma = ?, lembrete_em = NULL WHERE codigo = ? AND status = 'paga'
     AND (? = 1 OR (SELECT COALESCE(SUM(pessoas),0) FROM reservas WHERE data = ? AND turma = ? AND codigo != ? AND (status = 'paga' OR (status = 'pendente' AND expira_em > ?))) + ? <= ?)`)
    .bind(data, turma, codigo, forcar ? 1 : 0, data, turma, codigo, agora, atual.pessoas, cap).run();
  if (!r.meta.changes) return erro(pode(u, 'cancelar') ? 'Não há vagas suficientes nessa turma. Marque "remarcar mesmo sem vaga" para forçar.' : 'Não há vagas suficientes nessa turma. Fale com um sócio.', 409);
  await env.DB.prepare('DELETE FROM checkins WHERE codigo = ? AND faltou = 1').bind(codigo).run(); // nova data, começa sem falta
  await registrar(env, u, 'remarcou visita', codigo, { de: `${atual.data} ${TURMAS[atual.turma]}`, para: `${data} ${TURMAS[turma]}` });
  const email = b.avisar !== false && atual.email ? await enviarConfirmacao(codigo, atual.email) : false;
  return json({ ok: true, email, tem_email: !!atual.email });
}

async function checkin(env, u, codigo, b) {
  if (!pode(u, 'checkin')) return erro('Seu perfil não faz check-in.', 403);
  if (b.desfazer) await env.DB.prepare('DELETE FROM checkins WHERE codigo = ?').bind(codigo).run();
  // Quem foi marcado como ausente e chegou depois vira check-in, e o contrário também.
  else await env.DB.prepare('INSERT INTO checkins (codigo, usuario, em, faltou) VALUES (?,?,?,?) ON CONFLICT(codigo) DO UPDATE SET usuario = excluded.usuario, em = excluded.em, faltou = excluded.faltou WHERE faltou != excluded.faltou').bind(codigo, u.nome, Date.now(), b.faltou ? 1 : 0).run();
  await registrar(env, u, b.desfazer ? 'desfez check-in' : b.faltou ? 'marcou que não compareceu' : 'fez check-in', codigo);
  return json({ ok: true });
}

// Datas: sábados a partir do início das vendas (mesma regra do site de visitas), mais as datas abertas ou fechadas à mão.
async function listarDatas(env) {
  const inicioVendas = env.VISITA_INICIO || '2027-01-02';
  const dias = String(env.VISITA_DIAS_SEMANA || '6').split(',').map(Number);
  const hoje = hojeISO(), ini = inicioVendas > hoje ? inicioVendas : hoje;
  const fimT = Date.parse(ini) + 186 * 864e5;
  const { results: extras } = await env.VISITA.prepare('SELECT data, aberta, capacidade FROM datas WHERE data >= ?').bind(hoje).all();
  const { results: occ } = await env.VISITA.prepare(`SELECT data, turma, SUM(pessoas) AS p FROM reservas WHERE data >= ? AND (status = 'paga' OR (status = 'pendente' AND expira_em > ?)) GROUP BY data, turma`).bind(hoje, Date.now()).all();
  const mapa = new Map(extras.map((r) => [r.data, r]));
  const ocup = {};
  occ.forEach((r) => { (ocup[r.data] = ocup[r.data] || [0, 0, 0])[r.turma] = r.p; });
  const datas = new Set(extras.map((r) => r.data));
  for (let t = Date.parse(ini); t <= fimT; t += 864e5) if (dias.includes(new Date(t).getUTCDay())) datas.add(new Date(t).toISOString().slice(0, 10));
  Object.keys(ocup).forEach((d) => datas.add(d));
  const lista = [...datas].sort().map((d) => {
    const e = mapa.get(d), padrao = dias.includes(new Date(Date.parse(d)).getUTCDay()) && d >= inicioVendas;
    return { data: d, aberta: e ? e.aberta === 1 : padrao, capacidade: e?.capacidade || CAPACIDADE, manual: !!e, turmas: ocup[d] || [0, 0, 0],
      vagas: TURMAS.map((_, i) => capacidadeTurma(d, i, e?.capacidade)), evento: EVENTOS_VISITA[d] || null };
  });
  return json({ datas: lista });
}

async function salvarData(env, u, b) {
  if (!pode(u, 'datas')) return erro('Seu perfil não muda datas.', 403);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.data || '')) return erro('Data inválida.');
  const cap = Math.min(200, Math.max(1, Number(b.capacidade) || CAPACIDADE));
  await env.VISITA.prepare('INSERT INTO datas (data, aberta, capacidade) VALUES (?,?,?) ON CONFLICT(data) DO UPDATE SET aberta = excluded.aberta, capacidade = excluded.capacidade')
    .bind(b.data, b.aberta ? 1 : 0, cap).run();
  await registrar(env, u, b.aberta ? 'abriu data' : 'fechou data', b.data, { capacidade: cap });
  return json({ ok: true });
}

// ---------- Adote uma Videira ----------

async function listarAdocoes(env) {
  const { results } = await env.ADOTE.prepare(
    `SELECT codigo, plano, cf, alv, presente, placa_nome, placa_frase, placa2_nome, placa2_frase, nome, cpf, email, whatsapp, valor_centavos, forma, parcelas, status, obs, imagem_ok, origem, cupom_visita, criado_em
     FROM pedidos WHERE status IN ('paga','cancelada') OR (status = 'pendente' AND expira_em > ?) ORDER BY criado_em DESC LIMIT 1000`).bind(Date.now()).all();
  const { results: sit } = await env.ADOTE.prepare(
    `SELECT substr(chave, 1, instr(chave, '|') - 1) AS bancada, CASE WHEN chave LIKE '%|alv|%' THEN 'alv' ELSE 'cf' END AS uva, situacao, COUNT(*) AS n
     FROM videiras WHERE situacao != 'pendente' OR expira_em > ? GROUP BY 1, 2, 3`).bind(Date.now()).all();
  const extras = await mapaExtras(env, results.map((r) => r.codigo));
  const canal = await canaisSite(env.ADOTE, results.filter((r) => ehSite(r.origem)).map((r) => r.codigo));
  const bancadas = BANCADAS.map((b) => {
    const tot = { cf: 0, alv: 0 };
    for (let f = 1; f <= 3; f++) { tot.cf += qtd(b, f, 'cf'); tot.alv += qtd(b, f, 'alv'); }
    const de = (uva, s) => sit.find((r) => r.bancada === b && r.uva === uva && r.situacao === s)?.n || 0;
    return {
      bancada: b,
      cf: { total: tot.cf, apadrinhadas: de('cf', 'apadrinhada'), reservadas: de('cf', 'reservada'), pendentes: de('cf', 'pendente') },
      alv: { total: tot.alv, apadrinhadas: de('alv', 'apadrinhada'), reservadas: de('alv', 'reservada'), pendentes: de('alv', 'pendente') },
    };
  });
  return json({
    pedidos: results.map((r) => ({ ...r, plano_nome: PLANOS[r.plano]?.nome, cf_id: idPlaca(r.cf), alv_id: r.alv ? idPlaca(r.alv) : '', origem_rotulo: rotuloCom(r.origem, canal(r.codigo)), ...extras(r.codigo) })),
    bancadas,
  });
}

async function ocupadas(env, url) {
  const bancada = url.searchParams.get('bancada'), fileira = Number(url.searchParams.get('fileira')), uva = url.searchParams.get('uva') === 'alv' ? 'alv' : 'cf';
  const total = qtd(bancada, fileira, uva);
  if (!total) return erro('Bancada ou fileira inválida.');
  const { results } = await env.ADOTE.prepare(`SELECT chave, situacao, codigo, nota FROM videiras WHERE chave LIKE ? AND (situacao != 'pendente' OR expira_em > ?)`)
    .bind(`${bancada}|${fileira}|${uva}|%`, Date.now()).all();
  return json({ total, ocupadas: results.map((r) => ({ numero: lerChave(r.chave)?.numero, situacao: r.situacao, codigo: r.codigo, nota: r.nota })) });
}

// Segura as videiras para um pedido lançado pela equipe. Videira reservada pela ANSEHI só um sócio usa.
async function segurarVideiras(env, u, chaves, codigo) {
  const agora = Date.now(), socio = pode(u, 'videira') ? 1 : 0;
  const res = await env.ADOTE.batch(chaves.map((c) => env.ADOTE.prepare(
    `INSERT INTO videiras (chave, situacao, codigo, atualizado_em) VALUES (?, 'apadrinhada', ?, ?)
     ON CONFLICT(chave) DO UPDATE SET situacao = 'apadrinhada', codigo = excluded.codigo, nota = NULL, expira_em = NULL, atualizado_em = excluded.atualizado_em
     WHERE (videiras.situacao = 'reservada' AND ? = 1) OR (videiras.situacao = 'pendente' AND videiras.expira_em <= excluded.atualizado_em)`).bind(c, codigo, agora, socio)));
  const falhou = chaves.filter((_, i) => !res[i].meta.changes);
  if (falhou.length) {
    await env.ADOTE.prepare('DELETE FROM videiras WHERE codigo = ?').bind(codigo).run();
    return `A videira ${falhou.map(idPlaca).join(' e ')} não está livre${socio ? '' : ' (reservadas pela ANSEHI só um sócio libera)'}. Escolha outra.`;
  }
  return null;
}

async function lancarAdocao(env, u, b) {
  const plano = limpar(b.plano, 3), cf = chaveDe(b.cf, 'cf'), alv = plano === 'duo' ? chaveDe(b.alv, 'alv') : null;
  const falha = videirasDoPlano(plano, cf, alv);
  if (falha) return erro(falha);
  const nome = limpar(b.nome), whatsapp = soDigitos(b.whatsapp), cpf = soDigitos(b.cpf, 14), email = limpar(b.email).toLowerCase();
  const placa_nome = limpar(b.placa_nome, 36), placa_frase = limpar(b.placa_frase, 80);
  const placa2_nome = alv ? limpar(b.placa2_nome, 36) : null, placa2_frase = alv ? limpar(b.placa2_frase, 80) : null;
  const canal = CANAIS[b.canal] ? b.canal : 'outro';
  const forma = ['pix', 'cartao', 'dinheiro', 'cortesia'].includes(b.forma) ? b.forma : 'pix';
  const valor = forma === 'cortesia' ? 0 : centavos(b.valor);
  if (nome.length < 3) return erro('Informe o nome do padrinho.');
  if (whatsapp.length < 10) return erro('Informe o WhatsApp com DDD.');
  if (!cpfValido(cpf)) return erro('CPF inválido. Ele identifica o padrinho no cashback.');
  if (placa_nome.length < 2 || (alv && placa2_nome.length < 2)) return erro(alv ? 'Informe o nome das duas placas.' : 'Informe o nome da placa.');
  if (forma !== 'cortesia' && !valor) return erro('Informe o valor pago.');
  const codigo = gerarCodigoAdote(), agora = Date.now();
  const ocupada = await segurarVideiras(env, u, [cf, alv].filter(Boolean), codigo);
  if (ocupada) return erro(ocupada, 409);
  await env.ADOTE.prepare(
    `INSERT INTO pedidos (codigo, plano, cf, alv, presente, placa_nome, placa_frase, placa_data, mensagem, placa2_nome, placa2_frase, nome, cpf, email, whatsapp,
       valor_centavos, forma, parcelas, status, obs, imagem_ok, origem, criado_em, atualizado_em)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'paga',?,?,?,?,?)`)
    .bind(codigo, plano, cf, alv, b.presente ? 1 : 0, placa_nome, placa_frase || null, limpar(b.placa_data, 20) || null, limpar(b.mensagem, 300) || null,
      placa2_nome, placa2_frase || null, nome, cpf, email || null, whatsapp, valor, forma, Number(b.parcelas) || null, limpar(b.obs, 300) || null,
      b.imagem ? 1 : 0, u.nome, agora, agora).run();
  await env.DB.prepare('INSERT INTO lancamentos (codigo, produto, usuario_id, usuario, canal, em) VALUES (?,?,?,?,?,?)').bind(codigo, 'adote', u.id, u.nome, canal, agora).run();
  const cupom = await criarCortesia(env, codigo, plano);
  await registrar(env, u, 'lançou adoção', codigo, { plano, cf: idPlaca(cf), alv: alv ? idPlaca(alv) : null, valor, forma, canal });
  await sincronizar(env, true);
  return json({ codigo, cupom, linkVisita: cupom ? `https://visita.ansehi.com.br/?cupom=${cupom}` : null });
}

// Mesma cortesia que o site do Adote cria na compra: cupom de 100% no site de visitas, válido por 1 ano.
async function criarCortesia(env, codigo, plano) {
  const v = VISITA_PLANO[plano];
  if (!v) return null;
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const cod = 'PAD-' + [...crypto.getRandomValues(new Uint8Array(6))].map((b) => alfabeto[b % alfabeto.length]).join('');
  const ate = new Date(Date.now() + 366 * 864e5).toISOString().slice(0, 10);
  try {
    await env.VISITA.prepare(`INSERT INTO cupons (codigo, origem, referencia, titulo, pessoas, usos_max, valido_ate, criado_em) VALUES (?, 'adote', ?, ?, ?, ?, ?, ?)`)
      .bind(cod, codigo, `Padrinho ${PLANOS[plano].nome}`, v.pessoas, v.usos, ate, Date.now()).run();
    await env.ADOTE.prepare('UPDATE pedidos SET cupom_visita = ? WHERE codigo = ?').bind(cod, codigo).run();
    return cod;
  } catch (e) { console.error('cortesia', e); return null; }
}

async function cancelarAdocao(env, u, codigo) {
  if (!pode(u, 'cancelar')) return erro('Só sócios podem cancelar.', 403);
  const r = await env.ADOTE.prepare(`UPDATE pedidos SET status = 'cancelada', atualizado_em = ? WHERE codigo = ? AND status != 'cancelada'`).bind(Date.now(), codigo).run();
  if (!r.meta.changes) return erro('Pedido não encontrado ou já cancelado.', 404);
  await env.ADOTE.prepare('DELETE FROM videiras WHERE codigo = ?').bind(codigo).run();
  await env.DB.prepare('UPDATE padrinhos SET ativo = 0, atualizado_em = ? WHERE pedido = ?').bind(Date.now(), codigo).run();
  await registrar(env, u, 'cancelou adoção', codigo);
  return json({ ok: true });
}

async function mudarVideira(env, u, b) {
  if (!pode(u, 'videira')) return erro('Só sócios mudam videiras.', 403);
  const chave = chaveDe(b.chave, b.uva === 'alv' ? 'alv' : 'cf');
  if (!lerChave(chave)) return erro('Videira inválida.');
  if (b.acao === 'liberar') {
    const r = await env.ADOTE.prepare(`DELETE FROM videiras WHERE chave = ? AND situacao = 'reservada'`).bind(chave).run();
    if (!r.meta.changes) return erro('Só dá para liberar uma videira reservada.', 409);
  } else if (b.acao === 'reservar') {
    const r = await env.ADOTE.prepare(`INSERT INTO videiras (chave, situacao, nota, atualizado_em) VALUES (?, 'reservada', ?, ?)
       ON CONFLICT(chave) DO UPDATE SET situacao = 'reservada', nota = excluded.nota, codigo = NULL, expira_em = NULL, atualizado_em = excluded.atualizado_em
       WHERE videiras.situacao = 'pendente' AND videiras.expira_em <= excluded.atualizado_em`).bind(chave, limpar(b.nota, 200) || null, Date.now()).run();
    if (!r.meta.changes) return erro('Essa videira não está livre.', 409);
  } else return erro('Ação inválida.');
  await registrar(env, u, b.acao === 'liberar' ? 'liberou videira' : 'reservou videira', idPlaca(chave), { nota: b.nota || null });
  return json({ ok: true });
}

// ---------- Padrinhos e cashback ----------

let ultimaSinc = 0;
// Traz para o painel os pedidos pagos do site do Adote (vira padrinho) e lança o cashback das compras pagas.
export async function sincronizar(env, forcar = false) {
  if (!forcar && Date.now() - ultimaSinc < 15e3) return;
  ultimaSinc = Date.now();
  const { results: peds } = await env.ADOTE.prepare(`SELECT codigo, plano, cf, alv, nome, cpf, email, whatsapp, valor_centavos, status, origem, criado_em FROM pedidos WHERE status IN ('paga','cancelada')`).all();
  const agora = Date.now();
  const stmts = [];
  for (const r of peds) {
    if (r.status === 'paga') {
      stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO padrinhos (nome, plano, cf, alv, cpf, whatsapp, email, desde, ativo, origem, pedido, atualizado_em) VALUES (?,?,?,?,?,?,?,?,1,?,?,?)`)
        .bind(r.nome, r.plano, r.cf, r.alv, r.cpf, r.whatsapp, r.email, new Date(r.criado_em - 3 * 36e5).toISOString().slice(0, 10), r.origem === 'site' ? 'site' : r.origem, r.codigo, agora));
    } else {
      stmts.push(env.DB.prepare('UPDATE padrinhos SET ativo = 0, atualizado_em = ? WHERE pedido = ? AND ativo = 1').bind(agora, r.codigo));
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  await lancarCashbackAutomatico(env, peds);
}

async function lancarCashbackAutomatico(env, peds) {
  const inicio = await config(env, 'cashback_inicio', '2026-12-10');
  const naAdocao = (await config(env, 'cashback_na_adocao', '0')) === '1';
  const { results: pads } = await env.DB.prepare(`SELECT cpf, plano, desde, pedido FROM padrinhos WHERE ativo = 1 AND cpf IS NOT NULL AND cpf != ''`).all();
  if (!pads.length) return;
  const porCpf = new Map();
  for (const p of pads) {
    const atual = porCpf.get(p.cpf) || { pct: 0, desde: p.desde || '2000-01-01', importado: false };
    atual.pct = Math.max(atual.pct, CASHBACK_PCT[p.plano] || 0);
    if (p.desde && p.desde < atual.desde) atual.desde = p.desde;
    if (!p.pedido) atual.importado = true;
    porCpf.set(p.cpf, atual);
  }
  // A primeira adoção paga de cada CPF é a que tornou a pessoa padrinho (quem veio da planilha antiga já era).
  const primeira = new Map();
  for (const r of [...peds].sort((a, b) => a.criado_em - b.criado_em)) if (r.status === 'paga' && r.cpf && !primeira.has(r.cpf)) primeira.set(r.cpf, r.codigo);
  const ini = Date.parse(inicio) + 3 * 36e5;
  const desdeTs = (c) => Math.max(ini, Date.parse(c.desde) + 3 * 36e5);
  const agora = Date.now(), stmts = [];
  const credito = (cpf, base, pct, fonte, ref, obs) => env.DB.prepare(
    `INSERT OR IGNORE INTO cashback (cpf, tipo, valor_centavos, base_centavos, pct, fonte, ref, obs, usuario, em) VALUES (?, 'credito', ?, ?, ?, ?, ?, ?, 'Automático', ?)`)
    .bind(cpf, cashbackDe(base, pct), base, pct, fonte, ref, obs, agora);
  const estorno = (fonte, ref) => env.DB.prepare(
    `INSERT OR IGNORE INTO cashback (cpf, tipo, valor_centavos, fonte, ref, obs, usuario, em)
     SELECT cpf, 'uso', valor_centavos, ?, ref, 'Compra cancelada', 'Automático', ? FROM cashback WHERE fonte = ? AND ref = ?`).bind(`estorno-${fonte}`, agora, fonte, ref);

  const cpfs = [...porCpf.keys()];
  for (let i = 0; i < cpfs.length; i += 90) {
    const parte = cpfs.slice(i, i + 90), q = parte.map(() => '?').join(',');
    const { results } = await env.VISITA.prepare(`SELECT codigo, cpf, valor_centavos, status, criado_em FROM reservas WHERE cpf IN (${q}) AND valor_centavos > 0 AND status IN ('paga','cancelada')`).bind(...parte).all();
    for (const r of results) {
      const c = porCpf.get(r.cpf);
      if (r.criado_em < desdeTs(c) || !c.pct) continue;
      stmts.push(r.status === 'paga' ? credito(r.cpf, r.valor_centavos, c.pct, 'visita', r.codigo, 'Visita Fundadora') : estorno('visita', r.codigo));
    }
  }
  for (const r of peds) {
    const c = porCpf.get(r.cpf);
    if (!c || !c.pct || r.criado_em < desdeTs(c) || !r.valor_centavos) continue;
    if (!naAdocao && !c.importado && primeira.get(r.cpf) === r.codigo) continue;
    stmts.push(r.status === 'paga' ? credito(r.cpf, r.valor_centavos, c.pct, 'adote', r.codigo, `Adoção ${PLANOS[r.plano]?.nome || ''}`) : estorno('adote', r.codigo));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

async function saldos(env) {
  const { results } = await env.DB.prepare(`SELECT cpf, SUM(CASE tipo WHEN 'credito' THEN valor_centavos ELSE -valor_centavos END) AS saldo FROM cashback GROUP BY cpf`).all();
  return new Map(results.map((r) => [r.cpf, r.saldo]));
}

async function listarPadrinhos(env) {
  const { results } = await env.DB.prepare('SELECT * FROM padrinhos ORDER BY ativo DESC, nome').all();
  const s = await saldos(env);
  return json({
    padrinhos: results.map((p) => ({ ...p, plano_nome: PLANOS[p.plano]?.nome, cf_id: p.cf ? idPlaca(p.cf) : '', alv_id: p.alv ? idPlaca(p.alv) : '',
      emblemas: JSON.parse(p.emblemas || '[]'), cashback: p.cpf ? s.get(p.cpf) || 0 : 0, pct: CASHBACK_PCT[p.plano] })),
  });
}

async function fichaPadrinho(env, id) {
  const p = await env.DB.prepare('SELECT * FROM padrinhos WHERE id = ?').bind(id).first();
  if (!p) return erro('Padrinho não encontrado.', 404);
  const { results: extrato } = p.cpf ? await env.DB.prepare('SELECT * FROM cashback WHERE cpf = ? ORDER BY em DESC, id DESC').bind(p.cpf).all() : { results: [] };
  let visitas = [];
  if (p.cpf) visitas = (await env.VISITA.prepare(`SELECT codigo, data, turma, pessoas, valor_centavos, forma, status FROM reservas WHERE cpf = ? AND status IN ('paga','cancelada') ORDER BY data DESC`).bind(p.cpf).all()).results;
  const cupom = p.pedido ? await env.ADOTE.prepare('SELECT cupom_visita FROM pedidos WHERE codigo = ?').bind(p.pedido).first() : null;
  const saldo = extrato.reduce((s, r) => s + (r.tipo === 'credito' ? r.valor_centavos : -r.valor_centavos), 0);
  return json({
    padrinho: { ...p, plano_nome: PLANOS[p.plano]?.nome, cf_id: p.cf ? idPlaca(p.cf) : '', alv_id: p.alv ? idPlaca(p.alv) : '', emblemas: JSON.parse(p.emblemas || '[]'), pct: CASHBACK_PCT[p.plano] },
    saldo, extrato, visitas: visitas.map((v) => ({ ...v, turma: TURMAS[v.turma] })),
    cortesia: cupom?.cupom_visita ? `https://visita.ansehi.com.br/?cupom=${cupom.cupom_visita}` : null,
  });
}

async function salvarPadrinho(env, u, id, b) {
  if (!pode(u, 'padrinho')) return erro('Seu perfil não edita padrinhos.', 403);
  const atual = id ? await env.DB.prepare('SELECT * FROM padrinhos WHERE id = ?').bind(id).first() : null;
  if (id && !atual) return erro('Padrinho não encontrado.', 404);
  const v = (k, max) => (b[k] === undefined ? atual?.[k] ?? null : limpar(b[k], max) || null);
  const nome = v('nome', 80), plano = b.plano === undefined ? atual?.plano : b.plano;
  const cpf = b.cpf === undefined ? atual?.cpf : soDigitos(b.cpf, 14) || null;
  if (!nome || nome.length < 2) return erro('Informe o nome.');
  if (!PLANOS[plano]) return erro('Escolha o plano.');
  if (cpf && !cpfValido(cpf)) return erro('CPF inválido.');
  const cf = b.cf === undefined ? atual?.cf : b.cf ? chaveDe(b.cf, 'cf') : null;
  const alv = b.alv === undefined ? atual?.alv : b.alv ? chaveDe(b.alv, 'alv') : null;
  if ((cf && !lerChave(cf)) || (alv && !lerChave(alv))) return erro('Videira inválida. Use o formato da placa, ex.: Raiz F3 #007.');
  const desde = b.desde === undefined ? atual?.desde : /^\d{4}-\d{2}-\d{2}$/.test(b.desde || '') ? b.desde : null;
  const emblemas = Array.isArray(b.emblemas) ? JSON.stringify(b.emblemas.filter((e) => EMBLEMAS_CAMPO[e])) : atual?.emblemas || '[]';
  const ativo = b.ativo === undefined ? atual?.ativo ?? 1 : b.ativo ? 1 : 0;
  const campos = [nome, plano, cf, alv, cpf, b.whatsapp === undefined ? atual?.whatsapp ?? null : soDigitos(b.whatsapp) || null, v('email', 120), v('endereco', 300), desde, ativo, v('relatorio', 20), emblemas, v('obs', 500), Date.now()];
  if (id) {
    await env.DB.prepare('UPDATE padrinhos SET nome=?, plano=?, cf=?, alv=?, cpf=?, whatsapp=?, email=?, endereco=?, desde=?, ativo=?, relatorio=?, emblemas=?, obs=?, atualizado_em=? WHERE id = ?').bind(...campos, id).run();
  } else {
    const r = await env.DB.prepare('INSERT INTO padrinhos (nome, plano, cf, alv, cpf, whatsapp, email, endereco, desde, ativo, relatorio, emblemas, obs, atualizado_em, origem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...campos, u.nome).run();
    id = r.meta.last_row_id;
  }
  await registrar(env, u, atual ? 'editou padrinho' : 'cadastrou padrinho', nome, b);
  await sincronizar(env, true);
  return json({ ok: true, id });
}

async function lancarCashback(env, u, b) {
  if (!pode(u, 'cashback')) return erro('Seu perfil não lança cashback.', 403);
  const cpf = soDigitos(b.cpf, 14);
  const pads = (await env.DB.prepare('SELECT plano FROM padrinhos WHERE cpf = ? AND ativo = 1').bind(cpf).all()).results;
  if (!pads.length) return erro('Não há padrinho ativo com esse CPF. O cashback só vale enquanto a adoção estiver ativa.');
  const valor = centavos(b.valor);
  if (!valor) return erro('Informe o valor.');
  const obs = limpar(b.obs, 200) || null, agora = Date.now();
  if (b.tipo === 'loja') {
    const pct = Math.max(...pads.map((p) => CASHBACK_PCT[p.plano] || 0));
    await env.DB.prepare(`INSERT INTO cashback (cpf, tipo, valor_centavos, base_centavos, pct, fonte, obs, usuario, em) VALUES (?, 'credito', ?, ?, ?, 'loja', ?, ?, ?)`)
      .bind(cpf, cashbackDe(valor, pct), valor, pct, obs || 'Compra na loja da vinícola', u.nome, agora).run();
  } else if (b.tipo === 'uso') {
    const saldo = (await saldos(env)).get(cpf) || 0;
    if (valor > saldo) return erro(`O saldo é de R$ ${(saldo / 100).toFixed(2).replace('.', ',')}.`);
    await env.DB.prepare(`INSERT INTO cashback (cpf, tipo, valor_centavos, fonte, obs, usuario, em) VALUES (?, 'uso', ?, 'uso', ?, ?, ?)`).bind(cpf, valor, obs || 'Uso do saldo', u.nome, agora).run();
  } else return erro('Tipo inválido.');
  await registrar(env, u, b.tipo === 'loja' ? 'lançou compra na loja (cashback)' : 'lançou uso de cashback', cpf, { valor, obs });
  return json({ ok: true });
}

// ---------- Exportar para a planilha ----------
// A planilha puxa sozinha com =IMPORTDATA("https://painel.ansehi.com.br/exportar/padrinhos.csv?chave=...").

async function chaveExportar(env) {
  let k = await config(env, 'exportar_chave', null);
  if (!k) {
    k = aleatorio(18);
    await env.DB.prepare('INSERT OR IGNORE INTO config (chave, valor) VALUES (?, ?)').bind('exportar_chave', k).run();
    k = await config(env, 'exportar_chave', k);
  }
  return k;
}

async function linksExportar(env, u, url) {
  if (!pode(u, 'exportar')) return erro('Só sócios e operação.', 403);
  const k = await chaveExportar(env);
  return json(Object.fromEntries(['padrinhos', 'adocoes', 'visitas', 'cashback'].map((t) => [t, `${url.origin}/exportar/${t}.csv?chave=${k}`])));
}

const csv = (linhas) => linhas.map((l) => l.map((c) => {
  const s = c === null || c === undefined ? '' : String(c);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\n');
const dataBR = (ms) => (ms ? new Date(ms - 3 * 36e5).toISOString().slice(0, 16).replace('T', ' ') : '');

async function exportar(env, url) {
  const k = await config(env, 'exportar_chave', null);
  if (!k || url.searchParams.get('chave') !== k) return new Response('Chave inválida', { status: 403 });
  const tipo = url.pathname.split('/')[2];
  let linhas;
  if (tipo === 'padrinhos.csv') {
    await sincronizar(env);
    const { results } = await env.DB.prepare('SELECT * FROM padrinhos ORDER BY nome').all();
    const s = await saldos(env);
    linhas = [['nome', 'plano', 'cabernet', 'alvarinho', 'cpf', 'whatsapp', 'email', 'endereco', 'desde', 'ativo', 'origem', 'pedido', 'relatorio', 'emblemas', 'cashback_pct', 'cashback_saldo', 'obs'],
      ...results.map((p) => [p.nome, PLANOS[p.plano]?.nome, p.cf ? idPlaca(p.cf) : '', p.alv ? idPlaca(p.alv) : '', p.cpf, p.whatsapp, p.email, p.endereco, p.desde, p.ativo ? 'sim' : 'não',
        rotuloOrigem(p.origem), p.pedido, p.relatorio ? `https://relatorio.ansehi.com.br/${p.relatorio}/` : '', JSON.parse(p.emblemas || '[]').map((e) => EMBLEMAS_CAMPO[e]).join(' | '),
        CASHBACK_PCT[p.plano], ((p.cpf ? s.get(p.cpf) || 0 : 0) / 100).toFixed(2).replace('.', ','), p.obs])];
  } else if (tipo === 'adocoes.csv') {
    const { results } = await env.ADOTE.prepare(`SELECT * FROM pedidos WHERE status IN ('paga','cancelada') ORDER BY criado_em DESC`).all();
    const ex = await mapaExtras(env, results.map((r) => r.codigo));
    linhas = [['codigo', 'criado_em', 'status', 'plano', 'cabernet', 'alvarinho', 'placa_cf', 'frase_cf', 'placa_alv', 'frase_alv', 'presente', 'nome', 'cpf', 'whatsapp', 'email', 'valor', 'forma', 'parcelas', 'origem', 'canal', 'uso_imagem', 'cortesia_visita', 'obs'],
      ...results.map((r) => [r.codigo, dataBR(r.criado_em), r.status, PLANOS[r.plano]?.nome, idPlaca(r.cf), r.alv ? idPlaca(r.alv) : '', r.placa_nome, r.placa_frase, r.placa2_nome, r.placa2_frase,
        r.presente ? 'sim' : 'não', r.nome, r.cpf, r.whatsapp, r.email, (r.valor_centavos / 100).toFixed(2).replace('.', ','), r.forma, r.parcelas, rotuloOrigem(r.origem), ex(r.codigo).canal, r.imagem_ok ? 'sim' : 'não', r.cupom_visita, r.obs])];
  } else if (tipo === 'visitas.csv') {
    const { results } = await env.VISITA.prepare(`SELECT * FROM reservas WHERE status IN ('paga','cancelada') ORDER BY data DESC, turma`).all();
    const ex = await mapaExtras(env, results.map((r) => r.codigo));
    linhas = [['codigo', 'data', 'turma', 'status', 'nome', 'cpf', 'whatsapp', 'email', 'adultos', 'jovens', 'criancas', 'pessoas', 'valor', 'forma', 'origem', 'canal', 'checkin', 'criado_em', 'obs'],
      ...results.map((r) => [r.codigo, r.data, TURMAS[r.turma], r.status, r.nome, r.cpf, r.whatsapp, r.email, r.adultos, r.jovens, r.criancas, r.pessoas, (r.valor_centavos / 100).toFixed(2).replace('.', ','),
        r.forma, rotuloOrigem(r.origem), ex(r.codigo).canal, ex(r.codigo).checkin ? 'sim' : ex(r.codigo).faltou ? 'não compareceu' : '', dataBR(r.criado_em), r.obs])];
  } else if (tipo === 'cashback.csv') {
    const { results } = await env.DB.prepare('SELECT c.*, (SELECT nome FROM padrinhos p WHERE p.cpf = c.cpf ORDER BY ativo DESC LIMIT 1) AS nome FROM cashback c ORDER BY em DESC').all();
    linhas = [['data', 'nome', 'cpf', 'tipo', 'valor', 'compra', 'pct', 'fonte', 'referencia', 'obs', 'lancado_por'],
      ...results.map((r) => [dataBR(r.em), r.nome, r.cpf, r.tipo, (r.valor_centavos / 100).toFixed(2).replace('.', ','), r.base_centavos ? (r.base_centavos / 100).toFixed(2).replace('.', ',') : '', r.pct, r.fonte, r.ref, r.obs, r.usuario])];
  } else return new Response('Não encontrado', { status: 404 });
  return new Response(csv(linhas), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store' } });
}

// ---------- Avisos de venda no celular ----------

async function inscrever(env, u, b) {
  const endpoint = limpar(b.endpoint, 1000), p256dh = limpar(b.keys?.p256dh, 200), auth = limpar(b.keys?.auth, 100);
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) return erro('Inscrição inválida.');
  await env.DB.prepare(`INSERT INTO push_inscricoes (endpoint, usuario_id, p256dh, auth, criado_em) VALUES (?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET usuario_id = excluded.usuario_id, p256dh = excluded.p256dh, auth = excluded.auth`).bind(endpoint, u.id, p256dh, auth, Date.now()).run();
  await registrar(env, u, 'ativou avisos de venda no celular');
  return json({ ok: true });
}

async function desinscrever(env, u, b) {
  await env.DB.prepare('DELETE FROM push_inscricoes WHERE endpoint = ? AND usuario_id = ?').bind(limpar(b.endpoint, 1000), u.id).run();
  return json({ ok: true });
}

async function avisoTeste(env, u) {
  const { results } = await env.DB.prepare('SELECT * FROM push_inscricoes WHERE usuario_id = ?').bind(u.id).all();
  if (!results.length) return erro('Este aparelho ainda não está com os avisos ativos.');
  await avisar(env, [u.perfil], { titulo: 'Avisos de venda ativos', corpo: 'É assim que cada nova venda vai chegar no seu celular.', url: '/#inicio' }, u.id);
  return json({ ok: true });
}

const reaisTxt = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Roda a cada minuto: avisa as vendas pagas (site e equipe) que ainda não viraram aviso.
async function avisarVendas(env) {
  const agora = Date.now();
  let desde = Number(await config(env, 'avisos_desde', '0'));
  if (!desde) {
    await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('avisos_desde', ?)").bind(String(agora)).run();
    return;
  }
  const [vis, ado] = await Promise.all([
    env.VISITA.prepare(`SELECT codigo, data, turma, nome, pessoas, valor_centavos, forma, origem, atualizado_em FROM reservas WHERE status = 'paga' AND atualizado_em > ? ORDER BY atualizado_em LIMIT 50`).bind(desde - 120e3).all(),
    env.ADOTE.prepare(`SELECT codigo, plano, nome, valor_centavos, forma, parcelas, origem, atualizado_em FROM pedidos WHERE status = 'paga' AND atualizado_em > ? ORDER BY atualizado_em LIMIT 50`).bind(desde - 120e3).all(),
  ]);
  const vendas = [
    ...vis.results.map((r) => ({ codigo: r.codigo, em: r.atualizado_em, titulo: r.valor_centavos ? `Nova Visita Fundadora · ${reaisTxt(r.valor_centavos)}` : 'Nova Visita Fundadora · cortesia',
      corpo: `${r.nome} · ${r.data.split('-').reverse().slice(0, 2).join('/')} ${TURMAS[r.turma]} · ${r.pessoas} pessoa(s) · ${rotuloOrigem(r.origem)}`, url: '/#visita' })),
    ...ado.results.map((r) => ({ codigo: r.codigo, em: r.atualizado_em, titulo: `Nova adoção · ${reaisTxt(r.valor_centavos)}`,
      corpo: `${r.nome} · ${PLANOS[r.plano]?.nome || ''}${r.parcelas > 1 ? ` · ${r.parcelas}x` : ''} · ${rotuloOrigem(r.origem)}`, url: '/#adote' })),
  ];
  for (const v of vendas) {
    const r = await env.DB.prepare('INSERT OR IGNORE INTO avisos_enviados (codigo, em) VALUES (?, ?)').bind(v.codigo, agora).run();
    if (r.meta.changes) await avisar(env, PODE.avisos, { titulo: v.titulo, corpo: v.corpo, url: v.url, tag: v.codigo });
    if (v.em > desde) desde = v.em;
  }
  await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('avisos_desde', ?)").bind(String(desde)).run();
}

// ---------- Reserva não concluída (Visita Fundadora) ----------
// Pedido do Gustavo (17/12/2026): aviso no celular com o WhatsApp da pessoa e a mensagem pronta,
// para a equipe mandar na hora pelo número de sempre. O site não marca cartão recusado: fica 'pendente'.
// Cartão parado há 3 min ou Pix parado há 10 min viram aviso. Um aviso por telefone e data de visita.
const ABANDONO_MIN = { cartao: 3, pix: 10 };
export const waDigitos = (w) => { const d = String(w || '').replace(/\D/g, ''); return d.length === 10 || d.length === 11 ? '55' + d : d; };
export function mensagemAbandono(r, quem = '') {
  const nome = String(r.nome || '').trim().split(/\s+/)[0] || '';
  const nomeFmt = nome ? nome.charAt(0).toUpperCase() + nome.slice(1).toLowerCase() : '';
  const data = r.data.split('-').reverse().slice(0, 2).join('/');
  const como = r.forma === 'pix' ? 'o Pix não foi concluído' : 'o pagamento no cartão não foi concluído';
  const eu = String(quem || '').trim().split(/\s+/)[0];
  return `Oi${nomeFmt ? ', ' + nomeFmt : ''}! Aqui é ${eu ? eu + ', da' : 'da'} Vinícola ANSEHI 🍷 Vi que você começou a reserva da Visita Fundadora para ${data} (${r.pessoas} ${r.pessoas > 1 ? 'pessoas' : 'pessoa'}), mas ${como}. Posso te ajudar a finalizar? Se preferir, te mando um link de pagamento por aqui.`;
}

// Possível vazamento de cupom de embaixador: 5 ou mais vendas pagas com o mesmo cupom em 24 horas (Visita + Adote).
// Um aviso por cupom por dia, só para sócios.
const CUPOM_ALTA = 5;
async function avisarCupomEmAlta(env) {
  const agora = Date.now(), desde = agora - 24 * 3600e3;
  const q = (db, t) => db.prepare(`SELECT cupom_emb AS c, count(*) AS n FROM ${t} WHERE status = 'paga' AND cupom_emb IS NOT NULL AND criado_em >= ? GROUP BY 1`).bind(desde).all().then((r) => r.results).catch(() => []);
  const [a, b] = await Promise.all([q(env.VISITA, 'reservas'), q(env.ADOTE, 'pedidos')]);
  const tot = {};
  for (const r of [...a, ...b]) tot[r.c] = (tot[r.c] || 0) + r.n;
  for (const [c, n] of Object.entries(tot)) {
    if (n < CUPOM_ALTA) continue;
    const ins = await env.DB.prepare('INSERT OR IGNORE INTO avisos_enviados (codigo, em) VALUES (?, ?)').bind(`cupom:${c}:${new Date(agora - 3 * 3600e3).toISOString().slice(0, 10)}`, agora).run();
    if (!ins.meta.changes) continue;
    await avisar(env, ['socio'], { titulo: `Cupom ${c} em alta: ${n} vendas em 24h`, corpo: 'Pode ser sucesso do embaixador ou o cupom vazou. Confira em Influência › Cupons e repasses.', url: '/#influencia', tag: `cupom-${c}` });
  }
}

async function avisarAbandonos(env) {
  const agora = Date.now();
  let desde = Number(await config(env, 'abandono_desde', '0'));
  if (!desde) {
    await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('abandono_desde', ?)").bind(String(agora)).run();
    return;
  }
  const limite = Math.max(desde, agora - 6 * 3600e3);
  const { results } = await env.VISITA.prepare(
    `SELECT r.codigo, r.data, r.turma, r.nome, r.pessoas, r.valor_centavos, r.forma, r.whatsapp, r.criado_em FROM reservas r
     WHERE r.status = 'pendente' AND r.origem = 'site' AND r.forma IN ('cartao', 'pix') AND r.whatsapp IS NOT NULL AND r.whatsapp <> ''
       AND r.criado_em > ? AND r.criado_em < ? - (CASE r.forma WHEN 'pix' THEN ? ELSE ? END)
       AND NOT EXISTS (SELECT 1 FROM reservas p WHERE p.status = 'paga' AND p.whatsapp = r.whatsapp AND p.criado_em >= r.criado_em - 3600e3)
     ORDER BY r.criado_em LIMIT 20`).bind(limite, agora, ABANDONO_MIN.pix * 60e3, ABANDONO_MIN.cartao * 60e3).all();
  for (const r of results) {
    const fone = waDigitos(r.whatsapp);
    if (fone.length < 12) continue;
    const ins = await env.DB.prepare('INSERT OR IGNORE INTO avisos_enviados (codigo, em) VALUES (?, ?)').bind(`ab:${fone}:${r.data}`, agora).run();
    if (!ins.meta.changes) continue;
    const data = r.data.split('-').reverse().slice(0, 2).join('/');
    await avisar(env, PODE.avisos, (quem) => ({
      titulo: `Reserva não concluída · ${r.forma === 'pix' ? 'Pix' : 'cartão'} · ${reaisTxt(r.valor_centavos)}`,
      corpo: `${r.nome} · ${data} ${TURMAS[r.turma]} · ${r.pessoas} pessoa(s). Toque para chamar no WhatsApp com a mensagem pronta.`,
      url: `https://wa.me/${fone}?text=${encodeURIComponent(mensagemAbandono(r, quem))}`,
      tag: `ab-${r.codigo}`,
    }));
  }
}
