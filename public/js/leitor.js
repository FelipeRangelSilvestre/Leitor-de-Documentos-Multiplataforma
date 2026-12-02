// Tela do leitor
//  - modo rolagem e modo livro (virar página com efeito, deslizar, setas do teclado)
//  - posição sincronizada entre aparelhos (RF01 / RN01) em tempo real (Redis Pub/Sub + SSE)
//  - destaques, notas e marcadores, inclusive offline (RF02 / RN02)
//  - temas claro/sépia/escuro, zoom (pinça, toque duplo, lupa no modo livro), barra de progresso, sumário
//  - medição do tempo de leitura para as estatísticas (coleção time series)

const docId = new URLSearchParams(location.search).get('doc');
exigirLogin();
if (!docId) location.href = '/';

const INTERVALO_ENVIO = 2000;      // envia a posição a cada 2 s (se mudou)
const INTERVALO_CONSULTA = 2500;   // consulta de reserva, se a conexão em tempo real cair
const INTERVALO_ANOTACOES = 15000; // reserva; normalmente o aviso chega pelo Pub/Sub
const INTERVALO_SESSAO = 30000;    // envia o tempo lido a cada 30 s
const TEMPO_VIRADA = 650;          // duração da animação de virar página (ms)

const $ = (id) => document.getElementById(id);
const el = {
  titulo: $('titulo'), status: $('status'), paginas: $('paginas'), areaLivro: $('area-livro'),
  moldura: $('livro-moldura'), painel: $('painel'), lista: $('lista-anotacoes'), sumario: $('lista-sumario'),
  marcadores: $('lista-marcadores'), marcar: $('marcar'), marcador: $('marcador'), cores: $('cores'),
  offline: $('offline'), pendentes: $('pendentes'), slider: $('slider'), infoPagina: $('info-pagina'),
  infoTempo: $('info-tempo'), modoRolagem: $('modo-rolagem'), modoLivro: $('modo-livro'),
  aa: $('aa'), menuTema: $('menu-tema'), zoomValor: $('zoom-valor'), folhas: $('folhas'),
  lupa: $('lupa'), lupaArea: $('lupa-area'), lupaFolha: $('lupa-folha'), lupaInfo: $('lupa-info'),
};
$('sub-dispositivo').textContent = `neste aparelho: ${Sessao.dispositivo}`;

// ---------- Preferências do aparelho (localStorage) ----------
function pref(chave, padrao) {
  try { return localStorage.getItem(`leitor:${chave}`) ?? padrao; } catch { return padrao; }
}
function salvarPref(chave, valor) {
  try { localStorage.setItem(`leitor:${chave}`, valor); } catch { /* sem armazenamento */ }
}
let modo = pref('modo', 'rolagem') === 'livro' ? 'livro' : 'rolagem';
let tema = pref('tema', 'claro');
const ZOOM_MIN = 0.6;
const ZOOM_MAX = 3;
const LARGURA_MAX_CANVAS = 2400; // limita a memória usada por página ampliada
let zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(pref('zoom', '1')) || 1));

// ---------- Documento ----------
let pdf = null;
let totalPaginas = 0;
let ritmo = 90; // segundos por página (vem das estatísticas)
const tamanhos = [];         // tamanhos[n] = { w, h } de cada página em escala 1
const cachePaginas = new Map();
const paginasRolagem = [];   // { num, div, camada, canvas, largura, renderizada }
let paginasLivro = [];
let livro = null;            // instância do PageFlip
let observador = null;

// ---------- Posição ----------
let posicao = { pagina: 1, scroll_y: 0 };
let alterou = false;
let ultimaInteracao = 0;
let ignorarAte = 0;          // ignora eventos de rolagem/virada causados pelo próprio código

// ---------- Cópias locais (leitura offline) ----------
const chaveAbrir = `abrir:${Sessao.usuario}:${docId}`;
const chavePosLocal = `posloc:${Sessao.usuario}:${docId}`;
function salvarPosicaoLocal() {
  try { localStorage.setItem(chavePosLocal, JSON.stringify({ ...posicao, ts: ultimaInteracao })); } catch { /* sem armazenamento */ }
}

// ---------- Anotações ----------
const chaveAnot = `anot:${Sessao.usuario}:${docId}`;
const chavePend = `pend:${Sessao.usuario}:${docId}`;
let anotacoes = new Map();
let pendentes = {};
let sincronizando = false;
let modoMarcar = false;
let corAtual = '#ffd54f';
let itensSumario = [];

// ---------- Tempo real ----------
let fonte = null;
let tempoRealAtivo = false;

const estaOffline = () => el.offline.checked || !navigator.onLine;

function status(texto, tipo = '') {
  el.status.textContent = texto;
  el.status.className = `status ${tipo}`;
}

// =====================================================================
// ABERTURA
// =====================================================================
async function abrir() {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  aplicarTema(tema);

  // Sem conexão? Usa a última abertura guardada neste aparelho (PWA / leitura offline)
  let info;
  let abertoOffline = false;
  try {
    info = await api('POST', `/api/documentos/${docId}/abrir`);
    try { localStorage.setItem(chaveAbrir, JSON.stringify(info)); } catch { /* sem armazenamento */ }
  } catch (e) {
    info = lerJSON(chaveAbrir, null);
    if (!info) throw new Error('Sem conexão. Abra este documento uma vez com internet para poder lê-lo offline.');
    abertoOffline = true;
  }
  el.titulo.textContent = info.documento.titulo;
  document.title = `${info.documento.titulo} · Leitor`;
  ritmo = info.ritmo_seg_por_pagina || ritmo;

  const resp = await fetch(`/api/documentos/${docId}/arquivo`, { headers: cabecalhos() });
  if (!resp.ok) {
    throw new Error(abertoOffline
      ? 'Este documento ainda não foi aberto neste aparelho com internet.'
      : 'Não foi possível baixar o PDF');
  }
  // isEvalSupported: false -> proteção recomendada pelo PDF.js para arquivos não confiáveis
  pdf = await pdfjsLib.getDocument({ data: await resp.arrayBuffer(), isEvalSupported: false }).promise;
  totalPaginas = pdf.numPages;
  for (let n = 1; n <= totalPaginas; n++) {
    const vp = (await obterPagina(n)).getViewport({ scale: 1 });
    tamanhos[n] = { w: vp.width, h: vp.height };
  }
  el.slider.max = totalPaginas;

  // RN01 também aqui: vale a posição mais recente entre a do servidor e a lida offline neste aparelho
  const remota = info.posicao;
  const local = lerJSON(chavePosLocal, null);
  if (local && (!remota || local.ts > remota.ts)) {
    posicao = { pagina: Math.min(local.pagina, totalPaginas), scroll_y: local.scroll_y || 0 };
    ultimaInteracao = local.ts;
    alterou = true; // envia ao servidor assim que houver conexão
  } else if (remota) {
    posicao = { pagina: Math.min(remota.pagina, totalPaginas), scroll_y: remota.scroll_y || 0 };
    ultimaInteracao = remota.ts;
  }
  if (abertoOffline) setTimeout(() => status('offline · cópia deste aparelho', 'aviso'), 0);

  await montarRolagem();
  await definirModo(modo, false);
  if (ultimaInteracao) aviso(`Continuando de onde parou: página ${posicao.pagina}`);

  carregarAnotacoesLocais();
  renderizarAnotacoes();
  sincronizarAnotacoes();
  carregarSumario();
  conectarTempoReal();

  setInterval(enviarPosicao, INTERVALO_ENVIO);
  setInterval(verificarOutroDispositivo, INTERVALO_CONSULTA);
  setInterval(sincronizarAnotacoes, INTERVALO_ANOTACOES);
  setInterval(contarSegundo, 1000);
  setInterval(() => enviarSessao(false), INTERVALO_SESSAO);
  contarAvanco(posicao.pagina);
}

