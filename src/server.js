const path = require('path');
const os = require('os');
const express = require('express');
const cfg = require('./config');
const conexao = require('./db/conexao');
const { criarEstrutura } = require('./db/estrutura');
const sincronizador = require('./servicos/sincronizador');

async function main() {
  await conexao.conectar();
  await criarEstrutura(conexao.db);

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  // PDF.js servido localmente (funciona sem internet no dia da apresentação)
  app.use('/vendor/pdfjs', express.static(path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'build')));

  app.use('/api', require('./rotas/documentos'));
  app.use('/api', require('./rotas/posicao'));
  app.use('/api', require('./rotas/anotacoes'));
  app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada' }));

  // Tratador de erros (Express 5 captura erros de funções async automaticamente)
  app.use((e, req, res, next) => {
    const status = e.status || e.statusCode || 500;
    if (status >= 500) console.error(e);
    res.status(status).json({ erro: status >= 500 ? 'Erro interno no servidor' : e.message });
  });

  sincronizador.iniciar();

  const servidor = app.listen(cfg.PORTA, () => {
    console.log(`\nLeitor rodando em http://localhost:${cfg.PORTA}`);
    const ips = Object.values(os.networkInterfaces()).flat()
      .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
    ips.forEach((ip) => console.log(`No celular (mesmo Wi-Fi): http://${ip}:${cfg.PORTA}`));
    console.log('Ctrl+C para parar\n');
  });

  // Ao desligar, grava no MongoDB as posições que ainda estão só no Redis
  const desligar = async () => {
    console.log('\nDesligando: gravando posições pendentes...');
    sincronizador.parar();
    servidor.close();
    await sincronizador.descarregarPendentes().catch(() => {});
    await conexao.fechar();
    process.exit(0);
  };
  process.on('SIGINT', desligar);
  process.on('SIGTERM', desligar);
}

main().catch((e) => {
  console.error('\nNão foi possível iniciar o servidor:', e.message);
  console.error('Os bancos estão rodando? Use: docker compose up -d\n');
  process.exit(1);
});
