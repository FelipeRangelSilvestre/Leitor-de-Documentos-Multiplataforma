// Tela do leitor: exibe o PDF, sincroniza a posição (RF01/RN01) e as anotações (RF02/RN02)

const docId = new URLSearchParams(location.search).get('doc');
if (!Sessao.usuario || !docId) location.href = '/';

const INTERVALO_ENVIO = 2000;   // envia a posição a cada 2 s (se mudou)
const INTERVALO_CONSULTA = 2500; // verifica se outro dispositivo leu mais adiante
const INTERVALO_ANOTACOES = 5000;

const el = {
  titulo: document.getElementById('titulo'),
  indicador: document.getElementById('indicador'),
  status: document.getElementById('status'),
  paginas: document.getElementById('paginas'),
  painel: document.getElementById('painel'),
  lista: document.getElementById('lista-anotacoes'),
  marcar: document.getElementById('marcar'),
  cores: document.getElementById('cores'),
  offline: document.getElementById('offline'),
  pendentes: document.getElementById('pendentes'),
};
document.getElementById('nome-dispositivo').textContent = Sessao.dispositivo;

let pdf = null;
let totalPaginas = 0;
const paginas = []; // { num, div, camada, renderizada }

// ---------- Estado da posição ----------
let posicao = { pagina: 1, scroll_y: 0 };
let alterou = false;          // mudou desde o último envio?
let ultimaInteracao = 0;      // timestamp (ms) da última interação conhecida (local ou remota)
let ignorarScrollAte = 0;     // evita que um salto automático conte como interação do usuário

// ---------- Estado das anotações ----------
const chaveAnot = `anot:${Sessao.usuario}:${docId}`;
const chavePend = `pend:${Sessao.usuario}:${docId}`;
let anotacoes = new Map(); // client_id -> anotação (visão local)
let pendentes = {};        // client_id -> anotação ainda não enviada ao servidor
let sincronizando = false;
let modoMarcar = false;
let corAtual = '#ffd54f';

const estaOffline = () => el.offline.checked || !navigator.onLine;

function status(texto, tipo = '') {
  el.status.textContent = texto;
  el.status.className = `status ${tipo}`;
}

// =============== PDF ===============
async function abrir() {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';

  const info = await api('POST', `/api/documentos/${docId}/abrir`);
  totalPaginas = info.documento.total_paginas;
  el.titulo.textContent = info.documento.titulo;
  document.title = `${info.documento.titulo} · Leitor`;

  const resp = await fetch(`/api/documentos/${docId}/arquivo`, { headers: cabecalhos() });
  if (!resp.ok) throw new Error('Não foi possível baixar o PDF');
  // isEvalSupported: false -> proteção recomendada pelo PDF.js para arquivos não confiáveis
  pdf = await pdfjsLib.getDocument({ data: await resp.arrayBuffer(), isEvalSupported: false }).promise;
  totalPaginas = pdf.numPages;

  await montarPaginas();

  if (info.posicao) {
    irPara(info.posicao.pagina, info.posicao.scroll_y);
    ultimaInteracao = info.posicao.ts;
    if (info.posicao.ts) aviso(`Continuando de onde parou: página ${info.posicao.pagina} (${info.posicao.dispositivo})`);
  }
  atualizarIndicador();

  carregarAnotacoesLocais();
  renderizarAnotacoes();
  sincronizarAnotacoes();

  el.paginas.addEventListener('scroll', aoRolar, { passive: true });
  setInterval(enviarPosicao, INTERVALO_ENVIO);
  setInterval(verificarOutroDispositivo, INTERVALO_CONSULTA);
  setInterval(sincronizarAnotacoes, INTERVALO_ANOTACOES);
  status('sincronizado', 'ok');
}

// Cria um "espaço" do tamanho certo para cada página; o desenho só acontece quando ela aparece
async function montarPaginas() {
  const largura = Math.min(el.paginas.clientWidth - 32, 860);
  const observador = new IntersectionObserver((entradas) => {
    entradas.forEach((e) => { if (e.isIntersecting) renderizar(paginas[e.target.dataset.num - 1]); });
  }, { root: el.paginas, rootMargin: '800px 0px' });

  for (let n = 1; n <= totalPaginas; n++) {
    const pagina = await pdf.getPage(n);
    const vp = pagina.getViewport({ scale: 1 });
    const escala = largura / vp.width;

    const div = document.createElement('div');
    div.className = 'pagina';
    div.dataset.num = n;
    div.style.width = `${largura}px`;
    div.style.height = `${vp.height * escala}px`;
    div.innerHTML = `<canvas></canvas><div class="camada"></div><span class="num-pagina">${n}</span>`;
    el.paginas.appendChild(div);

    const p = { num: n, div, camada: div.querySelector('.camada'), escala, pagina, renderizada: false };
    paginas.push(p);
    habilitarDesenho(p);
    observador.observe(div);
  }
}

async function renderizar(p) {
  if (!p || p.renderizada) return;
  p.renderizada = true;
  const dpr = window.devicePixelRatio || 1;
  const vp = p.pagina.getViewport({ scale: p.escala * dpr });
  const canvas = p.div.querySelector('canvas');
  canvas.width = vp.width;
  canvas.height = vp.height;
  await p.pagina.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
}

