/* Política de cookies: aparência escolhida e botão de apagar os dados do portal neste navegador. */
(function () {
  "use strict";
  if (window.top !== window.self) { try { window.top.location = window.self.location.href; } catch (e) { document.documentElement.style.display = "none"; } }
  try { if (localStorage.getItem("mf-skin") === "papel") document.documentElement.setAttribute("data-skin", "papel"); } catch (e) {}
  document.addEventListener("DOMContentLoaded", function () {
    var KEYS = ["mf-sess", "mf-ativo", "mf-trava", "mf-skin"], b = document.getElementById("apagar"), m = document.getElementById("msg");
    function tem() {
      try { return KEYS.some(function (k) { return localStorage.getItem(k) !== null; }) || sessionStorage.getItem("mf-sess") !== null; }
      catch (e) { return false; }
    }
    if (!tem()) { b.disabled = true; b.textContent = "Nenhum dado do portal guardado neste navegador"; }
    b.addEventListener("click", function () {
      var s = null;
      try { s = JSON.parse(localStorage.getItem("mf-sess") || "null"); } catch (e) {}
      /* encerra a sessão no servidor também, se houver uma aberta */
      if (s && s.access) {
        fetch("https://zmgcznvmvdwtslqoxcrn.supabase.co/auth/v1/logout?scope=local", { method: "POST",
          headers: { apikey: "sb_publishable_8nhOJu0wwC4hrJfAJv8cFQ_Nttw4JCk", Authorization: "Bearer " + s.access } }).catch(function () {});
      }
      try { KEYS.forEach(function (k) { localStorage.removeItem(k); }); sessionStorage.removeItem("mf-sess"); sessionStorage.removeItem("mf-aviso"); } catch (e) {}
      document.documentElement.removeAttribute("data-skin");
      b.disabled = true; m.textContent = "Pronto. Os dados foram apagados e você saiu do portal neste navegador.";
    });
  });
})();