function obterPagina(n) {
  if (!cachePaginas.has(n)) cachePaginas.set(n, pdf.getPage(n));
  return cachePaginas.get(n);
}

function criarPagina(num, largura, altura, classe) {
  const div = document.createElement('div');
  div.className = classe;
  div.dataset.num = num;
  div.style.width = `${largura}px`;
  div.style.height = `${altura}px`;
  div.innerHTML = `<canvas></canvas><div class="camada"></div><span class="num-pagina">${num}</span>`;
  const p = { num, div, camada: div.querySelector('.camada'), canvas: div.querySelector('canvas'), largura, renderizada: false };
  habilitarDesenho(p);
  return p;
}

async function desenhar(p) {
  if (!p || p.renderizada) return;
  p.renderizada = true;
  const pagina = await obterPagina(p.num);
  const pixels = Math.min(p.largura * (window.devicePixelRatio || 1), LARGURA_MAX_CANVAS);
  const vp = pagina.getViewport({ scale: pixels / tamanhos[p.num].w });
  p.canvas.width = vp.width;
  p.canvas.height = vp.height;
  await pagina.render({ canvasContext: p.canvas.getContext('2d'), viewport: vp }).promise;
}

// =====================================================================
// MODO ROLAGEM
// =====================================================================
async function montarRolagem() {
  observador?.disconnect();
  el.folhas.innerHTML = '';
  paginasRolagem.length = 0;
  const base = Math.min((el.paginas.clientWidth || window.innerWidth) - 32, 860);
  const largura = Math.round(base * zoom);

  observador = new IntersectionObserver((entradas) => {
    entradas.forEach((e) => { if (e.isIntersecting) desenhar(paginasRolagem[e.target.dataset.num - 1]); });
  }, { root: el.paginas, rootMargin: '800px 0px' });

  for (let n = 1; n <= totalPaginas; n++) {
    const p = criarPagina(n, largura, Math.round(largura * (tamanhos[n].h / tamanhos[n].w)), 'pagina');
    el.folhas.appendChild(p.div);
    paginasRolagem.push(p);
    observador.observe(p.div);
  }
  atualizarZoomUI();
  renderizarAnotacoes();
}

function calcularPosicaoRolagem() {
  const area = el.paginas;
  if (area.scrollTop + area.clientHeight >= area.scrollHeight - 2) return { pagina: totalPaginas, scroll_y: 1 };
  const topo = area.scrollTop + 1;
  let atual = paginasRolagem[0];
  for (const p of paginasRolagem) {
    if (p.div.offsetTop <= topo) atual = p; else break;
  }
  const y = (topo - atual.div.offsetTop) / atual.div.offsetHeight;
  return { pagina: atual.num, scroll_y: Math.round(Math.min(1, Math.max(0, y)) * 1000) / 1000 };
}

el.paginas.addEventListener('scroll', () => {
  if (modo !== 'rolagem') return;
  posicao = calcularPosicaoRolagem();
  atualizarIndicador();
  if (Date.now() < ignorarAte) return; // salto automático, não foi o usuário
  registrarInteracao();
}, { passive: true });

// =====================================================================
// MODO LIVRO (StPageFlip)
// =====================================================================
async function montarLivro() {
  destruirLivro();
  const host = document.createElement('div');
  host.className = 'livro';
  el.moldura.appendChild(host);

  // Página do maior tamanho que caiba na tela; duas lado a lado se houver espaço
  const proporcao = tamanhos[1].h / tamanhos[1].w;
  const larguraUtil = el.moldura.clientWidth - 16;
  const alturaUtil = el.moldura.clientHeight - 16;
  let altura = alturaUtil;
  let largura = altura / proporcao;
  const cabemDuas = largura * 2 <= larguraUtil;
  if (!cabemDuas && largura > larguraUtil) {
    largura = larguraUtil;
    altura = largura * proporcao;
  }
  largura = Math.floor(largura);
  altura = Math.floor(altura);

  paginasLivro = [];
  const elementos = [];
  for (let n = 1; n <= totalPaginas; n++) {
    const p = criarPagina(n, largura, altura, 'pagina-livro');
    paginasLivro.push(p);
    elementos.push(p.div);
  }

  livro = new St.PageFlip(host, {
    width: largura,
    height: altura,
    size: 'fixed',
    usePortrait: true,
    showCover: false,
    startPage: posicao.pagina - 1,
    flippingTime: TEMPO_VIRADA,
    maxShadowOpacity: 0.45,
    mobileScrollSupport: false,
    showPageCorners: true,
    disableFlipByClick: true, // um toque não vira a página: o toque duplo abre o zoom
  });
  livro.loadFromHTML(elementos);

  // Com disableFlipByClick o PageFlip também bloqueia as viradas pelo código (setas, deslizar)
  // no modo de uma página. Liberamos só durante essas chamadas: o toque simples continua sem virar.
  const semBloqueio = (fn) => (...args) => {
    const config = livro.getSettings();
    config.disableFlipByClick = false;
    try { return fn(...args); } finally { config.disableFlipByClick = true; }
  };
  livro.flipNext = semBloqueio(livro.flipNext.bind(livro));
  livro.flipPrev = semBloqueio(livro.flipPrev.bind(livro));
  livro.flip = semBloqueio(livro.flip.bind(livro));

  livro.on('flip', (e) => {
    const pagina = e.data + 1;
    posicao = { pagina, scroll_y: 0 };
    renderizarVizinhas(e.data);
    atualizarIndicador();
    if (Date.now() < ignorarAte) return;
    registrarInteracao();
  });
  livro.on('changeOrientation', () => renderizarVizinhas(livro.getCurrentPageIndex()));

  renderizarVizinhas(posicao.pagina - 1);
  renderizarAnotacoes();
}

