import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { d1 } from './d1-local.js';
import { rotasControle, baixarVisitas, baixarAdocoes, juntarRecebimentos, conciliar, rotina8h, verEstoque, lembrarCashback } from '../src/controle.js';

const ler = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const VIS = `CREATE TABLE reservas (codigo TEXT, data TEXT, turma INTEGER, adultos INTEGER, pessoas INTEGER, nome TEXT, whatsapp TEXT, cpf TEXT, email TEXT, valor_centavos INTEGER, forma TEXT, parcelas INTEGER, status TEXT, criado_em INTEGER)`;
const dia = (n) => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const socio = { id: 1, nome: 'Gustavo', perfil: 'socio' }, vend = { id: 2, nome: 'Ket', perfil: 'vendas' };

function montar() {
  const env = { DB: d1(ler('../schema.sql'), ler('../controle-schema.sql'), ler('../controle-seed.sql')), VISITA: d1(VIS), ADOTE: d1(ler('../../schema.sql')) };
  env.DB.db.exec(`UPDATE config SET valor='0' WHERE chave='controle_inicio'; UPDATE config SET valor='1000' WHERE chave='controle_inicio';
    INSERT INTO usuarios (id,nome,perfil,criado_em) VALUES (1,'Gustavo','socio',0),(2,'Ket','vendas',0)`);
  const avisos = [];
  const avisar = async (_e, perfis, d) => { avisos.push({ perfis, ...d }); };
  const chamar = async (u, rota, corpo) => {
    const url = new URL('https://x/api/controle' + rota);
    const r = await rotasControle(new Request(url, corpo ? { method: 'POST', body: JSON.stringify(corpo) } : {}), env, u, url, async () => {}, avisar);
    return { s: r.status, ...(await r.json()) };
  };
  const saldo = async (id) => (await verEstoque(env)).itens.find((i) => i.id === id).saldo;
  return { env, chamar, saldo, avisos, avisar };
}
const id = (env, nome) => env.DB.db.prepare('SELECT id FROM est_itens WHERE nome = ?').get(nome).id;

test('permissões por perfil', async () => {
  const { chamar } = montar();
  for (const r of ['/estoque', '/compras', '/clientes', '/financeiro']) assert.equal((await chamar(vend, r)).s, 403, r);
  assert.equal((await chamar({ ...vend, perfil: 'operacao' }, '/financeiro')).s, 403);
  assert.equal((await chamar({ ...vend, perfil: 'operacao' }, '/estoque')).s, 200);
  assert.equal((await chamar(vend, '/produtos')).s, 200);
});

test('venda baixa estoque, não duplica, concilia, libera comissão e saque', async () => {
  const { env, chamar, saldo, avisos } = montar();
  const cf = id(env, 'ANSEHI Cabernet Franc');
  await chamar(socio, '/estoque/contagem', { itens: [{ id: cf, qtd: 10 }] });
  await chamar(socio, '/financeiro/comissao', { usuario_id: 2, loja_pct: 10 });
  const corpo = { chave: 'abc12345', itens: [{ id: cf, qtd: 2 }], forma: 'pix', cliente: 'Ana', whatsapp: '31999990000', aceita: true };
  const v = await chamar(vend, '/vendas', corpo);
  assert.equal(v.valor_centavos, 40000);
  assert.equal((await chamar(vend, '/vendas', corpo)).codigo, v.codigo);
  assert.equal(await saldo(cf), 8);
  assert.equal((await chamar(vend, '/vendas', { ...corpo, chave: 'zzz12345', forma: 'cartao', parcelas: 3 })).s, 400); // 3x só acima de R$ 500
  assert.equal((await chamar(vend, '/carteira')).conferindo, 4000);
  assert.equal((await chamar(vend, '/carteira/sacar', {})).s, 400);
  env.DB.db.prepare(`INSERT INTO mp_pagamentos (id, em, valor_centavos, liquido_centavos, forma, situacao) VALUES ('77', ?, 40000, 39604, 'pix', 'aprovado')`).run(Date.now());
  await conciliar(env);
  assert.equal((await chamar(vend, '/carteira')).disponivel, 3960);
  await chamar(vend, '/carteira/pix', { pix: 'ket@exemplo.com' });
  assert.equal((await chamar(vend, '/carteira/sacar', {})).s, 200);
  assert.equal(avisos.at(-1).perfis[0], 'socio');
  assert.equal((await chamar(vend, '/carteira')).disponivel, 0);
  const f = await chamar(socio, '/financeiro');
  assert.equal(f.saques.length, 1);
  assert.equal((await chamar(socio, '/financeiro/saque', { id: f.saques[0].id })).s, 200);
  assert.equal((await chamar(socio, '/financeiro/saque', { id: f.saques[0].id })).s, 404);
  // devolvido no Mercado Pago: a comissão sai do saldo
  env.DB.db.exec(`UPDATE mp_pagamentos SET situacao='estornado'`);
  await conciliar(env);
  assert.equal((await chamar(vend, '/carteira')).disponivel, -3960);
});

