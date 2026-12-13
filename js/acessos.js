/* MudaFlor · Acessos ao portal (só para a equipe).
   Login, sessão e verificação em 2 etapas ficam em js/comum.js (objeto MF): esta página
   manda para o login do portal quem não estiver conectado. */
{
"use strict";
const MF=window.MF;
const SITE_URL=location.origin+location.pathname.replace(/[^/]*$/,"");

const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

let demo=location.hash==="#demo", me=null, users=[], clientes=[], filtro="", editId=null, papel="cliente";

// ---- Dados de exemplo (modo demonstração) ----
const DEMO={
  me:{nome:"Equipe MudaFlor",papel:"equipe"},
  users:[
    {user_id:"d1",nome:"Equipe MudaFlor",email:"contato@mudaflor.com.br",papel:"equipe",cliente_codigo:null,ultimo_acesso:new Date().toISOString(),bloqueado:false,mfa:true,eu:true},
    {user_id:"d2",nome:"Jorge Kamimura",email:"jorge.kamimura@email.com",papel:"cliente",cliente_codigo:"1.373",ultimo_acesso:new Date(Date.now()-864e5*2).toISOString(),bloqueado:false,mfa:false},
  ],
  clientes:[{codigo:"1.373",nome:"Jorge Kamimura"},{codigo:"1.277",nome:"Mario Aparecido Guedes da Silva"},{codigo:"1.402",nome:"Sítio Boa Vista"}]
};

// ---- Comunicação com o Supabase (via MF, que renova a sessão e sai quando ela vence) ----
async function rest(q){
  const r=await MF.api("/rest/v1/"+q);
  if(!r.ok)throw new Error("Falha ao carregar");return r.json();
}
async function fn(acao,dados){
  if(demo)return demoFn(acao,dados);
  let r;
  try{r=await MF.api("/functions/v1/usuarios",{method:"POST",body:JSON.stringify({acao,...dados})})}
  catch(e){throw new Error(e.message==="sessao"?"Sua sessão expirou. Entre de novo.":"Sem conexão com o servidor. Tente de novo.")}
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.erro||"Não foi possível concluir.");
  return j;
}
function demoFn(acao,d){
  if(acao==="listar")return{usuarios:DEMO.users,clientes:DEMO.clientes};
  if(acao==="eventos")return{alertas_7d:2,falhas_login_7d:3,eventos:[
    {criado_em:new Date(Date.now()-35e5).toISOString(),evento:"mfa_verificado",nome:"Equipe MudaFlor",ip:"189.40.12.9",detalhe:{}},
    {criado_em:new Date(Date.now()-36e5).toISOString(),evento:"entrada",nome:"Jorge Kamimura",ip:"189.40.12.7",detalhe:{}},
    {criado_em:new Date(Date.now()-2*36e5).toISOString(),evento:"login_falhou",nome:null,ip:"177.20.4.8",detalhe:{email:"jorge.kamimura@email.com"}},
    {criado_em:new Date(Date.now()-5*36e5).toISOString(),evento:"envio_recusado",nome:null,ip:"45.155.205.3",detalhe:{motivo:"chave errada"}},
    {criado_em:new Date(Date.now()-5*36e5+6e4).toISOString(),evento:"ip_bloqueado",nome:null,ip:"45.155.205.3",detalhe:{motivo:"muitas tentativas"}},
    {criado_em:new Date(Date.now()-864e5).toISOString(),evento:"programacao_enviada",nome:null,ip:null,detalhe:{origem:"erp",linhas:1840}},
    {criado_em:new Date(Date.now()-2*864e5).toISOString(),evento:"acesso_criado",nome:"Equipe MudaFlor",ip:null,detalhe:{para:"Jorge Kamimura",papel:"cliente",codigo:"1.373"}}]};
  if(acao==="criar"){
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email||""))throw new Error("E-mail inválido.");
    if((d.senha||"").length<10||!/[A-Za-z]/.test(d.senha)||!/\d/.test(d.senha))throw new Error("A senha precisa de pelo menos 10 caracteres, com letras e números. Toque em Gerar.");
    if(!d.nome)throw new Error("Informe o nome.");
    if(d.papel==="cliente"&&!d.cliente_codigo)throw new Error("Informe o código do cliente.");
    if(DEMO.users.some(u=>u.email===d.email.toLowerCase()))throw new Error("Já existe um acesso com esse e-mail.");
    DEMO.users.push({user_id:"d"+Date.now(),nome:d.nome,email:d.email.toLowerCase(),papel:d.papel,cliente_codigo:d.papel==="cliente"?d.cliente_codigo:null,ultimo_acesso:null,bloqueado:false});
  }
  if(acao==="atualizar"){const u=DEMO.users.find(x=>x.user_id===d.user_id);Object.assign(u,{nome:d.nome,papel:d.papel,cliente_codigo:d.papel==="cliente"?d.cliente_codigo:null});if(typeof d.bloqueado==="boolean")u.bloqueado=d.bloqueado}
  if(acao==="remover")DEMO.users=DEMO.users.filter(x=>x.user_id!==d.user_id);
  if(acao==="resetar_mfa"){const u=DEMO.users.find(x=>x.user_id===d.user_id);if(u)u.mfa=false}
  return{ok:true};
}

