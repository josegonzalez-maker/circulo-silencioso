/**
 * Sincroniza el numero de version de package.json (Semantic
 * Versioning: MAJOR.MINOR.PATCH, ver https://semver.org) con los
 * archivos nativos de Android y/o iOS generados por Capacitor.
 *
 * Se corre en CI DESPUES de "cap add android/ios" + "cap sync", que
 * regeneran esas plataformas desde cero en cada build (no estan en
 * git) con los valores por defecto de Capacitor (versionCode 1,
 * versionName "1.0"). Este script los reemplaza por los reales.
 *
 * El "codigo de version" nativo (versionCode en Android,
 * CURRENT_PROJECT_VERSION en iOS) tiene que ser un entero que SIEMPRE
 * aumente entre builds. Se deriva del semver de forma automatica:
 *   codigo = MAJOR * 10000 + MINOR * 100 + PATCH
 * Ej: 1.2.3 -> 10203. Con esto basta con subir la version en
 * package.json; el codigo nativo se mantiene siempre en sincronia y
 * siempre creciente mientras se respete semver.
 *
 * Uso: node scripts/set-version.js [android|ios]
 * Sin argumento, aplica a los dos si sus carpetas existen.
 */
const fs = require('fs');
const path = require('path');

const pkg = require('../package.json');
const version = pkg.version;
const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
if (!match) {
  console.error(`Version "${version}" en package.json no tiene el formato MAJOR.MINOR.PATCH`);
  process.exit(1);
}
const major = Number(match[1]);
const minor = Number(match[2]);
const patch = Number(match[3]);
const buildNumber = major * 10000 + minor * 100 + patch;

const target = process.argv[2];
const root = path.join(__dirname, '..');

function setAndroid() {
  const gradlePath = path.join(root, 'android', 'app', 'build.gradle');
  if (!fs.existsSync(gradlePath)) return false;
  let content = fs.readFileSync(gradlePath, 'utf8');
  content = content.replace(/versionCode\s+\d+/, `versionCode ${buildNumber}`);
  content = content.replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
  fs.writeFileSync(gradlePath, content);
  console.log(`Android: versionCode=${buildNumber} versionName="${version}" (${gradlePath})`);
  return true;
}

function setIOS() {
  const pbxPath = path.join(root, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
  if (!fs.existsSync(pbxPath)) return false;
  let content = fs.readFileSync(pbxPath, 'utf8');
  content = content.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`);
  content = content.replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${buildNumber};`);
  fs.writeFileSync(pbxPath, content);
  console.log(`iOS: CURRENT_PROJECT_VERSION=${buildNumber} MARKETING_VERSION=${version} (${pbxPath})`);
  return true;
}

let aplicado = false;
if (target === 'android') {
  aplicado = setAndroid();
} else if (target === 'ios') {
  aplicado = setIOS();
} else {
  aplicado = setAndroid() || false;
  aplicado = setIOS() || aplicado;
}

if (!aplicado) {
  console.warn('No se encontro android/ ni ios/ para aplicar la version (¿corriste "cap add" antes?).');
}