function renderizarVizinhas(indice) {
  for (let i = indice - 2; i <= indice + 3; i++) desenhar(paginasLivro[i]);
}

function destruirLivro() {
  if (livro) {
    try { livro.destroy(); } catch { /* já destruído */ }
  }
  livro = null;
  paginasLivro = [];
  el.moldura.innerHTML = '';
}

async function definirModo(novo, avisar = true) {
  modo = novo;
  salvarPref('modo', modo);
  el.modoRolagem.classList.toggle('ativo', modo === 'rolagem');
  el.modoLivro.classList.toggle('ativo', modo === 'livro');
  el.modoRolagem.setAttribute('aria-pressed', modo === 'rolagem');
  el.modoLivro.setAttribute('aria-pressed', modo === 'livro');
  document.body.classList.toggle('modo-livro', modo === 'livro');
  fecharLupa();

  if (modo === 'livro') {
    el.paginas.hidden = true;
    el.areaLivro.hidden = false;
    await montarLivro();
    if (avisar) aviso('Modo livro: arraste a página ou use as setas. Toque duas vezes para ampliar.');
  } else {
    destruirLivro();
    el.areaLivro.hidden = true;
    el.paginas.hidden = false;
    if (avisar) await montarRolagem(); // a largura pode ter mudado enquanto estava no modo livro
    irPara(posicao.pagina, posicao.scroll_y);
  }
  atualizarIndicador();
}

el.modoRolagem.addEventListener('click', () => modo !== 'rolagem' && definirModo('rolagem'));
el.modoLivro.addEventListener('click', () => modo !== 'livro' && definirModo('livro'));
$('anterior').addEventListener('click', () => { livro?.flipPrev(); });
$('proxima').addEventListener('click', () => { livro?.flipNext(); });

let timerRedimensionar;
window.addEventListener('resize', () => {
  clearTimeout(timerRedimensionar);
  timerRedimensionar = setTimeout(() => {
    if (modo === 'livro') montarLivro();
    else montarRolagem().then(() => irPara(posicao.pagina, posicao.scroll_y));
  }, 300);
});

// =====================================================================
// NAVEGAÇÃO E POSIÇÃO DE LEITURA (RF01 / RN01)
// =====================================================================
function registrarInteracao() {
  alterou = true;
  ultimaInteracao = Date.now();
  atividade();
  contarAvanco(posicao.pagina);
}

// Vai para uma página. "animar" vira a folha no modo livro (quando está perto)
function irPara(pagina, scrollY = 0, { animar = false } = {}) {
  pagina = Math.min(Math.max(pagina, 1), totalPaginas);
  if (modo === 'livro' && livro) {
    const atual = livro.getCurrentPageIndex();
    ignorarAte = Date.now() + TEMPO_VIRADA + 300;
    if (animar && Math.abs(atual - (pagina - 1)) <= 2 && atual !== pagina - 1) livro.flip(pagina - 1);
    else livro.turnToPage(pagina - 1);
    renderizarVizinhas(pagina - 1);
    posicao = { pagina, scroll_y: 0 };
  } else {
    const p = paginasRolagem[pagina - 1];
    if (!p) return;
    ignorarAte = Date.now() + 500;
    el.paginas.scrollTop = p.div.offsetTop + scrollY * p.div.offsetHeight;
    posicao = { pagina, scroll_y: scrollY };
  }
  atualizarIndicador();
}

// Navegação feita pelo usuário (sumário, marcador, barra, teclado)
function navegar(pagina, scrollY = 0, animar = true) {
  irPara(pagina, scrollY, { animar });
  registrarInteracao();
}

function formatarTempo(seg) {
  if (seg < 60) return 'menos de 1 min';
  const min = Math.round(seg / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function atualizarIndicador() {
  if (!totalPaginas) return;
  const pct = Math.min(100, Math.round((posicao.pagina / totalPaginas) * 100));
  const restantes = totalPaginas - posicao.pagina;
  el.infoPagina.textContent = `Página ${posicao.pagina} de ${totalPaginas} · ${pct}%`;
  el.infoTempo.textContent = restantes > 0 ? `≈ ${formatarTempo(restantes * ritmo)} para terminar` : 'Última página';
  if (document.activeElement !== el.slider) el.slider.value = posicao.pagina;
  el.slider.style.setProperty('--pct', `${totalPaginas > 1 ? ((posicao.pagina - 1) / (totalPaginas - 1)) * 100 : 100}%`);

  const temMarcador = !!marcadorDaPagina(posicao.pagina);
  el.marcador.classList.toggle('ativo', temMarcador);
  el.marcador.setAttribute('aria-pressed', temMarcador);
  el.marcador.title = temMarcador ? 'Remover o marcador desta página' : 'Marcar esta página';

  // Capítulo atual no sumário
  let atual = -1;
  itensSumario.forEach((it, i) => { if (it.pagina && it.pagina <= posicao.pagina) atual = i; });
  el.sumario.querySelectorAll('[data-indice]').forEach((b) => b.classList.toggle('atual', Number(b.dataset.indice) === atual));
}

el.slider.addEventListener('input', () => {
  el.infoPagina.textContent = `Ir para a página ${el.slider.value} de ${totalPaginas}`;
});
el.slider.addEventListener('change', () => {
  navegar(Number(el.slider.value), 0, false);
  el.slider.blur();
});

document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const frente = ['ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && modo === 'livro');
  const tras = ['ArrowLeft', 'PageUp'].includes(e.key);
  if (!frente && !tras) return;
  e.preventDefault();
  if (modo === 'livro') {
    if (frente) livro?.flipNext(); else livro?.flipPrev();
  } else {
    navegar(posicao.pagina + (frente ? 1 : -1), 0, false);
  }
});

// Teclas de zoom: +, − e 0 (volta para 100%). Com a lupa aberta: ← → trocam a página, Esc fecha
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || e.ctrlKey || e.metaKey) return;
  const lupaAberta = !el.lupa.hidden;
  let tratado = true;
  if (lupaAberta && e.key === 'Escape') fecharLupa();
  else if (lupaAberta && (e.key === 'ArrowRight' || e.key === 'PageDown')) paginaDaLupa(+1);
  else if (lupaAberta && (e.key === 'ArrowLeft' || e.key === 'PageUp')) paginaDaLupa(-1);
  else if (e.key === '+' || e.key === '=') botaoZoom(+1);
  else if (e.key === '-') botaoZoom(-1);
  else if (e.key === '0') botaoZoom(0);
  else tratado = false;
  if (tratado) { e.preventDefault(); e.stopPropagation(); }
}, true);