test('cancelar devolve ao estoque; vendedor não cancela venda dos outros', async () => {
  const { env, chamar, saldo } = montar();
  const r = id(env, 'ANSEHI Rosé');
  await chamar(socio, '/estoque/contagem', { itens: [{ id: r, qtd: 5 }] });
  const v = await chamar(socio, '/vendas', { chave: 'k1234567', itens: [{ id: r, qtd: 1 }], forma: 'dinheiro' });
  assert.equal((await chamar(vend, `/vendas/${v.codigo}/cancelar`, {})).s, 403);
  assert.equal((await chamar(socio, `/vendas/${v.codigo}/cancelar`, {})).s, 200);
  assert.equal((await chamar(socio, `/vendas/${v.codigo}/cancelar`, {})).s, 403);
  assert.equal(await saldo(r), 5);
});

test('padrinho tem desconto e cashback', async () => {
  const { env, chamar } = montar();
  env.DB.db.exec(`INSERT INTO padrinhos (nome,plano,cpf,ativo,origem,atualizado_em) VALUES ('Ju','duo','52998224725',1,'teste',0)`);
  const v = await chamar(vend, '/vendas', { chave: 'p1234567', itens: [{ id: 1, qtd: 1 }], forma: 'pix', cpf: '529.982.247-25' });
  assert.equal(v.valor_centavos, 15000);
  assert.equal(env.DB.db.prepare('SELECT valor_centavos v FROM cashback').get().v, 750);
});

test('visita terminada dá baixa uma vez e se corrige; contagem posterior manda', async () => {
  const { env, chamar, saldo } = montar();
  const taca = id(env, 'Taça de cristal personalizada'), rolha = id(env, 'Rolha para o Marco Fundador');
  await chamar(socio, '/estoque/contagem', { itens: [{ id: taca, qtd: 100 }, { id: rolha, qtd: 100 }] });
  env.DB.db.exec('UPDATE est_itens SET contado_em = 1');
  const res = (c, d, a, p, s = 'paga') => env.VISITA.db.prepare(`INSERT INTO reservas VALUES (?,?,0,?,?,'Fulano','31988887777',NULL,NULL,25000,'pix',1,?,?)`).run(c, d, a, p, s, Date.now());
  res('A', dia(-2), 18, 21); res('B', dia(3), 10, 10); res('C', dia(-2), 9, 9, 'cancelada');
  await baixarVisitas(env); await baixarVisitas(env);
  assert.equal(await saldo(taca), 82); assert.equal(await saldo(rolha), 79);
  res('D', dia(-2), 2, 2);
  await baixarVisitas(env);
  assert.equal(await saldo(taca), 80);
  assert.equal((await verEstoque(env)).itens.find((i) => i.id === taca).esperado, 10);
  await chamar(socio, '/estoque/contagem', { itens: [{ id: taca, qtd: 70 }] });
  res('E', dia(-2), 5, 5);
  await baixarVisitas(env);
  assert.equal(await saldo(taca), 70);
  await juntarRecebimentos(env);
  assert.equal(env.DB.db.prepare(`SELECT COUNT(*) n FROM fin_recebimentos`).get().n, 4);
  const cl = await chamar(socio, '/clientes');
  assert.equal(cl.clientes.length, 1); assert.equal(cl.clientes[0].assunto.motivo, 'pos_visita');
  await chamar(socio, '/clientes', { fone: cl.clientes[0].fone, motivo: 'parar' });
  assert.equal((await chamar(socio, '/clientes')).para_falar, 0);
});

