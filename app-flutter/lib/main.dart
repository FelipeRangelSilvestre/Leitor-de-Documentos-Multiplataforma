// App Android do Leitor de Documentos Multiplataforma (Tema 3 - SBD II / UFAM).
//
// O app abre o sistema web dentro de uma WebView em tela cheia. Assim tudo
// continua igual nos dois: modo livro, sincronização em tempo real, destaques,
// marcadores, fila offline e estatísticas. Na primeira vez, o app pergunta o
// endereço do servidor (o notebook que está rodando "npm start").

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

const corPrincipal = Color(0xFF2F6F73);
const corFundo = Color(0xFFF4F1EA);
const chaveServidor = 'servidor';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  runApp(LeitorApp(servidorSalvo: prefs.getString(chaveServidor)));
}

class LeitorApp extends StatelessWidget {
  const LeitorApp({super.key, this.servidorSalvo});

  final String? servidorSalvo;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Leitor',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: corPrincipal, useMaterial3: true),
      home: servidorSalvo == null
          ? const TelaServidor()
          : TelaLeitor(servidor: servidorSalvo!),
    );
  }
}

// ---------------------------------------------------------------------------
// Tela 1: endereço do servidor
// ---------------------------------------------------------------------------
class TelaServidor extends StatefulWidget {
  const TelaServidor({super.key, this.atual});

  final String? atual;

  @override
  State<TelaServidor> createState() => _TelaServidorState();
}

class _TelaServidorState extends State<TelaServidor> {
  late final TextEditingController campo =
      TextEditingController(text: widget.atual ?? 'http://192.168.0.10:3000');

  // Aceita "192.168.0.10:3000" e completa com http://
  String normalizar(String texto) {
    var url = texto.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) url = 'http://$url';
    while (url.endsWith('/')) {
      url = url.substring(0, url.length - 1);
    }
    return url;
  }

  Future<void> conectar() async {
    final url = normalizar(campo.text);
    if (Uri.tryParse(url)?.host.isEmpty ?? true) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(chaveServidor, url);
    if (!mounted) return;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(builder: (_) => TelaLeitor(servidor: url)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: corFundo,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(28),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(18),
                    child: Image.asset('assets/icone.png', width: 72, height: 72),
                  ),
                  const SizedBox(height: 20),
                  Text('Leitor', style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  const Text(
                    'Digite o endereço que aparece no terminal do notebook depois do "npm start" '
                    '(linha "No celular (mesmo Wi-Fi)").',
                  ),
                  const SizedBox(height: 20),
                  TextField(
                    controller: campo,
                    keyboardType: TextInputType.url,
                    autocorrect: false,
                    decoration: const InputDecoration(
                      labelText: 'Endereço do servidor',
                      hintText: 'http://192.168.0.10:3000',
                      border: OutlineInputBorder(),
                      filled: true,
                      fillColor: Colors.white,
                    ),
                    onSubmitted: (_) => conectar(),
                  ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(onPressed: conectar, child: const Text('Conectar')),
                  ),
                  const SizedBox(height: 16),
                  const Text(
                    'O celular ou tablet precisa estar no mesmo Wi-Fi do notebook.',
                    style: TextStyle(fontSize: 13, color: Colors.black54),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Tela 2: o sistema dentro da WebView
// ---------------------------------------------------------------------------
class TelaLeitor extends StatefulWidget {
  const TelaLeitor({super.key, required this.servidor});

  final String servidor;

  @override
  State<TelaLeitor> createState() => _TelaLeitorState();
}

class _TelaLeitorState extends State<TelaLeitor> {
  late final WebViewController controller;
  bool carregando = true;
  String? erro;

  void atualizar(VoidCallback mudanca) {
    if (mounted) setState(mudanca);
  }

  @override
  void initState() {
    super.initState();
    controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      // O zoom é feito pelo próprio leitor (pinça e toque duplo na página),
      // então a WebView não amplia a tela inteira junto
      ..enableZoom(false)
      ..setBackgroundColor(corFundo)
      ..setNavigationDelegate(NavigationDelegate(
        onPageStarted: (_) => atualizar(() {
          carregando = true;
          erro = null;
        }),
        onPageFinished: (_) => atualizar(() => carregando = false),
        onWebResourceError: (e) {
          if (e.isForMainFrame ?? true) {
            atualizar(() {
              erro = e.description;
              carregando = false;
            });
          }
        },
      ))
      ..loadRequest(Uri.parse(widget.servidor));

    // Botão "Enviar PDF": no Android a WebView precisa que o app abra o seletor de arquivos
    final plataforma = controller.platform;
    if (plataforma is AndroidWebViewController) {
      plataforma.setOnShowFileSelector(escolherPdf);
    }
  }

  // file_selector é o pacote oficial do time do Flutter para escolher arquivos
  Future<List<String>> escolherPdf(FileSelectorParams params) async {
    const pdf = XTypeGroup(label: 'PDF', extensions: ['pdf'], mimeTypes: ['application/pdf']);
    final arquivo = await openFile(acceptedTypeGroups: [pdf]);
    return arquivo == null ? <String>[] : [Uri.file(arquivo.path).toString()];
  }

  Future<void> trocarServidor() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(chaveServidor);
    if (!mounted) return;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(builder: (_) => TelaServidor(atual: widget.servidor)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      // Botão "voltar" do Android: volta a página do sistema; na primeira, fecha o app
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (await controller.canGoBack()) {
          await controller.goBack();
        } else {
          await SystemNavigator.pop();
        }
      },
      child: Scaffold(
        backgroundColor: corFundo,
        body: SafeArea(
          child: Stack(
            children: [
              WebViewWidget(controller: controller),
              if (carregando)
                const LinearProgressIndicator(minHeight: 3, color: corPrincipal),
              if (erro != null) telaDeErro(),
            ],
          ),
        ),
      ),
    );
  }

  Widget telaDeErro() {
    return Container(
      color: corFundo,
      padding: const EdgeInsets.all(28),
      alignment: Alignment.center,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 460),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Icon(Icons.wifi_off, size: 48, color: corPrincipal),
            const SizedBox(height: 16),
            Text('Não foi possível conectar', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 8),
            Text('Servidor: ${widget.servidor}'),
            const SizedBox(height: 12),
            const Text(
              '• O notebook está com o "npm start" rodando?\n'
              '• O celular está no mesmo Wi-Fi do notebook?\n'
              '• O Firewall do Windows liberou o Node.js?',
            ),
            const SizedBox(height: 20),
            Row(
              children: [
                FilledButton(
                  onPressed: () => controller.loadRequest(Uri.parse(widget.servidor)),
                  child: const Text('Tentar de novo'),
                ),
                const SizedBox(width: 12),
                OutlinedButton(onPressed: trocarServidor, child: const Text('Trocar servidor')),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