// Envia só se mudou. Vai para o Redis (memória), não direto para o disco.
async function enviarPosicao() {
  if (!alterou) return;
  salvarPosicaoLocal();
  if (estaOffline()) return;
  alterou = false;
  try {
    const r = await api('PUT', `/api/posicao/${docId}`, { ...posicao, ts: ultimaInteracao });
    status(r.aceito ? `salvo · pág. ${posicao.pagina}` : 'outro aparelho é mais recente', r.aceito ? 'ok' : 'aviso');
  } catch {
    alterou = true;
    status('sem conexão', 'erro');
  }
}

// RN01: se outro aparelho interagiu DEPOIS da minha última interação, sigo a posição dele
function aplicarPosicaoRemota(r) {
  if (!r || estaOffline() || alterou || r.dispositivo === Sessao.dispositivo || r.ts <= ultimaInteracao) return;
  ultimaInteracao = r.ts;
  const mudou = r.pagina !== posicao.pagina || (modo === 'rolagem' && Math.abs(r.scroll_y - posicao.scroll_y) > 0.01);
  if (mudou) {
    irPara(r.pagina, r.scroll_y, { animar: true });
    contarAvanco(r.pagina, true);
    aviso(`Sincronizado com "${r.dispositivo}": página ${r.pagina}`, 'ok');
  }
}

// Reserva: só consulta se a conexão em tempo real não estiver ativa
async function verificarOutroDispositivo() {
  if (tempoRealAtivo || estaOffline() || alterou) return;
  try {
    aplicarPosicaoRemota(await api('GET', `/api/posicao/${docId}`));
  } catch { /* tenta no próximo ciclo */ }
}

// Ao sair do leitor, envia a posição e o tempo lido, e grava no MongoDB na hora (?flush=1)
function salvarAoSair() {
  enviarSessao(true);
  if (pdf && ultimaInteracao) salvarPosicaoLocal();
  if (estaOffline() || !pdf) return;
  fetch(`/api/posicao/${docId}?flush=1`, {
    method: 'PUT',
    keepalive: true,
    headers: cabecalhos({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ ...posicao, ts: ultimaInteracao || Date.now() }),
  }).catch(() => {});
  alterou = false;
}
window.addEventListener('pagehide', () => { salvarAoSair(); fonte?.close(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') salvarAoSair();
});

// =====================================================================
// TEMPO REAL: Redis Pub/Sub -> SSE
// =====================================================================
function conectarTempoReal() {
  if (!window.EventSource) return;
  fonte = new EventSource(`/api/eventos/${docId}?t=${encodeURIComponent(Sessao.token)}`);
  fonte.onopen = () => {
    tempoRealAtivo = true;
    if (!estaOffline()) status('tempo real', 'ok');
  };
  fonte.onerror = () => { tempoRealAtivo = false; };
  fonte.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.tipo === 'posicao') aplicarPosicaoRemota(msg);
    if (msg.tipo === 'anotacoes' && msg.dispositivo !== Sessao.dispositivo && !estaOffline()) sincronizarAnotacoes();
  };
}

// =====================================================================
// TEMPO DE LEITURA (estatísticas, coleção time series)
// =====================================================================
let ultimaAtividade = Date.now();
let segundosAtivos = 0;
let paginasAvancadas = 0;
let maiorPagina = 0;

function atividade() { ultimaAtividade = Date.now(); }
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => document.addEventListener(ev, atividade, { passive: true }));

// Conta só o tempo com a aba visível e alguma interação no último minuto
function contarSegundo() {
  if (document.visibilityState === 'visible' && Date.now() - ultimaAtividade < 60_000) segundosAtivos++;
}

// Páginas avançadas de verdade (saltos grandes pelo sumário ou pela barra não contam)
function contarAvanco(pagina, semContar = false) {
  const salto = pagina - maiorPagina;
  if (maiorPagina && !semContar && salto >= 1 && salto <= 3) paginasAvancadas += salto;
  if (pagina > maiorPagina || salto < -3 || semContar) maiorPagina = pagina;
}

