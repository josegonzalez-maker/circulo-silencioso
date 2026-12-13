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

configureAndroid();
configureManifest();
