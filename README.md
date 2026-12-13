# Círculo Silencioso

App Android de cursos, talleres y documentales en video. Los usuarios entran con su correo,
desbloquean videos con tokens y el administrador acredita tokens al validar los pagos.

- **App:** HTML/JS en `www/`, empaquetada con Capacitor 6.
- **Base de datos y login:** Supabase, proyecto `circulo-silencioso` (organización Circulo Silencio Org).
  Esquema en `supabase/migrations/`.
- **Videos:** canal privado de Telegram (reproductor en una próxima versión).

## Probar en la computadora
```
npm install
npm run dev
```
Abre http://localhost:5180

## Generar el APK
Cada push a `main` con cambios en la app ejecuta `.github/workflows/android.yml` en GitHub Actions
y deja el APK `CirculoSilencioso-<versión>.apk` en la pestaña **Actions → (la ejecución) → Artifacts**.

En cada cambio: subir la versión en `package.json` y en `www/js/config.js`, y anotarla en `CHANGELOG.md`.