test('adoção gasta placa, haste e chapéu', async () => {
  const { env, chamar, saldo } = montar();
  const [pl, ch] = [id(env, 'Placa da videira'), id(env, 'Chapéu Panamá')];
  await chamar(socio, '/estoque/contagem', { itens: [{ id: pl, qtd: 10 }, { id: ch, qtd: 5 }] });
  env.DB.db.exec('UPDATE est_itens SET contado_em = 1');
  env.ADOTE.db.prepare(`INSERT INTO pedidos (codigo,plano,cf,valor_centavos,status,criado_em,atualizado_em) VALUES ('AUV-1','duo','x',349000,'paga',?,0)`).run(Date.now());
  await baixarAdocoes(env); await baixarAdocoes(env);
  assert.equal(await saldo(pl), 8); assert.equal(await saldo(ch), 3);
});

test('segunda, 8h: e-mail automático uma vez, resto no aviso; chegou vira estoque e conta', async () => {
  const { env, chamar, saldo, avisos, avisar } = montar();
  const cf = id(env, 'ANSEHI Cabernet Franc'), g = id(env, 'Guardanapo');
  await chamar(socio, '/fornecedores', { nome: 'Adega X', contato: 'João', email: 'x@exemplo.com', auto: true });
  await chamar(socio, '/itens', { id: cf, nome: 'ANSEHI Cabernet Franc', categoria: 'Vinhos', unidade: 'garrafa', preco: 200, minimo: 12, ideal: 24, embalagem: 6, fornecedor_id: 1 });
  await chamar(socio, '/itens', { id: g, nome: 'Guardanapo', categoria: 'Descartáveis e limpeza', minimo: 5, ideal: 10 });
  await chamar(socio, '/estoque/contagem', { itens: [{ id: cf, qtd: 3 }, { id: g, qtd: 1 }] });
  env.RESEND_API_KEY = 'x'; env.DB.db.exec(`INSERT INTO config VALUES ('compras_email','henrique@exemplo.com')`);
  const real = globalThis.fetch, mails = [];
  globalThis.fetch = async (_u, o) => { mails.push(JSON.parse(o.body)); return new Response('{}'); };
  const seg = Date.parse('2027-01-04T11:00:30Z');
  try { await rotina8h(env, avisar, seg - 6e4); assert.equal(mails.length, 0); await rotina8h(env, avisar, seg); await rotina8h(env, avisar, seg + 6e4); } finally { globalThis.fetch = real; }
  assert.equal(mails.length, 1);
  assert.equal(mails[0].reply_to, 'henrique@exemplo.com'); assert.match(mails[0].text, /24 garrafas|garrafas/);
  assert.equal(avisos.length, 1); assert.match(avisos[0].corpo, /Adega X.*Guardanapo/);
  const c = await chamar(socio, '/compras');
  assert.equal(c.abertas.length, 1); assert.equal(c.lista.length, 1);
  await chamar(socio, `/compras/${c.abertas[0].id}/chegou`, { itens: [], valor: '1.200,00'.replace('.', '') });
  assert.equal(await saldo(cf), 27);
  assert.equal((await chamar(socio, `/compras/${c.abertas[0].id}/chegou`, {})).s, 404);
  assert.equal((await chamar(socio, '/financeiro')).contas[0].valor_centavos, 120000);
});

