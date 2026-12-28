import test from 'node:test';
import assert from 'node:assert/strict';
import { validarCadastro, dataNascimento } from '../src/clube.js';

const base = { nome: 'Ana Souza', whatsapp: '(31) 99999-8888', email: 'Ana@Email.com', cpf: '529.982.247-25', nascimento: '15/03/1990', consentimento: true };

test('cadastro válido é normalizado', () => {
  assert.deepEqual(validarCadastro(base), { nome: 'Ana Souza', whatsapp: '31999998888', email: 'ana@email.com', cpf: '52998224725', nascimento: '1990-03-15' });
});

test('recusa CPF inválido, nome sem sobrenome e falta de autorização', () => {
  assert.ok(validarCadastro({ ...base, cpf: '111.111.111-11' }).erro);
  assert.ok(validarCadastro({ ...base, nome: 'Ana' }).erro);
  assert.ok(validarCadastro({ ...base, consentimento: false }).erro);
});

test('data de nascimento', () => {
  assert.equal(dataNascimento('31/02/1990'), null);
  assert.equal(dataNascimento('01/01/2024'), null);
  assert.equal(dataNascimento('1985-07-09'), '1985-07-09');
});

test('aceita os nomes de campo do formulário (whats, nasc)', () => {
  const { whatsapp, nascimento, ...resto } = base;
  assert.deepEqual(validarCadastro({ ...resto, whats: whatsapp, nasc: nascimento }), validarCadastro(base));
});
