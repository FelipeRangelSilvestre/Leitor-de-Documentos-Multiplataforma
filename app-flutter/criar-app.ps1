# Cria o projeto Flutter do app Android e gera o APK.
# Uso (PowerShell, dentro da pasta app-flutter):
#   powershell -ExecutionPolicy Bypass -File .\criar-app.ps1
# Pode rodar de novo quando quiser: ele reaproveita o projeto e gera o APK outra vez.

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
$app = Join-Path $base 'leitor_app'

function Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }
function Conferir($oQue) { if ($LASTEXITCODE -ne 0) { throw "Falhou: $oQue (veja a mensagem acima)" } }

Passo 'Conferindo o Flutter'
flutter --version; Conferir 'flutter --version'

if (-not (Test-Path (Join-Path $app 'pubspec.yaml'))) {
  Passo 'Criando o projeto leitor_app (só Android)'
  flutter create --org br.ufam --project-name leitor_app --platforms android $app; Conferir 'flutter create'
}
Set-Location $app

Passo 'Instalando os pacotes (WebView, seletor de arquivos, preferências, ícone)'
flutter pub add webview_flutter webview_flutter_android shared_preferences file_selector; Conferir 'flutter pub add'
flutter pub add dev:flutter_launcher_icons; Conferir 'flutter pub add dev:flutter_launcher_icons'

Passo 'Copiando o código do app e o ícone'
Copy-Item (Join-Path $base 'lib\main.dart') 'lib\main.dart' -Force
New-Item -ItemType Directory -Force 'assets' | Out-Null
Copy-Item (Join-Path $base 'assets\icone.png') 'assets\icone.png' -Force

Passo 'Ajustando o pubspec.yaml'
$pubspec = Join-Path $app 'pubspec.yaml'
$p = [IO.File]::ReadAllText($pubspec)
if ($p -notmatch 'assets/icone\.png') {
  $p = $p -replace '(?m)^  uses-material-design: true', "  uses-material-design: true`n  assets:`n    - assets/icone.png"
}
if ($p -notmatch '(?m)^flutter_launcher_icons:') {
  $p += "`nflutter_launcher_icons:`n  android: true`n  ios: false`n  image_path: assets/icone.png`n  min_sdk_android: 21`n"
}
[IO.File]::WriteAllText($pubspec, $p)

Passo 'Gerando o ícone do app'
dart run flutter_launcher_icons; Conferir 'flutter_launcher_icons'

Passo 'Ajustando o AndroidManifest (internet, http na rede local, nome "Leitor")'
$manifesto = Join-Path $app 'android\app\src\main\AndroidManifest.xml'
$x = [IO.File]::ReadAllText($manifesto)
if ($x -notmatch 'android\.permission\.INTERNET') {
  $x = $x -replace '<application', "<uses-permission android:name=`"android.permission.INTERNET`"/>`n    <application"
}
if ($x -notmatch 'usesCleartextTraffic') {
  $x = $x -replace '<application', '<application android:usesCleartextTraffic="true"'
}
$x = $x -replace 'android:label="[^"]*"', 'android:label="Leitor"'
[IO.File]::WriteAllText($manifesto, $x)

Passo 'Gerando o APK (a primeira vez demora: o Gradle baixa as dependências do Android)'
flutter build apk --release; Conferir 'flutter build apk'

$apk = Join-Path $app 'build\app\outputs\flutter-apk\app-release.apk'
Copy-Item $apk (Join-Path $base 'Leitor.apk') -Force
Write-Host "`nPronto! APK gerado em: $(Join-Path $base 'Leitor.apk')" -ForegroundColor Green
Write-Host 'Mande esse arquivo para o celular/tablet e instale (veja o LEIA-ME.md).'
