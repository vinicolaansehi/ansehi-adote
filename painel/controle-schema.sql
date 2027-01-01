-- Controle ANSEHI (controle.ansehi.com.br): estoque, compras, vendas da loja, comissões e conciliação.
-- Mora no mesmo banco do painel (ansehi-painel) e usa a mesma equipe (tabela usuarios). Só cria tabelas novas.

CREATE TABLE IF NOT EXISTS est_fornecedores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL, contato TEXT, whatsapp TEXT, email TEXT,
  auto INTEGER NOT NULL DEFAULT 0,   -- 1 = o pedido sai sozinho por e-mail na segunda, 8h
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS est_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL, categoria TEXT NOT NULL, unidade TEXT NOT NULL DEFAULT 'un',
  preco_centavos INTEGER,            -- preenchido = aparece na tela de venda
  minimo REAL, ideal REAL,           -- mínimo dispara a compra; ideal é até onde repor
  embalagem REAL NOT NULL DEFAULT 1, -- compra em múltiplos disto (ex.: caixa com 6)
  fornecedor_id INTEGER, link TEXT,  -- link de compra (ex.: Mercado Livre)
  contado_em INTEGER,                -- sem contagem, nada baixa sozinho nem entra na lista
  ativo INTEGER NOT NULL DEFAULT 1
);

-- O saldo é sempre a soma dos movimentos. (tipo, ref, item) impede baixa em dobro.
CREATE TABLE IF NOT EXISTS est_mov (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL, qtd REAL NOT NULL,
  tipo TEXT NOT NULL,                -- contagem, venda, estorno, visita, entardecer, adocao, placa_emb, compra, perda
  ref TEXT NOT NULL, usuario TEXT, em INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_est_mov_ref ON est_mov (tipo, ref, item_id);
CREATE INDEX IF NOT EXISTS idx_est_mov_item ON est_mov (item_id, em);

-- Quanto cada visita, evento ou adoção gasta. Só o que foi confirmado dá baixa.
CREATE TABLE IF NOT EXISTS est_consumo (
  gatilho TEXT NOT NULL,             -- visita, entardecer, adocao, placa_emb
  item_id INTEGER NOT NULL,
  por TEXT NOT NULL,                 -- adulto, pessoa, turma, placa, ess, sel, res, duo
  qtd REAL NOT NULL, confirmado INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gatilho, item_id, por)
);

CREATE TABLE IF NOT EXISTS est_compras (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fornecedor_id INTEGER, fornecedor TEXT,
  situacao TEXT NOT NULL,            -- pedida, recebida, cancelada
  canal TEXT, usuario TEXT, em INTEGER NOT NULL, recebida_em INTEGER
);
CREATE TABLE IF NOT EXISTS est_compra_itens (
  compra_id INTEGER NOT NULL, item_id INTEGER NOT NULL, qtd REAL NOT NULL,
  PRIMARY KEY (compra_id, item_id)
);

CREATE TABLE IF NOT EXISTS loja_vendas (
  codigo TEXT PRIMARY KEY, chave TEXT UNIQUE, -- chave gerada no aparelho: toque duplo não vende duas vezes
  itens TEXT NOT NULL,               -- JSON [{id, nome, qtd, preco}]
  cliente TEXT, whatsapp TEXT, cpf TEXT, aceita INTEGER NOT NULL DEFAULT 0, -- aceita: quer receber mensagens da ANSEHI
  cashback_usado INTEGER NOT NULL DEFAULT 0, visita_usado INTEGER NOT NULL DEFAULT 0, -- visita_usado: crédito do dia da visita
  desconto_pct INTEGER NOT NULL DEFAULT 0, valor_centavos INTEGER NOT NULL,
  forma TEXT NOT NULL, parcelas INTEGER NOT NULL DEFAULT 1,
  usuario_id INTEGER NOT NULL, usuario TEXT NOT NULL,
  situacao TEXT NOT NULL DEFAULT 'feita', em INTEGER NOT NULL -- feita, cancelada
);