// ---- Telas ----
function show(v){for(const id of["vCarregando","vCliente","vPainel"])$(id).hidden=id!==v;$("who").hidden=v==="vCarregando";$("demoBar").hidden=!demo}
const paraLogin=()=>location.replace("./?volta=acessos");
MF.aoSair=()=>{if(!demo)location.replace("./")};

async function iniciar(){
  if(demo){me=DEMO.me;$("whoName").textContent=me.nome;show("vPainel");return carregar()}
  if(!MF.temSessao())return paraLogin();
  show("vCarregando");
  try{
    const s=await MF.garantir();               // pede o código do app se a conta usar 2 etapas
    const r=await MF.api("/auth/v1/user");if(!r.ok)throw new Error();
    const u=await r.json();
    const m=await rest("membros?select=nome,papel,cliente_codigo&user_id=eq."+encodeURIComponent(u.id));
    me=m[0]||{nome:u.email,papel:s.papel||null};
    $("whoName").textContent=me.nome||u.email;
    if(me.papel==="equipe"){show("vPainel");carregar()}else show("vCliente");
  }catch(e){if(e.message!=="rede")return paraLogin();$("carregandoMsg").textContent="Sem conexão com o servidor agora. Recarregue a página daqui a pouco."}
}
$("sair").addEventListener("click",()=>{if(demo){demo=false;history.replaceState(null,"",location.pathname);location.replace("./");return}MF.sair()});
$("contaBtn").addEventListener("click",()=>{if(!demo)MF.painelConta()});

// ---- Lista ----
async function carregar(){
  const m=$("pMsg");
  $("lista").innerHTML='<div class="empty">Carregando acessos…</div>';
  try{const j=await fn("listar");users=j.usuarios;clientes=j.clientes||[];m.hidden=true;desenhar()}
  catch(e){m.hidden=false;m.className="msg err";m.textContent=e.message;$("lista").innerHTML=""}
  seguranca();
}
// ---- Registro de segurança ----
const EV={entrada:["Entrou no portal",0],sessao_encerrada:["Sessão encerrada",0],mfa_verificado:["Confirmou a 2ª etapa",0],
  login_falhou:["Senha errada no login",1],acesso_criado:["Criou um acesso",0],acesso_alterado:["Alterou um acesso",0],acesso_removido:["Removeu um acesso",0],
  mfa_ativado:["Ativou a verificação em 2 etapas",0],mfa_removido:["Desativou a verificação em 2 etapas",1],mfa_resetado:["Redefiniu a verificação em 2 etapas",1],
  codigos_gerados:["Gerou códigos de recuperação",0],codigo_recuperacao_usado:["Usou um código de recuperação",1],codigo_recuperacao_falhou:["Código de recuperação errado",1],
  programacao_enviada:["Programação atualizada",0],envio_recusado:["Tentativa de envio recusada",1],ip_bloqueado:["Endereço bloqueado por excesso de tentativas",1],
  gestao_negada:["Tentou gerenciar acessos sem permissão",1],monitor_negado:["Acesso negado ao monitoramento",1],erro_portal:["Erro na tela do portal",0],erro_servidor:["Erro no servidor",1]};
const dt=d=>{const x=new Date(d),p=n=>String(n).padStart(2,"0");return p(x.getDate())+"/"+p(x.getMonth()+1)+" "+p(x.getHours())+":"+p(x.getMinutes())};
function detalheEv(e){const d=e.detalhe||{},p=[];
  if(e.nome)p.push(e.nome);
  if(d.para)p.push("→ "+d.para+(d.codigo?" ("+d.codigo+")":""));
  if(d.mudancas&&d.mudancas.length)p.push(d.mudancas.join(", "));
  if(d.motivo)p.push(d.motivo);
  if(d.email)p.push(d.email);
  if(d.mensagem)p.push(d.mensagem);
  if(d.linhas)p.push(d.linhas+" linhas"+(d.origem==="erp"?" pelo sistema":d.origem==="planilha"?" por planilha":""));
  if(e.ip)p.push("IP "+e.ip);
  return p.join(" · ")}
