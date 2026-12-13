/* MudaFlor · Programação de Entregas (tela principal do portal).
   Login, sessão e verificação em 2 etapas ficam em js/comum.js (objeto MF). */
(function(){
"use strict";
var MF=window.MF,CFG=MF.CFG;
/* biblioteca de Excel servida pelo próprio portal, conferida pelo hash (SRI) */
var XLSX_SRC="vendor/xlsx.full.min.js",XLSX_SRI="sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT";

/* ===== utilidades ===== */
function $(id){return document.getElementById(id)}
var fmt=function(n){return n.toLocaleString("pt-BR")};
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
function norm(s){return String(s==null?"":s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g," ").trim()}
function p2(n){return("0"+n).slice(-2)}
function isoMonday(a,s){var j=new Date(a,0,4);j.setDate(j.getDate()-((j.getDay()+6)%7)+(s-1)*7);return j}
function isoNow(){var d=new Date(),t=new Date(d.getFullYear(),d.getMonth(),d.getDate());t.setDate(t.getDate()+3-((t.getDay()+6)%7));return t.getFullYear()}
function num(v){if(typeof v==="number")return isFinite(v)?Math.round(v):NaN;var t=String(v==null?"":v).trim();if(!t)return NaN;t=t.replace(/\s/g,"");if(/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t))t=t.replace(/\./g,"").replace(",",".");else if(/^-?\d+,\d+$/.test(t))t=t.replace(",",".");else if(/^-?\d{1,3}(,\d{3})+$/.test(t))t=t.replace(/,/g,"");return /^-?\d+(\.\d+)?$/.test(t)?Math.round(Number(t)):NaN}
function say(t,ms){var m=$("msg");m.textContent=t;if(ms)setTimeout(function(){if(m.textContent===t)m.textContent=""},ms)}

/* ===== dados de exemplo (fictícios) ===== */
function demoRows(){
  var W=[[2026,46],[2026,47],[2026,48],[2026,49],[2026,50],[2026,51],[2026,52],[2026,53],[2027,1],[2027,2],[2027,3],[2027,4],[2027,5],[2027,6],[2027,7]],R=[];
  function blk(c,b,tipo,itens){itens.forEach(function(it){W.forEach(function(w,i){
    var q=typeof it[2]==="number"?it[2]:(i<it[2][2]?it[2][0]:it[2][1]);
    R.push({cliente_codigo:c[0],cliente_nome:c[1],dia_semana:c[2],periodo:c[3],com_raiz:"Sim",finalidade:"FC",tipo_pedido:tipo,bloco:b,variedade_codigo:it[0],variedade_nome:it[1],ano:w[0],semana:w[1],quantidade:q});
  })})}
  var A=["0001","Cliente Exemplo A","Segunda","Manhã"],B=["0002","Cliente Exemplo B","Quarta","Manhã"];
  blk(A,1,"Programação",[["384","Radost",400],["414","Leoness",600],["422","Cupcake",[0,400,1]],["471","Sorbet Vanilla",300],["494","Legend",400],["537","Cantaloupe",[0,600,1]]]);
  blk(A,2,"Programação",[["307","Anastasia Dark Green",[400,0,1]],["317","Chispa",[300,0,1]],["472","Zembla Green",400]]);
  blk(B,1,"Programação",[["360","Zembla",[9000,7500,2]],["363","Zembla Sunny",800],["365","Maroussia",[0,1200,2]],["437","Orizaba",200],["475","Deligreen",1000],["538","Sakura",600]]);
  blk(B,2,"Reposição",[["360","Zembla",[800,0,1]]]);
  return R;
}

/* ===== linhas -> estrutura da grade ===== */
function build(rows,origem,quando){
  var wk={},cl={},order=[];
  rows.forEach(function(r){wk[r.ano*100+r.semana]={a:r.ano,s:r.semana}});
  var weeks=Object.keys(wk).map(Number).sort(function(a,b){return a-b}).map(function(k){return wk[k]}),pos={};
  weeks.forEach(function(w,i){pos[w.a*100+w.s]=i});
  rows.forEach(function(r){
    var ck=(r.cliente_codigo||"")+"|"+r.cliente_nome,c=cl[ck];
    if(!c){c=cl[ck]={nome:r.cliente_nome,cod:r.cliente_codigo||"",dia:r.dia_semana||"",periodo:r.periodo||"",raiz:r.com_raiz||"",fin:r.finalidade||"",pedidos:[],_p:{}};order.push(c)}
    var pk=(r.bloco||1)+"|"+(r.tipo_pedido||""),p=c._p[pk];
    if(!p){p=c._p[pk]={tipo:r.tipo_pedido||"",rep:/reposi/i.test(r.tipo_pedido||""),itens:[],_i:{}};c.pedidos.push(p)}
    var ik=(r.variedade_codigo||"")+"|"+r.variedade_nome,it=p._i[ik];
    if(!it){it=p._i[ik]=[r.variedade_codigo||"",r.variedade_nome,weeks.map(function(){return 0})];p.itens.push(it)}
    it[2][pos[r.ano*100+r.semana]]+=r.quantidade;
  });
  return{weeks:weeks,clientes:order,origem:origem,quando:quando||null,rows:rows};
}

/* ===== leitura de planilha ===== */
function parseCSV(text){
  text=text.replace(/^﻿/,"");
  var first=text.split(/\r?\n/)[0]||"",d=[";","\t",","].sort(function(a,b){return first.split(b).length-first.split(a).length})[0];
  var out=[],row=[],cur="",q=false;
  for(var i=0;i<text.length;i++){var ch=text[i];
    if(q){if(ch==='"'){if(text[i+1]==='"'){cur+='"';i++}else q=false}else cur+=ch}
    else if(ch==='"')q=true;
    else if(ch===d){row.push(cur);cur=""}
    else if(ch==="\n"){row.push(cur);out.push(row);row=[];cur=""}
    else if(ch!=="\r")cur+=ch}
  if(cur!==""||row.length){row.push(cur);out.push(row)}
  return out;
}
var SYN={cliente_nome:["cliente","nome cliente","cliente nome","nome do cliente"],cliente_codigo:["cod cliente","codigo cliente","cliente codigo","codigo do cliente"],
 tipo_pedido:["tipo de pedido","tipo pedido","tipo"],bloco:["bloco","pedido","numero pedido"],com_raiz:["com raiz","raiz"],finalidade:["finalidade"],
 dia_semana:["dia da semana","dia semana","dia"],periodo:["periodo"],variedade_codigo:["codigo","cod","cod variedade","codigo variedade","codigo da variedade"],
 variedade_nome:["variedade","nome variedade","descricao","nome da variedade"],ano:["ano"],semana:["semana","sem"],quantidade:["quantidade","qtd","qtde","qtd estacas"]};
var WKRE=/^(?:s(?:em(?:ana)?)?\s*)?(\d{1,2})(?:\s*[\/\-. ]\s*(\d{4}))?$/i;
function splitCli(nome,cod){var m=/^(.*?)\s*\(([^)]+)\)\s*$/.exec(nome||"");return m&&!cod?[m[1],m[2]]:[nome||"",cod||""]}

