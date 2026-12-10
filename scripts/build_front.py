# Gera public/index.html (produção) a partir do protótipo aprovado (/mnt/project-files/adote-site/index.html).
# Troca a lista fixa de videiras pela do banco, liga o checkout de verdade (Mercado Pago) e o Meta Pixel.
import sys, re
src = sys.argv[1] if len(sys.argv) > 1 else '/mnt/project-files/adote-site/index.html'
dst = sys.argv[2] if len(sys.argv) > 2 else '/mnt/project-files/adote-prod/public/index.html'
s = open(src, encoding='utf-8').read()

def rep(a, b, count=1):
    global s
    assert a in s, 'não achei: ' + a[:80]
    s = s.replace(a, b, count)

# Cabeçalho: descrição, compartilhamento, ícones e pixel
rep(re.search(r'<meta name="claude:search"[^>]*>', s).group(0),
    '''<meta name="description" content="Apadrinhe uma videira da Vinícola ANSEHI em Santa Rita de Ouro Preto: escolha a planta no mapa do vinhedo, receba a placa com o seu nome e acompanhe a sua videira o ano inteiro. Presente que cresce. Até 12x.">
<meta property="og:title" content="Adote uma Videira ANSEHI">
<meta property="og:description" content="Uma videira com o seu nome nas montanhas de Ouro Preto. Escolha a planta no mapa e ganhe uma placa no vinhedo.">
<meta property="og:image" content="https://adote.ansehi.com.br/img/brinde.jpg">
<meta property="og:url" content="https://adote.ansehi.com.br/">
<meta name="theme-color" content="#421400">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/img/icon-32.png" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="canonical" href="https://adote.ansehi.com.br/">
<!-- Meta Pixel: o mesmo do site de visitas; vazio = desligado -->
<script>
window.META_PIXEL_ID='29388893074110401';
if(window.META_PIXEL_ID){!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init',window.META_PIXEL_ID);fbq('track','PageView');}
window.px=function(ev,dados,id){try{if(window.fbq)fbq('track',ev,dados||{},id?{eventID:id}:{})}catch(e){}};
</script>''')
rep('<div class="proto">Protótipo para aprovação. Nada aqui é cobrado.</div>\n', '')
rep('<div>Santa Rita de Ouro Preto, MG<br>WhatsApp (31) 99832-2656</div>',
    '<div>Santa Rita de Ouro Preto, MG<br><a href="https://wa.me/5531998322656">WhatsApp (31) 99832-2656</a></div>')
rep('top:59px;z-index:0}', 'top:59px;z-index:0}')  # capa: mesma altura do cabeçalho (sem a faixa de protótipo)

# Videiras indisponíveis vêm do banco
i = s.index("const TAKEN=new Set(")
j = s.index("\n", i)
s = s[:i] + "let UNAV=new Set(),SRV={modoTeste:true,mpPublicKey:null}; // videiras indisponíveis, vindas de /api/videiras" + s[j:]
i = s.index("const taken=(r,side,i)=>")
j = s.index("const freeIn=", i)
s = s[:i] + "const chave=(r,side,i)=>`${bn(r)}|${fil(r)}|${side==='cf'?'cf':'alv'}|${i+1}`;\nconst unav=(r,side,i)=>UNAV.has(chave(r,side,i));\n" + s[j:]
rep("function open(plan,gift){", "async function carregarVideiras(){try{const r=await fetch('/api/videiras',{cache:'no-store'});if(r.ok){const j=await r.json();UNAV=new Set(j.indisponiveis);SRV=j}}catch{}}\nfunction open(plan,gift){carregarVideiras().then(()=>{if(st.step===1)paint()});")
rep("const st={step:0,plan:null,cur:null,cf:null,alv:null,gift:false,data:{},pay:'card',inst:12};",
    "const st={step:0,plan:null,cur:null,cf:null,alv:null,gift:false,data:{},pay:'card',inst:12,codigo:null,expira:0,total:0,aviso:''};")

# Etapa de revisão: parcelas escolhidas no próprio formulário do Mercado Pago
rep("${st.pay==='card'?`<select id=\"inst\" aria-label=\"Parcelas\" style=\"width:100%\">${opts}</select>`:''}", '')
rep("<div class=\"total\">${st.pay==='card'?`${st.inst}x ${brl(r2(p.y/st.inst))}`:brl(p.y)}</div>",
    "<div class=\"total\">${st.pay==='card'?`12x ${brl(r2(p.y/12))}`:brl(p.y)}</div>")
