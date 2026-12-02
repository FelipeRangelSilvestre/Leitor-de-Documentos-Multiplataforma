// Conexão única com o MongoDB e com o Redis, compartilhada por todo o sistema.
const { MongoClient, GridFSBucket } = require('mongodb');
const { createClient } = require('redis');
const cfg = require('../config');

const conexao = {
  mongo: new MongoClient(cfg.MONGO_URL),
  redis: createClient({ url: cfg.REDIS_URL }),
  db: null,      // banco "leitor" do MongoDB
  bucket: null,  // GridFS: onde os arquivos PDF ficam guardados
  capas: null,   // GridFS: miniaturas (capas) dos documentos

  async conectar() {
    // Falha rápido (10 s) se os bancos não estiverem rodando, em vez de ficar parado sem aviso
    const limite = (promessa, nome) => Promise.race([
      promessa,
      new Promise((_, falhar) => setTimeout(() => falhar(new Error(`${nome} não respondeu em 10 s`)), 10_000)),
    ]);
    await limite(this.mongo.connect(), 'MongoDB');
    this.db = this.mongo.db(cfg.MONGO_DB);
    this.bucket = new GridFSBucket(this.db, { bucketName: 'pdfs' });
    this.capas = new GridFSBucket(this.db, { bucketName: 'capas' });

    this.redis.on('error', (e) => console.error('[redis]', e.message));
    await limite(this.redis.connect(), 'Redis');
    console.log(`MongoDB conectado (${cfg.MONGO_URL}/${cfg.MONGO_DB})`);
    console.log(`Redis conectado (${cfg.REDIS_URL})`);
  },

  async fechar() {
    await this.redis.quit().catch(() => {});
    await this.mongo.close().catch(() => {});
  },

  // Atalho: conexao.col('progresso') em vez de conexao.db.collection('progresso')
  col(nome) {
    return this.db.collection(nome);
  },
};

module.exports = conexao;
