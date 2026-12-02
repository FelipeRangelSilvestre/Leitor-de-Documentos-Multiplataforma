// Tela de login e cadastro
const $ = (id) => document.getElementById(id);
const voltar = (() => {
  const destino = new URLSearchParams(location.search).get('voltar') || '/';
  return destino.startsWith('/') && !destino.startsWith('//') && !destino.startsWith('/login') ? destino : '/';
})();

if (Sessao.token) location.replace(voltar); // já está logado

let modo = 'entrar';

function definirModo(novo) {
  modo = novo;
  document.querySelectorAll('[data-modo]').forEach((b) => {
    b.classList.toggle('ativa', b.dataset.modo === modo);
    b.setAttribute('aria-selected', b.dataset.modo === modo);
  });
  $('campo-nome').hidden = modo !== 'cadastro';
  $('senha').autocomplete = modo === 'cadastro' ? 'new-password' : 'current-password';
  $('enviar').textContent = modo === 'cadastro' ? 'Criar conta' : 'Entrar';
  $('erro').hidden = true;
  (modo === 'cadastro' ? $('nome') : $('email')).focus();
}

document.querySelector('.abas-login').addEventListener('click', (e) => {
  if (e.target.dataset.modo) definirModo(e.target.dataset.modo);
});

function mostrarErro(texto) {
  $('erro').textContent = texto;
  $('erro').hidden = false;
}

async function enviar(email, senha, nome) {
  $('enviar').disabled = true;
  $('erro').hidden = true;
  try {
    const rota = modo === 'cadastro' ? '/api/auth/cadastro' : '/api/auth/login';
    const corpo = modo === 'cadastro' ? { nome, email, senha } : { email, senha };
    const resp = await fetch(rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(dados.erro || 'Não foi possível entrar');
    Sessao.entrar(dados);
    location.replace(voltar);
  } catch (e) {
    mostrarErro(navigator.onLine ? e.message : 'Sem conexão. Para entrar é preciso internet.');
  } finally {
    $('enviar').disabled = false;
  }
}

$('formulario').addEventListener('submit', (e) => {
  e.preventDefault();
  const email = $('email').value.trim();
  const senha = $('senha').value;
  const nome = $('nome').value.trim();
  if (modo === 'cadastro' && nome.length < 2) return mostrarErro('Informe seu nome');
  if (!email.includes('@')) return mostrarErro('Informe um e-mail válido');
  if (senha.length < 6) return mostrarErro('A senha precisa ter pelo menos 6 caracteres');
  enviar(email, senha, nome);
});

// Atalho das contas de demonstração (para a apresentação)
document.querySelector('.demo-botoes').addEventListener('click', (e) => {
  const email = e.target.dataset.email;
  if (!email) return;
  if (modo !== 'entrar') definirModo('entrar');
  $('email').value = email;
  $('senha').value = '123456';
  enviar(email, '123456');
});

$('email').focus();
