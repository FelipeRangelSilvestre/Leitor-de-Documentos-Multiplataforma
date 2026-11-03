// Funções compartilhadas entre a biblioteca e o leitor

// Usuário escolhido fica no localStorage (vale para todas as abas).
// Nome do dispositivo fica no sessionStorage (cada aba/janela pode simular um dispositivo diferente).
const Sessao = {
  get usuario() { return localStorage.getItem('usuario_id') || ''; },
  set usuario(v) { localStorage.setItem('usuario_id', v); },
  get dispositivo() {
    let d = sessionStorage.getItem('dispositivo');
    if (!d) {
      const tipo = /Mobi|Android|iPhone/i.test(navigator.userAgent) ? 'Celular' : 'Computador';
      d = `${tipo}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      sessionStorage.setItem('dispositivo', d);
    }
    return d;
  },
  set dispositivo(v) { sessionStorage.setItem('dispositivo', v.trim().slice(0, 40) || 'Dispositivo'); },
};

function cabecalhos(extra = {}) {
  return { 'x-usuario-id': Sessao.usuario, 'x-dispositivo': Sessao.dispositivo, ...extra };
}

async function api(metodo, url, corpo, opcoes = {}) {
  const resp = await fetch(url, {
    method: metodo,
    headers: cabecalhos(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    ...opcoes,
  });
  const dados = await resp.json().catch(() => null);
  if (!resp.ok) throw new Error(dados?.erro || `Erro ${resp.status}`);
  return dados;
}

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
