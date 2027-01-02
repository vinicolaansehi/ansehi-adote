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
  em INTEGER NOT NULL,
  faltou INTEGER NOT NULL DEFAULT 0  -- 1 = não compareceu (coluna criada em produção em 02/01/2027)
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

-- ---------- Prospecção ativa (CRM) ----------
-- Coluna prioridade incluída em 16/12/2026 (produção: ALTER TABLE prospects ADD COLUMN prioridade TEXT).
-- Etapas: novo, ligacao, material, interessado, proposta, fechado, perdido (ETAPAS em src/regras.js).
CREATE TABLE IF NOT EXISTS prospects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa TEXT NOT NULL,
  cidade TEXT, segmento TEXT, prioridade TEXT, contato TEXT, cargo TEXT,
  telefone TEXT, whatsapp TEXT, email TEXT, instagram TEXT, site TEXT,
  etapa TEXT NOT NULL DEFAULT 'novo',
  responsavel_id INTEGER,
  proximo TEXT,                 -- AAAA-MM-DD do próximo contato
  motivo TEXT,                  -- motivo da recusa (etapa perdido)
  obs TEXT,
  extras TEXT,                  -- JSON com as outras colunas da planilha importada
  ultimo_contato INTEGER,
  chave TEXT UNIQUE,            -- empresa + telefone normalizados, para não duplicar na importação
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prospects_etapa ON prospects (etapa);
CREATE INDEX IF NOT EXISTS idx_prospects_resp ON prospects (responsavel_id, proximo);

CREATE TABLE IF NOT EXISTS prospect_eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,           -- ligacao, whatsapp, email, material, nota, etapa, responsavel
  resultado TEXT,               -- ligação: atendeu, nao_atendeu; etapa: etapa nova
  texto TEXT,
  usuario_id INTEGER,
  usuario TEXT,
  em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pev_prospect ON prospect_eventos (prospect_id, em);
CREATE INDEX IF NOT EXISTS idx_pev_usuario ON prospect_eventos (usuario_id, em);

-- Material de apoio. O arquivo fica no próprio banco, em partes de até 1 MB.
CREATE TABLE IF NOT EXISTS materiais (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,
  descricao TEXT,
  arquivo TEXT, mime TEXT, tamanho INTEGER, partes INTEGER DEFAULT 0,
  link TEXT,
  token TEXT UNIQUE NOT NULL,   -- endereço público /m/<token> para mandar como link
  ativo INTEGER NOT NULL DEFAULT 1,
  usuario TEXT,
  criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS materiais_partes (
  material_id INTEGER NOT NULL,
  n INTEGER NOT NULL,
  dados BLOB NOT NULL,
  PRIMARY KEY (material_id, n)
);

-- Programa Embaixadores ANSEHI (influenciadores). Incluída em 17/12/2026; carga inicial em embaixadores-seed.sql.
-- Etapas: abordar, convidado, conversando, aceitou, recusou (ETAPAS_EMB em src/regras.js).
-- responsavel: gustavo, henrique ou silvia. prioridade: A (primeira onda) ou B. tipo: embaixador ou parceiro.
CREATE TABLE IF NOT EXISTS embaixadores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  instagram TEXT, whatsapp TEXT, email TEXT,
  cidade TEXT, eixo TEXT,
  seguidores TEXT, engajamento TEXT, fonte TEXT,
  bio TEXT,
  responsavel TEXT, prioridade TEXT, tipo TEXT,
  etapa TEXT NOT NULL DEFAULT 'abordar',
  obs TEXT,
  videira TEXT, placa_frase TEXT, genero TEXT, desde TEXT, -- videira do embaixador e dados do app (18/12/2026)
  placa_nome TEXT, placa_conf_em INTEGER, placa_feita_em INTEGER, foto TEXT, cpf TEXT, -- placa confirmada pelo embaixador no app; foto JPEG em data URL
  atualizado_em INTEGER NOT NULL
);
-- Banco já criado: ALTER TABLE embaixadores ADD COLUMN videira TEXT; (idem placa_frase, genero, desde, placa_nome, placa_conf_em, placa_feita_em, foto)

-- Repasse das comissões dos embaixadores (18/12/2026). Uma linha por embaixador e mês pago.
-- Os cupons ficam no banco ansehi-reservas (embaixadores_cupom, cupons_emb); a comissão de cada venda fica gravada na própria venda.
CREATE TABLE IF NOT EXISTS repasses (
  embaixador_id INTEGER NOT NULL,
  mes TEXT NOT NULL,              -- AAAA-MM (mês das vendas)
  valor_centavos INTEGER NOT NULL,
  pago_em INTEGER NOT NULL,
  por TEXT,
  PRIMARY KEY (embaixador_id, mes)
);