// =============== POSIÇÃO DE LEITURA (RF01 / RN01) ===============
function calcularPosicao() {
  const area = el.paginas;
  // Chegou ao fim do documento: última página, 100%
  if (area.scrollTop + area.clientHeight >= area.scrollHeight - 2) {
    return { pagina: totalPaginas, scroll_y: 1 };
  }
  const topo = area.scrollTop + 1;
  let atual = paginas[0];
  for (const p of paginas) {
    if (p.div.offsetTop <= topo) atual = p; else break;
  }
  const y = (topo - atual.div.offsetTop) / atual.div.offsetHeight;
  return { pagina: atual.num, scroll_y: Math.round(Math.min(1, Math.max(0, y)) * 1000) / 1000 };
}

function aoRolar() {
  posicao = calcularPosicao();
  atualizarIndicador();
  if (Date.now() < ignorarScrollAte) return; // foi um salto automático, não o usuário
  alterou = true;
  ultimaInteracao = Date.now();
}

function irPara(pagina, scrollY) {
  const p = paginas[Math.min(Math.max(pagina, 1), totalPaginas) - 1];
  if (!p) return;
  ignorarScrollAte = Date.now() + 500;
  el.paginas.scrollTop = p.div.offsetTop + scrollY * p.div.offsetHeight;
  posicao = { pagina: p.num, scroll_y: scrollY };
  atualizarIndicador();
}

function atualizarIndicador() {
  const pct = Math.min(100, Math.round((posicao.pagina / totalPaginas) * 100));
  el.indicador.textContent = `Página ${posicao.pagina} de ${totalPaginas} · ${pct}%`;
}

// Envia somente se mudou. Vai para o Redis (memória), não direto para o disco.
async function enviarPosicao() {
  if (!alterou || estaOffline()) return;
  alterou = false;
  try {
    const r = await api('PUT', `/api/posicao/${docId}`, { ...posicao, ts: ultimaInteracao });
    status(r.aceito ? `posição salva · pág. ${posicao.pagina}` : 'outro dispositivo é mais recente', r.aceito ? 'ok' : 'aviso');
  } catch (e) {
    alterou = true;
    status('sem conexão', 'erro');
  }
}

// RN01: se outro dispositivo interagiu DEPOIS da minha última interação, sigo a posição dele
async function verificarOutroDispositivo() {
  if (estaOffline() || alterou) return;
  try {
    const r = await api('GET', `/api/posicao/${docId}`);
    if (!r || r.dispositivo === Sessao.dispositivo || r.ts <= ultimaInteracao) return;
    ultimaInteracao = r.ts;
    const mudou = r.pagina !== posicao.pagina || Math.abs(r.scroll_y - posicao.scroll_y) > 0.01;
    if (mudou) {
      irPara(r.pagina, r.scroll_y);
      aviso(`Sincronizado com "${r.dispositivo}": página ${r.pagina}`, 'ok');
    }
  } catch { /* tenta de novo no próximo ciclo */ }
}

// Ao sair do leitor, envia a posição e pede para gravar no MongoDB na hora (?flush=1)
function salvarAoSair() {
  if (estaOffline() || !pdf) return;
  fetch(`/api/posicao/${docId}?flush=1`, {
    method: 'PUT',
    keepalive: true,
    headers: cabecalhos({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ ...posicao, ts: ultimaInteracao || Date.now() }),
  }).catch(() => {});
  alterou = false;
}
window.addEventListener('pagehide', salvarAoSair);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') salvarAoSair();
});

// =============== ANOTAÇÕES (RF02 / RN02) ===============
function lerJSON(chave, padrao) {
  try { return JSON.parse(localStorage.getItem(chave)) ?? padrao; } catch { return padrao; }
}

function carregarAnotacoesLocais() {
  anotacoes = new Map(lerJSON(chaveAnot, []).map((a) => [a.client_id, a]));
  pendentes = lerJSON(chavePend, {});
  Object.values(pendentes).forEach((a) => anotacoes.set(a.client_id, a));
}

function salvarLocal() {
  localStorage.setItem(chaveAnot, JSON.stringify([...anotacoes.values()]));
  localStorage.setItem(chavePend, JSON.stringify(pendentes));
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
    status(qtd ? `offline · ${qtd} anotação(ões) na fila` : 'offline', 'aviso');
    return;
  }
  sincronizando = true;
  const lote = Object.values(pendentes);
  try {
    const r = await api('POST', '/api/anotacoes/sync', { documento_id: docId, anotacoes: lote });
    // Remove da fila só o que foi enviado (e não foi editado de novo durante o envio)
    lote.forEach((a) => {
      if (pendentes[a.client_id]?.atualizado_em === a.atualizado_em) delete pendentes[a.client_id];
    });
    anotacoes = new Map(r.anotacoes.map((a) => [a.client_id, a]));
    Object.values(pendentes).forEach((a) => anotacoes.set(a.client_id, a));
    salvarLocal();
    renderizarAnotacoes();
    if (lote.length) {
      let msg = `${r.aplicadas} anotação(ões) sincronizada(s) com o servidor`;
      if (r.ignoradas) msg += ` · ${r.ignoradas} ignorada(s): o servidor já tinha versão igual ou mais nova`;
      aviso(msg, 'ok');
      status('anotações sincronizadas', 'ok');
    }
  } catch {
    status('sem conexão', 'erro');
  } finally {
    sincronizando = false;
  }
}

