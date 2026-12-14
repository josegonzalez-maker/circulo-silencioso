# Configuración pendiente (una sola vez)

## 1. Correos de Supabase (funciona en el plan gratuito)
En Supabase → **Authentication → URL Configuration**:
- **Site URL:** `com.circulosilencioso.aula://auth`
- **Redirect URLs** → *Add URL*: `com.circulosilencioso.aula://auth`

Con esto, el enlace de los correos de "confirmar cuenta" y "recuperar contraseña" abre la app.
El usuario debe abrir el correo **en el mismo teléfono** donde tiene la app.

### Recomendado: correo propio (SMTP), también gratis
El correo incluido en Supabase envía muy pocos mensajes por hora y no deja editar las plantillas.
Con un SMTP propio (por ejemplo **Brevo**, 300 correos/día gratis, o **Gmail** con contraseña de aplicación)
se quita ese límite y se pueden personalizar las plantillas, sin plan Pro:
**Authentication → Emails → SMTP Settings** → activar *Enable custom SMTP* y llenar host, puerto, usuario y clave.

## 2. Bot de Telegram (para reproducir los videos)
1. En Telegram, abre **@BotFather** → `/newbot` → elige nombre y usuario. Guarda el **token**.
2. Agrega el bot como **administrador** del canal "Círculo Silencioso" (solo necesita leer mensajes).
3. Entra a https://my.telegram.org → *API development tools* → crea una aplicación. Guarda **api_id** y **api_hash**.
4. En Supabase → **Edge Functions → Secrets** → agrega:
   - `TELEGRAM_BOT_TOKEN` = token del bot
   - `TELEGRAM_API_ID` = api_id
   - `TELEGRAM_API_HASH` = api_hash

No compartas estos valores por chat: se escriben directamente en Supabase.

## 3. Tu cuenta de administrador
Regístrate en la app y avisa para asignarte el rol de administrador.
Desde el panel podrás asignar a otros administradores.

## 4. Firma privada del APK (recomendada)

Mientras no cargues la firma privada, GitHub compila con la firma temporal del repositorio
(la misma de siempre, así la app se instala encima). Esa firma es pública y cualquiera podría usarla para firmar
una app falsa que se instalara como "actualización". Ahora la firma es privada:

1. En la carpeta del proyecto ejecuta una sola vez: `npm run firma:crear`
2. Se crea la carpeta **Documentos/CirculoSilencioso-FIRMA-PRIVADA** con la llave y el archivo
   `SECRETOS-GITHUB.txt`. **Haz una copia de esa carpeta** en un pendrive o nube privada: si se
   pierde, no podrás publicar actualizaciones.
3. En GitHub → repositorio → Settings → Secrets and variables → Actions, crea los 3 secretos
   que indica `SECRETOS-GITHUB.txt` (FIRMA_ALIAS, FIRMA_CLAVE, FIRMA_ARCHIVO_BASE64).
4. Como cambia la firma, cada usuario debe **desinstalar la app una vez** e instalar la nueva versión.
   De ahí en adelante las actualizaciones se instalan encima como siempre.

## 5. Ajustes de seguridad en Supabase (Authentication)

- **Sign In / Providers → Email**: activa *Confirm email*, *Secure password change* y
  *Prevent use of leaked passwords*; longitud mínima **8** y requisitos de letras y números.
- **URL Configuration → Redirect URLs**: deja solo `com.circulosilencioso.aula://auth`.
