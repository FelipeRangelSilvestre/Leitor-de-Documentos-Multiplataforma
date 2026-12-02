// Gera PDFs de exemplo para o seed (assim o projeto não depende de arquivos externos).
// Cada PDF tem capítulos e um SUMÁRIO de verdade (outline), que o leitor mostra no painel.
const { PDFDocument, StandardFonts, rgb, PDFName, PDFHexString, PDFNull } = require('pdf-lib');

const CAPITULOS = [
  {
    titulo: 'Introdução ao NoSQL',
    texto: 'Bancos de dados NoSQL surgiram para atender aplicações com grande volume de dados, alta taxa de escrita e necessidade de escalar horizontalmente, adicionando mais servidores em vez de comprar um servidor maior.',
  },
  {
    titulo: 'Teorema CAP',
    texto: 'O Teorema CAP afirma que, diante de uma partição de rede, um sistema distribuído precisa escolher entre consistência e disponibilidade. Sistemas AP continuam respondendo, mesmo que alguns nós tenham dados desatualizados por alguns instantes.',
  },
  {
    titulo: 'Modelo de documentos',
    texto: 'No modelo orientado a documentos, os dados que são lidos juntos devem ser armazenados juntos. Essa é a ideia da modelagem orientada a consultas: primeiro se listam as perguntas que o sistema fará, depois se desenha o esquema.',
  },
  {
    titulo: 'Chave-valor e cache',
    texto: 'Bancos chave-valor em memória, como o Redis, respondem em menos de um milissegundo e suportam centenas de milhares de operações por segundo, pois evitam o acesso ao disco a cada escrita.',
  },
  {
    titulo: 'Índices',
    texto: 'Índices compostos devem seguir a regra Igualdade, Ordenação e Intervalo: primeiro os campos filtrados por igualdade, depois os campos usados na ordenação e por último os filtros de intervalo.',
  },
  {
    titulo: 'Sharding',
    texto: 'O sharding distribui os documentos entre vários servidores de acordo com uma chave. Uma boa chave de fragmentação tem alta cardinalidade e distribui as escritas de maneira uniforme entre os shards.',
  },
  {
    titulo: 'Replicação',
    texto: 'A replicação mantém cópias dos dados em mais de um servidor. Se o servidor primário falhar, um secundário é eleito automaticamente e o sistema continua funcionando.',
  },
  {
    titulo: 'Aplicações offline',
    texto: 'Em aplicações que funcionam offline, cada dispositivo gera identificadores próprios para os registros criados. Assim, quando a conexão volta, o servidor consegue mesclar os dados sem criar duplicatas.',
  },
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

// Cria o sumário (outline) do PDF: uma entrada por capítulo, apontando para a página
function adicionarSumario(pdf, itens) {
  const ctx = pdf.context;
  const raiz = ctx.nextRef();
  const refs = itens.map(() => ctx.nextRef());
  itens.forEach((item, i) => {
    const entrada = {
      Title: PDFHexString.fromText(item.titulo),
      Parent: raiz,
      Dest: [pdf.getPage(item.pagina - 1).ref, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull],
    };
    if (i > 0) entrada.Prev = refs[i - 1];
    if (i < itens.length - 1) entrada.Next = refs[i + 1];
    ctx.assign(refs[i], ctx.obj(entrada));
  });
  ctx.assign(raiz, ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: itens.length }));
  pdf.catalog.set(PDFName.of('Outlines'), raiz);
}

async function gerarPdf(titulo, totalPaginas, corCapa) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(titulo);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [L, A] = [595, 842]; // A4 em pontos

  // Distribui os capítulos pelas páginas (a página 1 é a capa)
  const qtdCapitulos = Math.min(CAPITULOS.length, Math.max(2, Math.floor((totalPaginas - 1) / 3)));
  const porCapitulo = (totalPaginas - 1) / qtdCapitulos;
  const inicioCapitulo = (c) => 2 + Math.round(c * porCapitulo);
  const capituloDaPagina = (n) => {
    let c = 0;
    while (c + 1 < qtdCapitulos && inicioCapitulo(c + 1) <= n) c++;
    return c;
  };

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

    const c = capituloDaPagina(n);
    const cap = CAPITULOS[c];
    pag.drawText(`${titulo} · Capítulo ${c + 1}`, { x: 50, y: A - 40, size: 9, font: normal, color: rgb(0.5, 0.5, 0.5) });
    pag.drawText(`Página ${n} de ${totalPaginas}`, { x: L - 140, y: A - 40, size: 9, font: normal, color: rgb(0.5, 0.5, 0.5) });
    pag.drawText(`${n}`, { x: 50, y: A - 120, size: 56, font: negrito, color: rgb(0.85, 0.85, 0.85) });

    let y = A - 165;
    if (inicioCapitulo(c) === n) {
      pag.drawText(`Capítulo ${c + 1}`, { x: 50, y, size: 14, font: normal, color: rgb(0.4, 0.4, 0.45) });
      y -= 30;
    }
    pag.drawText(cap.titulo, { x: 50, y, size: 22, font: negrito, color: rgb(0.15, 0.15, 0.2) });
    y -= 40;

    for (let p = 0; p < 6; p++) {
      const texto = p % 2 === 0 ? cap.texto : CAPITULOS[(c + p) % CAPITULOS.length].texto;
      for (const linha of quebrarLinhas(texto, normal, 12, L - 100)) {
        pag.drawText(linha, { x: 50, y, size: 12, font: normal, color: rgb(0.1, 0.1, 0.1) });
        y -= 18;
      }
      y -= 12;
      if (y < 80) break;
    }
  }

  adicionarSumario(pdf, Array.from({ length: qtdCapitulos }, (_, c) => ({
    titulo: `${c + 1}. ${CAPITULOS[c].titulo}`,
    pagina: inicioCapitulo(c),
  })));
  return Buffer.from(await pdf.save());
}

module.exports = { gerarPdf, rgb };
