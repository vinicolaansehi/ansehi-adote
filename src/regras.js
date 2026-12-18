// Regras do Adote uma Videira (doc 02 e doc 04 do projeto ANSEHI).
// Funções puras: rodam no Worker e nos testes com Node.

// Planos vigentes (doc 02). Essencial, Seleção e Reserva: só Cabernet Franc. Duetto: 1 Cabernet Franc + 1 Alvarinho.
export const PLANOS = {
  ess: { nome: 'Essencial', centavos: 89000, uvas: ['cf'] },
  sel: { nome: 'Seleção', centavos: 159000, uvas: ['cf'] },
  res: { nome: 'Reserva', centavos: 279000, uvas: ['cf'] },
  duo: { nome: 'Duetto', centavos: 349000, uvas: ['cf', 'alv'] },
};
export const PARCELAS_MAX = 12;
// Visita Fundadora incluída em cada plano (doc 02): pessoas por visita e quantidade de visitas.
export const VISITA = { ess: null, sel: { pessoas: 1, usos: 1 }, res: { pessoas: 2, usos: 1 }, duo: { pessoas: 2, usos: 2 } };
export const RESERVA_MINUTOS = 20;   // tempo que a videira fica segura durante o pagamento
export const PIX_MINUTOS = 30;
export const LINK_HORAS = 24;      // link de venda da equipe segura a videira por 24 horas

// Bancadas, de cima (1) para baixo (7). Fileira 1 junto ao talude, 3 na beirada (doc 04).
export const BANCADAS = ['Pandora', 'Brisa', 'Sentido', 'Real', 'Amor', 'Origem', 'Raiz'];
// Contagem do Cleiton (10/12/2026): [Cabernet Franc, Alvarinho] por fileira 1, 2, 3.
export const CONTAGEM = [
  [[156, 80], [145, 67], [159, 83]],
  [[121, 90], [125, 110], [148, 95]],
  [[130, 83], [127, 107], [107, 75]],
  [[122, 94], [143, 97], [112, 92]],
  [[100, 87], [100, 91], [99, 90]],
  [[77, 73], [84, 70], [75, 64]],
  [[122, 0], [105, 0], [108, 0]],
];
export const UVA_NOME = { cf: 'Cabernet Franc', alv: 'Alvarinho' };

export function qtd(bancada, fileira, uva) {
  const b = BANCADAS.indexOf(bancada);
  if (b < 0 || !(fileira >= 1 && fileira <= 3)) return 0;
  return CONTAGEM[b][fileira - 1][uva === 'alv' ? 1 : 0];
}

// Chave de uma videira: "Raiz|3|cf|27" (bancada, fileira, uva, número dentro da fileira e da uva).
export function lerChave(chave) {
  const m = /^([A-Za-z]+)\|([123])\|(cf|alv)\|(\d{1,3})$/.exec(String(chave || ''));
  if (!m) return null;
  const [, bancada, f, uva, n] = m;
  const fileira = Number(f), numero = Number(n);
  if (numero < 1 || numero > qtd(bancada, fileira, uva)) return null;
  return { bancada, fileira, uva, numero };
}

// ID que vai na placa: "Raiz F3 #027".
export function idPlaca(chave) {
  const v = lerChave(chave);
  return v ? `${v.bancada} F${v.fileira} #${String(v.numero).padStart(3, '0')}` : '';
}

export function totalVideiras() {
  let cf = 0, alv = 0;
  for (const b of CONTAGEM) for (const [c, a] of b) { cf += c; alv += a; }
  return { cf, alv, total: cf + alv };
}

// Confere se as videiras escolhidas batem com o plano.
export function videirasDoPlano(plano, cf, alv) {
  const p = PLANOS[plano];
  if (!p) return 'Escolha um plano.';
  const a = lerChave(cf);
  if (!a || a.uva !== 'cf') return 'Escolha uma Cabernet Franc.';
  if (plano === 'duo') {
    const b = lerChave(alv);
    if (!b || b.uva !== 'alv') return 'No Duetto, escolha também uma Alvarinho.';
  } else if (alv) return 'Alvarinho é exclusivo do Duetto.';
  return null;
}

// Reservadas pela ANSEHI (escassez e ações com influenciadores): 15% do total em Cabernet Franc e 5% em Alvarinho,
// por sorteio fixo. Usado só para gerar a carga inicial do banco (seed.sql); depois a equipe libera pelo painel.
export function sorteioReservadas(ocupadas, semente = 20261210) {
  let x = semente;
  const rnd = () => { x |= 0; x = x + 0x6D2B79F5 | 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const { total } = totalVideiras();
  const out = [];
  for (const [uva, q] of [['cf', Math.round(total * 0.15)], ['alv', Math.round(total * 0.05)]]) {
    const todas = [];
    for (let b = 0; b < 7; b++) for (let f = 1; f <= 3; f++) {
      const n = CONTAGEM[b][f - 1][uva === 'alv' ? 1 : 0];
      for (let i = 1; i <= n; i++) { const k = `${BANCADAS[b]}|${f}|${uva}|${i}`; if (!ocupadas.has(k)) todas.push(k); }
    }
    for (let k = todas.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [todas[k], todas[j]] = [todas[j], todas[k]]; }
    out.push(...todas.slice(0, q));
  }
  return out;
}

export function cpfValido(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => {
    let t = 0;
    for (let i = 0; i < n; i++) t += Number(d[i]) * (n + 1 - i);
    const r = (t * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export function emailValido(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());
}

export function whatsappValido(v) {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 13;
}

export function gerarCodigo() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let s = '';
  for (const b of bytes) s += alfabeto[b % alfabeto.length];
  return `AUV-${s}`;
}

export function reais(centavos) {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Programa Embaixadores: o cupom soma 15% no Adote (desconto do seguidor + comissão do embaixador).
export const TETO_CUPOM_ADOTE = 15;
export const DESCONTOS_ADOTE = [5, 10];
export const normalizarCupom = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
export const comDesconto = (centavos, pct) => Math.round(centavos * (100 - pct) / 100);
