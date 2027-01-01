// Regras do Controle ANSEHI, sem banco nem rede (testadas em test/controle.test.js).

export const HORA_TURMA = [10, 13, 15];
export const DURACAO_H = { visita: 2, entardecer: 4 };
export const FORMAS = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' };
export const DESCONTO_PADRINHO = { ess: 10, sel: 15, res: 15, duo: 25 }; // doc 02, seção 3
export const PARCELADO_ACIMA = 50000; // 3x sem juros acima de R$ 500 (cardápio)
export const SAQUE_DIAS = 2;
export const CREDITO_MINIMO = 12000; // o crédito da visita só vale em compra acima disto, um por compra (Gustavo, 01/01/2027)
export const CREDITO_VISITA = 2500; // por adulto da reserva (até 17 anos não ganha), só na loja física e só no dia da visita (Gustavo, 01/01/2027)

const dig = (s) => String(s || '').replace(/\D/g, '');
const arred = (n) => Math.round(n * 1000) / 1000;
export const somarDias = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

// Entardecer tem consumo próprio. O Experience termina numa Visita Fundadora, então gasta como visita.
export const gatilhoDe = (evento) => (evento?.nome === 'Entardecer' ? 'entardecer' : 'visita');
// Fim da turma em epoch ms (horário de Brasília).
export const fimDaTurma = (data, turma, gatilho) => Date.parse(`${data}T00:00:00-03:00`) + (HORA_TURMA[turma] + DURACAO_H[gatilho]) * 36e5;

// Quanto cada item gasta numa turma. grupo = { adultos, pessoas }.
export function gastoDaTurma(consumo, gatilho, grupo) {
  const m = new Map();
  for (const c of consumo) {
    if (c.gatilho !== gatilho || !c.confirmado) continue;
    const n = c.por === 'adulto' ? grupo.adultos : c.por === 'pessoa' ? grupo.pessoas : c.por === 'turma' ? 1 : 0;
    if (n) m.set(c.item_id, arred((m.get(c.item_id) || 0) + n * c.qtd));
  }
  return m;
}

// Quanto cada item gasta numa adoção (plano ess, sel, res, duo) ou numa placa de embaixador.
export function gastoDaAdocao(consumo, gatilho, plano) {
  const m = new Map();
  for (const c of consumo) {
    if (c.gatilho !== gatilho || !c.confirmado) continue;
    const n = c.por === 'placa' ? (plano === 'duo' ? 2 : 1) : c.por === plano ? 1 : 0;
    if (n) m.set(c.item_id, arred((m.get(c.item_id) || 0) + n * c.qtd));
  }
  return m;
}

// Quanto comprar: olha o saldo, o que já foi pedido e o que as próximas visitas vendidas vão gastar.
export function sugerirCompra(item) {
  if (item.minimo == null || !item.contado_em) return 0;
  const projetado = item.saldo + (item.a_caminho || 0) - (item.esperado || 0);
  if (projetado >= item.minimo) return 0;
  const alvo = Math.max(item.ideal ?? item.minimo, item.minimo), emb = item.embalagem > 0 ? item.embalagem : 1;
  return arred(Math.ceil((alvo - projetado) / emb - 1e-9) * emb);
}