test('crédito da visita: em qualquer venda acima de R$ 120, 25 por adulto, até o total de adultos do dia; cancelar devolve; evento não tem', async () => {
  const { env, chamar } = montar();
  const res = (c, d, p, n, w, v = 50000, s = 'paga') => env.VISITA.db.prepare(`INSERT INTO reservas VALUES (?,?,0,?,?,?,?,NULL,NULL,?,'pix',1,?,?)`).run(c, d, p, p + 2, n, w, v, s, Date.now());
  res('V1', dia(0), 2, 'Ána Souza', '31977776666'); res('V2', dia(1), 9, 'Bia Lima', '31966665555'); res('V3', dia(-1), 9, 'Caio Reis', '31955554444'); res('V4', dia(0), 3, 'Davi Cortesia', '31944443333', 0);
  const de = async (q) => (await chamar(vend, '/buscar?q=' + q)).clientes[0], restam = async () => (await chamar(vend, '/produtos')).credito.restam;
  let n = 0;
  const vende = async (credito, x = {}, item = 1, qtd = 1) => chamar(vend, '/vendas', { chave: 'cv0000' + (10 + n++), credito, itens: [{ id: item, qtd }], forma: 'pix', ...x });
  assert.equal((await de('ana')).creditos, 2); assert.equal(await restam(), 5);
  assert.equal((await vende(1, {}, 12, 2)).s, 400); // R$ 120 exatos não vale
  assert.equal((await vende(-1)).s, 400); assert.equal((await vende(1.5)).s, 400); assert.equal((await vende(6, {}, 1, 2)).s, 400);
  assert.equal((await vende(1, { cliente: 'Acompanhante' })).valor_centavos, 17500); // sem reserva no nome
  const v = await vende(2, { ref: (await de('ana')).ref }); assert.equal(v.valor_centavos, 15000);
  assert.equal(await restam(), 2); assert.equal((await de('ana')).creditos, 0);
  assert.equal((await vende(3)).s, 400);
  await chamar(vend, `/vendas/${v.codigo}/cancelar`, {}); assert.equal(await restam(), 4); assert.equal((await de('ana')).creditos, 2);
  assert.equal((await vende(true)).valor_centavos, 17500); // tela aberta antes desta versão
  // padrinho: o mínimo conta depois do desconto do plano (R$ 140 com 15% = R$ 119)
  env.DB.db.exec(`INSERT INTO padrinhos (nome, whatsapp, cpf, plano, ativo, origem, atualizado_em) VALUES ('Davi Cortesia','31944443333','52998224725','sel',1,'teste',0)`);
  const ref = (await de('davi')).ref; assert.equal((await vende(1, { ref }, 4)).s, 400); assert.equal((await vende(1, { ref })).valor_centavos, 14500);
  const { EVENTOS_VISITA } = await import('../src/regras.js'), antes = EVENTOS_VISITA[dia(0)];
  EVENTOS_VISITA[dia(0)] = { turma: 0, nome: 'Entardecer' };
  try { assert.equal(await restam(), 0); assert.equal((await vende(1)).s, 400); } finally { EVENTOS_VISITA[dia(0)] = antes; }
});

test('não compareceu: sai do crédito do dia, do nome da visita e da baixa', async () => {
  const { env, chamar } = montar();
  const res = (c, n, w, a) => env.VISITA.db.prepare(`INSERT INTO reservas VALUES (?,?,0,?,?,?,?,NULL,NULL,1,'pix',1,'paga',0)`).run(c, dia(0), a, a, n, w);
  res('V1', 'Ana Souza', '31977776666', 2); res('V2', 'Bia Lima', '31966665555', 3);
  const restam = async () => (await chamar(vend, '/produtos')).credito.restam, bia = async () => (await chamar(vend, '/buscar?q=bia')).clientes[0];
  assert.equal(await restam(), 5); assert.equal((await bia()).hoje, true);
  env.DB.db.exec(`INSERT INTO checkins (codigo, usuario, em, faltou) VALUES ('V2','Silvia',0,1), ('V1','Silvia',0,0)`);
  assert.equal(await restam(), 2); assert.equal((await bia()).hoje, false); assert.equal((await bia()).creditos, 0);
});

