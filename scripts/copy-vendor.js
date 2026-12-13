/**
 * Copia la libreria de Supabase (version UMD, para usar con <script>)
 * desde node_modules a www/vendor. Se ejecuta solo tras "npm install".
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const origen = path.join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
const destino = path.join(root, 'www', 'vendor', 'supabase.js');

if (!fs.existsSync(origen)) {
  console.error('No se encontro ' + origen + ' (¿fallo "npm install"?)');
  process.exit(1);
}
fs.mkdirSync(path.dirname(destino), { recursive: true });
fs.copyFileSync(origen, destino);
console.log('Supabase copiado a ' + destino);