function enviarSessao(aoSair) {
  if (segundosAtivos < 1 || estaOffline()) return;
  const corpo = { documento_id: docId, segundos: Math.min(300, segundosAtivos), paginas: Math.min(100, paginasAvancadas) };
  segundosAtivos = 0;
  paginasAvancadas = 0;
  fetch('/api/estatisticas/sessao', {
    method: 'POST',
    keepalive: aoSair,
    headers: cabecalhos({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(corpo),
  }).catch(() => {
    if (!aoSair) { segundosAtivos += corpo.segundos; paginasAvancadas += corpo.paginas; }
  });
}

// =====================================================================
// TEMA E ZOOM
// =====================================================================
function aplicarTema(novo) {
  tema = ['claro', 'sepia', 'escuro'].includes(novo) ? novo : 'claro';
  salvarPref('tema', tema);
  document.body.classList.remove('tema-claro', 'tema-sepia', 'tema-escuro');
  document.body.classList.add(`tema-${tema}`);
  el.menuTema.querySelectorAll('[data-tema]').forEach((b) => b.classList.toggle('ativo', b.dataset.tema === tema));
}

el.aa.addEventListener('click', (e) => {
  e.stopPropagation();
  el.menuTema.hidden = !el.menuTema.hidden;
  el.aa.setAttribute('aria-expanded', !el.menuTema.hidden);
});
document.addEventListener('click', (e) => {
  if (!el.menuTema.hidden && !el.menuTema.contains(e.target)) {
    el.menuTema.hidden = true;
    el.aa.setAttribute('aria-expanded', 'false');
  }
});
el.menuTema.addEventListener('click', (e) => {
  if (e.target.dataset.tema) aplicarTema(e.target.dataset.tema);
});

// =====================================================================
// ZOOM: pinça (dois dedos), toque duplo, Ctrl + rodinha, teclas e botões
//  - modo rolagem: as páginas crescem e dá para arrastar para os lados
//  - modo livro: abre a "lupa", a página ampliada com rolagem própria
// =====================================================================
const distanciaDedos = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
const meioDedos = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
const limitar = (v, min, max) => Math.min(max, Math.max(min, v));

// Detecta toque duplo (dois toques rápidos no mesmo lugar, sem arrastar)
function detectorToqueDuplo(aoToqueDuplo) {
  let inicio = null;
  let anterior = null;
  return {
    comecou(e) {
      inicio = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
    },
    terminou(e) {
      if (!inicio || e.touches.length || e.changedTouches.length !== 1 || modoMarcar) { inicio = null; return; }
      const f = e.changedTouches[0];
      const foiToque = Math.hypot(f.clientX - inicio.x, f.clientY - inicio.y) < 12 && Date.now() - inicio.t < 300;
      inicio = null;
      if (!foiToque) { anterior = null; return; }
      if (anterior && Date.now() - anterior.t < 320 && Math.hypot(f.clientX - anterior.x, f.clientY - anterior.y) < 40) {
        anterior = null;
        ignorarDblclickAte = Date.now() + 600; // o navegador também pode disparar "dblclick"
        aoToqueDuplo(f.clientX, f.clientY);
      } else {
        anterior = { x: f.clientX, y: f.clientY, t: Date.now() };
      }
    },
  };
}
let ignorarDblclickAte = 0;

// Liga o zoom numa área com rolagem. Durante o gesto aplica só uma escala visual (rápida);
// ao soltar, redesenha as páginas no tamanho novo, mantendo o mesmo ponto sob os dedos.
function zoomNaArea(area, conteudo, { atual, minimo, maximo, alvoDuplo, aplicar }) {
  let gesto = null;
  let roda = null;

  function iniciar(xTela, yTela) {
    const r = area.getBoundingClientRect();
    const foco = { x: xTela - r.left, y: yTela - r.top };
    const sx = area.scrollLeft + foco.x;
    const sy = area.scrollTop + foco.y;
    conteudo.style.transformOrigin = `${sx - conteudo.offsetLeft}px ${sy - conteudo.offsetTop}px`;
    return { foco, fx: sx / area.scrollWidth, fy: sy / area.scrollHeight, n0: atual(), s: 1 };
  }
  function previa(g, s) {
    g.s = limitar(s, minimo / g.n0, maximo / g.n0);
    conteudo.style.transform = `scale(${g.s})`;
  }
  async function concluir(g) {
    const novo = Math.round(g.n0 * g.s * 100) / 100;
    if (Math.abs(novo - g.n0) < 0.01) { conteudo.style.transform = ''; return; }
    await aplicar(novo);
    conteudo.style.transform = '';
    ignorarAte = Date.now() + 500; // não conta como interação de leitura
    area.scrollLeft = g.fx * area.scrollWidth - g.foco.x;
    area.scrollTop = g.fy * area.scrollHeight - g.foco.y;
  }
  function zoomEm(xTela, yTela, novo) {
    const g = iniciar(xTela, yTela);
    previa(g, novo / g.n0);
    return concluir(g);
  }

  const toqueDuplo = detectorToqueDuplo((x, y) => zoomEm(x, y, alvoDuplo(atual())));
  area.addEventListener('touchstart', (e) => {
    toqueDuplo.comecou(e);
    if (e.touches.length === 2 && !modoMarcar) {
      const m = meioDedos(e.touches);
      gesto = { ...iniciar(m.x, m.y), d0: distanciaDedos(e.touches) };
    }
  }, { passive: true });
  area.addEventListener('touchmove', (e) => {
    if (!gesto || e.touches.length !== 2) return;
    e.preventDefault(); // a pinça é nossa: o navegador não amplia a tela inteira
    previa(gesto, distanciaDedos(e.touches) / gesto.d0);
  }, { passive: false });
  const soltar = (e) => {
    if (gesto && e.touches.length < 2) {
      const g = gesto;
      gesto = null;
      concluir(g);
      return;
    }
    toqueDuplo.terminou(e);
  };
  area.addEventListener('touchend', soltar);
  area.addEventListener('touchcancel', soltar);
  area.addEventListener('dblclick', (e) => {
    if (modoMarcar || Date.now() < ignorarDblclickAte) return;
    e.preventDefault();
    zoomEm(e.clientX, e.clientY, alvoDuplo(atual()));
  });
  // Ctrl + rodinha (e a pinça do touchpad do notebook, que o navegador envia assim)
  area.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (!roda) roda = iniciar(e.clientX, e.clientY);
    previa(roda, roda.s * Math.exp(-e.deltaY * 0.01));
    clearTimeout(roda.timer);
    roda.timer = setTimeout(() => { const g = roda; roda = null; concluir(g); }, 250);
  }, { passive: false });

  return {
    zoomPara(novo) {
      const r = area.getBoundingClientRect();
      return zoomEm(r.left + r.width / 2, r.top + Math.min(r.height / 2, 200), limitar(novo, minimo, maximo));
    },
  };
}

// ---------- Modo rolagem ----------
const zoomRolagem = zoomNaArea(el.paginas, el.folhas, {
  atual: () => zoom,
  minimo: ZOOM_MIN,
  maximo: ZOOM_MAX,
  alvoDuplo: (n) => (n < 1.5 ? 2 : 1),
  aplicar: async (novo) => {
    zoom = novo;
    salvarPref('zoom', zoom);
    await montarRolagem();
  },
});

// ---------- Modo livro: lupa ----------
const lupa = { pagina: 1, nivel: 2, desenho: 0 };

async function desenharLupa() {
  const n = lupa.pagina;
  const largura = Math.round(Math.max(200, el.lupaArea.clientWidth - 32) * lupa.nivel);
  const altura = Math.round(largura * (tamanhos[n].h / tamanhos[n].w));
  el.lupaFolha.style.width = `${largura}px`;
  el.lupaFolha.style.height = `${altura}px`;
  el.lupaInfo.textContent = `Página ${n} de ${totalPaginas} · ${Math.round(lupa.nivel * 100)}%`;
  atualizarZoomUI();
  renderizarAnotacoes();

  // Desenha numa tela auxiliar e copia no fim: a página não pisca enquanto amplia
  const meuDesenho = ++lupa.desenho;
  const pagina = await obterPagina(n);
  const pixels = Math.min(largura * (window.devicePixelRatio || 1), LARGURA_MAX_CANVAS * 1.5);
  const vp = pagina.getViewport({ scale: pixels / tamanhos[n].w });
  const auxiliar = document.createElement('canvas');
  auxiliar.width = vp.width;
  auxiliar.height = vp.height;
  await pagina.render({ canvasContext: auxiliar.getContext('2d'), viewport: vp }).promise;
  if (meuDesenho !== lupa.desenho) return; // já pediram outro zoom/página
  const canvas = el.lupaFolha.querySelector('canvas');
  canvas.width = auxiliar.width;
  canvas.height = auxiliar.height;
  canvas.getContext('2d').drawImage(auxiliar, 0, 0);
}

