// Vigia dos sites da ANSEHI. Roda no cron do painel (a cada 5 minutos), sem custo extra.
// Uma página só conta como "no ar" se responder 200 e trouxer o texto esperado.
// Avisa os sócios no celular quando um site falha 2 vezes seguidas (~10 min) e quando volta.
import { avisar } from './push.js';

export const SITES = [
  { id: 'institucional', nome: 'Site ansehi.com.br', url: 'https://ansehi.com.br/', tem: 'ANSEHI' },
  { id: 'visita', nome: 'Reservas da Visita', url: 'https://visita.ansehi.com.br/', tem: 'Visita Fundadora' },
  { id: 'visita-api', nome: 'Calendário da Visita', url: 'https://visita.ansehi.com.br/api/disponibilidade', tem: '"datas"' },
  { id: 'adote', nome: 'Site do Adote uma Videira', url: 'https://adote.ansehi.com.br/', tem: 'Adote' },
  { id: 'relatorio', nome: 'App dos padrinhos', url: 'https://relatorio.ansehi.com.br/nrly6cui/', tem: 'ANSEHI' },
];
const FALHAS_PARA_AVISAR = 2;

async function checar(site) {
  const t0 = Date.now();
  try {
    const r = await fetch(site.url, { headers: { 'user-agent': 'ANSEHI-vigia/1.0', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    const txt = await r.text();
    const ok = r.status === 200 && txt.includes(site.tem);
    return { ok, status: r.status, ms: Date.now() - t0, motivo: ok ? null : r.status !== 200 ? `respondeu ${r.status}` : 'página sem o conteúdo esperado' };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, motivo: e.name === 'TimeoutError' ? 'não respondeu em 15 s' : 'sem resposta' };
  }
}

export async function checarTodos() {
  const rs = await Promise.all(SITES.map(checar));
  return SITES.map((s, i) => ({ ...s, ...rs[i] }));
}

export async function vigiarSites(env, forcar = false) {
  if (!forcar && new Date().getUTCMinutes() % 5 !== 0) return;
  const res = await checarTodos();
  for (const s of res) {
    const k = `vigia:${s.id}`;
    const ant = Number((await env.DB.prepare('SELECT valor FROM config WHERE chave = ?').bind(k).first())?.valor || 0);
    const novo = s.ok ? 0 : ant + 1;
    if (novo !== ant) await env.DB.prepare('INSERT OR REPLACE INTO config (chave, valor) VALUES (?, ?)').bind(k, String(novo)).run();
    if (novo === FALHAS_PARA_AVISAR) {
      await avisar(env, ['socio'], { titulo: `⚠️ ${s.nome} fora do ar`, corpo: `${s.url.replace('https://', '')} ${s.motivo}. Já são ~10 minutos.`, url: '/', tag: `vigia-${s.id}` });
    } else if (s.ok && ant >= FALHAS_PARA_AVISAR) {
      await avisar(env, ['socio'], { titulo: `✅ ${s.nome} voltou`, corpo: `${s.url.replace('https://', '')} está respondendo de novo.`, url: '/', tag: `vigia-${s.id}` });
    }
  }
  return res;
}
