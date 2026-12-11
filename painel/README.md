# Painel ANSEHI

Painel da equipe em painel.ansehi.com.br: Visita Fundadora e Adote uma Videira num lugar só, com login por pessoa, instalável no celular (app).

- `src/index.js`: servidor (Cloudflare Worker `ansehi-painel`). Lê e grava direto nos bancos dos dois sites e guarda equipe, histórico, padrinhos e cashback no banco próprio.
- `public/index.html`: o app (uma página). `public/sw.js` + `manifest.webmanifest` deixam instalar na tela de início.
- Bancos (D1): `ansehi-painel` (DB), `ansehi-reservas` (VISITA), `ansehi-adote` (ADOTE). Estrutura do painel em `schema.sql`; carga inicial em `seed.sql` (já aplicada em 10/12/2026, não rode de novo).
- A cada 10 minutos (cron) o painel traz os pedidos pagos do site do Adote como padrinhos e lança o cashback automático.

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
