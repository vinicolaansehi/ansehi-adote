// Painel da equipe: pedidos do Adote uma Videira e controle das videiras reservadas.

export function paginaPainel(logado, aviso = '') {
  const css = `
  :root{--bean:#421400;--burg:#7F081E;--olive:#535435;--tan:#CEB887;--paper:#f4ecdc}
  *{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--paper);color:#2a0d00}
  header{background:var(--bean);color:var(--tan);padding:14px 20px;display:flex;justify-content:space-between;align-items:center}
  header b{font-size:18px;letter-spacing:.12em}main{max-width:1150px;margin:0 auto;padding:20px}
  .card{background:#fff;border:1px solid #e4d6b8;border-radius:10px;padding:16px;margin-bottom:16px}
  h2{font-size:18px;margin:0 0 10px}table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #f0e6d2;vertical-align:top}th{color:#7a5a40;font-weight:600}
  .tag{display:inline-block;padding:1px 8px;border-radius:99px;font-size:12px;background:#efe2c4}
  .paga,.apadrinhada{background:#e3e6c9}.cancelada{background:#f3d3d3;text-decoration:line-through}.pendente{background:#f3e0c9}.reservada{background:#ead7f0}
  button,input,select{font:inherit;padding:8px 10px;border:1px solid #d9c7a2;border-radius:8px;background:#fff}
  button{cursor:pointer}button.p{background:var(--burg);color:#fff;border:0}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}label{display:grid;gap:3px;font-size:13px;color:#7a5a40}
  .nums{display:flex;gap:18px;flex-wrap:wrap}.nums b{font-size:22px;display:block}.scroll{overflow-x:auto;max-height:520px}.err{color:#a3122e}.alerta{color:#a3122e;font-weight:600}`;
  const head = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Painel Adote uma Videira</title><style>${css}</style></head><body><header><b>ANSEHI</b><span>Adote uma Videira</span></header>`;
  if (!logado) {
    return `${head}<main><form class="card" method="post" action="/painel/entrar" style="max-width:360px;margin:40px auto">
<h2>Entrar</h2><label>Senha<input type="password" name="senha" required autofocus></label><p class="err">${aviso}</p><button class="p" type="submit">Entrar</button></form></main></body></html>`;
  }
  return `${head}<main>
<section class="card"><div class="nums" id="nums"></div></section>
<section class="card"><h2>Mudar uma videira à mão</h2>
<p style="margin-top:0">Para liberar uma reservada (ex.: presente de influenciador, depois lance como apadrinhada), reservar uma livre ou lançar uma adoção feita fora do site.</p>
<form id="vf" class="grid">
<label>Bancada<select name="b">${['Pandora', 'Brisa', 'Sentido', 'Real', 'Amor', 'Origem', 'Raiz'].map((b) => `<option>${b}</option>`).join('')}</select></label>
<label>Fileira<select name="f"><option>1</option><option>2</option><option>3</option></select></label>
<label>Uva<select name="u"><option value="cf">Cabernet Franc</option><option value="alv">Alvarinho</option></select></label>
<label>Número<input name="n" type="number" min="1" required></label>
<label>Ação<select name="acao"><option value="liberar">Liberar reservada</option><option value="reservar">Reservar</option><option value="apadrinhar">Lançar como apadrinhada</option></select></label>
<label>Nota (quem, por quê)<input name="nota"></label>
<button class="p" type="submit" style="align-self:end">Salvar</button></form><p id="vmsg" class="err"></p></section>
<section class="card"><h2>Pedidos</h2><div class="scroll" id="peds"></div></section>
<section class="card"><h2>Videiras ocupadas</h2><input id="filtro" placeholder="Filtrar (ex.: Raiz, reservada, alv)" style="width:100%;margin-bottom:8px"><div class="scroll" id="vids"></div></section>
</main>
<script>
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=c=>(c/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const PL={ess:'Essencial',sel:'Seleção',res:'Reserva',duo:'Duetto'};let V=[];
async function carregar(){
  const r=await fetch('/api/painel/resumo');if(r.status===401){location.reload();return}
  const {pedidos,videiras}=await r.json();V=videiras;
  const c=s=>videiras.filter(v=>v.situacao===s).length;
  $('#nums').innerHTML='<span><b>'+pedidos.filter(p=>p.status==='paga').length+'</b>pedidos pagos</span><span><b>'+c('apadrinhada')+'</b>videiras apadrinhadas</span><span><b>'+c('reservada')+'</b>reservadas pela ANSEHI</span><span><b>'+c('pendente')+'</b>em pagamento agora</span>';
  $('#peds').innerHTML=pedidos.length?'<table><tr><th>Data</th><th>Plano</th><th>Videiras</th><th>Placa</th><th>Cliente</th><th>Valor</th><th>Status</th><th></th></tr>'+pedidos.map(p=>'<tr><td>'+new Date(p.criado_em).toLocaleString('pt-BR')+'<br><small>'+p.codigo+' · '+(p.origem==='ket'?'link da equipe':'site')+'</small></td><td>'+PL[p.plano]+'</td><td>'+esc(p.cf_id)+(p.alv_id?'<br>'+esc(p.alv_id):'')+'</td><td><b>'+esc(p.placa_nome)+'</b><br><small>'+esc(p.placa_frase)+'</small>'+(p.alv?'<br><b>'+esc(p.placa2_nome)+'</b> (Alvarinho)<br><small>'+esc(p.placa2_frase)+'</small>':'')+(p.presente?'<br><small>Presente: '+esc(p.mensagem)+'</small>':'')+'</td><td>'+esc(p.nome)+'<br><small>'+esc(p.whatsapp)+' · '+esc(p.email)+'</small></td><td>'+brl(p.valor_centavos)+'<br><small>'+esc(p.forma)+' '+(p.parcelas||'')+'x</small></td><td><span class="tag '+p.status+'">'+p.status+'</span>'+(p.obs?'<br><span class="alerta">'+esc(p.obs)+'</span>':'')+'</td><td>'+(p.status==='paga'?'<button data-c="'+p.codigo+'">Cancelar</button>':'')+'</td></tr>').join('')+'</table>':'<p>Nenhum pedido ainda.</p>';
  filtrar();
}
function filtrar(){const q=$('#filtro').value.toLowerCase();
  const l=V.filter(v=>!q||(v.id+' '+v.situacao+' '+v.uva+' '+(v.nota||'')).toLowerCase().includes(q));
  $('#vids').innerHTML='<table><tr><th>Videira</th><th>Uva</th><th>Situação</th><th>Pedido / nota</th></tr>'+l.slice(0,400).map(v=>'<tr><td>'+esc(v.id)+'</td><td>'+(v.uva==='alv'?'Alvarinho':'Cabernet Franc')+'</td><td><span class="tag '+v.situacao+'">'+v.situacao+'</span></td><td>'+esc(v.codigo||'')+' '+esc(v.nota||'')+'</td></tr>').join('')+'</table>'+(l.length>400?'<p>Mostrando 400 de '+l.length+'. Use o filtro.</p>':'')}
$('#filtro').oninput=filtrar;
$('#peds').addEventListener('click',async e=>{const b=e.target.closest('button[data-c]');if(!b)return;
  if(!b.dataset.ok){b.dataset.ok=1;b.textContent='Confirmar? Libera a videira';setTimeout(()=>{delete b.dataset.ok;b.textContent='Cancelar'},4000);return}
  await fetch('/api/painel/pedidos/'+b.dataset.c+'/cancelar',{method:'POST'});carregar()});
$('#vf').addEventListener('submit',async e=>{e.preventDefault();const f=Object.fromEntries(new FormData(e.target));
  const r=await fetch('/api/painel/videira',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chave:f.b+'|'+f.f+'|'+f.u+'|'+f.n,acao:f.acao,nota:f.nota})});
  const j=await r.json();$('#vmsg').textContent=r.ok?'Salvo.':j.erro;if(r.ok)carregar()});
carregar();
</script></body></html>`;
}
