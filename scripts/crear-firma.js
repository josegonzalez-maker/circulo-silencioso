/**
 * Crea la FIRMA PRIVADA del APK (una sola vez) y deja listos los valores
 * que hay que cargar en GitHub → Settings → Secrets and variables → Actions.
 *
 *   npm run firma:crear
 *
 * Se guarda FUERA del proyecto, en Documentos/CirculoSilencioso-FIRMA-PRIVADA:
 *   - firma-circulo.p12      la llave (guárdala también en un pendrive o nube privada)
 *   - SECRETOS-GITHUB.txt    los 3 valores para GitHub
 * Nada se muestra en pantalla ni se sube a ningún lado.
 *
 * IMPORTANTE: si pierdes esta llave no podrás publicar actualizaciones que se
 * instalen encima de la app; los usuarios tendrían que desinstalarla.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const forge = require('node-forge');

const carpeta = path.join(os.homedir(), 'Documents', 'CirculoSilencioso-FIRMA-PRIVADA');
const archivo = path.join(carpeta, 'firma-circulo.p12');
const secretos = path.join(carpeta, 'SECRETOS-GITHUB.txt');

if (fs.existsSync(archivo)) {
  console.error('Ya existe una firma privada en:\n  ' + carpeta +
    '\nNo se creó otra para no reemplazarla. Si de verdad necesitas una nueva, mueve esa carpeta a otro lugar primero.');
  process.exit(1);
}

console.log('Creando la llave (puede tardar unos segundos)...');
const claves = forge.pki.rsa.generateKeyPair({ bits: 3072, e: 0x10001 });
const cert = forge.pki.createCertificate();
cert.publicKey = claves.publicKey;
cert.serialNumber = '01' + crypto.randomBytes(15).toString('hex');
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date();
cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 30);
const nombre = [{ name: 'commonName', value: 'Circulo Silencioso' }, { name: 'organizationName', value: 'Circulo Silencioso' }];
cert.setSubject(nombre);
cert.setIssuer(nombre);
cert.sign(claves.privateKey, forge.md.sha256.create());

const alias = 'circulo';
const clave = crypto.randomBytes(24).toString('base64url');
const p12 = forge.pkcs12.toPkcs12Asn1(claves.privateKey, [cert], clave, { algorithm: '3des', friendlyName: alias });
const bytes = Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary');

fs.mkdirSync(carpeta, { recursive: true });
fs.writeFileSync(archivo, bytes, { mode: 0o600 });
fs.writeFileSync(secretos, [
  'SECRETOS PARA GITHUB (no compartas este archivo con nadie)',
  '',
  'En GitHub: repositorio circulo-silencioso → Settings → Secrets and variables → Actions → New repository secret.',
  'Crea estos 3 secretos copiando cada valor completo (sin espacios al inicio ni al final):',
  '',
  'Nombre: FIRMA_ALIAS',
  'Valor:  ' + alias,
  '',
  'Nombre: FIRMA_CLAVE',
  'Valor:  ' + clave,
  '',
  'Nombre: FIRMA_ARCHIVO_BASE64',
  'Valor (una sola línea larga):',
  bytes.toString('base64'),
  '',
  'Guarda una copia de esta carpeta en un lugar seguro (pendrive o nube privada).',
  ''
].join(os.EOL), { mode: 0o600 });

console.log('Listo. Firma privada creada en:\n  ' + carpeta +
  '\nAbre SECRETOS-GITHUB.txt y sigue las instrucciones para cargar los 3 secretos en GitHub.');
