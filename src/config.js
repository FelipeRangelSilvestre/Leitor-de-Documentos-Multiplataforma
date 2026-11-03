// Configurações do sistema. Todas podem ser trocadas por variável de ambiente.
module.exports = {
  PORTA: Number(process.env.PORTA) || 3000,
  MONGO_URL: process.env.MONGO_URL || 'mongodb://localhost:27017',
  MONGO_DB: process.env.MONGO_DB || 'leitor',
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',

  // De quanto em quanto tempo as posições do Redis são copiadas para o MongoDB
  INTERVALO_FLUSH_MS: Number(process.env.INTERVALO_FLUSH_MS) || 5000,

  // Tempo de vida da posição no Redis (30 dias). Depois disso ela continua no MongoDB.
  TTL_POSICAO_SEG: 60 * 60 * 24 * 30,
};