function parseTabela(aoa,anoBase){
  var h=-1,i,j;
  for(i=0;i<Math.min(aoa.length,20)&&h<0;i++)for(j=0;j<aoa[i].length;j++)if(SYN.variedade_nome.indexOf(norm(aoa[i][j]))>=0){h=i;break}
  if(h<0)return null;
  var col={},wcols=[],hd=aoa[h];
  hd.forEach(function(c,k){var n=norm(c),f;for(f in SYN)if(col[f]==null&&SYN[f].indexOf(n)>=0){col[f]=k;return}
    var m=WKRE.exec(String(c==null?"":c).trim());if(m&&+m[1]>=1&&+m[1]<=53)wcols.push({k:k,s:+m[1],a:m[2]?+m[2]:null})});
  var longo=col.semana!=null&&col.quantidade!=null;
  if(!longo){if(!wcols.length)throw new Error("Não encontrei as colunas de semana na planilha.");
    var a=wcols[0].a||anoBase,prev=0;wcols.forEach(function(w){if(w.a)a=w.a;else if(w.s<prev)a++;w.a=a;prev=w.s})}
  var rows=[],g=function(r,f){return col[f]==null?"":String(r[col[f]]==null?"":r[col[f]]).trim()};
  for(i=h+1;i<aoa.length;i++){var r=aoa[i],vn=g(r,"variedade_nome");if(!vn)continue;
    var cc=splitCli(g(r,"cliente_nome"),g(r,"cliente_codigo")),base={cliente_nome:cc[0]||"Sem cliente",cliente_codigo:cc[1],tipo_pedido:g(r,"tipo_pedido"),bloco:num(g(r,"bloco"))||1,
      com_raiz:g(r,"com_raiz"),finalidade:g(r,"finalidade"),dia_semana:g(r,"dia_semana"),periodo:g(r,"periodo"),variedade_codigo:g(r,"variedade_codigo"),variedade_nome:vn};
    if(longo){var s=num(r[col.semana]),q=num(r[col.quantidade]),an=col.ano!=null?num(r[col.ano]):anoBase;
      if(s>=1&&s<=53&&q>=0&&an>2000)rows.push(Object.assign({},base,{ano:an,semana:s,quantidade:q}))}
    else wcols.forEach(function(w){var q=num(r[w.k]);rows.push(Object.assign({},base,{ano:w.a,semana:w.s,quantidade:q>=0?q:0}))})}
  return rows;
}
/* planilha no formato do relatório impresso: linhas "Cliente: ...", cabeçalho de semanas e itens */
function parseRelatorio(aoa,anoBase){
  var weeks=null,cur=null,bloco=0,rows=[],i;
  function campo(t,rot){var m=new RegExp(rot+"\\s*:?\\s*(.*?)\\s*(?=(?:Cliente|Tipo(?: de)? pedido|Com raiz|Finalidade|Dia da semana|Per[ií]odo)\\s*:|$)","i").exec(t);return m?m[1].trim():""}
  for(i=0;i<aoa.length;i++){
    var cells=aoa[i].map(function(c){return String(c==null?"":c).trim()}).filter(function(c){return c!==""}),txt=cells.join(" ");
    if(!cells.length)continue;
    var mb=/Base\s*:?\s*(\d{1,2})\s*-\s*(\d{4})/i.exec(txt);if(mb)anoBase=+mb[2];
    if(/Cliente\s*:/i.test(txt)){var nm=campo(txt,"Cliente"),cc=splitCli(nm,"");bloco++;
      cur={cliente_nome:cc[0],cliente_codigo:cc[1],tipo_pedido:campo(txt,"Tipo(?: de)? pedido"),com_raiz:campo(txt,"Com raiz"),finalidade:campo(txt,"Finalidade"),dia_semana:campo(txt,"Dia da semana"),periodo:campo(txt,"Per[ií]odo"),bloco:bloco};continue}
    var nums=cells.map(num);
    if(nums.length>=5&&nums.every(function(n){return n>=1&&n<=53})&&cells.every(function(c){return /^\d{1,2}$/.test(c)})){
      var a=anoBase,prev=0;weeks=nums.map(function(s){if(s<prev)a++;prev=s;return{a:a,s:s}});continue}
    if(cur&&weeks&&cells.length>=weeks.length+2&&/^\d{1,5}$/.test(cells[0])&&isNaN(num(cells[1]))){
      var qs=nums.slice(cells.length-weeks.length);if(qs.some(isNaN))continue;
      qs.forEach(function(q,k){rows.push(Object.assign({},cur,{variedade_codigo:cells[0],variedade_nome:cells.slice(1,cells.length-weeks.length).join(" "),ano:weeks[k].a,semana:weeks[k].s,quantidade:q}))})}
  }
  return rows;
}
function parseSheet(aoa){
  var ano=isoNow(),rows=parseTabela(aoa,ano);
  if(!rows||!rows.length)rows=parseRelatorio(aoa,ano);
  if(!rows.length)throw new Error("Não reconheci o formato da planilha. Ela precisa ter as colunas Cliente, Variedade e as semanas.");
  return rows;
}
function loadScript(src,sri){return new Promise(function(ok,no){var s=document.createElement("script");s.src=src;if(sri){s.integrity=sri;s.crossOrigin="anonymous"}s.onload=ok;s.onerror=function(){no(new Error("x"))};document.head.appendChild(s)})}
function readFile(f){
  if(/\.xlsx?$/i.test(f.name)){
    return (window.XLSX?Promise.resolve():loadScript(XLSX_SRC,XLSX_SRI)).then(function(){return f.arrayBuffer()},function(){throw new Error("Não consegui abrir arquivos Excel agora. Salve a planilha como CSV e importe de novo.")})
      .then(function(buf){var wb=XLSX.read(buf,{type:"array"});return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true,defval:""})});
  }
  return f.text().then(parseCSV);
}