const zoomLupa = zoomNaArea(el.lupaArea, el.lupaFolha, {
  atual: () => lupa.nivel,
  minimo: 1,
  maximo: 4,
  alvoDuplo: (n) => (n < 1.5 ? 2 : 1),
  aplicar: async (novo) => {
    lupa.nivel = novo;
    await desenharLupa();
  },
});

function abrirLupa(pagina = posicao.pagina, nivel = 2) {
  lupa.pagina = limitar(pagina, 1, totalPaginas);
  lupa.nivel = nivel;
  el.lupa.hidden = false;
  desenharLupa();
  el.lupaArea.scrollTop = 0;
  el.lupaArea.scrollLeft = (el.lupaArea.scrollWidth - el.lupaArea.clientWidth) / 2;
}

function fecharLupa() {
  if (el.lupa.hidden) return;
  el.lupa.hidden = true;
  atualizarZoomUI();
}

function paginaDaLupa(delta) {
  const nova = limitar(lupa.pagina + delta, 1, totalPaginas);
  if (nova === lupa.pagina) return;
  lupa.pagina = nova;
  el.lupaArea.scrollTop = 0;
  desenharLupa();
  navegar(nova, 0, false); // o livro acompanha: ao fechar, você está na mesma página
}

$('lupa-fechar').addEventListener('click', fecharLupa);
$('lupa-anterior').addEventListener('click', () => paginaDaLupa(-1));
$('lupa-proxima').addEventListener('click', () => paginaDaLupa(+1));

// No livro, a pinça ou o toque duplo abrem a lupa na página tocada.
// (Capturados antes do PageFlip, para a pinça não virar a página.)
const paginaSobODedo = (x, y) => {
  const alvo = document.elementFromPoint(x, y)?.closest('.pagina-livro');
  return alvo ? Number(alvo.dataset.num) : posicao.pagina;
};
const toqueDuploLivro = detectorToqueDuplo((x, y) => abrirLupa(paginaSobODedo(x, y)));
el.areaLivro.addEventListener('touchstart', (e) => {
  toqueDuploLivro.comecou(e);
  if (e.touches.length >= 2) {
    e.stopPropagation();
    if (el.lupa.hidden && !modoMarcar) {
      const m = meioDedos(e.touches);
      abrirLupa(paginaSobODedo(m.x, m.y));
    }
  }
}, { capture: true, passive: true });
el.areaLivro.addEventListener('touchmove', (e) => {
  if (e.touches.length >= 2 || !el.lupa.hidden) e.stopPropagation();
}, { capture: true, passive: true });
el.areaLivro.addEventListener('touchend', (e) => toqueDuploLivro.terminou(e), { capture: true });
el.areaLivro.addEventListener('dblclick', (e) => {
  if (!modoMarcar && Date.now() >= ignorarDblclickAte) abrirLupa(paginaSobODedo(e.clientX, e.clientY));
});
el.areaLivro.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  if (e.deltaY < 0 && el.lupa.hidden) abrirLupa(paginaSobODedo(e.clientX, e.clientY));
}, { passive: false });

// ---------- Botões − 100% + e teclas ----------
function botaoZoom(direcao) {
  if (modo === 'livro') {
    if (el.lupa.hidden) { if (direcao > 0) abrirLupa(posicao.pagina, 2); return; }
    if (direcao === 0 || (direcao < 0 && lupa.nivel <= 1)) { fecharLupa(); return; }
    zoomLupa.zoomPara(lupa.nivel + direcao * 0.5);
  } else {
    zoomRolagem.zoomPara(direcao === 0 ? 1 : Math.round((zoom + direcao * 0.2) * 10) / 10);
  }
}

function atualizarZoomUI() {
  const lupaAberta = !el.lupa.hidden;
  const nivel = modo === 'livro' ? (lupaAberta ? lupa.nivel : 1) : zoom;
  el.zoomValor.textContent = `${Math.round(nivel * 100)}%`;
  $('zoom-menos').disabled = modo === 'livro' ? !lupaAberta : zoom <= ZOOM_MIN;
  $('zoom-mais').disabled = modo === 'livro' ? lupaAberta && lupa.nivel >= 4 : zoom >= ZOOM_MAX;
}

$('zoom-menos').addEventListener('click', () => botaoZoom(-1));
$('zoom-mais').addEventListener('click', () => botaoZoom(+1));
$('zoom-valor').addEventListener('click', () => botaoZoom(0));
window.addEventListener('resize', () => { if (!el.lupa.hidden) desenharLupa(); });

// =====================================================================
// SUMÁRIO DO PDF
// =====================================================================
async function carregarSumario() {
  itensSumario = [];
  const outline = await pdf.getOutline().catch(() => null);
  async function percorrer(lista, nivel) {
    for (const item of lista) {
      let pagina = null;
      try {
        let destino = item.dest;
        if (typeof destino === 'string') destino = await pdf.getDestination(destino);
        if (Array.isArray(destino) && destino[0] != null) {
          pagina = (typeof destino[0] === 'object' ? await pdf.getPageIndex(destino[0]) : destino[0]) + 1;
        }
      } catch { /* destino inválido */ }
      itensSumario.push({ titulo: item.title, pagina, nivel });
      if (item.items?.length && nivel < 2) await percorrer(item.items, nivel + 1);
    }
  }
  if (outline?.length) await percorrer(outline, 0);

  if (!itensSumario.length) {
    el.sumario.innerHTML = '<p class="vazio">Este PDF não tem sumário. Use a barra de progresso ou os marcadores para navegar.</p>';
    return;
  }
  el.sumario.innerHTML = itensSumario.map((it, i) => `
    <button class="item-sumario" data-indice="${i}" style="--nivel:${it.nivel}" ${it.pagina ? '' : 'disabled'}>
      <span>${escaparHtml(it.titulo)}</span><small>${it.pagina ?? ''}</small>
    </button>`).join('');
  atualizarIndicador();
}

el.sumario.addEventListener('click', (e) => {
  const b = e.target.closest('[data-indice]');
  const it = b && itensSumario[Number(b.dataset.indice)];
  if (it?.pagina) navegar(it.pagina, 0, true);
});

// =====================================================================
// ANOTAÇÕES E MARCADORES (RF02 / RN02)
// =====================================================================
function lerJSON(chave, padrao) {
  try { return JSON.parse(localStorage.getItem(chave)) ?? padrao; } catch { return padrao; }
}

