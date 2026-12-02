// Login: senhas com scrypt (MongoDB) e sessões com validade (Redis).
//
// Senha:  guardada só como hash "scrypt$<sal>$<hash>" no documento do usuário.
// Sessão: chave "sessao:{token}" no Redis -> id do usuário, expira sozinha em 30 dias (TTL).
//         Sair = apagar a chave. Validar uma requisição = 1 GET no Redis (menos de 1 ms).
// Tentativas de login: contador "tentativas:{email}" com TTL de 15 min (bloqueia força bruta).

const crypto = require('crypto');
const { promisify } = require('util');
const { ObjectId } = require('mongodb');
const conexao = require('../db/conexao');

const scrypt = promisify(crypto.scrypt);
const VALIDADE_SESSAO_SEG = 60 * 60 * 24 * 30;
const MAX_TENTATIVAS = 10;
const JANELA_TENTATIVAS_SEG = 15 * 60;

async function gerarHash(senha) {
  const sal = crypto.randomBytes(16).toString('base64url');
  const hash = await scrypt(senha, sal, 64);
  return `scrypt$${sal}$${hash.toString('base64url')}`;
}

async function conferirSenha(senha, guardado) {
  const [tipo, sal, hash] = String(guardado || '').split('$');
  if (tipo !== 'scrypt' || !sal || !hash) return false;
  const calculado = await scrypt(senha, sal, 64);
  const esperado = Buffer.from(hash, 'base64url');
  return esperado.length === calculado.length && crypto.timingSafeEqual(esperado, calculado);
}

async function criarSessao(usuarioId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await conexao.redis.set(`sessao:${token}`, String(usuarioId), { EX: VALIDADE_SESSAO_SEG });
  return token;
}

async function usuarioDaSessao(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const id = await conexao.redis.get(`sessao:${token}`);
  return id && ObjectId.isValid(id) ? new ObjectId(id) : null;
}

function encerrarSessao(token) {
  return conexao.redis.del(`sessao:${token}`);
}

// Retorna quantas tentativas já foram feitas na janela de 15 min
async function registrarTentativa(email) {
  const chave = `tentativas:${email}`;
  const n = await conexao.redis.incr(chave);
  if (n === 1) await conexao.redis.expire(chave, JANELA_TENTATIVAS_SEG);
  return n;
}

function limparTentativas(email) {
  return conexao.redis.del(`tentativas:${email}`);
}

module.exports = {
  gerarHash, conferirSenha, criarSessao, usuarioDaSessao, encerrarSessao,
  registrarTentativa, limparTentativas, MAX_TENTATIVAS,
};
