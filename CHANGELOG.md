# Cambios

## 0.8.0 · 2026-12-14
- Inicio con cuatro pestañas: Temas, Talleres, Cursos y Evaluaciones. Cada pestaña muestra un asterisco rojo con la cantidad de material nuevo sin ver (solo cuenta lo que el nivel del usuario le permite ver). Cada tema muestra una cinta "N nuevos" y cada video nuevo la etiqueta "Nuevo"; deja de contar en cuanto el usuario abre el video. El botón Inicio de la barra inferior muestra el total.
- Pestaña Evaluaciones: reúne las pruebas de nivel asignadas y las evaluaciones de talleres y cursos disponibles, con su estado (por responder, en revisión, aprobada, repetir).
- Mensajes privados en la campanita: pestañas Avisos y Mensajes. Los usuarios buscan a otros por nombre (nunca se muestra el correo) o escriben al administrador; los mensajes se guardan, llegan al instante con aviso y notificación del teléfono, y la campanita suma avisos y mensajes sin leer. Se puede bloquear a una persona y, desde el Perfil, dejar de recibir mensajes de otros miembros. Límite anti-spam (1 por segundo, 300 al día); quien tenga el chat suspendido tampoco puede enviar mensajes.
- Los usuarios no pueden comentar videos ni contenidos.
- Corrección: el aviso de suspensión llega al instante aunque la persona tenga el chat bloqueado.

### País y contacto directo
- El usuario elige en su Perfil el país donde se encuentra (lista con bandera).
- El administrador ve en el listado de usuarios la bandera, el país y el nivel de cada uno, con un botón ✉️ para escribirle; en la ficha del usuario hay "Enviar mensaje".
- Los usuarios tienen "Escribir al administrador" en su Perfil y en Mensajes.

### Seguridad
- APK de producción (release, sin modo depuración). Admite una firma privada guardada en GitHub Secrets; mientras no exista se usa la firma temporal de siempre.
- Sin copias de seguridad de la app (allowBackup), sin tráfico sin cifrar y sin depuración remota del WebView.
- Política de seguridad de contenido (CSP): solo se ejecuta código de la app y solo se conecta a Supabase.
- Enlaces de correo con flujo PKCE: un enlace interceptado no sirve en otro teléfono. Contraseñas de 8 caracteres como mínimo.
- Servidor de video: solo acepta la app como origen, compara firmas en tiempo constante, rechaza cuentas suspendidas y ya no tiene la ruta de diagnóstico.
- Base de datos: se quitaron permisos innecesarios, se limitan los archivos subidos a imágenes de 5 MB, los comprobantes solo pueden apuntar a la carpeta propia y se bloquean nombres que imitan al administrador o al soporte.
- Bibliotecas del informe PDF actualizadas (jsPDF 4) por fallas de seguridad conocidas.

## 0.7.0 · 2026-12-14
- Versión visible: se muestra en la pantalla de inicio de sesión y debajo del título en la cabecera de cada pantalla.
- Suspender y reactivar cuentas (Admin → Usuarios → ficha): el administrador suspende con un motivo obligatorio (derecho de admisión, conducta). La app se cierra de inmediato en el teléfono del usuario (aviso en tiempo real y revisión cada minuto), sus sesiones se invalidan y no puede volver a entrar; el login le muestra el motivo. Al reactivar, puede volver a entrar y recibe un aviso. Conserva tokens, videos y nivel. Todo queda en el historial de la cuenta.
- Niveles de usuario del 0 al 7: el administrador asigna el nivel con un motivo opcional. Temas, talleres, cursos y videos pueden pedir un nivel mínimo ("Nivel N en adelante"); quien no lo alcanza los ve con candado y no puede desbloquearlos, inscribirse ni reproducirlos (controlado también en el servidor). El usuario ve su nivel en Inicio y en Perfil.
- Pruebas de nivel (Admin → Pruebas de nivel): cuestionarios con preguntas abiertas y de opción múltiple que indican a qué nivel suben. El administrador las asigna a un usuario desde su ficha (con nota opcional) y puede cancelarlas antes de que respondan. El usuario las responde desde su Perfil; al revisarlas con estrellas, si se aprueban el usuario sube de nivel automáticamente y recibe un aviso.
- Lista de usuarios con nivel y estado "Suspendido"; la casilla "Cuenta activa" de Permisos se reemplaza por la tarjeta Cuenta.