function carregarAnotacoesLocais() {
  anotacoes = new Map(lerJSON(chaveAnot, []).map((a) => [a.client_id, a]));
  pendentes = lerJSON(chavePend, {});
  Object.values(pendentes).forEach((a) => anotacoes.set(a.client_id, a));
}

function salvarLocal() {
  try {
    localStorage.setItem(chaveAnot, JSON.stringify([...anotacoes.values()]));
    localStorage.setItem(chavePend, JSON.stringify(pendentes));
  } catch { /* sem armazenamento: a fila fica só na memória */ }
  const qtd = Object.keys(pendentes).length;
  el.pendentes.hidden = qtd === 0;
  el.pendentes.textContent = qtd;
}

// Toda criação/edição/exclusão passa por aqui: grava local primeiro, depois tenta enviar
function registrar(anotacao) {
  const a = { ...anotacao, atualizado_em: Date.now(), dispositivo: Sessao.dispositivo };
  anotacoes.set(a.client_id, a);
  pendentes[a.client_id] = a;
  salvarLocal();
  renderizarAnotacoes();
  sincronizarAnotacoes();
  return a;
}

async function sincronizarAnotacoes() {
  salvarLocal();
  if (sincronizando) return;
  if (estaOffline()) {
    const qtd = Object.keys(pendentes).length;
    status(qtd ? `offline · ${qtd} na fila` : 'offline', 'aviso');
    return;
  }
  sincronizando = true;
  const lote = Object.values(pendentes);
  try {
    const r = await api('POST', '/api/anotacoes/sync', { documento_id: docId, anotacoes: lote });
    lote.forEach((a) => {
      if (pendentes[a.client_id]?.atualizado_em === a.atualizado_em) delete pendentes[a.client_id];
    });
    anotacoes = new Map(r.anotacoes.map((a) => [a.client_id, a]));
    Object.values(pendentes).forEach((a) => anotacoes.set(a.client_id, a));
    salvarLocal();
    renderizarAnotacoes();
    if (lote.length) {
      let msg = `${r.aplicadas} alteração(ões) sincronizada(s) com o servidor`;
      if (r.ignoradas) msg += ` · ${r.ignoradas} ignorada(s): o servidor já tinha versão igual ou mais nova`;
      aviso(msg, 'ok');
      status(tempoRealAtivo ? 'tempo real' : 'sincronizado', 'ok');
    }
  } catch {
    status('sem conexão', 'erro');
  } finally {
    sincronizando = false;
  }
}

const visiveis = () => [...anotacoes.values()].filter((a) => !a.deletado);
const marcadorDaPagina = (pagina) => visiveis().find((a) => a.tipo === 'marcador' && a.pagina === pagina);

el.marcador.addEventListener('click', () => {
  const existente = marcadorDaPagina(posicao.pagina);
  if (existente) {
    registrar({ ...existente, deletado: true });
    aviso(`Marcador removido da página ${posicao.pagina}`);
  } else {
    registrar({
      client_id: novoId(), tipo: 'marcador', pagina: posicao.pagina, cor: '#e53935', texto: '', deletado: false,
      coords: { x: 0, y: 0, largura: 0, altura: 0 }, criado_em: Date.now(),
    });
    aviso(`Página ${posicao.pagina} marcada`, 'ok');
  }
  atualizarIndicador();
});

// Desenhar um retângulo sobre a página (mouse e toque), nos dois modos
function habilitarDesenho(p) {
  // No modo livro, impede que o arraste para destacar vire a página
  ['mousedown', 'touchstart'].forEach((ev) => p.camada.addEventListener(ev, (e) => {
    if (modoMarcar) e.stopPropagation();
  }));

  p.camada.addEventListener('pointerdown', (e) => {
    if (!modoMarcar || e.target !== p.camada) return;
    e.preventDefault();
    const caixa = p.camada.getBoundingClientRect();
    const rel = (ev) => ({
      x: Math.min(1, Math.max(0, (ev.clientX - caixa.left) / caixa.width)),
      y: Math.min(1, Math.max(0, (ev.clientY - caixa.top) / caixa.height)),
    });
    const ini = rel(e);
    let ret = { x: ini.x, y: ini.y, largura: 0, altura: 0 };
    const rascunho = document.createElement('div');
    rascunho.className = 'marca rascunho';
    rascunho.style.background = corAtual;
    p.camada.appendChild(rascunho);
    p.camada.setPointerCapture(e.pointerId);

    const mover = (ev) => {
      const fim = rel(ev);
      ret = {
        x: Math.min(ini.x, fim.x), y: Math.min(ini.y, fim.y),
        largura: Math.abs(fim.x - ini.x), altura: Math.abs(fim.y - ini.y),
      };
      posicionar(rascunho, ret);
    };
    const soltar = () => {
      p.camada.removeEventListener('pointermove', mover);
      rascunho.remove();
      if (ret.largura < 0.01 || ret.altura < 0.005) return;
      const arred = (v) => Math.round(v * 10000) / 10000;
      const nova = registrar({
        client_id: novoId(), tipo: 'highlight', pagina: p.num, cor: corAtual, texto: '', deletado: false,
        coords: { x: arred(ret.x), y: arred(ret.y), largura: arred(ret.largura), altura: arred(ret.altura) },
        criado_em: Date.now(),
      });
      abrirPainel('anotacoes');
      setTimeout(() => el.lista.querySelector(`[data-id="${nova.client_id}"] textarea`)?.focus(), 50);
    };
    p.camada.addEventListener('pointermove', mover);
    p.camada.addEventListener('pointerup', soltar, { once: true });
    p.camada.addEventListener('pointercancel', soltar, { once: true });
  });
}

function posicionar(div, c) {
  div.style.left = `${c.x * 100}%`;
  div.style.top = `${c.y * 100}%`;
  div.style.width = `${c.largura * 100}%`;
  div.style.height = `${c.altura * 100}%`;
}

function desenharMarcas(camada, num, destaques, marcadores) {
  camada.querySelectorAll('.marca:not(.rascunho), .fita').forEach((m) => m.remove());
  for (const a of destaques) {
    if (a.pagina !== num) continue;
    const m = document.createElement('div');
    m.className = 'marca';
    m.style.background = a.cor;
    m.title = a.texto || 'Destaque';
    m.dataset.id = a.client_id;
    posicionar(m, a.coords);
    m.addEventListener('click', () => focarItem(a.client_id));
    camada.appendChild(m);
  }
  if (marcadores.some((m) => m.pagina === num)) {
    const fita = document.createElement('div');
    fita.className = 'fita';
    fita.title = 'Página marcada';
    camada.appendChild(fita);
  }
}

