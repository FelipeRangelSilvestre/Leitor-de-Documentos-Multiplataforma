// Tela da biblioteca (RF03 + RN03): capas, busca e filtros
exigirLogin();

const el = {
  dispositivo: document.getElementById('dispositivo'),
  lista: document.getElementById('lista'),
  vazio: document.getElementById('vazio'),
  arquivo: document.getElementById('arquivo'),
  busca: document.getElementById('busca'),
  chips: document.getElementById('chips'),
};

let itens = [];
let filtro = 'todos';
const capasEmGeracao = new Set();

// Situação de leitura (RN03: o percentual vem calculado pelo MongoDB)
function situacao(d) {
  if (d.percentual >= 100) return 'concluido';
  if (!d.ultimo_ts) return 'nao-iniciado';
  return 'lendo';
}
const ROTULOS = { lendo: 'Lendo', 'nao-iniciado': 'Novo', concluido: 'Concluído' };

async function carregarBiblioteca() {
  itens = await api('GET', '/api/biblioteca');
  desenhar();
  gerarCapasPendentes();
}

function desenhar() {
  const termo = el.busca.value.trim().toLowerCase();
  const contagem = { todos: itens.length, lendo: 0, 'nao-iniciado': 0, concluido: 0 };
  itens.forEach((d) => { contagem[situacao(d)]++; });
  el.chips.querySelectorAll('[data-filtro]').forEach((c) => {
    c.classList.toggle('ativo', c.dataset.filtro === filtro);
    c.querySelector('small').textContent = contagem[c.dataset.filtro];
  });

  const visiveis = itens.filter((d) => (filtro === 'todos' || situacao(d) === filtro)
    && (!termo || d.titulo.toLowerCase().includes(termo)));

  el.vazio.hidden = visiveis.length > 0;
  el.vazio.textContent = itens.length ? 'Nenhum documento com esse filtro.' : 'Nenhum documento ainda. Envie um PDF para começar.';
  el.lista.innerHTML = visiveis.map((d) => {
    const s = situacao(d);
    const url = `/leitor.html?doc=${d.documento_id}`;
    // O título fica por baixo da imagem: se a capa não carregar (ex.: offline), ele aparece
    const capa = `<span class="titulo-capa">${escaparHtml(d.titulo)}</span>${d.capa_id
      ? `<img src="/api/documentos/${d.documento_id}/capa?t=${encodeURIComponent(Sessao.token)}&v=${d.capa_id}" alt="" loading="lazy" onerror="this.remove()">`
      : ''}`;
    return `
    <article class="livro-card" data-id="${d.documento_id}">
      <a class="capa" href="${url}" style="--matiz:${matiz(d.titulo)}" aria-label="Abrir ${escaparHtml(d.titulo)}">
        ${capa}
        ${s !== 'lendo' ? `<span class="faixa-status">${ROTULOS[s]}</span>` : ''}
      </a>
      <div class="progresso" title="${d.percentual}% lido"><div style="width:${d.percentual}%"></div></div>
      <h2><a href="${url}">${escaparHtml(d.titulo)}</a></h2>
      <p class="meta"><strong>${d.percentual}%</strong> · pág. ${d.pagina_atual} de ${d.total_paginas}<br>
        ${tempoAtras(d.ultimo_acesso)}${d.dispositivo ? ` · ${escaparHtml(d.dispositivo)}` : ''}</p>
      <button class="remover" data-remover="${d.documento_id}">Remover</button>
    </article>`;
  }).join('');
}

// Cor da capa provisória, derivada do título (só visual)
function matiz(texto) {
  let h = 0;
  for (const c of texto) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

// Capa = 1ª página do PDF desenhada pelo PDF.js aqui no navegador e salva no GridFS.
// Acontece uma vez por documento; depois a imagem vem pronta do servidor.
async function gerarCapasPendentes() {
  if (!window.pdfjsLib) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  for (const d of itens.filter((i) => !i.capa_id && !capasEmGeracao.has(i.documento_id))) {
    capasEmGeracao.add(d.documento_id);
    try {
      const resp = await fetch(`/api/documentos/${d.documento_id}/arquivo`, { headers: cabecalhos() });
      if (!resp.ok) continue;
      const pdf = await pdfjsLib.getDocument({ data: await resp.arrayBuffer(), isEvalSupported: false }).promise;
      const pagina = await pdf.getPage(1);
      const base = pagina.getViewport({ scale: 1 });
      const vp = pagina.getViewport({ scale: 420 / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      await pagina.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      const png = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
      pdf.destroy();
      const r = await fetch(`/api/documentos/${d.documento_id}/capa`, {
        method: 'PUT', headers: cabecalhos({ 'Content-Type': 'image/png' }), body: png,
      });
      if (!r.ok) continue;
      d.capa_id = (await r.json()).capa_id;
      const card = el.lista.querySelector(`[data-id="${d.documento_id}"] .capa`);
      if (card && !card.querySelector('img')) {
        card.querySelector('.titulo-capa').insertAdjacentHTML('afterend', `<img src="/api/documentos/${d.documento_id}/capa?t=${encodeURIComponent(Sessao.token)}&v=${d.capa_id}" alt="" onerror="this.remove()">`);
      }
    } catch { /* fica com a capa provisória */ }
  }
}

el.dispositivo.value = Sessao.dispositivo;
el.dispositivo.addEventListener('change', () => {
  Sessao.dispositivo = el.dispositivo.value;
  el.dispositivo.value = Sessao.dispositivo;
});

el.busca.addEventListener('input', desenhar);
el.chips.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-filtro]');
  if (!chip) return;
  filtro = chip.dataset.filtro;
  desenhar();
});

el.arquivo.addEventListener('change', async () => {
  const arquivo = el.arquivo.files[0];
  el.arquivo.value = '';
  if (!arquivo) return;
  aviso('Enviando PDF...');
  try {
    const resp = await fetch('/api/documentos', {
      method: 'POST',
      headers: cabecalhos({
        'Content-Type': 'application/pdf',
        'x-titulo': encodeURIComponent(arquivo.name.replace(/\.pdf$/i, '')),
      }),
      body: arquivo,
    });
    const dados = await resp.json();
    if (!resp.ok) throw new Error(dados.erro);
    aviso(`"${dados.titulo}" adicionado (${dados.total_paginas} páginas)`, 'ok');
    filtro = 'todos';
    carregarBiblioteca();
  } catch (e) {
    aviso(e.message, 'erro');
  }
});

el.lista.addEventListener('click', async (e) => {
  const id = e.target.dataset.remover;
  if (!id || !confirm('Remover este documento da sua biblioteca? As anotações também serão apagadas.')) return;
  try {
    await api('DELETE', `/api/documentos/${id}`);
    aviso('Documento removido', 'ok');
    carregarBiblioteca();
  } catch (err) {
    aviso(err.message, 'erro');
  }
});

// Ao voltar para a aba, atualiza (o progresso pode ter mudado em outro dispositivo)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') carregarBiblioteca().catch(() => {});
});

carregarBiblioteca()
  .catch((e) => aviso(`Não foi possível carregar: ${e.message}`, 'erro'));
