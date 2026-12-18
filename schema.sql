-- Base do Adote uma Videira (Cloudflare D1 ansehi-adote)

-- Só as videiras que não estão livres. Chave: "Raiz|3|cf|27" (bancada|fileira|uva|número).
-- situacao: apadrinhada (paga ou lançada pela equipe), reservada (guardada pela ANSEHI), pendente (em pagamento, até expira_em)
CREATE TABLE IF NOT EXISTS videiras (
  chave TEXT PRIMARY KEY,
  situacao TEXT NOT NULL CHECK (situacao IN ('apadrinhada','reservada','pendente')),
  codigo TEXT,            -- pedido que ocupa a videira
  nota TEXT,              -- ex.: nome do padrinho antigo, influenciador
  expira_em INTEGER,      -- epoch ms, só para pendente
  atualizado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_videiras_codigo ON videiras (codigo);

CREATE TABLE IF NOT EXISTS pedidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  plano TEXT NOT NULL,          -- ess, sel, res, duo
  cf TEXT NOT NULL,             -- chave da Cabernet Franc
  alv TEXT,                     -- chave da Alvarinho (só Duetto)
  presente INTEGER NOT NULL DEFAULT 0,
  placa_nome TEXT, placa_frase TEXT, placa_data TEXT, mensagem TEXT,
  placa2_nome TEXT, placa2_frase TEXT,  -- placa da Alvarinho (Duetto)
  cupom_visita TEXT,                    -- cortesia da Visita Fundadora (banco do site de visitas)
  nome TEXT, cpf TEXT, email TEXT, whatsapp TEXT,
  valor_centavos INTEGER NOT NULL,
  forma TEXT,                   -- pix, cartao
  parcelas INTEGER,
  status TEXT NOT NULL,         -- pendente, paga, cancelada
  pagamento_id TEXT,
  obs TEXT,
  imagem_ok INTEGER NOT NULL DEFAULT 0,  -- aceitou o uso de imagem
  origem TEXT NOT NULL DEFAULT 'site',   -- site ou ket (link de venda do painel)
  cupom_emb TEXT, embaixador_id INTEGER, desconto_pct INTEGER, comissao_pct INTEGER, -- cupom de embaixador (tabelas no banco ansehi-reservas)
  expira_em INTEGER,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL
);

-- Contexto do navegador para a API de Conversões da Meta (IP, navegador, cookies _fbp/_fbc).
CREATE TABLE IF NOT EXISTS meta_ctx (
  codigo TEXT PRIMARY KEY,
  dados TEXT NOT NULL,
  criado_em INTEGER NOT NULL
);

-- Falhas da API de Conversões, para diagnóstico.
CREATE TABLE IF NOT EXISTS meta_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  em INTEGER NOT NULL,
  evento TEXT, codigo TEXT, status INTEGER, resposta TEXT
);

-- Banco já criado (cupom de embaixador):
-- ALTER TABLE pedidos ADD COLUMN cupom_emb TEXT;
-- ALTER TABLE pedidos ADD COLUMN embaixador_id INTEGER;
-- ALTER TABLE pedidos ADD COLUMN desconto_pct INTEGER;
-- ALTER TABLE pedidos ADD COLUMN comissao_pct INTEGER;
