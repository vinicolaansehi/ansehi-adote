import test from 'node:test';
import assert from 'node:assert/strict';
import { sugerirCompra, gastoDaTurma, gastoDaAdocao, casar, linkWhats, textoPedido, fimDaTurma, gatilhoDe, lerPagamentoMP, comissaoDe, saldoComValidade } from '../src/controle-regras.js';

const consumo = [
  { gatilho: 'visita', item_id: 1, por: 'adulto', qtd: 1, confirmado: 1 },
  { gatilho: 'visita', item_id: 2, por: 'pessoa', qtd: 1, confirmado: 1 },
  { gatilho: 'visita', item_id: 3, por: 'adulto', qtd: 5, confirmado: 0 },
  { gatilho: 'adocao', item_id: 4, por: 'placa', qtd: 1, confirmado: 1 },
  { gatilho: 'adocao', item_id: 5, por: 'duo', qtd: 2, confirmado: 1 },
];
test('consumo da visita e da adoção', () => {
  assert.deepEqual([...gastoDaTurma(consumo, 'visita', { adultos: 18, pessoas: 21 })], [[1, 18], [2, 21]]);
  assert.deepEqual([...gastoDaAdocao(consumo, 'adocao', 'duo')], [[4, 2], [5, 2]]);
  assert.deepEqual([...gastoDaAdocao(consumo, 'adocao', 'ess')], [[4, 1]]);
});
test('sugestão de compra', () => {
  const i = { saldo: 10, minimo: 12, ideal: 24, embalagem: 6, contado_em: 1 };
  assert.equal(sugerirCompra(i), 18);
  assert.equal(sugerirCompra({ ...i, saldo: 12 }), 0);
  assert.equal(sugerirCompra({ ...i, saldo: 12, esperado: 5 }), 18);
  assert.equal(sugerirCompra({ ...i, a_caminho: 18 }), 0);
  assert.equal(sugerirCompra({ ...i, minimo: null }), 0);
  assert.equal(sugerirCompra({ ...i, contado_em: null }), 0);
});
test('casar pagamentos: referência, valor e dúvida', () => {
  const v = (codigo, em, x = {}) => ({ codigo, produto: 'loja', valor_centavos: 20000, forma: 'pix', em, ...x });
  const p = (id, em, x = {}) => ({ id, valor_centavos: 20000, forma: 'pix', ref: null, em, ...x });
  assert.deepEqual(casar([v('A', 0)], [p('1', 6e5)]), [['A', '1']]);
  assert.deepEqual(casar([v('A', 0), v('B', 1e5)], [p('1', 6e5)]), []);           // duas vendas iguais: fica para uma pessoa
  assert.deepEqual(casar([v('A', 0), v('B', 1e5)], [p('1', 6e5, { ref: 'B' })]), [['B', '1']]);
  assert.deepEqual(casar([v('A', 0)], [p('1', 9 * 36e5)]), []);
  assert.deepEqual(casar([v('A', 0)], [p('1', 0, { forma: 'cartao' })]), []);
  assert.deepEqual(casar([v('A', 0, { forma: 'dinheiro' })], [p('1', 0, { forma: 'dinheiro' })]), []);
});
test('texto, WhatsApp, horário e Mercado Pago', () => {
  assert.match(textoPedido('João Silva', [{ nome: 'ANSEHI Rosé', qtd: 12, unidade: 'garrafa', embalagem: 6 }]), /Olá, João!.*ANSEHI Rosé: 12 garrafas \(2 de 6\)/s);
  assert.match(linkWhats('(31) 99999-0000', 'oi'), /^https:\/\/wa\.me\/5531999990000\?text=oi$/);
  assert.equal(linkWhats('', 'oi'), null);
  assert.equal(new Date(fimDaTurma('2027-01-02', 0, 'visita')).toISOString(), '2027-01-02T15:00:00.000Z');
  assert.equal(gatilhoDe({ nome: 'Entardecer' }), 'entardecer');
  assert.equal(gatilhoDe({ nome: 'Experience' }), 'visita');
  const mp = { id: 9, status: 'approved', collector_id: 77, transaction_amount: 200, transaction_details: { net_received_amount: 198.02 }, payment_method_id: 'pix', date_approved: '2027-01-02T12:00:00.000-03:00' };
  assert.equal(lerPagamentoMP(mp, '77').liquido_centavos, 19802);
  assert.equal(lerPagamentoMP(mp, '78'), null);
  assert.equal(lerPagamentoMP({ ...mp, status: 'pending' }, '77'), null);
  assert.equal(comissaoDe(19802, 10), 1980);
});

test('cashback com validade gasta primeiro o que vence antes', () => {
  const t = Date.parse('2027-01-10T15:00:00Z'), c = (v, expira, em = t - 5 * 864e5) => ({ tipo: 'credito', valor_centavos: v, expira, em }), u = (v, em = t) => ({ tipo: 'uso', valor_centavos: v, em });
  assert.deepEqual(saldoComValidade([c(1000, '2027-03-01'), c(500, '2027-02-01'), u(600)], '2027-01-11'), { saldo: 900, vence: '2027-03-01', vence_valor: 900 });
  assert.equal(saldoComValidade([c(500, '2027-01-10')], '2027-01-11').saldo, 0);
  assert.equal(saldoComValidade([c(500, '2027-01-05'), c(800, '2027-02-01'), u(300)], '2027-01-11').saldo, 500);
  assert.equal(saldoComValidade([], '2027-01-11').vence, null);
});