## 0.6.0 · 2026-12-14
- Sugerencias: los usuarios envían ideas, mejoras, errores o contenido que quieren ver (Perfil → Sugerencias). El administrador las ve en Admin → Sugerencias, cambia su estado (en revisión, planificada, resuelta, descartada) y responde; el usuario recibe notificación. Máximo 5 por usuario al día.
- Asistente de precios (Admin → Asistente de precios): precio sugerido por video según duración, profundidad (introductorio → experto), valor que entrega (reflexión, práctico, método completo) e interés del público (desbloqueos de los últimos 30 días). Explica cada sugerencia, aplica una o todas, sugiere el precio de cada curso (25 % menos que sus videos por separado), muestra cuánto rinde una recarga y guía de buenas prácticas.
- Paquetes recomendados (Inicio 50, Esencial 100+20 "Más elegido", Círculo 200+60, Maestría 400+200) creados con un toque desde el tabulador. Los paquetes tienen ahora etiqueta destacada.
- Recarga: cada paquete muestra el precio por token, cuánto ahorras y para cuántos videos alcanza; el destacado viene preseleccionado. Nueva calculadora tokens ↔ dinero en cada moneda del tabulador.
- Salas de conversación (nueva pestaña Salas): sala general y salas que crea el administrador. Se entra con el nombre o en modo anónimo. Los mensajes viajan en tiempo real y no se guardan.
- Chat privado: desde una sala se invita a alguien; solo se abre si acepta. Se ve si la otra persona está conectada y termina al salir.
- Moderación: el administrador ve el nombre real de quien está en una sala (aunque sea anónimo) y puede suspenderlo del chat desde la sala o desde la ficha del usuario.
- Base de datos (migración 0006): sugerencias, salas, chat_sesiones, chat_privados, niveles del video, etiqueta del paquete, reglas de Realtime para canales privados.

## 0.5.0 · 2026-12-14
- Formas de pago (Admin → Formas de pago): Pago móvil, Transferencia y Binance Pay, cada una con sus datos (banco, teléfono, cédula/RIF, titular, cuenta, Pay ID…), moneda e instrucciones.
- Recarga: el usuario elige la forma de pago, ve sus datos con botón para copiar cada uno y el monto en la moneda de esa cuenta (ej. USDT para Binance, convertido con el tabulador). Binance Pay entra al control de ingresos.
- Tipos de estudio: Tema (solo avance), Taller (evaluaciones que no bloquean) y Curso (precio único, secuencia ordenable con flechas y evaluaciones que deben aprobarse para abrir los videos siguientes).
- Evaluaciones por video en talleres y cursos, con preguntas abiertas y de opción múltiple. El estudiante responde; el administrador ve las respuestas (aciertos marcados), califica de 1 a 5 estrellas, aprueba o pide repetir y deja un comentario. Ambos reciben notificación.
- Avance: barra de progreso por tema/taller/curso en el inicio y en cada uno; el administrador ve el avance de cada estudiante (videos vistos, evaluaciones aprobadas, por revisar y promedio de estrellas).
- Base de datos (migración 0005): metodos_pago, inscripciones, evaluaciones, evaluacion_preguntas, entregas; inscribirse_curso, guardar_evaluacion, ver_evaluacion, enviar_evaluacion, revisar_entrega, mis_evaluaciones, admin_avance_tema. Las respuestas correctas nunca se envían al estudiante.

## 0.4.1 · 2026-12-14
- Al nombrar o quitar un administrador desde el detalle del usuario se pide confirmación y se explica qué podrá hacer.
- Servidor de video: tolera espacios, comillas o el prefijo "bot" al guardar el token de Telegram.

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