-- Toda venda que precisa virar dinheiro (loja, visita, adote). A conciliação e a comissão saem daqui.
CREATE TABLE IF NOT EXISTS fin_recebimentos (
  codigo TEXT PRIMARY KEY, produto TEXT NOT NULL, cliente TEXT,
  usuario_id INTEGER, vendedor TEXT,
  valor_centavos INTEGER NOT NULL, forma TEXT, parcelas INTEGER, em INTEGER NOT NULL,
  situacao TEXT NOT NULL DEFAULT 'aguardando', -- aguardando, conferido, cancelado
  mp_id TEXT, liquido_centavos INTEGER, conferido_por TEXT, conferido_em INTEGER,
  comissao_pct REAL, comissao_centavos INTEGER
);
CREATE INDEX IF NOT EXISTS idx_fin_rec_sit ON fin_recebimentos (situacao, em);
CREATE INDEX IF NOT EXISTS idx_fin_rec_usu ON fin_recebimentos (usuario_id, em);

CREATE TABLE IF NOT EXISTS mp_pagamentos (
  id TEXT PRIMARY KEY, em INTEGER NOT NULL, valor_centavos INTEGER NOT NULL, liquido_centavos INTEGER,
  liberacao TEXT, forma TEXT, ref TEXT, descricao TEXT, situacao TEXT NOT NULL,
  codigo TEXT, ignorado INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fin_vendedores (
  usuario_id INTEGER PRIMARY KEY, pix TEXT, loja_pct REAL, visita_pct REAL, adote_pct REAL
);
CREATE TABLE IF NOT EXISTS fin_saques (
  id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, usuario TEXT NOT NULL,
  valor_centavos INTEGER NOT NULL, pix TEXT, situacao TEXT NOT NULL, -- pedido, pago
  prazo TEXT NOT NULL, em INTEGER NOT NULL, pago_em INTEGER, pago_por TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fin_saque_aberto ON fin_saques (usuario_id) WHERE situacao = 'pedido';

CREATE TABLE IF NOT EXISTS fin_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, descricao TEXT NOT NULL, valor_centavos INTEGER NOT NULL,
  vencimento TEXT NOT NULL, compra_id INTEGER UNIQUE, pago_em INTEGER, pago_por TEXT, usuario TEXT, em INTEGER NOT NULL
);

-- Relacionamento: os clientes saem das reservas, das adoções e das vendas da loja (não existe um segundo cadastro).
-- Aqui fica só o que já foi falado com cada um. motivo 'parar' = não quer mais mensagem.
CREATE TABLE IF NOT EXISTS cli_contatos (
  fone TEXT NOT NULL, motivo TEXT NOT NULL, usuario TEXT, em INTEGER NOT NULL, PRIMARY KEY (fone, motivo)
);

-- Cashback de quem não é padrinho (o do padrinho segue na tabela cashback, por CPF). Extrato por WhatsApp, com validade.
-- O crédito do dia da visita não passa por aqui: é calculado da reserva menos loja_vendas.visita_usado.
-- Regras em config.cashback_cliente: { loja, validade, aviso, email }. Sem regra salva, nada é creditado.
CREATE TABLE IF NOT EXISTS cli_cashback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fone TEXT NOT NULL, tipo TEXT NOT NULL,  -- credito, uso
  valor_centavos INTEGER NOT NULL, fonte TEXT NOT NULL, ref TEXT NOT NULL, -- fonte: loja
  expira TEXT, em INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cli_cashback_ref ON cli_cashback (tipo, fonte, ref);
CREATE INDEX IF NOT EXISTS idx_cli_cashback_fone ON cli_cashback (fone);

-- Só vendas a partir daqui entram na conciliação e na comissão.
INSERT OR IGNORE INTO config (chave, valor) VALUES ('controle_inicio', CAST(CAST(strftime('%s','now') AS INTEGER) * 1000 AS TEXT));
