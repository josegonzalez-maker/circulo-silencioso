/**
 * Copia las librerias que la app carga con <script> desde node_modules a
 * www/vendor. Se ejecuta solo tras "npm install".
 *   - Supabase (version UMD)
 *   - jsPDF + jsPDF-AutoTable (informe PDF del administrador)
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const nm = path.join(root, 'node_modules');
const destino = path.join(root, 'www', 'vendor');

const archivos = [
  ['@supabase/supabase-js/dist/umd/supabase.js', 'supabase.js'],
  ['jspdf/dist/jspdf.umd.min.js', 'jspdf.umd.min.js'],
  ['jspdf-autotable/dist/jspdf.plugin.autotable.min.js', 'jspdf.plugin.autotable.min.js']
];

fs.mkdirSync(destino, { recursive: true });
for (const [origen, nombre] of archivos) {
  const o = path.join(nm, ...origen.split('/'));
  if (!fs.existsSync(o)) {
    console.error('No se encontro ' + o + ' (¿fallo "npm install"?)');
    process.exit(1);
  }
  fs.copyFileSync(o, path.join(destino, nombre));
  console.log('Copiado www/vendor/' + nombre);
}
