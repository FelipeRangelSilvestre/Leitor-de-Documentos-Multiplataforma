# 📱 App Android (APK) do Leitor, feito em Flutter

O app abre o sistema do Leitor dentro dele, em tela cheia, com ícone e nome próprios. Funciona tudo igual: modo livro com virar página pelo dedo, zoom com pinça e toque duplo, sincronização em tempo real, destaques, marcadores, fila offline e estatísticas. O **servidor continua sendo o notebook** rodando `npm start`.

```
app-flutter/
├── criar-app.ps1     # script que cria o projeto e gera o APK (Windows)
├── lib/main.dart     # código do app (tela do servidor + WebView)
├── assets/icone.png  # ícone do app
└── LEIA-ME.md
```

---

## 1. Antes de começar

No terminal do VS Code:

```powershell
flutter doctor
```

Precisa aparecer ✓ em **Flutter** e em **Android toolchain**. Se o Android toolchain reclamar de licenças:

```powershell
flutter doctor --android-licenses
```

Responda `y` para tudo. Se reclamar de "cmdline-tools", abra o Android Studio → **More Actions → SDK Manager → SDK Tools** → marque **Android SDK Command-line Tools** → Apply.

---

## 2. Gerar o APK (jeito automático)

1. Abra a pasta `app-flutter` no VS Code.
2. No terminal (**Terminal → Novo Terminal**), rode:

```powershell
powershell -ExecutionPolicy Bypass -File .\criar-app.ps1
```

O script faz tudo sozinho:

1. cria o projeto Flutter `leitor_app`;
2. instala os pacotes;
3. copia o código e o ícone;
4. ajusta o Android (permissão de internet, acesso `http://` na rede local, nome "Leitor");
5. gera o APK.

A **primeira vez demora** (5 a 15 min), porque o Gradle baixa as bibliotecas do Android. No fim aparece:

```
Pronto! APK gerado em: ...\app-flutter\Leitor.apk
```

Mudou o `lib/main.dart`? Rode o script de novo, que ele reaproveita o projeto.

---

## 3. Gerar o APK (jeito manual, se o script der problema)

```powershell
flutter create --org br.ufam --project-name leitor_app --platforms android leitor_app
cd leitor_app
flutter pub add webview_flutter webview_flutter_android shared_preferences file_selector
flutter pub add dev:flutter_launcher_icons
```

1. Copie `lib/main.dart` deste pacote por cima de `leitor_app/lib/main.dart`.
2. Crie a pasta `leitor_app/assets` e copie o `icone.png` para lá.
3. No `leitor_app/pubspec.yaml`, faça duas mudanças.
   - Dentro do bloco `flutter:`, logo abaixo de `uses-material-design: true`, acrescente:
     ```yaml
       assets:
         - assets/icone.png
     ```
   - No fim do arquivo, acrescente:
     ```yaml
     flutter_launcher_icons:
       android: true
       ios: false
       image_path: assets/icone.png
       min_sdk_android: 21
     ```
4. Gere o ícone: `dart run flutter_launcher_icons`
5. No `leitor_app/android/app/src/main/AndroidManifest.xml`, faça duas mudanças.
   - Logo **antes** de `<application`, adicione:
     ```xml
     <uses-permission android:name="android.permission.INTERNET"/>
     ```
   - Na tag `<application ...>`, troque o `android:label` para `"Leitor"` e adicione `android:usesCleartextTraffic="true"`. Sem isso o app não acessa o servidor `http://` da rede local.
6. Gere o APK:
   ```powershell
   flutter build apk --release
   ```
   O arquivo fica em `leitor_app\build\app\outputs\flutter-apk\app-release.apk`.

---

## 4. Instalar no celular ou tablet

**Pelo arquivo:**
1. Mande o `Leitor.apk` para o aparelho (WhatsApp, Google Drive, e-mail ou cabo USB).
2. Toque no arquivo e em **Instalar**.
3. Se o Android pedir, permita **"Instalar apps desconhecidos"** para o app que abriu o arquivo.

**Direto pelo cabo, em modo de teste:**
1. No aparelho, ative as **Opções do desenvolvedor**: Configurações → Sobre o telefone → toque 7 vezes em "Número da versão".
2. Ligue a **Depuração USB** e conecte o aparelho no PC.
3. Na pasta `leitor_app`, rode `flutter run`.

---

## 5. Usar

1. No notebook: `docker compose up -d` e `npm start` na pasta do sistema. O terminal mostra uma linha como:
   ```
   No celular (mesmo Wi-Fi): http://192.168.0.10:3000
   ```
2. Abra o app **Leitor** no celular ou tablet e digite esse endereço. O app guarda o endereço para as próximas vezes.
3. Pronto: entre com a sua conta (ex.: ana@exemplo.com, senha 123456), mude "Este dispositivo" para `Celular` ou `Tablet` e abra um documento.

Para trocar o servidor (por exemplo, numa rede Wi-Fi diferente na sala), desligue o servidor. O app mostra **"Não foi possível conectar"** com o botão **Trocar servidor**. Outra opção é limpar os dados do app nas Configurações do Android.

---

## 6. Problemas comuns

| Problema | Solução |
|---|---|
| "Não foi possível conectar" | Confira se o `npm start` está rodando e se o aparelho está **no mesmo Wi-Fi**. No Windows, permita o Node.js no Firewall (rede privada). Redes de faculdade às vezes bloqueiam aparelhos se falando: use o **roteador do celular** (hotspot) com o notebook conectado nele. |
| Erro de versão ao rodar `flutter pub add` | Rode `flutter upgrade` e depois o script de novo. Se continuar: `flutter pub upgrade --major-versions`. |
| `Android license status unknown` | `flutter doctor --android-licenses` e responda `y`. |
| O build fica parado em "Running Gradle task" | Na primeira vez é normal demorar. Precisa de internet. |
| "App não instalado" | Já existe uma versão com outra assinatura: desinstale o app antigo e instale de novo. |
| O botão "Enviar PDF" não abre nada | Confira se o pacote `file_selector` foi instalado (`flutter pub add file_selector`) e gere o APK de novo. |

> **Leitura totalmente offline:** dentro do app, a fila de destaques e marcadores offline funciona normalmente, mas abrir um PDF precisa do servidor. Para ler sem conexão, use a versão **instalada pelo navegador (PWA)**, explicada no README do sistema.
