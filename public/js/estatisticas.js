// Tela de estatísticas: tudo vem de GET /api/estatisticas (aggregation pipeline no MongoDB)
exigirLogin();
const $ = (id) => document.getElementById(id);
const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Manaus';
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function minutosTexto(min) {
  if (min < 60) return `${min}<small>min</small>`;
  return `${Math.floor(min / 60)}<small>h</small> ${min % 60}<small>min</small>`;
}

async function carregar() {
  const e = await api('GET', `/api/estatisticas?tz=${encodeURIComponent(fuso)}`);

  $('v-hoje').innerHTML = minutosTexto(e.hoje_minutos);
  $('v-sequencia').innerHTML = `${e.sequencia_dias}<small>${e.sequencia_dias === 1 ? 'dia' : 'dias'}</small>`;
  $('v-total').innerHTML = minutosTexto(e.total_minutos);
  $('v-ritmo').innerHTML = e.ritmo_seg_por_pagina
    ? `${(e.ritmo_seg_por_pagina / 60).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}<small>min/pág.</small>`
    : '—';
  $('v-lendo').textContent = e.lendo;
  $('v-concluidos').textContent = e.concluidos;

  desenharGrafico(e.dias);
  desenharMaisLidos(e.mais_lidos);
}

// Colunas simples, um único tom (uma série só: sem legenda, o título diz o que é)
function desenharGrafico(dias) {
  const g = $('grafico');
  const maior = Math.max(10, ...dias.map((d) => d.minutos));
  const passo = maior > 60 ? 30 : maior > 30 ? 15 : 10;
  const topo = Math.ceil(maior / passo) * passo;
  const hojeIdx = dias.length - 1;

  let html = '';
  for (let v = passo; v <= topo; v += passo) {
    html += `<div class="linha-ref" style="bottom:calc(26px + ${(v / topo) * 100}% * (1 - 26 / 220))"><span>${v} min</span></div>`;
  }
  html += dias.map((d, i) => {
    const data = new Date(`${d.dia}T12:00:00`);
    const rotulo = i === hojeIdx ? 'hoje' : `${SEMANA[data.getDay()]} ${data.getDate()}`;
    const titulo = `${data.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' })}: ${d.minutos} min, ${d.paginas} páginas`;
    return `<div class="coluna ${d.minutos ? '' : 'zero'} ${i === hojeIdx ? 'hoje' : ''}" tabindex="0" data-dica="${escaparHtml(titulo)}" aria-label="${escaparHtml(titulo)}">
      <div class="barra" style="height:${(d.minutos / topo) * 100}%"></div>
      <span class="dia">${i % 2 === hojeIdx % 2 ? rotulo : ''}</span>
    </div>`;
  }).join('');
  g.innerHTML = html;
  g.setAttribute('aria-label', `Minutos lidos por dia nos últimos 14 dias. Hoje: ${dias[hojeIdx].minutos} minutos.`);

  $('tabela').innerHTML = '<tr><th>Dia</th><th>Minutos</th><th>Páginas</th></tr>'
    + dias.map((d) => `<tr><td>${new Date(`${d.dia}T12:00:00`).toLocaleDateString('pt-BR')}</td><td>${d.minutos}</td><td>${d.paginas}</td></tr>`).join('');
}

// Dica ao passar o mouse ou focar uma coluna
let dica = null;
function mostrarDica(coluna) {
  if (!dica) {
    dica = document.createElement('div');
    dica.className = 'dica-grafico';
    $('grafico').appendChild(dica);
  }
  const g = $('grafico').getBoundingClientRect();
  const b = coluna.querySelector('.barra').getBoundingClientRect();
  dica.textContent = coluna.dataset.dica;
  dica.style.left = `${Math.min(Math.max(b.left + b.width / 2 - g.left, 90), g.width - 90)}px`;
  dica.style.top = `${Math.max(b.top - g.top - 8, 0)}px`;
  dica.hidden = false;
}
['mouseover', 'focusin'].forEach((ev) => $('grafico').addEventListener(ev, (e) => {
  const c = e.target.closest('.coluna');
  if (c) mostrarDica(c);
}));
['mouseleave', 'focusout'].forEach((ev) => $('grafico').addEventListener(ev, () => { if (dica) dica.hidden = true; }));

function desenharMaisLidos(lista) {
  if (!lista.length) {
    $('mais-lidos').innerHTML = '<li class="vazio">Ainda sem leituras neste período.</li>';
    return;
  }
  const maior = Math.max(...lista.map((m) => m.minutos), 1);
  $('mais-lidos').innerHTML = lista.map((m) => `
    <li>
      <a href="/leitor.html?doc=${m.documento_id}">${escaparHtml(m.titulo)}</a>
      <span class="sub">${m.minutos} min · ${m.percentual}% lido</span>
      <div class="trilho"><div style="width:${(m.minutos / maior) * 100}%"></div></div>
    </li>`).join('');
}

carregar().catch((e) => aviso(`Não foi possível carregar: ${e.message}`, 'erro'));
