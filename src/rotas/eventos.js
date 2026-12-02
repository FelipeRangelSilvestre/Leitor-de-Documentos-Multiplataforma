// SSE: o leitor abre esta conexão e recebe na hora as mudanças feitas em outros aparelhos.
// O EventSource do navegador não envia cabeçalhos, por isso o token da sessão vem na URL (?t=).
const express = require('express');
const eventos = require('../servicos/eventos');
const { idOuErro, exigirUsuario } = require('./util');

const router = express.Router();

router.get('/eventos/:docId', exigirUsuario, (req, res) => {
  const documentoId = idOuErro(req.params.docId);
  const chave = `${req.usuarioId}:${documentoId}`;

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n: conectado\n\n');

  eventos.inscrever(chave, res);
  req.on('close', () => eventos.cancelar(chave, res));
});

module.exports = router;