async function seguranca(){
  const a=$("alerta"),l=$("eventos");
  try{
    const j=await fn("eventos");
    a.className="alerta "+(j.alertas_7d?"warn":"ok");
    const fl=j.falhas_login_7d||0,txtFl=fl?` ${fl} senha${fl>1?"s":""} errada${fl>1?"s":""} no login.`:"";
    a.textContent=(j.alertas_7d?`⚠ ${j.alertas_7d} tentativa${j.alertas_7d>1?"s":""} suspeita${j.alertas_7d>1?"s":""} nos últimos 7 dias. Todas foram bloqueadas.`:"✓ Nenhuma tentativa suspeita nos últimos 7 dias.")+txtFl;
    if(fl>=10&&!j.alertas_7d)a.className="alerta warn";
    l.innerHTML=j.eventos.length?j.eventos.map(e=>{const k=EV[e.evento]||[e.evento,0];
      return `<div class="ev${k[1]?" bad":""}"><time>${esc(dt(e.criado_em))}</time><b>${esc(k[0])}</b><small>${esc(detalheEv(e))}</small></div>`}).join("")
      :'<div class="empty" style="border:0">Nada registrado ainda.</div>';
  }catch(e){a.className="alerta warn";a.textContent="Não consegui carregar o registro de segurança.";l.innerHTML=""}
}
const quando=d=>{if(!d)return"ainda não entrou";const dias=Math.floor((Date.now()-new Date(d))/864e5);return dias<1?"entrou hoje":dias===1?"entrou ontem":"entrou há "+dias+" dias"};
const ini=n=>(n||"?").split(/\s+/).filter(Boolean).slice(0,2).map(p=>p[0].toUpperCase()).join("");
function desenhar(){
  const nc=users.filter(u=>u.papel==="cliente").length;
  $("stats").innerHTML=[["Clientes com acesso",nc],["Equipe",users.length-nc],["Bloqueados",users.filter(u=>u.bloqueado).length]].map(([l,v])=>`<div class="stat"><span>${l}</span><b>${v}</b></div>`).join("");
  const q=$("busca").value.trim().toLowerCase();
  const vis=users.filter(u=>(!filtro||u.papel===filtro)&&(!q||[u.nome,u.email,u.cliente_codigo].join(" ").toLowerCase().includes(q)));
  $("lista").innerHTML=vis.length?vis.map(u=>{
    const eq=u.papel==="equipe";
    return `<article class="ficha${eq?" eq":""}">
      <div class="av" aria-hidden="true">${esc(ini(u.nome))}</div>
      <div><h3>${esc(u.nome)}${u.eu?" <small style='color:var(--muted);font-weight:500'>(você)</small>":""}</h3><p>${esc(u.email)}</p>
        <div class="tags">${eq?'<span class="tag eq">Equipe · vê tudo</span>':`<span class="tag cod">Código <b>${esc(u.cliente_codigo)}</b></span>`}
        ${u.mfa?'<span class="tag">2 etapas ✓</span>':`<span class="tag${eq?" blq":""}">sem 2 etapas</span>`}
        ${u.bloqueado?'<span class="tag blq">Bloqueado</span>':""}<span class="tag">${quando(u.ultimo_acesso)}</span></div></div>
      <button class="btn sm" type="button" data-edit="${esc(u.user_id)}">Editar</button></article>`}).join("")
    :`<div class="empty">${users.length?"Ninguém encontrado com essa busca.":"Nenhum acesso ainda. Toque em “+ Novo acesso” para cadastrar o primeiro cliente."}</div>`;
}
$("busca").addEventListener("input",desenhar);
document.querySelectorAll("[data-f]").forEach(b=>b.addEventListener("click",()=>{filtro=b.dataset.f;document.querySelectorAll("[data-f]").forEach(x=>x.setAttribute("aria-pressed",x===b));desenhar()}));
$("lista").addEventListener("click",e=>{const b=e.target.closest("[data-edit]");if(b)abrir(users.find(u=>u.user_id===b.dataset.edit))});