export const numero = (n) => arred(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const PLURAL = { garrafa: 'garrafas', caixa: 'caixas', pacote: 'pacotes', rolo: 'rolos' };
export function textoQtd(qtd, unidade, embalagem) {
  const u = unidade === 'un' ? (qtd === 1 ? 'unidade' : 'unidades') : qtd > 1 ? PLURAL[unidade] || unidade : unidade;
  const caixas = embalagem > 1 && Number.isInteger(arred(qtd / embalagem)) ? ` (${arred(qtd / embalagem)} de ${numero(embalagem)})` : '';
  return `${numero(qtd)} ${u}${caixas}`;
}
export function textoPedido(contato, itens) {
  const nome = String(contato || '').trim().split(/\s+/)[0];
  return `Olá${nome ? ', ' + nome : ''}! Aqui é da Vinícola ANSEHI. Queremos fazer um pedido:\n\n${itens.map((i) => `• ${i.nome}: ${textoQtd(i.qtd, i.unidade, i.embalagem)}`).join('\n')}\n\nPode confirmar o valor e o prazo de entrega, por favor?`;
}
export function linkWhats(numeroWa, texto) {
  const n = dig(numeroWa);
  return n.length < 10 ? null : `https://wa.me/${n.length <= 11 ? '55' + n : n}?text=${encodeURIComponent(texto)}`;
}

// Liga pagamentos do Mercado Pago às vendas. Pela referência é certeza; sem ela, só casa quando valor, forma e horário
// apontam para uma única venda e um único pagamento. Na dúvida, fica para uma pessoa decidir.
const JANELA = { loja: 2 * 36e5, visita: 24 * 36e5, adote: 24 * 36e5 };
export function casar(vendas, pagamentos) {
  const pares = [], vUsada = new Set(), pUsado = new Set();
  const porCodigo = new Map(vendas.map((v) => [v.codigo, v]));
  for (const p of pagamentos) {
    const v = p.ref && porCodigo.get(p.ref);
    if (v && v.valor_centavos === p.valor_centavos && !vUsada.has(v.codigo)) { pares.push([v.codigo, p.id]); vUsada.add(v.codigo); pUsado.add(p.id); }
  }
  const serve = (v, p) => v.forma === p.forma && v.valor_centavos === p.valor_centavos && Math.abs(v.em - p.em) <= JANELA[v.produto];
  const vs = vendas.filter((v) => !vUsada.has(v.codigo) && v.forma !== 'dinheiro'), ps = pagamentos.filter((p) => !pUsado.has(p.id) && !p.ref);
  for (const v of vs) {
    const c = ps.filter((p) => serve(v, p));
    if (c.length === 1 && vs.filter((o) => serve(o, c[0])).length === 1) pares.push([v.codigo, c[0].id]);
  }
  return pares;
}

export const comissaoDe = (liquido, pct) => (pct ? Math.round((liquido * pct) / 100) : 0);

// Só interessa o dinheiro que entrou na conta da ANSEHI (o dono da conta é o final do token).
export function lerPagamentoMP(p, conta) {
  if (conta && String(p.collector_id ?? p.collector?.id ?? conta) !== conta) return null;
  const situacao = p.status === 'approved' ? 'aprovado' : ['refunded', 'charged_back'].includes(p.status) ? 'estornado' : null;
  if (!situacao) return null;
  const liq = p.transaction_details?.net_received_amount;
  const pix = p.payment_method_id === 'pix' || p.payment_type_id === 'bank_transfer' || p.payment_type_id === 'account_money';
  return {
    id: String(p.id), em: Date.parse(p.date_approved || p.date_created), valor_centavos: Math.round(p.transaction_amount * 100),
    liquido_centavos: liq == null ? null : Math.round(liq * 100), liberacao: String(p.money_release_date || '').slice(0, 10) || null,
    forma: pix ? 'pix' : 'cartao', ref: p.external_reference || null, descricao: String(p.description || '').slice(0, 120) || null, situacao,
  };
}

// Saldo do cashback com validade. O uso gasta primeiro o crédito que vence antes; crédito vencido some.
export function saldoComValidade(movs, hoje) {
  const cred = movs.filter((m) => m.tipo === 'credito').map((m) => ({ expira: m.expira, em: m.em, resta: m.valor_centavos })).sort((a, b) => a.expira.localeCompare(b.expira));
  for (const u of movs.filter((m) => m.tipo === 'uso').sort((a, b) => a.em - b.em)) {
    let falta = u.valor_centavos;
    const dia = new Date(u.em - 3 * 36e5).toISOString().slice(0, 10);
    for (const c of cred) { if (!falta) break; if (c.em > u.em || c.expira < dia) continue; const q = Math.min(falta, c.resta); c.resta -= q; falta -= q; }
  }
  const vivos = cred.filter((c) => c.resta > 0 && c.expira >= hoje);
  return { saldo: vivos.reduce((s, c) => s + c.resta, 0), vence: vivos[0]?.expira || null, vence_valor: vivos.filter((c) => c.expira === vivos[0]?.expira).reduce((s, c) => s + c.resta, 0) };
}
export const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
