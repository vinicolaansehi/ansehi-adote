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

test('canal da venda no site', async () => {
  const { canalDoSite } = await import('../src/regras.js');
  const u = (q) => ({ url: `https://visita.ansehi.com.br/?${q}` });
  assert.equal(canalDoSite(u('utm_source=ig&utm_medium=social&utm_content=link_in_bio&fbclid=x')), 'Bio do Instagram');
  assert.equal(canalDoSite(u('utm_source=meta&utm_medium=paid&utm_campaign=c')), 'Anúncio Meta');
  assert.equal(canalDoSite(u('fbclid=abc')), 'Facebook/Instagram sem UTM');
  assert.equal(canalDoSite(u('utm_source=google')), 'google');
  assert.equal(canalDoSite({ url: 'https://visita.ansehi.com.br/' }), 'Direto ou outro');
  assert.equal(canalDoSite(null), 'Sem dado de origem');
});

import { chaveProspect, etapaDepois } from '../src/regras.js';
test('prospecção: chave sem acento e etapa só avança', () => {
  assert.equal(chaveProspect('Hotel Pousada São José Ltda.', '(31) 99876-5432'), 'hotelpousadasaojoseltda|98765432');
  assert.equal(chaveProspect('', '123'), '');
  assert.equal(etapaDepois('novo', 'ligacao'), 'ligacao');
  assert.equal(etapaDepois('ligacao', 'material'), 'material');
  assert.equal(etapaDepois('material', 'ligacao'), 'material');
  assert.equal(etapaDepois('proposta', 'material'), 'proposta');
  assert.equal(etapaDepois('novo', 'nota'), 'novo');
});

test('evento da Visita tem vagas próprias só na sua turma', async () => {
  const { capacidadeTurma } = await import('../src/regras.js');
  assert.equal(capacidadeTurma('2027-02-27', 2), 50);
  assert.equal(capacidadeTurma('2027-02-27', 0), 25);
  assert.equal(capacidadeTurma('2027-03-20', 2, 30), 18);
  assert.equal(capacidadeTurma('2027-01-09', 2), 25);
});