// Desenhar um retângulo sobre a página (funciona com mouse e com toque)
function habilitarDesenho(p) {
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
      abrirPainel();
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

let assinaturaLista = '';
let listaAtrasada = false;

function renderizarAnotacoes() {
  const visiveis = [...anotacoes.values()]
    .filter((a) => !a.deletado)
    .sort((a, b) => a.pagina - b.pagina || a.coords.y - b.coords.y);

  // Marcações sobre as páginas
  paginas.forEach((p) => p.camada.querySelectorAll('.marca:not(.rascunho)').forEach((m) => m.remove()));
  visiveis.forEach((a) => {
    const p = paginas[a.pagina - 1];
    if (!p) return;
    const m = document.createElement('div');
    m.className = 'marca';
    m.style.background = a.cor;
    m.title = a.texto || 'Marcação';
    m.dataset.id = a.client_id;
    posicionar(m, a.coords);
    m.addEventListener('click', () => focarItem(a.client_id));
    p.camada.appendChild(m);
  });

  // Lista lateral (não redesenha enquanto o usuário está digitando)
  const assinatura = JSON.stringify(visiveis.map((a) => [a.client_id, a.texto, a.cor, !!pendentes[a.client_id]]));
  if (assinatura === assinaturaLista) return;
  if (el.lista.contains(document.activeElement)) { listaAtrasada = true; return; }
  assinaturaLista = assinatura;
  listaAtrasada = false;

  if (!visiveis.length) {
    el.lista.innerHTML = '<p class="vazio">Nenhuma anotação. Clique em “Marcar” e arraste sobre um trecho.</p>';
    return;
  }
  el.lista.innerHTML = visiveis.map((a) => `
    <div class="item-anotacao" data-id="${a.client_id}" style="--c:${a.cor}">
      <div class="cab">
        <button class="ir" data-ir="${a.client_id}">Página ${a.pagina}</button>
        ${pendentes[a.client_id] ? '<span class="selo-pend">pendente</span>' : ''}
        <button class="apagar" data-apagar="${a.client_id}" title="Apagar">✕</button>
      </div>
      <textarea placeholder="Escreva uma nota..." rows="2">${escaparHtml(a.texto)}</textarea>
      <small>${escaparHtml(a.dispositivo || '')} · ${tempoAtras(a.atualizado_em)}</small>
    </div>`).join('');
}

function focarItem(id) {
  abrirPainel();
  const item = el.lista.querySelector(`[data-id="${id}"]`);
  if (!item) return;
  item.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  item.classList.add('destaque');
  setTimeout(() => item.classList.remove('destaque'), 1200);
}

el.lista.addEventListener('click', (e) => {
  const irId = e.target.dataset.ir;
  const apagarId = e.target.dataset.apagar;
  if (irId) {
    const a = anotacoes.get(irId);
    irPara(a.pagina, Math.max(0, a.coords.y - 0.05));
    alterou = true;
    ultimaInteracao = Date.now();
  }
  if (apagarId) registrar({ ...anotacoes.get(apagarId), deletado: true });
});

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

// =============== BOTÕES ===============
function abrirPainel() { document.body.classList.add('painel-aberto'); }

document.getElementById('painel-botao').addEventListener('click', () => {
  document.body.classList.toggle('painel-aberto');
});

el.marcar.addEventListener('click', () => {
  modoMarcar = !modoMarcar;
  document.body.classList.toggle('modo-marcar', modoMarcar);
  el.marcar.classList.toggle('ativo', modoMarcar);
  if (modoMarcar) aviso('Arraste sobre a página para marcar um trecho');
});

el.cores.addEventListener('click', (e) => {
  if (!e.target.dataset.cor) return;
  corAtual = e.target.dataset.cor;
  el.cores.querySelectorAll('button').forEach((b) => b.classList.toggle('ativa', b === e.target));
});

// RN02: ao voltar a conexão, envia o que ficou na fila
function voltouConexao() {
  if (estaOffline()) return;
  status('reconectado, sincronizando...', 'aviso');
  // Se o usuário rolou enquanto estava offline, "alterou" continua true e a posição é enviada no próximo ciclo
  sincronizarAnotacoes();
}
el.offline.addEventListener('change', () => {
  if (estaOffline()) status('offline (simulado)', 'aviso'); else voltouConexao();
});
window.addEventListener('online', voltouConexao);
window.addEventListener('offline', () => status('offline', 'aviso'));

if (window.innerWidth > 1000) abrirPainel();
abrir().catch((e) => {
  status('erro', 'erro');
  aviso(e.message, 'erro');
});