/* ===== banco (Supabase, via REST) ===== */
function api(path,opt){return MF.api(path,opt)}
function fetchAll(){
  var all=[],step=1000;
  function page(off){return api("/rest/v1/programacao?select=cliente_codigo,cliente_nome,tipo_pedido,bloco,com_raiz,finalidade,dia_semana,periodo,variedade_codigo,variedade_nome,ano,semana,quantidade&order=id&limit="+step+"&offset="+off)
    .then(function(r){if(r.status===401)throw new Error("sessao");if(!r.ok)throw new Error("Não consegui ler os dados do banco.");return r.json()})
    .then(function(j){all=all.concat(j);return j.length===step?page(off+step):all})}
  return page(0);
}
function quemSou(){return api("/rest/v1/membros?select=papel,nome,cliente_codigo&limit=1").then(function(r){if(r.status===401)throw new Error("sessao");return r.ok?r.json():[]}).then(function(j){return j[0]||null})}
function lastLoad(){return api("/rest/v1/cargas?select=criado_em,origem&order=criado_em.desc&limit=1").then(function(r){return r.ok?r.json():[]}).then(function(j){return j[0]||null},function(){return null})}
function saveRows(rows){
  return api("/functions/v1/ingest",{method:"POST",body:JSON.stringify({origem:"planilha",linhas:rows})}).then(function(r){
    return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(j.erro||"Não consegui salvar no banco.");return j})});
}

