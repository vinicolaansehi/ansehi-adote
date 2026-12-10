import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chaveDe, cashbackDe, CASHBACK_PCT, limitesMes } from '../src/regras.js';

test('lê o ID da placa', () => {
  assert.equal(chaveDe('Raiz F3 #007'), 'Raiz|3|cf|7');
  assert.equal(chaveDe('brisa f1 #3', 'alv'), 'Brisa|1|alv|3');
  assert.equal(chaveDe('Amor|2|cf|1'), 'Amor|2|cf|1');
  assert.equal(chaveDe('qualquer'), null);
});

test('cashback por plano (doc 02)', () => {
  assert.deepEqual(CASHBACK_PCT, { ess: 3, sel: 3, res: 5, duo: 5 });
  assert.equal(cashbackDe(349000, 5), 17450);
  assert.equal(cashbackDe(25000, 3), 750);
});

test('mês no horário de Brasília', () => {
  const [ini, fim] = limitesMes('2026-12');
  assert.equal(new Date(ini).toISOString(), '2026-12-01T03:00:00.000Z');
  assert.equal(new Date(fim).toISOString(), '2027-01-01T03:00:00.000Z');
});
