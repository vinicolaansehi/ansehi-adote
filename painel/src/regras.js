// Regras do painel. Planos e videiras vêm do site do Adote (../../src/regras.js); a Visita Fundadora repete aqui
// o que o site de visitas usa (turmas, capacidade, preços), porque o código dele fica em outro repositório.

export { PLANOS, VISITA, BANCADAS, UVA_NOME, qtd, lerChave, idPlaca, videirasDoPlano, cpfValido } from '../../src/regras.js';

export const TURMAS = ['10h', '13h', '15h'];
export const CAPACIDADE = 25;
// Eventos que ocupam uma turma da Visita no dia (mesmas datas e vagas de src/eventos-dados.js do site de visitas).
export const EVENTOS_VISITA = {
  '2027-02-27': { turma: 2, nome: 'Entardecer', capacidade: 50, soAdultos: true },
  '2027-03-20': { turma: 2, nome: 'Experience', capacidade: 18, soAdultos: true },
};
export const capacidadeTurma = (data, turma, doDia) => {
  const e = EVENTOS_VISITA[data];
  return (e?.turma === Number(turma) && e.capacidade) || doDia || CAPACIDADE;
};
export const FUSO_HORAS = -3;

// Cashback do padrinho por plano (doc 02, seção 3), em %.
export const CASHBACK_PCT = { ess: 3, sel: 3, res: 5, duo: 5 };

export const PERFIS = { socio: 'Sócio', operacao: 'Operação', vendas: 'Vendas' };
// O que cada perfil pode fazer além de ver e lançar venda.
export const PODE = {
  cancelar: ['socio'],
  datas: ['socio', 'operacao'],
  historico: ['socio', 'operacao'],
  exportar: ['socio', 'operacao'],
  avisos: ['socio', 'operacao'],   // aviso de venda no celular (decisão do Gustavo, 11/12/2026)
  videira: ['socio'],
  equipe: ['socio'],
  checkin: ['socio', 'operacao'],
  padrinho: ['socio', 'operacao'],
  cashback: ['socio', 'operacao'],
  prospeccao: ['socio', 'operacao', 'vendas'],  // todos usam a aba Prospecção
  importar: ['socio', 'operacao'],             // importar planilha de contatos e cuidar do material de apoio
  apagarProspect: ['socio'],
  embaixadores: ['socio', 'operacao'],       // aba Influência (programa Embaixadores ANSEHI)
  clube: ['socio', 'operacao'],              // Clube do Café da Café & Vinho (menu ☰ do topo), tem CPF
};

export const CANAIS = { whatsapp: 'WhatsApp', loja: 'Loja da vinícola', evento: 'Evento', indicacao: 'Indicação', cortesia: 'Cortesia', outro: 'Outro' };

// Emblemas de campo que a equipe marca na ficha do padrinho (os do app acendem sozinhos).
export const EMBLEMAS_CAMPO = { 'pe-na-terra': 'Pé na Terra', 'primeiro-brinde': 'Primeiro Brinde' };

export function hojeISO(agora = Date.now()) {
  return new Date(agora + FUSO_HORAS * 36e5).toISOString().slice(0, 10);
}

// Início e fim (epoch ms) de um mês AAAA-MM no horário de Brasília.
export function limitesMes(mes) {
  const [y, m] = mes.split('-').map(Number);
  return [Date.UTC(y, m - 1, 1) - FUSO_HORAS * 36e5, Date.UTC(y, m, 1) - FUSO_HORAS * 36e5];
}

export function gerarCodigoVisita(data) {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(5))) s += alfabeto[b % alfabeto.length];
  return `ANS-${data.slice(5, 7)}${data.slice(8, 10)}-${s}`;
}

export function gerarCodigoAdote() {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(6))) s += alfabeto[b % alfabeto.length];
  return `AUV-${s}`;
}

// "Raiz F3 #007" ou "Raiz|3|cf|7" -> chave. Uva padrão: Cabernet Franc.
export function chaveDe(txt, uva = 'cf') {
  const s = String(txt || '').trim();
  if (s.includes('|')) return s;
  const m = /^([A-Za-zÀ-ú]+)\s*F([123])\s*#?\s*(\d{1,3})$/i.exec(s);
  if (!m) return null;
  const b = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
  return `${b}|${m[2]}|${uva}|${Number(m[3])}`;
}

export function cashbackDe(base, pct) {
  return Math.round((base * pct) / 100);
}

// Canal de uma venda feita no site, lido do link de chegada guardado em meta_ctx.
export function canalDoSite(dados) {
  if (!dados) return 'Sem dado de origem';
  let p;
  try { p = new URL(dados.url || '').searchParams; } catch { p = new URLSearchParams(); }
  const src = (p.get('utm_source') || '').toLowerCase(), med = (p.get('utm_medium') || '').toLowerCase();
  const cont = (p.get('utm_content') || '').toLowerCase();
  if (/(paid|cpc|ads?|anuncio)/.test(med) || ['meta', 'facebook_ads', 'fb_ads', 'meta_ads'].includes(src)) return 'Anúncio Meta';
  if (cont === 'link_in_bio' || (src === 'ig' && med === 'social')) return 'Bio do Instagram';
  if (src) return src;
  if (p.get('fbclid') || dados.fbc) return 'Facebook/Instagram sem UTM';
  return 'Direto ou outro';
}

// ---------- Prospecção ativa ----------
export const ETAPAS = {
  novo: 'Novo', ligacao: 'Ligação feita', material: 'Material enviado', interessado: 'Interessado',
  proposta: 'Proposta', fechado: 'Fechado', perdido: 'Sem interesse',
};
export const ETAPAS_ATIVAS = ['novo', 'ligacao', 'material', 'interessado', 'proposta'];
export const MOTIVOS = ['Preço', 'Já tem fornecedor', 'Sem verba agora', 'Fora de época', 'Não é quem decide', 'Não atende / sem contato', 'Outro'];

// Chave para não duplicar empresa na importação: nome sem acento/pontuação + 8 últimos dígitos do telefone.
export function chaveProspect(empresa, fone) {
  const n = String(empresa || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const f = String(fone || '').replace(/\D/g, '').slice(-8);
  return n ? `${n}|${f}` : '';
}

// Etapa depois de registrar uma ação (nunca volta etapa).
export function etapaDepois(atual, tipo) {
  const ordem = ['novo', 'ligacao', 'material'];
  const alvo = tipo === 'ligacao' ? 'ligacao' : tipo === 'material' ? 'material' : null;
  if (!alvo || !ordem.includes(atual)) return atual;
  return ordem.indexOf(alvo) > ordem.indexOf(atual) ? alvo : atual;
}

// Programa Embaixadores ANSEHI (17/12/2026).
export const ETAPAS_EMB = { abordar: 'A abordar', convidado: 'Convite enviado', conversando: 'Conversando', aceitou: 'Aceitou', recusou: 'Recusou' };
export const RESPONSAVEIS_EMB = { gustavo: 'Gustavo', henrique: 'Henrique', silvia: 'Silvia' };