// ---- Formulário ----
function setPapel(p){
  papel=p;document.querySelectorAll("[data-p]").forEach(x=>x.setAttribute("aria-pressed",x.dataset.p===p));
  $("fCodBox").hidden=p!=="cliente";
  $("fPapelInfo").textContent=p==="cliente"?"Vê só a programação do código escolhido.":"Vê a programação de todos os clientes e pode cadastrar acessos.";
}
document.querySelectorAll("[data-p]").forEach(b=>b.addEventListener("click",()=>setPapel(b.dataset.p)));
$("fCod").addEventListener("input",()=>{
  const c=clientes.find(x=>x.codigo===$("fCod").value.trim());
  $("fCodInfo").textContent=c?"Cliente: "+c.nome:"O mesmo código da programação de entregas.";
  if(c&&!$("fNome").value)$("fNome").value=c.nome;
});
function abrir(u){
  editId=u?u.user_id:null;
  $("fTitulo").textContent=u?"Editar acesso":"Novo acesso";
  $("fNome").value=u?u.nome:"";$("fEmail").value=u?u.email:"";$("fEmail").disabled=!!u;
  $("fCod").value=u&&u.cliente_codigo||"";$("fSenha").value="";
  $("fSenhaLbl").textContent=u?"Nova senha (opcional)":"Senha";
  $("fSenhaInfo").textContent=u?"Deixe em branco para manter a senha atual.":"Toque em Gerar para criar uma senha segura.";
  $("fBloq").checked=!!(u&&u.bloqueado);$("fZona").hidden=!u||u.eu;$("resetMfa").hidden=!(u&&u.mfa);$("confirmaMfa").hidden=true;
  $("confirma").hidden=true;$("fMsg").hidden=true;$("salvar").textContent=u?"Salvar alterações":"Criar acesso";
  $("codigos").innerHTML=clientes.map(c=>`<option value="${esc(c.codigo)}">${esc(c.nome)}</option>`).join("");
  $("fCampos").hidden=false;$("fPronto").hidden=true;
  setPapel(u?u.papel:"cliente");$("fCod").dispatchEvent(new Event("input"));
  $("veil").hidden=false;(u?$("fNome"):$("fCod")).focus();
}
function fechar(){$("veil").hidden=true;$("novo").focus()}
$("novo").addEventListener("click",()=>abrir(null));
$("fechar").addEventListener("click",fechar);
$("feito").addEventListener("click",fechar);
$("veil").addEventListener("click",e=>{if(e.target===$("veil"))fechar()});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("veil").hidden)fechar()});
$("gerar").addEventListener("click",()=>{
  const A="abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789",r=new Uint32Array(12);let s;
  do{crypto.getRandomValues(r);s=Array.from(r,x=>A[x%A.length]).join("")}while(!/\d/.test(s)||!/[a-z]/i.test(s));
  $("fSenha").value=s;
});
$("fUser").addEventListener("submit",async e=>{
  e.preventDefault();
  const m=$("fMsg"),b=$("salvar");m.hidden=true;b.disabled=true;
  const d={nome:$("fNome").value.trim(),papel,cliente_codigo:$("fCod").value.trim(),senha:$("fSenha").value};
  try{
    if(editId){await fn("atualizar",{...d,user_id:editId,bloqueado:$("fBloq").checked});fechar()}
    else{
      d.email=$("fEmail").value.trim();
      await fn("criar",d);
      $("credTxt").textContent=`Olá, ${d.nome}! Seu acesso ao portal da MudaFlor está pronto.\n\nEndereço: ${demo?"mudaflor.com.br/acessos":SITE_URL}\nE-mail: ${d.email.toLowerCase()}\nSenha: ${d.senha}\n\nLá você acompanha a sua programação de entregas, semana a semana.`;
      $("fCampos").hidden=true;$("fPronto").hidden=false;$("copMsg").hidden=true;$("copiar").focus();
    }
    await carregar();
  }catch(err){m.hidden=false;m.textContent=err.message}
  finally{b.disabled=false}
});
$("copiar").addEventListener("click",async()=>{
  const m=$("copMsg");m.hidden=false;
  try{await navigator.clipboard.writeText($("credTxt").textContent);m.textContent="Mensagem copiada. Cole no WhatsApp ou no e-mail do cliente."}
  catch(e){m.textContent="Não deu para copiar aqui. Segure o dedo sobre o texto e copie."}
});
$("remover").addEventListener("click",()=>{$("cNome").textContent=$("fNome").value;$("confirma").hidden=false});
$("naoRemover").addEventListener("click",()=>{$("confirma").hidden=true});
$("resetMfa").addEventListener("click",()=>{$("mNome").textContent=$("fNome").value;$("confirmaMfa").hidden=false});
$("naoResetar").addEventListener("click",()=>{$("confirmaMfa").hidden=true});
$("simResetar").addEventListener("click",async()=>{
  try{await fn("resetar_mfa",{user_id:editId});fechar();await carregar()}
  catch(err){$("fMsg").hidden=false;$("fMsg").textContent=err.message}
});
$("simRemover").addEventListener("click",async()=>{
  try{await fn("remover",{user_id:editId});fechar();await carregar()}
  catch(err){$("fMsg").hidden=false;$("fMsg").textContent=err.message}
});
window.addEventListener("hashchange",()=>{if(location.hash==="#demo"&&!demo){demo=true;iniciar()}});

iniciar();
}
