// Gera seed.sql: apadrinhadas da planilha de operação (10/12/2026) + reservadas por sorteio fixo.
// Uso: node scripts/seed.mjs > seed.sql
import { sorteioReservadas, lerChave } from '../src/regras.js';

const apadrinhadas = [
  ['Raiz|3|cf|7', 'Ana Luisa e Gustavo'],
  ['Pandora|3|cf|1', 'Sílvia e Henrique'],
  ['Amor|3|cf|2', 'Bruno e Isabela Lewer'],
  ['Raiz|3|cf|27', 'Ju Lins'],
  ['Raiz|2|cf|85', 'Nivia e Confraria Vinho Negro'],
  ['Brisa|1|cf|3', 'Michelyne e Rafael'],
  ['Raiz|3|cf|16', 'Gustavo e Joyce'],
  ['Amor|2|cf|1', 'Luiza e Leandro Gambogi'],
];
for (const [k] of apadrinhadas) if (!lerChave(k)) throw new Error('chave inválida ' + k);
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const agora = Date.UTC(2026, 11, 10);
const linhas = [
  ...apadrinhadas.map(([k, n]) => `(${q(k)},'apadrinhada',NULL,${q('planilha: ' + n)},NULL,${agora})`),
  ...sorteioReservadas(new Set(apadrinhadas.map((a) => a[0]))).map((k) => `(${q(k)},'reservada',NULL,'sorteio inicial',NULL,${agora})`),
];
const out = [];
for (let i = 0; i < linhas.length; i += 200) {
  out.push('INSERT OR IGNORE INTO videiras (chave, situacao, codigo, nota, expira_em, atualizado_em) VALUES\n' + linhas.slice(i, i + 200).join(',\n') + ';');
}
console.log(out.join('\n'));
