# Adote uma Videira ANSEHI

Site de venda do clube em adote.ansehi.com.br: planos, mapa do vinhedo para escolher a videira exata, placa, checkout com Pix e cartão em até 12x (Mercado Pago), painel da equipe.

## Como funciona

- `public/` é o site (página única). É gerado do protótipo aprovado por `scripts/build_front.py`; daqui em diante, edite `public/index.html` direto.
- `src/worker.js` é o servidor (Cloudflare Worker): videiras indisponíveis, pedidos, pagamento, avisos e painel.
- `src/regras.js`: planos e preços (doc 02), bancadas e contagem de videiras (doc 04).
- Banco: Cloudflare D1 `ansehi-adote` (estrutura em `schema.sql`). Só guarda as videiras que não estão livres: apadrinhada, reservada (guardada pela ANSEHI) ou pendente (em pagamento, por 20 minutos; 30 no Pix).
- Carga inicial (`seed.sql`, gerada por `npm run seed`): 8 apadrinhadas da planilha de operação + 803 reservadas por sorteio fixo (15% do total em Cabernet Franc, 5% em Alvarinho). Já aplicada no banco em 10/12/2026; não rode de novo.
- A videira só passa a ser do padrinho quando o pagamento é aprovado. Duas pessoas nunca pagam a mesma videira: a segunda recebe aviso para escolher outra.
- Painel da equipe: `/painel` (senha em `PAINEL_SENHA`). Mostra pedidos e videiras, cancela pedido (libera a videira) e libera, reserva ou lança videiras à mão (ex.: presente para influenciador).

Enquanto `MODO_TESTE` = `1` ou o Mercado Pago não estiver configurado, o pagamento é simulado.

## Configuração na Cloudflare (Workers > ansehi-adote > Configurações)

| Variável | Tipo | Para quê |
|---|---|---|
| `PAINEL_SENHA` | Secreta | Senha do painel |
| `MP_ACCESS_TOKEN` | Secreta | Mercado Pago (mesma conta do site de visitas) |
| `MP_PUBLIC_KEY` | Texto | Mercado Pago, chave pública |
| `MP_WEBHOOK_SECRET` | Secreta | Assinatura dos avisos do Mercado Pago (webhook em `https://adote.ansehi.com.br/api/webhooks/mercadopago`, evento Order) |
| `MODO_TESTE` | Texto | `1` simula; `0` cobra de verdade |
| `PLANILHA_URL`, `PLANILHA_CHAVE` | Secreta | Opcional: envia cada pedido pago para uma planilha |
| `RESEND_API_KEY`, `EMAIL_REMETENTE`, `EMAIL_EQUIPE` | Secreta | Opcional: e-mail de boas-vindas e aviso à equipe |
| `META_PIXEL_ID` | Texto (wrangler.jsonc) | Pixel da Meta (o mesmo ID fica em `public/index.html`) |
| `META_CAPI_TOKEN` | Secreta | API de Conversões: InitiateCheckout e Purchase pelo servidor, com os mesmos event_id do pixel |

Nunca coloque chaves no código nem mande por chat.

## Testes

`npm test` confere preços, uvas por plano, contagem (4.013 videiras) e o sorteio das reservadas.