test('total de hoje: soma por forma e por pessoa, sem canceladas; vendas vê só o próprio', async () => {
  const { env, chamar } = montar();
  const v = (u, chave, forma, id) => chamar(u, '/vendas', { chave, forma, itens: [{ id, qtd: 1 }] });
  await v(socio, 'hj000001', 'pix', 1); await v(vend, 'hj000002', 'cartao', 2);
  const c = await v(vend, 'hj000003', 'pix', 3); await chamar(vend, `/vendas/${c.codigo}/cancelar`, {});
  await v(socio, 'hj000004', 'pix', 1); env.DB.db.exec(`UPDATE loja_vendas SET em = em - 2 * 864e5 WHERE chave = 'hj000004'`);
  assert.deepEqual((await chamar(socio, '/vendas')).hoje, { valor: 38000, n: 2, credito: 0, formas: [['pix', 20000], ['cartao', 18000]], pessoas: [['Gustavo', 20000], ['Ket', 18000]] });
  assert.deepEqual((await chamar(vend, '/vendas')).hoje, { valor: 18000, n: 1, credito: 0, formas: [['cartao', 18000]], pessoas: [] });
});

test('cashback da loja: busca sem expor dados, ganha, usa e é lembrado', async () => {
  const { env, chamar } = montar();
  env.VISITA.db.prepare(`INSERT INTO reservas VALUES ('V1',?,0,2,2,'Ána Souza','31977776666','52998224725','ana@exemplo.com',50000,'pix',1,'paga',?)`).run(dia(-3), Date.now());
  assert.equal((await chamar({ ...vend, perfil: 'operacao' }, '/clientes/regras', { loja: 5 })).s, 403);
  assert.equal((await chamar(socio, '/clientes/regras', { loja: 4, validade: 10, aviso: 15 })).s, 400);
  const b = await chamar(vend, '/buscar?q=ana%20so'), preco = env.DB.db.prepare('SELECT preco_centavos p FROM est_itens WHERE id = 1').get().p, ganho = Math.round(preco * 0.04);
  assert.equal(b.clientes.length, 1); assert.doesNotMatch(JSON.stringify(b), /97777|529982|exemplo/);
  assert.equal((await chamar(vend, '/buscar?q=a')).clientes.length, 0);
  const vende = (chave, x) => chamar(vend, '/vendas', { chave, ref: b.clientes[0].ref, itens: [{ id: 1, qtd: 1 }], forma: 'pix', ...x });
  assert.equal((await vende('cb000001')).ganhou, 0); // sem regra, nada
  await chamar(socio, '/clientes/regras', { loja: 4, validade: 10, aviso: 10, email: true });
  assert.equal((await vende('cb000002')).ganhou, ganho);
  assert.deepEqual({ ...env.DB.db.prepare(`SELECT cliente, whatsapp, cpf FROM loja_vendas LIMIT 1`).get() }, { cliente: 'Ána Souza', whatsapp: '5531977776666', cpf: '52998224725' });
  const real = globalThis.fetch, mails = [];
  env.RESEND_API_KEY = 'x'; globalThis.fetch = async (_u, o) => { mails.push(JSON.parse(o.body)); return new Response('{}'); };
  try { await lembrarCashback(env); await lembrarCashback(env); } finally { globalThis.fetch = real; }
  assert.equal(mails.length, 1); assert.deepEqual(mails[0].to, ['ana@exemplo.com']);
  assert.match((await chamar(socio, '/clientes')).clientes[0].assunto.motivo, /^cb:/);
  const v = await vende('cb000003', { usar_cashback: true });
  assert.equal(v.valor_centavos, preco - ganho);
  await chamar(socio, `/vendas/${v.codigo}/cancelar`, {});
  assert.equal((await chamar(vend, '/buscar?q=ana')).clientes[0].cashback, ganho);
});
