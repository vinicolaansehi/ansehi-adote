// Programa Embaixadores ANSEHI: lista de influenciadores, quem aborda cada um e em que etapa está.
// Rotas /api/embaixadores (lista) e /api/embaixadores/<id> (salvar).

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
    return json({ lista: results, etapas: ETAPAS_EMB, responsaveis: RESPONSAVEIS_EMB });
  }
  const x = p.match(/^\/api\/embaixadores\/(\d+)$/);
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