rep("<div class=\"small\">${st.pay==='card'?`Total ${brl(p.y)}, sem juros`:'Pagamento à vista no Pix'}</div>",
    "<div class=\"small\">${st.pay==='card'?`Total ${brl(p.y)}, em até 12x sem juros. Você escolhe as parcelas no próximo passo.`:'Pagamento à vista no Pix'}</div>${st.aviso?`<p class=\"err\" style=\"color:#a3122e;margin-top:12px\">${esc(st.aviso)}</p>`:''}")
rep("dockHTML('Confirmar pagamento',true,true);$('#nx').onclick=()=>{st.step=4;render()};",
    "dockHTML('Ir para o pagamento',true,true);$('#nx').onclick=criarPedido;")

# Pedido, pagamento e confirmação
rep("function upText(id){", r'''async function criarPedido(){const b=$('#nx');b.disabled=true;b.textContent='Separando sua videira...';st.aviso='';
  const D=st.data,corpo={plano:st.plan,cf:chave(st.cf.r,'cf',st.cf.i),alv:st.alv?chave(st.alv.r,'r',st.alv.i):null,presente:st.gift,
    placa_nome:D.placa,placa_frase:D.frase,placa_data:D.dt,mensagem:D.msg,nome:D.nome,cpf:D.cpf,email:D.email,whatsapp:D.whats,forma:st.pay==='pix'?'pix':'cartao',conferi:!!D.conf,imagem:!!D.img};
  let r,j;try{r=await fetch('/api/pedidos',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(corpo)});j=await r.json()}catch{j={erro:'Sem conexão. Tente de novo.'}}
  if(!r||!r.ok){st.aviso=j.erro||'Não foi possível continuar.';
    if(r&&r.status===409){await carregarVideiras();if(st.cf&&unav(st.cf.r,'cf',st.cf.i))st.cf=null;if(st.alv&&unav(st.alv.r,'r',st.alv.i))st.alv=null;st.step=1;render();$('.hint').insertAdjacentHTML('afterend','<p class="lockbox" style="margin:14px 0">'+esc(st.aviso)+'</p>');return}
    render();return}
  st.codigo=j.codigo;st.expira=j.expiraEm;st.total=j.total;SRV.modoTeste=j.modoTeste;SRV.mpPublicKey=j.mpPublicKey;
  px('InitiateCheckout',{value:j.total/100,currency:'BRL',num_items:st.alv?2:1,content_name:'Adote uma Videira '+P(st.plan).n,content_type:'product',content_ids:['adote-'+st.plan]},'ic-'+j.codigo);
  telaPagamento();
}
let relogio;
function telaPagamento(){const p=P(st.plan);$('#track').innerHTML=STEPS.map((s,i)=>`<span class="${i===3?'on':''}">${i+1}. ${s}</span>`).join('');
  cob.innerHTML=`<h2>Pagamento</h2><p class="hint">Sua videira ${vid(st.cf.r,st.cf.i)}${st.alv?' e a Alvarinho '+vid(st.alv.r,st.alv.i):''} fica separada para você por <b id="tempo">--:--</b>. Pedido ${st.codigo} · ${brl(st.total/100)}</p>
  <div class="sumg"><div class="card" id="paga"></div><div>${plaque()}</div></div>`;
  dock.style.display='none';co.scrollTop=0;telaPagamentoEm($('#paga'))}
function telaPagamentoEm(box){box.id='paga';
  clearInterval(relogio);relogio=setInterval(()=>{const s=Math.max(0,Math.round((st.expira-Date.now())/1000)),el=$('#tempo');if(el)el.textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
    if(s<=0){clearInterval(relogio);const pg=$('#paga');if(pg)pg.innerHTML='<p>O tempo para pagar acabou e a videira voltou para o mapa.</p><button class="btn wine" type="button" id="denovo">Escolher de novo</button>';const d=$('#denovo');if(d)d.onclick=()=>{st.step=1;render()}}},1000);
  if(SRV.modoTeste||!SRV.mpPublicKey){
    $('#paga').innerHTML='<p class="small">Modo de teste: nenhum valor é cobrado.</p><button class="btn wine" type="button" id="simular">Simular pagamento aprovado</button><p class="err" id="perr"></p>';
    $('#simular').onclick=async()=>{const r=await fetch('/api/teste/aprovar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({codigo:st.codigo,imagem:true})});const s=await r.json();
      if(r.ok&&s.status==='paga')sucesso(true);else $('#perr').textContent=s.erro||'Não foi possível confirmar.'};
    return}
  $('#paga').innerHTML='<div id="brick"></div><div id="pix"></div><p class="err" id="perr" style="color:#a3122e"></p>';
  const go=()=>{const mp=new MercadoPago(SRV.mpPublicKey,{locale:'pt-BR'});
    mp.bricks().create('payment','brick',{initialization:{amount:st.total/100,payer:{email:st.data.email}},
      customization:{paymentMethods:st.link?{creditCard:'all',bankTransfer:['pix'],maxInstallments:12}:st.pay==='pix'?{bankTransfer:['pix']}:{creditCard:'all',maxInstallments:12}},
      callbacks:{onReady(){},onError(e){console.error(e)},
        onSubmit:({formData})=>fetch('/api/pagamentos',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({codigo:st.codigo,formData,imagem:true})}).then(r=>r.json()).then(p=>{
          if(p.erro){$('#perr').textContent=p.erro;return}
          if(p.expiraEm)st.expira=p.expiraEm;
          if(p.status==='approved'){sucesso(false);return}
          if(p.status==='pending'&&!p.pix){$('#brick').hidden=true;$('#pix').innerHTML='<p>Pagamento em análise. Esta tela confirma sozinha assim que for aprovado.</p>';esperar();return}
          if(p.pix){$('#brick').hidden=true;$('#pix').innerHTML='<p>Abra o app do seu banco e pague com o QR Code ou com o código copia e cola:</p><img alt="QR Code Pix" style="width:220px;max-width:100%" src="data:image/png;base64,'+p.pix.qrImagem+'"><p style="word-break:break-all;font-size:13px">'+esc(p.pix.qr)+'</p><button class="btn ghost" type="button" id="copiar" style="color:var(--ink);border-color:var(--ink)">Copiar código Pix</button><p class="small">Assim que o pagamento cair, esta tela confirma sozinha.</p>';
            $('#copiar').onclick=()=>navigator.clipboard?.writeText(p.pix.qr).then(()=>$('#copiar').textContent='Copiado').catch(()=>{});esperar();return}
          $('#perr').textContent='Pagamento não aprovado. Confira os dados ou tente outra forma.'})}})};
  if(window.MercadoPago)go();else{const sc=document.createElement('script');sc.src='https://sdk.mercadopago.com/js/v2';sc.onload=go;document.head.appendChild(sc)}
}
/* link de venda da equipe: adote.ansehi.com.br/?pedido=AUV-XXXXXX */
const deChave=k=>{const[b,f,,n]=k.split('|');return{r:BANC.indexOf(b)*3+(+f-1),i:+n-1,side:k.includes('|alv|')?'r':'cf'}};
async function telaLink(cod){co.classList.add('open');document.body.style.overflow='hidden';dock.style.display='none';$('#track').innerHTML='';
  cob.innerHTML='<p class="hint">Carregando seu pedido...</p>';
  let j;try{const r=await fetch('/api/pedidos/'+encodeURIComponent(cod)+'/link',{cache:'no-store'});j=await r.json();if(!r.ok)throw j}catch(e){cob.innerHTML='<div class="ok"><h2>Link não encontrado.</h2><p>Fale com a ANSEHI pelo <a href="https://wa.me/5531998322656">WhatsApp (31) 99832-2656</a>.</p></div>';return}
  Object.assign(st,{link:true,plan:j.plan||j.plano,codigo:j.codigo,total:j.total,expira:j.expiraEm,cf:deChave(j.cf),alv:j.alv?deChave(j.alv):null,data:{placa:j.placa_nome,frase:j.placa_frase,dt:j.placa_data,email:''}});
  SRV.modoTeste=j.modoTeste;SRV.mpPublicKey=j.mpPublicKey;
  if(j.status==='paga'){st.step=4;render();return}
  if(j.status!=='pendente'){cob.innerHTML='<div class="ok"><h2>Este link expirou.</h2><p>A videira voltou para o mapa. Peça um novo link pelo <a href="https://wa.me/5531998322656">WhatsApp (31) 99832-2656</a> ou escolha outra no site.</p><button class="btn wine" id="mapa2">Escolher no mapa</button></div>';$('#mapa2').onclick=()=>{st.link=false;st.codigo=null;open(st.plan)};return}
  const p=P(st.plan);
  cob.innerHTML=`<h2>${j.primeiro_nome?esc(j.primeiro_nome)+', sua':'Sua'} videira está separada.</h2><p class="hint">Fica reservada para você por <b id="tempo">--:--</b>. Pedido ${st.codigo}</p>
  <div class="sumg"><div><div class="card"><div class="line"><span><b>Plano ${p.n}</b>, adesão anual</span><span>${brl(p.y)}</span></div>
   <div class="line"><span>Cabernet Franc</span><span>${vid(st.cf.r,st.cf.i)}</span></div>${st.alv?`<div class="line"><span>Alvarinho</span><span>${vid(st.alv.r,st.alv.i)}</span></div>`:''}
   <div class="line"><span>Pagamento</span><span>até 12x de ${brl(r2(p.y/12))} sem juros, ou Pix</span></div>
   <ul style="margin:14px 0 0;padding-left:20px;font-size:15px">${p.b.map(x=>`<li>${x}</li>`).join('')}</ul></div>
   <label style="display:flex;gap:10px;align-items:flex-start;font-size:13px;line-height:1.5;margin:18px 0"><input type="checkbox" id="imgok" style="min-height:0;width:20px;height:20px;flex:none;margin-top:1px"> <span>Estou ciente e autorizo a Vinícola ANSEHI a usar, sem custo e sem prazo, fotos, vídeos e outras imagens da placa, da videira e das minhas visitas ao vinhedo, inclusive com a minha imagem e o nome da placa, em materiais publicitários e comerciais, como redes sociais, site, anúncios e impressos.${j.presente?' Vou avisar quem recebe o presente.':''}</span></label>
   <div class="card" id="paga"><p class="small">Marque a autorização acima para liberar o pagamento.</p></div></div><div>${plaque()}</div></div>`;
  co.scrollTop=0;
  $('#imgok').onchange=e=>{if(e.target.checked){e.target.disabled=true;pagamentoLink()}};
}
function pagamentoLink(){const keep=cob.innerHTML;telaPagamentoEm($('#paga'))}
function esperar(){const t=setInterval(async()=>{const r=await fetch('/api/pedidos/'+st.codigo,{cache:'no-store'});const s=await r.json();if(s.status==='paga'){clearInterval(t);sucesso(false)}if(s.status==='expirado')clearInterval(t)},4000)}
function sucesso(teste){clearInterval(relogio);st.teste=teste;
  if(!teste){let ja=false;try{ja=localStorage.getItem('ansehiPx'+st.codigo)==='1';localStorage.setItem('ansehiPx'+st.codigo,'1')}catch{}
    if(!ja)px('Purchase',{value:st.total/100,currency:'BRL',num_items:st.alv?2:1,content_name:'Adote uma Videira '+P(st.plan).n,content_type:'product',content_ids:['adote-'+st.plan]},'pc-'+st.codigo)}
  st.step=4;render()}
function upText(id){''')
rep("<p class=\"small\">Protótipo: nenhum pagamento foi feito.</p>",
    "<p class=\"small\">Pedido ${st.codigo||''}${st.teste?' · modo de teste, nada foi cobrado':''}</p>")
rep("$('#again').onclick=()=>{Object.assign(st,{step:0,plan:null,cur:null,cf:null,alv:null,gift:true,data:{}});render()};",
    "$('#again').onclick=()=>{Object.assign(st,{step:0,plan:null,cur:null,cf:null,alv:null,gift:true,data:{},codigo:null,aviso:''});carregarVideiras();render()};")
# Contato pelo WhatsApp conta no pixel
rep("/* revelações ao rolar */", "document.addEventListener('click',e=>{if(e.target.closest('a[href*=\"wa.me\"]'))px('Contact',{content_name:'WhatsApp'})});\n{const cod=new URLSearchParams(location.search).get('pedido');if(cod)telaLink(cod)}\n/* revelações ao rolar */")
open(dst, 'w', encoding='utf-8').write(s)
print('ok', len(s))
