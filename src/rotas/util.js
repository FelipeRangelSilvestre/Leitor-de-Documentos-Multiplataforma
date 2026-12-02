const { ObjectId } = require('mongodb');
const auth = require('../servicos/autenticacao');

// Erro com status HTTP (o tratador de erros do server.js usa o status)
function erro(status, mensagem) {
  const e = new Error(mensagem);
  e.status = status;
  return e;
}

function idOuErro(valor, nome = 'id') {
  if (!valor || !ObjectId.isValid(valor)) throw erro(400, `${nome} inválido`);
  return new ObjectId(valor);
}

// Login: o token da sessão vem no cabeçalho "Authorization: Bearer <token>".
// Onde o navegador não envia cabeçalho (<img> da capa e EventSource), vem na URL (?t=).
// Validar = 1 GET no Redis; o MongoDB não é consultado, porque a rota de posição precisa ser leve.
async function exigirUsuario(req, res, next) {
  if (req.usuarioId) return next(); // já validado por outro roteador nesta requisição
  const cabecalho = req.get('authorization') || '';
  const token = cabecalho.startsWith('Bearer ') ? cabecalho.slice(7) : req.query.t;
  const usuarioId = await auth.usuarioDaSessao(token);
  if (!usuarioId) return res.status(401).json({ erro: 'Faça login para continuar' });
  req.usuarioId = usuarioId;
  req.token = token;
  // O cache do PWA (service worker) guarda uma cópia separada por sessão
  res.vary('Authorization');
  req.dispositivo = String(req.get('x-dispositivo') || 'desconhecido').slice(0, 40);
  next();
}

module.exports = { erro, idOuErro, exigirUsuario };