let assinaturaListas = '';
let listaAtrasada = false;

function renderizarAnotacoes() {
  const todas = visiveis().sort((a, b) => a.pagina - b.pagina || a.coords.y - b.coords.y);
  const destaques = todas.filter((a) => a.tipo !== 'marcador');
  const marcadores = todas.filter((a) => a.tipo === 'marcador');

  // Sobre as páginas (nos dois modos e na lupa)
  for (const p of [...paginasRolagem, ...paginasLivro]) desenharMarcas(p.camada, p.num, destaques, marcadores);
  if (!el.lupa.hidden) desenharMarcas(el.lupaFolha.querySelector('.camada'), lupa.pagina, destaques, marcadores);
  atualizarIndicador();

  // Listas do painel (não redesenha enquanto o usuário está digitando)
  const assinatura = JSON.stringify(todas.map((a) => [a.client_id, a.texto, a.cor, a.tipo, !!pendentes[a.client_id]]));
  if (assinatura === assinaturaListas) return;
  if (el.lista.contains(document.activeElement)) { listaAtrasada = true; return; }
  assinaturaListas = assinatura;
  listaAtrasada = false;

  el.lista.innerHTML = destaques.length ? destaques.map((a) => `
    <div class="item-anotacao" data-id="${a.client_id}" style="--c:${a.cor}">
      <div class="cab">
        <button class="ir" data-ir="${a.client_id}">Página ${a.pagina}</button>
        ${pendentes[a.client_id] ? '<span class="selo-pend">pendente</span>' : ''}
        <button class="apagar" data-apagar="${a.client_id}" title="Apagar" aria-label="Apagar">✕</button>
      </div>
      <textarea placeholder="Escreva uma nota..." rows="2">${escaparHtml(a.texto)}</textarea>
      <small>${escaparHtml(a.dispositivo || '')} · ${tempoAtras(a.atualizado_em)}</small>
    </div>`).join('')
    : '<p class="vazio">Nenhum destaque. Clique em “Destacar” e arraste sobre um trecho.</p>';

  el.marcadores.innerHTML = marcadores.length ? marcadores.map((a) => `
    <div class="item-marcador" data-id="${a.client_id}">
      <button class="ir" data-ir="${a.client_id}">🔖 Página ${a.pagina}</button>
      <small>${escaparHtml(a.dispositivo || '')} · ${tempoAtras(a.atualizado_em)}${pendentes[a.client_id] ? ' · pendente' : ''}</small>
      <button class="apagar" data-apagar="${a.client_id}" title="Remover marcador" aria-label="Remover marcador">✕</button>
    </div>`).join('')
    : '<p class="vazio">Nenhum marcador. Toque em 🔖 para marcar a página atual.</p>';
}

function focarItem(id) {
  abrirPainel('anotacoes');
  const item = el.lista.querySelector(`[data-id="${id}"]`);
  if (!item) return;
  item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  item.classList.add('destaque');
  setTimeout(() => item.classList.remove('destaque'), 1200);
}

function cliqueNaLista(e) {
  const irId = e.target.closest('[data-ir]')?.dataset.ir;
  const apagarId = e.target.closest('[data-apagar]')?.dataset.apagar;
  if (irId) {
    const a = anotacoes.get(irId);
    navegar(a.pagina, a.tipo === 'marcador' ? 0 : Math.max(0, a.coords.y - 0.05), true);
  }
  if (apagarId) registrar({ ...anotacoes.get(apagarId), deletado: true });
}
el.lista.addEventListener('click', cliqueNaLista);
el.marcadores.addEventListener('click', cliqueNaLista);

// Salva o texto da nota quando o campo perde o foco
el.lista.addEventListener('focusout', (e) => {
  if (e.target.tagName === 'TEXTAREA') {
    const id = e.target.closest('.item-anotacao').dataset.id;
    const a = anotacoes.get(id);
    if (a && a.texto !== e.target.value) {
      registrar({ ...a, texto: e.target.value.slice(0, 5000), tipo: e.target.value ? 'nota' : 'highlight' });
    }
  }
  setTimeout(() => { if (listaAtrasada) renderizarAnotacoes(); }, 0);
});

// =====================================================================
// PAINEL E BOTÕES
// =====================================================================
function abrirPainel(aba) {
  document.body.classList.add('painel-aberto');
  if (aba) trocarAba(aba);
}

function trocarAba(aba) {
  el.painel.querySelectorAll('[data-aba]').forEach((b) => {
    b.classList.toggle('ativa', b.dataset.aba === aba);
    b.setAttribute('aria-selected', b.dataset.aba === aba);
  });
  ['anotacoes', 'sumario', 'marcadores'].forEach((a) => { $(`aba-${a}`).hidden = a !== aba; });
}
el.painel.querySelector('.abas').addEventListener('click', (e) => {
  if (e.target.dataset.aba) trocarAba(e.target.dataset.aba);
});

$('painel-botao').addEventListener('click', () => {
  document.body.classList.toggle('painel-aberto');
  if (modo === 'livro') setTimeout(montarLivro, 50); // a área do livro mudou de tamanho
});

el.marcar.addEventListener('click', () => {
  modoMarcar = !modoMarcar;
  document.body.classList.toggle('modo-marcar', modoMarcar);
  el.marcar.classList.toggle('ativo', modoMarcar);
  if (modoMarcar) aviso('Arraste sobre a página para destacar um trecho');
});

el.cores.addEventListener('click', (e) => {
  if (!e.target.dataset.cor) return;
  corAtual = e.target.dataset.cor;
  el.cores.querySelectorAll('button').forEach((b) => b.classList.toggle('ativa', b === e.target));
});

// RN02: ao voltar a conexão, envia o que ficou na fila e confere a posição
function voltouConexao() {
  if (estaOffline()) return;
  status('reconectado, sincronizando...', 'aviso');
  sincronizarAnotacoes();
  api('GET', `/api/posicao/${docId}`).then(aplicarPosicaoRemota).catch(() => {});
}
el.offline.addEventListener('change', () => {
  if (estaOffline()) status('offline (simulado)', 'aviso'); else voltouConexao();
});
window.addEventListener('online', voltouConexao);
window.addEventListener('offline', () => status('offline', 'aviso'));

if (window.innerWidth > 1100) document.body.classList.add('painel-aberto');
abrir().catch((e) => {
  status('erro', 'erro');
  aviso(e.message, 'erro');
});
