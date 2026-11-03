const { ObjectId } = require('mongodb');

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

// "Login" simplificado da PoC: o usuário escolhido na tela vem no cabeçalho x-usuario-id.
// (Em produção seria um token JWT. Autenticação está fora do escopo desta versão.)
// Não consulta o banco de propósito: a rota de posição precisa ser leve.
function exigirUsuario(req, res, next) {
  const id = req.get('x-usuario-id');
  if (!id || !ObjectId.isValid(id)) return res.status(401).json({ erro: 'Selecione um usuário' });
  req.usuarioId = new ObjectId(id);
  req.dispositivo = String(req.get('x-dispositivo') || 'desconhecido').slice(0, 40);
  next();
}

module.exports = { erro, idOuErro, exigirUsuario };
