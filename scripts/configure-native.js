/**
 * Configura el proyecto Android (regenerado en cada build por "cap add"):
 *
 * BLOQUEO DE CAPTURAS: agrega FLAG_SECURE a MainActivity. Con esto Android
 * bloquea capturas de pantalla y grabacion de pantalla en toda la app, y la
 * app se ve en negro en la lista de apps recientes.
 *
 * Es idempotente. Si la plantilla de Capacitor cambio y no se encuentra donde
 * insertar, TERMINA CON ERROR: mejor no compilar que publicar una app sin el
 * bloqueo de capturas.
 * Uso: node scripts/configure-native.js android
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));

function configureAndroid() {
  const javaDir = path.join(root, 'android', 'app', 'src', 'main', 'java', ...config.appId.split('.'));
  const p = path.join(javaDir, 'MainActivity.java');
  if (!fs.existsSync(p)) {
    console.error('ERROR: no se encontro ' + p + ' (¿corriste "npx cap add android"?)');
    process.exit(1);
  }
  let java = fs.readFileSync(p, 'utf8');
  if (java.indexOf('FLAG_SECURE') !== -1) {
    console.log('Android: bloqueo de capturas ya presente (' + p + ')');
    return;
  }
  const buscar = /public class MainActivity extends BridgeActivity\s*\{\s*\}/;
  if (!buscar.test(java)) {
    console.error('ERROR: MainActivity.java no tiene la forma esperada; no se pudo agregar el bloqueo de capturas.');
    process.exit(1);
  }
  java = java
    .replace('import com.getcapacitor.BridgeActivity;',
      'import android.os.Bundle;\nimport android.view.WindowManager;\nimport com.getcapacitor.BridgeActivity;')
    .replace(buscar,
      'public class MainActivity extends BridgeActivity {\n' +
      '    @Override\n' +
      '    public void onCreate(Bundle savedInstanceState) {\n' +
      '        super.onCreate(savedInstanceState);\n' +
      '        // Bloquea capturas y grabacion de pantalla en toda la app\n' +
      '        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);\n' +
      '    }\n' +
      '}');
  fs.writeFileSync(p, java);
  console.log('Android: bloqueo de capturas (FLAG_SECURE) agregado (' + p + ')');
}

/* ENLACES DE CORREO: los correos de Supabase (confirmar cuenta, recuperar
 * contraseña) redirigen a <appId>://auth. Este filtro hace que Android abra
 * la app con ese enlace. También declara el permiso de notificaciones
 * (Android 13+). */
function configureManifest() {
  const p = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  let xml = fs.readFileSync(p, 'utf8');
  if (xml.indexOf(`android:scheme="${config.appId}"`) === -1) {
    const filtro =
      '            <intent-filter>\n' +
      '                <action android:name="android.intent.action.VIEW" />\n' +
      '                <category android:name="android.intent.category.DEFAULT" />\n' +
      '                <category android:name="android.intent.category.BROWSABLE" />\n' +
      `                <data android:scheme="${config.appId}" android:host="auth" />\n` +
      '            </intent-filter>\n\n';
    const i = xml.indexOf('        </activity>');
    if (i === -1) {
      console.error('ERROR: no se encontro </activity> en AndroidManifest.xml; los enlaces de correo no abririan la app.');
      process.exit(1);
    }
    xml = xml.slice(0, i) + filtro + xml.slice(i);
    console.log('Android: enlaces de correo (' + config.appId + '://auth) agregados');
  }
  const permiso = '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />';
  if (xml.indexOf('POST_NOTIFICATIONS') === -1) xml = xml.replace('</manifest>', '    ' + permiso + '\n</manifest>');
  fs.writeFileSync(p, xml);
}

/* SEGURIDAD DEL MANIFIESTO: sin copias de seguridad de la app (evita extraer la
 * sesión con "adb backup") y sin tráfico HTTP sin cifrar. */
function configureSeguridad() {
  const p = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
  let xml = fs.readFileSync(p, 'utf8');
  xml = xml.replace('android:allowBackup="true"', 'android:allowBackup="false"');
  if (xml.indexOf('android:allowBackup="false"') === -1) {
    console.error('ERROR: no se pudo desactivar allowBackup en AndroidManifest.xml.');
    process.exit(1);
  }
  if (xml.indexOf('android:usesCleartextTraffic') === -1) {
    xml = xml.replace('android:allowBackup="false"', 'android:allowBackup="false"\n        android:fullBackupContent="false"\n        android:usesCleartextTraffic="false"');
  }
  fs.writeFileSync(p, xml);
  console.log('Android: copias de seguridad y tráfico sin cifrar desactivados');
}

/* FIRMA PRIVADA: el APK de producción se firma con una llave que solo está en
 * los Secrets de GitHub (nunca en el repositorio). Las variables CS_KEYSTORE_*
 * las define el workflow. */
function configureFirma() {
  const p = path.join(root, 'android', 'app', 'build.gradle');
  let g = fs.readFileSync(p, 'utf8');
  if (g.indexOf('signingConfigs') !== -1) { console.log('Android: firma ya configurada'); return; }
  const bloque =
    '    signingConfigs {\n' +
    '        if (System.getenv("CS_KEYSTORE_PATH")) release {\n' +
    '            storeFile file(System.getenv("CS_KEYSTORE_PATH") ?: "falta-firma.p12")\n' +
    '            storePassword System.getenv("CS_KEYSTORE_PASSWORD")\n' +
    '            keyAlias System.getenv("CS_KEY_ALIAS")\n' +
    '            keyPassword System.getenv("CS_KEYSTORE_PASSWORD")\n' +
    '            storeType "pkcs12"\n' +
    '        }\n' +
    '    }\n';
  if (!/\n    buildTypes \{\n        release \{\n/.test(g)) {
    console.error('ERROR: build.gradle no tiene la forma esperada; no se pudo configurar la firma privada.');
    process.exit(1);
  }
  g = g.replace(/\n    buildTypes \{\n        release \{\n/, '\n' + bloque + '    buildTypes {\n        release {\n            signingConfig System.getenv("CS_KEYSTORE_PATH") ? signingConfigs.release : signingConfigs.debug\n            debuggable false\n');
  fs.writeFileSync(p, g);
  console.log('Android: firma privada configurada para la versión de producción');
}

configureAndroid();
configureManifest();
configureSeguridad();
configureFirma();
