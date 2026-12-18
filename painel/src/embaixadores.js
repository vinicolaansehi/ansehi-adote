// Programa Embaixadores ANSEHI: lista de influenciadores, quem aborda cada um e em que etapa está.
// Rotas /api/embaixadores (GET lista, POST novo) e /api/embaixadores/<id> (POST salvar, DELETE excluir).

import { PODE, ETAPAS_EMB, RESPONSAVEIS_EMB } from './regras.js';

const json = (dados, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const limpar = (s, max = 200) => { const t = String(s ?? '').trim().slice(0, max); return t || null; };

export async function rotasEmbaixadores(req, env, u, url, registrar) {
  if (!PODE.embaixadores.includes(u.perfil)) return erro('Sem acesso.', 403);
  const p = url.pathname, m = req.method;
  if (p === '/api/embaixadores' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM embaixadores ORDER BY prioridade, nome').all();
    for (const e of results) { e.tem_foto = e.foto ? 1 : 0; delete e.foto; } // a foto vai por /app-foto/<id>.jpg
    return json({ lista: results, etapas: ETAPAS_EMB, responsaveis: RESPONSAVEIS_EMB });
  }
  if (p === '/api/embaixadores' && m === 'POST') {
    const b = (await req.json().catch(() => null)) || {};
    const nome = limpar(b.nome, 120);
    if (!nome) return erro('Informe o nome.');
    const instagram = limpar(b.instagram)?.replace(/^@|https?:\/\/(www\.)?instagram\.com\/|\/.*$/g, '') || null;
    if (instagram) {
      const ja = await env.DB.prepare('SELECT nome FROM embaixadores WHERE lower(instagram) = lower(?)').bind(instagram).first();
      if (ja) return erro(`@${instagram} já está na lista (${ja.nome}).`);
    }
    let wa = String(b.whatsapp ?? '').replace(/\D/g, '');
    if (wa.length === 13 && wa.startsWith('55')) wa = wa.slice(2);
    if (wa && wa.length !== 11) return erro('WhatsApp com DDD e 9 dígitos, por exemplo 31 99999-9999.');
    const responsavel = RESPONSAVEIS_EMB[b.responsavel] ? b.responsavel : 'gustavo';
    const tipo = b.tipo === 'parceiro' ? 'parceiro' : 'embaixador';
    const prioridade = b.prioridade === 'A' ? 'A' : 'B';
    const r = await env.DB.prepare(`INSERT INTO embaixadores (nome, instagram, whatsapp, email, cidade, eixo, seguidores, engajamento, bio, responsavel, prioridade, tipo, etapa, obs, atualizado_em)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'abordar',?,?)`)
      .bind(nome, instagram, wa || null, limpar(b.email), limpar(b.cidade, 80), limpar(b.eixo, 40), limpar(b.seguidores), limpar(b.engajamento), limpar(b.bio, 600), responsavel, prioridade, tipo, limpar(b.obs, 2000), Date.now()).run();
    await registrar(env, u, 'cadastrou embaixador', nome, { instagram, responsavel });
    return json({ ok: true, id: r.meta.last_row_id });
  }
  const x = p.match(/^\/api\/embaixadores\/(\d+)$/);
  if (x && m === 'DELETE') {
    const atual = await env.DB.prepare('SELECT * FROM embaixadores WHERE id = ?').bind(Number(x[1])).first();
    if (!atual) return erro('Perfil não encontrado.', 404);
    await env.DB.prepare('DELETE FROM embaixadores WHERE id = ?').bind(atual.id).run();
    // Libera a videira do embaixador e desliga o cupom e o app.
    await env.ADOTE.prepare('DELETE FROM videiras WHERE codigo = ?').bind('EMB-' + atual.id).run();
    await env.VISITA.prepare('UPDATE embaixadores_cupom SET ativo = 0, atualizado_em = ? WHERE embaixador_id = ?').bind(Date.now(), atual.id).run();
    await registrar(env, u, 'excluiu embaixador', atual.nome, { instagram: atual.instagram, etapa: atual.etapa });
    return json({ ok: true });
  }
  if (x && m === 'POST') {
    const id = Number(x[1]);
    const atual = await env.DB.prepare('SELECT * FROM embaixadores WHERE id = ?').bind(id).first();
    if (!atual) return erro('Perfil não encontrado.', 404);
    const b = (await req.json().catch(() => null)) || {};
    const novo = { ...atual };
    for (const c of ['seguidores', 'engajamento', 'email', 'obs', 'instagram']) if (c in b) novo[c] = limpar(b[c], c === 'obs' ? 2000 : 200);
    if ('instagram' in b && novo.instagram) novo.instagram = novo.instagram.replace(/^@|https?:\/\/(www\.)?instagram\.com\/|\/.*$/g, '');
    if ('whatsapp' in b) {
      let d = String(b.whatsapp ?? '').replace(/\D/g, '');
      if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
      if (d && d.length !== 11) return erro('WhatsApp com DDD e 9 dígitos, por exemplo 31 99999-9999.');
      novo.whatsapp = d || null;
    }
    if ('etapa' in b) { if (!ETAPAS_EMB[b.etapa]) return erro('Etapa inválida.'); novo.etapa = b.etapa; }
    if ('responsavel' in b) { if (!RESPONSAVEIS_EMB[b.responsavel]) return erro('Responsável inválido.'); novo.responsavel = b.responsavel; }
    await env.DB.prepare('UPDATE embaixadores SET instagram=?, whatsapp=?, email=?, seguidores=?, engajamento=?, obs=?, etapa=?, responsavel=?, atualizado_em=? WHERE id=?')
      .bind(novo.instagram, novo.whatsapp, novo.email, novo.seguidores, novo.engajamento, novo.obs, novo.etapa, novo.responsavel, Date.now(), id).run();
    const mudou = Object.keys(b).filter((k) => String(atual[k] ?? '') !== String(novo[k] ?? ''));
    if (mudou.length) await registrar(env, u, 'atualizou embaixador', atual.nome, Object.fromEntries(mudou.map((k) => [k, novo[k]])));
    return json({ ok: true, item: novo });
  }
  return erro('Rota não encontrada', 404);
}
