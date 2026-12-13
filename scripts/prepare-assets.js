/**
 * Genera las imagenes base que necesita @capacitor/assets a partir de
 * resources/logo.jpg (el logo de Circulo Silencioso):
 *   - resources/icon-only.png        1024x1024 (icono completo)
 *   - resources/icon-foreground.png  1024x1024 (logo reducido al 70% para icono adaptativo)
 *   - resources/icon-background.png  1024x1024 blanco
 *   - resources/splash.png           2732x2732 (logo centrado sobre blanco)
 * Usa "sharp", que ya viene como dependencia de @capacitor/assets.
 */
const path = require('path');
const sharp = require('sharp');

const dir = path.join(__dirname, '..', 'resources');
const logo = path.join(dir, 'logo.jpg');
const blanco = { r: 255, g: 255, b: 255, alpha: 1 };

async function lienzo(tam, logoTam, salida) {
  const img = await sharp(logo).resize(logoTam, logoTam, { fit: 'contain', background: blanco }).png().toBuffer();
  await sharp({ create: { width: tam, height: tam, channels: 4, background: blanco } })
    .composite([{ input: img, gravity: 'center' }])
    .png()
    .toFile(path.join(dir, salida));
  console.log('Generado resources/' + salida);
}

(async () => {
  await lienzo(1024, 1024, 'icon-only.png');
  await lienzo(1024, 700, 'icon-foreground.png');
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: blanco } })
    .png().toFile(path.join(dir, 'icon-background.png'));
  console.log('Generado resources/icon-background.png');
  await lienzo(2732, 1000, 'splash.png');
  await lienzo(2732, 1000, 'splash-dark.png');
})().catch(e => { console.error(e); process.exit(1); });
