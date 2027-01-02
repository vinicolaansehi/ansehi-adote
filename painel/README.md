# Painel ANSEHI

Painel da equipe em painel.ansehi.com.br: Visita Fundadora e Adote uma Videira num lugar só, com login por pessoa, instalável no celular (app).

- `src/index.js`: servidor (Cloudflare Worker `ansehi-painel`). Lê e grava direto nos bancos dos dois sites e guarda equipe, histórico, padrinhos e cashback no banco próprio.
- `public/index.html`: o app (uma página). `public/sw.js` + `manifest.webmanifest` deixam instalar na tela de início.
- Bancos (D1): `ansehi-painel` (DB), `ansehi-reservas` (VISITA), `ansehi-adote` (ADOTE). Estrutura do painel em `schema.sql`; carga inicial em `seed.sql` (já aplicada em 10/12/2026, não rode de novo).
- A cada minuto (cron) o painel traz os pedidos pagos do site do Adote como padrinhos e lança o cashback automático.

## Acesso

Não há senha única. Cada pessoa recebe um link de convite (Mais › Equipe), cria o próprio e-mail e senha e fica conectada por 180 dias.
Perfis: Sócio (tudo), Operação (check-in, padrinhos, cashback), Vendas (lança vendas).

## Cashback (doc 02, seção 3)

3% Essencial e Seleção, 5% Reserva e Duetto, sobre o valor pago, identificado por CPF, enquanto a adoção estiver ativa.
Conta a partir de 10/12/2026 (`config.cashback_inicio`). A própria compra da adoção gera cashback (`config.cashback_na_adocao` = 1, decisão de 10/12/2026).
Compras pagas no site (Visita e Adote) entram sozinhas; compra na loja e uso do saldo a equipe lança. Compra cancelada gera estorno automático.

## Planilha

Mais › Planilha e exportação mostra fórmulas `=IMPORTDATA(...)` para colar na planilha do Google. A planilha se atualiza sozinha; ninguém digita nela.

## Publicar

Cloudflare Workers Builds, projeto `ansehi-painel`, repositório `ansehi-adote`, diretório raiz `/painel` (sem ele a Cloudflare publica o site do Adote no lugar do painel). Cada push na main publica.

## Testes

`npm test`

## Prospecção ativa (CRM)

Aba **Prospecção** (todos os perfis). Código em `src/prospeccao.js`, tabelas `prospects`, `prospect_eventos`, `materiais`, `materiais_partes`.

- Etapas: Novo, Ligação feita, Material enviado, Interessado, Proposta, Fechado, Sem interesse (com motivo).
- **Minha fila**: contatos de quem está usando com retorno para hoje ou atrasado. "Pegar 10" passa 10 contatos novos sem responsável para a pessoa.
- Ligar, WhatsApp, e-mail e envio de material ficam registrados no histórico e avançam a etapa sozinhos.
- Às 8h (Brasília) o cron avisa no celular cada pessoa dos seus retornos do dia. Todos os perfis podem ativar os avisos; aviso de venda continua só para Sócio e Operação.
- **Importar planilha** (Sócio e Operação): Excel ou CSV, colunas reconhecidas pelo nome e conferidas antes; o resto vai para "Da planilha" na ficha. Não duplica empresa (nome + 8 últimos dígitos do telefone).
- **Material**: arquivos de até 25 MB guardados no próprio D1 (em partes de 1 MB, porque o R2 não está ativo na conta) ou links. Cada material tem um endereço público `/m/<token>` para mandar como link.

## Clube do Café (Café & Vinho)

Formulário público em **cafeevinho.ansehi.com.br** (o antigo forms.ansehi.com.br continua funcionando) (arquivos em `public/clube/`): 5 telas com animação (nome, WhatsApp, e-mail, CPF, nascimento + autorização LGPD) e tela de obrigado. Grava na tabela `clube_cafe` do banco do painel (criada sozinha na primeira chamada; o mesmo CPF atualiza o cadastro).

No painel, o menu ☰ do topo abre **Clube do Café** (Sócio e Operação): lista, busca, filtro de quem ainda não recebeu boas-vindas, "Baixar planilha" (CSV) e o botão de boas-vindas que abre o WhatsApp com a mensagem pronta (`MSG_CLUBE` em `public/index.html`) e marca quem enviou.

## Controle ANSEHI (controle.ansehi.com.br)

Estoque, compras, vendas da loja, comissões, clientes e conciliação. Roda neste mesmo Worker, com o mesmo login e o mesmo banco.

- Código: `src/controle.js` (rotas e cron), `src/controle-regras.js` (regras puras), `public/controle/` (tela).
- Banco: aplicar `controle-schema.sql` e depois `controle-seed.sql` no D1 `ansehi-painel`, uma vez, antes de publicar. Só criam tabelas novas.
- Segredos opcionais no Worker `ansehi-painel`: `MP_ACCESS_TOKEN` (conciliação, só leitura) e `RESEND_API_KEY` (pedido por e-mail ao fornecedor). Sem eles, tudo funciona à mão.
- Baixa automática: visita terminada (pessoas x consumo confirmado), adoção paga e placa de embaixador. Só para item já contado.
- Segunda, 8h: lista de compras no aviso do celular e e-mail aos fornecedores marcados como automáticos.
- O cashback do padrinho na loja é lançado pela própria venda: não lançar de novo na ficha do painel.
- Cliente na venda: busca pelo nome lê reservas, adoções e loja na hora (sem importar). O vendedor vê só o nome e o final do WhatsApp.
- Crédito da visita: R$ 25 por adulto (`CREDITO_VISITA`), só na loja, só no dia da visita e só em compra acima de R$ 120 (`CREDITO_MINIMO`). Aparece em toda venda de dia com visita: o vendedor escolhe R$ 25, 50, 75... mesmo que a reserva esteja em outro nome. O teto é o total de adultos com visita no dia. Vale também para cortesia e padrinho; eventos ficam de fora. Calculado das reservas do dia menos `loja_vendas.visita_usado`, sem cron. Vence no fim do dia.
- Cashback de quem não é padrinho: `cli_cashback`, por WhatsApp, com validade. Só credita depois que um sócio salva a regra em Clientes. Uso só na loja por enquanto; o site da Visita não abate.
