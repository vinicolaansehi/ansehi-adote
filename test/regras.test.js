import test from 'node:test';
import assert from 'node:assert/strict';
import { lerChave, idPlaca, videirasDoPlano, totalVideiras, sorteioReservadas, cpfValido } from '../src/regras.js';

test('total do vinhedo bate com a contagem do Cleiton', () => {
  assert.deepEqual(totalVideiras(), { cf: 2465, alv: 1548, total: 4013 });
});
test('chaves válidas e inválidas', () => {
  assert.equal(idPlaca('Raiz|3|cf|27'), 'Raiz F3 #027');
  assert.equal(lerChave('Raiz|1|alv|1'), null);      // Raiz não tem Alvarinho
  assert.equal(lerChave('Pandora|1|cf|157'), null);  // Pandora F1 tem 156 CF
  assert.ok(lerChave('Pandora|1|alv|80'));
});
test('uvas por plano', () => {
  assert.equal(videirasDoPlano('res', 'Raiz|3|cf|1', null), null);
  assert.match(videirasDoPlano('res', 'Pandora|1|alv|1', null), /Cabernet/);
  assert.match(videirasDoPlano('sel', 'Raiz|3|cf|1', 'Pandora|1|alv|1'), /Duetto/);
  assert.match(videirasDoPlano('duo', 'Raiz|3|cf|1', null), /Alvarinho/);
  assert.equal(videirasDoPlano('duo', 'Raiz|3|cf|1', 'Pandora|1|alv|1'), null);
});
test('sorteio de reservadas: 15% CF e 5% Alvarinho do total, sem tocar as apadrinhadas', () => {
  const ocup = new Set(['Raiz|3|cf|27']);
  const r = sorteioReservadas(ocup);
  assert.equal(r.filter((k) => k.includes('|cf|')).length, 602);
  assert.equal(r.filter((k) => k.includes('|alv|')).length, 201);
  assert.ok(!r.includes('Raiz|3|cf|27'));
  assert.deepEqual(r, sorteioReservadas(ocup)); // sempre o mesmo
});
test('CPF', () => { assert.ok(cpfValido('529.982.247-25')); assert.ok(!cpfValido('111.111.111-11')); });
