// Clube do Café da Café & Vinho (28/12/2026).
// O formulário público fica em forms.ansehi.com.br (arquivos em public/clube/) e grava aqui, no banco do painel.
// No painel, o menu ☰ do topo abre a lista de cadastros, com o botão de boas-vindas no WhatsApp.

import { cpfValido } from './regras.js';

const json = (dados, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const erro = (msg, status = 400) => json({ erro: msg }, status);
const limpar = (s, max = 120) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const digitos = (s) => String(s ?? '').replace(/\D/g, '');

// A tabela nasce sozinha na primeira chamada, sem migração manual.
async function garantirTabela(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS clube_cafe (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL, whatsapp TEXT NOT NULL, email TEXT NOT NULL,
    cpf TEXT NOT NULL UNIQUE, nascimento TEXT NOT NULL,
    consentimento_em INTEGER NOT NULL, criado_em INTEGER NOT NULL, atualizado_em INTEGER NOT NULL,
    boas_vindas_em INTEGER, boas_vindas_por TEXT
  )`).run();
}

// Data dd/mm/aaaa ou aaaa-mm-dd → aaaa-mm-dd, só se existir e a idade fizer sentido.
export function dataNascimento(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/), d, mo, y;
  if (m) [, d, mo, y] = m.map(Number);
  else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [, y, mo, d] = m.map(Number);
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCDate() !== d || dt.getUTCMonth() !== mo - 1) return null;
  const idade = (Date.now() - dt.getTime()) / 31557600000;
  if (idade < 12 || idade > 110) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function validarCadastro(b) {
  const nome = limpar(b.nome, 120);
  if (nome.split(' ').length < 2 || nome.length < 5) return { erro: 'Escreva nome e sobrenome.' };
  const whatsapp = digitos(b.whatsapp ?? b.whats).replace(/^55(?=\d{10,11}$)/, '');
  if (![10, 11].includes(whatsapp.length)) return { erro: 'Confira o WhatsApp com DDD.' };
  const email = limpar(b.email, 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { erro: 'Confira o e-mail.' };
  const cpf = digitos(b.cpf);
  if (!cpfValido(cpf)) return { erro: 'Esse CPF não confere.' };
  const nascimento = dataNascimento(b.nascimento ?? b.nasc);
  if (!nascimento) return { erro: 'Confira a data de nascimento.' };
  if (b.consentimento !== true) return { erro: 'Marque a autorização para concluir.' };
  return { nome, whatsapp, email, cpf, nascimento };
}

// POST público vindo de forms.ansehi.com.br. O mesmo CPF atualiza o cadastro em vez de duplicar.
export async function cadastrarClube(req, env) {
  const b = (await req.json().catch(() => null)) || {};
  if (b.site) return json({ ok: true }); // campo escondido: robô preencheu
  const v = validarCadastro(b);
  if (v.erro) return erro(v.erro);
  await garantirTabela(env);
  const agora = Date.now();
  await env.DB.prepare(`INSERT INTO clube_cafe (nome, whatsapp, email, cpf, nascimento, consentimento_em, criado_em, atualizado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cpf) DO UPDATE SET nome = excluded.nome, whatsapp = excluded.whatsapp, email = excluded.email,
      nascimento = excluded.nascimento, consentimento_em = excluded.consentimento_em, atualizado_em = excluded.atualizado_em`)
    .bind(v.nome, v.whatsapp, v.email, v.cpf, v.nascimento, agora, agora, agora).run();
  return json({ ok: true });
}

const csv = (linhas) => '\ufeff' + linhas.map((l) => l.map((c) => {
  const s = String(c ?? '');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(';')).join('\r\n');

// Rotas do painel (com login).
export async function rotasClube(req, env, u, url, podeVer) {
  if (!podeVer) return erro('Seu perfil não vê o Clube do Café.', 403);
  await garantirTabela(env);
  const p = url.pathname;
  if (p === '/api/clube-cafe' && req.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM clube_cafe ORDER BY criado_em DESC').all();
    return json({ cadastros: results });
  }
  if (p === '/api/clube-cafe.csv' && req.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT * FROM clube_cafe ORDER BY criado_em DESC').all();
    const quando = (ms) => (ms ? new Date(ms - 3 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '');
    const corpo = csv([['nome', 'whatsapp', 'email', 'cpf', 'nascimento', 'cadastro', 'boas_vindas', 'enviada_por'],
      ...results.map((c) => [c.nome, c.whatsapp, c.email, c.cpf, c.nascimento.split('-').reverse().join('/'), quando(c.criado_em), quando(c.boas_vindas_em), c.boas_vindas_por])]);
    return new Response(corpo, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="clube-do-cafe.csv"', 'cache-control': 'no-store' } });
  }
  const x = p.match(/^\/api\/clube-cafe\/(\d+)\/boas-vindas$/);
  if (x && req.method === 'POST') {
    await env.DB.prepare('UPDATE clube_cafe SET boas_vindas_em = ?, boas_vindas_por = ? WHERE id = ?').bind(Date.now(), u.nome, Number(x[1])).run();
    return json({ ok: true });
  }
  return erro('Não encontrado.', 404);
}
