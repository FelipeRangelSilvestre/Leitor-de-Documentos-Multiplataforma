// Funções compartilhadas entre a biblioteca e o leitor

// Sessão de login fica no localStorage (vale para todas as abas deste navegador).
// Nome do dispositivo fica no sessionStorage (cada aba/janela pode simular um dispositivo diferente).
function lerLocal(chave) {
  try { return localStorage.getItem(chave) || ''; } catch { return ''; }
}
const Sessao = {
  get token() { return lerLocal('sessao_token'); },
  get usuario() { return lerLocal('usuario_id'); }, // id do usuário: separa os dados offline de cada conta
  get nome() { return lerLocal('usuario_nome'); },
  entrar({ token, usuario }) {
    localStorage.setItem('sessao_token', token);
    localStorage.setItem('usuario_id', usuario._id);
    localStorage.setItem('usuario_nome', usuario.nome);
  },
  limpar() {
    ['sessao_token', 'usuario_id', 'usuario_nome'].forEach((c) => { try { localStorage.removeItem(c); } catch { /* ok */ } });
  },
  get dispositivo() {
    let d = sessionStorage.getItem('dispositivo');
    if (!d) {
      const ua = navigator.userAgent;
      const tablet = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
      const tipo = tablet ? 'Tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'Celular' : 'Computador';
      d = `${tipo}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      sessionStorage.setItem('dispositivo', d);
    }
    return d;
  },
  set dispositivo(v) { sessionStorage.setItem('dispositivo', v.trim().slice(0, 40) || 'Dispositivo'); },
};

function cabecalhos(extra = {}) {
  return { Authorization: `Bearer ${Sessao.token}`, 'x-dispositivo': Sessao.dispositivo, ...extra };
}

const naTelaDeLogin = () => location.pathname.startsWith('/login');

function irParaLogin() {
  location.href = `/login.html?voltar=${encodeURIComponent(location.pathname + location.search)}`;
}

// Páginas que precisam de login chamam isto no começo
function exigirLogin() {
  if (!Sessao.token) {
    irParaLogin();
    throw new Error('Faça login para continuar');
  }
}

async function sair() {
  try { await api('POST', '/api/auth/sair'); } catch { /* mesmo offline, sai deste aparelho */ }
  Sessao.limpar();
  location.href = '/login.html';
}

async function api(metodo, url, corpo, opcoes = {}) {
  const resp = await fetch(url, {
    method: metodo,
    headers: cabecalhos(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    ...opcoes,
  });
  const dados = await resp.json().catch(() => null);
  // Sessão expirada ou encerrada em outro lugar: volta para o login
  if (resp.status === 401 && !naTelaDeLogin() && !url.startsWith('/api/auth/sair')) {
    Sessao.limpar();
    irParaLogin();
  }
  if (!resp.ok) throw new Error(dados?.erro || `Erro ${resp.status}`);
  return dados;
}

// Nome do usuário e botão "Sair" no topo das páginas
document.addEventListener('DOMContentLoaded', () => {
  const nome = document.getElementById('nome-usuario');
  if (nome) nome.textContent = Sessao.nome;
  document.getElementById('sair')?.addEventListener('click', sair);
});

// UUID que funciona também fora de HTTPS (ex.: celular acessando pelo IP da rede)
function novoId() {
  if (window.crypto?.randomUUID && window.isSecureContext) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function tempoAtras(data) {
  const s = Math.max(0, (Date.now() - new Date(data).getTime()) / 1000);
  if (s < 60) return 'agora mesmo';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return d === 1 ? 'ontem' : `há ${d} dias`;
}

function escaparHtml(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- PWA: app instalável e com cópia offline ----------
// O service worker só funciona em HTTPS ou em localhost (veja o README, seção "Instalar no celular")
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// O Chrome/Edge avisam quando o app pode ser instalado: mostramos o botão "Instalar app"
let pedidoInstalacao = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  pedidoInstalacao = e;
  const botao = document.getElementById('instalar');
  if (botao) botao.hidden = false;
});
window.addEventListener('appinstalled', () => {
  const botao = document.getElementById('instalar');
  if (botao) botao.hidden = true;
  aviso('App instalado! Procure o ícone "Leitor" na tela inicial.', 'ok');
});
document.addEventListener('click', async (e) => {
  if (e.target.closest('#instalar') && pedidoInstalacao) {
    pedidoInstalacao.prompt();
    await pedidoInstalacao.userChoice.catch(() => {});
    pedidoInstalacao = null;
  }
});

let timerAviso;
function aviso(texto, tipo = '') {
  let el = document.getElementById('aviso');
  if (!el) {
    el = document.createElement('div');
    el.id = 'aviso';
    document.body.appendChild(el);
  }
  el.textContent = texto;
  el.className = `visivel ${tipo}`;
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => { el.className = ''; }, 3500);
}