/* ===== tela ===== */
var DS=build([],"vazio"),N=0,pendente=false,eu=null,semAcesso=false;
var st={view:"por-cliente",cli:"",dia:"",q:"",zeros:false};
function all(v){var a=[];for(var i=0;i<N;i++)a.push(v);return a}
function add(a,b){for(var i=0;i<N;i++)a[i]+=b[i];return a}
function wkDate(i){var d=isoMonday(DS.weeks[i].a,DS.weeks[i].s);return p2(d.getDate())+"/"+p2(d.getMonth()+1)}
function yb(i){return i>0&&DS.weeks[i].a!==DS.weeks[i-1].a}

function match(it){
  if(st.q){var q=norm(st.q);if(norm(it[1]).indexOf(q)<0&&norm(it[0]).indexOf(q)<0)return false}
  if(st.zeros){var fut=0;for(var i=1;i<N;i++)fut+=it[2][i];if(!fut)return false}
  return true;
}
function ckey(c){return c.cod+"|"+c.nome}
function visible(){
  return DS.clientes.filter(function(c){return(!st.cli||ckey(c)===st.cli)&&(!st.dia||c.dia===st.dia)}).map(function(c){
    return{c:c,pedidos:c.pedidos.map(function(p){return{p:p,itens:p.itens.filter(match)}}).filter(function(p){return p.itens.length})};
  }).filter(function(c){return c.pedidos.length});
}
function cells(v,delta){
  var h="";
  for(var i=0;i<N;i++){
    var cls="n"+(yb(i)?" yb":"");
    if(v[i]===0)cls+=" z";
    if(delta&&i>0&&v[i]!==v[i-1])cls+=v[i]>v[i-1]?" up":" dn";
    h+='<td class="'+cls+'">'+fmt(v[i])+"</td>";
  }
  return h;
}
function thead(label){
  var h='<thead><tr class="yr"><th class="stick"></th>',i=0;
  while(i<N){var j=i;while(j<N&&DS.weeks[j].a===DS.weeks[i].a)j++;h+='<th'+(i>0?' class="y2"':"")+' colspan="'+(j-i)+'">'+DS.weeks[i].a+"</th>";i=j}
  h+='</tr><tr><th class="stick">'+label+"</th>";
  for(i=0;i<N;i++)h+='<th class="w'+(i===0?" base":"")+(yb(i)?" yb":"")+'" scope="col"><b>'+DS.weeks[i].s+"</b><small>"+wkDate(i)+"</small></th>";
  return h+"</tr></thead>";
}
function chip(r,v){return v?'<span class="chip">'+r+" <b>"+esc(v)+"</b></span>":""}
function renderCliente(data){
  var h="<table>"+thead("Semana"),geral=all(0);
  data.forEach(function(d){
    var c=d.c,tot=all(0);
    h+='<tbody><tr class="cli"><td colspan="'+(N+1)+'"><div class="pin"><strong>'+esc(c.nome)+"</strong>"+(c.cod?"<code>("+esc(c.cod)+")</code>":"")+
      chip("Entrega",[c.dia,c.periodo].filter(Boolean).join(" · "))+chip("Com raiz",c.raiz)+chip("Finalidade",c.fin)+"</div></td></tr>";
    d.pedidos.forEach(function(pp){
      var sub=all(0);
      h+='<tr class="ped"><td colspan="'+(N+1)+'"><div class="pin">Tipo de pedido <b'+(pp.p.rep?' class="rep"':"")+">"+esc(pp.p.tipo||"Não informado")+"</b></div></td></tr>";
      pp.itens.forEach(function(it){
        add(sub,it[2]);
        h+='<tr class="it"><th class="stick" scope="row"><div class="vn"><code>'+esc(it[0])+"</code><span>"+esc(it[1])+"</span></div></th>"+cells(it[2],true)+"</tr>";
      });
      add(tot,sub);
      h+='<tr class="sub"><td class="stick">Subtotal do pedido</td>'+cells(sub)+"</tr>";
    });
    add(geral,tot);
    h+='<tr class="tot"><td class="stick">Total cliente</td>'+cells(tot)+"</tr></tbody>";
  });
  h+='<tbody><tr class="geral"><td class="stick">Total geral</td>'+cells(geral,true)+"</tr></tbody></table>";
  return{html:h,total:geral};
}
function renderVariedade(data){
  var map={},geral=all(0);
  data.forEach(function(d){d.pedidos.forEach(function(pp){pp.itens.forEach(function(it){
    var k=it[0]+"|"+it[1],m=map[k]||(map[k]={cod:it[0],nome:it[1],v:all(0),cl:[]});
    add(m.v,it[2]);if(m.cl.indexOf(d.c.nome)<0)m.cl.push(d.c.nome);
  })})});
  var rows=Object.keys(map).sort().map(function(k){return map[k]});
  var h="<table>"+thead("Variedade")+"<tbody>";
  rows.forEach(function(r){
    add(geral,r.v);
    h+='<tr class="it"><th class="stick" scope="row"><div class="vn"><code>'+esc(r.cod)+"</code><span>"+esc(r.nome)+"<em>"+esc(r.cl.join(", "))+"</em></span></div></th>"+cells(r.v,true)+"</tr>";
  });
  h+='</tbody><tbody><tr class="geral"><td class="stick">Total geral</td>'+cells(geral,true)+"</tr></tbody></table>";
  return{html:h,total:geral};
}
function note(){
  var n=$("note"),h="";
  if(semAcesso)h="<span><b>Seu acesso ainda não foi liberado.</b> Peça à MudaFlor para autorizar este e-mail e entre de novo.</span>";
  else if(pendente)h='<span><b>Planilha carregada, ainda não salva.</b> Confira a grade e salve para toda a equipe ver.</span><button class="btn primary" type="button" id="salvar">Salvar no banco</button><button class="btn" type="button" id="descartar">Descartar</button>';
  else if(DS.origem==="exemplo")h="<span><b>Dados de exemplo, fictícios.</b> Importe uma planilha para ver a sua programação nesta tela.</span>";
  else if(DS.origem==="planilha")h="<span><b>Dados da planilha importada.</b> Eles ficam só neste navegador e somem ao fechar a página.</span>";
  else if(DS.origem==="banco"&&!N)h="<span><b>Aguardando os primeiros dados.</b> Assim que a programação for enviada, ela aparece aqui."+(equipe()?" Você também pode importar uma planilha.":"")+"</span>";
  n.hidden=!h;n.innerHTML=h;
  if(pendente){$("salvar").addEventListener("click",salvar);$("descartar").addEventListener("click",function(){pendente=false;carregarBanco()})}
}
function equipe(){return !CFG.url||(eu&&eu.papel==="equipe")}
function papeis(){
  var e=equipe();$("acessos").hidden=!(CFG.url&&MF.temSessao()&&eu&&eu.papel==="equipe");
  document.querySelector('label[for="arquivo"]').hidden=!e;document.querySelector(".bar nav").hidden=!e;if(!e&&st.view!=="por-cliente"){st.view="por-cliente"}$("f-cliente").hidden=!e&&DS.clientes.length<2;
}
function filtros(){
  var sel=$("f-cliente"),dias=[];
  sel.innerHTML='<option value="">Todos os clientes</option>'+DS.clientes.map(function(c){return'<option value="'+esc(ckey(c))+'">'+esc(c.nome)+(c.cod?" ("+esc(c.cod)+")":"")+"</option>"}).join("");
  DS.clientes.forEach(function(c){if(c.dia&&dias.indexOf(c.dia)<0)dias.push(c.dia)});
  $("f-dia").innerHTML='<option value="">Todos os dias</option>'+dias.map(function(d){return"<option>"+esc(d)+"</option>"}).join("");
  st.cli="";st.dia="";
}
function render(){
  var data=N?visible():[],out;
  $("tab-cliente").removeAttribute("aria-current");$("tab-variedade").removeAttribute("aria-current");
  $(st.view==="por-cliente"?"tab-cliente":"tab-variedade").setAttribute("aria-current","page");
  note();
  if(!N){$("grid").innerHTML='<div class="empty">Ainda não há programação para mostrar.</div>';out={total:[]}}
  else if(!data.length){$("grid").innerHTML='<div class="empty">Nenhuma variedade encontrada com esses filtros. Limpe a busca ou escolha "Todos os clientes".</div>';out={total:all(0)}}
  else{out=st.view==="por-variedade"?renderVariedade(data):renderCliente(data);$("grid").innerHTML=out.html}
  var vars={},sum=0;
  data.forEach(function(d){d.pedidos.forEach(function(pp){pp.itens.forEach(function(it){vars[it[0]+"|"+it[1]]=1})})});
  out.total.forEach(function(x){sum+=x});
  var t="";
  if(N){t+='<div class="tile"><span>Semana '+DS.weeks[0].s+" (base)</span><b>"+fmt(out.total[0])+"</b><i>estacas</i></div>";
    if(N>1)t+='<div class="tile"><span>Semana '+DS.weeks[1].s+"</span><b>"+fmt(out.total[1])+"</b><i>estacas</i></div>";
    t+='<div class="tile"><span>Total em '+N+" semana"+(N>1?"s":"")+"</span><b>"+fmt(sum)+"</b><i>estacas</i></div>"+
      (equipe()?'<div class="tile"><span>Clientes</span><b>'+data.length+"</b></div>":"")+'<div class="tile"><span>Variedades</span><b>'+Object.keys(vars).length+"</b></div>"}
  $("tiles").innerHTML=t;
  var m="";
  if(N)m+="<div>Base<b>"+DS.weeks[0].s+" · "+DS.weeks[0].a+"</b></div><div>Horizonte<b>"+N+" semana"+(N>1?"s":"")+"</b></div>";
  if(DS.quando){var d=new Date(DS.quando);m+="<div>Atualizado em<b>"+p2(d.getDate())+"/"+p2(d.getMonth()+1)+"/"+d.getFullYear()+" "+p2(d.getHours())+":"+p2(d.getMinutes())+"</b></div>"}
  $("meta").innerHTML=m;
}
function show(ds,keep){
  var c=st.cli,d=st.dia;DS=ds;N=ds.weeks.length;filtros();
  if(keep){
    if(DS.clientes.some(function(x){return ckey(x)===c})){st.cli=c;$("f-cliente").value=c}
    if(DS.clientes.some(function(x){return x.dia===d})){st.dia=d;$("f-dia").value=d}
  }else{$("f-busca").value="";st.q=""}
  papeis();render();
}
function tsv(){
  var L=[["Cliente","Tipo de pedido","Dia","Período","Código","Variedade"].concat(DS.weeks.map(function(w){return w.s+"/"+w.a})).join("\t")];
  visible().forEach(function(d){d.pedidos.forEach(function(pp){pp.itens.forEach(function(it){
    L.push([d.c.nome+(d.c.cod?" ("+d.c.cod+")":""),pp.p.tipo,d.c.dia,d.c.periodo,it[0],it[1]].concat(it[2]).join("\t"));
  })})});
  return L.join("\n");
}

