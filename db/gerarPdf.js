// Gera PDFs de exemplo para o seed (assim o projeto não depende de arquivos externos)
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

const PARAGRAFOS = [
  'Bancos de dados NoSQL surgiram para atender aplicações com grande volume de dados, alta taxa de escrita e necessidade de escalar horizontalmente, adicionando mais servidores em vez de comprar um servidor maior.',
  'O Teorema CAP afirma que, diante de uma partição de rede, um sistema distribuído precisa escolher entre consistência e disponibilidade. Sistemas AP continuam respondendo, mesmo que alguns nós tenham dados desatualizados por alguns instantes.',
  'No modelo orientado a documentos, os dados que são lidos juntos devem ser armazenados juntos. Essa é a ideia da modelagem orientada a consultas: primeiro se listam as perguntas que o sistema fará, depois se desenha o esquema.',
  'Bancos chave-valor em memória, como o Redis, respondem em menos de um milissegundo e suportam centenas de milhares de operações por segundo, pois evitam o acesso ao disco a cada escrita.',
  'Índices compostos devem seguir a regra Igualdade, Ordenação e Intervalo: primeiro os campos filtrados por igualdade, depois os campos usados na ordenação e por último os filtros de intervalo.',
  'O sharding distribui os documentos entre vários servidores de acordo com uma chave. Uma boa chave de fragmentação tem alta cardinalidade e distribui as escritas de maneira uniforme entre os shards.',
  'A replicação mantém cópias dos dados em mais de um servidor. Se o servidor primário falhar, um secundário é eleito automaticamente e o sistema continua funcionando.',
  'Em aplicações que funcionam offline, cada dispositivo gera identificadores próprios para os registros criados. Assim, quando a conexão volta, o servidor consegue mesclar os dados sem criar duplicatas.',
];

// Quebra um texto em linhas que caibam na largura da página
function quebrarLinhas(texto, fonte, tamanho, larguraMax) {
  const linhas = [];
  let atual = '';
  for (const palavra of texto.split(' ')) {
    const teste = atual ? `${atual} ${palavra}` : palavra;
    if (fonte.widthOfTextAtSize(teste, tamanho) > larguraMax) {
      linhas.push(atual);
      atual = palavra;
    } else {
      atual = teste;
    }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

async function gerarPdf(titulo, totalPaginas, corCapa) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(titulo);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [L, A] = [595, 842]; // A4 em pontos

  for (let n = 1; n <= totalPaginas; n++) {
    const pag = pdf.addPage([L, A]);

    if (n === 1) {
      pag.drawRectangle({ x: 0, y: 0, width: L, height: A, color: corCapa });
      quebrarLinhas(titulo, negrito, 34, L - 120).forEach((linha, i) => {
        pag.drawText(linha, { x: 60, y: 520 - i * 44, size: 34, font: negrito, color: rgb(1, 1, 1) });
      });
      pag.drawText(`${totalPaginas} páginas · material de exemplo gerado pelo seed`, {
        x: 60, y: 120, size: 12, font: normal, color: rgb(1, 1, 1),
      });
      continue;
    }

    pag.drawText(titulo, { x: 50, y: A - 40, size: 9, font: normal, color: rgb(0.5, 0.5, 0.5) });
    pag.drawText(`Página ${n} de ${totalPaginas}`, { x: L - 140, y: A - 40, size: 9, font: normal, color: rgb(0.5, 0.5, 0.5) });
    pag.drawText(`${n}`, { x: 50, y: A - 120, size: 56, font: negrito, color: rgb(0.85, 0.85, 0.85) });
    pag.drawText(`Seção ${n - 1}`, { x: 50, y: A - 160, size: 20, font: negrito, color: rgb(0.15, 0.15, 0.2) });

    let y = A - 200;
    for (let p = 0; p < 6; p++) {
      const texto = PARAGRAFOS[(n + p) % PARAGRAFOS.length];
      for (const linha of quebrarLinhas(texto, normal, 12, L - 100)) {
        pag.drawText(linha, { x: 50, y, size: 12, font: normal, color: rgb(0.1, 0.1, 0.1) });
        y -= 18;
      }
      y -= 12;
    }
  }
  return Buffer.from(await pdf.save());
}

module.exports = { gerarPdf, rgb };
