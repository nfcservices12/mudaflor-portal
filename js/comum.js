/* MudaFlor · segurança comum às páginas do portal.
   Sessão (renovação e saída no servidor), saída por inatividade, verificação em 2 etapas (TOTP)
   com códigos de recuperação, relato de erros de tela e aviso de cookies.
   Uso: MF.entrar(), MF.garantir(), MF.api(), MF.sair(), MF.painelConta(). */
(function () {
  "use strict";

  /* não deixa o portal ser aberto dentro de outro site (proteção contra clickjacking) */
  if (window.top !== window.self) {
    try { window.top.location = window.self.location.href; } catch (e) { document.documentElement.style.display = "none"; }
  }

  /* chave pública do Supabase: pode ficar no site (quem protege os dados são as regras do banco) */
  var CFG = {
    url: "https://zmgcznvmvdwtslqoxcrn.supabase.co",
    key: "sb_publishable_8nhOJu0wwC4hrJfAJv8cFQ_Nttw4JCk",
    inatividadeMin: 30
  };
  var K_SESS = "mf-sess", K_ATIVO = "mf-ativo", K_TRAVA = "mf-trava", K_AVISO = "mf-aviso";

  function ler(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function gravar(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function conteudo(t) {
    try {
      var b = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return JSON.parse(decodeURIComponent(escape(atob(b + "===".slice((b.length + 3) % 4)))));
    } catch (e) { return {}; }
  }
  function pagina() { return (location.pathname.split("/").pop() || "index.html").replace(/[^a-z0-9._-]/gi, "").slice(0, 60); }

  /* ===== relato de erros (rastreio simples, sem dados pessoais) ===== */
  var relatos = 0;
  function relatar(dados) {
    if (relatos >= 5) return;
    relatos++;
    try {
      fetch(CFG.url + "/functions/v1/saude", {
        method: "POST", keepalive: true,
        headers: { apikey: CFG.key, "Content-Type": "application/json" },
        body: JSON.stringify(dados)
      }).catch(function () {});
    } catch (e) {}
  }
  window.addEventListener("error", function (e) {
    relatar({ tipo: "erro", mensagem: String(e.message || "erro").slice(0, 180) + " @" + (e.lineno || 0), pagina: pagina() });
  });
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason;
    relatar({ tipo: "erro", mensagem: ("promessa: " + String(r && r.message || r)).slice(0, 200), pagina: pagina() });
  });

  /* ===== sessão ===== */
  var sess = null, renovando = null;

  function carregar() {
    var s = ler(K_SESS);
    if (s && s.access && s.refresh) sess = s;
    else {
      sess = null;
      try { /* formato antigo, de antes desta versão */
        var o = JSON.parse(sessionStorage.getItem(K_SESS) || "null");
        if (o && o.refresh_token) { sess = { access: o.access_token, refresh: o.refresh_token, exp: (o.expires_at || 0) * 1000 }; gravar(K_SESS, sess); }
      } catch (e) {}
    }
    try { sessionStorage.removeItem(K_SESS); } catch (e) {}
  }
  /* outra aba pode ter renovado ou encerrado a sessão */
  function sincronizar() {
    var s = ler(K_SESS);
    if (!s || !s.access) { sess = null; return; }
    if (!sess || (s.exp || 0) >= (sess.exp || 0)) sess = s;
  }
  function guardar(j) {
    var exp = (conteudo(j.access_token).exp || 0) * 1000;
    sess = { access: j.access_token, refresh: j.refresh_token, exp: exp || Date.now() + (j.expires_in || 900) * 1000 };
    gravar(K_SESS, sess);
    marcarAtivo(true);
  }
  function limparLocal() {
    sess = null;
    gravar(K_SESS, null); gravar(K_ATIVO, null);
    try { sessionStorage.removeItem(K_SESS); } catch (e) {}
  }
  function renovar() {
    if (renovando) return renovando;
    sincronizar();
    if (!sess) return Promise.reject(new Error("sessao"));
    var usado = sess.refresh;
    renovando = fetch(CFG.url + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: usado })
    }).then(function (r) {
      if (!r.ok) {
        sincronizar(); /* outra aba pode ter renovado no mesmo instante */
        if (sess && sess.refresh !== usado && sess.exp > Date.now() + 30000) return sess.access;
        throw new Error("sessao");
      }
      return r.json().then(function (j) { guardar(j); return sess.access; });
    }, function () { throw new Error("rede"); });
    renovando.then(limpa, limpa);
    function limpa() { renovando = null; }
    return renovando;
  }
  function token() {
    sincronizar();
    if (!sess) return Promise.reject(new Error("sessao"));
    if (Date.now() > (sess.exp || 0) - 60000) return renovar();
    return Promise.resolve(sess.access);
  }
  /* chamada à API do Supabase com a sessão; renova uma vez se o token vencer */
  function api(caminho, opt, semLogin) {
    opt = opt || {};
    var h = Object.assign({ apikey: CFG.key }, opt.body ? { "Content-Type": "application/json" } : {}, opt.headers || {});
    function envia(t) {
      var hh = Object.assign({}, h);
      if (t) hh.Authorization = "Bearer " + t;
      return fetch(CFG.url + caminho, Object.assign({}, opt, { headers: hh }));
    }
    if (semLogin) return envia(null);
    return token().then(envia).then(function (r) {
      if (r.status !== 401) return r;
      return renovar().then(envia);
    }).then(function (r) {
      if (r.status === 401) { expirou(); throw new Error("sessao"); }
      return r;
    }, function (e) {
      if (e && e.message === "sessao") expirou();
      throw e;
    });
  }
  function expirou() { if (sess || ler(K_SESS)) sair("expirou"); }

  /* ===== entrar e sair ===== */
  function entrar(email, senha) {
    var t = ler(K_TRAVA) || { n: 0, ate: 0, r: 0 };
    if (t.ate > Date.now()) return Promise.reject(new Error("Muitas tentativas. Aguarde " + Math.ceil((t.ate - Date.now()) / 1000) + " segundos e tente de novo."));
    return fetch(CFG.url + "/auth/v1/token?grant_type=password", {
      method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" },
      body: JSON.stringify({ email: email, password: senha })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 429) throw new Error("Muitas tentativas. Aguarde alguns minutos e tente de novo.");
        if (!r.ok) {
          if (r.status === 400) {
            /* trava no navegador: 5 erros esperam 1 minuto, e dobra a cada nova rodada */
            t.n++; if (t.n >= 5) { t.r++; t.ate = Date.now() + 60000 * Math.pow(2, t.r - 1); t.n = 0; }
            gravar(K_TRAVA, t);
            relatar({ tipo: "falha_login", email: String(email).slice(0, 254) });
            throw new Error("E-mail ou senha incorretos.");
          }
          throw new Error("Não foi possível entrar. Tente de novo em instantes.");
        }
        gravar(K_TRAVA, null);
        guardar(j);
        return j;
      });
    }, function () { throw new Error("Sem conexão com o servidor agora. Tente de novo em instantes."); });
  }
  /* sai no servidor também (o token de renovação deixa de valer) */
  function sair(motivo, escopo) {
    var s = sess || ler(K_SESS);
    limparLocal();
    if (motivo) try { sessionStorage.setItem(K_AVISO, motivo); } catch (e) {}
    var p = Promise.resolve();
    if (s && s.access) {
      var fazer = function (acc) {
        return fetch(CFG.url + "/auth/v1/logout?scope=" + (escopo || "local"), { method: "POST", headers: { apikey: CFG.key, Authorization: "Bearer " + acc } });
      };
      p = fazer(s.access).then(function (r) {
        if (r.status !== 401 || !s.refresh) return;
        /* token vencido: renova só para conseguir encerrar a sessão no servidor */
        return fetch(CFG.url + "/auth/v1/token?grant_type=refresh_token", {
          method: "POST", headers: { apikey: CFG.key, "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh })
        }).then(function (r2) { return r2.ok ? r2.json().then(function (j) { return fazer(j.access_token); }) : null; });
      }).catch(function () {});
    }
    fecharTela();
    return p.then(function () { if (typeof MF.aoSair === "function") MF.aoSair(motivo || ""); });
  }
  function aviso() {
    var m = null;
    try { m = sessionStorage.getItem(K_AVISO); sessionStorage.removeItem(K_AVISO); } catch (e) {}
    return {
      inatividade: "Você saiu automaticamente depois de " + CFG.inatividadeMin + " minutos sem usar o portal.",
      expirou: "Sua sessão expirou. Entre de novo para continuar.",
      outra_aba: "Você saiu do portal em outra aba ou janela.",
      todos: "Você saiu do portal em todos os aparelhos."
    }[m] || "";
  }

  /* ===== saída por inatividade (30 minutos, ajustável no banco) ===== */
  var gravadoEm = 0;
  function marcarAtivo(forcar) {
    var n = Date.now();
    if (forcar || n - gravadoEm > 15000) { gravadoEm = n; gravar(K_ATIVO, n); }
  }
  function inativo() {
    if (!sess) return false;
    var a = ler(K_ATIVO);
    return !a || Date.now() - a > CFG.inatividadeMin * 60000;
  }
  function conferirInatividade() { sincronizar(); if (inativo()) sair("inatividade"); }
  ["pointerdown", "keydown", "wheel", "touchstart"].forEach(function (ev) {
    window.addEventListener(ev, function () { if (sess) marcarAtivo(); }, { passive: true, capture: true });
  });
  setInterval(conferirInatividade, 30000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) conferirInatividade(); });
  window.addEventListener("storage", function (e) {
    if (e.key === K_SESS && !e.newValue && sess) { sess = null; fecharTela(); if (typeof MF.aoSair === "function") MF.aoSair("outra_aba"); }
  });

  /* ===== verificação em 2 etapas ===== */
  function json(r, msg) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok) throw new Error(j.erro || msg || "Não foi possível concluir. Tente de novo.");
      return j;
    });
  }
  function seguranca() {
    return api("/rest/v1/rpc/minha_seguranca", { method: "POST", body: "{}" })
      .then(function (r) { return json(r, "Não consegui conferir a segurança da conta."); })
      .then(function (s) { if (s && s.inatividade_min) CFG.inatividadeMin = s.inatividade_min; return s || {}; });
  }
  function fatores() {
    return api("/auth/v1/user").then(function (r) { return json(r); })
      .then(function (u) { return (u.factors || []).filter(function (f) { return f.factor_type === "totp"; }); });
  }
  function conta(acao, dados) {
    return api("/functions/v1/conta", { method: "POST", body: JSON.stringify(Object.assign({ acao: acao }, dados || {})) })
      .then(function (r) { return json(r); });
  }
  function verificar(fatorId, codigo) {
    return api("/auth/v1/factors/" + fatorId + "/challenge", { method: "POST", body: "{}" })
      .then(function (r) { return json(r, "Não consegui pedir o código. Tente de novo."); })
      .then(function (d) {
        return api("/auth/v1/factors/" + fatorId + "/verify", { method: "POST", body: JSON.stringify({ challenge_id: d.id, code: codigo }) });
      })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 429) throw new Error("Muitas tentativas. Aguarde alguns minutos e tente de novo.");
          if (!r.ok || !j.access_token) throw new Error("Código incorreto ou vencido. Confira o app e tente de novo.");
          guardar(j);
          return j;
        });
      });
  }
  function inscrever() {
    return fatores().then(function (fs) {
      /* limpa cadastros que ficaram pela metade */
      return Promise.all(fs.filter(function (f) { return f.status !== "verified"; }).map(function (f) {
        return api("/auth/v1/factors/" + f.id, { method: "DELETE" });
      }));
    }).then(function () {
      return api("/auth/v1/factors", { method: "POST", body: JSON.stringify({
        factor_type: "totp", issuer: "MudaFlor", friendly_name: "App autenticador " + new Date().toISOString().slice(0, 16)
      }) });
    }).then(function (r) { return json(r, "Não consegui iniciar o cadastro do app autenticador."); });
  }

  /* garante que a sessão atual pode usar o portal: pede o código ou o cadastro, quando preciso */
  function garantir() {
    return seguranca().then(function (s) {
      if (s.tem_mfa && s.aal !== "aal2") return telaCodigo().then(garantir);
      if (s.mfa_exigido && !s.tem_mfa) return telaCadastro(true).then(garantir);
      return s;
    });
  }

  /* ===== telas (janela sobre a página) ===== */
  var veu = null, resolver = null, rejeitar = null;
  function el(tag, attrs, filhos) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "texto") e.textContent = attrs[k];
      else if (k === "aoClicar") e.addEventListener("click", attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (filhos || []).forEach(function (f) { if (f) e.appendChild(typeof f === "string" ? document.createTextNode(f) : f); });
    return e;
  }
  function abrirTela(titulo, olho, conteudo) {
    fecharTela(true);
    var t = el("h2", { id: "mf2-t", texto: titulo });
    veu = el("div", { class: "mf-veu", role: "dialog", "aria-modal": "true", "aria-labelledby": "mf2-t" }, [
      el("div", { class: "mf-caixa" }, [el("div", { class: "mf-olho", texto: olho }), t].concat(conteudo))
    ]);
    document.body.appendChild(veu);
    var foco = veu.querySelector("input,button");
    if (foco) foco.focus();
  }
  function fecharTela(trocando) {
    if (veu) { veu.remove(); veu = null; }
    if (!trocando && rejeitar) { var r = rejeitar; resolver = rejeitar = null; r(new Error("cancelado")); }
  }
  function concluir(v) { var r = resolver; resolver = rejeitar = null; if (veu) { veu.remove(); veu = null; } if (r) r(v); }
  function promessa() { return new Promise(function (ok, nao) { resolver = ok; rejeitar = nao; }); }
  function msg(texto, tipo) { return el("div", { class: "mf-msg" + (tipo ? " " + tipo : ""), role: tipo === "erro" ? "alert" : "status", texto: texto || "" }); }
  function campoCodigo(id, rotulo) {
    return el("label", { class: "mf-campo", for: id }, [rotulo, el("input", {
      id: id, class: "mf-in", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6", pattern: "[0-9]{6}", placeholder: "000000", required: "required"
    })]);
  }
  function botao(texto, classe, aoClicar, tipo) { return el("button", { type: tipo || "button", class: "mf-btn " + (classe || ""), texto: texto, aoClicar: aoClicar }); }
  function ocupado(b, sim, texto) { b.disabled = sim; if (texto) b.textContent = texto; }
  function botaoSair() { return botao("Sair", "mf-link", function () { sair(); }); }

  /* pede o código de 6 dígitos do app autenticador */
  function telaCodigo() {
    var p = promessa();
    var m = msg(), ok = botao("Confirmar", "mf-pri", null, "submit");
    var form = el("form", { class: "mf-form", novalidate: "novalidate" }, [
      el("p", { texto: "Abra o app autenticador no seu celular (Google Authenticator, Microsoft Authenticator ou parecido) e digite o código de 6 números da MudaFlor." }),
      campoCodigo("mf2-cod", "Código do app"), m, ok,
      el("div", { class: "mf-linha" }, [botao("Perdi o celular", "mf-link", telaRecuperacao), botaoSair()])
    ]);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var c = form.querySelector("input").value.replace(/\D/g, "");
      if (c.length !== 6) { m.className = "mf-msg erro"; m.textContent = "Digite os 6 números do app."; return; }
      ocupado(ok, true, "Conferindo…"); m.textContent = "";
      fatores().then(function (fs) {
        var f = fs.filter(function (x) { return x.status === "verified"; })[0];
        if (!f) throw new Error("Nenhum app autenticador cadastrado.");
        return verificar(f.id, c);
      }).then(function () { concluir(true); }, function (err) {
        if (err.message === "sessao") return;
        ocupado(ok, false, "Confirmar"); m.className = "mf-msg erro"; m.textContent = err.message;
        form.querySelector("input").select();
      });
    });
    abrirTela("Verificação em 2 etapas", "Segurança", [form]);
    return p;
  }

  /* perdeu o celular: usa um dos códigos de recuperação */
  function telaRecuperacao() {
    var m = msg(), ok = botao("Usar código", "mf-pri", null, "submit");
    var inp = el("input", { id: "mf2-rec", class: "mf-in", autocomplete: "off", autocapitalize: "characters", maxlength: "20", placeholder: "XXXX-XXXX-XXXX", required: "required" });
    var form = el("form", { class: "mf-form", novalidate: "novalidate" }, [
      el("p", { texto: "Digite um dos códigos de recuperação que você guardou quando ativou a verificação. Cada código vale uma vez. Depois você cadastra o app no celular novo." }),
      el("label", { class: "mf-campo", for: "mf2-rec" }, ["Código de recuperação", inp]), m, ok,
      el("p", { class: "mf-nota", texto: "Sem os códigos? Peça para a equipe da MudaFlor redefinir a sua verificação em 2 etapas." }),
      el("div", { class: "mf-linha" }, [botao("Voltar", "mf-link", function () { var r = resolver, n = rejeitar; resolver = rejeitar = null; telaCodigo().then(r, n); }), botaoSair()])
    ]);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (inp.value.replace(/[^a-z0-9]/gi, "").length !== 12) { m.className = "mf-msg erro"; m.textContent = "O código tem 12 letras e números."; return; }
      ocupado(ok, true, "Conferindo…"); m.textContent = "";
      conta("codigo_usar", { codigo: inp.value }).then(function () { return renovar(); })
        .then(function () { concluir(true); }, function (err) {
          if (err.message === "sessao") return;
          ocupado(ok, false, "Usar código"); m.className = "mf-msg erro"; m.textContent = err.message;
        });
    });
    abrirTela("Usar código de recuperação", "Segurança", [form]);
  }

  /* cadastro do app autenticador + códigos de recuperação */
  function telaCadastro(obrigatorio) {
    var p = promessa();
    var m = msg("Preparando…"), ok = botao("Ativar", "mf-pri", null, "submit");
    var img = el("img", { class: "mf-qr", alt: "QR code para o app autenticador", width: "180", height: "180" });
    var seg = el("code", { class: "mf-seg" });
    var fatorId = null;
    var form = el("form", { class: "mf-form", novalidate: "novalidate" }, [
      el("p", { texto: obrigatorio
        ? "Para proteger a programação de todos os clientes, a equipe precisa de uma segunda etapa ao entrar: além da senha, um código do celular."
        : "Além da senha, o portal vai pedir um código do seu celular ao entrar. Assim, ninguém entra só com a sua senha." }),
      el("ol", { class: "mf-passos" }, [
        el("li", { texto: "Instale um app autenticador no celular (Google Authenticator ou Microsoft Authenticator, grátis)." }),
        el("li", {}, ["No app, toque em + e leia o QR code abaixo. Sem câmera? Digite a chave: ", seg]),
        el("li", { texto: "Digite aqui o código de 6 números que aparecer no app." })
      ]),
      img, campoCodigo("mf2-novo", "Código do app"), m, ok,
      el("div", { class: "mf-linha" }, [obrigatorio ? botaoSair() : botao("Cancelar", "mf-link", function () { fecharTela(); })])
    ]);
    ok.disabled = true;
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var c = form.querySelector("#mf2-novo").value.replace(/\D/g, "");
      if (c.length !== 6) { m.className = "mf-msg erro"; m.textContent = "Digite os 6 números do app."; return; }
      ocupado(ok, true, "Ativando…"); m.textContent = "";
      verificar(fatorId, c).then(function () { return conta("codigos_gerar"); })
        .then(function (j) { telaCodigosNovos(j.codigos || []); }, function (err) {
          if (err.message === "sessao") return;
          ocupado(ok, false, "Ativar"); m.className = "mf-msg erro"; m.textContent = err.message;
        });
    });
    abrirTela("Ativar a verificação em 2 etapas", "Segurança", [form]);
    inscrever().then(function (f) {
      fatorId = f.id;
      img.src = f.totp && f.totp.qr_code || "";
      seg.textContent = (f.totp && f.totp.secret || "").replace(/(.{4})/g, "$1 ").trim();
      m.textContent = ""; ok.disabled = false;
    }, function (err) {
      if (err.message === "sessao") return;
      m.className = "mf-msg erro"; m.textContent = err.message;
    });
    return p;
  }
  function telaCodigosNovos(codigos) {
    var lista = el("ol", { class: "mf-codigos" }, codigos.map(function (c) { return el("li", { texto: c }); }));
    var guardei = el("input", { type: "checkbox", id: "mf2-guardei" });
    var seguir = botao("Continuar", "mf-pri", function () { concluir(true); });
    var cm = msg();
    seguir.disabled = true;
    guardei.addEventListener("change", function () { seguir.disabled = !guardei.checked; });
    var conteudo = [
      el("p", { texto: "Verificação ativada. Guarde estes 10 códigos num lugar seguro (anotados no papel ou num gerenciador de senhas). Se perder o celular, cada código libera uma entrada." }),
      lista,
      botao("Copiar códigos", "", function () {
        try {
          navigator.clipboard.writeText("Códigos de recuperação MudaFlor\n" + codigos.join("\n")).then(
            function () { cm.textContent = "Copiados."; }, function () { cm.textContent = "Não deu para copiar. Anote à mão."; });
        } catch (e) { cm.textContent = "Não deu para copiar. Anote à mão."; }
      }), cm,
      el("label", { class: "mf-check", for: "mf2-guardei" }, [guardei, " Guardei os códigos em lugar seguro"]),
      seguir
    ];
    abrirTela("Guarde os códigos de recuperação", "Segurança", conteudo);
  }

  /* painel "Conta": status da 2ª etapa, novos códigos, desativar, sair de todos os aparelhos */
  function painelConta() {
    var m = msg("Carregando…"), corpo = el("div", { class: "mf-form" }, [m]);
    abrirTela("Sua conta", "Segurança", [corpo, el("div", { class: "mf-linha" }, [botao("Fechar", "mf-link", function () { fecharTela(true); })])]);
    Promise.all([seguranca(), conta("status")]).then(function (r) {
      var s = r[0], st = r[1];
      corpo.textContent = "";
      corpo.appendChild(el("p", {}, [el("b", { texto: "Verificação em 2 etapas: " }), st.tem_mfa ? "ativada" : "desativada"]));
      if (st.tem_mfa) {
        corpo.appendChild(el("p", { class: "mf-nota", texto: "Códigos de recuperação que ainda valem: " + st.codigos_restantes + "." }));
        corpo.appendChild(botao("Gerar novos códigos de recuperação", "", function () {
          conta("codigos_gerar").then(function (j) { telaCodigosNovos(j.codigos || []); resolver = function () {}; },
            function (e) { m.className = "mf-msg erro"; m.textContent = e.message; corpo.appendChild(m); });
        }));
        if (!s.mfa_exigido) corpo.appendChild(botao("Desativar a verificação", "mf-perigo", function () { desativar(m, corpo); }));
        else corpo.appendChild(el("p", { class: "mf-nota", texto: "Para a equipe, a verificação é obrigatória." }));
      } else {
        corpo.appendChild(botao("Ativar agora", "mf-pri", function () { telaCadastro(false).then(function () {}, function () {}); }));
      }
      corpo.appendChild(el("hr"));
      corpo.appendChild(botao("Sair em todos os aparelhos", "", function () { sair("todos", "global"); }));
      corpo.appendChild(m); m.textContent = "";
    }, function (e) { if (e.message !== "sessao") { m.className = "mf-msg erro"; m.textContent = e.message; } });
  }
  function desativar(m, corpo) {
    if (!window.confirm("Desativar a verificação em 2 etapas? Sua conta fica protegida só pela senha.")) return;
    fatores().then(function (fs) {
      return Promise.all(fs.map(function (f) { return api("/auth/v1/factors/" + f.id, { method: "DELETE" }).then(function (r) { return json(r); }); }));
    }).then(function () { return renovar(); }).then(function () { painelConta(); }, function (e) {
      if (e.message === "sessao") return;
      m.className = "mf-msg erro"; m.textContent = e.message; corpo.appendChild(m);
    });
  }

  /* ===== aviso de cookies (só itens essenciais) ===== */
  function avisoCookies() {
    var b = document.getElementById("mf-cookie");
    if (!b) return;
    try { if (localStorage.getItem("mf-aviso-cookies")) return; } catch (e) { return; }
    b.hidden = false;
    var ok = document.getElementById("mf-cookie-ok");
    if (ok) ok.addEventListener("click", function () { try { localStorage.setItem("mf-aviso-cookies", "1"); } catch (e) {} b.hidden = true; });
  }

  /* ===== início ===== */
  carregar();
  if (sess && inativo()) sair("inatividade");
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", avisoCookies); else avisoCookies();

  var MF = window.MF = {
    CFG: CFG,
    api: api,
    token: token,
    entrar: entrar,
    sair: sair,
    garantir: garantir,
    aviso: aviso,
    painelConta: painelConta,
    temSessao: function () { sincronizar(); return !!sess; },
    aoSair: null
  };
})();
