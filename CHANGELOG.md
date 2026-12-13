# Cambios

## 0.4.0 · 2026-12-13
- Asignar tokens desde el detalle del usuario con concepto: asignación gratuita (prueba), promoción, pago móvil o transferencia (con monto y moneda). "Corregir saldo" queda solo para errores y no cuenta como ingreso.
- Control de asignaciones en Supabase (tabla `asignaciones_tokens`): cada entrega de tokens queda registrada con concepto, monto, moneda, usuario y fecha; incluye los tokens de bienvenida y las recargas aprobadas.
- Recargas: el usuario indica si pagó por pago móvil o transferencia; el administrador confirma el concepto al aprobar.
- Ingresos y reportes (panel de administrador): por período (este mes, mes anterior, este año o fechas a elección): ingresos, tokens vendidos, regalados y usados, valor del token, tokens por concepto, ingresos de los últimos 12 meses, temas y videos que más generan (ingreso estimado) y control de asignaciones.
- Exportar el informe a PDF (en el teléfono se abre el menú para guardarlo o enviarlo).
- Base de datos (migración 0004): asignar_tokens, admin_reporte, aprobar_recarga con concepto.

## 0.3.0 · 2026-12-13
- Recargar: paquetes, "otro monto" según el tabulador, promoción automática o por código, datos para pagar (con botón copiar), reporte del pago con referencia y capture, e historial "Mis recargas" con su estado.
- Reproductor de video: el video se transmite desde el canal de Telegram (función `video` en Supabase, vía el bot); continúa donde el usuario lo dejó y marca "Visto" al pasar el 90 %. Sin botón de descarga.
- Notificaciones: campana con contador, lista de notificaciones, aviso al instante (y notificación del teléfono) cuando se aprueba o rechaza una recarga.
- Correos sin plantillas personalizadas: el enlace del correo de confirmación o recuperación abre la app (com.circulosilencioso.aula://auth); el código sigue funcionando si el correo lo trae.
- Perfil: cambiar contraseña.
- Base de datos (migración 0003): validar_promocion, validación de recargas, notificaciones en tiempo real, tabla interna para la sesión de Telegram.

## 0.2.0 · 2026-12-13
- Panel de administrador (botón "Admin" en la barra inferior y en el perfil, solo para administradores):
  - Resumen: recargas por validar, usuarios, videos, tokens vendidos y usados; aviso de videos sin enlace de Telegram.
  - Temas y videos: crear, editar, ocultar y eliminar; portadas y miniaturas (se reducen antes de subir); vincular cada video pegando el enlace del mensaje de Telegram (canal privado o público); costo en tokens, gratis para nuevos, duración y orden.
  - Recargas: pendientes, aprobadas y rechazadas; ver comprobante; aprobar con los tokens sugeridos por el tabulador o rechazar con motivo (el usuario recibe notificación).
  - Usuarios: búsqueda, saldo, sumar o restar tokens con motivo, rol (usuario/administrador), activar o desactivar cuenta, videos desbloqueados con progreso y movimientos.
  - Tokens y precios: tabulador por moneda, paquetes (con tokens de regalo) y promociones (descuento o tokens extra, código, fechas, solo nuevos).
  - Ajustes: moneda principal, tokens de bienvenida, días de "usuario nuevo" y datos para pagar.
- Las cuentas desactivadas ya no pueden entrar a la app.
- Base de datos: funciones admin_actualizar_usuario y admin_resumen; enlace de Telegram admite canales públicos (migración 0002).

## 0.1.0 · 2026-12-13
- Primera versión.
- Registro con nombre, correo y contraseña; confirmación por código enviado al correo.
- Inicio de sesión y recuperación de contraseña por código.
- Catálogo: temas con portada y cantidad de videos; lista de videos con precio en tokens (gratis, gratis para usuarios nuevos o costo), estado "Desbloqueado" y "Visto".
- Desbloqueo de videos con tokens (acceso permanente) y aviso si faltan tokens.
- Perfil: datos, saldo, cambio de nombre, historial de movimientos de tokens y cierre de sesión.
- Bloqueo de capturas y grabación de pantalla en Android.
- Pendiente: reproductor de video (Telegram), recargas con comprobante y panel de administrador.
