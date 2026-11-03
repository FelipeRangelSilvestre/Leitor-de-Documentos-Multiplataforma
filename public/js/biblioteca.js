// Tela da biblioteca (RF03 + RN03)
const el = {
  usuario: document.getElementById('usuario'),
  dispositivo: document.getElementById('dispositivo'),
  lista: document.getElementById('lista'),
  vazio: document.getElementById('vazio'),
  arquivo: document.getElementById('arquivo'),
};

async function carregarUsuarios() {
  const usuarios = await api('GET', '/api/usuarios');
  el.usuario.innerHTML = usuarios
    .map((u) => `<option value="${u._id}">${escaparHtml(u.nome)}</option>`).join('');
  if (!usuarios.some((u) => u._id === Sessao.usuario) && usuarios[0]) Sessao.usuario = usuarios[0]._id;
  el.usuario.value = Sessao.usuario;
}

async function carregarBiblioteca() {
  const itens = await api('GET', '/api/biblioteca');
  el.vazio.hidden = itens.length > 0;
  el.lista.innerHTML = itens.map((d) => `
    <article class="cartao">
      <a class="capa" href="/leitor.html?doc=${d.documento_id}" style="--matiz:${matiz(d.titulo)}">
        <span>${escaparHtml(d.titulo)}</span>
      </a>
      <div class="info">
        <h2><a href="/leitor.html?doc=${d.documento_id}">${escaparHtml(d.titulo)}</a></h2>
        <div class="progresso" title="${d.percentual}% lido">
          <div style="width:${d.percentual}%"></div>
        </div>
        <p class="pct"><strong>${d.percentual}%</strong> · página ${d.pagina_atual} de ${d.total_paginas}</p>
        <p class="meta">Aberto ${tempoAtras(d.ultimo_acesso)}${d.dispositivo ? ` · ${escaparHtml(d.dispositivo)}` : ''}</p>
        <button class="botao discreto" data-remover="${d.documento_id}">Remover</button>
      </div>
    </article>`).join('');
}

// Cor da capa derivada do título (só visual)
function matiz(texto) {
  let h = 0;
  for (const c of texto) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

el.usuario.addEventListener('change', () => {
  Sessao.usuario = el.usuario.value;
  carregarBiblioteca();
});

el.dispositivo.value = Sessao.dispositivo;
el.dispositivo.addEventListener('change', () => {
  Sessao.dispositivo = el.dispositivo.value;
  el.dispositivo.value = Sessao.dispositivo;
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

carregarUsuarios()
  .then(carregarBiblioteca)
  .catch((e) => aviso(`Não foi possível carregar: ${e.message}`, 'erro'));
