// Cadastro, login, sair e "quem sou eu"
const express = require('express');
const conexao = require('../db/conexao');
const auth = require('../servicos/autenticacao');
const { erro, exigirUsuario } = require('./util');

const router = express.Router();

const publico = (u) => ({ _id: u._id, nome: u.nome, email: u.email });
const normalizarEmail = (e) => String(e || '').trim().toLowerCase();

router.post('/auth/cadastro', async (req, res) => {
  const nome = String(req.body?.nome || '').trim().slice(0, 100);
  const email = normalizarEmail(req.body?.email);
  const senha = String(req.body?.senha || '');
  if (nome.length < 2) throw erro(400, 'Informe seu nome');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw erro(400, 'E-mail inválido');
  if (senha.length < 6 || senha.length > 200) throw erro(400, 'A senha precisa ter pelo menos 6 caracteres');

  const usuario = { nome, email, senha_hash: await auth.gerarHash(senha), demo: false, criado_em: new Date() };
  try {
    await conexao.col('usuarios').insertOne(usuario);
  } catch (e) {
    if (e.code === 11000) throw erro(409, 'Já existe uma conta com esse e-mail'); // índice único email_unico
    throw e;
  }
  res.status(201).json({ token: await auth.criarSessao(usuario._id), usuario: publico(usuario) });
});

router.post('/auth/login', async (req, res) => {
  const email = normalizarEmail(req.body?.email);
  const senha = String(req.body?.senha || '');
  if (!email || !senha) throw erro(400, 'Informe e-mail e senha');

  if (await auth.registrarTentativa(email) > auth.MAX_TENTATIVAS) {
    throw erro(429, 'Muitas tentativas. Espere 15 minutos e tente de novo.');
  }
  const usuario = await conexao.col('usuarios').findOne({ email }); // usa o índice email_unico
  if (!usuario || !(await auth.conferirSenha(senha, usuario.senha_hash))) {
    throw erro(401, 'E-mail ou senha incorretos');
  }
  await auth.limparTentativas(email);
  res.json({ token: await auth.criarSessao(usuario._id), usuario: publico(usuario) });
});

router.post('/auth/sair', exigirUsuario, async (req, res) => {
  await auth.encerrarSessao(req.token);
  res.json({ saiu: true });
});

router.get('/auth/eu', exigirUsuario, async (req, res) => {
  const usuario = await conexao.col('usuarios').findOne({ _id: req.usuarioId }, { projection: { nome: 1, email: 1 } });
  if (!usuario) throw erro(401, 'Faça login para continuar');
  res.json(publico(usuario));
});

module.exports = router;
