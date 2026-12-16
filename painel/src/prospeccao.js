// Prospecção ativa (CRM da equipe) e material de apoio.
// Rotas /api/prospeccao/*, /api/materiais/* (com login) e /m/<token> (arquivo público para mandar como link).

import { ETAPAS, ETAPAS_ATIVAS, MOTIVOS, PODE, hojeISO, chaveProspect, etapaDepois } from './regras.js';
import { avisar } from './push.js';

const json = (dados, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const limpar = (s, max = 200) => { const t = String(s ?? '').trim().slice(0, max); return t || null; };
const digitos = (s) => String(s ?? '').replace(/\D/g, '').slice(0, 13) || null;
const pode = (u, acao) => PODE[acao].includes(u.perfil);

const PARTE = 1_000_000;          // bytes por linha de materiais_partes (limite de linha do D1 é 2 MB)
const MAX_ARQUIVO = 25 * 1024 * 1024;
const CAMPOS = ['empresa', 'cidade', 'segmento', 'prioridade', 'contato', 'cargo', 'telefone', 'whatsapp', 'email', 'instagram', 'site', 'obs'];

// Celular brasileiro (DDD + 9 + 8 dígitos) vira WhatsApp.
function whatsDe(tel) {
  let d = digitos(tel);
  if (!d) return null;
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  return d.length === 11 && d[2] === '9' ? d : null;
}

export async function rotasProspeccao(req, env, u, url, registrar) {
  const p = url.pathname, m = req.method;
  const corpo = async () => (await req.json().catch(() => null)) || {};
  if (!pode(u, 'prospeccao')) return erro('Sem acesso.', 403);

  if (p === '/api/prospeccao' && m === 'GET') return listar(env, u, url);
  if (p === '/api/prospeccao' && m === 'POST') return criar(env, u, await corpo(), registrar);
  if (p === '/api/prospeccao/pegar' && m === 'POST') return pegar(env, u, await corpo());
  if (p === '/api/prospeccao/importar' && m === 'POST') {
    if (!pode(u, 'importar')) return erro('Só Sócio e Operação importam contatos.', 403);
    return importar(env, u, await corpo(), registrar);
  }
  if (p === '/api/prospeccao/numeros' && m === 'GET') return numeros(env, url);
  const um = p.match(/^\/api\/prospeccao\/(\d+)(?:\/(acao|apagar))?$/);
  if (um) {
    const id = Number(um[1]);
    if (!um[2] && m === 'GET') return ficha(env, id);
    if (!um[2] && m === 'POST') return salvar(env, u, id, await corpo());
    if (um[2] === 'acao' && m === 'POST') return acao(env, u, id, await corpo());
    if (um[2] === 'apagar' && m === 'POST') {
      if (!pode(u, 'apagarProspect')) return erro('Só Sócio apaga contatos.', 403);
      await env.DB.batch([env.DB.prepare('DELETE FROM prospects WHERE id = ?').bind(id), env.DB.prepare('DELETE FROM prospect_eventos WHERE prospect_id = ?').bind(id)]);
      await registrar(env, u, 'apagou contato da prospecção', String(id));
      return json({ ok: true });
    }
  }

  if (p === '/api/materiais' && m === 'GET') return listarMateriais(env, url);
  if (p === '/api/materiais' && m === 'POST') {
    if (!pode(u, 'importar')) return erro('Só Sócio e Operação incluem material.', 403);
    return novoMaterial(req, env, u, url, registrar);
  }
  const mt = p.match(/^\/api\/materiais\/(\d+)\/apagar$/);
  if (mt && m === 'POST') {
    if (!pode(u, 'importar')) return erro('Só Sócio e Operação tiram material.', 403);
    const id = Number(mt[1]);
    await env.DB.batch([env.DB.prepare('UPDATE materiais SET ativo = 0 WHERE id = ?').bind(id), env.DB.prepare('DELETE FROM materiais_partes WHERE material_id = ?').bind(id)]);
    await registrar(env, u, 'tirou material de apoio', String(id));
    return json({ ok: true });
  }
  return erro('Rota não encontrada', 404);
}

// ---------- Contatos ----------

async function listar(env, u, url) {
  const hoje = hojeISO();
  const [{ results }, { results: equipe }, roteiro] = await Promise.all([
    env.DB.prepare(`SELECT p.id, p.empresa, p.cidade, p.segmento, p.prioridade, p.contato, p.cargo, p.telefone, p.whatsapp, p.email, p.etapa, p.responsavel_id,
        p.proximo, p.motivo, p.ultimo_contato, p.atualizado_em, us.nome AS responsavel
      FROM prospects p LEFT JOIN usuarios us ON us.id = p.responsavel_id ORDER BY p.empresa COLLATE NOCASE LIMIT 5000`).all(),
    env.DB.prepare('SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome').all(),
    env.DB.prepare("SELECT valor FROM config WHERE chave = 'roteiro_prospeccao'").first(),
  ]);
  const contagem = Object.fromEntries(Object.keys(ETAPAS).map((k) => [k, 0]));
  results.forEach((r) => { contagem[r.etapa] = (contagem[r.etapa] || 0) + 1; });
  const fila = results.filter((r) => r.responsavel_id === u.id && ETAPAS_ATIVAS.includes(r.etapa) && r.proximo && r.proximo <= hoje).length;
  const unicos = (k) => [...new Set(results.map((r) => r[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return json({
    hoje, itens: results, contagem, fila, total: results.length, semDono: results.filter((r) => !r.responsavel_id && r.etapa === 'novo').length,
    equipe, roteiro: roteiro ? JSON.parse(roteiro.valor) : [], prioridades: unicos('prioridade'), cidades: unicos('cidade'), segmentos: unicos('segmento'), etapas: ETAPAS, ativas: ETAPAS_ATIVAS, motivos: MOTIVOS,
    pode: { importar: pode(u, 'importar'), apagar: pode(u, 'apagarProspect') },
  });
}

async function ficha(env, id) {
  const p = await env.DB.prepare('SELECT p.*, us.nome AS responsavel FROM prospects p LEFT JOIN usuarios us ON us.id = p.responsavel_id WHERE p.id = ?').bind(id).first();
  if (!p) return erro('Contato não encontrado.', 404);
  const { results } = await env.DB.prepare('SELECT * FROM prospect_eventos WHERE prospect_id = ? ORDER BY em DESC LIMIT 200').bind(id).all();
  return json({ prospect: { ...p, extras: JSON.parse(p.extras || '{}') }, eventos: results });
}

function linhaDe(b) {
  const r = Object.fromEntries(CAMPOS.map((k) => [k, limpar(b[k], k === 'obs' ? 2000 : 200)]));
  r.prioridade = r.prioridade ? r.prioridade.toUpperCase().slice(0, 1) : null;
  r.telefone = limpar(b.telefone, 60);
  r.whatsapp = whatsDe(b.whatsapp) || whatsDe(b.telefone);
  return r;
}

async function criar(env, u, b, registrar) {
  const r = linhaDe(b);
  if (!r.empresa) return erro('Informe o nome da empresa.');
  const agora = Date.now();
  const chave = chaveProspect(r.empresa, r.telefone || r.whatsapp);
  const ja = await env.DB.prepare('SELECT id FROM prospects WHERE chave = ?').bind(chave).first();
  if (ja) return erro('Essa empresa já está na lista.');
  const res = await env.DB.prepare(`INSERT INTO prospects (${CAMPOS.join(', ')}, etapa, responsavel_id, chave, criado_em, atualizado_em)
    VALUES (${CAMPOS.map(() => '?').join(', ')}, 'novo', ?, ?, ?, ?)`).bind(...CAMPOS.map((k) => r[k]), u.id, chave, agora, agora).run();
  await registrar(env, u, 'incluiu contato na prospecção', r.empresa);
  return json({ ok: true, id: res.meta.last_row_id });
}

async function evento(env, id, u, tipo, resultado, texto) {
  return env.DB.prepare('INSERT INTO prospect_eventos (prospect_id, tipo, resultado, texto, usuario_id, usuario, em) VALUES (?,?,?,?,?,?,?)')
    .bind(id, tipo, resultado || null, texto || null, u.id, u.nome, Date.now());
}

async function salvar(env, u, id, b) {
  const p = await env.DB.prepare('SELECT * FROM prospects WHERE id = ?').bind(id).first();
  if (!p) return erro('Contato não encontrado.', 404);
  const sets = [], vals = [], evs = [];
  if (b.dados) {
    const r = linhaDe({ ...p, ...b.dados });
    if (!r.empresa) return erro('Informe o nome da empresa.');
    CAMPOS.forEach((k) => { sets.push(`${k} = ?`); vals.push(r[k]); });
  }
  if (b.etapa !== undefined && b.etapa !== p.etapa) {
    if (!ETAPAS[b.etapa]) return erro('Etapa inválida.');
    if (b.etapa === 'perdido' && !limpar(b.motivo)) return erro('Escolha o motivo.');
    sets.push('etapa = ?', 'motivo = ?'); vals.push(b.etapa, b.etapa === 'perdido' ? limpar(b.motivo) : null);
    if (!ETAPAS_ATIVAS.includes(b.etapa)) { sets.push('proximo = NULL'); }
    evs.push(await evento(env, id, u, 'etapa', b.etapa, b.etapa === 'perdido' ? limpar(b.motivo) : null));
    if (!p.responsavel_id) { sets.push('responsavel_id = ?'); vals.push(u.id); }
  }
  if (b.proximo !== undefined) {
    const d = b.proximo && /^\d{4}-\d{2}-\d{2}$/.test(b.proximo) ? b.proximo : null;
    sets.push('proximo = ?'); vals.push(d);
  }
  if (b.responsavel_id !== undefined) {
    const rid = b.responsavel_id ? Number(b.responsavel_id) : null;
    if (rid) { const x = await env.DB.prepare('SELECT nome FROM usuarios WHERE id = ? AND ativo = 1').bind(rid).first(); if (!x) return erro('Pessoa não encontrada.'); evs.push(await evento(env, id, u, 'responsavel', null, x.nome)); }
    sets.push('responsavel_id = ?'); vals.push(rid);
  }
  if (!sets.length) return json({ ok: true });
  sets.push('atualizado_em = ?'); vals.push(Date.now());
  await env.DB.batch([env.DB.prepare(`UPDATE prospects SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, id), ...evs]);
  return json({ ok: true });
}

// Registra ligação, WhatsApp, e-mail, material enviado ou nota. Avança a etapa quando faz sentido e assume o contato.
async function acao(env, u, id, b) {
  const p = await env.DB.prepare('SELECT * FROM prospects WHERE id = ?').bind(id).first();
  if (!p) return erro('Contato não encontrado.', 404);
  const tipo = ['ligacao', 'whatsapp', 'email', 'material', 'nota'].includes(b.tipo) ? b.tipo : null;
  if (!tipo) return erro('Ação inválida.');
  const resultado = tipo === 'ligacao' ? (['atendeu', 'nao_atendeu'].includes(b.resultado) ? b.resultado : 'atendeu') : null;
  const texto = limpar(b.texto, 2000);
  if (tipo === 'nota' && !texto) return erro('Escreva a anotação.');
  const agora = Date.now();
  const etapa = tipo === 'ligacao' && resultado === 'nao_atendeu' ? p.etapa : etapaDepois(p.etapa, tipo);
  const proximo = b.proximo === undefined ? p.proximo : (b.proximo && /^\d{4}-\d{2}-\d{2}$/.test(b.proximo) ? b.proximo : null);
  const stmts = [
    await evento(env, id, u, tipo, resultado, texto),
    env.DB.prepare(`UPDATE prospects SET etapa = ?, proximo = ?, responsavel_id = COALESCE(responsavel_id, ?), ultimo_contato = ?, atualizado_em = ? WHERE id = ?`)
      .bind(etapa, proximo, u.id, tipo === 'nota' ? p.ultimo_contato : agora, agora, id),
  ];
  if (etapa !== p.etapa) stmts.push(await evento(env, id, u, 'etapa', etapa, null));
  await env.DB.batch(stmts);
  return json({ ok: true, etapa });
}

// Pega N contatos novos sem responsável e coloca na fila de hoje de quem pediu.
async function pegar(env, u, b) {
  const n = Math.min(50, Math.max(1, Number(b.n) || 10));
  const filtro = limpar(b.cidade) ? ' AND cidade = ?' : '';
  const binds = limpar(b.cidade) ? [limpar(b.cidade)] : [];
  const { results } = await env.DB.prepare(`SELECT id FROM prospects WHERE responsavel_id IS NULL AND etapa = 'novo'${filtro} ORDER BY COALESCE(prioridade, 'Z'), id LIMIT ?`).bind(...binds, n).all();
  if (!results.length) return erro('Não há contatos novos sem responsável.');
  const hoje = hojeISO(), agora = Date.now();
  await env.DB.batch(results.map((r) => env.DB.prepare('UPDATE prospects SET responsavel_id = ?, proximo = ?, atualizado_em = ? WHERE id = ? AND responsavel_id IS NULL').bind(u.id, hoje, agora, r.id)));
  return json({ ok: true, n: results.length });
}

// Recebe as linhas já com os nomes de campo do painel (o navegador lê a planilha e casa as colunas).
async function importar(env, u, b, registrar) {
  const linhas = Array.isArray(b.linhas) ? b.linhas.slice(0, 5000) : [];
  if (!linhas.length) return erro('A planilha veio vazia.');
  const agora = Date.now();
  let novos = 0, repetidos = 0, semNome = 0;
  const vistos = new Set();
  const stmts = [];
  for (const l of linhas) {
    const r = linhaDe(l);
    if (!r.empresa) { semNome++; continue; }
    const chave = chaveProspect(r.empresa, r.telefone || r.whatsapp);
    if (vistos.has(chave)) { repetidos++; continue; }
    vistos.add(chave);
    const extras = l.extras && typeof l.extras === 'object' ? JSON.stringify(Object.fromEntries(Object.entries(l.extras).slice(0, 30).map(([k, v]) => [String(k).slice(0, 60), String(v ?? '').slice(0, 500)]).filter(([, v]) => v))) : null;
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO prospects (${CAMPOS.join(', ')}, etapa, extras, chave, criado_em, atualizado_em)
      VALUES (${CAMPOS.map(() => '?').join(', ')}, 'novo', ?, ?, ?, ?)`).bind(...CAMPOS.map((k) => r[k]), extras === '{}' ? null : extras, chave, agora, agora));
  }
  for (let i = 0; i < stmts.length; i += 80) {
    const res = await env.DB.batch(stmts.slice(i, i + 80));
    res.forEach((x) => { if (x.meta.changes) novos++; else repetidos++; });
  }
  await registrar(env, u, 'importou contatos na prospecção', `${novos} novos`, { novos, repetidos, semNome, arquivo: limpar(b.arquivo) });
  return json({ ok: true, novos, repetidos, semNome });
}

// Números da equipe no período (padrão 7 dias) e o funil completo.
async function numeros(env, url) {
  const dias = Math.min(365, Math.max(1, Number(url.searchParams.get('dias')) || 7));
  const desde = Date.parse(hojeISO() + 'T00:00:00-03:00') - (dias - 1) * 864e5;
  const [{ results: ev }, { results: funil }] = await Promise.all([
    env.DB.prepare(`SELECT usuario_id, usuario, tipo, resultado, COUNT(*) AS n FROM prospect_eventos WHERE em >= ? GROUP BY usuario_id, usuario, tipo, resultado`).bind(desde).all(),
    env.DB.prepare('SELECT etapa, motivo, COUNT(*) AS n FROM prospects GROUP BY etapa, motivo').all(),
  ]);
  const pessoas = {};
  for (const e of ev) {
    const p = (pessoas[e.usuario_id] = pessoas[e.usuario_id] || { nome: e.usuario, ligacoes: 0, atendidas: 0, whatsapp: 0, materiais: 0, propostas: 0, fechados: 0 });
    if (e.tipo === 'ligacao') { p.ligacoes += e.n; if (e.resultado === 'atendeu') p.atendidas += e.n; }
    if (e.tipo === 'whatsapp' || e.tipo === 'email') p.whatsapp += e.n;
    if (e.tipo === 'material') p.materiais += e.n;
    if (e.tipo === 'etapa' && e.resultado === 'proposta') p.propostas += e.n;
    if (e.tipo === 'etapa' && e.resultado === 'fechado') p.fechados += e.n;
  }
  const etapas = Object.fromEntries(Object.keys(ETAPAS).map((k) => [k, 0]));
  const motivos = {};
  funil.forEach((f) => { etapas[f.etapa] = (etapas[f.etapa] || 0) + f.n; if (f.etapa === 'perdido') motivos[f.motivo || 'Sem motivo'] = (motivos[f.motivo || 'Sem motivo'] || 0) + f.n; });
  return json({ dias, pessoas: Object.values(pessoas).sort((a, b) => b.ligacoes + b.whatsapp - (a.ligacoes + a.whatsapp)), etapas, motivos });
}

// ---------- Material de apoio ----------

async function listarMateriais(env, url) {
  const { results } = await env.DB.prepare('SELECT id, titulo, descricao, arquivo, mime, tamanho, link, token, usuario, criado_em FROM materiais WHERE ativo = 1 ORDER BY criado_em DESC').all();
  return json({ materiais: results.map((r) => ({ ...r, publico: `${url.origin}/m/${r.token}` })) });
}

const tokenNovo = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(12)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function novoMaterial(req, env, u, url, registrar) {
  const tipo = req.headers.get('content-type') || '';
  const agora = Date.now(), token = tokenNovo();
  if (tipo.startsWith('application/json')) {
    const b = (await req.json().catch(() => null)) || {};
    const titulo = limpar(b.titulo, 120), link = limpar(b.link, 1000);
    if (!titulo || !link || !/^https:\/\//.test(link)) return erro('Informe o título e um link que comece com https://');
    await env.DB.prepare('INSERT INTO materiais (titulo, descricao, link, token, usuario, criado_em) VALUES (?,?,?,?,?,?)').bind(titulo, limpar(b.descricao, 300), link, token, u.nome, agora).run();
    await registrar(env, u, 'incluiu material de apoio', titulo);
    return json({ ok: true });
  }
  const titulo = limpar(decodeURIComponent(req.headers.get('x-titulo') || ''), 120);
  const arquivo = limpar(decodeURIComponent(req.headers.get('x-arquivo') || ''), 150) || 'material';
  const descricao = limpar(decodeURIComponent(req.headers.get('x-descricao') || ''), 300);
  if (!titulo) return erro('Informe o título do material.');
  const dados = new Uint8Array(await req.arrayBuffer());
  if (!dados.length) return erro('Escolha o arquivo.');
  if (dados.length > MAX_ARQUIVO) return erro('Arquivo maior que 25 MB. Diminua o PDF ou mande como link.');
  const partes = Math.ceil(dados.length / PARTE);
  const res = await env.DB.prepare('INSERT INTO materiais (titulo, descricao, arquivo, mime, tamanho, partes, token, usuario, criado_em) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(titulo, descricao, arquivo, tipo.split(';')[0] || 'application/octet-stream', dados.length, partes, token, u.nome, agora).run();
  const id = res.meta.last_row_id;
  for (let n = 0; n < partes; n++) {
    await env.DB.prepare('INSERT INTO materiais_partes (material_id, n, dados) VALUES (?,?,?)').bind(id, n, dados.slice(n * PARTE, (n + 1) * PARTE).buffer).run();
  }
  await registrar(env, u, 'incluiu material de apoio', titulo);
  return json({ ok: true, id });
}

// Endereço público do material (para mandar o link pelo WhatsApp ou e-mail).
export async function servirMaterial(env, token) {
  const mt = await env.DB.prepare('SELECT * FROM materiais WHERE token = ? AND ativo = 1').bind(token).first();
  if (!mt) return new Response('Material não encontrado.', { status: 404 });
  if (mt.link) return Response.redirect(mt.link, 302);
  const { results } = await env.DB.prepare('SELECT dados FROM materiais_partes WHERE material_id = ? ORDER BY n').bind(mt.id).all();
  const out = new Uint8Array(mt.tamanho);
  let pos = 0;
  for (const r of results) { const b = new Uint8Array(r.dados); out.set(b, pos); pos += b.length; }
  return new Response(out.slice(0, pos), {
    headers: {
      'content-type': mt.mime || 'application/octet-stream',
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(mt.arquivo || 'material')}`,
      'cache-control': 'public, max-age=3600',
    },
  });
}

// ---------- Aviso dos retornos do dia (cron) ----------
// Uma vez por dia, a partir das 8h de Brasília, avisa cada pessoa de quantos retornos tem para hoje.
export async function avisarRetornos(env) {
  const agora = Date.now();
  const hoje = hojeISO(agora);
  const horaBR = new Date(agora - 3 * 36e5).getUTCHours();
  if (horaBR < 8) return;
  const feito = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'retornos_dia'").first();
  if (feito?.valor === hoje) return;
  await env.DB.prepare("INSERT OR REPLACE INTO config (chave, valor) VALUES ('retornos_dia', ?)").bind(hoje).run();
  const q = ETAPAS_ATIVAS.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT responsavel_id AS id, COUNT(*) AS n, SUM(proximo < ?) AS atrasados FROM prospects
    WHERE responsavel_id IS NOT NULL AND proximo IS NOT NULL AND proximo <= ? AND etapa IN (${q}) GROUP BY responsavel_id`).bind(hoje, hoje, ...ETAPAS_ATIVAS).all();
  for (const r of results) {
    const corpo = r.atrasados ? `${r.n} contato(s) para hoje, ${r.atrasados} atrasado(s).` : `${r.n} contato(s) esperando o seu retorno hoje.`;
    await avisar(env, ['socio', 'operacao', 'vendas'], { titulo: 'Sua fila de prospecção', corpo, url: '/#prospeccao', tag: 'retornos-' + hoje }, r.id);
  }
}
