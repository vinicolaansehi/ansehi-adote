#!/usr/bin/env python3
"""Gera o app do embaixador (public/app-emb.html + public/app-img/) a partir da fonte do app dos padrinhos (stories/index.html).
O painel serve esse arquivo em /app/<chave>/, trocando /*__M__*/ pelos dados do embaixador e /*__EMB__*/ pela lista de embaixadores.
Uso: python3 scripts/app-embaixador.py <pasta_stories>
Rode de novo sempre que o app dos padrinhos mudar."""
import sys, os, re, shutil
src = sys.argv[1]
aqui = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h = open(os.path.join(src, 'index.html'), encoding='utf-8').read()
h = re.sub(r'\n  <label class="pick".*?</label>', '', h, flags=re.S)
h = h.replace("const w=document.getElementById('who');w.value=m.id;w.addEventListener('change',()=>{location.hash=w.value});\n ", "")
h = re.sub(r'(["(])img/', r'\1/app-img/', h).replace('`img/${m.foto}.jpg`', '`/app-img/${m.foto}.jpg`').replace("'img/drone_top.jpg'", "'/app-img/drone_top.jpg'")
h = re.sub(r"(?<=['\"`])img/", '/app-img/', h)
h = re.sub(r'const M=\[\n.*?\n\];', 'const M=[\n /*__M__*/\n];', h, count=1, flags=re.S)
h = re.sub(r'const EMB=\[\n.*?\];', 'const EMB=[\n /*__EMB__*/\n];', h, count=1, flags=re.S)
h = h.replace('<head>', '<head>\n<meta name="robots" content="noindex,nofollow">', 1)
assert '/*__M__*/' in h and '/*__EMB__*/' in h
open(os.path.join(aqui, 'public', 'app-emb.html'), 'w', encoding='utf-8').write(h)
dst = os.path.join(aqui, 'public', 'app-img')
shutil.rmtree(dst, ignore_errors=True)
shutil.copytree(os.path.join(src, 'img'), dst, ignore=shutil.ignore_patterns('ju2.jpg', 'luiza.jpg', 'joyce.jpg', 'nivia.jpg', 'equipe.jpg', 'plantio.jpg'))
print('ok', len(h), 'bytes;', sorted(os.listdir(dst)))