/* ===== ações ===== */
function carregarBanco(quieto){
  if(!quieto)say("Carregando a programação…");
  return Promise.all([fetchAll(),lastLoad(),quemSou()]).then(function(r){
    eu=r[2];semAcesso=!eu;
    var q=r[1]&&r[1].criado_em,novo=quieto&&q&&q!==DS.quando;
    if(!quieto)say("");show(build(r[0],"banco",q),quieto);
    if(novo)say("Programação atualizada com os dados mais recentes.",8000);
  },function(e){if(e.message==="sessao"||e.message==="cancelado")return;if(!quieto)say(e.message==="rede"?"Sem conexão com o servidor agora.":e.message)});
}
/* busca dados novos sozinho a cada 5 minutos e quando a pessoa volta para a aba */
function auto(){if(CFG.url&&MF.temSessao()&&!pendente&&!document.hidden&&DS.origem==="banco")carregarBanco(true)}
setInterval(auto,300000);document.addEventListener("visibilitychange",auto);
function salvar(){
  var b=$("salvar");b.disabled=true;say("Salvando…");
  saveRows(DS.rows).then(function(j){pendente=false;say("Programação salva: "+fmt(j.linhas||DS.rows.length)+" linhas.",6000);return carregarBanco()},function(e){b.disabled=false;say(e.message)});
}
/* ao sair (botão, inatividade, sessão vencida ou outra aba): limpa a tela e volta ao login */
MF.aoSair=function(){eu=null;semAcesso=false;pendente=false;show(build([],"banco"));telas()};
function telas(){
  var logado=MF.temSessao(),precisaLogin=!!CFG.url&&!logado;
  $("login").hidden=!precisaLogin;$("app").hidden=precisaLogin;$("sair").hidden=!CFG.url||!logado;$("conta").hidden=!CFG.url||!logado;$("recarregar").hidden=!CFG.url;
  if(precisaLogin){$("l-senha").value="";var a=MF.aviso();if(a)$("l-msg").textContent=a;$("l-email").focus()}
}
/* volta para a página de acessos depois do login, se veio de lá (só esse destino é aceito) */
var volta=/[?&]volta=acessos(&|$)/.test(location.search)?"acessos.html":"";
function depoisDoLogin(){
  return MF.garantir().then(function(){
    if(volta){location.replace(volta);return}
    telas();return carregarBanco();
  },function(e){
    if(e.message==="cancelado"||e.message==="sessao"){telas();return}
    telas();say(e.message==="rede"?"Sem conexão com o servidor agora. Toque em Atualizar daqui a pouco.":e.message);
  });
}
$("arquivo").addEventListener("change",function(e){
  var f=e.target.files[0];e.target.value="";if(!f)return;
  say("Lendo "+f.name+"…");
  readFile(f).then(parseSheet).then(function(rows){
    pendente=!!CFG.url;show(build(rows,"planilha"));
    say("Planilha importada: "+DS.clientes.length+" cliente"+(DS.clientes.length>1?"s":"")+" e "+N+" semanas.",6000);
  }).catch(function(err){say(err.message||"Não consegui ler esse arquivo.")});
});
$("login-form").addEventListener("submit",function(e){
  e.preventDefault();var b=$("l-entrar"),m=$("l-msg");b.disabled=true;m.textContent="";
  MF.entrar($("l-email").value.trim(),$("l-senha").value).then(function(){b.disabled=false;$("l-senha").value="";return depoisDoLogin()},function(err){b.disabled=false;m.textContent=err.message});
});
$("sair").addEventListener("click",function(){MF.sair()});
$("conta").addEventListener("click",function(){MF.painelConta()});
$("recarregar").addEventListener("click",function(){pendente=false;carregarBanco(true).then(function(){if(!$("msg").textContent)say("Você já está vendo os dados mais recentes.",5000)})});
$("f-cliente").addEventListener("change",function(e){st.cli=e.target.value;render()});
$("f-dia").addEventListener("change",function(e){st.dia=e.target.value;render()});
$("f-busca").addEventListener("input",function(e){st.q=e.target.value.trim();render()});
$("f-zeros").addEventListener("change",function(e){st.zeros=e.target.checked;render()});
$("copy").addEventListener("click",function(){
  try{navigator.clipboard.writeText(tsv()).then(function(){say("Tabela copiada. Cole no Excel ou no Google Planilhas.",5000)},function(){say("Não foi possível copiar neste navegador.",5000)})}
  catch(e){say("Não foi possível copiar neste navegador.",5000)}
});
function skin(s){
  if(s==="papel")document.documentElement.setAttribute("data-skin","papel");else document.documentElement.removeAttribute("data-skin");
  $("skin-portal").setAttribute("aria-pressed",s!=="papel");$("skin-papel").setAttribute("aria-pressed",s==="papel");
  try{localStorage.setItem("mf-skin",s)}catch(e){}
}
$("skin-portal").addEventListener("click",function(){skin("portal")});
$("skin-papel").addEventListener("click",function(){skin("papel")});
try{if(localStorage.getItem("mf-skin")==="papel")skin("papel")}catch(e){}
function route(){st.view=location.hash==="#por-variedade"?"por-variedade":"por-cliente";render()}
window.addEventListener("hashchange",route);

/* ===== início ===== */
st.view=location.hash==="#por-variedade"?"por-variedade":"por-cliente";
if(CFG.url){
  show(build([],"banco"));
  if(MF.temSessao()){$("login").hidden=true;depoisDoLogin()}else telas();
}else{telas();show(build(demoRows(),"exemplo"))}
})();
