// Materiais de apoio que vêm junto com o código (PDFs em painel/materiais/).
// O cron grava cada um uma única vez no D1 (tabelas materiais e materiais_partes).
// Para trocar um arquivo: troque o PDF e mude a "versao" dele aqui.
import guia from '../materiais/guia-experiencias-corporativas.pdf';
import orientacoes from '../materiais/orientacoes-abordagem-e-venda.pdf';

const PARTE = 1_000_000;
const LISTA = [
  { versao: 'guia-v1', titulo: 'Guia Comercial de Experiências Corporativas', descricao: 'Uso interno da equipe: portfólio, preços, perfis e abordagens', arquivo: 'ANSEHI_Guia_Comercial_Experiencias_Corporativas.pdf', dados: guia },
  { versao: 'orientacoes-v1', titulo: 'Orientações de abordagem e venda', descricao: 'Uso interno da equipe: ligação, perguntas, objeções e mensagens prontas', arquivo: 'ANSEHI_Orientacoes_Abordagem_e_Venda.pdf', dados: orientacoes },
];

const tokenNovo = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

export async function semearMateriais(env) {
  for (const m of LISTA) {
    const chave = 'material_' + m.versao;
    if (await env.DB.prepare('SELECT 1 FROM config WHERE chave = ?').bind(chave).first()) continue;
    await env.DB.prepare('INSERT INTO config (chave, valor) VALUES (?, ?)').bind(chave, String(Date.now())).run();
    const dados = new Uint8Array(m.dados);
    const partes = Math.ceil(dados.length / PARTE);
    const res = await env.DB.prepare('INSERT INTO materiais (titulo, descricao, arquivo, mime, tamanho, partes, token, usuario, criado_em) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(m.titulo, m.descricao, m.arquivo, 'application/pdf', dados.length, partes, tokenNovo(), 'ANSEHI', Date.now()).run();
    const id = res.meta.last_row_id;
    for (let n = 0; n < partes; n++) {
      await env.DB.prepare('INSERT INTO materiais_partes (material_id, n, dados) VALUES (?,?,?)').bind(id, n, dados.slice(n * PARTE, (n + 1) * PARTE).buffer).run();
    }
  }
}
