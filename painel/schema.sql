-- Painel ANSEHI (Cloudflare D1 ansehi-painel). Lê também os bancos ansehi-reservas (Visita) e ansehi-adote (Adote).

CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  email TEXT UNIQUE,                 -- definido pela pessoa ao aceitar o convite
  perfil TEXT NOT NULL CHECK (perfil IN ('socio','operacao','vendas')),
  senha_hash TEXT, senha_sal TEXT,
  convite_hash TEXT, convite_expira INTEGER,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  expira_em INTEGER NOT NULL,
  criado_em INTEGER NOT NULL
);

-- Tudo o que alguém da equipe muda fica aqui.
CREATE TABLE IF NOT EXISTS historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  em INTEGER NOT NULL,
  usuario TEXT NOT NULL,
  acao TEXT NOT NULL,
  alvo TEXT,
  detalhe TEXT
);

-- Vendas lançadas pela equipe: quem lançou e por qual canal (o código é o da reserva ou do pedido).
CREATE TABLE IF NOT EXISTS lancamentos (
  codigo TEXT PRIMARY KEY,
  produto TEXT NOT NULL,             -- visita, adote
  usuario_id INTEGER, usuario TEXT NOT NULL,
  canal TEXT,                        -- whatsapp, loja, evento, indicacao, cortesia
  em INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS checkins (
  codigo TEXT PRIMARY KEY,
  usuario TEXT NOT NULL,
  em INTEGER NOT NULL
);

-- Padrinhos e madrinhas: importados da planilha antiga, vindos do site do Adote ou lançados pela equipe.
CREATE TABLE IF NOT EXISTS padrinhos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  plano TEXT NOT NULL,               -- ess, sel, res, duo
  cf TEXT, alv TEXT,                 -- chaves das videiras (ex. Raiz|3|cf|7)
  cpf TEXT, whatsapp TEXT, email TEXT,
  endereco TEXT,
  desde TEXT,                        -- data da adesão (AAAA-MM-DD)
  ativo INTEGER NOT NULL DEFAULT 1,
  origem TEXT NOT NULL,              -- importado, site, ou nome de quem lançou
  pedido TEXT UNIQUE,                -- pedido do site do Adote que criou a adoção
  relatorio TEXT,                    -- código do link fixo relatorio.ansehi.com.br/<código>/
  emblemas TEXT NOT NULL DEFAULT '[]',
  obs TEXT,
  atualizado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_padrinhos_cpf ON padrinhos (cpf);

-- Extrato de cashback por CPF. tipo credito soma, uso subtrai. (fonte, ref) impede crédito em dobro.
CREATE TABLE IF NOT EXISTS cashback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cpf TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('credito','uso')),
  valor_centavos INTEGER NOT NULL,
  base_centavos INTEGER, pct INTEGER,
  fonte TEXT NOT NULL,               -- visita, adote, loja, uso, estorno-visita, estorno-adote, ajuste
  ref TEXT,
  obs TEXT,
  usuario TEXT NOT NULL,
  em INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cashback_ref ON cashback (fonte, ref) WHERE ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cashback_cpf ON cashback (cpf);

CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

-- Aparelhos que recebem aviso de venda (Web Push).
CREATE TABLE IF NOT EXISTS push_inscricoes (
  endpoint TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);

-- Vendas que já viraram aviso (não avisa duas vezes).
CREATE TABLE IF NOT EXISTS avisos_enviados (
  codigo TEXT PRIMARY KEY,
  em INTEGER NOT NULL
);
